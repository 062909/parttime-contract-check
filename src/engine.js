/**
 * 规则匹配引擎
 * - 只做确定性的关键词 / 正则匹配，不依赖任何模型或外部 API；
 * - 输出命中位置（字符偏移），前端据此在原文中高亮；
 * - 输入文本仅在本进程内存中处理，不写磁盘、不写日志。
 */

const { RULES, REFUSAL_GENERIC } = require('./rules');

const LEVEL_META = {
  red: { label: '红线', weight: 12, desc: '涉嫌违反法律强制性规定，建议直接拒绝或要求删除' },
  high: { label: '高风险', weight: 6, desc: '明显不利条款，建议谈判修改后再签' },
  notice: { label: '注意', weight: 2, desc: '表述含糊或存在隐患，建议补充明确' },
};

const CN_NUM = {
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function toInt(raw) {
  if (!raw) return NaN;
  const s = String(raw).trim();
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  if (s.length === 1 && CN_NUM[s]) return CN_NUM[s];
  // 十一 ~ 九十九
  const m = s.match(/^([一二两三四五六七八九])?十([一二三四五六七八九])?$/);
  if (m) {
    const tens = m[1] ? CN_NUM[m[1]] : 1;
    const ones = m[2] ? CN_NUM[m[2]] : 0;
    return tens * 10 + ones;
  }
  return NaN;
}

/** 把命中位置扩展到整句，并返回裁剪后的精确偏移 */
function expandToSentence(text, start, end, maxLen = 160) {
  let s = start;
  while (s > 0 && !/[。；！？\n]/.test(text[s - 1])) s -= 1;
  let e = end;
  while (e < text.length && !/[。；！？\n]/.test(text[e])) e += 1;
  if (e < text.length && /[。；！？]/.test(text[e])) e += 1;

  if (e - s > maxLen) {
    // 过长时以命中点为中心截取
    const pad = Math.floor((maxLen - (end - start)) / 2);
    s = Math.max(s, start - Math.max(pad, 0));
    e = Math.min(e, end + Math.max(pad, 0));
  }

  const raw = text.slice(s, e);
  const lead = raw.length - raw.trimStart().length;
  const trail = raw.length - raw.trimEnd().length;
  return { start: s + lead, end: e - trail, text: raw.trim() };
}

/** 在一段文本上跑单条规则的普通正则 */
function matchPatterns(text, patterns, limit = 3) {
  const hits = [];
  for (const pattern of patterns) {
    const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
    let m;
    while ((m = re.exec(text)) !== null) {
      if (!m[0]) { re.lastIndex += 1; continue; }
      const start = m.index;
      const end = m.index + m[0].length;
      if (hits.some((h) => start < h.end && end > h.start)) continue;
      hits.push({ start, end });
      if (hits.length >= limit) break;
    }
    if (hits.length >= limit) break;
  }
  return hits.sort((a, b) => a.start - b.start);
}

/**
 * 命中所在的分句 / 句子上下文
 * - 句子边界：。；！？换行
 * - 分句边界：，、,；; 以及「但 / 但是 / 然而 / 不过 / 同时」
 * 这样「不得收取押金，但乙方需缴纳保证金」的后半句仍会被单独判定
 */
function hitContext(text, hit) {
  const { start, end } = hit;
  let s = start;
  while (s > 0 && !/[。；！？\n]/.test(text[s - 1])) s -= 1;
  let e = end;
  while (e < text.length && !/[。；！？\n]/.test(text[e])) e += 1;
  const sentence = text.slice(s, e);

  const re = /[，,；;]|但是|但|然而|不过|同时/g;
  let cursor = 0;
  let m;
  const parts = [];
  while ((m = re.exec(sentence)) !== null) {
    parts.push([cursor, m.index]);
    cursor = m.index + m[0].length;
  }
  parts.push([cursor, sentence.length]);

  const abs = start - s;
  for (const [a, b] of parts) {
    if (abs >= a && abs <= b) {
      return {
        text,
        start,
        end,
        hitText: text.slice(start, end),
        sentence,
        clause: sentence.slice(a, b),
        before: sentence.slice(a, Math.max(a, abs)),
        after: sentence.slice(Math.max(a, abs), b),
      };
    }
  }
  return {
    text, start, end, hitText: text.slice(start, end), sentence, clause: sentence, before: '', after: sentence,
  };
}

/** 禁止性语境词：命中点之前出现即视为「保护性条款」，不报风险 */
const PROHIBIT = /(不得|禁止|严禁|不应|不允许|不可|不能|不收取|不予收取|无需|无须|免收|不收|免交|不要求)/;

/**
 * 把「禁止性分句」替换成等长空格，供保护性规则匹配
 * - 分句边界：，、,；;。！？换行，以及 但/但是/然而/不过/同时/且
 * - 用等长空格替换，命中偏移与原文完全对应
 * - 「不得收取押金，但乙方需缴纳保证金」只会屏蔽前半句，后半句照常命中
 */
const CLAUSE_TOKEN = /([，,；;。！？\n]|但是|但|然而|不过|同时|且)/;

function maskProhibitiveClauses(text) {
  const parts = text.split(CLAUSE_TOKEN);
  let out = '';
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (i % 2 === 1) { out += part; continue; } /* 分隔符原样保留 */
    out += PROHIBIT.test(part) ? ' '.repeat(part.length) : part;
  }
  return out;
}

