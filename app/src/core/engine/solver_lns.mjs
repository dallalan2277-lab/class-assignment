// (Gate 1: poc/engine/solver_lns.mjs 이관 — 기본 1안(D-005), 첫 초안 즉시 알림 onFirstFeasible, 후보 알림 onCandidate,
//  협조적 취소 shouldCancel(담금질 256회마다 확인). 담금질은 동기 실행이라 Worker 메시지로는 중간 취소가 안 되므로
//  즉시 취소가 필요하면 화면 쪽에서 Worker 를 terminate 하고 새로 만든다 — engine.worker.mjs 머리 주석 참고.)
// 순수 JS 엔진 PoC: 제약 보존 담금질(Simulated Annealing) + 정체 시 최선해 교란(ILS식 재가열)
// - 필수 조건(정원·성비 범위·필수 분리·필수 동반(단위 축약)·고정)은 "항상" 지킨다: 위반하는 이동은 아예 시도하지 않는다.
// - 보고하는 목적값은 model.mjs evaluate와 같다. 전체 자동편성의 후보 비교는 종합점수 범위도 따로 본다.
// - 한계: 해가 없음을 증명할 수 없다. 사전 점검이 못 잡은 불가능은 UNKNOWN(시간 내 미발견)으로만 보고한다. OPTIMAL도 주장하지 않는다.
import { buildModel, evaluate, hardOk, interchangeableClasses, toStudentAssignment, rng as makeRng } from './model.mjs';
import { preflight } from './preflight.mjs';
import { refineFull } from './fullBalance.mjs';

const DIV_W = 100; // 다양성 조건(이전 후보와 충분히 다름) 위반 1명당 벌점 — 최종 후보는 위반 0이어야만 채택

