// opus_classcount_extra.mjs — 보강 확인(합성 자료만): 가짜 엔진 결과 → VERIFY_FAILED, 최소 이동 계산, 시간 의존 결정성,
// 추가 불가능 조건, 미배정이 있는 표의 판정, 적게 옮기는 대안과 균형 비교.
import {
  oracleJudge, oracleMetrics, ranges, synth, assignBase, loadFrom, CUR_SRC, demoWithIds, prng, minForcedMoves,
} from './opus_classcount_lib.mjs';

const cur = await loadFrom(CUR_SRC);
const log = (o) => console.log(JSON.stringify(o));
const base = demoWithIds(cur.cells, 20261216);
const S136 = synth(base.students, 11, 'uniform');
const settings = (k, mode = 'repair') => ({ classCount: k, mode, scoreKind: 'score' });

// ── 1. 가짜 Worker: 엔진이 이상한 결과를 돌려줄 때 ──
function lyingFactory(make) {
  return () => {
    const w = { terminated: false, terminate() { this.terminated = true; } };
    const post = (data) => { if (!w.terminated) w.onmessage?.({ data }); };
    w.postMessage = (msg) => queueMicrotask(() => post({ type: 'RESULT', requestId: msg.requestId, result: make(msg) }));
    queueMicrotask(() => post({ type: 'READY' }));
    return w;
  };
}
const ids = S136.map((s) => s.id);
const evenly = (k) => Object.fromEntries(ids.map((id, i) => [id, `N${(i % k) + 1}`]));
const fakes = {
  'empty class7 (5->7)': () => Object.fromEntries(ids.map((id, i) => [id, `N${(i % 6) + 1}`])),
  'outside id (5->7)': () => ({ ...evenly(7), ghost: 'N1' }),
  'missing one (5->7)': () => { const a = evenly(7); delete a[ids[0]]; return a; },
  'class 8 (5->7)': () => { const a = evenly(7); a[ids[0]] = 'N8'; return a; },
  'over cap 21 (5->7)': () => { const a = evenly(7); for (let i = 0; i < 136 && Object.values(a).filter((c) => c === 'N1').length < 21; i++) if (a[ids[i]] !== 'N1') { a[ids[i]] = 'N1'; } return a; },
  'bad class id "7" (5->7)': () => { const a = evenly(7); a[ids[0]] = 7; return a; },
};
for (const [name, make] of Object.entries(fakes)) {
  const r = await cur.runAuto({ students: S136, relations: [], settings: settings(7) }, {
    workerFactory: lyingFactory(() => ({ status: 'FEASIBLE', candidates: [{ assignment: make() }] })), timeLimitMs: 1000,
  });
  log({ name: `fake/${name}`, status: r.status, lines: (r.diagnosis?.lines ?? []).slice(0, 2) });
}
// 보정(학급 수 같음) 경로에서도
{
  const make = () => Object.fromEntries(ids.map((id, i) => [id, `N${(i % 4) + 1}`]));
  const r = await cur.runAuto({ students: S136, relations: base.relations, settings: settings(5) }, {
    workerFactory: lyingFactory(() => ({ status: 'REPAIRED', assignment: make(), movedCount: 30 })), timeLimitMs: 1000,
  });
  log({ name: 'fake/repair empty class5', status: r.status, lines: (r.diagnosis?.lines ?? []).slice(0, 2) });
}

// ── 2. 최소 이동 수: 구현의 resize.minimumMoves vs 오라클(무작위 기초 크기) ──
{
  const rnd = prng(5);
  let checked = 0; const bad = [];
  for (let t = 0; t < 400; t++) {
    const n = 10 + Math.floor(rnd() * 140), k = 2 + Math.floor(rnd() * 9);
    if (n < k) continue;
    const used = 1 + Math.floor(rnd() * 10);
    const studs = Array.from({ length: n }, (_, i) => ({
      id: `m${i}`, prevClass: 1, number: (i % 99) + 1, name: `가상${i}`, gender: i % 2 ? '여' : '남', score: 500, grade: 0, note: '',
      baseClass: 1 + Math.floor(Math.pow(rnd(), 1.5) * used), newClass: null,
    }));
    const an = cur.analyzeSheet({ students: studs, relations: [], settings: settings(k) });
    const impl = an.plan.resize?.minimumMoves;
    const want = minForcedMoves(studs, k);
    const mism = new Set(studs.map((s) => s.baseClass));
    const isMismatch = !(mism.size === k && [...mism].every((c) => c <= k));
    if (!isMismatch) { if (an.plan.resize) bad.push({ n, k, note: 'resize but matched' }); continue; }
    checked++;
    if (impl !== want) bad.push({ n, k, sizes: [...Array(Math.max(...mism))].map((_, c) => studs.filter((s) => s.baseClass === c + 1).length), impl, want });
  }
  log({ name: 'minimumMoves/random', checked, wrong: bad.length, examples: bad.slice(0, 4) });
}

