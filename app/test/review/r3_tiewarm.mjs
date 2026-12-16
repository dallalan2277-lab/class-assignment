// R3: HiGHS 동률 단계(issues·drift)가 시작 해(warm start)를 받으면 "최적"이라 하면서 시작 해를 그대로 돌려주는 경우.
// (1) highs.mjs 의 optimize() 를 runRepair 와 같은 방식(시작 해 = JS 탐색 답)으로 불러 독립 전수와 대조한다.
// (2) 같은 모형 글자를 HiGHS 에 직접 넣어 status·목적값·돌려받은 해의 실제 목적값을 비교한다(원인 확인).
// 실행: node test/review/r3_tiewarm.mjs [시작seed] [개수] [n] [k]
import { repairModel, limitsOf, candidate } from '../../src/core/engine/repair/model.mjs';
import { search } from '../../src/core/engine/repair/search.mjs';
import { optimize } from '../../src/core/engine/repair/highs.mjs';
import { getHighs } from '../../src/core/engine/solver_highs.mjs';
import { preflight } from '../../src/core/engine/preflight.mjs';
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { diagnoseBase, resolveCriteria } from '../../src/core/validator/repairCheck.mjs';
import { generate, brute, resolvedCriteria, createdOf, driftOf } from './r3_lib.mjs';

const [from = 1, count = 600, nArg, kArg] = process.argv.slice(2).map(Number);
const opts = {};
if (nArg) opts.n = nArg;
if (kArg) opts.k = kArg;
const highs = await getHighs();
const toMap = (m, x) => { const o = {}; m.units.forEach(u => u.members.forEach(id => { o[id] = m.classes[x[u.index]].classId; })); return o; };
const out = { checked: 0, warmWorse: 0, falseTie: [], engineFalseTie: [] };
for (let seed = from; seed < from + count; seed++) {
  const data = generate(seed, opts), ins = data.instance;
  if (preflight(ins).status !== 'OK') continue;
  const rc = resolveCriteria(ins, data.criteria);
  const m = repairModel(ins, data.baseAssignment, diagnoseBase(ins, data.baseAssignment, rc));
  const limits = limitsOf(m, rc);
  const ref = brute(data, resolvedCriteria(data));
  if (ref.min == null) continue;
  // 시작 해 후보: 최소 이동 해 가운데 새 문제가 가장 많은 것(엔진의 JS 첫 답이 이런 해일 수 있다)
  let warm = null;
  for (const y of ref.minSol) {
    const c = candidate(m, m.units.map(u => m.classes.findIndex(cl => cl.classId === y[u.members[0]])));
    if (!warm || c.created > warm.created) warm = c;
  }
  out.checked++;
  if (warm.created <= ref.created) continue;
  out.warmWorse++;
  const h = optimize(highs, m, limits, warm, performance.now() + 20000, 1, null, false);
  const y = toMap(m, h.best.x), c = createdOf(ins, data.baseAssignment, y), d = driftOf(ins, data.baseAssignment, y);
  if (h.tieBreakProven && (c !== ref.created || Math.abs(d - ref.drift) > 1e-8)) out.falseTie.push(`seed ${seed}: warm created ${warm.created} → proven created ${c} (실제 최소 ${ref.created}), drift ${d}/${ref.drift}`);
  // 엔진 전체 경로에서도 같은 일이 생기는가(JS 첫 답이 나쁜 경우에만 해당)
  const js = search(m, limits, performance.now() + 20000);
  if (m.units.length > 14 && js.best && js.best.created > ref.created) {
    const r = await runRepair({ ...data, timeLimitMs: 20000 });
    const yc = createdOf(ins, data.baseAssignment, r.assignment);
    if (r.minimality.tieBreakProven && yc !== ref.created) out.engineFalseTie.push(`seed ${seed}: runRepair tieBreakProven, created ${yc} (실제 최소 ${ref.created})`);
  }
}
console.log(JSON.stringify({ range: [from, from + count - 1], opts, checked: out.checked, warmWorse: out.warmWorse, falseTie: out.falseTie.length, engineFalseTie: out.engineFalseTie.length }));
for (const l of [...out.falseTie.slice(0, 8), ...out.engineFalseTie.slice(0, 8)]) console.log('  ' + l);

// 원인 확인: seed 234(기본 생성기) — 같은 모형을 시작 해 없이/있이 풀었을 때
{
  const data = generate(234), ins = data.instance;
  const rc = resolveCriteria(ins, data.criteria);
  const m = repairModel(ins, data.baseAssignment, diagnoseBase(ins, data.baseAssignment, rc));
  const limits = limitsOf(m, rc);
  const first = optimize(highs, m, limits, null, performance.now() + 5000, 1, null, true).best; // 이동 수 단계만
  const tie = optimize(highs, m, limits, first, performance.now() + 5000, 1, null, false);
  console.log('seed 234: 이동 수 단계 답 created', first.created, '→ 동률 단계 뒤 created', tie.best.created, 'tieBreakProven', tie.tieBreakProven,
    '/ 실제 최소 created', brute(data, resolvedCriteria(data)).created);
}
process.exitCode = out.falseTie.length || out.engineFalseTie.length ? 1 : 0;
