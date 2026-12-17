/**
 * 自测脚本：node test/run-tests.js
 * 覆盖：规则命中、原文偏移正确性、纠纷模式生成、HTTP 接口连通、误报检查。
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { analyze } = require('../src/engine');
const { buildDispute } = require('../src/dispute');
const { RULES } = require('../src/rules');

const FIXTURES = [
  {
    file: '01-campus-promotion.txt',
    expect: ['deposit', 'uniform_fee', 'salary_vague', 'late_fine', 'quit_deduct', 'portrait_forever', 'oral_promise'],
  },
  {
    file: '02-media-intern.txt',
    expect: ['probation_unpaid', 'probation_too_long', 'ip_forever', 'non_compete', 'auto_renew', 'unilateral_transfer', 'waive_social_insurance'],
  },
  {
    file: '03-agency-parttime.txt',
    expect: ['agency_fee', 'id_card', 'medical_fee', 'wage_withhold', 'injury_self_bear', 'forced_overtime', 'late_fine', 'penalty_too_high', 'deposit_refund_harsh', 'unilateral_transfer', 'oral_promise'],
  },
];

const CLEAN_SAMPLE = `兼职合作协议

甲方：某书店
乙方：在校学生
一、工作内容：周末在门店负责图书整理与顾客引导。
二、工作期限：自 2025 年 3 月 1 日至 2025 年 8 月 31 日。
三、工作时间：每周六、周日 10:00 至 18:00，中间休息 1 小时。
四、报酬：每小时 25 元，每月 10 日前通过银行转账支付上月报酬。
五、双方任何一方提前 7 日书面告知即可解除本协议，报酬按实际出勤结清。
六、甲方为乙方购买意外伤害保险，工作期间因工作原因受伤的，按保险及法律规定处理。`;

let pass = 0;
let fail = 0;
const failures = [];

function check(name, fn) {
  try {
    const detail = fn();
    pass += 1;
    console.log(`  \x1b[32m✓\x1b[0m ${name}${detail ? `  \x1b[90m${detail}\x1b[0m` : ''}`);
  } catch (err) {
    fail += 1;
    failures.push({ name, message: err.message });
    console.log(`  \x1b[31m✗ ${name}\x1b[0m`);
    console.log(`    \x1b[31m${err.message}\x1b[0m`);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

// ---------- 1. 规则库自检 ----------
console.log('\n\x1b[1m[1] 规则库结构\x1b[0m');
check(`规则数量为 27 条`, () => {
  assert(RULES.length === 27, `实际 ${RULES.length} 条`);
  const withReply = RULES.filter((r) => r.refusalReply).length;
  assert(withReply >= 7, `高频规则缺少具体「HR 拒绝后」回复：${withReply} 条`);
  return `${RULES.length} 条，其中 ${withReply} 条带具体拒绝回复`;
});
check('分级统计为 红线 8 / 高风险 16 / 注意 3', () => {
  const counts = { red: 0, high: 0, notice: 0 };
  RULES.forEach((r) => { counts[r.level] += 1; });
  assert(counts.red === 8 && counts.high === 16 && counts.notice === 3, JSON.stringify(counts));
  return `红线 ${counts.red} / 高风险 ${counts.high} / 注意 ${counts.notice}`;
});
check('规则 id 唯一且等级合法', () => {
  const ids = new Set();
  RULES.forEach((r) => {
    assert(!ids.has(r.id), `重复 id: ${r.id}`);
    ids.add(r.id);
    assert(['red', 'high', 'notice'].includes(r.level), `${r.id} 等级非法: ${r.level}`);
    assert(r.name && r.explain && r.fix && r.script, `${r.id} 缺字段`);
    assert(Array.isArray(r.basis) && r.basis.length > 0, `${r.id} 缺法律依据`);
    r.basis.forEach((b) => {
      assert(b.code && b.quote, `${r.id} 法律依据不完整`);
    });
    assert(r.patterns.length > 0 || r.check, `${r.id} 无触发条件`);
  });
  return '等级/字段/法律依据齐全';
});
check('法律依据均引用公开法规名称', () => {
  const bad = [];
  RULES.forEach((r) => r.basis.forEach((b) => {
    if (!/《/.test(b.code)) bad.push(`${r.id}: ${b.code}`);
  }));
  assert(!bad.length, `非法引用：${bad.join(', ')}`);
  const confirmCount = RULES.reduce((n, r) => n + r.basis.filter((b) => b.confirm).length, 0);
  return `含 ${confirmCount} 处「需人工确认」标注`;
});
check('每条规则都有适用说明（身份前提）', () => {
  const bad = RULES.filter((r) => !r.applicability || r.applicability.length < 20);
  assert(!bad.length, `缺适用说明：${bad.map((r) => r.id).join(', ')}`);
  const withScope = RULES.filter((r) => /劳动关系/.test(r.applicability)).length;
  return `${RULES.length} 条均含身份说明（含劳动关系口径 ${withScope} 条）`;
});
check('P0 三处依据修正到位', () => {
  const waive = RULES.find((r) => r.id === 'waive_social_insurance');
  const refund = RULES.find((r) => r.id === 'deposit_refund_harsh');
  const written = RULES.find((r) => r.id === 'no_written_contract');
  assert(/非全日制/.test(waive.explain) && /工伤保险为强制底线/.test(waive.applicability), '放弃社保未区分身份');
  assert(waive.basis.some((b) => /第三十三条/.test(b.code)), '放弃社保缺工伤保险强制依据');
  assert(!refund.basis.some((b) => /工资支付暂行规定/.test(b.code)), '押金退还仍误引工资支付规定');
  assert(refund.basis.some((b) => /第五百六十六条/.test(b.code)) && refund.basis.some((b) => /第九百八十五条/.test(b.code)), '押金退还缺返还/不当得利依据');
  assert(written.basis.some((b) => /第六十九条/.test(b.code)), '不签书面协议缺非全日制口头协议条款');
  assert(/二倍工资规则一般不适用/.test(written.explain), '未说明非全日制二倍工资口径');
  return 'R10 / R21 / R09 均已修正';
});
check('已核实的条文不再标注需人工确认', () => {
  const confirm = RULES.reduce((n, r) => n + r.basis.filter((b) => b.confirm).length, 0);
  assert(confirm === 0, `仍有 ${confirm} 处 confirm 标记`);
  return '0 处';
});

// ---------- 2. 三份测试合同 ----------
console.log('\n\x1b[1m[2] 测试合同命中\x1b[0m');
const reports = {};

FIXTURES.forEach((fx) => {
  const text = fs.readFileSync(path.join(__dirname, 'fixtures', fx.file), 'utf8');
  const report = analyze(text);
  reports[fx.file] = report;
  const ids = report.findings.map((f) => f.id);

  check(`${fx.file} 命中全部预期规则`, () => {
    const missing = fx.expect.filter((id) => !ids.includes(id));
    assert(!missing.length, `漏检：${missing.join(', ')}｜实际命中：${ids.join(', ')}`);
    return `命中 ${ids.length} 条（红线 ${report.meta.counts.red} / 高风险 ${report.meta.counts.high} / 注意 ${report.meta.counts.notice}），评分 ${report.meta.score}`;
  });

  check(`${fx.file} 原文偏移可精确高亮`, () => {
    report.findings.forEach((f) => f.snippets.forEach((s) => {
      assert(Number.isInteger(s.start) && Number.isInteger(s.end), `${f.id} 偏移非整数`);
      assert(s.start >= 0 && s.end <= text.length && s.end > s.start, `${f.id} 偏移越界`);
      assert(text.slice(s.start, s.end) === s.text, `${f.id} 偏移与文本不一致`);
    }));
    const marked = new Set(report.highlights.map((h) => `${h.start}-${h.end}`)).size;
    return `${report.highlights.length} 处高亮（去重 ${marked}）`;
  });

  check(`${fx.file} 每条含解释/依据/建议/话术/拒绝回复`, () => {
    report.findings.forEach((f) => {
      assert(f.explain.length > 20, `${f.id} 解释过短`);
      assert(f.basis.length > 0, `${f.id} 缺依据`);
      assert(f.applicability && f.applicability.length > 20, `${f.id} 缺适用说明`);
      assert(f.fix.length > 10, `${f.id} 缺修改建议`);
      assert(f.script.length > 20, `${f.id} 缺话术`);
      assert(f.refusalReply && f.refusalReply.length > 15, `${f.id} 缺「HR 拒绝后」回复`);
    });
    return `${report.findings.length} 条均完整`;
  });
});

// ---------- 3. 试用期专项判断 ----------
console.log('\n\x1b[1m[3] 试用期 / 通知期动态判断\x1b[0m');
check('6 个月协议 + 3 个月试用期 → 判定超长', () => {
  const r = analyze(fs.readFileSync(path.join(__dirname, 'fixtures', '02-media-intern.txt'), 'utf8'));
  const f = r.findings.find((x) => x.id === 'probation_too_long');
  assert(f, '未命中 probation_too_long');
  assert(/上限 1 个月/.test(f.snippets[0].detail), `详情异常：${f.snippets[0].detail}`);
  return f.snippets[0].detail;
});
check('3 年合同 + 3 个月试用期 → 不误报', () => {
  const r = analyze('劳动合同期限 3 年，试用期 3 个月，月工资 8000 元，每月 10 日发放。');
  assert(!r.findings.some((x) => x.id === 'probation_too_long'), '误报试用期超长');
  return '正确放行';
});
check('半年合同 + 4 个月试用期 → 判定超长', () => {
  const r = analyze('本协议期限为 6 个月，其中试用期 4 个月，试用期工资 3000 元。');
  assert(r.findings.some((x) => x.id === 'probation_too_long'), '漏检');
  return '已命中';
});
check('离职提前 3 个月申请 → 命中超长通知期', () => {
  const r = analyze('乙方如需离职，应提前 3 个月向甲方提出书面申请，经批准后办理。');
  assert(r.findings.some((x) => x.id === 'long_notice'), '漏检');
  return '已命中';
});
check('离职提前 30 日通知 → 不误报', () => {
  const r = analyze('乙方如需离职，应提前 30 日书面通知甲方。');
  assert(!r.findings.some((x) => x.id === 'long_notice'), '误报');
  return '正确放行';
});

// ---------- 4. 误报检查 ----------
console.log('\n\x1b[1m[4] 误报检查（干净合同）\x1b[0m');
check('规范兼职协议不应命中红线', () => {
  const r = analyze(CLEAN_SAMPLE);
  const reds = r.findings.filter((f) => f.level === 'red');
  assert(!reds.length, `误报红线：${reds.map((f) => f.id).join(', ')}`);
  return `评分 ${r.meta.score}，等级 ${r.meta.grade}，命中 ${r.findings.length} 条`;
});

// ---------- 5. 规则边界：否定语境 / 收费 / 扣款 / 离职 ----------
console.log('\n\x1b[1m[5] 规则边界与否定语境\x1b[0m');

const idsOf = (text) => analyze(text).findings.map((f) => f.id);

check('保护性条款不报：不得扣押证件 / 不得收取押金 / 不得收培训费', () => {
  const got = idsOf('甲方不得扣押乙方的身份证、学生证等证件。甲方不得收取押金，也不得收取培训费。');
  const bad = got.filter((id) => ['id_card', 'deposit', 'training_fee'].includes(id));
  assert(!bad.length, `误报：${bad.join(', ')}`);
  return '0 条误报';
});
check('不得收取押金，但乙方需缴纳保证金 → 后半句仍报', () => {
  const got = idsOf('不得收取押金，但乙方需缴纳保证金 500 元。');
  assert(got.includes('deposit'), `漏检真实风险：${got.join(', ')}`);
  return '仅报后半句';
});
check('真实收费条款仍报：押金 / 培训费 / 服装费', () => {
  assert(idsOf('乙方入职时需缴纳押金 500 元。').includes('deposit'), '押金漏检');
  assert(idsOf('乙方须自费参加岗前培训，培训费 800 元。').includes('training_fee'), '培训费漏检');
  assert(idsOf('甲方收取服装费 300 元。').includes('uniform_fee'), '服装费漏检');
  return '3 类收费均命中';
});
check('非全日制「可以订立口头协议」属于法定说明，不报', () => {
  const got = idsOf('非全日制用工，双方当事人可以订立口头协议。');
  assert(!got.includes('no_written_contract'), `误报：${got.join(', ')}`);
  return '正确放行';
});
check('同一合同另有「约定不签书面合同」仍按真实风险报', () => {
  const got = idsOf('非全日制用工双方当事人可以订立口头协议。双方约定不签书面合同。');
  assert(got.includes('no_written_contract'), `漏检：${got.join(', ')}`);
  return '仅报真实条款';
});
check('中介罚则（不得请求服务费）不报', () => {
  const got = idsOf('中介人故意隐瞒与订立合同有关的重要事实，不得请求支付服务费。');
  assert(!got.includes('agency_fee'), `误报：${got.join(', ')}`);
  return '正确放行';
});
check('求职者向中介缴纳服务费仍报', () => {
  const got = idsOf('乙方需向人力资源公司缴纳服务费 300 元。');
  assert(got.includes('agency_fee'), `漏检：${got.join(', ')}`);
  return '已命中';
});
check('社保与工伤一并放弃只报一条（保留更具体的工伤）', () => {
  const got = idsOf('乙方不得向甲方主张劳动合同相关权利，包括但不限于要求交纳社保、主张工伤赔偿、加班工资。');
  assert(got.includes('injury_self_bear'), `漏检工伤：${got.join(', ')}`);
  assert(!got.includes('waive_social_insurance'), `重复报社保：${got.join(', ')}`);
  return `命中 ${got.join(', ')}`;
});
check('扣发工资 / 扣除劳务费 → 高风险', () => {
  const a = analyze('乙方延误交付的，甲方有权按延误时间扣发工资。');
  const b = analyze('因乙方失误造成损失的，甲方有权扣除相应劳务费。');
  const fa = a.findings.find((f) => f.id === 'wage_deduct');
  assert(fa && fa.level === 'high', `按延误扣发未报高风险：${a.findings.map((f) => f.id).join(', ')}`);
  assert(b.findings.some((f) => f.id === 'wage_deduct'), '扣除劳务费漏检');
  return '两类扣款均命中';
});
check('合法代扣（个税 / 社保 / 法院判决）不报', () => {
  const got = idsOf('甲方依法代扣个人所得税、社会保险费后发放工资。');
  assert(!got.includes('wage_deduct'), `误报：${got.join(', ')}`);
  return '正确放行';
});
check('「次月 10 日发放上月工资」属合法发薪安排，不报压工资', () => {
  const got = idsOf('乙方报酬于次月 10 日发放上月工资，遇节假日提前至最近工作日。');
  assert(!got.includes('wage_withhold'), `误报：${got.join(', ')}`);
  return '正确放行';
});
check('离职须经甲方同意 → 高风险', () => {
  const r = analyze('乙方离职须经甲方同意。');
  const f = r.findings.find((x) => x.id === 'quit_consent');
  assert(f, `漏检：${r.findings.map((x) => x.id).join(', ')}`);
  assert(f.level === 'high', `等级异常：${f.level}`);
  assert(idsOf('经甲方同意后方可终止本协议。').includes('quit_consent'), '变体句式漏检');
  return '两种句式均命中';
});
check('提前通知即可离职 → 不误报', () => {
  const got = idsOf('乙方提前 7 日书面通知甲方即可终止本协议。');
  assert(!got.includes('quit_consent'), `误报：${got.join(', ')}`);
  return '正确放行';
});

// ---------- 5b. 口语 / 招聘话术 ----------
console.log('\n\x1b[1m[5b] 口语与人工核对\x1b[0m');

/* 口语描述为改写样本（非用户原文）：无合同标记，含 6 项不合理要求 */
const ORAL_SAMPLE = '这边是奶茶店招周末兼职，来了先干两天试岗，试岗没有工资，转正了再算。'
  + '上班前有两天培训，培训的费用要自己先掏，说是公司规定。'
  + '忙的时候不能请假，请假一天扣两百。'
  + '下班时间不固定，老板说几点下班就几点下班，有时候还要随叫随到。'
  + '来的时候押金先交三百，身份证原件也放店里，工资先压一个月，做满三个月才一起结。';