export class State {
  constructor(model, unitClass, prevCands = [], diversityD = 3) {
    this.m = model;
    const { k, units, F } = model;
    this.k = k;
    this.a = Int32Array.from(unitClass);
    this.size = new Int32Array(k); this.M = new Int32Array(k); this.Fm = new Int32Array(k);
    this.S = new Float64Array(F * k);
    this.term = new Float64Array(F);
    this.nbr = new Int32Array(units.length * k);
    for (const u of units) {
      const c = this.a[u.index];
      this.size[c] += u.size; this.M[c] += u.males; this.Fm[c] += u.females;
      for (let t = 0; t < u.fi.length; t++) this.S[u.fi[t] * k + c] += u.fv[t];
    }
    for (const [x, y] of model.sepEdges) { this.nbr[x * k + this.a[y]]++; this.nbr[y * k + this.a[x]]++; }
    this.edge = new Set(model.sepEdges.map(([x, y]) => x * 100000 + y));
    this.featObj = 0;
    for (let f = 0; f < F; f++) { this.term[f] = this.termOf(f); this.featObj += this.term[f]; }
    this.pref = model.softConst;
    for (const p of model.prefer) { const same = this.a[p.a] === this.a[p.b]; if (p.sep ? same : !same) this.pref += p.pen; }
    // 다양성
    this.prev = prevCands.map((pc) => Int32Array.from(pc));
    this.O = this.prev.map((pc) => { const O = new Float64Array(k * k); for (const u of units) O[pc[u.index] * k + this.a[u.index]] += u.size; return O; });
    this.lim = this.prev.map((pc) => { const L = new Float64Array(k); for (const u of units) L[pc[u.index]] += u.size; return L.map((v) => Math.max(0, v - diversityD)); });
    this.div = 0;
    this.O.forEach((O, p) => { for (let T = 0; T < k; T++) for (let c = 0; c < k; c++) this.div += Math.max(0, O[T * k + c] - this.lim[p][T]); });
  }
  termOf(f) {
    const { k } = this; const { targets, weights, lambda } = this.m;
    let mx = 0, sm = 0;
    for (let c = 0; c < k; c++) { const d = Math.abs(this.S[f * k + c] - targets[f * k + c]); if (d > mx) mx = d; sm += d; }
    return weights[f] * (mx + lambda * sm);
  }
  get obj() { return this.featObj + this.pref; }
  get total() { return this.featObj + this.pref + DIV_W * this.div; }
  isEdge(x, y) { return x < y ? this.edge.has(x * 100000 + y) : this.edge.has(y * 100000 + x); }
  // 단위 u를 to로 옮기는 것이 필수 조건을 지키는지(other: 동시에 맞바뀌는 단위)
  canMove(u, to, other = -1) {
    const U = this.m.units[u];
    if (U.fixedClass >= 0) return false;
    let n = this.nbr[u * this.k + to];
    if (other >= 0 && this.a[other] === to && this.isEdge(u, other)) n--;
    return n === 0;
  }
  capOk(c, dSize, dM, dF) {
    const s = this.size[c] + dSize, m = this.m;
    if (s < m.minSize[c] || s > m.maxSize[c]) return false;
    if (m.gender) {
      const M = this.M[c] + dM, Fm = this.Fm[c] + dF;
      if (M < m.gender.Mmin || M > m.gender.Mmax || Fm < m.gender.Fmin || Fm > m.gender.Fmax) return false;
    }
    return true;
  }
  apply(u, to) {
    const { k } = this; const U = this.m.units[u];
    const from = this.a[u];
    if (from === to) return;
    this.size[from] -= U.size; this.size[to] += U.size;
    this.M[from] -= U.males; this.M[to] += U.males;
    this.Fm[from] -= U.females; this.Fm[to] += U.females;
    for (let t = 0; t < U.fi.length; t++) {
      const f = U.fi[t];
      this.S[f * k + from] -= U.fv[t]; this.S[f * k + to] += U.fv[t];
      const nt = this.termOf(f);
      this.featObj += nt - this.term[f]; this.term[f] = nt;
    }
    for (const nb of this.m.sepAdj[u]) { this.nbr[nb * k + from]--; this.nbr[nb * k + to]++; }
    for (const pi of this.m.preferAdj[u]) {
      const p = this.m.prefer[pi];
      const other = p.a === u ? p.b : p.a;
      const before = this.a[other] === from, after = this.a[other] === to;
      if (p.sep) this.pref += (after ? p.pen : 0) - (before ? p.pen : 0);
      else this.pref += (after ? 0 : p.pen) - (before ? 0 : p.pen);
    }
    for (let p = 0; p < this.O.length; p++) {
      const O = this.O[p], T = this.prev[p][u], L = this.lim[p][T];
      const i1 = T * k + from, i2 = T * k + to;
      this.div -= Math.max(0, O[i1] - L) + Math.max(0, O[i2] - L);
      O[i1] -= U.size; O[i2] += U.size;
      this.div += Math.max(0, O[i1] - L) + Math.max(0, O[i2] - L);
    }
    this.a[u] = to;
  }
}

