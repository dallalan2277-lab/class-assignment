// opus_levels_extra.mjs — 균형 선택별 절충 폭, 막힘 안내, 가짜 Worker(VERIFY_FAILED), 문장에 민감 정보 없음. 합성 자료만.
// 실행(app\): OPUS_HIGHS=1 node test/review/opus_levels_extra.mjs
import { oracleJudge, loadFrom, CUR_SRC, demoWithIds, assignBase } from './opus_classcount_lib.mjs';
import { tolViolations, ilpMinMoves, synth2, rangesOf } from './opus_levels_lib.mjs';
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';

const cur = await loadFrom(CUR_SRC);
const log = (o) => console.log(JSON.stringify(o));
const fails = [];
const check = (name, cond, info = {}) => { log({ name, pass: !!cond, ...info }); if (!cond) fails.push(name); };
const base = demoWithIds(cur.cells, 20261216);

async function run(students, relations, k, opts = {}, factory = cur.factory) {
  const sheet = { students, relations, settings: { classCount: k, mode: opts.mode ?? 'repair', scoreKind: opts.scoreKind ?? 'score' } };
  const o = { workerFactory: factory, timeLimitMs: 10000 };
  if (opts.level) o.resizeLevel = opts.level;
  if (opts.emphasis) o.emphasis = opts.emphasis;
  const r = await cur.runAuto(sheet, o);
  const map = new Map(students.map((s) => [s.id, s.newClass]));
  const nc = (s) => (r.assignment && s.id in r.assignment ? r.assignment[s.id] : map.get(s.id));
  return { r, nc };
}

// ── 1. 균형 선택별 절충 폭(07 §2 표) + 독립 최소값 일치 ──
const EMS = [{ academic: 'weak' }, { academic: 'strong' }, { academic: 'off' }, { burden: 'weak' }, { burden: 'strong' }, { academic: 'strong', burden: 'strong', mixing: 'weak' }, { mixing: 'strong' }];
for (const [seed, kind, k] of [[101, 'uniform', 7], [102, 'baseCorr', 7], [103, 'skewNeg', 7], [104, 'extremes', 7]]) {
  const st = synth2(base.students, seed, kind);
  for (const em of EMS) {
    const { r, nc } = await run(st, base.relations, k, { level: 'compromise', emphasis: em });
    const ilp = await ilpMinMoves(st, base.relations, k, { withTol: true, emphasis: em });
    const name = `tol/${kind}/${JSON.stringify(em)}`;
    if (!r.ok) { check(name, r.status === 'BLOCKED_BY_CRITERIA' && ilp.status === 'Infeasible', { status: r.status, ilp: ilp.status, diag: r.diagnosis?.lines }); continue; }
    const moved = st.filter((s) => nc(s) !== s.baseClass).length;
    const tv = tolViolations(st, k, nc, em);
    const hard = oracleJudge({ students: st, relations: base.relations, k, mode: 'full', newClassOf: (id) => nc({ id }) }).hard;
    const claims = /가장 적게 옮기는 방법임을 확인/.test(JSON.stringify(r));
    check(name, tv.length === 0 && hard === 0 && (!claims || moved === ilp.minMoves) && moved >= (ilp.minMoves ?? 0), { moved, ilp: ilp.minMoves ?? ilp.status, claims, tv: tv.slice(0, 3) });
  }
}
// rank 종류(석차)도 같은 평균 폭
{
  const st = synth2(base.students, 105, 'baseCorr').map((s, i) => ({ ...s, score: ((i * 53) % 136) + 1 }));
  const { r, nc } = await run(st, base.relations, 7, { level: 'compromise', scoreKind: 'rank' });
  const ilp = await ilpMinMoves(st, base.relations, 7, { withTol: true });
  check('tol/rank/baseCorr', r.ok && tolViolations(st, 7, nc).length === 0 && st.filter((s) => nc(s) !== s.baseClass).length === ilp.minMoves, { status: r.status, ilp: ilp.minMoves });
}

