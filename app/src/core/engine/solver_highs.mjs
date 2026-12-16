// HiGHS WASM MILP 엔진 PoC — 브라우저(Web Worker)/Node 모두에서 같은 highs.wasm으로 동작.
// 모델(명세 7절): 이진변수 x[u,c] (u = 필수 동반 묶음 단위, c = 새 학급)
//   필수(Hard, 목적함수 벌점으로 완화하지 않음): 1단위 1학급 / 정원 범위 / 필수 분리(쌍·그룹) / 필수 동반(단위 축약으로 정확히 표현) / 학급 고정 / (선택) 성비 범위
//   목적(Soft): 특징별(성별, 양·음 학생 수, P, N, 등급별 인원, 성적 표준점수 합, 성적 구간, 누락 인원, 이전 학급) 최대 편차 + λ×편차 합, 권장 분리·동반 벌점
//   P-N 순합은 특징으로 쓰지 않는다.
// 상태: OPTIMAL / FEASIBLE(시간 제한 내 유효해, 최적성 미증명) / INFEASIBLE(증명) / UNKNOWN(시간 내 유효해 없음)
// Gate 1: 'highs' 는 정적 import 하지 않고 getHighs() 안에서 동적 import 로 지연 로딩한다(원클릭 기본 경로에서는 내려받지 않음).
//   브라우저 Worker 는 getHighs({ locateFile: () => wasmUrl }) 로 highs.wasm 위치를 넘긴다. Node 는 인자 없이 동작.
import { buildModel, evaluate, hardOk, toStudentAssignment, interchangeableClasses } from './model.mjs';
import { preflight } from './preflight.mjs';

let highsPromise = null;
let highsLoaderOpts;
// loaderOpts: { locateFile?(file) } — 처음 부른 값이 기억되어 diagnoseInfeasible 등 이후 호출에도 같은 로더를 쓴다.
// importer: 시험·Worker 에서 모듈을 바꿔 끼울 때(예: () => import('highs')). 기본은 동적 import('highs').
export function getHighs(loaderOpts, importer) {
  if (loaderOpts !== undefined) highsLoaderOpts = loaderOpts;
  if (!highsPromise) {
    highsPromise = (async () => {
      const mod = await (importer ? importer() : import('highs'));
      const loadHighs = mod.default || mod;
      return loadHighs(highsLoaderOpts);
    })();
    highsPromise.catch(() => { highsPromise = null; }); // 실패하면 다음 호출에서 다시 시도
  }
  return highsPromise;
}
export function isHighsLoaded() { return highsPromise !== null; }

const fmt = (v) => {
  const s = Number(v.toFixed(6));
  return Object.is(s, -0) ? '0' : String(s);
};

