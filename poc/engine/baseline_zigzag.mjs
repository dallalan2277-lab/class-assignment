// 비교 베이스라인: 성적 지그재그(뱀 모양) 초기 배치 → 필수 조건 수리 교환 → 반복 맞교환(1:1, 처음 개선 채택)
// 기존 반편성 도구 방식(명세 7.1). 필수 조건을 처음부터 고려하지 않으므로 수리에 실패하면 UNKNOWN을 보고한다.
// 개선 단계는 공정한 비교를 위해 다른 엔진과 같은 목적함수(model.mjs evaluate 정의)를 쓴다.
import { buildModel, evaluate, hardOk, toStudentAssignment, rng as makeRng } from './model.mjs';
import { preflight } from './preflight.mjs';

function academicKey(model) {
  // 단위의 성적 표준점수 평균(누락 학생은 제외, 전원 누락이면 null)
  const fAcad = model.feats.indexOf('acadDev'), fMiss = model.feats.indexOf('acadMissing');
  return model.units.map((u) => {
    let z = 0, miss = 0;
    for (let t = 0; t < u.fi.length; t++) { if (u.fi[t] === fAcad) z = u.fv[t]; if (u.fi[t] === fMiss) miss = u.fv[t]; }
    const valid = u.size - miss;
    return valid > 0 ? z / valid : null;
  });
}

function violations(model, a) {
  const { k, units } = model;
  const size = new Int32Array(k), M = new Int32Array(k), Fm = new Int32Array(k);
  for (const u of units) { size[a[u.index]] += u.size; M[a[u.index]] += u.males; Fm[a[u.index]] += u.females; }
  let v = 0;
  for (let c = 0; c < k; c++) {
    v += Math.max(0, model.minSize[c] - size[c]) + Math.max(0, size[c] - model.maxSize[c]);
    if (model.gender) v += Math.max(0, model.gender.Mmin - M[c]) + Math.max(0, M[c] - model.gender.Mmax) + Math.max(0, model.gender.Fmin - Fm[c]) + Math.max(0, Fm[c] - model.gender.Fmax);
  }
  for (const [x, y] of model.sepEdges) if (a[x] === a[y]) v++;
  return v;
}

export async function solveZigzag(instance, { timeLimitSec = 5, seed = 1, maxPasses = 50 } = {}) {
  const tAll = performance.now();
  const pf = preflight(instance);
  if (pf.status !== 'OK') return { engine: 'zigzag', status: pf.status === 'INFEASIBLE' ? 'INFEASIBLE' : 'NOT_READY', diagnosis: { source: 'preflight', issues: pf.issues }, candidates: [], timings: { preflightMs: pf.ms, totalMs: performance.now() - tAll } };
  const model = buildModel(instance);
  const { k, units } = model;
  const r = makeRng(seed);
  const deadline = tAll + timeLimitSec * 1000;
  const key = academicKey(model);
  // 1) 지그재그: 고정 먼저, 나머지는 성적 내림차순(누락은 맨 뒤) 뱀 순서로, 빈자리 있는 다음 반
  const a = new Int32Array(units.length).fill(-1);
  const size = new Int32Array(k);
  for (const u of units) if (u.fixedClass >= 0) { a[u.index] = u.fixedClass; size[u.fixedClass] += u.size; }
  const order = units.filter((u) => u.fixedClass < 0).map((u) => u.index)
    .sort((x, y) => (key[y] ?? -1e9) - (key[x] ?? -1e9) || x - y);
  const snake = [];
  for (let i = 0; snake.length < 4 * k * Math.ceil(order.length / k + 1); i++) for (let c = 0; c < k; c++) snake.push(i % 2 === 0 ? c : k - 1 - c);
  let p = 0;
  for (const u of order) {
    const U = units[u];
    let placed = false;
    for (let t = 0; t < snake.length && !placed; t++) {
      const c = snake[(p + t) % snake.length];
      if (size[c] + U.size <= model.maxSize[c]) { a[u] = c; size[c] += U.size; p = (p + t + 1) % snake.length; placed = true; }
    }
    if (!placed) { a[u] = Math.floor(r() * k); size[a[u]] += U.size; }
  }
  const zigzagMs = performance.now() - tAll;
  // 2) 수리: 위반 수(정원·성비·필수 분리)를 줄이는 1:1 교환/이동 (고정 단위 제외)
  const free = units.filter((u) => u.fixedClass < 0).map((u) => u.index);
  let v = violations(model, a);
  let repairIters = 0;
  while (v > 0 && performance.now() < deadline) {
    repairIters++;
    const u = free[Math.floor(r() * free.length)], w = free[Math.floor(r() * free.length)];
    if (r() < 0.3) {
      // 단순 이동(인원 조정용)
      const from = a[u], to = Math.floor(r() * k);
      if (to === from) continue;
      a[u] = to;
      const nv = violations(model, a);
      if (nv <= v) { v = nv; continue; }
      a[u] = from;
      continue;
    }
    if (a[u] === a[w]) continue;
    const cu = a[u], cw = a[w];
    a[u] = cw; a[w] = cu;
    const nv = violations(model, a);
    if (nv <= v) { v = nv; continue; }
    a[u] = cu; a[w] = cw;
  }
  if (v > 0) {
    return { engine: 'zigzag', status: 'UNKNOWN', diagnosis: { source: 'zigzag', code: 'REPAIR_FAILED', message: `지그재그 배치 후 교환 수리로 필수 조건 위반 ${v}건을 해결하지 못함(불가능 증명 아님)` }, candidates: [], timings: { preflightMs: pf.ms, zigzagMs, firstFeasibleMs: null, totalMs: performance.now() - tAll } };
  }
  const firstFeasibleMs = performance.now() - tAll;
  const zigzagOnlyObjective = evaluate(model, a);
  const zigzagOnlyAssignment = toStudentAssignment(model, a); // 수리만 한 지그재그 결과(교환 개선 전)
  // 3) 반복 맞교환: 개선되는 1:1 교환을 처음 찾으면 채택, 한 바퀴 동안 개선이 없으면 종료(국소 최적)
  let obj = zigzagOnlyObjective, passes = 0, swaps = 0;
  let improved = true;
  while (improved && passes < maxPasses && performance.now() < deadline) {
    improved = false; passes++;
    for (let i = 0; i < free.length && performance.now() < deadline; i++) {
      for (let j = i + 1; j < free.length; j++) {
        const u = free[i], w = free[j];
        const cu = a[u], cw = a[w];
        if (cu === cw) continue;
        a[u] = cw; a[w] = cu;
        if (violations(model, a) === 0) {
          const no = evaluate(model, a);
          if (no < obj - 1e-9) { obj = no; swaps++; improved = true; continue; }
        }
        a[u] = cu; a[w] = cw;
      }
    }
  }
  if (!hardOk(model, a)) return { engine: 'zigzag', status: 'UNKNOWN', candidates: [], diagnosis: { source: 'zigzag', code: 'INTERNAL' }, timings: { totalMs: performance.now() - tAll } };
  return {
    engine: 'zigzag',
    status: 'FEASIBLE',
    candidates: [{ status: 'FEASIBLE', objective: obj, assignment: toStudentAssignment(model, a), elapsedMs: performance.now() - tAll }],
    timings: { preflightMs: pf.ms, zigzagMs, firstFeasibleMs, totalMs: performance.now() - tAll },
    zigzagOnly: { objective: zigzagOnlyObjective, assignment: zigzagOnlyAssignment },
    solver: { zigzagOnlyObjective, repairIters, passes, swaps, localOptimum: !improved },
  };
}
