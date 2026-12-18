// 학급 수가 바뀔 때만 사용한다. 기초 반은 이동 비용에만 쓰며 정원·균형의 기준으로 쓰지 않는다.
import { buildModel, evaluate, hardOk, rng, toStudentAssignment } from './model.mjs';
import { State, construct } from './solver_lns.mjs';
import { solveMoves } from './repair/highs.mjs';
import { getHighs } from './solver_highs.mjs';
import { resizeLimits } from '../validator/resizeLimits.mjs';

const fields = ['M', 'F', 'negative', 'positive', 'net', 'low', 'worst', 'high', 'valid', 'sum'];
const empty = () => Object.fromEntries(fields.map(f => [f, 0]));
function add(row, values, sign) {
  for (const f of fields) row[f] += sign * values[f];
}

function prepare(m) {
  const { baseAssignment, emphasis } = m.instance.resize;
  const width = resizeLimits(emphasis);
  const bands = { M: width.gender, F: width.gender, negative: width.negative, positive: width.points,
    net: width.points, low: width.low, high: width.extreme };
  const scores = [];
  const total = empty();
  for (const u of m.units) {
    u.cost = m.classes.map(c => u.members.filter(id => baseAssignment[id] !== c.classId).length);
    u.values = { ...empty(), size: u.size, M: u.males, F: u.females };
  }
  for (const s of m.students) {
    const v = m.units[m.unitOfStudent.get(s.studentId)].values;
    const g = s.schoolLifeGrade;
    v.negative += Math.max(0, -g);
    v.positive += Math.max(0, g);
    v.net += g;
    v.low += Number(g === -3);
    v.worst += Number(g === -4);
    v.high += Number(g === 3);
    const score = s.scores[m.instance.academic.subjects?.[0]];
    if (Number.isFinite(score)) { v.sum += score; v.valid++; scores.push(score); }
  }
  for (const u of m.units) add(total, u.values, 1);
  if (total.worst) bands.worst = width.worst;
  const limits = {};
  for (const [f, delta] of Object.entries(bands)) {
    const target = total[f] / m.k;
    limits[f] = [Math.floor(target) - delta, Math.ceil(target) + delta];
  }
  if (width.academic != null && scores.length) {
    const mean = total.sum / scores.length;
    const delta = width.academic * Math.sqrt(scores.reduce((a, s) => a + (s - mean) ** 2, 0) / scores.length);
    limits.mean = [mean - delta, mean + delta];
  }
  return limits;
}

function totals(m, x) {
  const rows = m.classes.map(empty);
  for (const u of m.units) add(rows[x[u.index]], u.values, 1);
  return rows;
}
function excess(row, limits) {
  let sum = 0;
  for (const f in limits) {
    if (f === 'mean' && !row.valid) { sum += 1; continue; }
    const value = f === 'mean' ? row.sum / row.valid : row[f];
    const [lo, hi] = limits[f];
    sum += Math.max(0, lo - value - 1e-9, value - hi - 1e-9);
  }
  return sum;
}
const fits = (m, x, limits) => totals(m, x).every(row => !excess(row, limits));

