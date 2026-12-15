/**
 * 图片 OCR（离线、免付费）
 * - 引擎：tesseract.js（LSTM，chi_sim + eng），语言包放在 data/tessdata，安装后完全离线可用；
 * - 图片以 Buffer 传入，识别全程在内存中完成，不生成临时文件；
 * - cacheMethod: 'none' 关闭语言包缓存写入，避免任何落盘；
 * - 同一时刻只跑一个识别任务，多张图片由前端按顺序逐张提交。
 */

const fs = require('node:fs');
const path = require('node:path');

const LANG_DIR = path.join(__dirname, '..', 'data', 'tessdata');
const LANGS = ['chi_sim', 'eng'];
const LANG_STRING = LANGS.join('+');
const TIMEOUT_MS = 90 * 1000;

let workerPromise = null;
let queue = Promise.resolve();

/** 依赖是否就绪（缺什么就明确列出来，供前端提示） */
function status() {
  const missing = [];
  try {
    require.resolve('tesseract.js');
  } catch {
    missing.push('tesseract.js（执行 npm install）');
  }
  LANGS.forEach((lang) => {
    const gz = path.join(LANG_DIR, `${lang}.traineddata.gz`);
    const raw = path.join(LANG_DIR, `${lang}.traineddata`);
    if (!fs.existsSync(gz) && !fs.existsSync(raw)) {
      missing.push(`data/tessdata/${lang}.traineddata.gz（执行 npm run setup:ocr）`);
    }
  });
  return {
    available: missing.length === 0,
    engine: 'tesseract.js · LSTM',
    langs: LANGS,
    timeoutSec: TIMEOUT_MS / 1000,
    missing,
  };
}

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = require('tesseract.js');
      return createWorker(LANG_STRING, 1, {
        langPath: LANG_DIR,
        cacheMethod: 'none',
        gzip: true,
        logger: () => {},
      });
    })();
    workerPromise.catch(() => {
      workerPromise = null;
    });
  }
  return workerPromise;
}

/** 串行执行，避免多个 worker 任务互相排队造成超时 */
function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

/** OCR 结果清洗：去中文之间的空格、规范标点、删掉单字噪声行 */
function normalizeText(input) {
  let text = String(input || '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ');

  for (let i = 0; i < 5; i += 1) {
    const next = text.replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g, '$1');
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

  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      // OCR 常在页眉/页边留下编号噪声（如孤立的「二」「二一」「十、」），这类行直接丢掉
      const compact = line.replace(/[\s\p{P}\p{S}]/gu, '');
      if (compact.length <= 1) return false;
      if (/^[一二三四五六七八九十百]+$/.test(compact)) return false;
      return true;
    });

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function meaningfulLength(text) {
  return text.replace(/[\s\p{P}\p{S}]/gu, '').length;
}

async function recognizeImage(buffer) {
  const st = status();
  if (!st.available) {
    const err = new Error(`OCR 依赖未就绪：${st.missing.join('、')}`);
    err.code = 'OCR_UNAVAILABLE';
    throw err;
  }

  return enqueue(async () => {
    const started = Date.now();
    let timer = null;
    try {
      const worker = await getWorker();
      const result = await Promise.race([
        worker.recognize(buffer),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const err = new Error('识别超时（超过 90 秒），请压缩图片或换一张再试');
            err.code = 'OCR_TIMEOUT';
            reject(err);
          }, TIMEOUT_MS);
        }),
      ]);

      const raw = (result && result.data && result.data.text) || '';
      const text = normalizeText(raw);
      return {
        text,
        confidence: Math.round((result.data && result.data.confidence) || 0),
        rawChars: raw.length,
        ms: Date.now() - started,
        empty: meaningfulLength(text) < 3,
      };
    } catch (err) {
      // worker 出错后丢弃，下一次重新创建，避免一直失败
      if (err.code === 'OCR_TIMEOUT') {
        const broken = workerPromise;
        workerPromise = null;
        broken && broken.then((w) => w.terminate && w.terminate()).catch(() => {});
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  });
}

async function shutdown() {
  const p = workerPromise;
  workerPromise = null;
  if (p) {
    try {
      const worker = await p;
      await worker.terminate();
    } catch {
      /* 忽略关闭异常 */
    }
  }
}

module.exports = { status, recognizeImage, normalizeText, shutdown, LANG_STRING };
