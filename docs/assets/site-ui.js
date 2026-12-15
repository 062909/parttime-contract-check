/**
 * 兼职合同体检 · 静态版 UI 增强（docs / 单文件版共用）
 *
 * 只做「看得见」的改造，不改动 public/app.js 的原有逻辑：
 *   1. 首页「先看样例报告」一键演示（载入样例 → 自动扫描 → 滚到报告）
 *   2. 报告区导航 + 风险条目全部展开，修改建议与话术用高亮区块直接露出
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

  /* ---------------- 2. 全部展开，禁止折叠 ---------------- */

  function keepAllOpen() {
    $$('.finding').forEach(function (f) { f.classList.add('is-open'); });
  }

  function blockCollapse() {
    /* 捕获阶段拦掉 app.js 的折叠点击，让每条风险的建议与话术始终可见 */
    doc.addEventListener('click', function (e) {
      var head = e.target.closest && e.target.closest('.finding-head');
      if (head) {
        e.stopPropagation();
        e.preventDefault();
        return;
      }
      var expandAll = e.target.id === 'btn-expand-all';
      if (expandAll) {
        e.stopPropagation();
        e.preventDefault();
        keepAllOpen();
      }
    }, true);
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

  function buildAggregate(id, title, sub, items, pick, buttonLabel) {
    var sec = doc.createElement('section');
    sec.className = 'agg-sec';
    sec.id = id;

    var h = doc.createElement('h3');
    h.className = 'section-title';
    h.textContent = title;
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
      '复制话术'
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
          var target = doc.getElementById(item.target);
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
      nav.appendChild(el);
    });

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
  }

  /* ---------------- 5. 监听报告重绘 ---------------- */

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
    blockCollapse();
    refreshReport();
    observeReport();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();
})();