check('口语描述命中：无薪试岗 / 自费培训 / 工时与请假 / 押金 / 扣证 / 压工资', () => {
  const got = analyze(ORAL_SAMPLE).findings.map((f) => f.id);
  const need = ['probation_unpaid', 'training_fee', 'forced_overtime', 'deposit', 'id_card', 'wage_withhold'];
  const missing = need.filter((id) => !got.includes(id));
  assert(!missing.length, `漏检：${missing.join(', ')}｜实际：${got.join(', ')}`);
  return `命中 ${got.length} 条：${got.join(', ')}`;
});
check('口语输入标记为「可能漏判」，正式合同不标记', () => {
  assert(analyze(ORAL_SAMPLE).meta.informalInput === true, '口语描述未标记');
  const formal = '甲方（用人单位）：某公司\n乙方（劳动者）：张某\n合同期限自 2025 年 3 月 1 日起。';
  assert(analyze(formal).meta.informalInput === false, '正式合同被误标为口语');
  return '标记正确';
});
check('0 命中不再显示「基本健康」，改为需人工复核', () => {
  const r = analyze(CLEAN_SAMPLE);
  assert(r.meta.total === 0, `仍有命中：${r.findings.map((f) => f.id).join(', ')}`);
  assert(/需人工复核/.test(r.meta.grade) && !/基本健康/.test(r.meta.grade), `等级文案异常：${r.meta.grade}`);
  return `等级：${r.meta.grade}（分数仍为 ${r.meta.score}）`;
});
check('正式变体：自费岗前培训费 → 命中培训费', () => {
  const got = analyze('乙方须在入职前自行承担岗前培训费 800 元，培训期间不支付报酬。').findings.map((f) => f.id);
  assert(got.includes('training_fee'), `漏检：${got.join(', ')}`);
  return '已命中';
});
check('正式变体：不得请假 + 请假扣钱 → 命中工时规则', () => {
  const got = analyze('乙方在工作期间不得请假；确需请假的，每天扣 200 元。').findings.map((f) => f.id);
  assert(got.includes('forced_overtime'), `漏检：${got.join(', ')}`);
  return '已命中';
});
check('正式变体：身份证交公司 + 工资押一月 → 命中扣证与压工资', () => {
  const got = analyze('乙方应将身份证原件交由甲方保管，工资押一个月，离职时一次结清。').findings.map((f) => f.id);
  assert(got.includes('id_card') && got.includes('wage_withhold'), `漏检：${got.join(', ')}`);
  return '已命中';
});
check('反例：公司承担培训费 → 不报培训费', () => {
  const got = analyze('公司承担全部岗前培训费用，培训期间照发工资。').findings.map((f) => f.id);
  assert(!got.includes('training_fee'), `误报：${got.join(', ')}`);
  return '正确放行';
});
check('反例：加班按规定支付加班费 → 不报强制加班', () => {
  const got = analyze('因业务需要加班的，公司按规定支付加班费：工作日 150%、休息日 200%。').findings.map((f) => f.id);
  assert(!got.includes('forced_overtime'), `误报：${got.join(', ')}`);
  return '正确放行';
});
check('反例：可以申请请假 + 工作时间协商确定 → 无命中', () => {
  const r = analyze('乙方可以申请请假，工作时间由双方协商确定，每周不超过 24 小时。');
  assert(r.findings.length === 0, `误报：${r.findings.map((f) => f.id).join(', ')}`);
  return '正确放行';
});