/** 允许把命中丢掉的两条规则共用同一条句子时只报一次（保留更具体的一条） */
const DEDUPE_PAIRS = [['injury_self_bear', 'waive_social_insurance']];

/** 试用期是否超长 */
function checkProbation(text) {
  const keywordRe = /(试用期|试岗期|试工期|见习期|考察期)/g;
  const hits = [];
  let k;
  while ((k = keywordRe.exec(text)) !== null) {
    // 在关键词前后各取一段窗口，找最接近的「N 个月」
    const winStart = Math.max(0, k.index - 18);
    const winEnd = Math.min(text.length, k.index + k[0].length + 26);
    const win = text.slice(winStart, winEnd);
    const numRe = /([0-9]{1,2}|[一二两三四五六七八九十]{1,3})\s*个?月/g;
    let best = null;
    let nm;
    while ((nm = numRe.exec(win)) !== null) {
      const absStart = winStart + nm.index;
      const dist = Math.abs(absStart - k.index);
      if (!best || dist < best.dist) best = { dist, months: toInt(nm[1]), start: absStart, end: absStart + nm[0].length };
    }
    if (!best || !Number.isFinite(best.months)) continue;
    const months = best.months;

    let termMonths = NaN;
    // 优先按起止日期推算期限
    const range = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})?\s*日?\s*(?:至|到|—|－|-|~|～)\s*(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})?/);
    if (range) {
      const a = new Date(Number(range[1]), Number(range[2]) - 1, Number(range[3] || 1));
      const b = new Date(Number(range[4]), Number(range[5]) - 1, Number(range[6] || 1));
      const diff = (b - a) / (1000 * 60 * 60 * 24 * 30.44);
      if (diff > 0) termMonths = Math.max(1, Math.round(diff));
    }
    // 再按「期限为 N 年 / N 个月」识别（避免把年份数字误当期限）
    if (!Number.isFinite(termMonths)) {
      const term = text.match(/(?:合同期限|协议期限|合同期|协议期|期限|有效期)[^。；\n\d]{0,4}([0-9]{1,2}|[一二两三四五六七八九十]{1,3})\s*(年|个月|月)/);
      if (term) {
        const n = toInt(term[1]);
        if (Number.isFinite(n)) termMonths = term[2] === '年' ? n * 12 : n;
      }
    }

    let allowed = 6; // 无法判断合同期限时，只用 6 个月硬上限兜底
    let detail;
    if (Number.isFinite(termMonths)) {
      if (termMonths < 3) allowed = 0;
      else if (termMonths < 12) allowed = 1;
      else if (termMonths < 36) allowed = 2;
      else allowed = 6;
      detail = `协议期限约 ${termMonths} 个月，法定试用期上限 ${allowed} 个月，实际约定 ${months} 个月。`;
    } else {
      detail = `未识别到明确的合同期限，按法定最长 6 个月上限判断，实际约定 ${months} 个月。`;
    }

    if (months > allowed) {
      hits.push({ start: Math.min(k.index, best.start), end: Math.max(k.index + k[0].length, best.end), detail });
    }
    if (hits.length >= 2) break;
  }
  return hits;
}

/** 离职通知期是否超过 30 日 */
function checkNotice(text) {
  const hits = [];
  const re = /提前[^。；\n]{0,12}?([0-9]{1,3}|[一二两三四五六七八九十]{1,3})\s*(个月|月|天|日)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const n = toInt(m[1]);
    if (!Number.isFinite(n)) continue;
    const days = /月/.test(m[2]) ? n * 30 : n;
    const sent = expandToSentence(text, m.index, m.index + m[0].length, 120).text;
    if (!/(离职|辞职|解除|离任|退出|终止)/.test(sent)) continue;
    if (days <= 30) continue;
    hits.push({
      start: m.index,
      end: m.index + m[0].length,
      detail: `约定提前 ${m[1]}${m[2]}（约 ${days} 天），超过《劳动合同法》第三十七条规定的 30 日上限。`,
    });
    if (hits.length >= 2) break;
  }
  return hits;
}

const CUSTOM_CHECKS = {
  probation: checkProbation,
  notice: checkNotice,
};

