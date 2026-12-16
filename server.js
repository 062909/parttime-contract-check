/**
 * 兼职合同风险审查 · 本地服务
 * 零第三方依赖，仅用 Node 内置模块。
 * 用户文本只在内存中参与匹配，不写磁盘、不写访问日志内容。
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { analyze, RULES } = require('./src/engine');
const { buildDispute } = require('./src/dispute');
const ocr = require('./src/ocr');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const FIXTURE_DIR = path.join(__dirname, 'test', 'fixtures');
const MAX_BODY = 200 * 1024;
const MAX_IMAGE_BODY = 15 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readBody(req, maxBytes = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('BAD_JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** 校验图片的魔数，避免把非图片内容送进 OCR */
function detectImage(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** 解析 dataURL / 纯 base64，返回 Buffer；不写任何临时文件 */
function parseImagePayload(input) {
  const raw = String(input || '');
  if (!raw) return { error: '缺少图片数据，请重新选择图片' };

  let base64 = '';
  const matched = /^data:(image\/(?:png|jpe?g|webp));base64,(.+)$/i.exec(raw);
  if (matched) {
    base64 = matched[2];
  } else if (!raw.startsWith('data:') && /^[A-Za-z0-9+/=\s]+$/.test(raw) && raw.length > 100) {
    base64 = raw;
  } else {
    return { error: '不支持的文件类型，仅支持 jpg / png / webp 图片' };
  }

  let buffer;
  try {
    buffer = Buffer.from(base64, 'base64');
  } catch {
    return { error: '图片数据损坏，请重新上传' };
  }
  if (buffer.length < 100) return { error: '图片数据为空或过小，请重新上传' };
  if (!detectImage(buffer)) return { error: '文件内容不是有效的 jpg / png / webp 图片' };
  return { buffer };
}

/** 读取内置示例合同（属于演示数据，非用户数据） */function loadSamples() {
  try {
    return fs
      .readdirSync(FIXTURE_DIR)
      .filter((f) => f.endsWith('.txt'))
      .sort()
      .map((file) => {
        const text = fs.readFileSync(path.join(FIXTURE_DIR, file), 'utf8');
        const firstLine = text.split('\n').find((l) => l.trim()) || file;
        return { file, title: firstLine.replace(/^#\s*/, '').trim(), text };
      });
  } catch {
    return [];
  }
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const filePath = path.join(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('页面不存在');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname === '/api/health') {
    return json(res, 200, { ok: true, service: 'parttime-contract-check', rules: RULES.length, uptime: process.uptime() });
  }

  if (pathname === '/api/samples' && req.method === 'GET') {
    const samples = loadSamples().map((s) => ({ title: s.title, text: s.text }));
    return json(res, 200, { ok: true, samples });
  }

  if (pathname === '/api/ocr/status' && req.method === 'GET') {
    const st = ocr.status();
    return json(res, 200, {
      ok: true,
      available: st.available,
      engine: st.engine,
      langs: st.langs,
      timeoutSec: st.timeoutSec,
      missing: st.missing,
      maxImages: 6,
      maxImageMB: 10,
      accepts: ['image/png', 'image/jpeg', 'image/webp'],
    });
  }

  if (pathname === '/api/ocr' && req.method === 'POST') {
    const st = ocr.status();
    if (!st.available) {
      return json(res, 503, {
        ok: false,
        code: 'OCR_UNAVAILABLE',
        error: `图片识别暂不可用，缺少：${st.missing.join('、')}。文字粘贴录入不受影响。`,
      });
    }
    try {
      const body = await readBody(req, MAX_IMAGE_BODY);
      const dataUrl = String(body.image || '');
      const parsed = parseImagePayload(dataUrl);
      if (parsed.error) {
        return json(res, 400, { ok: false, code: 'BAD_IMAGE', error: parsed.error });
      }
      if (parsed.buffer.length > MAX_IMAGE_BYTES) {
        return json(res, 413, { ok: false, code: 'TOO_LARGE', error: '单张图片不能超过 10MB，请压缩后再传' });
      }

      const result = await ocr.recognizeImage(parsed.buffer);
      if (result.empty) {
        return json(res, 422, {
          ok: false,
          code: 'NO_TEXT',
          error: '这张图没有识别出可用文字。请确认：① 图片是否过暗/过糊；② 是否只拍到边缘；③ 建议正对合同、让文字占满画面后重拍。',
          confidence: result.confidence,
          ms: result.ms,
        });
      }
      return json(res, 200, {
        ok: true,
        text: result.text,
        confidence: result.confidence,
        chars: result.text.length,
        ms: result.ms,
      });
    } catch (err) {
      if (err.message === 'TOO_LARGE') {
        return json(res, 413, { ok: false, code: 'TOO_LARGE', error: '图片过大（上限 15MB 请求体），请压缩后再传' });
      }
      if (err.message === 'BAD_JSON') {
        return json(res, 400, { ok: false, error: '请求格式错误' });
      }
      if (err.code === 'OCR_TIMEOUT') {
        return json(res, 504, { ok: false, code: 'OCR_TIMEOUT', error: err.message });
      }
      if (err.code === 'OCR_UNAVAILABLE') {
        return json(res, 503, { ok: false, code: 'OCR_UNAVAILABLE', error: err.message });
      }
      return json(res, 500, { ok: false, code: 'OCR_FAILED', error: '识别失败，请重试或换一张图片' });
    }
  }

  if (pathname === '/api/analyze' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const text = String(body.text || '').trim();
      if (!text) return json(res, 400, { ok: false, error: '请先粘贴合同或招聘信息文本' });
      if (text.length < 20) return json(res, 400, { ok: false, error: '文本太短，至少粘贴 20 个字才能分析' });
      const report = analyze(text);
      return json(res, 200, report);
    } catch (err) {
      if (err.message === 'TOO_LARGE') return json(res, 413, { ok: false, error: '文本过长（上限 200KB），请截取关键条款再试' });
      if (err.message === 'BAD_JSON') return json(res, 400, { ok: false, error: '请求格式错误' });
      return json(res, 500, { ok: false, error: '分析失败，请稍后重试' });
    }
  }

  if (pathname === '/api/dispute' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const text = String(body.text || '').trim();
      if (!text) return json(res, 400, { ok: false, error: '请先完成一次体检' });
      const report = analyze(text);
      return json(res, 200, buildDispute(report));
    } catch (err) {
      if (err.message === 'TOO_LARGE') return json(res, 413, { ok: false, error: '文本过长' });
      return json(res, 500, { ok: false, error: '生成失败，请稍后重试' });
    }
  }

  if (pathname.startsWith('/api/')) {
    return json(res, 404, { ok: false, error: '接口不存在' });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end('Method Not Allowed');
    return;
  }

  serveStatic(req, res, pathname);
});

server.listen(PORT, HOST, () => {
  const shownPort = PORT;
  const ocrStatus = ocr.status();
  console.log('');
  console.log('  兼职合同风险审查 · MVP 已启动');
  console.log(`  本机访问： http://localhost:${shownPort}`);
  console.log(`  监听地址： ${HOST}:${shownPort}`);
  console.log('  规则库：' + RULES.length + ' 条 | 文本仅内存处理，不落盘');
  console.log(
    ocrStatus.available
      ? `  图片识别：可用（${ocrStatus.engine}，${ocrStatus.langs.join('+')}）`
      : `  图片识别：不可用（缺 ${ocrStatus.missing.join('、')}），文字录入不受影响`,
  );
  console.log('');
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));

module.exports = server;