// ---------- 6. 纠纷模式 ----------
console.log('\n\x1b[1m[6] 纠纷模式\x1b[0m');
check('证据清单 / 投诉渠道 / 仲裁模板齐备', () => {
  const d = buildDispute(reports['03-agency-parttime.txt']);
  assert(d.evidence.length >= 4, '证据分组不足');
  assert(d.evidence.every((g) => g.items.length > 0), '存在空证据组');
  assert(d.channels.length >= 6, '投诉渠道不足');
  assert(/劳动人事争议仲裁申请书/.test(d.template), '模板缺标题');
  assert(/仲裁请求/.test(d.template) && /事实与理由/.test(d.template), '模板缺要素');
  assert(/返还押金/.test(d.template), '模板未按命中风险生成请求事项');
  return `${d.evidence.length} 组证据 / ${d.channels.length} 个渠道 / 模板 ${d.template.length} 字`;
});
check('投诉渠道对命中类型做推荐标记', () => {
  const d = buildDispute(reports['03-agency-parttime.txt']);
  const recommended = d.channels.filter((c) => c.recommended).map((c) => c.name);
  assert(recommended.length > 0, '无推荐渠道');
  return `推荐：${recommended.slice(0, 3).join('、')}`;
});
check('空命中也能生成可用模板', () => {
  const d = buildDispute(analyze(CLEAN_SAMPLE));
  assert(/支付拖欠的劳动报酬/.test(d.template), '缺兜底请求');
  return '兜底正常';
});