// 초기 유효해 구성: 고정 → 선택지가 가장 적은 단위부터(DSATUR식) 배치 → 최소 인원/성비 하한 수리
export function construct(model, r, deadline) {
  const { k, units } = model;
  for (let attempt = 0; performance.now() < deadline; attempt++) {
    const a = new Int32Array(units.length).fill(-1);
    const size = new Int32Array(k), M = new Int32Array(k), Fm = new Int32Array(k);
    const nbr = new Int32Array(units.length * k);
    const place = (u, c) => {
      const U = units[u]; a[u] = c; size[c] += U.size; M[c] += U.males; Fm[c] += U.females;
      for (const nb of model.sepAdj[u]) nbr[nb * k + c]++;
    };
    const unplace = (u) => {
      const U = units[u], c = a[u]; size[c] -= U.size; M[c] -= U.males; Fm[c] -= U.females;
      for (const nb of model.sepAdj[u]) nbr[nb * k + c]--;
      a[u] = -1;
    };
    const fits = (u, c) => {
      const U = units[u];
      if (nbr[u * k + c]) return false;
      if (size[c] + U.size > model.maxSize[c]) return false;
      if (model.gender && (M[c] + U.males > model.gender.Mmax || Fm[c] + U.females > model.gender.Fmax)) return false;
      return true;
    };
    let ok = true;
    for (const U of units) if (U.fixedClass >= 0) { if (!fits(U.index, U.fixedClass)) { ok = false; break; } place(U.index, U.fixedClass); }
    if (!ok) return null; // 고정끼리 충돌 → 사전 점검이 잡아야 하는 경우
    const totalM = units.reduce((s, u) => s + u.males, 0), totalN = units.reduce((s, u) => s + u.size, 0);
    const pending = new Set(units.filter((u) => u.fixedClass < 0).map((u) => u.index));
    const noise = Float64Array.from(units, () => r());
    while (pending.size && ok) {
      let best = -1, bestCnt = 1e9, bestKey = -1;
      for (const u of pending) {
        let cnt = 0;
        for (let c = 0; c < k; c++) if (fits(u, c)) cnt++;
        const key = model.sepAdj[u].length * 10 + units[u].size + noise[u];
        if (cnt < bestCnt || (cnt === bestCnt && key > bestKey)) { best = u; bestCnt = cnt; bestKey = key; }
      }
      if (bestCnt === 0) { ok = false; break; }
      const U = units[best];
      let bc = -1, bs = 1e18;
      for (let c = 0; c < k; c++) {
        if (!fits(best, c)) continue;
        const fill = size[c] / model.maxSize[c];
        const mRatio = size[c] ? M[c] / size[c] : totalM / totalN;
        const gNeed = U.males ? mRatio - totalM / totalN : totalM / totalN - mRatio;
        const sc = fill + 0.3 * gNeed + 0.05 * r();
        if (sc < bs) { bs = sc; bc = c; }
      }
      place(best, bc);
      pending.delete(best);
    }
    if (!ok) continue;
    // 하한 수리: 부족분(인원·성비 하한)을 줄이는 이동/교환 반복
    const deficit = () => {
      let d = 0;
      for (let c = 0; c < k; c++) {
        d += Math.max(0, model.minSize[c] - size[c]);
        if (model.gender) d += Math.max(0, model.gender.Mmin - M[c]) + Math.max(0, model.gender.Fmin - Fm[c]);
      }
      return d;
    };
    const capOk = (c) => size[c] <= model.maxSize[c] && (!model.gender || (M[c] <= model.gender.Mmax && Fm[c] <= model.gender.Fmax));
    let d = deficit();
    for (let it = 0; d > 0 && it < 20000; it++) {
      const u = Math.floor(r() * units.length);
      if (units[u].fixedClass >= 0) continue;
      const from = a[u];
      if (r() < 0.5) {
        const to = Math.floor(r() * k);
        if (to === from) continue;
        unplace(u);
        if (fits(u, to)) { place(u, to); const nd = deficit(); if (nd <= d && capOk(to)) { d = nd; continue; } unplace(u); }
        place(u, from);
      } else {
        const v = Math.floor(r() * units.length);
        if (units[v].fixedClass >= 0 || a[v] === from) continue;
        const to = a[v];
        unplace(u); unplace(v);
        if (fits(u, to)) {
          place(u, to);
          if (fits(v, from)) { place(v, from); const nd = deficit(); if (nd <= d) { d = nd; continue; } unplace(v); }
          unplace(u);
        }
        place(u, from); place(v, to);
      }
    }
    if (d === 0 && hardOk(model, a)) return a;
  }
  return null;
}

