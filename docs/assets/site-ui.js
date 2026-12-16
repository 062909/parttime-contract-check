/**
 * 兼职合同体检 · 静态版 UI 增强（docs / 单文件版共用）
 *
 * 只做「看得见」的改造，不改动 public/app.js 的原有逻辑：
 *   1. 首页「先看样例报告」一键演示（载入样例 → 自动扫描 → 滚到报告）
 *   2. 报告区导航 + 风险条目可折叠（默认展开，吸顶导航带全部展开 / 全部收起）
 *   3. 报告末尾追加「逐条修改建议」「谈判话术」两个汇总区，复制按钮更显眼
 */
(function () {
  'use strict';

  var doc = document;
  var LEVEL_TEXT = { red: '红线', high: '高风险', notice: '注意' };
  var demoRunning = false;

  function $(sel, root) {
    return (root || doc).querySelector(sel);
  }

  function $$(sel, root) {
    return Array.prototype.slice.call((root || doc).querySelectorAll(sel));
  }

  /* ---------------- 1. 先看样例报告 ---------------- */

  function loadSampleText() {
    var list = window.OFFERCHECK_SAMPLES || [];
    if (list.length) return list[0].text;
    return '';
  }

  function waitFor(check, timeoutMs, onDone) {
    var start = Date.now();
    (function loop() {
      if (check()) return onDone(true);
      if (Date.now() - start > timeoutMs) return onDone(false);
      setTimeout(loop, 80);
    })();
  }

  function runDemo() {
    if (demoRunning) return;
    var ta = $('#contract-text');
    var text = loadSampleText();
    if (!ta || !text) {
      window.alert('样例加载失败：找不到内置样例数据，请刷新页面重试。');
      return;
    }

    demoRunning = true;
    var btn = $('#btn-sample-report');
    if (btn) {
      btn.disabled = true;
      btn.dataset.label = btn.textContent;
      btn.textContent = '正在生成报告…';
    }

    ta.value = text;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    $('#btn-analyze').click();

    waitFor(function () {
      return $('#view-report').classList.contains('is-active') && $$('.finding').length > 0;
    }, 6000, function (ok) {
      demoRunning = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = btn.dataset.label || '先看样例报告';
      }
      if (!ok) {
        var err = $('#error-box');
        if (err && err.hidden) {
          err.textContent = '样例报告生成超时，请确认页面已完整加载后重试。';
          err.hidden = false;
        }
        return;
      }
      var nav = $('#report-nav');
      if (nav) nav.scrollIntoView({ behavior: 'smooth', block: 'start' });
      else window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  function bindDemo() {
    var btn = $('#btn-sample-report');
    if (!btn) return;
    btn.addEventListener('click', runDemo);
  }

  /* ---------------- 2. 风险条目展开 / 收起 ---------------- */

  function setCardOpen(finding, open) {
    finding.classList.toggle('is-open', open);
    var head = $('.finding-head', finding);
    if (head) head.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function setAllOpen(open) {
    $$('.finding').forEach(function (f) { setCardOpen(f, open); });
    syncExpandButtons();
  }

  function syncExpandButtons() {
    var all = $$('.finding');
    var opened = all.filter(function (f) { return f.classList.contains('is-open'); }).length;
    var btnOpen = $('#btn-open-all');
    var btnClose = $('#btn-close-all');
    if (btnOpen) btnOpen.disabled = all.length > 0 && opened === all.length;
    if (btnClose) btnClose.disabled = opened === 0;
  }

  function bindCollapse() {
    /* 单条切换由 app.js 处理，这里只同步 aria 状态与顶部按钮 */
    doc.addEventListener('click', function (e) {
      var head = e.target.closest && e.target.closest('.finding-head');
      if (head) {
        var finding = head.parentElement;
        head.setAttribute('aria-expanded', finding.classList.contains('is-open') ? 'true' : 'false');
        syncExpandButtons();
      }
    });

    var btnOpen = $('#btn-open-all');
    var btnClose = $('#btn-close-all');
    if (btnOpen) btnOpen.addEventListener('click', function () { setAllOpen(true); });
    if (btnClose) btnClose.addEventListener('click', function () { setAllOpen(false); });

    syncExpandButtons();
  }

  /* ---------------- 3. 给区块打标记，突出建议与话术 ---------------- */

  var BLOCK_KIND = [
    { match: '原文片段', cls: 'block-snippet' },
    { match: '问题解释', cls: 'block-explain' },
    { match: '法律依据', cls: 'block-basis' },
    { match: '修改建议', cls: 'block-fix' },
    { match: '谈判话术', cls: 'block-script' },
  ];

  function decorateFindings() {
    $$('.finding').forEach(function (finding) {
      finding.classList.add('is-open');
      var head = $('.finding-head', finding);
      if (head) {
        head.setAttribute('aria-expanded', 'true');
        head.setAttribute('title', '点击展开 / 收起本条');
      }
      $$('.block', finding).forEach(function (block) {
        var label = $('.block-label', block);
        var text = label ? label.textContent.trim() : '';

        BLOCK_KIND.forEach(function (kind) {
          if (text.indexOf(kind.match) >= 0) block.classList.add(kind.cls);
        });

        if (block.classList.contains('block-script')) {
          var copy = $('.copy-btn', block);
          if (copy) copy.classList.add('copy-btn-strong');
          if (label && !$('.block-hint', label)) {
            var hint = doc.createElement('span');
            hint.className = 'block-hint no-print';
            hint.textContent = '可直接复制';
            label.appendChild(hint);
          }
        }
      });
    });
  }

  /* ---------------- 4. 报告导航 + 汇总区 ---------------- */

  function collectFindings() {
    return $$('#findings .finding').map(function (el) {
      var card = {
        level: el.getAttribute('data-level') || 'notice',
        name: ($('.finding-name', el) || {}).textContent || '',
        fix: ($('.fix', el) || {}).textContent || '',
        script: '',
      };
      var box = $('.script-box p', el);
      if (box) card.script = box.textContent.trim();
      return card;
    });
  }

  function makeButton(label, copyText, className) {
    var btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = className || 'copy-btn-strong';
    btn.textContent = label;
    btn.setAttribute('data-copy', copyText);
    btn.classList.add('no-print');
    return btn;
  }

  function buildAggregate(id, title, sub, items, pick, buttonLabel, hintText) {
    var sec = doc.createElement('section');
    sec.className = 'agg-sec';
    sec.id = id;

    var h = doc.createElement('h3');
    h.className = 'section-title';
    h.textContent = title;

    /* 提示只在汇总区标题上出现一次，条目里不再重复 */
    if (hintText) {
      var hint = doc.createElement('span');
      hint.className = 'section-hint no-print';
      hint.textContent = hintText;
      h.appendChild(hint);
    }

    var s = doc.createElement('span');
    s.className = 'section-sub';
    s.textContent = sub;
    h.appendChild(s);
    sec.appendChild(h);

    var list = doc.createElement('div');
    list.className = 'agg-list';

    items.forEach(function (item, i) {
      var row = doc.createElement('div');
      row.className = 'agg-item';
      row.setAttribute('data-level', item.level);

      var head = doc.createElement('div');
      head.className = 'agg-head';

      var idx = doc.createElement('span');
      idx.className = 'idx';
      idx.textContent = String(i + 1).padStart(2, '0');

      var badge = doc.createElement('span');
      badge.className = 'badge ' + item.level;
      badge.textContent = LEVEL_TEXT[item.level] || '注意';

      var name = doc.createElement('h4');
      name.textContent = item.name;

      head.appendChild(idx);
      head.appendChild(badge);
      head.appendChild(name);
      row.appendChild(head);

      var p = doc.createElement('p');
      p.className = 'agg-text';
      p.textContent = pick(item);
      row.appendChild(p);

      row.appendChild(makeButton(buttonLabel, pick(item)));
      list.appendChild(row);
    });

    sec.appendChild(list);
    return sec;
  }

  function removeAggregate() {
    $$('.agg-sec').forEach(function (el) { el.parentNode.removeChild(el); });
  }

  function buildReports() {
    var findings = collectFindings();
    var sheet = $('#report-sheet');
    var foot = $('.sheet-foot');
    if (!sheet || !foot) return;

    removeAggregate();
    if (!findings.length) return;

    var fixes = buildAggregate(
      'sec-fixes',
      '三、逐条修改建议',
      '把每一句替换成下面的写法，风险即刻消除',
      findings,
      function (it) { return it.fix; },
      '复制建议'
    );

    var scripts = buildAggregate(
      'sec-scripts',
      '四、谈判话术',
      '点「复制」直接发给对方，不用自己想措辞',
      findings,
      function (it) { return it.script; },
      '复制话术',
      '可直接复制'
    );

    foot.parentNode.insertBefore(fixes, foot);
    foot.parentNode.insertBefore(scripts, foot);
  }

  function buildNav() {
    var view = $('#view-report');
    if (!view || $('#report-nav')) return;

    var nav = doc.createElement('nav');
    nav.id = 'report-nav';
    nav.className = 'rep-nav no-print';
    nav.setAttribute('aria-label', '报告内导航');

    var links = [
      { label: '风险清单', target: 'sec-risks' },
      { label: '修改建议', target: 'sec-fixes' },
      { label: '谈判话术', target: 'sec-scripts' },
      { label: '纠纷材料', action: 'dispute' },
    ];

    links.forEach(function (item) {
      var el = doc.createElement(item.action ? 'button' : 'a');
      el.className = 'rep-nav-item';
      el.textContent = item.label;

      if (item.action === 'dispute') {
        el.type = 'button';
        el.setAttribute('data-nav', 'dispute');
        el.addEventListener('click', function () {
          $('#btn-to-dispute').click();
        });
      } else {
        el.href = '#' + item.target;
        el.setAttribute('data-nav', item.target);
        el.addEventListener('click', function (e) {
          e.preventDefault();
          /* 跳到建议 / 话术时先把风险卡全部展开，避免看到收起的空块 */
          setAllOpen(true);
          var target = doc.getElementById(item.target);
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
      nav.appendChild(el);
    });

    var actions = doc.createElement('div');
    actions.className = 'rep-nav-actions';

    [
      { id: 'btn-open-all', label: '全部展开' },
      { id: 'btn-close-all', label: '全部收起' },
    ].forEach(function (cfg) {
      var b = doc.createElement('button');
      b.type = 'button';
      b.id = cfg.id;
      b.className = 'rep-nav-btn';
      b.textContent = cfg.label;
      actions.appendChild(b);
    });
    nav.appendChild(actions);

    var toolbar = $('.report-toolbar', view);
    if (toolbar && toolbar.nextSibling) view.insertBefore(nav, toolbar.nextSibling);
    else view.insertBefore(nav, view.firstChild);
  }

  function tagRiskHeading() {
    var heads = $$('#view-report .section-title');
    heads.forEach(function (h) {
      if (h.textContent.indexOf('风险条款明细') >= 0) h.id = 'sec-risks';
      if (h.textContent.indexOf('原文对照') >= 0) h.id = 'sec-source';
    });
  }

  function refreshReport() {
    tagRiskHeading();
    buildNav();
    decorateFindings();
    buildReports();
    syncExpandButtons();
  }

  /* ---------------- 4.5 .docx 本地读取（ZIP + DecompressionStream + DOMParser） ---------------- */

  var DOCX_MAX_MB = 20;
  var W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  function DocxError(message) {
    this.name = 'DocxError';
    this.message = message;
  }
  DocxError.prototype = Object.create(Error.prototype);

  function bytesOf(buf) {
    return new Uint8Array(buf);
  }

  function startsWith(buf, bytes) {
    var view = bytesOf(buf);
    if (view.length < bytes.length) return false;
    for (var i = 0; i < bytes.length; i += 1) if (view[i] !== bytes[i]) return false;
    return true;
  }

  var isZip = function (buf) { return startsWith(buf, [0x50, 0x4b, 0x03, 0x04]); };
  var isOle = function (buf) { return startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0]); };

  /** 读 ZIP 中央目录，返回 文件名 → 条目 */
  function readZipEntries(buf) {
    var view = bytesOf(buf);
    var dv = new DataView(view.buffer, view.byteOffset, view.byteLength);
    var eocd = -1;
    var min = Math.max(0, view.byteLength - 65558);
    for (var i = view.byteLength - 22; i >= min; i -= 1) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new DocxError('这个文件不是有效的 .docx（ZIP 结构损坏），请用 Word / WPS 重新导出后再试');

    var count = dv.getUint16(eocd + 10, true);
    var off = dv.getUint32(eocd + 16, true);
    var entries = {};
    var decoder = new TextDecoder('utf-8');

    for (var n = 0; n < count; n += 1) {
      if (off + 46 > view.byteLength || dv.getUint32(off, true) !== 0x02014b50) {
        throw new DocxError('这个 .docx 的 ZIP 目录已损坏，请在 Word / WPS 里重新保存后重试');
      }
      var method = dv.getUint16(off + 10, true);
      var compSize = dv.getUint32(off + 20, true);
      var nameLen = dv.getUint16(off + 28, true);
      var extraLen = dv.getUint16(off + 30, true);
      var commentLen = dv.getUint16(off + 32, true);
      var localOff = dv.getUint32(off + 42, true);
      var name = decoder.decode(view.subarray(off + 46, off + 46 + nameLen));
      entries[name] = { method: method, compSize: compSize, localOff: localOff };
      off += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  function zipEntryData(buf, entry) {
    var view = bytesOf(buf);
    var dv = new DataView(view.buffer, view.byteOffset, view.byteLength);
    if (dv.getUint32(entry.localOff, true) !== 0x04034b50) {
      throw new DocxError('这个 .docx 的文件头损坏，请重新导出后再试');
    }
    var nameLen = dv.getUint16(entry.localOff + 26, true);
    var extraLen = dv.getUint16(entry.localOff + 28, true);
    var start = entry.localOff + 30 + nameLen + extraLen;
    return view.subarray(start, start + entry.compSize);
  }

  function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'function') {
      return Promise.reject(new DocxError('当前浏览器不支持解压 .docx，请换用较新的 Chrome / Edge / Safari'));
    }
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).arrayBuffer().then(function (buf) {
      return new Uint8Array(buf);
    }, function () {
      throw new DocxError('这个 .docx 解压失败，文件可能已损坏或被加密');
    });
  }

  /** 段落取文本：w:t 文本、w:tab 制表、w:br 换行，跳过 w:del / w:delText 删除内容 */
  function paragraphText(node) {
    var out = '';
    (function walk(parent) {
      var children = parent.childNodes;
      for (var i = 0; i < children.length; i += 1) {
        var child = children[i];
        if (child.nodeType !== 1) continue;
        var ln = child.localName;
        if (ln === 'del' || ln === 'moveFrom') continue;
        if (ln === 'delText' || ln === 'instrText') continue;
        if (ln === 'pPr' || ln === 'rPr' || ln === 'sectPr') continue;
        if (ln === 't') { out += child.textContent; continue; }
        if (ln === 'tab') { out += '\t'; continue; }
        if (ln === 'br' || ln === 'cr') { out += '\n'; continue; }
        walk(child);
      }
    })(node);
    return out;
  }

  function tableText(tbl) {
    var lines = [];
    var rows = tbl.getElementsByTagNameNS(W_NS, 'tr');
    for (var r = 0; r < rows.length; r += 1) {
      var cells = rows[r].getElementsByTagNameNS(W_NS, 'tc');
      var parts = [];
      for (var c = 0; c < cells.length; c += 1) {
        var ps = cells[c].getElementsByTagNameNS(W_NS, 'p');
        var cell = [];
        for (var p = 0; p < ps.length; p += 1) cell.push(paragraphText(ps[p]));
        parts.push(cell.join(' ').trim());
      }
      lines.push(parts.join(' | '));
    }
    return lines.join('\n');
  }

  function documentXmlToText(xmlString) {
    var parsed = new DOMParser().parseFromString(xmlString, 'application/xml');
    if (parsed.getElementsByTagName('parsererror').length) {
      throw new DocxError('这个 .docx 的正文 XML 解析失败，文件可能已损坏');
    }
    var bodies = parsed.getElementsByTagNameNS(W_NS, 'body');
    if (!bodies.length) throw new DocxError('这个 .docx 里没有找到正文（word/document.xml）');

    var body = bodies[0];
    var out = [];
    for (var i = 0; i < body.childNodes.length; i += 1) {
      var node = body.childNodes[i];
      if (node.nodeType !== 1) continue;
      if (node.localName === 'p') { out.push(paragraphText(node)); continue; }
      if (node.localName === 'tbl') { out.push(tableText(node)); continue; }
    }

    var text = out.join('\n')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \u00a0]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (text.replace(/[\s\p{P}\p{S}]/gu, '').length < 2) {
      throw new DocxError('这个 .docx 里没有提取到文字（可能是扫描图片拼成的文档），可以截图后用图片识别');
    }
    return text;
  }

  /** 读取 .docx 正文；失败抛出 DocxError（message 直接用于界面提示） */
  function readDocxFile(file) {
    if (file.size > DOCX_MAX_MB * 1024 * 1024) {
      return Promise.reject(new DocxError('文件超过 ' + DOCX_MAX_MB + 'MB，请拆分或压缩后再上传'));
    }
    return file.arrayBuffer().then(function (buf) {
      if (isOle(buf)) {
        return Promise.reject(new DocxError('这个文件其实是旧版 .doc 或被加密的 Word 文档，浏览器无法读取。请用 Word / WPS 另存为 .docx，或直接复制文字 / 截图识别'));
      }
      if (!isZip(buf)) {
        return Promise.reject(new DocxError('这个文件不是有效的 .docx（缺少 ZIP 结构），请确认后缀名后重新导出'));
      }

      var entries = readZipEntries(buf);
      var target = entries['word/document.xml'];
      if (!target) {
        return Promise.reject(new DocxError('这个 .docx 里没有找到正文（word/document.xml），可能不是 Word 文档或已损坏'));
      }

      var raw = zipEntryData(buf, target);
      var dataPromise = target.method === 0 ? Promise.resolve(raw) : inflateRaw(raw);
      return dataPromise.then(function (bytes) {
        return documentXmlToText(new TextDecoder('utf-8').decode(bytes));
      });
    });
  }

  /* ---- 上传入口整合：.docx / .doc / 图片共存 ---- */

  function docxStatusEl() {
    var el = $('#docx-status');
    if (el) return el;
    var panel = $('#upload-panel');
    if (!panel) return null;
    el = doc.createElement('div');
    el.id = 'docx-status';
    el.className = 'docx-status';
    el.setAttribute('aria-live', 'polite');
    el.hidden = true;
    var anchor = $('#ocr-progress');
    if (anchor && anchor.parentNode === panel) panel.insertBefore(el, anchor.nextSibling);
    else panel.appendChild(el);
    return el;
  }

  function showDocStatus(html) {
    var el = docxStatusEl();
    if (!el) return;
    el.hidden = false;
    el.innerHTML = html;
  }

  function appendDocxText(text) {
    var ta = $('#contract-text');
    if (!ta) return;
    var current = ta.value.replace(/\s+$/, '');
    ta.value = current ? current + '\n\n' + text : text;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function docKind(file) {
    var name = (file.name || '').toLowerCase();
    if (name.endsWith('.docx')) return 'docx';
    if (name.endsWith('.doc')) return 'doc';
    return 'other';
  }

  function handleDocs(files) {
    var docs = files.filter(function (f) { return docKind(f) !== 'other'; });
    if (!docs.length) return;

    var lines = [];
    var total = docs.length;

    function run(i) {
      if (i >= total) {
        showDocStatus(lines.join('<br>'));
        return;
      }
      var file = docs[i];
      showDocStatus(lines.concat('正在读取第 ' + (i + 1) + '/' + total + ' 个文件：' + esc(file.name)).join('<br>'));

      var promise;
      if (docKind(file) === 'doc') {
        promise = Promise.reject(new DocxError('旧版 .doc 浏览器无法读取，请用 Word / WPS 另存为 .docx，或复制文字 / 截图识别'));
      } else {
        promise = readDocxFile(file);
      }

      promise.then(function (text) {
        appendDocxText(text);
        lines.push('✓ ' + esc(file.name) + '：读取成功，' + text.replace(/\s/g, '').length + ' 字，已填入文本框（未自动扫描）');
        run(i + 1);
      }, function (err) {
        var msg = (err && err.message) || '读取失败，请重试';
        lines.push('<span class="docx-err">✕ ' + esc(file.name) + '：' + esc(msg) + '</span>');
        run(i + 1);
      });
    }

    run(0);
  }

  function splitFiles(fileList) {
    var all = Array.prototype.slice.call(fileList || []);
    var images = [];
    var docs = [];
    all.forEach(function (f) {
      if (docKind(f) !== 'other') docs.push(f);
      else images.push(f);
    });
    return { images: images, docs: docs };
  }

  function bindDocxUpload() {
    var input = $('#file-input');
    var zone = $('#drop-zone');
    if (!input || !zone) return;

    if (input.getAttribute('accept') !== 'image/png,image/jpeg,image/webp,.docx,.doc') {
      input.setAttribute('accept', 'image/png,image/jpeg,image/webp,.docx,.doc');
    }

    /* 文件选择：把 .docx / .doc 摘出来，其余图片原样交给现有 OCR 流程 */
    input.addEventListener('change', function () {
      var parts = splitFiles(input.files);
      if (!parts.docs.length) return;

      var dt = new DataTransfer();
      parts.images.forEach(function (f) { dt.items.add(f); });
      input.files = dt.files;
      handleDocs(parts.docs);
    }, true);

    /* 拖拽：自己拆包，再把图片用合成事件交回现有逻辑 */
    zone.addEventListener('drop', function (e) {
      if (e.__docSplit) return;
      var dtIn = e.dataTransfer;
      if (!dtIn || !dtIn.files || !dtIn.files.length) return;
      var parts = splitFiles(dtIn.files);
      if (!parts.docs.length) return;

      e.preventDefault();
      e.stopPropagation();
      zone.classList.remove('is-over');
      handleDocs(parts.docs);

      if (parts.images.length) {
        var dt = new DataTransfer();
        parts.images.forEach(function (f) { dt.items.add(f); });
        var synthetic = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
        synthetic.__docSplit = true;
        zone.dispatchEvent(synthetic);
      }
    }, true);
  }

  /* ---------------- 5. 仲裁申请书：文档式预览 + .doc / .docx ---------------- */

  var ARB_HEADINGS = ['仲裁请求', '事实与理由'];

  function isItemLine(line) {
    return /^（\d+）/.test(line) || /^\d+[.、]/.test(line) || /^·/.test(line);
  }

  /** 把纯文本模板解析成段落结构，预览 / .doc / .docx 共用同一份模型 */
  function parseArbitration(template) {
    var raw = String(template || '').replace(/\r\n?/g, '\n');
    var chunks = raw.split(/\n{2,}/).map(function (c) {
      return c.split('\n').map(function (l) { return l.replace(/\s+$/, ''); }).filter(function (l, i, arr) {
        return l.length > 0 || i < arr.length - 1;
      });
    }).filter(function (c) { return c.length && c.join('').trim(); });

    var model = { title: '', blocks: [] };
    if (!chunks.length) return model;

    model.title = chunks[0][0].trim();
    chunks[0] = chunks[0].slice(1);
    if (chunks[0] && !chunks[0].length) chunks.shift();

    chunks.forEach(function (lines) {
      if (!lines.length) return;
      var head = lines[0].trim();

      if (head === '仲裁请求' || head === '事实与理由') {
        model.blocks.push({ type: 'h2', text: head });
        pushParagraphs(model, lines.slice(1));
        return;
      }
      if (/^申请人[:：]/.test(head)) {
        model.blocks.push({ type: 'h2', text: '申请人信息' });
        pushParagraphs(model, lines);
        return;
      }
      if (/^被申请人/.test(head)) {
        model.blocks.push({ type: 'h2', text: '被申请人' });
        pushParagraphs(model, lines);
        return;
      }
      if (/^[—\-–]{3,}.*[—\-–]{3,}$/.test(head)) {
        model.blocks.push({ type: 'note-title', text: head });
        pushParagraphs(model, lines.slice(1), true);
        return;
      }
      if (/^附[:：]/.test(head)) {
        model.blocks.push({ type: 'h2', text: '附：' });
        pushParagraphs(model, lines.slice(1));
        return;
      }
      pushParagraphs(model, lines);
    });

    return model;
  }

  /** 段内把硬换行的行合并成段，条目行（1. /（1）/·）与字段行单独成段 */
  var FIELD_LABEL = /^(统一社会信用代码|住所地|地址|法定代表人|负责人|联系电话|身份证号|住址|附[:：]|此致)/;

  function pushParagraphs(model, lines, isNote) {
    var buf = [];
    function flush() {
      if (!buf.length) return;
      model.blocks.push({ type: isNote ? 'note' : 'p', text: buf.join('') });
      buf = [];
    }
    lines.forEach(function (line) {
      var t = line.trim();
      if (!t) { flush(); return; }
      if (isItemLine(t)) {
        flush();
        model.blocks.push({ type: isNote ? 'note-item' : 'item', text: t });
        return;
      }
      if (/^(此致|申请人（签名）|日期：)/.test(t)) {
        flush();
        model.blocks.push({ type: isNote ? 'note' : 'p', text: t });
        return;
      }
      /* 上一行已经是句末，或本行是新的表单字段，就不再并入一段 */
      if (buf.length) {
        var prev = buf[buf.length - 1];
        if (/[。！？]$/.test(prev) || FIELD_LABEL.test(t)) flush();
      }
      buf.push(t);
    });
    flush();
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 预览 DOM */
  function renderArbPreview(model) {
    var art = doc.createElement('article');
    art.className = 'arb-preview';
    art.id = 'arb-preview';

    var h1 = doc.createElement('h1');
    h1.className = 'arb-title';
    h1.textContent = model.title;
    art.appendChild(h1);

    model.blocks.forEach(function (b) {
      var el;
      if (b.type === 'h2') {
        el = doc.createElement('h2');
        el.className = 'arb-h';
      } else if (b.type === 'note-title') {
        el = doc.createElement('p');
        el.className = 'arb-note-title';
      } else if (b.type === 'note') {
        el = doc.createElement('p');
        el.className = 'arb-note';
      } else if (b.type === 'note-item') {
        el = doc.createElement('p');
        el.className = 'arb-note arb-note-item';
      } else if (b.type === 'item') {
        el = doc.createElement('p');
        el.className = 'arb-item';
      } else {
        el = doc.createElement('p');
        el.className = 'arb-p';
      }
      el.textContent = b.text;
      art.appendChild(el);
    });

    return art;
  }

  /* ---- .doc：Word 兼容 HTML ---- */

  function buildDocHtml(model) {
    var body = model.blocks.map(function (b) {
      if (b.type === 'h2') return '<h2>' + esc(b.text) + '</h2>';
      if (b.type === 'note-title') return '<p class="note-title">' + esc(b.text) + '</p>';
      if (b.type === 'note') return '<p class="note">' + esc(b.text) + '</p>';
      if (b.type === 'note-item') return '<p class="note item">' + esc(b.text) + '</p>';
      if (b.type === 'item') return '<p class="item">' + esc(b.text) + '</p>';
      return '<p>' + esc(b.text) + '</p>';
    }).join('\n');

    return '<html xmlns:o="urn:schemas-microsoft-com:office:office" ' +
      'xmlns:w="urn:schemas-microsoft-com:office:word" ' +
      'xmlns="http://www.w3.org/TR/REC-html40">\n' +
      '<head>\n<meta charset="utf-8">\n<title>' + esc(model.title) + '</title>\n' +
      '<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View>' +
      '<w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->\n' +
      '<style>\n' +
      '@page { size: A4; margin: 2.54cm 3.17cm; }\n' +
      'body { font-family: SimSun, "宋体", serif; font-size: 12pt; line-height: 1.8; color: #000; }\n' +
      'h1 { font-family: SimSun, "宋体", serif; font-size: 15pt; font-weight: bold; text-align: center; ' +
      'margin: 0 0 18pt; letter-spacing: 2pt; }\n' +
      'h2 { font-size: 12pt; font-weight: bold; margin: 14pt 0 6pt; }\n' +
      'p { margin: 0 0 7pt; text-align: justify; }\n' +
      'p.item { margin: 0 0 4pt; }\n' +
      'p.note-title { font-weight: bold; margin: 14pt 0 4pt; }\n' +
      'p.note { font-size: 10.5pt; color: #444; margin: 0 0 3pt; }\n' +
      '</style>\n</head>\n<body>\n' +
      '<h1>' + esc(model.title) + '</h1>\n' + body + '\n</body>\n</html>\n';
  }

  /* ---- .docx：最小 OOXML + 自带 ZIP 打包（无任何外部依赖） ---- */

  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n += 1) {
      var c = n;
      for (var k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function utf8(str) {
    return new TextEncoder().encode(str);
  }

  /** 生成一个 store（不压缩）方式的 zip，兼容 Word / 各类解压工具 */
  function zipStore(files) {
    var chunks = [];
    var central = [];
    var offset = 0;
    var now = new Date();
    var time = ((now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)) & 0xffff;
    var date = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;

    files.forEach(function (f) {
      var nameBytes = utf8(f.name);
      var data = f.data;
      var crc = crc32(data);

      var local = new Uint8Array(30 + nameBytes.length);
      var dv = new DataView(local.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true); // UTF-8 文件名
      dv.setUint16(8, 0, true);      // store
      dv.setUint16(10, time, true);
      dv.setUint16(12, date, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, data.length, true);
      dv.setUint32(22, data.length, true);
      dv.setUint16(26, nameBytes.length, true);
      dv.setUint16(28, 0, true);
      local.set(nameBytes, 30);

      chunks.push(local, data);

      var cd = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, time, true);
      cv.setUint16(14, date, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      cd.set(nameBytes, 46);
      central.push(cd);

      offset += local.length + data.length;
    });

    var centralSize = central.reduce(function (s, c) { return s + c.length; }, 0);
    var end = new Uint8Array(22);
    var ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);

    var all = chunks.concat(central, [end]);
    var total = all.reduce(function (s, a) { return s + a.length; }, 0);
    var out = new Uint8Array(total);
    var pos = 0;
    all.forEach(function (a) { out.set(a, pos); pos += a.length; });
    return out;
  }

  function para(text, opts) {
    opts = opts || {};
    var pPr = '<w:pPr>' +
      '<w:spacing w:before="' + (opts.before || 0) + '" w:after="' + (opts.after || 0) + '"' +
      ' w:line="' + (opts.line || 432) + '" w:lineRule="auto"/>' +
      (opts.center ? '<w:jc w:val="center"/>' : '') +
      '<w:rPr>' + runProps(opts) + '</w:rPr>' +
      '</w:pPr>';
    return '<w:p>' + pPr + '<w:r><w:rPr>' + runProps(opts) + '</w:rPr>' +
      '<w:t xml:space="preserve">' + esc(text) + '</w:t></w:r></w:p>';
  }

  function runProps(opts) {
    return '<w:rFonts w:ascii="SimSun" w:eastAsia="SimSun" w:hAnsi="SimSun"/>' +
      (opts.bold ? '<w:b/>' : '') +
      '<w:sz w:val="' + (opts.size || 24) + '"/>' +
      '<w:szCs w:val="' + (opts.size || 24) + '"/>' +
      (opts.color ? '<w:color w:val="' + opts.color + '"/>' : '');
  }

  function buildDocxParts(model) {
    var body = model.blocks.map(function (b) {
      if (b.type === 'h2') return para(b.text, { bold: true, size: 24, before: 280, after: 120 });
      if (b.type === 'note-title') return para(b.text, { bold: true, size: 21, before: 280, after: 80, color: '444444' });
      if (b.type === 'note') return para(b.text, { size: 21, after: 60, color: '444444', line: 384 });
      if (b.type === 'note-item') return para(b.text, { size: 21, after: 60, color: '444444', line: 384 });
      if (b.type === 'item') return para(b.text, { size: 24, after: 80 });
      return para(b.text, { size: 24, after: 140 });
    }).join('');

    var documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:body>' +
      para(model.title, { bold: true, size: 30, center: true, after: 360, line: 432 }) +
      body +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" ' +
      'w:header="851" w:footer="992" w:gutter="0"/></w:sectPr>' +
      '</w:body></w:document>';

    var stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults><w:rPrDefault><w:rPr>' +
      '<w:rFonts w:ascii="SimSun" w:eastAsia="SimSun" w:hAnsi="SimSun"/>' +
      '<w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:line="432" w:lineRule="auto"/></w:pPr></w:pPrDefault>' +
      '</w:docDefaults></w:styles>';

    var contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '</Types>';

    var rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>';

    var docRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';

    return [
      { name: '[Content_Types].xml', data: utf8(contentTypes) },
      { name: '_rels/.rels', data: utf8(rels) },
      { name: 'word/document.xml', data: utf8(documentXml) },
      { name: 'word/styles.xml', data: utf8(stylesXml) },
      { name: 'word/_rels/document.xml.rels', data: utf8(docRels) },
    ];
  }

  function buildDocx(model) {
    return zipStore(buildDocxParts(model));
  }

  function saveBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = doc.createElement('a');
    a.href = url;
    a.download = filename;
    doc.body.appendChild(a);
    a.click();
    doc.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  function currentArbModel() {
    var pre = $('#template-text');
    var text = (window.__arbTemplate || (pre && pre.dataset.raw) || '');
    if (!text) {
      var d = $('#dispute-body');
      text = d ? (d.dataset.template || '') : '';
    }
    return parseArbitration(text);
  }

  /** 模型 → 纯文本：与预览逐段一致，供「复制全文」使用 */
  function modelToText(model) {
    var out = [model.title, ''];
    model.blocks.forEach(function (b) {
      if (b.type === 'h2') {
        out.push(b.text);
        out.push('');
      } else if (b.type === 'note-title') {
        out.push(b.text);
        out.push('');
      } else {
        out.push(b.text);
      }
    });
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  function copyPlain(text, btn) {
    function done() {
      if (!btn) return;
      var old = btn.textContent;
      btn.textContent = '已复制';
      btn.classList.add('is-done');
      setTimeout(function () { btn.textContent = old; btn.classList.remove('is-done'); }, 1600);
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(); });
      return;
    }
    fallback();

    function fallback() {
      var ta = doc.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      doc.body.appendChild(ta);
      ta.select();
      try { doc.execCommand('copy'); } catch (e) { /* 忽略 */ }
      doc.body.removeChild(ta);
      done();
    }
  }

  function bindArbTools() {
    var tools = $('.template-tools');
    if (!tools || tools.dataset.arbBound === '1') return;
    tools.dataset.arbBound = '1';
    tools.innerHTML = '';

    var copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-mini';
    copyBtn.id = 'btn-copy-arb';
    copyBtn.textContent = '复制全文';
    tools.appendChild(copyBtn);

    var docBtn = doc.createElement('button');
    docBtn.type = 'button';
    docBtn.className = 'btn btn-mini';
    docBtn.id = 'btn-download-doc';
    docBtn.textContent = '下载 .doc';
    tools.appendChild(docBtn);

    var docxBtn = doc.createElement('button');
    docxBtn.type = 'button';
    docxBtn.className = 'btn btn-mini btn-primary';
    docxBtn.id = 'btn-download-docx';
    docxBtn.textContent = '下载 .docx';
    tools.appendChild(docxBtn);

    docBtn.addEventListener('click', function () {
      var model = currentArbModel();
      saveBlob(new Blob(['\ufeff' + buildDocHtml(model)], { type: 'application/msword;charset=utf-8' }),
        '劳动人事争议仲裁申请书.doc');
    });

    copyBtn.addEventListener('click', function () {
      copyPlain(modelToText(currentArbModel()), copyBtn);
    });

    docxBtn.addEventListener('click', function () {
      var model = currentArbModel();
      saveBlob(new Blob([buildDocx(model)], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }), '劳动人事争议仲裁申请书.docx');
    });
  }

  function enhanceDispute() {
    var pre = $('#template-text');
    if (!pre || pre.dataset.arbDone === '1') {
      bindArbTools();
      return;
    }

    /* app.js 把纯文本模板写进 <pre>，这里换成文档式预览 */
    window.__arbTemplate = pre.textContent || '';
    var model = parseArbitration(window.__arbTemplate);
    var art = renderArbPreview(model);
    pre.parentNode.replaceChild(art, pre);
    bindArbTools();
  }

  function observeDispute() {
    var body = $('#dispute-body');
    if (!body) return;
    var timer = null;
    new MutationObserver(function () {
      clearTimeout(timer);
      timer = setTimeout(enhanceDispute, 30);
    }).observe(body, { childList: true, subtree: true });
  }

  /* ---------------- 6. 监听报告重绘 ---------------- */

  function observeReport() {
    var findings = $('#findings');
    if (!findings) return;
    var timer = null;
    var observer = new MutationObserver(function () {
      clearTimeout(timer);
      timer = setTimeout(refreshReport, 30);
    });
    observer.observe(findings, { childList: true });
  }

  function trackTopbar() {
    /* 顶栏是吸顶的，导航与锚点要避开它的高度 */
    var topbar = $('.topbar');
    if (!topbar) return;
    function sync() {
      doc.documentElement.style.setProperty('--nav-top', topbar.offsetHeight + 'px');
    }
    sync();
    window.addEventListener('resize', sync);
  }

  function init() {
    trackTopbar();
    bindDemo();
    bindDocxUpload();
    refreshReport();
    bindCollapse();
    observeReport();
    observeDispute();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();

  /* 供自测使用：解析 / .doc / .docx 生成器 */
  window.OfferCheckStatic = window.OfferCheckStatic || {};
  window.OfferCheckStatic.arbitration = {
    parse: parseArbitration,
    toText: modelToText,
    buildDocHtml: buildDocHtml,
    buildDocx: buildDocx,
    buildDocxParts: buildDocxParts,
  };
})();