// LP 텍스트 생성
export function buildLp(model, { objective = true, diversity = [], diversityD = 3, symmetry = true } = {}) {
  const { k, units, F, feats, weights, targets, lambda } = model;
  const X = (u, c) => `x${u}_${c}`;
  const rows = [];
  const objTerms = [];
  const bounds = [];
  const binaries = [];
  const term = (coef, name) => (coef >= 0 ? `+ ${fmt(coef)} ${name}` : `- ${fmt(-coef)} ${name}`);
  const pushRow = (name, terms, sense, rhs) => {
    const chunks = [];
    for (let i = 0; i < terms.length; i += 8) chunks.push(terms.slice(i, i + 8).join(' '));
    rows.push(` ${name}: ${chunks.join('\n   ')} ${sense} ${fmt(rhs)}`);
  };
  for (const u of units) for (let c = 0; c < k; c++) binaries.push(X(u.index, c));
  // 1단위 1학급
  for (const u of units) pushRow(`a${u.index}`, Array.from({ length: k }, (_, c) => term(1, X(u.index, c))), '=', 1);
  // 고정
  for (const u of units) if (u.fixedClass >= 0) for (let c = 0; c < k; c++) bounds.push(` ${X(u.index, c)} = ${c === u.fixedClass ? 1 : 0}`);
  // 대칭 깨기: 서로 바꿔도 되는 학급 집합 S에서, 고정되지 않은 j번째 단위는 S의 앞 j+1개 학급만 사용 가능
  let symmetryBounds = 0;
  if (symmetry) {
    const free = units.filter((u) => u.fixedClass < 0);
    for (const S of interchangeableClasses(model)) {
      for (let j = 0; j < Math.min(free.length, S.length - 1); j++) {
        for (let m = j + 1; m < S.length; m++) { bounds.push(` ${X(free[j].index, S[m])} = 0`); symmetryBounds++; }
      }
    }
  }
  // 정원 / 성비
  for (let c = 0; c < k; c++) {
    const t = units.map((u) => term(u.size, X(u.index, c)));
    pushRow(`cmin${c}`, t, '>=', model.minSize[c]);
    pushRow(`cmax${c}`, t, '<=', model.maxSize[c]);
    if (model.gender) {
      const tm = units.filter((u) => u.males).map((u) => term(u.males, X(u.index, c)));
      const tf = units.filter((u) => u.females).map((u) => term(u.females, X(u.index, c)));
      if (tm.length) { pushRow(`gmmin${c}`, tm, '>=', model.gender.Mmin); pushRow(`gmmax${c}`, tm, '<=', model.gender.Mmax); }
      if (tf.length) { pushRow(`gfmin${c}`, tf, '>=', model.gender.Fmin); pushRow(`gfmax${c}`, tf, '<=', model.gender.Fmax); }
    }
  }
  // 필수 분리: 그룹은 반마다 한 행, 그룹에 속하지 않은 쌍은 반마다 한 행
  model.sepGroups.forEach((g, gi) => { for (let c = 0; c < k; c++) pushRow(`sg${gi}_${c}`, g.map((u) => term(1, X(u, c))), '<=', 1); });
  model.pairEdges.forEach(([a, b], ei) => { for (let c = 0; c < k; c++) pushRow(`sp${ei}_${c}`, [term(1, X(a, c)), term(1, X(b, c))], '<=', 1); });
  // 다양성(비동형 후보): 이전 후보의 각 학급 T에 대해, 새 해의 어느 학급도 T의 |T|-d명 넘게 품지 못함 → 학급 번호와 무관하게 다른 해 강제
  diversity.forEach((prev, pi) => {
    const groups = Array.from({ length: k }, () => []);
    units.forEach((u) => groups[prev[u.index]].push(u));
    groups.forEach((T, ti) => {
      const sz = T.reduce((a, u) => a + u.size, 0);
      if (!sz) return;
      for (let c = 0; c < k; c++) pushRow(`dv${pi}_${ti}_${c}`, T.map((u) => term(u.size, X(u.index, c))), '<=', Math.max(0, sz - diversityD));
    });
  });
  // 목적
  if (objective) {
    for (let f = 0; f < F; f++) {
      const w = weights[f];
      objTerms.push(term(w, `z${f}`));
      for (let c = 0; c < k; c++) {
        const t = [];
        for (const u of units) {
          for (let q = 0; q < u.fi.length; q++) if (u.fi[q] === f) t.push(term(u.fv[q], X(u.index, c)));
        }
        t.push(term(-1, `dp${f}_${c}`), term(1, `dm${f}_${c}`));
        pushRow(`f${f}_${c}`, t, '=', targets[f * k + c]);
        pushRow(`fz${f}_${c}`, [term(1, `z${f}`), term(-1, `dp${f}_${c}`), term(-1, `dm${f}_${c}`)], '>=', 0);
        objTerms.push(term(w * lambda, `dp${f}_${c}`), term(w * lambda, `dm${f}_${c}`));
      }
    }
    model.prefer.forEach((p, i) => {
      if (p.sep) {
        for (let c = 0; c < k; c++) {
          pushRow(`ps${i}_${c}`, [term(1, `ys${i}_${c}`), term(-1, X(p.a, c)), term(-1, X(p.b, c))], '>=', -1);
          objTerms.push(term(p.pen, `ys${i}_${c}`));
        }
      } else {
        for (let c = 0; c < k; c++) pushRow(`pt${i}_${c}`, [term(1, `yt${i}`), term(-1, X(p.a, c)), term(1, X(p.b, c))], '>=', 0);
        objTerms.push(term(p.pen, `yt${i}`));
      }
    });
  } else {
    objTerms.push(term(0, X(units[0].index, 0)));
  }
  const chunks = [];
  for (let i = 0; i < objTerms.length; i += 8) chunks.push(objTerms.slice(i, i + 8).join(' '));
  const lp = ['Minimize', ` obj: ${chunks.join('\n   ')}`, 'Subject To', ...rows, 'Bounds', ...bounds, 'Binary', ...chunkNames(binaries), 'End'].join('\n');
  return { lp, symmetryBounds, rows: rows.length, binaries: binaries.length };
}
function chunkNames(names) {
  const out = [];
  for (let i = 0; i < names.length; i += 12) out.push(' ' + names.slice(i, i + 12).join(' '));
  return out;
}