// ── 3. 시간 제한이 짧을 때 같은 입력 같은 결과인가 ──
for (const tl of [150, 400, 1500, 10000]) {
  const got = [];
  for (let rep = 0; rep < 2; rep++) {
    const r = await cur.runAuto({ students: S136, relations: base.relations, settings: settings(7) }, { workerFactory: cur.factory, timeLimitMs: tl });
    got.push(r.ok ? JSON.stringify(r.assignment) : r.status);
  }
  log({ name: `determinism/TL=${tl}`, same: got[0] === got[1], h: got.map((g) => g.length) });
}
{
  const a = await cur.runAuto({ students: S136, relations: base.relations, settings: settings(7) }, { workerFactory: cur.factory, timeLimitMs: 150 });
  const b = await cur.runAuto({ students: S136, relations: base.relations, settings: settings(7) }, { workerFactory: cur.factory, timeLimitMs: 10000 });
  log({ name: 'determinism/TL150-vs-TL10000', same: JSON.stringify(a.assignment) === JSON.stringify(b.assignment) });
}

// ── 4. 추가 불가능 조건 ──
{
  const s20 = assignBase(synth(base.students.slice(0, 20), 22, 'uniform'), [1, 2, 3, 4, 5]);
  const tog6 = { id: 'x1', type: 'must_together', members: s20.slice(0, 6).map((s) => s.id), note: '' };
  const r = await cur.runAuto({ students: s20, relations: [tog6], settings: settings(4) }, { workerFactory: cur.factory, timeLimitMs: 2000 });
  log({ name: 'infeasible/together6 > cap5 (5->4 resize)', status: r.status, lines: (r.diagnosis?.lines ?? []).slice(0, 1).map((l) => l.slice(0, 90)) });
  const fix31 = S136.slice(0, 31).map((s, i) => ({ id: `g${i}`, type: 'fixed', members: [s.id], classNo: 1, note: '' }));
  const r2 = await cur.runAuto({ students: S136, relations: fix31, settings: settings(5) }, { workerFactory: cur.factory, timeLimitMs: 2000 });
  log({ name: 'infeasible/31 fixed in 1 (5->5, max 30)', status: r2.status, lines: (r2.diagnosis?.lines ?? []).slice(0, 1).map((l) => l.slice(0, 90)) });
  const tri = { id: 'x3', type: 'must_together', members: S136.slice(0, 3).map((s) => s.id), note: '' };
  const sep = [{ id: 'x4', type: 'must_separate', members: [S136[0].id, S136[2].id], note: '' }];
  const r3 = await cur.runAuto({ students: S136, relations: [tri, ...sep], settings: settings(7) }, { workerFactory: cur.factory, timeLimitMs: 2000 });
  log({ name: 'infeasible/together+separate same pair (5->7)', status: r3.status, lines: (r3.diagnosis?.lines ?? []).slice(0, 1).map((l) => l.slice(0, 90)) });
}

// ── 5. 미배정이 섞인 표 판정(원래 버그의 변형) ──
{
  const t = S136.map((s) => ({ ...s }));
  t[0].newClass = null; // 1~5반만 쓰고 한 명 비움, 목표 7
  const an = cur.analyzeSheet({ students: t, relations: [], settings: settings(7) });
  log({ name: 'partial/k7 newClass1..5 + 1 blank', hard: an.plan.problems.hard.length, assigned: an.plan.assigned, total: an.total, plan_ok_shown: an.plan.assigned > 0 && an.plan.problems.hard.length === 0, sizes: an.plan.classes.map((c) => c.size), oracle: oracleJudge({ students: t, k: 7 }).violations.map((v) => v.code).filter((c, i, a) => a.indexOf(c) === i) });
  const t2 = S136.map((s) => ({ ...s, newClass: s.newClass === 5 ? null : s.newClass }));
  const an2 = cur.analyzeSheet({ students: t2, relations: [], settings: settings(5) });
  log({ name: 'partial/k5 class5 all blank', hard: an2.plan.problems.hard.length, plan_ok_shown: an2.plan.assigned > 0 && an2.plan.problems.hard.length === 0 });
}

