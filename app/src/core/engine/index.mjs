// 엔진 통합 실행 진입점 (Gate 1, 05 §3.7)
//   사전 점검 → JS 담금질(기본 최선 1안 / 선택 시 2~3안 비동형 후보)
//   → (담금질이 UNKNOWN 일 때만) HiGHS 지연 로딩으로 불가능 증명 시도 → 독립 검증기 재확인.
// - 필수 조건은 절대 자동 완화하지 않는다. INFEASIBLE(증명됨)과 UNKNOWN(시간 안에 못 찾음)을 구분해 돌려준다.
// - 엔진 → 검증기 방향의 import 는 허용(반대 방향 금지). 검증기 결과가 유효하지 않거나 목적값이 다르면 후보에서 뺀다.
import { preflight } from './preflight.mjs';
import { solveLns } from './solver_lns.mjs';
import { validate } from '../validator/validator.mjs';

export const ENGINE_VERSION = 'g1-engine-0.1.0';
export const OBJECTIVE_TOLERANCE = 1e-6;
export const CANDIDATE_LABELS = ['A', 'B', 'C'];

/**
 * @param {object} p
 * @param {object} p.instance           ca-instance/0.1 (core/adapter/toEngineInstance.mjs 결과)
 * @param {'single'|'multi'} [p.mode]   single = 최선 1안(기본), multi = 2~3안
 * @param {number} [p.candidateCount]   multi 일 때 2 또는 3 (기본 3)
 * @param {number} [p.timeLimitMs]      1안 시간(기본 5000)
 * @param {number} [p.extraTimeLimitMs] 추가 1안당 시간(기본 2000)
 * @param {number} [p.diversityD]       후보 사이 최소 다름(기본 3)
 * @param {number} [p.seed]
 * @param {(ev:object)=>void} [p.onProgress]  { phase:'preflight'|'first_draft'|'candidate'|'highs_loading'|'highs_done'|'validated', ... }
 * @param {false|true|{locateFile?:Function, importer?:Function}} [p.loadHighs]  false 면 HiGHS 를 쓰지 않음(UNKNOWN 그대로)
 * @param {number} [p.highsTimeLimitMs] HiGHS 불가능 증명 시간(기본 10000)
 * @param {()=>boolean} [p.shouldCancel]
 */