// ---------- 7. HTTP 接口 ----------
console.log('\n\x1b[1m[7] HTTP 接口\x1b[0m');

function request(port, method, p, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request(
      { host: '127.0.0.1', port, method, path: p, headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {} },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function httpTests() {
  process.env.PORT = '4317';
  const server = require('../server');
  await new Promise((r) => setTimeout(r, 300));
  const port = 4317;

  const run = async (name, fn) => {
    try {
      const detail = await fn();
      pass += 1;
      console.log(`  \x1b[32m✓\x1b[0m ${name}${detail ? `  \x1b[90m${detail}\x1b[0m` : ''}`);
    } catch (err) {
      fail += 1;
      failures.push({ name, message: err.message });
      console.log(`  \x1b[31m✗ ${name}\x1b[0m\n    \x1b[31m${err.message}\x1b[0m`);
    }
  };

  await run('GET / 返回页面', async () => {
    const r = await request(port, 'GET', '/');
    assert(r.status === 200, `状态码 ${r.status}`);
    assert(/兼职合同风险审查|合同体检/.test(r.body), '页面内容异常');
    return `${r.body.length} 字节`;
  });

  await run('GET /api/health 正常', async () => {
    const r = await request(port, 'GET', '/api/health');
    const data = JSON.parse(r.body);
    assert(r.status === 200 && data.ok && data.rules === 27, '健康检查异常');
    return `rules=${data.rules}`;
  });

  await run('GET /api/samples 返回 3 份示例', async () => {
    const r = await request(port, 'GET', '/api/samples');
    const data = JSON.parse(r.body);
    assert(data.samples.length === 3, `示例数量 ${data.samples.length}`);
    return data.samples.map((s) => s.title.slice(0, 14)).join(' | ');
  });

  await run('POST /api/analyze 返回体检报告', async () => {
    const text = fs.readFileSync(path.join(__dirname, 'fixtures', '01-campus-promotion.txt'), 'utf8');
    const r = await request(port, 'POST', '/api/analyze', { text });
    const data = JSON.parse(r.body);
    assert(r.status === 200 && data.ok, `状态码 ${r.status}`);
    assert(data.meta.total === 7, `命中数量 ${data.meta.total}`);
    return `评分 ${data.meta.score} / ${data.meta.grade}`;
  });

  await run('POST /api/analyze 空文本返回 400', async () => {
    const r = await request(port, 'POST', '/api/analyze', { text: '' });
    assert(r.status === 400, `状态码 ${r.status}`);
    return JSON.parse(r.body).error;
  });

  await run('POST /api/dispute 生成纠纷材料', async () => {
    const text = fs.readFileSync(path.join(__dirname, 'fixtures', '03-agency-parttime.txt'), 'utf8');
    const r = await request(port, 'POST', '/api/dispute', { text });
    const data = JSON.parse(r.body);
    assert(r.status === 200 && data.template.includes('仲裁'), '生成失败');
    return `${data.evidence.length} 组证据`;
  });

  await run('静态资源不可目录穿越', async () => {
    const r = await request(port, 'GET', '/../server.js');
    assert(r.status === 403 || r.status === 404, `状态码 ${r.status}`);
    return `已拦截（${r.status}）`;
  });

  await run('不存在的接口返回 JSON 404', async () => {
    const r = await request(port, 'POST', '/api/nope', {});
    assert(r.status === 404, `状态码 ${r.status}`);
    return 'ok';
  });

  // ---------- 7. 图片 OCR ----------
  console.log('\n\x1b[1m[7] 图片识别（OCR）\x1b[0m');
  const OCR_DIR = path.join(__dirname, 'fixtures', 'images');
  const imgData = (name) => `data:image/png;base64,${fs.readFileSync(path.join(OCR_DIR, name)).toString('base64')}`;

  await run('GET /api/ocr/status 报告引擎可用', async () => {
    const r = await request(port, 'GET', '/api/ocr/status');
    const d = JSON.parse(r.body);
    assert(r.status === 200 && d.available, `不可用：${(d.missing || []).join('、')}`);
    assert(d.maxImages === 6, '缺少数量上限');
    return `${d.engine} · ${d.langs.join('+')}`;
  });

  let mergedOcr = '';
  await run('两张合同照片按顺序识别并合并', async () => {
    const texts = [];
    for (const name of ['contract-page-1.png', 'contract-page-2.png']) {
      const r = await request(port, 'POST', '/api/ocr', { image: imgData(name) });
      const d = JSON.parse(r.body);
      assert(r.status === 200 && d.ok, `${name} 识别失败：${r.status} ${d.error || ''}`);
      assert(d.confidence > 60, `${name} 置信度过低：${d.confidence}`);
      texts.push(d.text);
    }
    mergedOcr = texts.join('\n\n');
    ['押金', '服装费', '罚款', '肖像'].forEach((kw) => {
      assert(mergedOcr.includes(kw), `规范文本中未识别出「${kw}」`);
    });
    return `${mergedOcr.length} 字，首张包含「${texts[0].split('\n')[0]}」`;
  });

  await run('OCR 合并文本可直接出报告（上传→扫描全链路）', async () => {
    const r = await request(port, 'POST', '/api/analyze', { text: mergedOcr });
    const d = JSON.parse(r.body);
    assert(r.status === 200 && d.ok, '分析失败');
    const ids = d.findings.map((f) => f.id);
    ['deposit', 'uniform_fee', 'salary_vague', 'late_fine', 'quit_deduct', 'portrait_forever', 'oral_promise'].forEach((id) => {
      assert(ids.includes(id), `漏检 ${id}｜实际：${ids.join(', ')}`);
    });
    return `评分 ${d.meta.score}，命中 ${ids.length} 条（红 ${d.meta.counts.red} / 高 ${d.meta.counts.high} / 注 ${d.meta.counts.notice}）`;
  });

  await run('空白图片：明确提示识别不出字（422）', async () => {
    const r = await request(port, 'POST', '/api/ocr', { image: imgData('blank.png') });
    const d = JSON.parse(r.body);
    assert(r.status === 422, `状态码 ${r.status}`);
    assert(d.code === 'NO_TEXT' && /没有识别出可用文字/.test(d.error), '提示不明确');
    return d.error.slice(0, 24) + '…';
  });

  await run('非图片数据被拒绝（400）', async () => {
    const fake = `data:image/png;base64,${Buffer.from('这不是图片而是纯文本内容'.repeat(20)).toString('base64')}`;
    const r = await request(port, 'POST', '/api/ocr', { image: fake });
    const d = JSON.parse(r.body);
    assert(r.status === 400 && d.code === 'BAD_IMAGE', `状态码 ${r.status}`);
    return d.error;
  });

  await run('OCR 之后文字录入接口仍正常（回归）', async () => {
    const r = await request(port, 'POST', '/api/analyze', { text: CLEAN_SAMPLE });
    const d = JSON.parse(r.body);
    assert(r.status === 200 && d.ok && d.findings.length === 0, '文字录入流程受影响');
    return `干净合同评分 ${d.meta.score}`;
  });

  server.close();
  try {
    await require('../src/ocr').shutdown();
  } catch (e) {
    /* 关闭失败不影响结论 */
  }
}

httpTests().then(() => {
  console.log('\n\x1b[1m自测结果\x1b[0m');
  console.log(`  通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) {
    failures.forEach((f) => console.log(`  \x1b[31m- ${f.name}: ${f.message}\x1b[0m`));
    process.exit(1);
  }
  console.log('  \x1b[32m全部通过\x1b[0m\n');
  process.exit(0);
});
