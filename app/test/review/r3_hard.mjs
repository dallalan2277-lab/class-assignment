// R3: 학년 규모 어려운 자료(r1_hard 와 같은 생성기)에서 기본 10초·30초·JS 단독 10초의 상태·증명·2단계를 잰다.
// 또 HiGHS 풀이마다 "보고한 목적값"과 "돌려받은 해의 실제 목적값"을 비교해(시험 쪽 계측, 소스 수정 없음)
// 동률 단계가 최적이 아닌 해를 최적이라 받아들이는지 센다.
// 실행: node test/review/r3_hard.mjs [반복 seed 목록, 기본 1,2]
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { getHighs } from '../../src/core/engine/solver_highs.mjs';
import { hardOkIndep, criteriaOkIndep, movedOf, createdOf, driftOf, resolvedCriteria } from './r3_lib.mjs';
import { school } from './r3_hard_data.mjs';

const seeds = (process.argv[2] ?? '1,2').split(',').map(Number);
const highs = await getHighs();
const stale = [];
let solves = 0, label = '';
const orig = highs.createModel.bind(highs);
highs.createModel = (spec) => {
  const s = orig(spec);
  const objText = spec.data.split('Subject To')[0].replace(/^Minimize\s*obj:/m, '');
  const terms = [...objText.matchAll(/([+-])\s*([\d.e+-]+)\s+(\w+)/g)].map(([, sg, v, name]) => [name, (sg === '-' ? -1 : 1) * Number(v)]);
  const phase = /\bbextreme|\bbneg|\bp\d/.test(objText) ? 'issues' : /\bd(sum|M|F|size)\d/.test(objText) ? 'drift' : 'moves';
  const run = s.run.bind(s);
  s.run = () => {
    run();
    solves++;
    if (s.getModelStatus() !== highs.constants.modelStatus.optimal) return;
    const v = s.getSolution().colValue;
    const actual = terms.reduce((a, [name, c]) => a + c * v[s.getColByName(name)], 0);
    const reported = s.getObjectiveValue();
    if (Math.abs(actual - reported) > 1e-6) stale.push(`${label} ${phase}: 보고 ${reported} / 돌려받은 해 ${+actual.toFixed(4)}`);
  };
  return s;
};

const problems = [], rows = [];
for (const [n, k] of [[136, 5], [136, 6], [300, 10]]) for (const violations of [10, 15]) for (const seed of seeds) {
  const data = school(n, k, violations, seed * 100 + n + k + violations);
  const tag = `n${n}k${k}v${violations}s${seed}`;
  const cr = resolvedCriteria(data);
  const row = { tag };
  const runs = {};
  for (const [name, args] of [['d10', {}], ['t30', { timeLimitMs: 30000 }], ['js10', { loadHighs: false, timeLimitMs: 10000 }]]) {
    label = tag + ' ' + name;
    const before = stale.length;
    const r = await runRepair({ ...data, ...args });
    runs[name] = r;
    const x = r.assignment;
    const created = x ? createdOf(data.instance, data.baseAssignment, x) : null;
    row[name] = `${r.status} hard ${r.stages.hard.movedCount ?? '-'} total ${r.movedCount ?? '-'} ${r.minimality.proven ? '증명' : '미증명'}`
      + `${r.minimality.tieBreakProven ? '+동률' : ''} soft ${r.stages.soft.movedCount}/${r.stages.soft.budget} skipped ${JSON.stringify(r.stages.soft.skipped)} ${Math.round(r.timings.totalMs)}ms`
      + (stale.length > before ? ` [HiGHS 불일치 ${stale.length - before}]` : '');
    if (x && (!hardOkIndep(data.instance, x) || !criteriaOkIndep(data.instance, data.baseAssignment, x, cr) || movedOf(data.instance, data.baseAssignment, x) !== r.movedCount)) problems.push(tag + ' ' + name + ' invalid');
    if (r.status === 'UNKNOWN' && r.minimality.proven) problems.push(tag + ' ' + name + ' UNKNOWN with proof');
    if (['INFEASIBLE', 'BLOCKED_BY_CRITERIA'].includes(r.status)) problems.push(tag + ' ' + name + ' ' + r.status + ' (어려운 자료는 모두 풀림)');
  }
  // 증명 주장 대조: 짧은 쪽이 증명했는데 긴 쪽이 더 적은 이동, 또는 동률 증명했는데 긴 쪽(또는 JS)이 같은 이동 수에서 더 좋은 1단계 해
  const d = runs.d10, l = runs.t30, j = runs.js10;
  for (const [a, b, an] of [[d, l, 'd10'], [l, d, 't30'], [d, j, 'd10'], [l, j, 't30']]) {
    if (!a.assignment || !b.assignment) continue;
    if (a.minimality.proven && b.stages.hard.movedCount < a.stages.hard.movedCount) problems.push(`${tag} ${an} proven ${a.stages.hard.movedCount} but other found ${b.stages.hard.movedCount}`);
  }
  rows.push(row);
  console.log(JSON.stringify(row));
}
console.log('HiGHS 풀이', solves, '회, 보고 목적값과 돌려받은 해가 다른 "최적" 풀이', stale.length);
for (const l of stale.slice(0, 20)) console.log('  ' + l);
console.log('problems', problems.length);
for (const p of problems) console.log('  ' + p);
