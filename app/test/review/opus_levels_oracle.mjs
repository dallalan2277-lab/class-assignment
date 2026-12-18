// opus_levels_oracle.mjs — 06(옮기는 정도 3단계)·07(균형에서 더 볼 것) 독립 검증. 합성 자료만.
// 실행(app\): node test/review/opus_levels_oracle.mjs [part...]   part = levels | blocked | emph | repair | full | det
import os from 'node:os';
import path from 'node:path';
import { oracleJudge, assignBase, loadFrom, CUR_SRC, demoWithIds } from './opus_classcount_lib.mjs';
import { tolViolations, rangesOf, ilpMinMoves, synth2, mixingRange } from './opus_levels_lib.mjs';

const HEAD = path.join(os.tmpdir(), 'opus_lv_head', 'app', 'src');
const cur = await loadFrom(CUR_SRC);
const TL = Number(process.env.TL ?? 10000);
const parts = process.argv.slice(2);
const want = (p) => !parts.length || parts.includes(p);
const log = (o) => console.log(JSON.stringify(o));
const fails = [];
const check = (name, cond, info = {}) => { if (!cond) { fails.push(name); log({ FAIL: name, ...info }); } };

export async function run(impl, students, relations, k, { mode = 'repair', level, emphasis, seed, factory } = {}) {
  const sheet = { students, relations, settings: { classCount: k, mode, scoreKind: 'score' } };
  const opts = { workerFactory: factory ?? impl.factory, timeLimitMs: TL };
  if (seed != null) opts.seed = seed;
  if (level) opts.resizeLevel = level;
  if (emphasis) opts.emphasis = emphasis;
  const t0 = Date.now();
  let r;
  try { r = await impl.runAuto(sheet, opts); } catch (e) { r = { ok: false, status: 'THROW', message: String(e?.stack ?? e).slice(0, 300) }; }
  const ms = Date.now() - t0;
  const map = new Map(students.map((s) => [s.id, s.newClass]));
  const ncId = (id) => (r?.assignment && id in r.assignment ? r.assignment[id] : map.get(id));
  const nc = (s) => ncId(s.id);
  const out = { r, ms, nc, ncId };
  if (r.ok) {
    out.judge = oracleJudge({ students, relations, k, mode: 'full', newClassOf: ncId });
    out.moved = students.filter((s) => s.baseClass != null && nc(s) !== s.baseClass).length;
    out.ranges = rangesOf(students, k, nc);
    out.text = [r.message, ...(r.summary?.lines ?? []), ...(r.extraLines ?? []), JSON.stringify(r.summary ?? {})].join(' | ');
    out.claimsMin = /가장 적게 옮기는 방법임을 확인/.test(JSON.stringify(r));
    out.saysMaybe = /더 적게 옮기는 방법이 있을 수/.test(JSON.stringify(r));
  }
  return out;
}

const base = demoWithIds(cur.cells, 20261216);
const KINDS = [[11, 'uniform'], [22, 'skewNeg'], [33, 'extremes'], [55, 'mostlyZero'], [66, 'baseCorr'], [77, 'normalish'], [88, 'skewScore']];
const LV = ['minimum', 'compromise', 'balance'];

function subset(n, baseClasses, relations = []) {
  const ss = base.students.slice(0, n);
  const ids = new Set(ss.map((s) => s.id));
  return { students: assignBase(ss, baseClasses), relations: relations.filter((r) => r.members.every((m) => ids.has(m))) };
}

