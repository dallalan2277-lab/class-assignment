// 근거 기반 편차 설명 카드 (05 §4.4.1, D-005)
// - 독립 검증기 함수(validateHard / balanceReport / balanceScore / computeAcademic)만 쓴다. core/engine 은 절대 import 하지 않는다.
// - 분류: 'division'(① 나눗셈) / 'hard'(② 필수 조건, 시뮬레이션 확인) / 'tradeoff'(③ 복합 균형 맞바꿈) /
//         'improvable'(개선 가능) / 'unverified'(확인되지 않음). 모든 줄은 evidence 객체를 가진다(문장은 deviationText 가 evidence 로만 만든다).
// - 후보 = hi 반 → lo 반 묶음 이동 ∪ hi·lo 반 사이 묶음↔묶음 교환 중 실제로 범위를 줄이는 것. 묶음을 쪼개는 후보는 만들지 않는다.
// - 이웃 탐색 범위 안의 확인이며 전체 재배치 증명이 아니다(카드 각주로 늘 표시).
import { validateHard, balanceReport, balanceScore, computeAcademic } from '../validator/validator.mjs';
import { computeBundles, bundlesByClass } from '../editor/bundles.mjs';
import { renderLine, renderSummary, FOOTNOTE, ITEM_META } from './deviationText.mjs';

const EPS = 1e-9;
const CODE_PRIORITY = ['MUST_SEPARATE_VIOLATION', 'MUST_TOGETHER_VIOLATION', 'FIXED_VIOLATION', 'CAPACITY_VIOLATION', 'GENDER_RULE_VIOLATION'];
const COUNT_ITEMS = ['size', 'M', 'F', 'pos', 'neg', 'g+3', 'g-3', 'acadMissing'];
// 항목별 관련 검증기 경고 (③에서 "허용 범위 안/밖" 판정에 그대로 사용)
const RELATED_WARNING = {
  pos: (w) => (w.code === 'POS_NEG_COUNT_IMBALANCE' && w.key === 'pos') || w.code === 'NET_SUM_MASKS_IMBALANCE',
  neg: (w) => (w.code === 'POS_NEG_COUNT_IMBALANCE' && w.key === 'neg') || w.code === 'NET_SUM_MASKS_IMBALANCE',
  P: (w) => w.code === 'NET_SUM_MASKS_IMBALANCE',
  N: (w) => w.code === 'NET_SUM_MASKS_IMBALANCE',
  'g+3': (w) => (w.code === 'EXTREME_CONCENTRATION' && w.grade === 3) || w.code === 'NET_SUM_MASKS_IMBALANCE',
  'g-3': (w) => (w.code === 'EXTREME_CONCENTRATION' && w.grade === -3) || w.code === 'NET_SUM_MASKS_IMBALANCE',
};

export function deviationItems(instance) {
  const on = !!instance.academic && instance.academic.enabled !== false;
  return ['size', 'M', 'F', 'pos', 'neg', 'P', 'N', 'g+3', 'g-3', ...(on ? ['acadMean', 'acadMissing'] : [])];
}

// 학생 한 명의 항목 기여분 (반 합계는 기여분의 합, acadMean 은 acadSum/acadValid)
function contributions(instance) {
  const ac = computeAcademic(instance);
  const out = new Map();
  for (const s of instance.students) {
    if (s.excluded) continue;
    const g = s.schoolLifeGrade;
    const c = { size: 1, M: s.gender === 'M' ? 1 : 0, F: s.gender === 'F' ? 1 : 0, pos: g > 0 ? 1 : 0, neg: g < 0 ? 1 : 0, P: Math.max(g, 0), N: Math.max(-g, 0), 'g+3': g === 3 ? 1 : 0, 'g-3': g === -3 ? 1 : 0, acadValid: 0, acadSum: 0, acadMissing: 0 };
    if (ac.enabled) { const a = ac.byStudent.get(s.studentId); if (a.valid) { c.acadValid = 1; c.acadSum = a.raw; } else c.acadMissing = 1; }
    out.set(s.studentId, c);
  }
  return out;
}
const KEYS = ['size', 'M', 'F', 'pos', 'neg', 'P', 'N', 'g+3', 'g-3', 'acadValid', 'acadSum', 'acadMissing'];
function addInto(agg, c, sign) { for (const k of KEYS) agg[k] += sign * c[k]; }
function itemValue(agg, item) { return item === 'acadMean' ? (agg.acadValid ? agg.acadSum / agg.acadValid : null) : agg[item]; }
function rangeOfItem(aggs, item) {
  const vs = Object.values(aggs).map((a) => itemValue(a, item)).filter((v) => v != null);
  return vs.length ? Math.max(...vs) - Math.min(...vs) : 0;
}