// 담금질 본체
function anneal(model, start, r, deadline, { prevCands = [], diversityD = 3, shouldCancel = null } = {}) {
  const st = new State(model, start, prevCands, diversityD);
  const { k, units } = model;
  const free = units.filter((u) => u.fixedClass < 0).map((u) => u.index);
  let best = Int32Array.from(st.a), bestTotal = st.total, bestDiv = st.div;
  const tryMove = (T) => {
    if (r() < 0.75) {
      const u = free[Math.floor(r() * free.length)], v = free[Math.floor(r() * free.length)];
      const cu = st.a[u], cv = st.a[v];
      if (cu === cv) return false;
      const U = units[u], V = units[v];
      if (!st.canMove(u, cv, v) || !st.canMove(v, cu, u)) return false;
      if (U.size !== V.size || U.males !== V.males) {
        if (!st.capOk(cu, V.size - U.size, V.males - U.males, V.females - U.females) || !st.capOk(cv, U.size - V.size, U.males - V.males, U.females - V.females)) return false;
      }
      const before = st.total;
      st.apply(u, cv); st.apply(v, cu);
      const delta = st.total - before;
      if (delta <= 0 || r() < Math.exp(-delta / T)) return true;
      st.apply(u, cu); st.apply(v, cv);
      return false;
    }
    const u = free[Math.floor(r() * free.length)], to = Math.floor(r() * k), from = st.a[u];
    if (to === from) return false;
    const U = units[u];
    if (!st.canMove(u, to)) return false;
    if (!st.capOk(from, -U.size, -U.males, -U.females) || !st.capOk(to, U.size, U.males, U.females)) return false;
    const before = st.total;
    st.apply(u, to);
    const delta = st.total - before;
    if (delta <= 0 || r() < Math.exp(-delta / T)) return true;
    st.apply(u, from);
    return false;
  };
  if (free.length < 2) return { a: best, obj: st.obj, div: st.div, iters: 0 };
  // 초기 온도: 무작위 이동 증가분의 평균
  let T0 = 1;
  {
    let s = 0, n = 0;
    const snapshot = Int32Array.from(st.a);
    for (let i = 0; i < 300; i++) { const b = st.total; if (tryMove(1e9)) { s += Math.abs(st.total - b); n++; } }
    for (const u of free) if (st.a[u] !== snapshot[u]) st.apply(u, snapshot[u]); // 원상 복귀(필수 조건은 매 단계 보존됨)
    T0 = n ? (s / n) * 0.5 : 1;
  }
  // 공동 표의 전체 자동·학급 수 변경은 같은 seed에서 같은 순서로 식힌다. 시간 제한은 안전장치로만 쓴다.
  const steps = model.instance.resize || model.instance.source?.kind === 'collab-sheet' ? 300000 : 0;
  const t0 = performance.now(), span = Math.max(1, deadline - t0);
  let iters = 0, lastImprove = 0, T = T0;
  while (true) {
    if ((iters & 255) === 0) {
      const now = performance.now();
      if (now >= deadline || (steps && iters >= steps)) break;
      if (shouldCancel && (iters & 65535) === 0 && shouldCancel()) break;
      const frac = steps ? iters / steps : (now - t0) / span;
      T = T0 * Math.pow(1e-3, frac);
      if (iters - lastImprove > 60000) {
        // 정체: 최선해로 돌아가 무작위 교환 몇 번(필수 조건 보존) 후 재가열
        for (const u of free) if (st.a[u] !== best[u]) st.apply(u, best[u]);
        for (let j = 0; j < 8; j++) tryMove(1e9);
        lastImprove = iters;
      }
    }
    iters++;
    if (tryMove(T) && st.total < bestTotal - 1e-9) { bestTotal = st.total; best = Int32Array.from(st.a); bestDiv = st.div; lastImprove = iters; }
  }
  return { a: best, obj: bestTotal - DIV_W * bestDiv, div: bestDiv, iters };
}

