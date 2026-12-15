/**
 * 兼职合同体检 · 静态版「本地接口层」
 *
 * 目的：让 public/app.js 一行不改地跑在纯静态环境里。
 * 做法：接管 window.fetch 对 /api/* 的请求，把原来 Node 服务端的五个接口
 *       （health / samples / ocr/status / ocr / analyze / dispute）在浏览器内实现：
 *       - 规则匹配、报告生成、纠纷材料 → 调用 engine-bundle.js 暴露的 OfferCheck
 *       - 图片识别 → 浏览器端 Tesseract.js，首次上传图片时才按需加载脚本
 *
 * 判定逻辑（文本清洗、空结果阈值、错误码与文案）与 server.js / src/ocr.js 保持一致。
 */
(function () {
  'use strict';

  var SINGLE_FILE = !!window.OFFERCHECK_SINGLE_FILE;

  /* 浏览器端 OCR 的引擎脚本本体（tesseract.min.js / worker.min.js，约 176KB）自托管在
     docs/vendor，语言包与 wasm 内核体积过大（chi_sim 约 20MB、core 约 5MB），走 CDN。
     语言包用 jsdelivr 上的 naptha/tessdata 镜像（与 Node 版 data/tessdata 同源同版本 4.0.0），
     比 tessdata.projectnaptha.com 更快且带 CORS 头。 */
  var CDN = {
    tesseract: 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js',
    worker: 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js',
    core: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0',
    lang: 'https://cdn.jsdelivr.net/gh/naptha/tessdata@gh-pages/4.0.0'
  };

  var LOCAL = {
    tesseract: 'vendor/tesseract/tesseract.min.js',
    worker: 'vendor/tesseract/worker.min.js'
  };

  var LANGS = ['chi_sim', 'eng'];
  var OCR_MAX_IMAGES = 6;
  var OCR_MAX_MB = 10;
  var OCR_MAX_REQUEST_MB = 15;
  var OCR_TIMEOUT_MS = 90 * 1000;
  var TEXT_LIMIT = 200 * 1024;

  function absPath(rel) {
    return new URL(rel, document.baseURI).href;
  }

  /** 构造一个最小可用的 Response 替身：app.js 只用到 ok / status / json() */
  function jsonResponse(status, data) {
    return {
      ok: status >= 200 && status < 300,
      status: status,
      statusText: '',
      headers: { get: function () { return 'application/json; charset=utf-8'; } },
      json: function () { return Promise.resolve(data); },
      text: function () { return Promise.resolve(JSON.stringify(data)); },
      clone: function () { return jsonResponse(status, data); }
    };
  }

  /* ---------------- 文本清洗（与 src/ocr.js 一致） ---------------- */
  function normalizeText(input) {
    var text = String(input || '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ');

    for (var i = 0; i < 5; i += 1) {
      var next = text.replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g, '$1');
      if (next === text) break;
      text = next;
    }

    text = text
      .replace(/[ \t]*([，。；：！？、）】》])[ \t]*/g, '$1')
      .replace(/([（【《])[ \t]*/g, '$1')
      .replace(/\([ \t]+/g, '(')
      .replace(/[ \t]+\)/g, ')')
      .replace(/([\u4e00-\u9fff])[ \t]*[:;][ \t]*/g, '$1：')
      .replace(/[ \t]*\n[ \t]*/g, '\n');

    var lines = text.split('\n').map(function (line) { return line.trim(); }).filter(function (line) {
      if (!line) return false;
      var compact = line.replace(/[\s\p{P}\p{S}]/gu, '');
      if (compact.length <= 1) return false;
      if (/^[一二三四五六七八九十百]+$/.test(compact)) return false;
      return true;
    });

    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function meaningfulLength(text) {
    return text.replace(/[\s\p{P}\p{S}]/gu, '').length;
  }

  /* ---------------- 按需加载 Tesseract ---------------- */
  var scriptPromise = null;
  var workerPromise = null;

  function loadScript(url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('加载 OCR 引擎脚本超时（' + Math.round(timeoutMs / 1000) + ' 秒）：' + url));
      }, timeoutMs);

      var el = document.createElement('script');
      el.src = url;
      el.async = true;
      el.onload = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      el.onerror = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(new Error('找不到 OCR 引擎脚本：' + url));
      };
      document.head.appendChild(el);
    });
  }

  function ensureTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (scriptPromise) return scriptPromise;

    var url = SINGLE_FILE ? CDN.tesseract : absPath(LOCAL.tesseract);
    var hint = SINGLE_FILE
      ? '单文件版需要联网从 CDN 加载 OCR 引擎，请检查网络后重试'
      : '站点可能缺少 vendor/tesseract/tesseract.min.js，请重新部署 docs 目录';

    scriptPromise = loadScript(url, 30000)
      .catch(function (err) {
        scriptPromise = null;
        throw new Error('图片识别引擎加载失败：' + err.message + '。' + hint + '。文字粘贴录入完全不受影响。');
      })
      .then(function () {
        if (!window.Tesseract) {
          scriptPromise = null;
          throw new Error('OCR 引擎脚本已加载，但没有找到 Tesseract 对象（文件可能不完整）。文字粘贴录入完全不受影响。');
        }
        return window.Tesseract;
      });

    return scriptPromise;
  }

  function createOcrWorker() {
    return ensureTesseract().then(function (T) {
      var options = {
        logger: function () {},
        errorHandler: function () {}
      };

      if (SINGLE_FILE) {
        options.workerPath = CDN.worker;
        options.corePath = CDN.core;
        options.langPath = CDN.lang;
      } else {
        options.workerPath = absPath(LOCAL.worker);
        options.corePath = CDN.core;
        options.langPath = CDN.lang;
      }
      /* 语言包与 wasm 内核必须从 CDN 取，故关闭本地缓存写入以外的一切额外路径 */
      options.cacheMethod = 'write';
      options.gzip = true;

      return T.createWorker(LANGS.slice(), 1, options).catch(function (err) {
        workerPromise = null;
        var detail = err && err.message ? err.message : String(err);
        throw new Error(
          'OCR 引擎初始化失败：' + detail +
          '。中英文语言包需要联网从 CDN（' + CDN.lang + '）下载，请检查网络或稍后重试；文字粘贴录入完全不受影响。'
        );
      });
    });
  }

  function getWorker() {
    if (!workerPromise) {
      workerPromise = createOcrWorker();
      workerPromise.catch(function () { workerPromise = null; });
    }
    return workerPromise;
  }

  function dropWorker() {
    var p = workerPromise;
    workerPromise = null;
    if (p) {
      p.then(function (w) { if (w && w.terminate) w.terminate(); }).catch(function () {});
    }
  }

  /* ---------------- 各接口实现 ---------------- */
  function handleHealth() {
    var rules = (window.OfferCheck && window.OfferCheck.RULES) ? window.OfferCheck.RULES.length : 0;
    return jsonResponse(200, {
      ok: true,
      service: 'parttime-contract-check-static',
      mode: SINGLE_FILE ? 'single-file' : 'static-pages',
      rules: rules
    });
  }

  function handleSamples() {
    var samples = (window.OFFERCHECK_SAMPLES || []).map(function (s) {
      return { title: s.title, text: s.text };
    });
    return jsonResponse(200, { ok: true, samples: samples });
  }

  function handleOcrStatus() {
    return jsonResponse(200, {
      ok: true,
      available: true,
      engine: 'Tesseract.js（浏览器端）',
      langs: LANGS.slice(),
      timeoutSec: OCR_TIMEOUT_MS / 1000,
      missing: [],
      lazy: true,
      maxImages: OCR_MAX_IMAGES,
      maxImageMB: OCR_MAX_MB,
      accepts: ['image/png', 'image/jpeg', 'image/webp'],
      note: '识别引擎在第一次上传图片时才加载'
    });
  }

  function withTimeout(promise, ms, message) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        var err = new Error(message);
        err.code = 'OCR_TIMEOUT';
        reject(err);
      }, ms);
      promise.then(
        function (v) { clearTimeout(timer); resolve(v); },
        function (e) { clearTimeout(timer); reject(e); }
      );
    });
  }

  function handleOcr(body) {
    var image = body && body.image;
    if (!image) {
      return Promise.resolve(jsonResponse(400, { ok: false, code: 'BAD_IMAGE', error: '缺少图片数据，请重新选择图片' }));
    }

    var matched = /^data:(image\/(?:png|jpe?g|webp));base64,([\s\S]+)$/i.exec(String(image));
    if (!matched) {
      return Promise.resolve(jsonResponse(400, { ok: false, code: 'BAD_IMAGE', error: '不支持的文件类型，仅支持 jpg / png / webp 图片' }));
    }

    var bytes = Math.floor((matched[2].replace(/\s/g, '').length * 3) / 4);
    if (bytes < 100) {
      return Promise.resolve(jsonResponse(400, { ok: false, code: 'BAD_IMAGE', error: '图片数据为空或过小，请重新上传' }));
    }
    if (bytes > OCR_MAX_REQUEST_MB * 1024 * 1024) {
      return Promise.resolve(jsonResponse(413, { ok: false, code: 'TOO_LARGE', error: '图片过大，请压缩后再传' }));
    }

    var started = Date.now();
    return getWorker()
      .then(function (worker) {
        return withTimeout(
          worker.recognize(String(image)),
          OCR_TIMEOUT_MS,
          '识别超时（超过 90 秒），请压缩图片或换一张再试'
        );
      })
      .then(function (result) {
        var raw = (result && result.data && result.data.text) || '';
        var text = normalizeText(raw);
        var confidence = Math.round((result && result.data && result.data.confidence) || 0);
        var ms = Date.now() - started;

        if (meaningfulLength(text) < 3) {
          return jsonResponse(422, {
            ok: false,
            code: 'NO_TEXT',
            error: '这张图没有识别出可用文字。请确认：① 图片是否过暗/过糊；② 是否只拍到边缘；③ 建议正对合同、让文字占满画面后重拍。',
            confidence: confidence,
            ms: ms
          });
        }

        return jsonResponse(200, { ok: true, text: text, confidence: confidence, chars: text.length, ms: ms });
      })
      .catch(function (err) {
        if (err && err.code === 'OCR_TIMEOUT') {
          dropWorker();
          return jsonResponse(504, { ok: false, code: 'OCR_TIMEOUT', error: err.message });
        }
        return jsonResponse(500, {
          ok: false,
          code: 'OCR_FAILED',
          error: (err && err.message) || '识别失败，请重试或换一张图片'
        });
      });
  }

  function handleAnalyze(body) {
    if (!window.OfferCheck || typeof window.OfferCheck.analyze !== 'function') {
      return jsonResponse(500, { ok: false, error: '规则引擎未加载，请刷新页面重试（engine-bundle.js 缺失或损坏）' });
    }
    var text = String((body && body.text) || '').trim();
    if (!text) return jsonResponse(400, { ok: false, error: '请先粘贴合同或招聘信息文本' });
    if (text.length < 20) return jsonResponse(400, { ok: false, error: '文本太短，至少粘贴 20 个字才能分析' });
    if (text.length > TEXT_LIMIT) return jsonResponse(413, { ok: false, error: '文本过长（上限 200KB），请截取关键条款再试' });

    try {
      return jsonResponse(200, window.OfferCheck.analyze(text));
    } catch (err) {
      return jsonResponse(500, { ok: false, error: '分析失败：' + ((err && err.message) || '未知错误') });
    }
  }

  function handleDispute(body) {
    if (!window.OfferCheck || typeof window.OfferCheck.buildDispute !== 'function') {
      return jsonResponse(500, { ok: false, error: '规则引擎未加载，请刷新页面重试（engine-bundle.js 缺失或损坏）' });
    }
    var text = String((body && body.text) || '').trim();
    if (!text) return jsonResponse(400, { ok: false, error: '请先完成一次体检' });

    try {
      return jsonResponse(200, window.OfferCheck.buildDispute(window.OfferCheck.analyze(text)));
    } catch (err) {
      return jsonResponse(500, { ok: false, error: '生成失败：' + ((err && err.message) || '未知错误') });
    }
  }

  /* ---------------- fetch 接管 ---------------- */
  var rawFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;

  function readBody(init) {
    if (!init || !init.body) return Promise.resolve({});
    if (typeof init.body !== 'string') return Promise.resolve({});
    try {
      return Promise.resolve(JSON.parse(init.body));
    } catch (err) {
      return Promise.reject(new Error('请求格式错误'));
    }
  }

  function route(pathname, init) {
    return readBody(init).then(function (body) {
      switch (pathname) {
        case '/api/health': return handleHealth();
        case '/api/samples': return handleSamples();
        case '/api/ocr/status': return handleOcrStatus();
        case '/api/ocr': return handleOcr(body);
        case '/api/analyze': return handleAnalyze(body);
        case '/api/dispute': return handleDispute(body);
        default: return jsonResponse(404, { ok: false, error: '接口不存在' });
      }
    }).catch(function (err) {
      return jsonResponse(400, { ok: false, error: (err && err.message) || '请求格式错误' });
    });
  }

  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var pathname = url;

    try {
      pathname = new URL(url, document.baseURI).pathname;
    } catch (err) {
      pathname = url;
    }

    /* 兼容部署在子路径下的情况：/parttime-contract-check/api/analyze → /api/analyze */
    var apiIndex = pathname.indexOf('/api/');
    if (apiIndex >= 0) {
      return Promise.resolve(route(pathname.slice(apiIndex), init));
    }

    if (rawFetch) return rawFetch(input, init);
    return Promise.reject(new Error('当前环境不支持网络请求'));
  };

  /* 暴露给调试与 README 说明使用 */
  window.OfferCheckStatic = {
    mode: SINGLE_FILE ? 'single-file' : 'static-pages',
    langPath: CDN.lang,
    corePath: CDN.core,
    normalizeText: normalizeText,
    preloadOcr: function () { return getWorker(); }
  };
})();