function divisionFloor(instance, total) {
  const k = instance.classes.length;
  const mids = instance.classes.map((c) => (c.minSize + c.maxSize) / 2);
  const equal = mids.every((m) => Math.abs(m - mids[0]) < EPS);
  if (equal) return { floor: total % k === 0 ? 0 : 1, equalShares: true, quotient: Math.floor(total / k), remainder: total % k };
  const sum = mids.reduce((a, b) => a + b, 0);
  const t = mids.map((m) => (total * m) / sum);
  const fl = Math.max(0, Math.floor(Math.max(...t) + EPS) - Math.ceil(Math.min(...t) - EPS));
  return { floor: fl, equalShares: false, targets: t.map((x) => +x.toFixed(3)) };
}

/**
 * @param {object} instance ca-instance/0.1
 * @param {object} assignment { studentId: classId }
 * @param {{ budgetMs?:number, now?:()=>number }} [opts]
 */
export function explainDeviations(instance, assignment, { budgetMs = 3000, now = () => performance.now(), maxExamples = 3 } = {}) {
  const t0 = now();
  const deadline = t0 + budgetMs;
  const hard0 = validateHard(instance, assignment);
  const rep = balanceReport(instance, assignment, { hard: hard0 });
  const score0 = balanceScore(instance, assignment).score;
  const contrib = contributions(instance);
  const bundleInfo = computeBundles(instance);
  const byClass = bundlesByClass(bundleInfo, assignment);
  const classIds = instance.classes.map((c) => c.classId);
  const names = { student: new Map(instance.students.map((s) => [s.studentId, s.name || s.studentId])), cls: new Map(instance.classes.map((c) => [c.classId, c.name || c.classId])) };
  const nm = (id) => names.student.get(id) ?? id;
  const cn = (id) => names.cls.get(id) ?? id;
  const aggs = Object.fromEntries(classIds.map((c) => [c, Object.fromEntries(KEYS.map((k) => [k, 0]))]));
  for (const [sid, cid] of Object.entries(assignment)) if (contrib.has(sid) && aggs[cid]) addInto(aggs[cid], contrib.get(sid), 1);
  const bundleAgg = new Map();
  for (const b of bundleInfo.bundles.values()) {
    const a = Object.fromEntries(KEYS.map((k) => [k, 0]));
    for (const m of b.members) addInto(a, contrib.get(m), 1);
    bundleAgg.set(b.bundleId, a);
  }
  const k = classIds.length;
  const lines = [];
  let budgetHit = false;

  for (const item of deviationItems(instance)) {
    const values = Object.fromEntries(classIds.map((c) => [c, itemValue(aggs[c], item)]));
    const range = rangeOfItem(aggs, item);
    if (range < EPS) continue;
    const meta = ITEM_META[item];
    const countable = COUNT_ITEMS.includes(item);
    const total = countable ? classIds.reduce((s, c) => s + aggs[c][item], 0) : null;
    const div = countable ? divisionFloor(instance, total) : null;
    const base = { item, label: meta.label, unit: meta.unit, range, values, k };
    if (countable && range <= div.floor + EPS) {
      lines.push(line({ ...base, category: 'division', T: total, floor: div.floor, ...div }));
      continue;
    }
    if (budgetHit || now() > deadline) { budgetHit = true; lines.push(line({ ...base, category: 'unverified', reason: 'BUDGET', floor: div?.floor ?? null, triedCount: 0, candidateCount: null })); continue; }
    const vals = Object.values(values).filter((v) => v != null);
    const vmax = Math.max(...vals), vmin = Math.min(...vals);
    const hi = classIds.filter((c) => values[c] != null && Math.abs(values[c] - vmax) < EPS);
    const lo = classIds.filter((c) => values[c] != null && Math.abs(values[c] - vmin) < EPS);
    // 후보 만들기 (범위를 실제로 줄이는 것만)
    const cands = [];
    const tryCand = (op, changes) => {
      for (const [cid, bid, sign] of changes) addInto(aggs[cid], bundleAgg.get(bid), sign);
      const r = rangeOfItem(aggs, item);
      for (const [cid, bid, sign] of changes) addInto(aggs[cid], bundleAgg.get(bid), -sign);
      if (r < range - EPS) cands.push({ ...op, newRange: r });
    };
    for (const h of hi) for (const l of lo) {
      for (const ub of byClass.get(h) || []) {
        tryCand({ command: 'MOVE', from: h, to: l, a: ub }, [[h, ub, -1], [l, ub, 1]]);
        for (const vb of byClass.get(l) || []) tryCand({ command: 'SWAP', from: h, to: l, a: ub, b: vb }, [[h, ub, -1], [l, ub, 1], [l, vb, -1], [h, vb, 1]]);
      }
    }
    if (!cands.length) { lines.push(line({ ...base, category: 'unverified', reason: 'NO_CANDIDATE', floor: div?.floor ?? null, triedCount: 0, candidateCount: 0 })); continue; }
    const tried = [];
    let outOfTime = false;
    for (const c of cands) {
      if (now() > deadline) { outOfTime = true; break; }
      const next = { ...assignment };
      for (const m of bundleInfo.bundles.get(c.a).members) next[m] = c.to;
      if (c.b) for (const m of bundleInfo.bundles.get(c.b).members) next[m] = c.from;
      const hard = validateHard(instance, next);
      const codes = [...new Set(hard.violations.map((v) => v.code))];
      const rec = { command: c.command, fromClassId: c.from, toClassId: c.to, studentIdsA: bundleInfo.bundles.get(c.a).members, studentIdsB: c.b ? bundleInfo.bundles.get(c.b).members : [], newRange: c.newRange, blockingCodes: codes, primaryCode: CODE_PRIORITY.find((x) => codes.includes(x)) || codes[0] || null };
      if (!hard.valid) rec.firstViolation = hard.violations.slice().sort((x, y) => CODE_PRIORITY.indexOf(x.code) - CODE_PRIORITY.indexOf(y.code))[0];
      else rec.scoreDelta = balanceScore(instance, next).score - score0;
      tried.push(rec);
    }
    if (outOfTime) { budgetHit = true; lines.push(line({ ...base, category: 'unverified', reason: 'BUDGET', floor: div?.floor ?? null, triedCount: tried.length, candidateCount: cands.length })); continue; }
    const blocked = tried.filter((t) => t.blockingCodes.length);
    const feasible = tried.filter((t) => !t.blockingCodes.length);
    const blockedByCode = {};
    for (const t of blocked) blockedByCode[t.primaryCode] = (blockedByCode[t.primaryCode] || 0) + 1;
    const common = { ...base, floor: div?.floor ?? null, triedCount: tried.length, candidateCount: cands.length, blockedByCode, tried: tried.map(compact) };
    if (!feasible.length) {
      const examples = blocked.slice(0, maxExamples).map((t) => exampleOf(t, instance, nm, cn));
      lines.push(line({ ...common, category: 'hard', examples }));
      continue;
    }
    const improving = feasible.filter((t) => t.scoreDelta <= EPS);
    if (improving.length) {
      lines.push(line({ ...common, category: 'improvable', improving: improving.slice(0, maxExamples).map(compact), improvingCount: improving.length }));
      continue;
    }
    const best = feasible.slice().sort((x, y) => x.scoreDelta - y.scoreDelta)[0];
    const worsened = worsenedItems(instance, aggs, best, bundleInfo, bundleAgg);
    const warned = RELATED_WARNING[item] ? rep.warnings.filter(RELATED_WARNING[item]).map((w) => w.code) : [];
    lines.push(line({ ...common, category: 'tradeoff', feasibleCount: feasible.length, bestFeasible: { ...compact(best), worsened }, withinTolerance: warned.length === 0, relatedWarnings: [...new Set(warned)] }));
  }
  const byCategory = { division: 0, hard: 0, tradeoff: 0, improvable: 0, unverified: 0 };
  for (const l of lines) byCategory[l.category]++;
  const card = { kind: 'DeviationCard', budgetMs, elapsedMs: now() - t0, academicEnabled: rep.academic.enabled, scoreBefore: score0, lines, summary: { total: lines.length, byCategory }, footnote: FOOTNOTE };
  card.summary.text = renderSummary(card.summary);
  return card;
}

