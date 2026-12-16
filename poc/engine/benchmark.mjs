// 전 시나리오 × 전 엔진 벤치마크 — 실행: node poc/engine/benchmark.mjs  (어느 폴더에서 실행해도 됨)
// 결과: poc/engine/benchmark_results.json (원자료) + poc/engine/benchmark_results.md (JSON에서 만든 표)
// 모든 수치는 이 스크립트가 실제로 측정한 값이다. 품질 지표는 엔진 자체 계산이 아니라 독립 검증기(validator.mjs) 재계산 값이다.
// 빠른 확인: BENCH_QUICK=1 node poc/engine/benchmark.mjs (시간 제한·시드 축소)
import fs from 'node:fs';
import os from 'node:os';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { generateScenario, summarizeInstance } from '../synthetic/generator.mjs';
import { validate, candidateDiversity } from '../synthetic/validator.mjs';
import { solveZigzag } from './baseline_zigzag.mjs';
import { solveLns, lnsUnitSolution } from './solver_lns.mjs';
import { solveHighs } from './solver_highs.mjs';
import { buildModel } from './model.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const QUICK = process.env.BENCH_QUICK === '1';
const CFG = {
  seeds: QUICK ? [1] : [1, 2, 3],
  primarySec: QUICK ? 2 : 5, // 300명 5초 목표에 맞춘 1안 시간 제한
  candidates: 5, // 목표 3~5안
  lnsExtraSec: QUICK ? 1 : 2,
  highsExtraSec: QUICK ? 1 : 3,
  warmLnsSec: 2, warmHighsSec: 3,
  longSec: QUICK ? 5 : 30,
  smallSec: 2, smallCandidates: 3,
  diversityD: 3,
};
const MAIN = ['g1_136_5class', 'g1_136_6class', 'stress_300_10class'];
const EDGE = ['edge_all_zero', 'edge_sparse_extremes', 'edge_chain_vs_clique', 'edge_homonym_rank', 'edge_unreviewed', 'adversarial_pn_trap', 'adversarial_intensity_trap'];
const INFEASIBLE = ['infeasible_sep_together', 'infeasible_fixed_conflict', 'infeasible_clique_exceeds', 'infeasible_pairwise_clique', 'infeasible_capacity', 'infeasible_solver_only_wheel'];
const SPEC_NAME = {
  g1_136_5class: 'g1_136_5class', g1_136_6class: 'g1_136_6class', stress_300_10class: 'stress_300_10class',
  edge_all_zero: 'edge_zero_and_sparse(전원 0)', edge_sparse_extremes: 'edge_zero_and_sparse(+3/-3 < 반 수)', edge_chain_vs_clique: 'edge_zero_and_sparse(A-B·B-C vs 그룹)', edge_homonym_rank: 'edge_zero_and_sparse(동명이인·석차)', edge_unreviewed: '추가: 미검토 0',
  adversarial_pn_trap: 'adversarial_pn_trap', adversarial_intensity_trap: 'adversarial_pn_trap(강도 변형)',
  infeasible_sep_together: 'infeasible_cases (a)', infeasible_fixed_conflict: 'infeasible_cases (b)', infeasible_clique_exceeds: 'infeasible_cases (c)', infeasible_pairwise_clique: 'infeasible_cases (c-2, 추가)', infeasible_capacity: 'infeasible_cases (d)', infeasible_solver_only_wheel: '추가 (e): 솔버만 증명 가능',
};