// 한 번 풀기
function runOnce(highs, model, lpInfo, { timeLimitSec, seed = 1, mipRelGap = 1e-4, warmStart = null, extraOptions = {} }) {
  const tBuild = performance.now();
  const m = highs.createModel({ format: 'lp', data: lpInfo.lp });
  const parseMs = performance.now() - tBuild;
  try {
    m.options.set({ output_flag: false, time_limit: timeLimitSec, mip_rel_gap: mipRelGap, random_seed: seed, ...extraOptions });
    const xIndex = []; // [u][c] → 열 번호
    for (const u of model.units) {
      const row = [];
      for (let c = 0; c < model.k; c++) row.push(m.getColByName(`x${u.index}_${c}`));
      xIndex.push(row);
    }
    let warmApplied = false;
    if (warmStart) {
      const indices = [], values = [];
      for (const u of model.units) for (let c = 0; c < model.k; c++) { indices.push(xIndex[u.index][c]); values.push(warmStart[u.index] === c ? 1 : 0); }
      try { m.setSolution({ indices: Int32Array.from(indices), values: Float64Array.from(values) }); warmApplied = true; } catch (e) { warmApplied = `error: ${e.message}`; }
    }
    let first = null, improving = 0, lastObj = null;
    const tRun = performance.now();
    const highsC = highs.constants;
    m.run({
      [highsC.callbackType.mipImprovingSolution](e) {
        improving++;
        lastObj = e.data.objective_function_value;
        if (!first) first = { solverSec: e.data.running_time, wallMs: performance.now() - tRun, objective: e.data.objective_function_value };
      },
    });
    const runMs = performance.now() - tRun;
    const code = m.getModelStatus();
    const S = highsC.modelStatus;
    let status;
    let sol = null;
    try { sol = m.getSolution().colValue; } catch { sol = null; }
    const extract = () => {
      const uc = new Int32Array(model.units.length);
      for (const u of model.units) {
        let best = -1, bv = -1;
        for (let c = 0; c < model.k; c++) { const v = sol[xIndex[u.index][c]]; if (v > bv) { bv = v; best = c; } }
        uc[u.index] = best;
      }
      return uc;
    };
    let unitClass = null;
    if (code === S.optimal) { status = 'OPTIMAL'; unitClass = sol ? extract() : null; }
    else if (code === S.infeasible) status = 'INFEASIBLE';
    else if (code === S.unboundedOrInfeasible) status = 'INFEASIBLE_OR_UNBOUNDED';
    else if ([S.timeLimit, S.interrupted, S.solutionLimit, S.iterationLimit, S.objectiveBound, S.objectiveTarget, S.highsInterrupt, S.memoryLimit].includes(code)) {
      if (improving > 0 && sol) { status = 'FEASIBLE'; unitClass = extract(); } else status = 'UNKNOWN';
    } else status = 'UNKNOWN';
    if (unitClass && !hardOk(model, unitClass)) { status = 'UNKNOWN'; unitClass = null; } // 안전장치: 필수 위반 해는 절대 내보내지 않음
    let gap = null, bound = null;
    try { gap = Number(m.info.get('mip_gap')); bound = Number(m.info.get('mip_dual_bound')); } catch { /* 정보 없음 */ }
    return { status, modelStatusCode: code, unitClass, solverObjective: unitClass ? m.getObjectiveValue() : null, gap, bound, first, improving, parseMs, runMs, warmApplied };
  } finally {
    m.dispose();
  }
}