// ── 2. 막힘: 강하게일 때만 막히는 자료, 안내 문구 ──
{
  // -3 인원을 정확히 7명으로(반마다 1명), 그 가운데 2명을 꼭 같은 반 → 강하게(0명 폭)는 불가, 보통(±1)은 가능
  const st = synth2(base.students, 111, 'uniform').map((s) => ({ ...s }));
  let m3 = st.filter((s) => s.grade === -3);
  for (const s of m3.slice(7)) s.grade = -2;
  m3 = st.filter((s) => s.grade === -3);
  const rel = [...base.relations.filter((r) => !r.members.some((m) => m3.some((x) => x.id === m))), { id: 'pair', type: 'must_together', members: [m3[0].id, m3[1].id] }];
  const strong = await run(st, rel, 7, { level: 'compromise', emphasis: { burden: 'strong' } });
  const normal = await run(st, rel, 7, { level: 'compromise' });
  const ilpS = await ilpMinMoves(st, rel, 7, { withTol: true, emphasis: { burden: 'strong' } });
  const txt = JSON.stringify([strong.r.message, strong.r.diagnosis]);
  check('blocked/burdenStrong-only', strong.r.status === 'BLOCKED_BY_CRITERIA' && ilpS.status === 'Infeasible' && normal.r.ok, { s: strong.r.status, n: normal.r.status, ilpS: ilpS.status, txt });
  check('blocked/burdenStrong-hint-mentions-보통', /보통/.test(txt) && /-3 등급 인원/.test(txt), { txt });
  check('blocked/no-assignment-on-blocked', !strong.r.assignment && !strong.r.changes, {});
  for (const lv of ['minimum', 'balance']) { const x = await run(st, rel, 7, { level: lv, emphasis: { burden: 'strong' } }); check(`blocked/burdenStrong/${lv}-still-ok`, x.r.ok, { s: x.r.status }); }
}
{
  // 성적 강하게(±5%σ)만 막히는 자료 찾기: 몇몇 극단 성적
  const st = synth2(base.students, 112, 'uniform').map((s, i) => ({ ...s, score: i < 6 ? 1000 : 300 + (i % 40) }));
  const res = {};
  for (const a of ['off', 'weak', 'normal', 'strong']) {
    const x = await run(st, base.relations, 7, { level: 'compromise', emphasis: { academic: a } });
    const ilp = await ilpMinMoves(st, base.relations, 7, { withTol: true, emphasis: { academic: a } });
    res[a] = { st: x.r.status, ilp: ilp.minMoves ?? ilp.status, moved: x.r.ok ? st.filter((s) => x.nc(s) !== s.baseClass).length : null, diag: x.r.diagnosis?.lines, msg: x.r.ok ? undefined : x.r.message };
    const agree = x.r.ok ? res[a].moved === ilp.minMoves || !/가장 적게 옮기는 방법임을 확인/.test(JSON.stringify(x.r)) : (x.r.status === 'BLOCKED_BY_CRITERIA') === (ilp.status === 'Infeasible');
    check(`blocked/acad-${a}-agrees-ilp`, agree, res[a]);
  }
}