// ── 1. 세 단계: 필수·정원·단조성·폭·최소 주장 ──
async function levelCase(name, students, relations, k, emphasis) {
  const res = {};
  for (const lv of LV) res[lv] = await run(cur, students, relations, k, { level: lv, emphasis });
  const ilpMin = await ilpMinMoves(students, relations, k, { withTol: false });
  const ilpCmp = await ilpMinMoves(students, relations, k, { withTol: true, emphasis });
  const row = { name, ilpMin: ilpMin.minMoves ?? ilpMin.status, ilpCmp: ilpCmp.minMoves ?? ilpCmp.status };
  for (const lv of LV) {
    const x = res[lv];
    row[lv] = x.r.ok ? { moved: x.moved, hard: x.judge.hard, sizes: [Math.min(...Object.values(countBy(students, k, x.nc))), Math.max(...Object.values(countBy(students, k, x.nc)))], claimsMin: x.claimsMin, saysMaybe: x.saysMaybe, ms: x.ms, rg: x.ranges } : { status: x.r.status, msg: (x.r.message ?? '').slice(0, 100), diag: (x.r.diagnosis?.lines ?? []).slice(0, 3), ms: x.ms };
    if (x.r.ok) {
      check(`${name}/${lv}/hard0`, x.judge.hard === 0, { v: x.judge.violations.slice(0, 3) });
      if (x.claimsMin) {
        const ref = lv === 'minimum' ? ilpMin.minMoves : lv === 'compromise' ? ilpCmp.minMoves : null;
        if (ref != null) check(`${name}/${lv}/claimedMinIsMin`, x.moved === ref, { moved: x.moved, ilp: ref });
        if (lv === 'balance') check(`${name}/balance/claimsMin-only-if-forced`, x.moved === ilpMin.minMoves, { moved: x.moved, ilpMin: ilpMin.minMoves });
      } else check(`${name}/${lv}/notClaimed->saysMaybe`, x.saysMaybe, {});
      check(`${name}/${lv}/claimXorMaybe`, !(x.claimsMin && x.saysMaybe));
      if (lv === 'minimum' && ilpMin.minMoves != null) check(`${name}/minimum>=ilp`, x.moved >= ilpMin.minMoves, { moved: x.moved, ilp: ilpMin.minMoves });
      if (lv === 'compromise') {
        const tv = tolViolations(students, k, x.nc, emphasis, 'pop');
        const tvS = tolViolations(students, k, x.nc, emphasis, 'sample');
        row.compromiseTolViol = tv.length; row.compromiseTolViolSample = tvS.length;
        check(`${name}/compromise/withinTol(popSD)`, tv.length === 0, { tv: tv.slice(0, 4) });
        if (ilpCmp.minMoves != null) check(`${name}/compromise>=ilpCmp`, x.moved >= ilpCmp.minMoves, { moved: x.moved, ilp: ilpCmp.minMoves });
      }
    } else {
      if (lv === 'compromise' && ilpCmp.status === 'Optimal') check(`${name}/compromise/blockedButIlpFeasible`, false, { status: x.r.status, ilp: ilpCmp.minMoves });
      if (ilpMin.status === 'Optimal' && lv !== 'compromise') check(`${name}/${lv}/notOk`, false, { status: x.r.status, msg: x.r.message });
    }
  }
  const m = LV.map((lv) => (res[lv].r.ok ? res[lv].moved : null));
  if (m.every((v) => v != null)) check(`${name}/monotone min<=cmp<=bal`, m[0] <= m[1] && m[1] <= m[2], { m });
  log(row);
  return { res, row, ilpMin, ilpCmp };
}
function countBy(students, k, nc) { const o = {}; for (let c = 1; c <= k; c++) o[c] = 0; for (const s of students) { const c = nc(s); if (o[c] != null) o[c]++; } return o; }

