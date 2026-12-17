/* 兼职合同体检 · 前端逻辑（无框架、无构建） */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const state = {
    text: '',
    report: null,
    dispute: null,
    sourceMode: 'highlight',
    samples: [],
    ocr: [],
    ocrBusy: false,
    ocrReady: false,
  };

  const LEVEL_TEXT = { red: '红线', high: '高风险', notice: '注意' };
  const LEVEL_RANK = { red: 3, high: 2, notice: 1 };
  const OCR_MAX_FILES = 6;
  const OCR_MAX_MB = 10;
  let ocrSeq = 0;

  /* ---------------- 基础工具 ---------------- */
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('is-show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove('is-show');
      setTimeout(() => { el.hidden = true; }, 220);
    }, 2000);
  }

  async function copyText(text, btn) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      if (btn) {
        const old = btn.textContent;
        btn.textContent = '已复制';
        btn.classList.add('is-done');
        setTimeout(() => { btn.textContent = old; btn.classList.remove('is-done'); }, 1600);
      } else {
        toast('已复制到剪贴板');
      }
      return true;
    } catch (err) {
      toast('复制失败，请手动选中文字复制');
      return false;
    }
  }

  function download(filename, content) {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('已下载 ' + filename);
  }

  function showError(box, msg) {
    const el = typeof box === 'string' ? $(box) : box;
    el.textContent = msg;
    el.hidden = false;
  }

  function clearError(box) {
    const el = typeof box === 'string' ? $(box) : box;
    el.hidden = true;
    el.textContent = '';
  }

  async function postJSON(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      throw new Error(`服务返回异常（HTTP ${res.status}），请确认本地服务仍在运行`);
    }
    if (!res.ok || !data || data.ok === false) {
      throw new Error((data && data.error) || `请求失败（HTTP ${res.status}）`);
    }
    return data;
  }

  /* ---------------- 视图切换 ---------------- */
  function switchView(name) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('is-active'));
    const view = $('#view-' + name);
    if (view) view.classList.add('is-active');
    document.querySelectorAll('.tab').forEach((t) => {
      t.classList.toggle('is-active', t.dataset.view === name);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function enableTabs() {
    document.querySelectorAll('.tab').forEach((t) => {
      if (t.dataset.view !== 'input') t.disabled = false;
    });
  }

  /* ---------------- 原文高亮 ---------------- */
  function mergeRanges(list) {
    const sorted = list.slice().sort((a, b) => a.start - b.start || b.end - a.end);
    const out = [];
    sorted.forEach((r) => {
      const last = out[out.length - 1];
      if (last && r.start < last.end) {
        last.end = Math.max(last.end, r.end);
        if (LEVEL_RANK[r.level] > LEVEL_RANK[last.level]) last.level = r.level;
      } else {
        out.push({ start: r.start, end: r.end, level: r.level });
      }
    });
    return out;
  }

  function renderSource() {
    const el = $('#source-text');
    const report = state.report;
    if (!report) return;
    if (state.sourceMode === 'plain') {
      el.textContent = state.text;
      return;
    }
    const ranges = mergeRanges(report.highlights || []);
    let html = '';
    let cursor = 0;
    ranges.forEach((r) => {
      if (r.start > cursor) html += esc(state.text.slice(cursor, r.start));
      const part = esc(state.text.slice(r.start, r.end));
      html += `<mark data-level="${r.level}">${part}</mark>`;
      cursor = r.end;
    });
    html += esc(state.text.slice(cursor));
    el.innerHTML = html;
  }

  function snippetHTML(sn) {
    const text = sn.text || '';
    const hit = sn.hit;
    if (!hit || hit.end <= hit.start) return esc(text);
    return `${esc(text.slice(0, hit.start))}<mark>${esc(text.slice(hit.start, hit.end))}</mark>${esc(text.slice(hit.end))}`;
  }

  /* ---------------- 报告渲染 ---------------- */
  /* 0 命中不代表「健康」：规则库只匹配已知条款，必须人工核对这 6 项 */
  const MANUAL_CHECK_ITEMS = [
    ['谁付培训费', '培训费、服装费、体检费由谁承担？公司出钱且不设「做不满就赔」才正常。'],
    ['工作时间 / 加班', '每天几小时、每周几天？加班要不要审批、有没有加班费？'],
    ['请假与休息', '能不能请假、怎么请？有没有休息日、请假是否扣钱？'],
    ['押金 / 扣证', '有没有押金、保证金、设备押金？身份证原件是否要交给公司？'],
    ['工资发放', '多少钱一小时/一月、每月几号发、怎么发（转账还是现金）？'],
    ['离职条件', '提前多久说、要不要公司同意、没做满是否扣钱？'],
  ];

  function renderManualCheck() {
    $('#manual-check').innerHTML = `
      <div class="manual-head">人工核对清单<span>规则库只能匹配文字，以下 6 项请自己确认</span></div>
      <ol class="manual-list">
        ${MANUAL_CHECK_ITEMS.map(([t, d]) => `<li><b>${esc(t)}</b><span>${esc(d)}</span></li>`).join('')}
      </ol>`;
  }

  /* ---------------- 签前结论 / 分享摘要 ---------------- */
  function conclusionLine(report) {
    const c = report.meta.counts;
    if (!report.meta.total) return '未命中已知风险，仍需人工核对 6 项。';
    if (c.red > 0) return `不建议直接签：先要求删除或修改这 ${c.red} 条红线。`;
    if (c.high > 0) return `建议先问清这 ${c.high} 条高风险再签。`;
    return `可以签，但建议补明确这 ${c.notice} 条。`;
  }

  function shortQuote(f) {
    const t = (f.snippets && f.snippets[0] && f.snippets[0].text) || '';
    return t.length > 80 ? `${t.slice(0, 80)}…` : t;
  }

  function shortWhy(f) {
    const t = f.explain || '';
    const cut = t.split('。')[0];
    return (cut || t).slice(0, 120);
  }

  function renderConclusion(report) {
    $('#conclusion-line').textContent = conclusionLine(report);
    const top = report.findings.slice(0, 3);
    $('#conclusion-cards').innerHTML = top.length
      ? top.map((f, i) => `
        <div class="conclusion-card" data-level="${f.level}">
          <div class="cc-head">
            <span class="cc-no">${i + 1}</span>
            <span class="badge ${f.level}">${LEVEL_TEXT[f.level]}</span>
            <span class="cc-name">${esc(f.name)}</span>
          </div>
          <p class="cc-quote">${esc(shortQuote(f))}</p>
          <p class="cc-why"><span>为什么</span>${esc(shortWhy(f))}</p>
          <p class="cc-ask"><span>怎么问</span>${esc(f.script)}</p>
          <button class="btn btn-mini no-print cc-copy" type="button" data-copy="${esc(f.script)}">复制这句</button>
        </div>`).join('')
      : `<p class="cc-empty">没有命中已知风险条款。请按下面的 6 项清单核对：培训费谁付、工时与加班、请假休息、押金 / 扣证、工资发放、离职条件。</p>`;
  }

  function shareLines(report) {
    const top = report.findings.slice(0, 3);
    if (!top.length) {
      return [
        '1. 确认谁付培训费：公司承担才正常，不交「入职就退」的培训费。',
        '2. 确认工时与发薪：每天几小时、每小时多少钱、每月几号发。',
        '3. 确认押金与证件：不交押金、不交身份证原件、离职条件写清楚。',
      ];
    }
    return top.map((f, i) => `${i + 1}. 【${LEVEL_TEXT[f.level]}】${f.name}：${f.fix}`);
  }

  function renderShare(report) {
    const lines = shareLines(report);
    state.shareText = `签前 3 件事\n${lines.join('\n')}`;
    $('#share-card').innerHTML = `
      <p class="share-title">签前 3 件事</p>
      <ol class="share-list">${lines.map((l) => `<li>${esc(l.replace(/^\d+\.\s*/, ''))}</li>`).join('')}</ol>
      <p class="share-foot">兼职合同体检 · 27 条规则本地比对 · 不构成法律意见</p>`;
  }

  function verdictText(report) {
    const c = report.meta.counts;
    if (!report.meta.total) {
      return '<strong>未命中已知风险条款，需人工复核。</strong>规则库只能匹配已知的合同条款写法，无法判断口头承诺、聊天记录和实际履行情况。请对照下方 6 项核对清单逐条确认，并把口头承诺补进书面协议。';
    }
    const reds = report.findings.filter((f) => f.level === 'red').map((f) => f.name);
    let text = `共发现 <strong>${report.meta.total}</strong> 条风险条款：红线 ${c.red} 条、高风险 ${c.high} 条、注意 ${c.notice} 条。`;
    if (c.red > 0) {
      text += `建议先处理红线条款（${esc(reds.join('、'))}），要求删除或书面修改后再签；对拒不修改的，慎重考虑是否入职。`;
    } else if (c.high > 0) {
      text += '建议就高风险条款逐条谈判，把「按公司规定」「面议」等表述替换为具体数字与日期。';
    } else {
      text += '整体条款较规范，签约前确认口头承诺已写入书面即可。';
    }
    return text;
  }

  function renderFinding(f, i) {
    const open = f.level === 'red';
    const snippets = (f.snippets || []).map((sn) => {
      const detail = sn.detail ? `<div class="hit-detail">${esc(sn.detail)}</div>` : '';
      return `<div class="snippet">${snippetHTML(sn)}</div>${detail}`;
    }).join('');

    const basis = (f.basis || []).map((b) => `
      <div class="basis">
        <div class="basis-code">${esc(b.code)}${b.confirm ? '<span class="confirm-tag">条文号需人工确认</span>' : ''}</div>
        <div class="basis-quote">${esc(b.quote)}</div>
      </div>`).join('');

    return `
      <div class="finding ${open ? 'is-open' : ''}" data-level="${f.level}" data-id="${esc(f.id)}">
        <button class="finding-head" type="button">
          <span class="idx">${String(i + 1).padStart(2, '0')}</span>
          <span class="badge ${f.level}">${LEVEL_TEXT[f.level]}</span>
          <span class="finding-name">${esc(f.name)}</span>
          <span class="finding-count">${f.snippets.length} 处</span>
          <span class="chevron">▶</span>
        </button>
        <div class="finding-body">
          <div class="block">
            <div class="block-label">原文片段</div>
            ${snippets}
          </div>
          <div class="block">
            <div class="block-label">问题解释</div>
            <div class="explain">${esc(f.explain)}</div>
          </div>
          <div class="block">
            <div class="block-label">法律依据</div>
            <div class="basis-list">${basis}</div>
          </div>
          ${f.applicability ? `<div class="block">
            <div class="block-label">适用说明</div>
            <div class="scope">${esc(f.applicability)}</div>
          </div>` : ''}
          <div class="block">
            <div class="block-label">修改建议</div>
            <div class="fix">${esc(f.fix)}</div>
          </div>
          <div class="block">
            <div class="block-label">谈判话术（可直接复制）</div>
            <div class="script-box">
              <p>${esc(f.script)}</p>
              <button class="copy-btn no-print" type="button" data-copy="${esc(f.script)}">复制</button>
            </div>
          </div>
        </div>
      </div>`;
  }

  function renderReport(report) {
    state.report = report;
    const m = report.meta;
    const time = new Date(m.createdAt);
    const pad = (n) => String(n).padStart(2, '0');
    const timeText = `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())} ${pad(time.getHours())}:${pad(time.getMinutes())}`;

    $('#report-meta').textContent = `报告编号 ${m.id} ｜ 生成时间 ${timeText} ｜ 原文 ${m.chars} 字 ｜ 已比对 ${m.rulesetSize} 条规则`;
    $('#report-id').textContent = m.id;

    $('#score-num').textContent = m.score;
    const stamp = $('#grade-stamp');
    stamp.textContent = m.grade;
    stamp.dataset.grade = m.gradeKey;

    $('#stat-row').innerHTML = `
      <div class="stat red"><span class="num">${m.counts.red}</span><span class="label">红线条款</span></div>
      <div class="stat high"><span class="num">${m.counts.high}</span><span class="label">高风险条款</span></div>
      <div class="stat notice"><span class="num">${m.counts.notice}</span><span class="label">注意条款</span></div>
      <div class="stat total"><span class="num">${m.total}</span><span class="label">命中条款总数</span></div>`;

    $('#verdict').innerHTML = verdictText(report);
    renderConclusion(report);
    renderShare(report);

    /* 口语/招聘聊天输入提示：规则按合同条款匹配，可能漏判 */
    const hint = $('#informal-hint');
    if (hint) {
      hint.hidden = !m.informalInput;
      hint.innerHTML = m.informalInput
        ? '<b>这段更像招聘聊天或口头描述</b>：规则库按合同条款匹配，可能漏判。建议把内容整理成书面协议后再体检一次。'
        : '';
    }
    renderManualCheck();

    $('#report-notes').innerHTML = (report.notes || []).map((n) => `<p>${esc(n)}</p>`).join('');

    const findings = $('#findings');
    if (!report.findings.length) {
      findings.innerHTML = '<div class="loading-line">未命中已知风险条款，不等于「没有风险」—— 请按上方 6 项人工核对清单逐条确认，并保留书面协议。</div>';
    } else {
      findings.innerHTML = report.findings.map(renderFinding).join('');
    }

    $('#detail-sub').innerHTML = m.total
      ? `共 ${m.total} 条，按严重程度排序
      <button class="btn btn-mini no-print" type="button" id="btn-expand-all">展开全部</button>`
      : '本次未命中风险规则';

    state.sourceMode = 'highlight';
    $('#btn-toggle-source').textContent = '切换纯文本';
    renderSource();

    switchView('report');
    enableTabs();
  }

  /* ---------------- 分析 ---------------- */
  async function analyze() {
    const text = $('#contract-text').value.trim();
    clearError('#error-box');

    if (!text) {
      showError('#error-box', '请先粘贴合同或招聘信息文本，再点击「开始体检」。');
      $('#contract-text').focus();
      return;
    }
    if (text.length < 20) {
      showError('#error-box', '文本太短（至少 20 个字）。请粘贴完整条款，或点击下方内置样例体验。');
      return;
    }

    const btn = $('#btn-analyze');
    btn.disabled = true;
    btn.querySelector('.btn-label').hidden = true;
    btn.querySelector('.btn-loading').hidden = false;

    try {
      const report = await postJSON('/api/analyze', { text });
      state.text = text;
      renderReport(report);
      state.dispute = null;
      $('#dispute-body').innerHTML = '';
    } catch (err) {
      showError('#error-box', '分析失败：' + err.message);
    } finally {
      btn.disabled = false;
      btn.querySelector('.btn-label').hidden = false;
      btn.querySelector('.btn-loading').hidden = true;
    }
  }

  /* ---------------- 纠纷模式 ---------------- */
  function renderDispute(d) {
    state.dispute = d;
    const evidence = d.evidence.map((g) => `
      <div class="evidence-group">
        <h4>${esc(g.group)}</h4>
        <ul>${g.items.map((it) => `<li>${esc(it)}</li>`).join('')}</ul>
      </div>`).join('');

    const channels = d.channels.map((c) => `
      <div class="channel ${c.recommended ? 'is-recommended' : ''}">
        <div class="channel-head">
          <strong>${esc(c.name)}</strong>
          <span class="channel-tag">${esc(c.tag)}</span>
          ${c.recommended ? '<span class="rec-tag">本单推荐</span>' : ''}
        </div>
        <p>${esc(c.desc)}</p>
        <p class="how">${esc(c.how)}</p>
      </div>`).join('');

    const tips = (d.tips || []).map((t) => `<li>${esc(t)}</li>`).join('');

    $('#dispute-body').innerHTML = `
      <div class="dispute-card">
        <h3><span class="num-tag">01</span>证据清单</h3>
        <p class="dispute-desc">按下方顺序整理，每项都准备「原件 + 复印件（截图打印件）」。证据越多，协商和投诉的主动权越大。</p>
        ${evidence}
      </div>

      <div class="dispute-card">
        <h3><span class="num-tag">02</span>投诉与维权渠道</h3>
        <p class="dispute-desc">带「本单推荐」的渠道与你命中的风险类型最相关，可同时使用，互不影响。</p>
        <div class="channels">${channels}</div>
      </div>

      <div class="dispute-card">
        <h3><span class="num-tag">03</span>仲裁申请书模板</h3>
        <p class="dispute-desc">请求事项已按本次命中的风险自动生成，填写横线处即可提交。仲裁不收费。</p>
        <div class="template-tools no-print">
          <button class="btn btn-mini" type="button" id="btn-copy-template">复制全文</button>
          <button class="btn btn-mini" type="button" id="btn-download-template">下载 .txt</button>
        </div>
        <pre class="template" id="template-text">${esc(d.template)}</pre>
      </div>

      <div class="dispute-card tips">
        <h3><span class="num-tag">04</span>维权要点</h3>
        <ul>${tips}</ul>
        <p class="dispute-desc" style="margin-top:10px">${esc(d.note)}</p>
      </div>`;
  }

  async function loadDispute() {
    if (!state.text) return;
    clearError('#dispute-error');
    if (state.dispute) {
      renderDispute(state.dispute);
      return;
    }
    $('#dispute-body').innerHTML = '<div class="loading-line">正在按命中的风险类型生成证据清单与文书…</div>';
    try {
      const data = await postJSON('/api/dispute', { text: state.text });
      renderDispute(data);
    } catch (err) {
      $('#dispute-body').innerHTML = '';
      showError('#dispute-error', '生成失败：' + err.message);
    }
  }

  function allScriptsText() {
    if (!state.report) return '';
    const lines = [`兼职合同体检 · 谈判话术清单（报告编号 ${state.report.meta.id}）`, ''];
    state.report.findings.forEach((f, i) => {
      lines.push(`${i + 1}. 【${LEVEL_TEXT[f.level]}】${f.name}`);
      lines.push(`   命中原文：${f.snippets.map((s) => s.text).join(' / ')}`);
      lines.push(`   话术：${f.script}`);
      lines.push('');
    });
    return lines.join('\n');
  }

  function disputeText() {
    const d = state.dispute;
    if (!d) return '';
    const evidence = d.evidence.map((g) => `${g.group}\n${g.items.map((i) => `  □ ${i}`).join('\n')}`).join('\n\n');
    const channels = d.channels.map((c) => `· ${c.name}（${c.tag}）${c.recommended ? '【本单推荐】' : ''}\n  ${c.desc}\n  怎么用：${c.how}`).join('\n\n');
    const tips = (d.tips || []).map((t) => `· ${t}`).join('\n');
    return [
      `兼职合同纠纷材料包（报告编号 ${d.reportId}）`,
      '',
      '一、证据清单',
      evidence,
      '',
      '二、投诉与维权渠道',
      channels,
      '',
      '三、仲裁申请书模板',
      d.template,
      '',
      '四、维权要点',
      tips,
      '',
      d.note,
    ].join('\n');
  }

  /* ---------------- 图片上传 + OCR ---------------- */
  function setOcrBanner(msg, isError) {
    const el = $('#ocr-banner');
    if (!msg) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    el.classList.toggle('is-error', !!isError);
    el.innerHTML = esc(msg) + (isError
      ? ' <button class="btn btn-mini" type="button" data-paste-guide>改为粘贴文字</button>'
      : '');
    el.hidden = false;
  }

  async function checkOcrStatus() {
    try {
      const res = await fetch('/api/ocr/status');
      const data = await res.json();
      state.ocrReady = !!data.available;
      if (!data.available) {
        setOcrBanner(
          `图片识别暂不可用（缺少：${data.missing.join('、')}）。请在项目目录执行 npm install 后重启服务；文字粘贴录入不受影响。`,
          true,
        );
      }
    } catch (err) {
      state.ocrReady = false;
      setOcrBanner('无法连接本地服务，图片识别不可用；文字粘贴录入不受影响。', true);
    }
  }

  function renderThumbs() {
    const box = $('#thumbs');
    if (!state.ocr.length) {
      box.innerHTML = '';
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const LABEL = { pending: '待识别', running: '识别中', done: '已识别', error: '失败' };
    box.innerHTML = state.ocr.map((it, i) => `
      <div class="thumb" data-status="${it.status}" title="${esc(it.name)}${it.error ? `：${esc(it.error)}` : ''}">
        <img src="${it.url}" alt="第 ${i + 1} 张：${esc(it.name)}" />
        <button class="thumb-remove" type="button" data-remove="${it.id}" title="移除这张">×</button>
        <div class="thumb-meta">
          <span class="thumb-name">${i + 1}. ${esc(it.name)}</span>
          <span class="thumb-state">${LABEL[it.status]}</span>
        </div>
        ${it.status === 'done' ? `<div class="thumb-meta"><span>${it.chars} 字</span><span>置信度 ${it.confidence}</span></div>` : ''}
        ${it.status === 'error' ? `<button class="thumb-retry" type="button" data-retry="${it.id}">重试这张</button>` : ''}
      </div>`).join('');
  }

  function updateOcrProgress() {
    const el = $('#ocr-progress');
    const total = state.ocr.length;
    if (!total) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    const done = state.ocr.filter((i) => i.status === 'done').length;
    const failed = state.ocr.filter((i) => i.status === 'error').length;
    const working = state.ocr.some((i) => i.status === 'running' || i.status === 'pending');
    el.hidden = false;

    if (working) {
      const current = Math.min(done + failed + 1, total);
      el.innerHTML = `<span class="spinner"></span><span>正在识别第 ${current} / ${total} 张…（已完成 ${done} 张${failed ? `，失败 ${failed} 张` : ''}）</span>`;
    } else if (failed) {
      const first = state.ocr.find((i) => i.status === 'error');
      const reason = first ? `失败原因：${esc(first.error)} ` : '';
      el.innerHTML = `<span>共 ${total} 张：成功 ${done} 张，失败 ${failed} 张。${reason}可点缩略图上的「重试这张」，或换一张更清晰的照片。</span>`;
    } else {
      el.innerHTML = `<span>共 ${total} 张，识别完成。文字已追加到下方文本框，<strong>请先核对修改，再点「开始体检」</strong>。</span>`;
    }
  }

  function appendRecognizedText(text) {
    const ta = $('#contract-text');
    const current = ta.value.replace(/[ \t]+$/, '').replace(/\n+$/, '');
    ta.value = current ? `${current}\n\n${text}` : text;
    $('#char-count').textContent = `${ta.value.length} 字`;
  }

  /** 压缩到合适尺寸再上传：只影响传输体积，不改变可读性 */
  function prepareImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const maxSide = 1800;
          const minSide = 1000;
          const longest = Math.max(img.naturalWidth, img.naturalHeight);
          let scale = 1;
          if (longest > maxSide) scale = maxSide / longest;
          else if (longest < minSide) scale = Math.min(1.8, minSide / longest);

          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

          const isPng = /png|webp/i.test(file.type);
          const dataUrl = isPng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.92);
          URL.revokeObjectURL(url);
          resolve(dataUrl);
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(new Error('图片处理失败，请换一张试试'));
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('图片无法读取，可能已损坏'));
      };
      img.src = url;
    });
  }

  function addImageFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if (!state.ocrReady) {
      setOcrBanner('图片识别暂不可用，暂时无法上传图片；可以先粘贴文字。', true);
      return;
    }
    setOcrBanner('');
    const rejected = [];

    files.forEach((file) => {
      if (state.ocr.length >= OCR_MAX_FILES) {
        rejected.push(`一次最多 ${OCR_MAX_FILES} 张，${file.name} 已忽略`);
        return;
      }
      if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
        rejected.push(`${file.name}：仅支持 jpg / png / webp`);
        return;
      }
      if (file.size > OCR_MAX_MB * 1024 * 1024) {
        rejected.push(`${file.name}：超过 ${OCR_MAX_MB}MB，请压缩后再传`);
        return;
      }
      ocrSeq += 1;
      state.ocr.push({
        id: ocrSeq,
        file,
        url: URL.createObjectURL(file),
        name: file.name,
        status: 'pending',
        text: '',
        chars: 0,
        confidence: 0,
        error: '',
      });
    });

    if (rejected.length) setOcrBanner(rejected.join('；'), true);
    renderThumbs();
    updateOcrProgress();
    processQueue();
  }

  async function processQueue() {
    if (state.ocrBusy) return;
    state.ocrBusy = true;
    try {
      for (;;) {
        const item = state.ocr.find((i) => i.status === 'pending');
        if (!item) break;
        item.status = 'running';
        item.error = '';
        renderThumbs();
        updateOcrProgress();

        try {
          const dataUrl = await prepareImage(item.file);
          const data = await postJSON('/api/ocr', { image: dataUrl });
          item.text = data.text;
          item.chars = data.chars;
          item.confidence = data.confidence;
          item.status = 'done';
          appendRecognizedText(data.text);
        } catch (err) {
          item.status = 'error';
          item.error = err.message || '识别失败';
        }
        renderThumbs();
        updateOcrProgress();
      }
    } finally {
      state.ocrBusy = false;
      updateOcrProgress();
    }
  }

  function removeOcrItem(id) {
    const idx = state.ocr.findIndex((i) => i.id === Number(id));
    if (idx < 0) return;
    const [item] = state.ocr.splice(idx, 1);
    if (item.url) URL.revokeObjectURL(item.url);
    renderThumbs();
    updateOcrProgress();
  }

  function retryOcrItem(id) {
    const item = state.ocr.find((i) => i.id === Number(id));
    if (!item) return;
    item.status = 'pending';
    item.error = '';
    renderThumbs();
    updateOcrProgress();
    processQueue();
  }

  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    const ta = $('#contract-text');
    const dz = $('#drop-zone');
    const fileInput = $('#file-input');

    dz.addEventListener('click', () => {
      if (!state.ocrReady) {
        setOcrBanner('图片识别暂不可用，暂时无法上传图片；可以先粘贴文字。', true);
        return;
      }
      fileInput.click();
    });

    dz.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        dz.click();
      }
    });

    fileInput.addEventListener('change', () => {
      addImageFiles(fileInput.files);
      fileInput.value = '';
    });

    ['dragenter', 'dragover'].forEach((evt) => {
      dz.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dz.classList.add('is-over');
      });
    });
    dz.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dz.classList.remove('is-over');
    });
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dz.classList.remove('is-over');
      if (e.dataTransfer && e.dataTransfer.files) addImageFiles(e.dataTransfer.files);
    });
    // 避免把图片拖到页面空白处时浏览器直接打开图片
    window.addEventListener('dragover', (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault();
    });

    /* OCR 失败时引导改用手动粘贴 */
    const ocrBanner = $('#ocr-banner');
    if (ocrBanner) {
      ocrBanner.addEventListener('click', (e) => {
        if (!e.target.closest('[data-paste-guide]')) return;
        ta.focus();
        ta.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }

    $('#thumbs').addEventListener('click', (e) => {      const removeBtn = e.target.closest('[data-remove]');
      if (removeBtn) {
        removeOcrItem(removeBtn.getAttribute('data-remove'));
        return;
      }
      const retryBtn = e.target.closest('[data-retry]');
      if (retryBtn) retryOcrItem(retryBtn.getAttribute('data-retry'));
    });

    ta.addEventListener('input', () => {
      const n = ta.value.length;
      $('#char-count').textContent = n ? `${n} 字` : '0 字';
    });

    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        analyze();
      }
    });

    $('#btn-analyze').addEventListener('click', analyze);

    $('#btn-clear').addEventListener('click', () => {
      ta.value = '';
      $('#char-count').textContent = '0 字';
      clearError('#error-box');
      ta.focus();
    });

    $('#tabs').addEventListener('click', (e) => {
      const tab = e.target.closest('.tab');
      if (!tab || tab.disabled) return;
      const view = tab.dataset.view;
      if (view === 'dispute') loadDispute();
      switchView(view);
    });

    $('#btn-back').addEventListener('click', () => switchView('input'));
    $('#btn-dispute-back').addEventListener('click', () => switchView('report'));
    $('#btn-print').addEventListener('click', () => window.print());
    $('#btn-print-dispute').addEventListener('click', () => window.print());

    $('#btn-to-dispute-bottom').addEventListener('click', () => {
      switchView('dispute');
      enableTabs();
      loadDispute();
    });

    /* 拍照 / 相册 / 聚焦粘贴：录入区三个入口 */
    const cameraInput = $('#camera-input');
    if (cameraInput) {
      $('#btn-camera').addEventListener('click', () => {
        if (!state.ocrReady) {
          setOcrBanner('图片识别暂不可用，可以先粘贴文字；或执行 npm install 后重启服务。', true);
          return;
        }
        cameraInput.click();
      });
      cameraInput.addEventListener('change', () => {
        addImageFiles(cameraInput.files);
        cameraInput.value = '';
      });
    }
    if ($('#btn-pick')) {
      $('#btn-pick').addEventListener('click', () => fileInput.click());
    }
    if ($('#btn-paste-focus')) {
      $('#btn-paste-focus').addEventListener('click', () => {
        ta.focus();
        ta.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }

    $('#btn-copy-summary').addEventListener('click', (e) => {
      if (!state.shareText) return toast('请先生成体检报告');
      copyText(state.shareText, e.currentTarget);
    });
    $('#btn-print-share').addEventListener('click', () => window.print());

    $('#btn-copy-all').addEventListener('click', (e) => {
      const text = allScriptsText();
      if (!text) return toast('请先生成体检报告');
      copyText(text, e.currentTarget);
    });

    $('#btn-toggle-source').addEventListener('click', () => {
      state.sourceMode = state.sourceMode === 'highlight' ? 'plain' : 'highlight';
      $('#btn-toggle-source').textContent = state.sourceMode === 'highlight' ? '切换纯文本' : '切换高亮';
      renderSource();
    });

    // 事件委托：展开 / 复制 / 展开全部
    document.addEventListener('click', (e) => {
      const head = e.target.closest('.finding-head');
      if (head) {
        head.parentElement.classList.toggle('is-open');
        return;
      }
      const copyBtn = e.target.closest('[data-copy]');
      if (copyBtn) {
        copyText(copyBtn.getAttribute('data-copy'), copyBtn);
        return;
      }
      if (e.target.id === 'btn-expand-all') {
        const items = document.querySelectorAll('.finding');
        const expand = e.target.textContent === '展开全部';
        items.forEach((it) => it.classList.toggle('is-open', expand));
        e.target.textContent = expand ? '收起全部' : '展开全部';
        return;
      }
      if (e.target.id === 'btn-copy-template' && state.dispute) {
        copyText(state.dispute.template, e.target);
        return;
      }
      if (e.target.id === 'btn-download-template' && state.dispute) {
        download(`仲裁申请书-${state.dispute.reportId || 'draft'}.txt`, state.dispute.template);
        return;
      }
    });

    $('#btn-download-all').addEventListener('click', () => {
      if (!state.dispute) return toast('请先进入纠纷模式生成材料');
      download(`纠纷材料包-${state.dispute.reportId || 'draft'}.txt`, disputeText());
    });

    // 内置样例
    $('#samples-list').addEventListener('click', (e) => {
      const btn = e.target.closest('.sample-btn');
      if (!btn) return;
      const idx = Number(btn.dataset.idx);
      const sample = (state.samples || [])[idx];
      if (!sample) return;
      ta.value = sample.text;
      $('#char-count').textContent = `${sample.text.length} 字`;
      clearError('#error-box');
      ta.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toast('已载入样例：' + sample.title.slice(0, 18));
    });
  }

  async function loadSamples() {
    try {
      const res = await fetch('/api/samples');
      const data = await res.json();
      if (!data.ok || !data.samples.length) return;
      state.samples = data.samples;
      const labels = ['校园地推兼职', '新媒体实习', '中介推荐兼职'];
      $('#samples-list').innerHTML = data.samples.map((s, i) => `
        <button class="sample-btn" type="button" data-idx="${i}">${esc(labels[i] || '样例 ' + (i + 1))}</button>`).join('');
    } catch (err) {
      // 样例加载失败不影响主流程
    }
  }

  bind();
  loadSamples();
  checkOcrStatus();
  /* 不自动聚焦文本框：移动端会把首屏滚过「拍照 / 上传」入口 */
  try { $('#contract-text').focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
})();