function feasibilityCheck(highs, instance, timeLimitSec) {
  const model = buildModel(instance);
  const lpInfo = buildLp(model, { objective: false, symmetry: true });
  return runOnce(highs, model, lpInfo, { timeLimitSec }).status;
}

// 솔버가 증명한 불가능에 대해: 필수 관계·고정·성비를 하나씩 빼 보며 최소 충돌 집합을 찾는다(진단 전용, 배정은 절대 내놓지 않음).
export async function diagnoseInfeasible(instance, { perCheckSec = 2, maxItems = 80, budgetMs = 20000, loaderOpts } = {}) {
  const highs = await getHighs(loaderOpts);
  const t0 = performance.now();
  let items = [
    ...instance.relations.filter((r) => r.type === 'MUST_SEPARATE' || r.type === 'MUST_TOGETHER').map((r) => ({ kind: 'relation', id: r.relationId, type: r.type, members: r.members })),
    ...instance.fixed.map((f) => ({ kind: 'fixed', id: `FIX:${f.studentId}`, studentId: f.studentId, classId: f.classId })),
    ...(instance.genderRule?.mode === 'hard' ? [{ kind: 'genderRule', id: 'GENDER_RULE' }] : []),
  ];
  const partialReasons = [];
  if (items.length > maxItems) { partialReasons.push(`항목 ${items.length}개 중 ${maxItems}개만 검사`); }
  const make = (keep) => {
    const ids = new Set(keep.map((x) => x.id));
    return {
      ...instance,
      relations: instance.relations.filter((r) => !(r.type === 'MUST_SEPARATE' || r.type === 'MUST_TOGETHER') || ids.has(r.relationId)),
      fixed: instance.fixed.filter((f) => ids.has(`FIX:${f.studentId}`)),
      genderRule: ids.has('GENDER_RULE') ? instance.genderRule : null,
    };
  };
  // 필수 조건 없이(정원만) 불가능하면 정원 자체 문제
  if (feasibilityCheck(highs, make([]), perCheckSec) === 'INFEASIBLE') return { conflict: [], note: '관계·고정 없이도 정원 조건만으로 불가능', ms: performance.now() - t0 };
  let S = items.slice(0, maxItems);
  const rest = items.slice(maxItems);
  for (let i = 0; i < S.length;) {
    if (performance.now() - t0 > budgetMs) { partialReasons.push('시간 예산 초과로 일부만 축소'); break; }
    const trial = [...S.slice(0, i), ...S.slice(i + 1), ...rest];
    const st = feasibilityCheck(highs, make(trial), perCheckSec);
    if (st === 'INFEASIBLE') S = S.slice(0, i).concat(S.slice(i + 1)); // 빼도 여전히 불가능 → 원인 아님
    else { if (st !== 'OPTIMAL' && st !== 'FEASIBLE') partialReasons.push(`${S[i].id}: 판정 ${st}(보수적으로 유지)`); i++; }
  }
  return { conflict: S, partial: partialReasons.length > 0, partialReasons, ms: performance.now() - t0 };
}

// 예열 해를 대칭 깨기 규칙에 맞게 학급 번호만 바꿔 붙인다(같은 해, 번호만 다름).
export function relabelForSymmetry(model, unitClass) {
  const out = Int32Array.from(unitClass);
  const free = model.units.filter((u) => u.fixedClass < 0);
  for (const S of interchangeableClasses(model)) {
    const inS = new Set(S);
    const order = [];
    for (const u of free) { const c = unitClass[u.index]; if (inS.has(c) && !order.includes(c)) order.push(c); }
    for (const c of S) if (!order.includes(c)) order.push(c);
    const map = new Map(order.map((c, i) => [c, S[i]]));
    for (const u of model.units) if (map.has(unitClass[u.index])) out[u.index] = map.get(unitClass[u.index]);
  }
  return out;
}

