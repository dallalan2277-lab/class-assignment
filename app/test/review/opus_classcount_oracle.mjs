// opus_classcount_oracle.mjs — 독립 오라클로 runAuto 결과·analyzeSheet 판정을 확인(합성 자료만).
// 실행: node test/review/opus_classcount_oracle.mjs [--head]  (--head 는 HEAD 코드 사본(%TEMP%\opus_cc_head)과 이동 수 비교)
import {
  oracleCapacity, oracleJudge, oracleMetrics, ranges, synth, assignBase, loadFrom, CUR_SRC, HEAD_SRC, demoWithIds, prng,
} from './opus_classcount_lib.mjs';

const cur = await loadFrom(CUR_SRC);
const TL = Number(process.env.TL ?? 4000);
const out = [];
const log = (o) => { out.push(o); console.log(JSON.stringify(o)); };

function classOfFrom(r, students) {
  const map = new Map(students.map((s) => [s.id, s.newClass]));
  return (id) => (r?.assignment && id in r.assignment ? r.assignment[id] : map.get(id));
}

async function run(name, { students, relations = [], k, mode = 'repair' }, impl = cur, extra = {}) {
  const sheet = { students, relations, settings: { classCount: k, mode, scoreKind: 'score' } };
  let r;
  try { r = await impl.runAuto(sheet, { workerFactory: impl.factory, timeLimitMs: TL, seed: extra.seed }); } catch (e) { r = { ok: false, status: 'THROW', message: String(e?.stack ?? e) }; }
  const nc = classOfFrom(r, students);
  const capI = oracleCapacity(students, k, mode);
  const judge = r.ok ? oracleJudge({ students, relations, k, mode, newClassOf: nc }) : null;
  const rows = r.ok ? oracleMetrics(students, k, nc) : null;
  const movedFromBase = r.ok ? students.filter((s) => s.baseClass != null && nc(s.id) !== s.baseClass).length : null;
  const movedFromNew = r.ok ? students.filter((s) => nc(s.id) !== s.newClass).length : null;
  const rec = {
    name, status: r.status, ok: r.ok, msg: (r.message ?? '').slice(0, 160),
    diag: (r.diagnosis?.lines ?? []).slice(0, 4).map((l) => (typeof l === 'string' ? l : JSON.stringify(l)).slice(0, 140)),
    oracleHard: judge?.hard, oracleViol: judge?.violations.slice(0, 5), classesUsed: judge?.classesUsed,
    sizes: rows?.map((x) => x.size), movedFromBase, movedFromNew, forcedMin: capI.minMoves, mismatch: capI.mismatch,
    summary: r.summary ? { movedCount: r.summary.movedCount, baseMovedCount: r.summary.baseMovedCount, minMoves: r.summary.minMoves ?? r.summary.forcedMoves ?? r.summary.requiredMoves } : null,
    ranges: rows ? ranges(rows) : null,
  };
  log(rec);
  return { r, nc, rec, rows };
}

const SEEDS = [[11, 'uniform'], [22, 'skewNeg'], [33, 'extremes'], [44, 'withNull'], [55, 'mostlyZero']];
const base = demoWithIds(cur.cells, 20261216);