function line(evidence) {
  return { item: evidence.item, label: evidence.label, category: evidence.category, text: renderLine(evidence), evidence };
}
function compact(t) {
  return { command: t.command, fromClassId: t.fromClassId, toClassId: t.toClassId, studentIdsA: t.studentIdsA, studentIdsB: t.studentIdsB, newRange: t.newRange, blockingCodes: t.blockingCodes, primaryCode: t.primaryCode, scoreDelta: t.scoreDelta ?? null };
}
function exampleOf(t, instance, nm, cn) {
  const v = t.firstViolation;
  const ex = { code: v.code, command: t.command, studentNames: t.studentIdsA.map(nm), fromClassName: cn(t.fromClassId), toClassName: cn(t.toClassId) };
  if (v.code === 'MUST_SEPARATE_VIOLATION') {
    const moved = new Set([...t.studentIdsA, ...t.studentIdsB]);
    const [x, y] = v.studentIds;
    const mover = moved.has(x) ? x : y;
    const other = mover === x ? y : x;
    const toC = t.studentIdsA.includes(mover) ? t.toClassId : t.fromClassId;
    const fromC = t.studentIdsA.includes(mover) ? t.fromClassId : t.toClassId;
    Object.assign(ex, { studentName: nm(mover), otherName: nm(other), fromClassName: cn(fromC), toClassName: cn(toC) });
  } else if (v.code === 'FIXED_VIOLATION') Object.assign(ex, { studentName: nm(v.studentIds[0]), fixedClassName: cn(v.fixedClassId) });
  else if (v.code === 'CAPACITY_VIOLATION' || v.code === 'GENDER_RULE_VIOLATION') Object.assign(ex, { className: cn(v.classId), count: v.count, min: v.min, max: v.max, gender: v.gender ?? null });
  else if (v.code === 'MUST_TOGETHER_VIOLATION') Object.assign(ex, { studentNames: v.studentIds.map(nm) });
  return ex;
}
function worsenedItems(instance, aggs, t, bundleInfo, bundleAgg) {
  const items = deviationItems(instance);
  const before = Object.fromEntries(items.map((i) => [i, rangeOfItem(aggs, i)]));
  const ch = [[t.fromClassId, t.studentIdsA, -1], [t.toClassId, t.studentIdsA, 1]];
  if (t.studentIdsB.length) ch.push([t.toClassId, t.studentIdsB, -1], [t.fromClassId, t.studentIdsB, 1]);
  const bid = (ids) => ids.slice().sort().join('+');
  for (const [cid, ids, s] of ch) addInto(aggs[cid], bundleAgg.get(bid(ids)), s);
  const after = Object.fromEntries(items.map((i) => [i, rangeOfItem(aggs, i)]));
  for (const [cid, ids, s] of ch) addInto(aggs[cid], bundleAgg.get(bid(ids)), -s);
  return items.filter((i) => after[i] > before[i] + EPS).map((i) => ({ item: i, label: ITEM_META[i].label, unit: ITEM_META[i].unit, before: before[i], after: after[i] })).sort((x, y) => (y.after - y.before) - (x.after - x.before));
}