// 재편성 전용. 균형 점수에는 이동 벌점을 섞지 않고 동점일 때만 기초 반을 더 많이 지킨다.
function refineResize(model, candidate, deadline) {
  const { units, cidx, instance: { resize: { current, baseAssignment } } } = model;
  const home = units.map(u => u.members.map(id => cidx.get(baseAssignment[id])));
  const kept = (u, c) => home[u].reduce((sum, h) => sum + Number(h === c), 0);
  const retained = a => units.reduce((sum, u) => sum + kept(u.index, a[u.index]), 0);
  // 고정 학생이 없고 정원이 같은 반들은 반 번호만 맞바꿔도 모든 균형 지표가 보존된다.
  const groups = interchangeableClasses(model);
  const st = new State(model, candidate);
  const free = units.filter(u => u.fixedClass < 0).map(u => u.index);
  // 같은 크기 묶음끼리 맞교환하면 인원은 그대로다. 필수 분리는 교환 전에 확인한다.
  let changed = true;
  while (changed && performance.now() < deadline) {
    changed = false;
    for (const group of groups) {
      for (const a of group) for (const b of group) {
        if (a >= b) continue;
        const swapped = st.a.map(c => c === a ? b : c === b ? a : c);
        if (retained(swapped) <= retained(st.a)) continue;
        for (const u of free) st.apply(u, swapped[u]);
        changed = true;
      }
    }
    for (const u of free) {
      if (performance.now() >= deadline) break;
      for (const v of free) {
        if (u >= v || units[u].size !== units[v].size) continue;
        const a = st.a[u], b = st.a[v];
        if (a === b || !st.canMove(u, b, v) || !st.canMove(v, a, u)) continue;
        const before = st.obj;
        st.apply(u, b); st.apply(v, a);
        if (st.obj < before - 1e-9 || (Math.abs(st.obj - before) <= 1e-9 && kept(u, b) + kept(v, a) > kept(u, a) + kept(v, b))) {
          changed = true;
        } else {
          st.apply(u, a); st.apply(v, b);
        }
      }
    }
  }
  // 이미 반영한 결과도 후보로 둔다. 동반 묶음 안의 모든 학생이 같은 반인지 먼저 확인한다.
  const now = Int32Array.from(units, u => cidx.get(current[u.members[0]]) ?? -1);
  if (units.every(u => u.members.every(id => cidx.get(current[id]) === now[u.index])) && hardOk(model, now)) {
    const diff = evaluate(model, now) - evaluate(model, st.a);
    if (diff < -1e-9 || (Math.abs(diff) <= 1e-9 && retained(now) >= retained(st.a))) return now;
  }
  return st.a;
}