// ── A. 5→7 (5가지 합성 자료) ──
for (const [seed, kind] of SEEDS) {
  const students = synth(base.students, seed, kind);
  await run(`5to7/${kind}`, { students, relations: base.relations, k: 7 });
}
// 결정성 + 반영 뒤 다시 실행
{
  const students = synth(base.students, 11, 'uniform');
  const a = await run('5to7/det-1', { students, relations: base.relations, k: 7 });
  const b = await run('5to7/det-2', { students, relations: base.relations, k: 7 });
  const same = students.every((s) => a.nc(s.id) === b.nc(s.id));
  log({ name: '5to7/deterministic', same });
  const applied = students.map((s) => ({ ...s, newClass: a.nc(s.id) }));
  const c = await run('5to7/rerun-after-apply', { students: applied, relations: base.relations, k: 7 });
  const an = cur.analyzeSheet({ students: applied, relations: base.relations, settings: { classCount: 7, mode: 'repair', scoreKind: 'score' } });
  log({ name: '5to7/analyze-after-apply', hard: an.plan.problems.hard.length, hardCodes: an.plan.problems.hard.map((p) => p.code ?? p.kind).slice(0, 5) });
}
// ── B. 7→5 ──
for (const [seed, kind] of SEEDS) {
  const s7 = assignBase(synth(base.students, seed, kind), [1, 2, 3, 4, 5, 6, 7]);
  const rel = base.relations.map((r) => (r.type === 'fixed' ? { ...r, classNo: 2 } : r));
  const res = await run(`7to5/${kind}`, { students: s7, relations: rel, k: 5 });
  if (res.r.ok) log({ name: `7to5/${kind}/class6-7-moved`, all: s7.filter((s) => s.baseClass > 5).every((s) => res.nc(s.id) <= 5) });
}
// ── C. 5→5 보정(관계 포함) + HEAD 비교 ──
const head = process.argv.includes('--head') ? await loadFrom(HEAD_SRC) : null;
for (const [seed, kind] of SEEDS) {
  const students = synth(base.students, seed, kind);
  const now = await run(`5to5/${kind}`, { students, relations: base.relations, k: 5 });
  if (head) {
    const old = await run(`5to5/${kind}/HEAD`, { students, relations: base.relations, k: 5 }, head);
    log({ name: `5to5/${kind}/moved-compare`, now: now.rec.movedFromNew, head: old.rec.movedFromNew, notWorse: now.rec.movedFromNew <= old.rec.movedFromNew });
  }
}
// 이미 조건을 만족하는 표: 0명 이동
{
  const students = synth(base.students, 66, 'uniform');
  await run('5to5/no-relations', { students, relations: [], k: 5 });
}
// ── D. 다른 학급 수·인원 ──
{
  const rnd = prng(7);
  const pick = (n) => base.students.map((s) => [rnd(), s]).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
  const s97 = assignBase(synth(pick(97), 77, 'uniform'), [1, 2, 3, 4, 5, 6]);
  await run('6to4/97', { students: s97, k: 4 });
  const s31 = assignBase(synth(pick(31), 88, 'extremes'), [1, 2, 3, 4]);
  await run('4to9/31', { students: s31, k: 9 });
  const s97b = assignBase(synth(pick(97), 99, 'skewNeg'), [1, 2, 3]);
  await run('3to8/97', { students: s97b, k: 8 });
}
// ── E. 구멍 있는 기초, 일부 기초, 일부 새 반 ──
{
  const sH = assignBase(synth(base.students, 12, 'uniform'), [1, 2, 4, 5, 7]);
  await run('holes{1,2,4,5,7}->5', { students: sH, k: 5 });
  await run('holes{1,2,4,5,7}->7', { students: sH, k: 7 });
  const sP = synth(base.students, 13, 'uniform').map((s, i) => (i % 13 === 0 ? { ...s, baseClass: null } : s));
  await run('partialBase->5', { students: sP, k: 5 });
  await run('partialBase->7', { students: sP, k: 7 });
  const sN = synth(base.students, 14, 'uniform').map((s, i) => (i % 5 === 0 ? { ...s, newClass: null } : s));
  await run('partialNew->5', { students: sN, k: 5 });
  await run('partialNew->7', { students: sN, k: 7 });
  await run('full/136->6', { students: synth(base.students, 15, 'uniform').map((s) => ({ ...s, newClass: null })), k: 6, mode: 'full' });
}
// ── F. 불가능 조건 ──
{
  const s5 = synth(base.students.slice(0, 5), 21, 'uniform');
  await run('infeasible/n<k repair', { students: s5, k: 7 });
  await run('infeasible/n<k full', { students: s5.map((s) => ({ ...s, newClass: null })), k: 7, mode: 'full' });
  const s20 = assignBase(synth(base.students.slice(0, 20), 22, 'uniform'), [1, 2, 3, 4]);
  const tog6 = { id: 'x1', type: 'must_together', members: s20.slice(0, 6).map((s) => s.id), note: '' };
  await run('infeasible/together6>cap5 (4->4)', { students: s20, relations: [tog6], k: 4 });
  await run('infeasible/together6>cap5 full', { students: s20.map((s) => ({ ...s, newClass: null })), relations: [tog6], k: 4, mode: 'full' });
  const s136 = synth(base.students, 23, 'uniform');
  const sep6 = { id: 'x2', type: 'must_separate', members: s136.slice(0, 6).map((s) => s.id), note: '' };
  await run('infeasible/separate6>k5', { students: s136, relations: [sep6], k: 5 });
  const fix9 = { id: 'x3', type: 'fixed', members: [s136[0].id], classNo: 9, note: '' };
  await run('infeasible/fixed9>k5', { students: s136, relations: [fix9], k: 5 });
  await run('infeasible/fixed9>k7 (5->7)', { students: s136, relations: [fix9], k: 7 });
  const fix21 = s136.slice(0, 21).map((s, i) => ({ id: `f${i}`, type: 'fixed', members: [s.id], classNo: 1, note: '' }));
  await run('infeasible/21fixed-in-1 cap20 (5->7)', { students: s136, relations: fix21, k: 7 });
  const fix30 = s136.slice(0, 30).map((s, i) => ({ id: `g${i}`, type: 'fixed', members: [s.id], classNo: 1, note: '' }));
  await run('infeasible/30fixed-in-1 (5->5 cap<=30)', { students: s136, relations: fix30, k: 5 });
  const a = s136[0].id, b = s136[1].id;
  const conflict = [{ id: 'y1', type: 'must_together', members: [a, b], note: '' }, { id: 'y2', type: 'fixed', members: [a], classNo: 1, note: '' }, { id: 'y3', type: 'fixed', members: [b], classNo: 2, note: '' }];
  await run('infeasible/together-fixed-diff (5->5)', { students: s136, relations: conflict, k: 5 });
  await run('infeasible/together-fixed-diff (5->7)', { students: s136, relations: conflict, k: 7 });
}