const summaryRows = [];
if (want('levels')) {
  for (const [seed, kind] of KINDS) {
    const st = synth2(base.students, seed, kind);
    summaryRows.push((await levelCase(`5to7/${kind}`, st, base.relations, 7)).row);
  }
  for (const [seed, kind] of KINDS.slice(0, 5)) {
    const st7 = assignBase(synth2(base.students, seed, kind), [1, 2, 3, 4, 5, 6, 7]);
    const st = synth2(st7, seed, kind); // baseCorr 은 새 기초 반 기준으로 다시
    const rel = base.relations.map((r) => (r.type === 'fixed' ? { ...r, classNo: 2 } : r));
    summaryRows.push((await levelCase(`7to5/${kind}`, st, rel, 5)).row);
  }
  for (const [seed, kind] of [[12, 'uniform'], [13, 'extremes'], [14, 'baseCorr']]) {
    const sub = subset(97, [1, 2, 3, 4, 5, 6], base.relations);
    summaryRows.push((await levelCase(`97:6to4/${kind}`, synth2(sub.students, seed, kind), sub.relations, 4)).row);
  }
  for (const [seed, kind] of [[15, 'uniform'], [16, 'skewNeg'], [17, 'baseCorr']]) {
    const sub = subset(31, [1, 2, 3, 4]);
    const st = synth2(sub.students, seed, kind);
    const rel = [{ id: 'q1', type: 'must_together', members: [st[0].id, st[5].id] }, { id: 'q2', type: 'must_separate', members: [st[1].id, st[2].id] }];
    summaryRows.push((await levelCase(`31:4to9/${kind}`, st, rel, 9)).row);
  }
  // 97명 5→7, 136명 6→4 도
  { const sub = subset(97, [1, 2, 3, 4, 5]); summaryRows.push((await levelCase(`97:5to7/normalish`, synth2(sub.students, 18, 'normalish'), [], 7)).row); }
  { const st = assignBase(synth2(base.students, 19, 'uniform'), [1, 2, 3, 4, 5, 6]); summaryRows.push((await levelCase(`136:6to4/uniform`, st, [], 4)).row); }
}

// ── 2. 폭 안에 해가 없는 자료 ──
if (want('blocked')) {
  // (a) -3 학생 여럿이 필수 동반으로 묶임 → -3 인원 폭(±1) 넘음
  {
    const st = synth2(base.students, 21, 'uniform').map((s) => ({ ...s }));
    const m3 = st.filter((s) => s.grade === -3).slice(0, 6);
    const rel = [...base.relations, { id: 'tog-m3', type: 'must_together', members: m3.map((s) => s.id) }];
    await levelCase('blocked/m3-together6', st, rel, 7);
  }
  // (b) 성적 극단 치우침: 5명만 매우 높고 나머지 같은 값 → 평균 ±10%σ 를 못 맞춤
  {
    const st = synth2(base.students, 23, 'uniform').map((s, i) => ({ ...s, score: i < 3 ? 1000 : 100 }));
    await levelCase('blocked/score-3outliers', st, base.relations, 7);
  }
  // (c) 지도 부담 강하게: -3 인원 0 폭인데 -3 인원이 k 로 안 나눠떨어짐은 괜찮음(내림~올림). 동반 2명(-3)이면 막힘?
  {
    const st = synth2(base.students, 24, 'uniform');
    const m3 = st.filter((s) => s.grade === -3).slice(0, 2);
    // -3 인원을 7의 배수로 맞춰 내림=올림이 되게
    let cnt = st.filter((s) => s.grade === -3).length;
    const st2 = st.map((s) => ({ ...s }));
    for (const s of st2) { if (cnt % 7 === 0) break; if (s.grade === -3 && !m3.some((x) => x.id === s.id)) { s.grade = -2; cnt--; } }
    const rel = [...base.relations, { id: 'tog2', type: 'must_together', members: m3.map((s) => s.id) }];
    await levelCase('blocked/burdenStrong-m3pair', st2, rel, 7, { burden: 'strong' });
    await levelCase('blocked/burdenNormal-m3pair', st2, rel, 7, {});
  }
  // (d) 필수 자체가 불가능: 동반 21명(정원 20)
  {
    const st = synth2(base.students, 25, 'uniform');
    const rel = [{ id: 'big', type: 'must_together', members: st.slice(0, 21).map((s) => s.id) }];
    for (const lv of LV) { const x = await run(cur, st, rel, 7, { level: lv }); log({ name: `infeasible/together21/${lv}`, status: x.r.status }); check(`infeasible/together21/${lv}`, x.r.status === 'INFEASIBLE', { status: x.r.status }); }
  }
}