/** 分析主入口 */
function analyze(text, options = {}) {
  const source = String(text || '').replace(/\r\n?/g, '\n').slice(0, 60000);
  const findings = [];

  for (const rule of RULES) {
    /* 保护性规则先在「屏蔽禁止性分句」的文本上匹配，避免把法条告知当成风险 */
    const scanText = rule.prohibitive ? maskProhibitiveClauses(source) : source;
    const rawHits = rule.check
      ? CUSTOM_CHECKS[rule.check](source)
      : matchPatterns(scanText, rule.patterns);

    /* 保护性条款过滤：禁止性语境（不得 / 禁止 / 严禁 / 无需…）在命中点之前出现时跳过；
       规则也可自定义 filter 做更细的判断（例如非全日制口头协议的法定说明） */
    const keptHits = rawHits.filter((h) => {
      const ctx = hitContext(source, h);
      if (rule.prohibitive && PROHIBIT.test(ctx.before)) return false;
      if (rule.filter && rule.filter(ctx)) return false;
      return true;
    });

    if (!keptHits.length) continue;

    const snippets = keptHits.slice(0, 3).map((h) => {
      const s = expandToSentence(source, h.start, h.end);
      const hitStart = Math.max(0, Math.min(s.text.length, h.start - s.start));
      const hitEnd = Math.max(hitStart, Math.min(s.text.length, h.end - s.start));
      return { start: s.start, end: s.end, text: s.text, hit: { start: hitStart, end: hitEnd }, detail: h.detail || '' };
    });

    findings.push({
      id: rule.id,
      name: rule.name,
      level: rule.level,
      levelLabel: LEVEL_META[rule.level].label,
      category: rule.category,
      position: snippets[0].start,
      snippets,
      explain: rule.explain,
      applicability: rule.applicability || '',
      basis: rule.basis || [],
      fix: rule.fix,
      script: rule.script,
      /* 高频规则写具体回复，其余回落到等级通用回复 */
      refusalReply: rule.refusalReply || REFUSAL_GENERIC[rule.level],
      evidence: rule.evidence || [],
      claims: rule.claims || [],
      claimKey: rule.claimKey || '',
    });
  }

  // 同一句同时涉及社保与工伤时只报一条（保留更具体、更严重的工伤免责）
  DEDUPE_PAIRS.forEach(([keepId, dropId]) => {
    const keep = findings.find((f) => f.id === keepId);
    const drop = findings.find((f) => f.id === dropId);
    if (!keep || !drop) return;
    const overlap = keep.snippets.some((k) => drop.snippets.some((d) => k.start === d.start));
    if (overlap) findings.splice(findings.indexOf(drop), 1);
  });

  // 排序：等级优先，其次按原文位置
  const levelOrder = { red: 0, high: 1, notice: 2 };
  findings.sort((a, b) => levelOrder[a.level] - levelOrder[b.level] || a.position - b.position);

  const counts = { red: 0, high: 0, notice: 0 };
  findings.forEach((f) => { counts[f.level] += 1; });

  const penalty = findings.reduce((sum, f) => sum + LEVEL_META[f.level].weight, 0);
  const score = Math.max(0, 100 - penalty);
  /* 零命中不代表「健康」：规则库只能匹配已知条款，必须提示人工复核 */
  const grade = findings.length
    ? gradeOf(score, counts)
    : { key: 'unverified', name: '未命中已知风险条款，需人工复核' };

  /* 没有合同标记、却出现口语/招聘聊天用词时，提示可能漏判 */
  const informalInput = !/(甲方|乙方|合同|协议|条款)/.test(source)
    && /(老板|自己|不能|就)/.test(source);

  const highlights = [];
  findings.forEach((f) => {
    f.snippets.forEach((s) => {
      highlights.push({ start: s.start, end: s.end, level: f.level, ruleId: f.id });
    });
  });
  highlights.sort((a, b) => a.start - b.start || b.end - a.end);

  return {
    ok: true,
    meta: {
      id: reportId(source),
      createdAt: new Date().toISOString(),
      chars: source.length,
      score,
      grade: grade.name,
      gradeKey: grade.key,
      levelOrder,
      counts,
      total: findings.length,
      rulesetSize: RULES.length,
      ruleCoverage: Math.round((findings.length / RULES.length) * 100),
      informalInput,
    },
    highlights,
    findings,
    notes: options.notes || defaultNotes(),
  };
}

function gradeOf(score, counts) {
  if (counts.red >= 3) return { key: 'critical', name: '高危' };
  if (score >= 85) return { key: 'good', name: '基本健康' };
  if (score >= 70) return { key: 'watch', name: '存在隐患' };
  if (score >= 50) return { key: 'risky', name: '风险较高' };
  return { key: 'critical', name: '高危' };
}

function reportId(source) {
  // 仅用于报告编号展示，不做存储
  let h = 0;
  for (let i = 0; i < source.length; i += 1) {
    h = (h * 31 + source.charCodeAt(i)) % 2176782336;
  }
  return `CT-${h.toString(36).toUpperCase().padStart(6, '0').slice(-6)}`;
}

function defaultNotes() {
  return [
    '本报告由本地规则引擎生成（' + RULES.length + ' 条规则），不上传、不保存你的合同文本，关闭页面即清除。',
    '大学生兼职、勤工助学在多数情形下不认定为劳动关系（劳部发〔1995〕309 号第 12 条），报告中的劳动法条文按「参照适用」理解；实习协议可同时参照《职业学校学生实习管理规定》。',
    '规则匹配可能存在漏判或误判，标注「需人工确认」的条文号请以官方发布文本为准。本报告不构成法律意见，重大金额或人身伤害纠纷建议咨询当地法律援助中心（12348）。',
  ];
}

module.exports = { analyze, LEVEL_META, expandToSentence, hitContext, toInt, RULES };
