// R3 재검수(R1 사본, 새 정의) 4절 5: 2단계(권장·지도 부담) 규칙 전수 확인과 엔진 지도 부담 판정 = 검증기 경고 대조.
// 실행: node test/review/r3_soft.mjs [시작seed] [개수]
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { repairModel, counts, problems } from '../../src/core/engine/repair/model.mjs';
import { diagnoseBase, resolveCriteria } from '../../src/core/validator/repairCheck.mjs';
import { generate, rng, resolvedCriteria, problemSet, hardOkIndep, criteriaOkIndep, enumerateAll, brute } from './r3_lib.mjs';

const [from = 1, count = 300] = process.argv.slice(2).map(Number);
const out = { runs: 0, softMoved: 0, fail: [], missed: [], burdenChecks: 0, burdenFail: [] };
const diffCount = (ins, a, b) => ins.students.filter(s => !s.excluded && a[s.studentId] !== b[s.studentId]).length;
const isPair = p => p.startsWith('pair:');

for (let seed = from; seed < from + count; seed++) {
  const R = rng(seed + 777);
  const data = generate(seed);
  // 지도 부담 문제를 자주 만들도록 -3/음수 학생을 한 반에 몰아 둔다
  if (R() < 0.5) for (const s of data.instance.students) if (!s.excluded && data.baseAssignment[s.studentId] === 'N1' && R() < 0.6) s.schoolLifeGrade = R() < 0.5 ? -3 : -1;
  const cr = resolvedCriteria(data);
  const ref = brute(data, cr);
  if (ref.min == null) continue;
  const B = R.int(1, 4), resolvePreferred = R() < 0.8, relieveBurden = R() < 0.8;
  const h = (await runRepair({ ...data, loadHighs: false })).assignment;
  const criteria = { ...data.criteria, softMoveBudget: B, resolvePreferred, relieveBurden };
  const r = await runRepair({ ...data, criteria, loadHighs: false });
  out.runs++;
  const tag = `seed ${seed} B=${B} pref=${resolvePreferred} burden=${relieveBurden}`;
  if (!r.assignment) { out.fail.push(tag + ' no assignment ' + r.status); continue; }
  const f = r.assignment, ins = data.instance;
  if (!hardOkIndep(ins, f) || !criteriaOkIndep(ins, data.baseAssignment, f, cr)) out.fail.push(tag + ' invalid final');
  if (r.stages.hard.movedCount !== ref.min) out.fail.push(tag + ' hard moved ' + r.stages.hard.movedCount);
  const extra = diffCount(ins, h, f);
  if (extra > B) out.fail.push(tag + ` extra ${extra} > budget`);
  if (extra !== r.stages.soft.movedCount) out.fail.push(tag + ` soft.movedCount ${r.stages.soft.movedCount} vs real ${extra}`);
  const P0 = problemSet(ins, h), P1 = problemSet(ins, f);
  const active = p => isPair(p) ? resolvePreferred : relieveBurden;
  if (extra) {
    out.softMoved++;
    const created = [...P1].filter(p => !P0.has(p));
    if (created.length) out.fail.push(tag + ' soft created ' + created.join(','));
    if (P1.size >= P0.size) out.fail.push(tag + ' soft did not reduce problems');
    if (![...P0].filter(p => !P1.has(p)).some(active)) out.fail.push(tag + ' solved only inactive kinds');
    if (!resolvePreferred && !relieveBurden) out.fail.push(tag + ' moved while both toggles off');
    if (r.stages.soft.resolvedCount !== P0.size - P1.size) out.fail.push(tag + ` resolvedCount ${r.stages.soft.resolvedCount} vs ${P0.size - P1.size}`);
  }
  // 한도 안에서 더 고칠 수 있었는데 멈췄는가(작은 자료 전수)
  if (resolvePreferred || relieveBurden) {
    let found = null;
    enumerateAll(ins, y => {
      if (diffCount(ins, h, y) > B || !hardOkIndep(ins, y) || !criteriaOkIndep(ins, data.baseAssignment, y, cr)) return false;
      const Q = problemSet(ins, y);
      if (Q.size >= P1.size || [...Q].some(p => !P1.has(p))) return false;
      if (![...P1].filter(p => !Q.has(p)).some(active)) return false;
      found = { ...y }; return true;
    });
    if (found) out.missed.push(tag + ` stopped with ${P1.size} problems; reachable ${problemSet(ins, found).size}`);
  }
}

// 엔진 안 지도 부담 판정과 검증기 경고: 무작위 배정(반 인원 제각각, 제외 학생 포함)
for (let seed = 1; seed <= 400; seed++) {
  const R = rng(seed + 99);
  const data = generate(seed, { n: R.int(8, 30), k: R.int(2, 6) });
  for (const s of data.instance.students) s.schoolLifeGrade = R.pick([-3, -3, -2, -1, 0, 0, 1, 3]);
  const ins = data.instance;
  const before = diagnoseBase(ins, data.baseAssignment, resolveCriteria(ins, {}));
  const m = repairModel(ins, data.baseAssignment, before);
  for (let t = 0; t < 20; t++) {
    const x = m.units.map(() => R.int(0, m.k - 1));
    const engine = [...problems(m, x, counts(m, x))].filter(p => typeof p === 'string').map(p => p.replace(/\d+$/, c => ':' + m.classes[+c].classId)).sort();
    const y = {}; m.units.forEach(u => u.members.forEach(id => { y[id] = m.classes[x[u.index]].classId; }));
    const v = diagnoseBase(ins, y, {}).burden.map(w => (w.code === 'EXTREME_CONCENTRATION' ? 'extreme' : 'neg') + ':' + w.classId).sort();
    const mine = [...problemSet(ins, y)].filter(p => !isPair(p)).sort();
    out.burdenChecks++;
    if (JSON.stringify(engine) !== JSON.stringify(v) || JSON.stringify(v) !== JSON.stringify(mine)) out.burdenFail.push(`seed ${seed}: engine ${engine} validator ${v} mine ${mine}`);
  }
}

console.log(JSON.stringify({ runs: out.runs, softMoved: out.softMoved, fail: out.fail.length, missed: out.missed.length, burdenChecks: out.burdenChecks, burdenFail: out.burdenFail.length }));
for (const k of ['fail', 'missed', 'burdenFail']) for (const line of out[k].slice(0, 12)) console.log(k + ': ' + line);
process.exitCode = out.fail.length || out.burdenFail.length ? 1 : 0;
