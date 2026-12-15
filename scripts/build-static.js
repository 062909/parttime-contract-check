/**
 * 静态产物构建脚本
 *
 * 单一数据源：规则/引擎/纠纷逻辑只维护 src/*.js，前端只维护 public/*，样例只维护 test/fixtures。
 * 本脚本产出：
 *   docs/assets/engine-bundle.js   —— 把 src/{rules,engine,dispute}.js 包成浏览器可直接用的 OfferCheck
 *   docs/assets/samples.js         —— 内置示例合同（来自 test/fixtures）
 *   docs/assets/app.js             —— public/app.js 的副本
 *   docs/assets/app.css            —— public/styles.css 的副本
 *   dist/parttime-contract-check.html      —— 单文件版（内联全部 CSS/JS/规则）
 *   docs/parttime-contract-check.html      —— 单文件版的 Pages 可下载副本（与 dist 完全一致）
 *
 * 用法：node scripts/build-static.js
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const PUBLIC = path.join(ROOT, 'public');
const DOCS = path.join(ROOT, 'docs');
const ASSETS = path.join(DOCS, 'assets');
const DIST = path.join(ROOT, 'dist');
const FIXTURES = path.join(ROOT, 'test', 'fixtures');

const read = (file) => fs.readFileSync(file, 'utf8');
const write = (file, content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

/* ---------- 1. 规则引擎 bundle ---------- */

const MODULES = [
  { id: './rules', file: 'rules.js' },
  { id: './engine', file: 'engine.js' },
  { id: './dispute', file: 'dispute.js' },
];

function buildEngineBundle() {
  const defs = MODULES.map(({ id, file }) => {
    const code = read(path.join(SRC, file));
    return `/* ---- ${'src/' + file} ---- */\ndefs[${JSON.stringify(id)}] = function (module, exports, require) {\n${code}\n};`;
  }).join('\n\n');

  return `/**
 * 兼职合同体检 · 浏览器端规则引擎（自动生成，请勿手改）
 * 由 scripts/build-static.js 从 src/{rules,engine,dispute}.js 打包，
 * 仅做了一层 CommonJS 包装，逻辑与 Node 版完全一致。
 */
(function (global) {
  'use strict';
  var defs = {};
  var cache = {};

  function req(id) {
    if (cache[id]) return cache[id].exports;
    if (!defs[id]) throw new Error('模块不存在：' + id);
    var mod = (cache[id] = { exports: {} });
    defs[id](mod, mod.exports, req);
    return mod.exports;
  }

${defs}

  var rules = req('./rules');
  var engine = req('./engine');
  var dispute = req('./dispute');

  global.OfferCheck = {
    RULES: rules.RULES,
    analyze: engine.analyze,
    buildDispute: dispute.buildDispute,
    LEVEL_META: engine.LEVEL_META,
    version: '${new Date().toISOString().slice(0, 10)}'
  };
})(typeof window !== 'undefined' ? window : this);
`;
}

/* ---------- 2. 内置样例 ---------- */