export async function runAssignment({
  instance, mode = 'single', candidateCount, timeLimitMs = 5000, extraTimeLimitMs = 2000, diversityD = 3, seed = 1,
  onProgress = null, loadHighs = true, highsTimeLimitMs = 10000, highsDiagnose = { perCheckSec: 1, budgetMs: 10000 }, shouldCancel = null,
} = {}) {
  const tAll = performance.now();
  const emit = (ev) => { if (onProgress) { try { onProgress(ev); } catch { /* 화면 쪽 오류가 엔진을 멈추지 않게 */ } } };
  const want = mode === 'multi' ? Math.min(3, Math.max(2, candidateCount ?? 3)) : 1;

  // 1) 사전 점검
  const pf = preflight(instance);
  emit({ phase: 'preflight', status: pf.status, ms: pf.ms, issueCount: pf.issues.length });
  if (pf.status !== 'OK') {
    return result(pf.status === 'INFEASIBLE' ? 'INFEASIBLE' : 'NOT_READY', 'preflight', { source: 'preflight', issues: pf.issues }, [], [], { preflightMs: pf.ms });
  }

  if (['minimum', 'compromise'].includes(instance.resize?.level)) {
    const { solveResize } = await import('./resize.mjs');
    const resized = await solveResize(instance, { timeLimitMs, seed, loadHighs, emit, shouldCancel });
    if (!resized.candidates.length) return resized;
    const checked = checkCandidates(resized.candidates.map(c => ({ ...c, engine: 'resize' })), resized.status, 'resize', null, resized.timings);
    return { ...checked, minimality: resized.minimality };
  }

  // 2) JS 담금질
  const lns = await solveLns(instance, {
    timeLimitMs, extraTimeLimitMs, candidates: want, diversityD, seed, shouldCancel,
    onFirstFeasible: (d) => emit({ phase: 'first_draft', assignment: d.assignment, objective: d.objective, elapsedMs: d.elapsedMs }),
    onCandidate: (c) => emit({ phase: 'candidate', index: c.index, label: CANDIDATE_LABELS[c.index], objective: c.objective, elapsedMs: c.elapsedMs }),
  });
  let engine = 'lns';
  let status = lns.status;
  let diagnosis = lns.diagnosis || null;
  let raw = lns.candidates.map((c) => ({ ...c, engine: 'lns' }));
  const timings = { preflightMs: pf.ms, firstFeasibleMs: lns.timings?.firstFeasibleMs ?? null, lnsMs: lns.timings?.totalMs ?? null };

  // 3) UNKNOWN 일 때만 HiGHS 지연 로딩 → 불가능 증명 시도
  if (status === 'UNKNOWN' && loadHighs !== false && !(shouldCancel && shouldCancel())) {
    emit({ phase: 'highs_loading' });
    const t0 = performance.now();
    try {
      const { solveHighs, getHighs } = await import('./solver_highs.mjs');
      const opts = typeof loadHighs === 'object' && loadHighs ? loadHighs : {};
      if (opts.importer || opts.locateFile) await getHighs(opts.locateFile ? { locateFile: opts.locateFile } : undefined, opts.importer);
      const h = await solveHighs(instance, {
        timeLimitSec: highsTimeLimitMs / 1000, candidates: 1, seed, diagnose: true, diagnoseOptions: highsDiagnose,
        loaderOpts: opts.locateFile ? { locateFile: opts.locateFile } : undefined,
      });
      timings.highsMs = performance.now() - t0;
      emit({ phase: 'highs_done', status: h.status, ms: timings.highsMs });
      if (h.status === 'INFEASIBLE') { status = 'INFEASIBLE'; engine = 'highs'; diagnosis = h.diagnosis; raw = []; }
      else if (h.candidates.length) { status = h.status; engine = 'highs'; diagnosis = null; raw = h.candidates.map((c) => ({ ...c, engine: 'highs' })); }
      else { diagnosis = { ...lns.diagnosis, highs: { status: h.status, note: 'HiGHS 도 시간 안에 유효안·불가능 증명을 찾지 못함(불가능이 확인된 것은 아님)' } }; }
    } catch (e) {
      timings.highsMs = performance.now() - t0;
      diagnosis = { ...lns.diagnosis, highs: { status: 'LOAD_FAILED', error: String(e?.message || e) } };
      emit({ phase: 'highs_done', status: 'LOAD_FAILED', ms: timings.highsMs });
    }
  }

  // 4) 독립 검증기 재확인 (valid=false 또는 목적값 불일치 → 후보에서 빼고 기록)
  return checkCandidates(raw, status, engine, diagnosis, timings);

  function checkCandidates(raw, status, engine, diagnosis, timings) {
    const accepted = [];
    const rejected = [];
    for (const c of raw) {
      const v = validate(instance, c.assignment);
      const diff = Math.abs(v.score - c.objective);
      if (!v.valid) { rejected.push({ reason: 'VALIDATOR_INVALID', violations: v.violations.map((x) => x.code), objective: c.objective }); continue; }
      if (diff > OBJECTIVE_TOLERANCE * Math.max(1, Math.abs(v.score))) { rejected.push({ reason: 'OBJECTIVE_MISMATCH', objective: c.objective, validatorScore: v.score }); continue; }
      accepted.push({
        label: CANDIDATE_LABELS[accepted.length] || String(accepted.length + 1),
        engine: c.engine,
        status: c.status === 'OPTIMAL' ? 'OPTIMAL' : 'FEASIBLE',
        objective: c.objective,
        validatorScore: v.score,
        assignment: c.assignment,
        elapsedMs: c.elapsedMs,
        gap: c.gap ?? null,
        bound: c.bound ?? null,
        validation: { valid: true, violationCount: 0, warnings: v.balance.warnings.map((w) => w.code), ms: v.ms },
      });
    }
    emit({ phase: 'validated', accepted: accepted.length, rejected: rejected.length });
    if (raw.length && !accepted.length) {
      status = 'UNKNOWN';
      diagnosis = { source: 'validator', code: 'ALL_CANDIDATES_REJECTED', rejected };
    }
    return result(status, engine, diagnosis, accepted, rejected, timings);
  }

  function result(st, eng, diag, cands, rej, tm) {
    return {
      engine: eng, engineVersion: ENGINE_VERSION, status: st, diagnosis: diag || null,
      candidates: cands, rejected: rej, cancelled: !!(shouldCancel && shouldCancel()),
      settings: { mode, candidateCount: want, timeLimitMs, extraTimeLimitMs, diversityD, seed },
      timings: { ...tm, totalMs: performance.now() - tAll },
    };
  }
}

export { preflight } from './preflight.mjs';
export { solveLns } from './solver_lns.mjs';
export { buildModel, evaluate, hardOk } from './model.mjs';
