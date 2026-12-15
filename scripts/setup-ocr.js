/**
 * 安装后自动准备 OCR 语言包：
 * 从 node_modules/@tesseract.js-data/* 复制到 data/tessdata/，
 * 这样运行时不依赖任何 CDN，也不需要联网。
 * 若已存在同名文件则跳过。
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const TARGET = path.join(ROOT, 'data', 'tessdata');
const LANGS = ['chi_sim', 'eng'];

function main() {
  fs.mkdirSync(TARGET, { recursive: true });
  let copied = 0;

  LANGS.forEach((lang) => {
    const target = path.join(TARGET, `${lang}.traineddata.gz`);
    if (fs.existsSync(target) && fs.statSync(target).size > 100 * 1024) {
      console.log(`[ocr] ${lang} 语言包已就绪`);
      return;
    }

    const base = path.join(ROOT, 'node_modules', '@tesseract.js-data', lang);
    const candidates = [
      path.join(base, '4.0.0_best_int', `${lang}.traineddata.gz`),
      path.join(base, '4.0.0', `${lang}.traineddata.gz`),
      path.join(base, `${lang}.traineddata.gz`),
    ];

    const source = candidates.find((p) => fs.existsSync(p));
    if (!source) {
      console.warn(`[ocr] 未找到 ${lang} 语言包，请执行 npm install 后重试（图片识别将不可用，文字录入不受影响）`);
      return;
    }
    fs.copyFileSync(source, target);
    copied += 1;
    console.log(`[ocr] 已复制 ${lang} 语言包 → data/tessdata/`);
  });

  if (copied === 0) console.log('[ocr] 语言包无需更新');
}

try {
  main();
} catch (err) {
  console.warn('[ocr] 语言包准备失败：', err.message);
}
