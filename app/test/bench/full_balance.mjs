// node test/bench/full_balance.mjs [반복 횟수] — 가상 자료로 기존 단일 시드와 비교
import assert from 'node:assert/strict';
import { buildInstance } from '../../src/collab/toInstance.mjs';
import { runAssignment } from '../../src/core/engine/index.mjs';
import { rng } from '../../src/core/engine/model.mjs';

const cases = [
  [48, 3, '소규모', [-3, -2, -1, 0, 0, 1, 2, 3]],
  [136, 5, '혼합', [-4, -3, -2, -1, 0, 0, 0, 1, 2, 3]],
  [136, 7, '음수 편중', [-4, -3, -2, -2, -1, -1, 0, 1]],
  [153, 6, '양수 편중', [-3, -1, 0, 1, 1, 2, 2, 3]],
  [180, 7, '성적 일부 누락', [-4, -3, -2, -1, 0, 1, 2, 3]],
  [224, 8, '성적 없음', [-4, -3, -1, 0, 0, 0, 0, 1, 3]],
  [80, 4, '짝수만', [-4, -2, 0, 2]],
];

function sample([n, k, kind, grades], seed) {
  const r = rng(seed);
  const students = Array.from({ length: n }, (_, i) => ({
    id: 's' + i, name: '가상' + i, prevClass: i % k + 1, number: Math.floor(i / k) + 1,
    gender: r() < 0.46 ? '여' : '남', grade: grades[Math.floor(r() * grades.length)],
    score: kind === '성적 없음' || (kind === '성적 일부 누락' && r() < 0.25) ? null : Math.floor(r() * 101),
  }));
  // 모든 반이 짝수이고 전체 합은 4로 나누어떨어지지 않아, 최소 차이는 2점 이상이다.
  if (kind === '짝수만' && students.reduce((sum, s) => sum + s.grade, 0) % 4 === 0) {
    students[0].grade = students[0].grade === 2 ? 0 : students[0].grade + 2;
  }
  const relations = [{ id: 'fix', type: 'fixed', members: ['s0'], classNo: 1 }];
  for (let i = 0; i < k; i++) {
    const members = [0, 1, 2].map(j => 's' + (5 * i + j));
    relations.push({ id: 'sep' + i, type: 'must_separate', members },
      { id: 'tie' + i, type: 'must_together', members: ['s' + (5 * i + 3), 's' + (5 * i + 4)] });
  }
  const built = buildInstance({ students, relations, settings: { mode: 'full', classCount: k } });
  assert.ok(built.ok);
  return built.instance;
}

const gap = xs => Math.max(...xs) - Math.min(...xs);
async function measure(instance, seed) {
  const result = await runAssignment({ instance, seed, timeLimitMs: 10000, loadHighs: false });
  const plan = result.candidates[0];
  assert.ok(plan?.validation.valid);
  const groups = instance.classes.map(c => instance.students.filter(s => plan.assignment[s.studentId] === c.classId));
  const ranges = fn => gap(groups.map(g => g.reduce((sum, s) => sum + fn(s), 0)));
  const grade = s => s.schoolLifeGrade;
  const means = groups.map(g => {
    const scores = g.flatMap(s => Object.values(s.scores));
    return scores.reduce((a, b) => a + b, 0) / (scores.length || 1);
  });
  return {
    net: ranges(grade), N: ranges(s => Math.max(0, -grade(s))), P: ranges(s => Math.max(0, grade(s))),
    focus: ranges(s => grade(s) <= -3), g3: ranges(s => grade(s) === -3), g4: ranges(s => grade(s) === -4),
    male: ranges(s => s.gender === 'M'), female: ranges(s => s.gender === 'F'), score: gap(means),
  };
}

const rounds = Number(process.argv[2] ?? 5);
const rows = [];
for (const spec of cases) {
  const pairs = [];
  for (let i = 1; i <= rounds; i++) {
    const instance = sample(spec, 41 * i + spec[0]);
    const { fullBalance, ...original } = instance;
    assert.equal(fullBalance.net, 'normal');
    const before = await measure(original, i);
    const after = await measure(instance, i);
    if (spec[2] === '짝수만') assert.ok(after.net >= 2);
    for (const key of ['net', 'focus', 'g3', 'g4', 'male', 'female']) assert.ok(after[key] <= before[key], key);
    for (const key of ['P', 'N']) assert.ok(after[key] <= before[key] + 1, key);
    assert.ok(after.score <= before.score + 2.000001);
    pairs.push([before.net, after.net]);
    rows.push({ before, after });
  }
  console.log(spec[2], pairs.map(([a, b]) => a + '→' + b).join(' '));
}
for (const side of ['before', 'after']) {
  const mean = key => (rows.reduce((sum, row) => sum + row[side][key], 0) / rows.length).toFixed(2);
  console.log(side, '0~1점', rows.filter(row => row[side].net <= 1).length,
    Object.keys(rows[0][side]).map(key => key + '=' + mean(key)).join(' '));
}
const improved = rows.filter(r => r.after.net < r.before.net).length;
console.log('개선', improved, '/', rows.length);
assert.ok(improved > 0);