// ── 6. 적게 옮기는 대안(오라클 쪽 간단한 지역 탐색) vs runAuto: 관계 없음, 5→7 ──
function lowMove(students, k, seed) {
  const n = students.length, lo = Math.floor(n / k), hi = Math.ceil(n / k), nHi = n - lo * k;
  const baseCls = [...new Set(students.map((s) => s.baseClass))].sort((a, b) => a - b);
  const bySize = baseCls.map((c) => [c, students.filter((s) => s.baseClass === c).length]).sort((a, b) => b[1] - a[1]);
  // 기초 반 c 는 새 c 반(1..k 안일 때)에 남고, 정원 넘는 학생만 빈 새 반으로 옮긴다.
  const capOf = {}; let hiLeft = nHi;
  for (const [c] of bySize) if (c <= k) { capOf[c] = hiLeft > 0 ? hi : lo; if (hiLeft > 0) hiLeft--; }
  for (let c = 1; c <= k; c++) if (capOf[c] == null) { capOf[c] = hiLeft > 0 ? hi : lo; if (hiLeft > 0) hiLeft--; }
  const rnd = prng(seed);
  const cls = new Map();
  const movers = [];
  for (const c of baseCls) {
    const mem = students.filter((s) => s.baseClass === c).map((s) => s.id).sort(() => rnd() - 0.5);
    const keep = c <= k ? capOf[c] : 0;
    mem.forEach((id, i) => { if (i < keep) cls.set(id, c); else movers.push(id); });
  }
  const need = []; for (let c = 1; c <= k; c++) { const have = [...cls.values()].filter((x) => x === c).length; for (let i = have; i < capOf[c]; i++) need.push(c); }
  movers.forEach((id, i) => cls.set(id, need[i]));
  const byId = new Map(students.map((s) => [s.id, s]));
  const nc = (id) => cls.get(id);
  const scoreOf = () => {
    const rows = oracleMetrics(students, k, nc); const R = ranges(rows);
    return 4 * R.male + 4 * R.female + 2 * R.neg + 2 * R.pos + 2 * R.total + 3 * R.m3 + 3 * R.p3 + R.scoreMean / 5
      + rows.reduce((a, r) => a + Math.abs(r.male - rows.reduce((x, y) => x + y.male, 0) / k), 0) * 0.3;
  };
  let cost = scoreOf();
  const all = students.map((s) => s.id);
  for (let it = 0; it < 20000; it++) {
    // 옮기는 학생 수를 늘리지 않는 맞교환: (머무는 학생 ↔ 같은 기초 반에서 나간 학생) 또는 (나간 두 학생 목적지 교환)
    const a = all[Math.floor(rnd() * all.length)], b = all[Math.floor(rnd() * all.length)];
    const sa = byId.get(a), sb = byId.get(b);
    const ca = cls.get(a), cb = cls.get(b);
    if (ca === cb) continue;
    const movedBefore = Number(ca !== sa.baseClass) + Number(cb !== sb.baseClass);
    const movedAfter = Number(cb !== sa.baseClass) + Number(ca !== sb.baseClass);
    if (movedAfter > movedBefore) continue;
    cls.set(a, cb); cls.set(b, ca);
    const c2 = scoreOf();
    if (c2 <= cost) cost = c2; else { cls.set(a, ca); cls.set(b, cb); }
  }
  return nc;
}
for (const [seed, kind] of [[11, 'uniform'], [22, 'skewNeg'], [33, 'extremes'], [55, 'mostlyZero']]) {
  const S = synth(base.students, seed, kind);
  const r = await cur.runAuto({ students: S, relations: [], settings: settings(7) }, { workerFactory: cur.factory, timeLimitMs: 4000 });
  const ncA = (id) => r.assignment[id];
  const ncL = lowMove(S, 7, seed);
  const jA = oracleJudge({ students: S, k: 7, newClassOf: ncA }), jL = oracleJudge({ students: S, k: 7, newClassOf: ncL });
  const mv = (nc) => S.filter((s) => nc(s.id) !== s.baseClass).length;
  log({ name: `lowmove/${kind}`, engine: { moved: mv(ncA), hard: jA.hard, R: ranges(oracleMetrics(S, 7, ncA)) }, lowMove: { moved: mv(ncL), hard: jL.hard, R: ranges(oracleMetrics(S, 7, ncL)) }, forcedMin: minForcedMoves(S, 7) });
}
console.log('DONE');
