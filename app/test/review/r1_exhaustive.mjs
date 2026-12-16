// R1 검수 4절 1·2·4: 무작위 소규모 자료의 전수 계산과 엔진(JS 단독·HiGHS)·내부 HiGHS 풀이 대조.
// 실행: node test/review/r1_exhaustive.mjs [시작seed] [개수] [n] [k]
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { repairModel, limitsOf } from '../../src/core/engine/repair/model.mjs';
import { search } from '../../src/core/engine/repair/search.mjs';
import { optimize } from '../../src/core/engine/repair/highs.mjs';
import { getHighs } from '../../src/core/engine/solver_highs.mjs';
import { preflight } from '../../src/core/engine/preflight.mjs';
import { diagnoseBase, resolveCriteria } from '../../src/core/validator/repairCheck.mjs';
import { generate, brute, resolvedCriteria, createdOf, driftOf, movedOf, hardOkIndep, criteriaOkIndep } from './r1_lib.mjs';

const [from = 1, count = 320, nArg, kArg] = process.argv.slice(2).map(Number);
const opts = {};
if (nArg) opts.n = nArg;
if (kArg) opts.k = kArg;
const highs = await getHighs();
const tally = { total: 0, statuses: {}, ok: 0, fail: [], tie: [], defaultsDiff: [], directHighs: 0, directJs: 0 };
const bad = (list, seed, msg) => { list.push(seed + ': ' + msg); };

for (let seed = from; seed < from + count; seed++) {
  const data = generate(seed, opts);
  const cr = resolvedCriteria(data);
  // 자동 기본값 계산 대조
  const rc = resolveCriteria(data.instance, data.criteria);
  if ((rc.academicTolerance ?? null) !== (cr.academicTolerance ?? null)) bad(tally.defaultsDiff, seed, `tol ${rc.academicTolerance} vs ${cr.academicTolerance}`);
  const ref = brute(data, cr);
  tally.total++;
  tally.statuses[ref.status] = (tally.statuses[ref.status] ?? 0) + 1;
  let fine = true;
  for (const loadHighs of [false, true]) {
    const r = await runRepair({ ...data, loadHighs, seed: 1, timeLimitMs: 20000 });
    const tag = `highs=${loadHighs}`;
    if (r.status !== ref.status) { fine = false; bad(tally.fail, seed, `${tag} status ${r.status} expected ${ref.status} (diag ${r.diagnosis?.code})`); continue; }
    if (ref.min != null) {
      if (r.movedCount !== ref.min) { fine = false; bad(tally.fail, seed, `${tag} moved ${r.movedCount} expected ${ref.min}`); }
      if (r.minimality.proven && r.minimality.lowerBound !== ref.min) { fine = false; bad(tally.fail, seed, `${tag} proven lb ${r.minimality.lowerBound} min ${ref.min}`); }
      if (!r.minimality.proven) bad(tally.fail, seed, `${tag} not proven (small)`);
      const x = r.assignment;
      if (!hardOkIndep(data.instance, x) || !criteriaOkIndep(data.instance, data.baseAssignment, x, cr)) { fine = false; bad(tally.fail, seed, `${tag} invalid assignment`); }
      const c = createdOf(data.instance, data.baseAssignment, x), d = driftOf(data.instance, data.baseAssignment, x);
      if (c !== ref.created || Math.abs(d - ref.drift) > 1e-8) bad(tally.tie, seed, `${tag} created ${c}/${ref.created} drift ${d}/${ref.drift}`);
      if (movedOf(data.instance, data.baseAssignment, x) !== r.movedCount) { fine = false; bad(tally.fail, seed, `${tag} movedCount mismatch`); }
    }
  }
  // 내부 풀이를 직접 불러 독립 대조(JS 탐색·HiGHS 각각)
  if (preflight(data.instance).status === 'OK') {
    const before = diagnoseBase(data.instance, data.baseAssignment, rc);
    const m = repairModel(data.instance, data.baseAssignment, before);
    const limits = limitsOf(m, rc);
    const js = search(m, limits, performance.now() + 20000);
    if (js.complete && (js.best?.moved ?? null) !== ref.min) { fine = false; bad(tally.fail, seed, `search complete moved ${js.best?.moved} min ${ref.min}`); }
    tally.directJs++;
    const h = optimize(highs, m, limits, null, performance.now() + 20000, 1, null, false);
    tally.directHighs++;
    if (ref.min == null) {
      if (h.best || (!h.impossible && h.proven)) { fine = false; bad(tally.fail, seed, `highs found ${h.best?.moved} but no solution`); }
      if (!h.impossible) bad(tally.fail, seed, `highs no impossible proof (min null)`);
    } else {
      if (h.impossible) { fine = false; bad(tally.fail, seed, `highs impossible but min ${ref.min}`); }
      else if (h.proven && h.best.moved !== ref.min) { fine = false; bad(tally.fail, seed, `highs proven ${h.best.moved} min ${ref.min}`); }
      else if (!h.proven) bad(tally.fail, seed, `highs not proven (moved ${h.best?.moved})`);
      if (h.best && (createdOf(data.instance, data.baseAssignment, toMap(m, h.best.x)) !== ref.created)) bad(tally.tie, seed, `direct highs created ${h.best.created} vs ${ref.created}`);
    }
  }
  if (fine) tally.ok++;
}
function toMap(m, x) { const o = {}; m.units.forEach(u => u.members.forEach(id => { o[id] = m.classes[x[u.index]].classId; })); return o; }

console.log(JSON.stringify({ range: [from, from + count - 1], opts, total: tally.total, statuses: tally.statuses, ok: tally.ok,
  directJs: tally.directJs, directHighs: tally.directHighs }, null, 0));
for (const k of ['fail', 'tie', 'defaultsDiff']) {
  console.log(k, tally[k].length);
  for (const line of tally[k].slice(0, 15)) console.log('  ' + line);
}
process.exitCode = tally.fail.length ? 1 : 0;
