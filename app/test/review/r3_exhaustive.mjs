// R3 검수: 새 정의(D-016·개정 2·D-017·개정 1)로 소규모 전수 계산과 엔진(JS 단독·HiGHS)·내부 풀이를 대조한다.
// 실행: node test/review/r3_exhaustive.mjs [시작seed] [개수] [n] [k]
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { repairModel, limitsOf } from '../../src/core/engine/repair/model.mjs';
import { search } from '../../src/core/engine/repair/search.mjs';
import { optimize } from '../../src/core/engine/repair/highs.mjs';
import { getHighs } from '../../src/core/engine/solver_highs.mjs';
import { preflight } from '../../src/core/engine/preflight.mjs';
import { diagnoseBase, resolveCriteria } from '../../src/core/validator/repairCheck.mjs';
import { generate, brute, resolvedCriteria, createdOf, driftOf, academicDriftOf, movedOf, hardOkIndep, criteriaOkIndep } from './r3_lib.mjs';

const [from = 1, count = 400, nArg, kArg] = process.argv.slice(2).map(Number);
const opts = {};
if (nArg) opts.n = nArg;
if (kArg) opts.k = kArg;
const highs = await getHighs();
const tally = { total: 0, statuses: {}, ok: 0, fail: [], tie: [], defaultsDiff: [], notProven: [], tieUnproven: [], whatIf: [], whatIfChecked: 0,
  directHighs: 0, directJs: 0, compareDrift: [] };
const bad = (list, seed, msg) => { list.push(seed + ': ' + msg); };

for (let seed = from; seed < from + count; seed++) {
  const data = generate(seed, opts);
  const cr = resolvedCriteria(data);
  const rc = resolveCriteria(data.instance, data.criteria);
  if ((rc.academicTolerance ?? null) !== (cr.academicTolerance ?? null)) bad(tally.defaultsDiff, seed, `tol ${rc.academicTolerance} vs ${cr.academicTolerance}`);
  if (rc.genderTolerance !== Math.max(cr.genderTolerance, cr.sizeTolerance)) bad(tally.defaultsDiff, seed, `gTol ${rc.genderTolerance}`);
  if ((rc.limitAcademic !== false) !== (cr.limitAcademic !== false)) bad(tally.defaultsDiff, seed, `limitAcademic ${rc.limitAcademic} vs ${cr.limitAcademic}`);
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
      if (!r.minimality.proven) bad(tally.notProven, seed, `${tag} not proven (small)`);
      const x = r.assignment;
      if (!hardOkIndep(data.instance, x) || !criteriaOkIndep(data.instance, data.baseAssignment, x, cr)) { fine = false; bad(tally.fail, seed, `${tag} invalid assignment`); }
      const c = createdOf(data.instance, data.baseAssignment, x), d = driftOf(data.instance, data.baseAssignment, x);
      const tieOk = c === ref.created && Math.abs(d - ref.drift) <= 1e-8;
      if (!tieOk && r.minimality.tieBreakProven) { fine = false; bad(tally.fail, seed, `${tag} tieBreakProven but created ${c}/${ref.created} drift ${d}/${ref.drift}`); }
      if (!tieOk) bad(tally.tie, seed, `${tag} created ${c}/${ref.created} drift ${d}/${ref.drift} tieBreakProven=${r.minimality.tieBreakProven}`);
      if (!r.minimality.tieBreakProven) bad(tally.tieUnproven, seed, `${tag}`);
      if (movedOf(data.instance, data.baseAssignment, x) !== r.movedCount) { fine = false; bad(tally.fail, seed, `${tag} movedCount mismatch`); }
      // 비교 검증기의 변화량이 독립 정의와 같은가
      const cmp = r.comparison;
      if (Math.abs(cmp.drift - d) > 1e-6 || Math.abs(cmp.academicDrift - academicDriftOf(data.instance, data.baseAssignment, x)) > 1e-6)
        bad(tally.compareDrift, seed, `${tag} compare drift ${cmp.drift}/${d} acad ${cmp.academicDrift}`);
    }
    // 보정 기준에 막힘: 가정 계산을 독립 전수로 대조(한 번만, HiGHS 쪽)
    if (ref.status === 'BLOCKED_BY_CRITERIA' && loadHighs) {
      for (const w of r.diagnosis.whatIf) {
        tally.whatIfChecked++;
        const alt = brute(data, { ...cr, ...w.change });
        const expect = alt.min != null ? 'REPAIRED' : 'BLOCKED_BY_CRITERIA';
        if (w.status !== expect) bad(tally.whatIf, seed, `${JSON.stringify(w.change)} ${w.status} expected ${expect}`);
        else if (alt.min != null && w.movedCount !== alt.min) bad(tally.whatIf, seed, `${JSON.stringify(w.change)} moved ${w.movedCount} min ${alt.min}`);
      }
    }
  }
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
      if (!h.impossible) bad(tally.notProven, seed, `highs no impossible proof (min null)`);
    } else {
      if (h.impossible) { fine = false; bad(tally.fail, seed, `highs impossible but min ${ref.min}`); }
      else if (h.proven && h.best.moved !== ref.min) { fine = false; bad(tally.fail, seed, `highs proven ${h.best.moved} min ${ref.min}`); }
      else if (!h.proven) bad(tally.notProven, seed, `highs not proven (moved ${h.best?.moved})`);
      if (h.best) {
        const y = toMap(m, h.best.x), c = createdOf(data.instance, data.baseAssignment, y), d = driftOf(data.instance, data.baseAssignment, y);
        if (h.tieBreakProven && (c !== ref.created || Math.abs(d - ref.drift) > 1e-8)) { fine = false; bad(tally.fail, seed, `direct highs tieBreakProven but created ${c}/${ref.created} drift ${d}/${ref.drift}`); }
        if (c !== ref.created || Math.abs(d - ref.drift) > 1e-8) bad(tally.tie, seed, `direct highs created ${c}/${ref.created} drift ${d}/${ref.drift}`);
      }
    }
  }
  if (fine) tally.ok++;
}
function toMap(m, x) { const o = {}; m.units.forEach(u => u.members.forEach(id => { o[id] = m.classes[x[u.index]].classId; })); return o; }

console.log(JSON.stringify({ range: [from, from + count - 1], opts, total: tally.total, statuses: tally.statuses, ok: tally.ok,
  directJs: tally.directJs, directHighs: tally.directHighs, whatIfChecked: tally.whatIfChecked }, null, 0));
for (const k of ['fail', 'tie', 'defaultsDiff', 'notProven', 'tieUnproven', 'whatIf', 'compareDrift']) {
  console.log(k, tally[k].length);
  for (const line of tally[k].slice(0, 12)) console.log('  ' + line);
}
process.exitCode = tally.fail.length ? 1 : 0;