// ── G. analyzeSheet vs 오라클(손으로 망가뜨린 표) ──
{
  const S = synth(base.students, 31, 'uniform');
  const set = (k, mode = 'repair') => ({ classCount: k, mode, scoreKind: 'score' });
  const cases = [];
  cases.push(['empty: newClass 1..5, k=6 repair', S, 6]);
  cases.push(['empty: newClass 1..5, k=7 repair', S, 7]);
  cases.push(['empty: newClass 1..5, k=6 full', S, 6, 'full']);
  { const t = S.map((s) => ({ ...s })); const c1 = t.filter((s) => s.newClass === 1); c1.slice(0, 3).forEach((s) => { s.newClass = 2; }); cases.push(['over+under: 3 from 1→2 (k=5)', t, 5]); }
  { const t = S.map((s) => ({ ...s })); const c1 = t.filter((s) => s.newClass === 1); c1.slice(0, 3).forEach((s, i) => { s.newClass = 2 + i; }); cases.push(['under only: 3 out of 1 (k=5)', t, 5]); }
  { const t = S.map((s) => ({ ...s })); t.filter((s) => s.newClass === 5).forEach((s, i) => { s.newClass = 1 + (i % 4); }); cases.push(['empty class5 matched-base k=5', t, 5]); }
  { const t = S.map((s) => ({ ...s })); t[0].newClass = 6; cases.push(['out of range 6 (k=5)', t, 5]); }
  { const t = S.map((s) => ({ ...s })); t[0].newClass = 30; cases.push(['out of range 30 (k=5)', t, 5]); }
  { const t = S.map((s) => ({ ...s })); t[1] = { ...t[1], id: t[0].id }; cases.push(['dup id', t, 5]); }
  { const t = S.map((s) => ({ ...s })); t[0].newClass = null; cases.push(['missing one (k=5)', t, 5]); }
  { const t = S.map((s) => ({ ...s, newClass: s.newClass === 5 ? null : s.newClass })); cases.push(['missing whole class5 (k=5)', t, 5]); }
  { const t = S.map((s) => ({ ...s })); t.slice(0, 4).forEach((s) => { s.newClass = 1; }); cases.push(['small over (k=5)', t, 5]); }
  { const t = assignBase(S, [1, 2, 3, 4, 5, 6, 7]); cases.push(['7 base, newClass=base, k=5 (out of range)', t, 5]); }
  { const t = S.map((s) => ({ ...s, newClass: s.newClass })); for (const s of t) s.baseClass = null; cases.push(['no base, newClass 1..5, k=7 repair', t, 7]); }
  { const t = S.map((s) => ({ ...s, newClass: s.newClass })); for (const s of t) s.baseClass = null; t.filter((s) => s.newClass === 1).slice(0, 10).forEach((s) => { s.newClass = 2; }); cases.push(['no base, uneven 18/37 (k=5 repair)', t, 5]); }
  for (const [name, students, k, mode = 'repair'] of cases) {
    const an = cur.analyzeSheet({ students, relations: [], settings: set(k, mode) });
    const j = oracleJudge({ students, relations: [], k, mode });
    const hard = an.plan.problems.hard;
    log({ name: `analyze/${name}`, implHard: hard.length, implCodes: [...new Set(hard.map((p) => p.code ?? p.kind ?? p.type))].slice(0, 6), oracleHard: j.hard, oracleCodes: [...new Set(j.violations.map((x) => x.code))], MISSED: hard.length === 0 && j.hard > 0 });
  }
}
// ── H. 점수 지표: analyzeSheet plan.classes vs 오라클 ──
for (const [seed, kind] of SEEDS) {
  const S = synth(base.students, seed, kind);
  const an = cur.analyzeSheet({ students: S, relations: [], settings: { classCount: 5, mode: 'repair', scoreKind: 'score' } });
  const rows = oracleMetrics(S, 5);
  const diff = rows.filter((o) => { const c = an.plan.classes.find((x) => (x.classNo ?? x.no ?? x.id) === o.c); return !c || c.negSum !== o.neg || c.posSum !== o.pos || c.totalScore !== o.total; });
  log({ name: `metrics/${kind}`, mismatches: diff.map((d) => d.c), sample: an.plan.classes[0] && { negSum: an.plan.classes[0].negSum, posSum: an.plan.classes[0].posSum, totalScore: an.plan.classes[0].totalScore }, oracle0: { neg: rows[0].neg, pos: rows[0].pos, total: rows[0].total } });
}
console.log('DONE', out.length);