// 공개 API: 원클릭 편성 (HiGHS)
export async function solveHighs(instance, {
  timeLimitSec = 5, candidates = 3, extraTimeLimitSec = 3, diversityD = 3, seed = 1, symmetry = true,
  warmStart = null, diagnose = true, highsOptions = {}, loaderOpts, diagnoseOptions = {},
} = {}) {
  const tAll = performance.now();
  const pf = preflight(instance);
  if (pf.status !== 'OK') return { engine: 'highs', status: pf.status === 'INFEASIBLE' ? 'INFEASIBLE' : 'NOT_READY', diagnosis: { source: 'preflight', issues: pf.issues }, candidates: [], timings: { preflightMs: pf.ms, totalMs: performance.now() - tAll } };
  const highs = await getHighs(loaderOpts);
  const tModel = performance.now();
  const model = buildModel(instance);
  const lpInfo = buildLp(model, { objective: true, symmetry });
  const lpMs = performance.now() - tModel;
  let warm = null;
  if (warmStart) warm = typeof warmStart === 'function' ? warmStart(model) : warmStart;
  if (warm && symmetry) warm = relabelForSymmetry(model, warm);
  const r1 = runOnce(highs, model, lpInfo, { timeLimitSec, seed, warmStart: warm, extraOptions: highsOptions });
  let status = r1.status;
  let diagnosis = null;
  if (status === 'INFEASIBLE_OR_UNBOUNDED') {
    // 목적함수가 하한(0)이 있으므로 무한대는 불가능 → 실행 가능성만 다시 확인(presolve 끔)
    const r = runOnce(highs, model, buildLp(model, { objective: false, symmetry }), { timeLimitSec, extraOptions: { presolve: 'off' } });
    status = r.status === 'INFEASIBLE' ? 'INFEASIBLE' : 'UNKNOWN';
  }
  if (status === 'INFEASIBLE' && diagnose) diagnosis = { source: 'solver', code: 'SOLVER_PROVEN_INFEASIBLE', ...(await diagnoseInfeasible(instance, { loaderOpts, ...diagnoseOptions })) };
  const cands = [];
  const tFirstWall = r1.first ? lpMs + r1.parseMs + r1.first.wallMs : null;
  if (r1.unitClass) cands.push({ unitClass: r1.unitClass, status: r1.status, objective: evaluate(model, r1.unitClass), solverObjective: r1.solverObjective, gap: r1.gap, bound: r1.bound, elapsedMs: performance.now() - tAll });
  const extra = [];
  while (cands.length && cands.length < candidates) {
    const info = buildLp(model, { objective: true, symmetry, diversity: cands.map((c) => c.unitClass), diversityD });
    const r = runOnce(highs, model, info, { timeLimitSec: extraTimeLimitSec, seed: seed + cands.length, extraOptions: highsOptions });
    extra.push({ status: r.status, runMs: r.runMs });
    if (!r.unitClass) break; // INFEASIBLE = 그 거리만큼 다른 해가 더 없음, UNKNOWN = 시간 내 못 찾음
    cands.push({ unitClass: r.unitClass, status: r.status, objective: evaluate(model, r.unitClass), solverObjective: r.solverObjective, gap: r.gap, bound: r.bound, elapsedMs: performance.now() - tAll });
  }
  return {
    engine: 'highs',
    status,
    diagnosis,
    candidates: cands.map((c) => ({ ...c, assignment: toStudentAssignment(model, c.unitClass), unitClass: undefined })),
    timings: { preflightMs: pf.ms, lpBuildMs: lpMs, parseMs: r1.parseMs, firstFeasibleMs: tFirstWall, firstRunMs: r1.runMs, totalMs: performance.now() - tAll },
    solver: { modelStatusCode: r1.modelStatusCode, improving: r1.improving, gap: r1.gap, bound: r1.bound, rows: lpInfo.rows, binaries: lpInfo.binaries, units: model.units.length, symmetryBounds: lpInfo.symmetryBounds, warmApplied: r1.warmApplied, extraRuns: extra },
  };
}