// ── 3. 가짜 Worker: 폭을 어긴 결과·빈 반 결과 → VERIFY_FAILED ──
function fakeFactory(mutate) {
  return () => {
    const w = { terminated: false, terminate() { this.terminated = true; } };
    const post = (data) => {
      if (w.terminated) return;
      if (data?.type === 'RESULT' && data.result?.candidates?.[0]) data = { ...data, result: mutate(structuredClone(data.result)) };
      w.onmessage?.({ data });
    };
    const handle = createEngineHandler(post, { loadHighs: process.env.OPUS_HIGHS === '1' });
    w.postMessage = (msg) => handle(msg);
    queueMicrotask(() => post({ type: 'READY' }));
    return w;
  };
}
{
  const st = synth2(base.students, 121, 'uniform');
  // (a) 폭 위반: 같은 반 안 정원은 지키되 남학생을 한 반에 몰리게 맞교환
  const breakTol = (res) => {
    const a = res.candidates[0].assignment;
    const male = (id) => st.find((s) => s.id === id)?.gender === '남';
    const inC = (c, m) => Object.keys(a).filter((id) => a[id] === c && male(id) === m);
    // 1반 여학생 4명 ↔ 2반 남학생 4명 (필수 관계 학생은 피함)
    const relIds = new Set(base.relations.flatMap((r) => r.members));
    const f1 = inC('N1', false).filter((id) => !relIds.has(id)).slice(0, 4), m2 = inC('N2', true).filter((id) => !relIds.has(id)).slice(0, 4);
    f1.forEach((id) => { a[id] = 'N2'; }); m2.forEach((id) => { a[id] = 'N1'; });
    return res;
  };
  const x = await run(st, base.relations, 7, { level: 'compromise' }, fakeFactory(breakTol));
  check('fake/compromise-tol-broken->VERIFY_FAILED', x.r.status === 'VERIFY_FAILED', { status: x.r.status, lines: x.r.diagnosis?.lines?.slice(0, 2) });
  // 같은 폭 위반을 균형 먼저·가장 적게에 주면 폭 검사 없음(필수만) → ok 여야 정상
  const y = await run(st, base.relations, 7, { level: 'minimum' }, fakeFactory(breakTol));
  log({ name: 'fake/minimum-tol-broken (info: 폭 검사 대상 아님)', status: y.r.status });
  // (b) 빈 반: 7반 학생을 모두 1반으로
  const emptyC = (res) => { const a = res.candidates[0].assignment; for (const id in a) if (a[id] === 'N7') a[id] = 'N1'; return res; };
  for (const lv of ['minimum', 'compromise', 'balance']) {
    const z = await run(st, base.relations, 7, { level: lv }, fakeFactory(emptyC));
    check(`fake/${lv}-emptyClass->VERIFY_FAILED`, z.r.status === 'VERIFY_FAILED', { status: z.r.status, lines: z.r.diagnosis?.lines?.slice(0, 2) });
  }
  // (c) 균형 선택 강하게일 때 폭(±2점)만 어긴 결과: 음의 합계를 ±3 은 지키지만 ±2 는 어기게 — 독립 검증기가 바뀐 폭을 쓰는지
  const tightBreak = (res) => {
    const a = res.candidates[0].assignment;
    const relIds = new Set(base.relations.flatMap((r) => r.members));
    const g = (id) => st.find((s) => s.id === id).grade;
    const gen = (id) => st.find((s) => s.id === id).gender;
    // 1반의 0등급 학생 ↔ 2반의 -3 학생(같은 성별) 한 쌍
    for (const u of Object.keys(a).filter((id) => a[id] === 'N1' && g(id) === 0 && !relIds.has(id))) {
      const v = Object.keys(a).find((id) => a[id] === 'N2' && g(id) === -3 && gen(id) === gen(u) && !relIds.has(id));
      if (v) { a[u] = 'N2'; a[v] = 'N1'; break; }
    }
    return res;
  };
  const em = { burden: 'strong' };
  const t = await run(st, base.relations, 7, { level: 'compromise', emphasis: em }, fakeFactory(tightBreak));
  const viol = t.r.ok ? tolViolations(st, 7, t.nc, em) : null;
  check('fake/burdenStrong-tight-break', t.r.status === 'VERIFY_FAILED' || (t.r.ok && viol.length === 0), { status: t.r.status, viol: viol?.slice(0, 3), lines: t.r.diagnosis?.lines?.slice(0, 2) });
}

// ── 4. 문장에 등급·성적·메모 없음 ──
{
  const st = synth2(base.students, 131, 'uniform').map((s) => ({ ...s, memo: '비밀메모XYZ', score: 777.7 }));
  const texts = [];
  for (const lv of ['minimum', 'compromise', 'balance']) {
    const x = await run(st, base.relations, 7, { level: lv, emphasis: { academic: 'strong', burden: 'strong' } });
    texts.push(JSON.stringify({ m: x.r.message, l: x.r.summary?.lines, d: x.r.diagnosis, e: x.r.extraLines, h: x.r.headline, t: x.r.text }));
  }
  const all = texts.join(' ');
  check('text/no-memo-score', !/비밀메모XYZ|777\.7/.test(all) && !/[-+]?[0-3]\s*등급(?! 인원)/.test(all.replace(/-3 등급 인원|\+3 등급 인원/g, '')), { sample: all.slice(0, 300) });
}

log({ DONE: true, fails });