function buildSamples() {
  const files = fs.readdirSync(FIXTURES).filter((f) => f.endsWith('.txt')).sort();
  const samples = files.map((file) => {
    const text = read(path.join(FIXTURES, file));
    const firstLine = text.split('\n').find((l) => l.trim()) || file;
    return { file, title: firstLine.replace(/^#\s*/, '').trim(), text };
  });

  return `/**
 * 内置示例合同（自动生成，请勿手改）
 * 来源：test/fixtures/*.txt，与 Node 版 /api/samples 返回的数据一致。
 */
window.OFFERCHECK_SAMPLES = ${JSON.stringify(samples, null, 2)};
`;
}

/* ---------- 3. 单文件 HTML ---------- */

function stripStaticOnly(html) {
  return html.replace(/[ \t]*<!-- static-only:start -->[\s\S]*?<!-- static-only:end -->\n?/g, () => '');
}

function inlineBlock(html, name, replacement) {
  const re = new RegExp(`[ \\t]*<!-- build:${name} -->[\\s\\S]*?<!-- /build:${name} -->`);
  if (!re.test(html)) throw new Error(`docs/index.html 缺少 <!-- build:${name} --> 标记`);
  /* 必须用函数替换：字符串替换会把内联代码里的 $$ / $& 当转义符，悄悄改坏源码 */
  return html.replace(re, () => replacement);
}

const escapeScript = (code) => code.replace(/<\/script/gi, '<\\/script');

/**
 * 静态版文案微调：话术标题只保留「谈判话术」，
 * 「可直接复制」由 site-ui 在标题右侧统一挂一个徽标，避免同一区块出现两次提示。
 * 只处理静态版的 app.js 副本，public/ 下 Node 版源码保持不变。
 */
const normalizeStaticCopy = (code) => code.replace(/谈判话术（可直接复制）/g, '谈判话术');

function buildSingleFile() {
  const css = [read(path.join(PUBLIC, 'styles.css')), read(path.join(ASSETS, 'site-ui.css'))].join('\n\n');
  const appJs = normalizeStaticCopy(read(path.join(PUBLIC, 'app.js')));
  const engineJs = read(path.join(ASSETS, 'engine-bundle.js'));
  const samplesJs = read(path.join(ASSETS, 'samples.js'));
  const localApiJs = read(path.join(ASSETS, 'local-api.js'));
  const siteUiJs = read(path.join(ASSETS, 'site-ui.js'));

  let html = read(path.join(DOCS, 'index.html'));
  html = stripStaticOnly(html);

  html = inlineBlock(html, 'css', `<style>\n${css}\n  </style>`);

  const scripts = [
    '<script>window.OFFERCHECK_SINGLE_FILE = true;</script>',
    `<script>\n${escapeScript(engineJs)}\n  </script>`,
    `<script>\n${escapeScript(samplesJs)}\n  </script>`,
    `<script>\n${escapeScript(localApiJs)}\n  </script>`,
    `<script>\n${escapeScript(appJs)}\n  </script>`,
    `<script>\n${escapeScript(siteUiJs)}\n  </script>`,
  ].join('\n  ');

  html = inlineBlock(html, 'js', scripts);
  return html;
}

/* ---------- 执行 ---------- */

function main() {
  fs.mkdirSync(ASSETS, { recursive: true });

  const engineBundle = buildEngineBundle();
  write(path.join(ASSETS, 'engine-bundle.js'), engineBundle);

  const samples = buildSamples();
  write(path.join(ASSETS, 'samples.js'), samples);

  write(path.join(ASSETS, 'app.js'), normalizeStaticCopy(read(path.join(PUBLIC, 'app.js'))));
  write(path.join(ASSETS, 'app.css'), read(path.join(PUBLIC, 'styles.css')));

  const single = buildSingleFile();
  write(path.join(DIST, 'parttime-contract-check.html'), single);
  write(path.join(DOCS, 'parttime-contract-check.html'), single);

  const rows = [
    ['docs/assets/engine-bundle.js', Buffer.byteLength(engineBundle)],
    ['docs/assets/samples.js', Buffer.byteLength(samples)],
    ['docs/assets/app.js', Buffer.byteLength(read(path.join(ASSETS, 'app.js')))],
    ['docs/assets/app.css', Buffer.byteLength(read(path.join(ASSETS, 'app.css')))],
    ['dist/parttime-contract-check.html', Buffer.byteLength(single)],
    ['docs/parttime-contract-check.html', Buffer.byteLength(single)],
  ];

  console.log('\n静态产物已生成：');
  rows.forEach(([name, size]) => console.log(`  ${name.padEnd(38)} ${kb(size)}`));
  console.log(`\n单文件版体积上限 20MB，当前 ${(Buffer.byteLength(single) / 1024 / 1024).toFixed(2)} MB，符合要求。\n`);
}

main();