// ── 3. 균형 선택 ──
const EMPH_LEVELS = { academic: ['off', 'weak', 'normal', 'strong'], burden: ['weak', 'normal', 'strong'], mixing: ['weak', 'normal', 'strong'] };
const sameAssign = (students, a, b) => students.every((s) => a.nc(s) === b.nc(s));
if (want('emph')) {
  // (a) 모두 보통 = 옵션 없음
  for (const [seed, kind] of [[31, 'uniform'], [32, 'skewNeg']]) {
    const st = synth2(base.students, seed, kind);
    const N = { academic: 'normal', burden: 'normal', mixing: 'normal' };
    { const a = await run(cur, st, base.relations, 5, { mode: 'full' }); const b = await run(cur, st, base.relations, 5, { mode: 'full', emphasis: N }); check(`emph/allNormal=none/full/${kind}`, a.r.ok && b.r.ok && sameAssign(st, a, b)); }
    for (const lv of LV) { const a = await run(cur, st, base.relations, 7, { level: lv }); const b = await run(cur, st, base.relations, 7, { level: lv, emphasis: N }); check(`emph/allNormal=none/${lv}/${kind}`, a.r.ok && b.r.ok && sameAssign(st, a, b)); }
  }
  // (b) 성적 안 봄: 성적만 다른 두 자료
  for (const [seed, kind] of [[34, 'uniform'], [35, 'extremes']]) {
    const st = synth2(base.students, seed, kind);
    const st2 = synth2(base.students, seed + 1000, kind).map((s, i) => ({ ...st[i], score: s.score }));
    const st3 = st.map((s, i) => ({ ...s, score: 1000 - s.score }));
    const off = { academic: 'off' };
    const cases = [['full', 5, null], ...LV.map((lv) => ['repair', 7, lv])];
    for (const [mode, k, lv] of cases) {
      const a = await run(cur, st, base.relations, k, { mode, level: lv, emphasis: off });
      const b = await run(cur, st2, base.relations, k, { mode, level: lv, emphasis: off });
      const c = await run(cur, st3, base.relations, k, { mode, level: lv, emphasis: off });
      const okAll = a.r.ok && b.r.ok && c.r.ok;
      log({ name: `emph/acadOff/${mode}/${lv}/${kind}`, ok: [a.r.status, b.r.status, c.r.status], same12: okAll && sameAssign(st, a, b), same13: okAll && sameAssign(st, a, c) });
      check(`emph/acadOff-sameAssign/${mode}/${lv}/${kind}`, okAll && sameAssign(st, a, b) && sameAssign(st, a, c));
    }
  }
  // (c) 단조성: 강하게 ≤ 보통 ≤ 약하게 (해당 지표)
  const metricOf = { academic: (rg) => rg.mean, burden: (rg) => rg.neg + rg.m3 / 100, mixing: (rg) => rg.mixing };
  const monoRows = [];
  const datasets = [
    ['136/full5/n40', synth2(base.students, 40, 'normalish'), base.relations, 5, 'full', null],
    ['136/full6/skewNeg41', synth2(base.students, 41, 'skewNeg'), base.relations, 6, 'full', null],
    ['97/full4/extremes42', synth2(subset(97, [1, 2, 3, 4, 5]).students, 42, 'extremes'), [], 4, 'full', null],
    ['136/5to7-balance/uniform43', synth2(base.students, 43, 'uniform'), base.relations, 7, 'repair', 'balance'],
    ['136/5to7-compromise/baseCorr44', synth2(base.students, 44, 'baseCorr'), base.relations, 7, 'repair', 'compromise'],
    ['136/5to7-minimum/normalish45', synth2(base.students, 45, 'normalish'), base.relations, 7, 'repair', 'minimum'],
  ];
  for (const [dn, st, rel, k, mode, lv] of datasets) {
    for (const [item, vals] of Object.entries(EMPH_LEVELS)) {
      const row = { name: `mono/${dn}/${item}` };
      for (const v of vals) {
        const x = await run(cur, st, rel, k, { mode, level: lv, emphasis: { [item]: v } });
        row[v] = x.r.ok ? { mean: x.ranges.mean, neg: x.ranges.neg, m3: x.ranges.m3, mixing: x.ranges.mixing, moved: x.moved, total: x.ranges.total, ms: x.ms } : x.r.status;
      }
      const seq = ['strong', 'normal', 'weak'].map((v) => (typeof row[v] === 'object' ? metricOf[item]({ ...row[v] }) : null));
      row.seq = seq;
      row.monotone = seq.every((v) => v != null) ? seq[0] <= seq[1] + 1e-9 && seq[1] <= seq[2] + 1e-9 : 'n/a';
      if (row.monotone === false) row.REVERSED = true;
      monoRows.push(row); log(row);
    }
  }
}