// 한 명(또는 동반 묶음) 이동과 맞교환. 허용 폭 → 이동 수 → 전체 자동과 같은 균형 점수 순.
// 유효안에서 출발하면 폭을 벗어나거나 이동 수가 늘어나는 교환은 한 번도 채택하지 않는다.
function refine(m, x, limits) {
  const st = new State(m, x), rows = totals(m, x);
  const free = m.units.filter(u => u.fixedClass < 0);
  function attempt(u, b, v) {
    const a = st.a[u.index];
    if (a === b || !st.canMove(u.index, b, v?.index) || (v && !st.canMove(v.index, a, u.index))) return false;
    const d = (v?.size ?? 0) - u.size;
    if (!st.capOk(a, d, 0, 0) || !st.capOk(b, -d, 0, 0)) return false;
    const moved = u.cost[b] - u.cost[a] + (v ? v.cost[a] - v.cost[b] : 0);
    const penalty = () => excess(rows[a], limits) + excess(rows[b], limits);
    const before = penalty();
    if (!before && moved > 0) return false;
    function update(sign) {
      add(rows[a], u.values, -sign); add(rows[b], u.values, sign);
      if (v) { add(rows[b], v.values, -sign); add(rows[a], v.values, sign); }
    }
    update(1);
    const delta = penalty() - before;
    if (delta <= 0 && (delta < -1e-9 || moved <= 0)) {
      const old = st.obj;
      st.apply(u.index, b);
      if (v) st.apply(v.index, a);
      if (delta < -1e-9 || moved < 0 || st.obj < old - 1e-9) return true;
      st.apply(u.index, a);
      if (v) st.apply(v.index, b);
    }
    update(-1);
    return false;
  }
  for (let pass = 0; pass < 12; pass++) {
    let changed = false;
    for (const u of free) {
      for (let c = 0; c < m.k; c++) if (attempt(u, c)) changed = true;
      for (const v of free) if (v.index > u.index && attempt(u, st.a[v.index], v)) changed = true;
    }
    if (!changed) break;
  }
  return st.a;
}

export async function solveResize(instance, { timeLimitMs, loadHighs, seed, emit, shouldCancel }) {
  const start = performance.now(), end = start + timeLimitMs;
  const m = buildModel(instance);
  const bands = prepare(m);
  const limits = instance.resize.level === 'compromise' ? bands : {};
  const fail = (status, diagnosis) => ({ status, diagnosis, candidates: [], timings: {} });
  let highs;
  if (loadHighs) {
    emit({ phase: 'highs_loading' });
    try { highs = await getHighs(loadHighs === true ? undefined : loadHighs); }
    catch { /* 계산 모듈이 없으면 JS로 찾은 유효안만 허용한다. */ }
  }
  if (shouldCancel?.() || performance.now() >= end) return fail('UNKNOWN');
  const solve = (bounds) => solveMoves(highs, m, m.classes.map(c => ({
    size: [c.minSize, c.maxSize], ...bounds,
  })), end, seed, x => fits(m, x, bounds));
  const result = highs ? solve(limits) : {};
  if (result.impossible) {
    if (limits !== bands) return fail('INFEASIBLE');
    // 필수만으로도 불가능한지 별도 증명한다. 아래 가정 계산 결과는 배정안으로 내보내지 않는다.
    const hard = solve({});
    if (hard.impossible) return fail('INFEASIBLE');
    if (!hard.x) return fail('UNKNOWN');
    const conflict = { ...limits };
    let narrowed = true; // 시간 안에 판정하지 못한 지표는 빼지 않고 남긴다(막는 지표를 빠뜨리지 않게).
    for (const f of Object.keys(limits)) {
      if (performance.now() >= end || shouldCancel?.()) { narrowed = false; break; }
      const subset = { ...conflict };
      delete subset[f];
      const probe = solve(subset);
      if (probe.impossible) delete conflict[f];
      else if (!probe.x) narrowed = false;
    }
    return fail('BLOCKED_BY_CRITERIA', { fields: Object.keys(conflict), narrowed });
  }
  let x = result.x;
  if (!x && performance.now() < end) {
    const initial = construct(m, rng(seed), end);
    if (initial) x = refine(m, initial, {});
  }
  if (!x || shouldCancel?.()) return fail('UNKNOWN');
  x = refine(m, x, limits);
  if (!hardOk(m, x) || !fits(m, x, limits)) return fail('UNKNOWN');
  const moved = m.units.reduce((a, u) => a + u.cost[x[u.index]], 0);
  const optimal = result.optimal === true && moved === result.moved;
  const candidate = { assignment: toStudentAssignment(m, x), objective: evaluate(m, x), elapsedMs: performance.now() - start };
  return { status: 'FEASIBLE', candidates: [candidate], minimality: { proven: optimal, moved }, timings: {} };
}