// 공개 API
export async function solveLns(instance, {
  timeLimitSec = 5, timeLimitMs, candidates = 1, extraTimeLimitSec = 2, extraTimeLimitMs, diversityD = 3, seed = 1,
  onFirstFeasible = null, onCandidate = null, shouldCancel = null,
} = {}) {
  const tAll = performance.now();
  const limit1Ms = timeLimitMs ?? timeLimitSec * 1000;
  const extraMs = extraTimeLimitMs ?? extraTimeLimitSec * 1000;
  const cancelled = () => !!(shouldCancel && shouldCancel());
  const pf = preflight(instance);
  if (pf.status !== 'OK') return { engine: 'lns', status: pf.status === 'INFEASIBLE' ? 'INFEASIBLE' : 'NOT_READY', diagnosis: { source: 'preflight', issues: pf.issues }, candidates: [], timings: { preflightMs: pf.ms, totalMs: performance.now() - tAll } };
  const model = buildModel(instance);
  const r = makeRng(seed);
  const deadline1 = tAll + limit1Ms;
  const a0 = construct(model, r, deadline1);
  const firstFeasibleMs = a0 ? performance.now() - tAll : null;
  if (a0 && onFirstFeasible) onFirstFeasible({ assignment: toStudentAssignment(model, a0), objective: evaluate(model, a0), elapsedMs: firstFeasibleMs });
  if (!a0) return { engine: 'lns', status: 'UNKNOWN', diagnosis: { source: 'lns', code: 'NO_FEASIBLE_FOUND_IN_TIME', message: '시간 제한 내 필수 조건을 모두 만족하는 배정을 찾지 못함(불가능 증명은 아님)' }, candidates: [], timings: { preflightMs: pf.ms, firstFeasibleMs: null, totalMs: performance.now() - tAll } };
  const res1 = anneal(model, a0, r, deadline1, { shouldCancel });
  if (instance.resize) res1.a = refineResize(model, res1.a, deadline1);
  else if (instance.fullBalance && candidates === 1 && model.feats.includes('net') && model.k > 1) {
    // 첫 안을 그대로 남겨 둔다. 추가 탐색과 맞교환은 처음 받은 제한 시간 안에서만 한다.
    const states = [new State(model, res1.a)];
    const reserve = Math.min(250, limit1Ms * 0.1);
    const trialEnd = deadline1 - reserve;
    for (let i = 1; i <= 2 && !cancelled(); i++) {
      const now = performance.now();
      if (now >= trialEnd) break;
      const until = now + (trialEnd - now) / (3 - i);
      const random = makeRng((seed >>> 0) + i * 0x9e3779b9);
      const start = construct(model, random, until);
      if (!start) continue;
      const trial = anneal(model, start, random, until, { shouldCancel });
      if (hardOk(model, trial.a)) states.push(new State(model, trial.a));
    }
    const best = refineFull(states, instance.fullBalance.net, deadline1, cancelled);
    if (hardOk(model, best)) res1.a = best;
  }
  const cands = [{ unitClass: res1.a, objective: evaluate(model, res1.a), iters: res1.iters, elapsedMs: performance.now() - tAll }];
  if (onCandidate) onCandidate({ index: 0, assignment: toStudentAssignment(model, res1.a), objective: cands[0].objective, elapsedMs: cands[0].elapsedMs });
  const extraRuns = [];
  while (cands.length < candidates && !cancelled()) {
    const dl = performance.now() + extraMs;
    const s = construct(model, r, dl);
    if (!s) { extraRuns.push({ status: 'UNKNOWN' }); break; }
    const res = anneal(model, s, r, dl, { prevCands: cands.map((c) => c.unitClass), diversityD, shouldCancel });
    extraRuns.push({ div: res.div, iters: res.iters });
    if (res.div > 0 || !hardOk(model, res.a)) break; // 충분히 다른 후보를 못 찾음
    cands.push({ unitClass: res.a, objective: evaluate(model, res.a), iters: res.iters, elapsedMs: performance.now() - tAll });
    if (onCandidate) onCandidate({ index: cands.length - 1, assignment: toStudentAssignment(model, res.a), objective: cands[cands.length - 1].objective, elapsedMs: cands[cands.length - 1].elapsedMs });
  }
  return {
    engine: 'lns',
    status: 'FEASIBLE',
    candidates: cands.map((c) => ({ status: 'FEASIBLE', objective: c.objective, iters: c.iters, elapsedMs: c.elapsedMs, assignment: toStudentAssignment(model, c.unitClass) })),
    timings: { preflightMs: pf.ms, firstFeasibleMs, totalMs: performance.now() - tAll },
    cancelled: cancelled(),
    solver: { units: model.units.length, extraRuns },
  };
}

// HiGHS 예열(warm start)용: 주어진 모델(같은 단위 번호)에서 짧게 담금질한 단위 배정 반환
export function lnsUnitSolution(model, { timeLimitSec = 1, seed = 1 } = {}) {
  const r = makeRng(seed);
  const deadline = performance.now() + timeLimitSec * 1000;
  const a0 = construct(model, r, deadline);
  if (!a0) return null;
  return anneal(model, a0, r, deadline).a;
}