const checks = [];
const check = (id, pass, detail = '') => { checks.push({ id, pass: !!pass, detail }); if (!pass) console.log(`  ✗ ${id} ${detail}`); };
// 품질 관찰(합격 조건이 아닌 엔진의 품질 한계): 숨기지 않고 따로 기록
const findings = [];
const note = (id, detail) => { findings.push({ id, detail }); console.log(`  ※ ${id} ${detail}`); };
const median = (xs) => { const a = xs.filter((x) => x != null && Number.isFinite(x)).sort((p, q) => p - q); if (!a.length) return null; const m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
const r3 = (x) => (x == null ? null : Math.round(x * 1000) / 1000);
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

// 표만 다시 만들기: node poc/engine/benchmark.mjs --md-only (측정 없이 benchmark_results.json → benchmark_results.md)
if (process.argv.includes('--md-only')) {
  const R = JSON.parse(fs.readFileSync(here('./benchmark_results.json'), 'utf8'));
  fs.writeFileSync(here('./benchmark_results.md'), toMarkdown(R));
  console.log('benchmark_results.md 재생성 완료');
  process.exit(0);
}

async function runEngine(engine, inst, o) {
  if (engine === 'zigzag') return solveZigzag(inst, { timeLimitSec: o.timeLimitSec, seed: o.seed });
  if (engine === 'lns') return solveLns(inst, { timeLimitSec: o.timeLimitSec, candidates: o.candidates, extraTimeLimitSec: o.extraSec, diversityD: CFG.diversityD, seed: o.seed });
  if (engine === 'highs') return solveHighs(inst, { timeLimitSec: o.timeLimitSec, candidates: o.candidates, extraTimeLimitSec: o.extraSec, diversityD: CFG.diversityD, seed: o.seed });
  if (engine === 'highs_warm') {
    let warmMs = null;
    const r = await solveHighs(inst, {
      timeLimitSec: o.timeLimitSec, candidates: o.candidates, extraTimeLimitSec: o.extraSec, diversityD: CFG.diversityD, seed: o.seed,
      warmStart: (model) => { const t = performance.now(); const a = lnsUnitSolution(model, { timeLimitSec: o.warmSec, seed: o.seed }); warmMs = performance.now() - t; return a; },
    });
    r.engine = 'highs_warm';
    if (r.timings) { r.timings.warmLnsMs = warmMs; }
    return r;
  }
  throw new Error(engine);
}

// 독립 검증기로 모든 후보 재검증
function assess(inst, res, { keepAssignment = false } = {}) {
  const cands = res.candidates || [];
  const vals = cands.map((c) => validate(inst, c.assignment));
  const rows = cands.map((c, i) => ({
    status: c.status, objective: r3(c.objective), validatorScore: r3(vals[i].score), valid: vals[i].valid, violations: vals[i].violations.length,
    validateMs: r3(vals[i].ms), elapsedMs: r1(c.elapsedMs), gap: c.gap == null ? null : r3(c.gap), bound: c.bound == null ? null : r3(c.bound),
  }));
  let bestIdx = -1;
  vals.forEach((v, i) => { if (v.valid && (bestIdx < 0 || v.score < vals[bestIdx].score)) bestIdx = i; });
  const best = bestIdx >= 0 ? vals[bestIdx] : null;
  const div = cands.length > 1 ? candidateDiversity(cands.map((c) => c.assignment)) : { count: cands.length, isomorphicPairs: 0, minDistance: null };
  return {
    engine: res.engine, status: res.status,
    diagnosis: res.diagnosis ? shortDiag(res.diagnosis) : null,
    timings: Object.fromEntries(Object.entries(res.timings || {}).map(([k, v]) => [k, r1(v)])),
    solver: res.solver ? { ...res.solver, gap: r3(res.solver.gap), bound: r3(res.solver.bound) } : null,
    candidates: rows,
    diversity: { count: div.count, isomorphicPairs: div.isomorphicPairs, minDistance: div.minDistance },
    best: best ? { index: bestIdx, score: r3(best.score), summary: best.balance.summary, soft: best.balance.soft, warnings: best.balance.warnings.map((w) => w.code), perClass: best.balance.perClass.map(compactClass) } : null,
    bestAssignment: keepAssignment && bestIdx >= 0 ? cands[bestIdx].assignment : undefined,
    zigzagOnly: res.zigzagOnly ? (() => { const v = validate(inst, res.zigzagOnly.assignment); return { valid: v.valid, score: r3(v.score), summary: v.balance.summary, warnings: v.balance.warnings.map((w) => w.code) }; })() : undefined,
    _vals: vals,
    _cands: cands,
  };
}
function compactClass(p) {
  return { classId: p.classId, size: p.size, M: p.M, F: p.F, grade: p.grade, pos: p.pos, neg: p.neg, P: p.P, N: p.N, acadValid: p.acadValid, acadMean: p.acadMean == null ? null : r1(p.acadMean), bands: p.bands, acadMissing: p.acadMissing };
}
function shortDiag(d) {
  const out = { source: d.source, code: d.code || null };
  if (d.issues) out.issues = d.issues.map((i) => ({ severity: i.severity, code: i.code, message: i.message }));
  if (d.conflict) out.conflict = d.conflict.map((c) => c.id);
  if (d.partial !== undefined) out.partial = d.partial;
  if (d.message) out.message = d.message;
  if (d.ms) out.ms = r1(d.ms);
  if (d.note) out.note = d.note;
  return out;
}
const strip = (a) => { const { _vals, _cands, ...rest } = a; return rest; };

function commonChecks(tag, a) {
  a._vals.forEach((v, i) => {
    check(`${tag}#${i} 독립 검증 통과`, v.valid, v.violations.map((x) => x.code).join(','));
    const eo = a._cands[i].objective, vs = v.score;
    check(`${tag}#${i} 엔진 목적값 = 검증기 재계산`, Math.abs(eo - vs) <= 1e-6 * Math.max(1, Math.abs(vs)), `engine=${eo} validator=${vs}`);
  });
  if (a._cands.length > 1) check(`${tag} 후보 비동형(학급 번호만 바뀐 같은 해 없음)`, a.diversity.isomorphicPairs === 0, `minDistance=${a.diversity.minDistance}`);
}

async function workerSmoke(inst) {
  return new Promise((resolve) => {
    const w = new Worker(new URL('./highs_worker.mjs', import.meta.url));
    let ticks = 0, last = performance.now(), maxGap = 0;
    const iv = setInterval(() => { const now = performance.now(); maxGap = Math.max(maxGap, now - last); last = now; ticks++; }, 10);
    const t0 = performance.now();
    w.on('message', (m) => {
      clearInterval(iv);
      w.terminate();
      resolve({ ...m, wallMs: r1(performance.now() - t0), mainThreadTicks: ticks, maxMainThreadGapMs: r1(maxGap), candidates: undefined, objective: m.candidates?.[0]?.objective ?? null, assignment: m.candidates?.[0]?.assignment });
    });
    w.on('error', (e) => { clearInterval(iv); resolve({ ok: false, error: String(e) }); });
    w.postMessage({ instance: inst, options: { timeLimitSec: 2, candidates: 1 } });
  });
}

function bundleSizes() {
  const files = {
    'highs.wasm': here('./node_modules/highs/build/highs.wasm'),
    'highs.mjs (로더)': here('./node_modules/highs/build/highs.mjs'),
    'model.mjs': here('./model.mjs'), 'preflight.mjs': here('./preflight.mjs'), 'solver_highs.mjs': here('./solver_highs.mjs'),
    'solver_lns.mjs': here('./solver_lns.mjs'), 'baseline_zigzag.mjs': here('./baseline_zigzag.mjs'), 'validator.mjs': here('../synthetic/validator.mjs'),
  };
  const out = {};
  for (const [name, p] of Object.entries(files)) {
    const buf = fs.readFileSync(p);
    out[name] = { bytes: buf.length, gzip: zlib.gzipSync(buf, { level: 9 }).length, brotli: zlib.brotliCompressSync(buf).length };
  }
  return out;
}

// ---------------- 실행 ----------------
const started = new Date();
const tBench = performance.now();
const results = {
  meta: {
    startedAt: started.toISOString(), quick: QUICK, config: CFG,
    node: process.version, platform: `${os.platform()} ${os.release()} ${os.arch()}`, cpu: os.cpus()[0]?.model, cores: os.cpus().length, memGB: r1(os.totalmem() / 2 ** 30),
    highsVersion: JSON.parse(fs.readFileSync(here('./node_modules/highs/package.json'), 'utf8')).version,
    note: 'Node.js에서 highs.wasm(WebAssembly)으로 측정. 브라우저 실측 아님(같은 wasm이지만 브라우저 JIT·스레드 환경에 따라 다를 수 있음).',
  },
  scenarios: {}, main: [], long: [], edge: [], infeasible: [], unknownDemo: [], worker: null, bundle: null, checks,
};

for (const id of [...MAIN, ...EDGE, ...INFEASIBLE]) results.scenarios[id] = { specName: SPEC_NAME[id], ...summarizeInstance(generateScenario(id)), description: generateScenario(id).description };

// 0) 모델 구조 점검: P-N 순합 특징이 없고, 양·음·강도·등급별 특징이 각각 존재
{
  const m = buildModel(generateScenario('g1_136_5class'));
  check('모델: P-N 순합 특징 미사용', !m.feats.some((f) => /net|P-N/i.test(f)), m.feats.join(','));
  check('모델: 양·음 학생 수, P, N, ±3 등급 특징 각각 존재', ['pos', 'neg', 'P', 'N', 'g+3', 'g-3'].every((f) => m.feats.includes(f)), m.feats.join(','));
}

// 1) 본 시나리오
for (const id of MAIN) {
  const inst = generateScenario(id);
  console.log(`\n[본 시나리오] ${id}`);
  for (const engine of ['zigzag', 'lns', 'highs']) {
    for (const seed of CFG.seeds) {
      const o = { timeLimitSec: CFG.primarySec, seed, candidates: engine === 'zigzag' ? 1 : CFG.candidates, extraSec: engine === 'lns' ? CFG.lnsExtraSec : CFG.highsExtraSec };
      const res = await runEngine(engine, inst, o);
      const a = assess(inst, res, { keepAssignment: seed === 1 });
      const tag = `${id}/${engine}/seed${seed}`;
      commonChecks(tag, a);
      if (engine !== 'zigzag') check(`${tag} 상태 FEASIBLE/OPTIMAL`, ['FEASIBLE', 'OPTIMAL'].includes(a.status), a.status);
      else if (a.status !== 'FEASIBLE') note(`${tag} 베이스라인 실패`, `${a.status} ${a.diagnosis?.message || ''}`);
      if (engine === 'lns') check(`${tag} 비동형 후보 3개 이상`, a.candidates.length >= 3, `후보 ${a.candidates.length}`);
      if (engine === 'highs' && a.candidates.length < 3) note(`${tag} HiGHS 후보 ${a.candidates.length}개(3개 미만)`, JSON.stringify(a.solver?.extraRuns?.map((r) => r.status)));
      console.log(`  ${engine} seed${seed}: ${a.status} 후보${a.candidates.length} best=${a.best?.score} first=${a.timings.firstFeasibleMs}ms total=${a.timings.totalMs}ms minDist=${a.diversity.minDistance}`);
      results.main.push({ scenario: id, seed, options: o, ...strip(a) });
    }
  }
  // 혼합: JS 담금질 2초 → HiGHS 3초 예열(하한·간격 확인용)
  {
    const o = { timeLimitSec: CFG.warmHighsSec, warmSec: CFG.warmLnsSec, seed: 1, candidates: 1, extraSec: 0 };
    const res = await runEngine('highs_warm', inst, o);
    const a = assess(inst, res);
    commonChecks(`${id}/highs_warm`, a);
    console.log(`  highs_warm: ${a.status} best=${a.best?.score} gap=${a.solver?.gap} bound=${a.solver?.bound}`);
    results.main.push({ scenario: id, seed: 1, options: o, ...strip(a) });
  }
  // 긴 시간 비교
  for (const engine of ['lns', 'highs']) {
    const o = { timeLimitSec: CFG.longSec, seed: 1, candidates: 1, extraSec: 0 };
    const res = await runEngine(engine, inst, o);
    const a = assess(inst, res);
    commonChecks(`${id}/${engine}/long`, a);
    console.log(`  ${engine} ${CFG.longSec}s: ${a.status} best=${a.best?.score} gap=${a.solver?.gap ?? ''} bound=${a.solver?.bound ?? ''}`);
    results.long.push({ scenario: id, seed: 1, options: o, ...strip(a) });
  }
}

// 2) 경계·적대적 시나리오
for (const id of EDGE) {
  const inst = generateScenario(id);
  console.log(`\n[경계/적대] ${id}`);
  for (const engine of ['zigzag', 'lns', 'highs']) {
    const o = { timeLimitSec: CFG.smallSec, seed: 1, candidates: engine === 'zigzag' ? 1 : CFG.smallCandidates, extraSec: 1 };
    const res = await runEngine(engine, inst, o);
    const a = assess(inst, res);
    const tag = `${id}/${engine}`;
    if (inst.expected.notReady) {
      check(`${tag} 준비 미완료(NOT_READY) 판정`, a.status === 'NOT_READY' && a.diagnosis?.issues?.some((i) => i.code === 'UNREVIEWED_GRADES'), a.status);
    } else {
      commonChecks(tag, a);
      if (engine !== 'zigzag') check(`${tag} 유효해 발견`, ['FEASIBLE', 'OPTIMAL'].includes(a.status), a.status);
      if (['edge_sparse_extremes', 'adversarial_pn_trap', 'adversarial_intensity_trap'].includes(id) && a.best) {
        const ok = !a.best.warnings.includes('EXTREME_CONCENTRATION');
        if (engine === 'lns') check(`${tag} 극단 등급(+3/-3) 편중 없음`, ok, a.best.warnings.join(','));
        else if (!ok) note(`${tag} 극단 등급 편중(시간 ${o.timeLimitSec}초 해)`, `점수 ${a.best.score}, ${a.best.warnings.join(',')}`);
      }
    }
    console.log(`  ${engine}: ${a.status} 후보${a.candidates.length} best=${a.best?.score ?? ''} warn=${a.best?.warnings?.join(',') ?? ''}`);
    results.edge.push({ scenario: id, options: o, ...strip(a) });
  }
  // 함정 배정 자체도 검증기가 잡는지(벤치마크에서도 재확인)
  if (inst.fixtures?.trapAssignment) {
    const v = validate(inst, inst.fixtures.trapAssignment);
    check(`${id} 함정 배정: 필수 조건은 충족하지만 순합은 같음`, v.valid && v.balance.summary.netRange === 0, `netRange=${v.balance.summary.netRange}`);
    check(`${id} 함정 배정: 검증기가 극단 편중·순합 가림 경고`, v.balance.warnings.some((w) => w.code === 'EXTREME_CONCENTRATION') && v.balance.warnings.some((w) => w.code === 'NET_SUM_MASKS_IMBALANCE'), v.balance.warnings.map((w) => w.code).join(','));
    results.edge.push({ scenario: id, engine: 'trap_fixture(손으로 만든 함정 배정)', status: v.valid ? 'VALID_BUT_IMBALANCED' : 'INVALID', best: { score: r3(v.score), summary: v.balance.summary, warnings: v.balance.warnings.map((w) => w.code), perClass: v.balance.perClass.map(compactClass) }, candidates: [], diversity: {} });
  }
}

// 3) 불가능 시나리오
for (const id of INFEASIBLE) {
  const inst = generateScenario(id);
  console.log(`\n[불가능] ${id}`);
  for (const engine of ['zigzag', 'lns', 'highs']) {
    const o = { timeLimitSec: CFG.smallSec, seed: 1, candidates: 1, extraSec: 0 };
    const res = await runEngine(engine, inst, o);
    const a = assess(inst, res);
    const tag = `${id}/${engine}`;
    check(`${tag} 유효하지 않은 해를 내놓지 않음`, a.candidates.length === 0, `후보 ${a.candidates.length}`);
    if (inst.expected.preflightDetectable) {
      const got = (a.diagnosis?.issues || []).map((i) => i.code);
      check(`${tag} INFEASIBLE + 원인 ${inst.expected.infeasibleCodes.join(',')}`, a.status === 'INFEASIBLE' && inst.expected.infeasibleCodes.every((c) => got.includes(c)), `${a.status} ${got.join(',')}`);
    } else if (engine === 'highs') {
      check(`${tag} 솔버가 INFEASIBLE 증명 + 최소 충돌 집합 진단`, a.status === 'INFEASIBLE' && a.diagnosis?.code === 'SOLVER_PROVEN_INFEASIBLE' && (a.diagnosis?.conflict?.length || 0) > 0, `${a.status} ${JSON.stringify(a.diagnosis?.conflict)}`);
      check(`${tag} 진단된 충돌 집합 = 바퀴 분리 관계 10건 전부`, a.diagnosis?.conflict?.length === 10, JSON.stringify(a.diagnosis?.conflict));
    } else {
      check(`${tag} 불가능 증명 불가 엔진은 UNKNOWN으로 정직하게 보고`, a.status === 'UNKNOWN', a.status);
    }
    console.log(`  ${engine}: ${a.status} ${JSON.stringify(a.diagnosis?.issues?.map((i) => i.code) || a.diagnosis?.conflict || a.diagnosis?.code)}`);
    results.infeasible.push({ scenario: id, options: o, expected: inst.expected, ...strip(a) });
  }
}

// 4) UNKNOWN(시간 초과, 해 없음) 시연: 매우 짧은 시간 제한
{
  const inst = generateScenario('stress_300_10class');
  console.log('\n[UNKNOWN 시연]');
  for (const [engine, sec] of [['highs', 0.05], ['lns', 0.001]]) {
    const o = { timeLimitSec: sec, seed: 1, candidates: 1, extraSec: 0 };
    const res = await runEngine(engine, inst, o);
    const a = assess(inst, res);
    check(`UNKNOWN 시연 ${engine} ${sec}s: 실행 가능한 문제를 INFEASIBLE로 오판하지 않음`, a.status !== 'INFEASIBLE', a.status);
    a._vals.forEach((v, i) => check(`UNKNOWN 시연 ${engine}#${i} 독립 검증`, v.valid));
    console.log(`  ${engine} ${sec}s: ${a.status}`);
    results.unknownDemo.push({ scenario: 'stress_300_10class', engine, timeLimitSec: sec, status: a.status, diagnosis: a.diagnosis, timings: a.timings, candidates: a.candidates.length });
  }
}

// 5) 워커 스레드(브라우저 Web Worker 대응) 시험
{
  console.log('\n[워커 스레드]');
  const inst = generateScenario('g1_136_5class');
  const w = await workerSmoke(inst);
  const v = w.assignment ? validate(inst, w.assignment) : null;
  check('워커: HiGHS가 별도 스레드에서 실행되고 결과가 검증 통과', w.ok && v?.valid, w.error || w.status);
  check('워커: 계산 중 메인 스레드가 막히지 않음(타이머 최대 간격 < 100ms)', w.maxMainThreadGapMs < 100, `maxGap=${w.maxMainThreadGapMs}ms ticks=${w.mainThreadTicks}`);
  results.worker = { ok: w.ok, status: w.status, wallMs: w.wallMs, mainThreadTicks: w.mainThreadTicks, maxMainThreadGapMs: w.maxMainThreadGapMs, objective: r3(w.objective), valid: v?.valid ?? false, error: w.error };
  console.log(`  ${JSON.stringify(results.worker)}`);
}

// 6) 번들 크기
results.bundle = bundleSizes();
results.meta.totalBenchmarkSec = r1((performance.now() - tBench) / 1000);
results.findings = findings;
results.summary = { checks: checks.length, passed: checks.filter((c) => c.pass).length, failed: checks.filter((c) => !c.pass).map((c) => c.id) };

fs.writeFileSync(here('./benchmark_results.json'), JSON.stringify(results, null, 1));
const md = toMarkdown(results);
fs.writeFileSync(here('./benchmark_results.md'), md);
console.log('\n' + md);
console.log(`\n검사 ${results.summary.passed}/${results.summary.checks} 통과, 실패 ${results.summary.failed.length}건. 소요 ${results.meta.totalBenchmarkSec}s`);
process.exitCode = results.summary.failed.length ? 1 : 0;

// ---------------- 마크다운 ----------------
function toMarkdown(R) {
  const L = [];
  const fmtN = (x, d = 1) => (x == null ? '-' : typeof x === 'number' ? x.toFixed(d) : String(x));
  const kb = (b) => `${(b / 1024).toFixed(1)} KB`;
  L.push(`# 엔진 벤치마크 결과 (자동 생성: benchmark.mjs)`, '');
  L.push(`- 측정 시각: ${R.meta.startedAt} / 총 소요 ${R.meta.totalBenchmarkSec}초${R.meta.quick ? ' / **빠른 모드(BENCH_QUICK)**' : ''}`);
  L.push(`- 환경: Node ${R.meta.node}, ${R.meta.platform}, CPU ${R.meta.cpu} (${R.meta.cores}논리코어), 메모리 ${R.meta.memGB}GB, highs ${R.meta.highsVersion}(단일 스레드 wasm)`);
  L.push(`- 설정: 1안 시간 제한 ${R.meta.config.primarySec}초, 후보 목표 ${R.meta.config.candidates}안(추가 후보당 JS ${R.meta.config.lnsExtraSec}초 / HiGHS ${R.meta.config.highsExtraSec}초), 시드 ${R.meta.config.seeds.join(',')}, 다양성 기준 d=${R.meta.config.diversityD}(이전 후보의 각 반에서 최소 d명은 다른 반으로)`);
  L.push(`- ${R.meta.note}`);
  L.push(`- 검사: **${R.summary.passed}/${R.summary.checks} 통과**${R.summary.failed.length ? `, 실패: ${R.summary.failed.join('; ')}` : ''}`);
  L.push(`- 품질 관찰(합격 조건 아님, 엔진 한계 기록) ${R.findings.length}건${R.findings.length ? ':' : ''}`);
  for (const f of R.findings) L.push(`  - ${f.id}: ${f.detail}`);
  L.push('');

  L.push('## 1. 본 시나리오 (시드별 중앙값, 품질은 독립 검증기 재계산 점수: 낮을수록 균형)', '');
  L.push('| 시나리오 | 엔진 | 상태(시드별) | 최초 유효해(ms, 중앙값) | 1안 점수 중앙값 [최소~최대] | 후보 수 | 후보 간 최소 거리(명) | 전체 후보 생성(ms, 중앙값) | 검증 1회(ms, 최대) | HiGHS 간격(gap) |');
  L.push('|---|---|---|---:|---|---:|---:|---:|---:|---:|');
  for (const id of MAIN) for (const eng of ['zigzag', 'lns', 'highs', 'highs_warm']) {
    const runs = R.main.filter((x) => x.scenario === id && x.engine === eng);
    if (!runs.length) continue;
    const first = runs.map((x) => x.candidates[0]?.validatorScore ?? null);
    const fv = first.filter((x) => x != null);
    const name = { zigzag: '지그재그+교환(베이스라인)', lns: 'JS 담금질(SA)', highs: 'HiGHS MILP', highs_warm: 'JS 2초→HiGHS 3초 예열' }[eng];
    L.push(`| ${id} | ${name} | ${runs.map((x) => x.status).join('/')} | ${fmtN(median(runs.map((x) => x.timings.firstFeasibleMs)))} | ${fv.length ? `${fmtN(median(fv), 2)} [${fmtN(Math.min(...fv), 2)}~${fmtN(Math.max(...fv), 2)}]` : '-'} | ${median(runs.map((x) => x.candidates.length))} | ${runs[0].diversity.minDistance ?? '-'} | ${fmtN(median(runs.map((x) => x.timings.totalMs)), 0)} | ${fmtN(Math.max(0, ...runs.flatMap((x) => x.candidates.map((c) => c.validateMs))), 2)} | ${eng.startsWith('highs') ? fmtN(median(runs.map((x) => x.solver?.gap)), 3) : '-'} |`);
  }
  L.push('', '※ 최초 유효해: 지그재그=배치+수리 완료, JS=초기 구성 완료, HiGHS=첫 개선해 콜백 시각(LP 생성·파싱 포함). 1안 점수는 시간 제한까지 얻은 1안. HiGHS 간격 = (해 - 하한)/해.', '');

  L.push('### 1-1. 최선 후보의 균형 지표 (시드 1, 엔진별 후보 중 검증기 점수가 가장 낮은 안)', '');
  L.push('| 시나리오 | 엔진 | 점수 | 인원 범위 | 남 범위 | 양/음 학생 수 범위 | P/N 범위 | (참고) 순합 범위 | +3/-3 초과 | 성적 평균 범위(점) | 상/중/하 범위 | 누락 범위 | 권장 분리 / 동반 충족 | 경고 |');
  L.push('|---|---|---:|---:|---:|---|---|---:|---|---:|---|---:|---|---|');
  for (const id of MAIN) for (const eng of ['zigzag', 'lns', 'highs']) {
    const x = R.main.find((y) => y.scenario === id && y.engine === eng && y.seed === 1);
    if (!x?.best) { L.push(`| ${id} | ${eng} | - | | | | | | | | | | | ${x?.status} |`); continue; }
    const s = x.best.summary, so = x.best.soft;
    L.push(`| ${id} | ${eng} | ${fmtN(x.best.score, 2)} | ${s.sizeRange} | ${s.maleRange} | ${s.posRange}/${s.negRange} | ${s.PRange}/${s.NRange} | ${s.netRange} | ${s.gradeExcess[3]}/${s.gradeExcess[-3]} | ${fmtN(s.acadMeanRange, 2)} | ${s.acadBandRange.join('/')} | ${s.acadMissingRange} | ${so.preferSeparate.satisfied}/${so.preferSeparate.total}, ${so.preferTogether.satisfied}/${so.preferTogether.total} | ${x.best.warnings.join(',') || '없음'} |`);
    if (eng === 'zigzag' && x.zigzagOnly) {
      const z = x.zigzagOnly.summary;
      L.push(`| ${id} | (지그재그만, 교환 전) | ${fmtN(x.zigzagOnly.score, 2)} | ${z.sizeRange} | ${z.maleRange} | ${z.posRange}/${z.negRange} | ${z.PRange}/${z.NRange} | ${z.netRange} | ${z.gradeExcess[3]}/${z.gradeExcess[-3]} | ${fmtN(z.acadMeanRange, 2)} | ${z.acadBandRange.join('/')} | ${z.acadMissingRange} | - | ${x.zigzagOnly.warnings.join(',') || '없음'} |`);
    }
  }
  L.push('');

  L.push('## 2. 시간을 늘렸을 때 (시드 1, 후보 1안)', '');
  L.push('| 시나리오 | 엔진 | 시간 제한 | 상태 | 점수 | HiGHS 하한(bound) | 간격(gap) |');
  L.push('|---|---|---:|---|---:|---:|---:|');
  for (const x of R.long) L.push(`| ${x.scenario} | ${x.engine} | ${x.options.timeLimitSec}s | ${x.status} | ${fmtN(x.best?.score, 2)} | ${fmtN(x.solver?.bound, 2)} | ${fmtN(x.solver?.gap, 3)} |`);
  for (const x of R.main.filter((y) => y.engine === 'highs_warm')) L.push(`| ${x.scenario} | JS ${x.options.warmSec}s→HiGHS ${x.options.timeLimitSec}s | ${x.options.warmSec + x.options.timeLimitSec}s | ${x.status} | ${fmtN(x.best?.score, 2)} | ${fmtN(x.solver?.bound, 2)} | ${fmtN(x.solver?.gap, 3)} |`);
  L.push('');

  L.push('## 3. 경계·적대적 시나리오', '');
  L.push('| 시나리오(명세 이름) | 엔진 | 상태 | 후보 | 점수 | ±3 초과 | 양/음 수 범위 | P/N 범위 | 순합 범위 | 경고 |');
  L.push('|---|---|---|---:|---:|---|---|---|---:|---|');
  for (const x of R.edge) {
    const s = x.best?.summary;
    L.push(`| ${x.scenario} (${SPEC_NAME[x.scenario]}) | ${x.engine} | ${x.status} | ${x.candidates?.length ?? 0} | ${fmtN(x.best?.score, 2)} | ${s ? `${s.gradeExcess[3]}/${s.gradeExcess[-3]}` : '-'} | ${s ? `${s.posRange}/${s.negRange}` : '-'} | ${s ? `${s.PRange}/${s.NRange}` : '-'} | ${s ? s.netRange : '-'} | ${x.best?.warnings?.join(',') || (x.diagnosis?.issues?.map((i) => i.code).join(',') ?? '')} |`);
  }
  L.push('');

  L.push('## 4. 불가능 시나리오 진단', '');
  L.push('| 시나리오(명세) | 기대 원인 | 엔진 | 상태 | 진단 출처 | 진단 원인 | 진단 시간(ms) |');
  L.push('|---|---|---|---|---|---|---:|');
  for (const x of R.infeasible) {
    const d = x.diagnosis || {};
    const cause = d.issues ? d.issues.map((i) => i.code).join(', ') : d.conflict ? `${d.code}: ${d.conflict.join(',')}` : d.code || '';
    L.push(`| ${x.scenario} (${SPEC_NAME[x.scenario]}) | ${x.expected.infeasibleCodes.join(',')} | ${x.engine} | ${x.status} | ${d.source || ''} | ${cause} | ${fmtN(x.timings.totalMs, 1)} |`);
  }
  L.push('', '※ JS 담금질·지그재그는 해가 없음을 증명할 수 없으므로, 사전 점검이 못 잡는 불가능(e)에서는 UNKNOWN(시간 내 미발견)으로만 보고한다. INFEASIBLE 증명은 사전 점검 또는 HiGHS가 담당한다.', '');

  L.push('## 5. UNKNOWN(시간 제한 내 미발견) 시연', '');
  L.push('| 시나리오 | 엔진 | 시간 제한 | 상태 | 비고 |');
  L.push('|---|---|---:|---|---|');
  for (const x of R.unknownDemo) L.push(`| ${x.scenario} | ${x.engine} | ${x.timeLimitSec}s | ${x.status} | ${x.diagnosis?.message || x.diagnosis?.code || (x.candidates ? `후보 ${x.candidates}` : '')} |`);
  L.push('');

  L.push('## 6. 워커 스레드 실행 (브라우저 Web Worker 대응 구조, Node worker_threads로 측정)', '');
  const w = R.worker;
  L.push(`- 결과: ${w.ok ? '성공' : '실패'}, 상태 ${w.status}, 소요 ${w.wallMs}ms, 결과 독립 검증 ${w.valid ? '통과' : '실패'}, 점수 ${w.objective}`);
  L.push(`- 계산 중 메인 스레드 10ms 타이머 ${w.mainThreadTicks}회 실행, 최대 간격 ${w.maxMainThreadGapMs}ms (화면이 멈추지 않음을 뜻함)`, '');

  L.push('## 7. 번들 크기', '');
  L.push('| 파일 | 원본 | gzip | brotli |');
  L.push('|---|---:|---:|---:|');
  let tot = { bytes: 0, gzip: 0, brotli: 0 };
  for (const [n, s] of Object.entries(R.bundle)) { L.push(`| ${n} | ${kb(s.bytes)} | ${kb(s.gzip)} | ${kb(s.brotli)} |`); tot.bytes += s.bytes; tot.gzip += s.gzip; tot.brotli += s.brotli; }
  L.push(`| 합계 | ${kb(tot.bytes)} | ${kb(tot.gzip)} | ${kb(tot.brotli)} |`, '');

  L.push('## 8. 예시: g1_136_5class JS 담금질 1안의 7단계 분포 (시드 1, 검증기 재계산)', '');
  const ex = R.main.find((y) => y.scenario === 'g1_136_5class' && y.engine === 'lns' && y.seed === 1);
  if (ex?.best) {
    L.push('| 학급 | 인원 | 남/여 | -3 | -2 | -1 | 0 | +1 | +2 | +3 | 양 수 | 음 수 | P | N | 성적 평균(유효 인원) | 상/중/하 | 누락 |');
    L.push('|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---:|');
    for (const p of ex.best.perClass) L.push(`| ${p.classId} | ${p.size} | ${p.M}/${p.F} | ${p.grade[-3]} | ${p.grade[-2]} | ${p.grade[-1]} | ${p.grade[0]} | ${p.grade[1]} | ${p.grade[2]} | ${p.grade[3]} | ${p.pos} | ${p.neg} | ${p.P} | ${p.N} | ${fmtN(p.acadMean)} (${p.acadValid}명) | ${p.bands.join('/')} | ${p.acadMissing} |`);
  }
  L.push('');
  return L.join('\n');
}