// ── 4. 같은 학급 수 보정: 옵션을 줘도 결과 같음, HEAD 와 같음 ──
if (want('repair')) {
  const head = await loadFrom(HEAD);
  for (const [seed, kind] of [[51, 'uniform'], [52, 'skewNeg'], [53, 'extremes']]) {
    const st = synth2(base.students, seed, kind);
    const h = await run(head, st, base.relations, 5, {});
    const a = await run(cur, st, base.relations, 5, {});
    const b = await run(cur, st, base.relations, 5, { emphasis: { academic: 'strong', burden: 'weak', mixing: 'strong' }, level: 'balance' });
    const c = await run(cur, st, base.relations, 5, { emphasis: { academic: 'off', burden: 'strong', mixing: 'weak' }, level: 'minimum' });
    const all = [h, a, b, c].every((x) => x.r.ok);
    log({ name: `repair5/${kind}`, st: [h, a, b, c].map((x) => x.r.status), moved: [h, a, b, c].map((x) => x.r.summary?.movedCount), sameHead: all && sameAssign(st, h, a), sameB: all && sameAssign(st, a, b), sameC: all && sameAssign(st, a, c) });
    check(`repair5/${kind}/sameAsHEAD+options`, all && sameAssign(st, h, a) && sameAssign(st, a, b) && sameAssign(st, a, c));
  }
}

// ── 5. 전체 자동: HEAD 대비 품질·시간 ──
if (want('full')) {
  const head = await loadFrom(HEAD);
  for (const [seed, kind, k] of [[61, 'uniform', 5], [62, 'skewNeg', 5], [63, 'extremes', 6], [64, 'normalish', 7], [65, 'mostlyZero', 5]]) {
    const st = synth2(base.students, seed, kind);
    const h = await run(head, st, base.relations, k, { mode: 'full' });
    const a = await run(cur, st, base.relations, k, { mode: 'full' });
    log({ name: `full/${kind}/k${k}`, head: h.r.ok ? { ms: h.ms, rg: h.ranges } : h.r.status, cur: a.r.ok ? { ms: a.ms, rg: a.ranges, hard: a.judge.hard } : a.r.status });
    check(`full/${kind}/time<10s`, a.ms < 10000, { ms: a.ms });
  }
}

// ── 6. 결정성·반영 뒤 재실행 ──
if (want('det')) {
  for (const [lv, em] of [['minimum', {}], ['compromise', {}], ['balance', {}], ['compromise', { academic: 'strong', burden: 'weak', mixing: 'strong' }], ['balance', { academic: 'off', burden: 'strong' }]]) {
    const st = synth2(base.students, 71, 'normalish');
    const a = await run(cur, st, base.relations, 7, { level: lv, emphasis: em });
    const b = await run(cur, st, base.relations, 7, { level: lv, emphasis: em });
    const same = a.r.ok && b.r.ok && sameAssign(st, a, b);
    const applied = st.map((s) => ({ ...s, newClass: a.nc(s) }));
    const c = await run(cur, applied, base.relations, 7, { level: lv, emphasis: em });
    log({ name: `det/${lv}/${JSON.stringify(em)}`, same, rerunStatus: c.r.status, rerunChanges: c.r.ok ? c.r.changes.length : null });
    check(`det/${lv}/${JSON.stringify(em)}/same`, same);
    check(`det/${lv}/${JSON.stringify(em)}/rerun0`, c.r.ok && c.r.changes.length === 0, { st: c.r.status, n: c.r.changes?.length });
  }
}

log({ DONE: true, fails });
