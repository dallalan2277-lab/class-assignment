import { DEFAULT_BALANCE, mulberry32 } from './synthetic.mjs';

export function fixture(groups = ['AAAA', 'BBBB'], { genders = '', ranks = null, grades = [], width = 2 } = {}) {
  const classes = groups.map((g, i) => ({ classId: 'N' + (i + 1), minSize: Math.max(0, g.length - width), maxSize: g.length + width }));
  const baseAssignment = {}, students = [];
  groups.forEach((g, c) => {
    for (const unused of g) {
      const i = students.length, studentId = 'S' + i;
      baseAssignment[studentId] = classes[c].classId;
      students.push({ studentId, name: '가상' + i, gender: genders[i] ?? 'M', gradeReviewed: true,
        schoolLifeGrade: grades[i] ?? 0, scores: ranks ? { rank: ranks[i] } : {} });
    }
  });
  const instance = { synthetic: true, students, classes, relations: [], fixed: [], genderRule: null, balance: { ...DEFAULT_BALANCE },
    academic: ranks ? { enabled: true, direction: 'lower_better', subjects: ['rank'], minSubjects: 1 } : { enabled: false } };
  return { instance, baseAssignment, criteria: { softMoveBudget: 0 } };
}

export function relate(data, type, ...indices) {
  data.instance.relations.push({ relationId: 'R' + data.instance.relations.length, type, members: indices.map(i => 'S' + i) });
  return data;
}

export function randomSmall(seed) {
  const rand = mulberry32(seed), k = 2 + seed % 2, n = k === 2 ? 8 : 9;
  const list = fn => Array.from({ length: n }, fn);
  const data = fixture(Array(k).fill('x'.repeat(n / k)), {
    genders: list(() => rand() < 0.5 ? 'M' : 'F').join(''),
    ranks: seed % 4 ? list(() => rand() < 0.15 ? null : 1 + Math.floor(rand() * 10)) : null,
    grades: list(() => Math.floor(rand() * 7) - 3),
  });
  for (const type of ['MUST_SEPARATE', 'MUST_SEPARATE', 'MUST_TOGETHER', 'PREFER_TOGETHER']) {
    const a = Math.floor(rand() * n), b = (a + 1 + Math.floor(rand() * (n - 1))) % n;
    relate(data, type, a, b);
  }
  if (seed % 3) data.instance.fixed.push({ studentId: 'S0', classId: 'N2' });
  if (seed % 5 === 0) data.instance.genderRule = { mode: 'hard', perClass: { M: { min: 1, max: 2 } } };
  Object.assign(data.criteria, { academicTolerance: seed % 3, genderTolerance: Math.floor(rand() * 3), sizeTolerance: seed % 2 });
  return data;
}

export function school(n, k, violations) {
  const byClass = Array.from({ length: k }, () => []);
  for (let i = 0; i < n; i++) {
    const c = Math.floor(i / k) % 2 ? k - i % k - 1 : i % k;
    byClass[c].push(i + 1);
  }
  const ranks = byClass.flat(), genders = ranks.map(rank => rank <= Math.floor((n - 1) / 2) ? 'M' : 'F').join('');
  const data = fixture(byClass, { genders, ranks, grades: ranks.map(r => r % 7 - 3) });
  let start = 0;
  for (let i = 0; i < violations; i++) {
    relate(data, 'MUST_SEPARATE', start, start + 1);
    start += byClass[i].length;
  }
  data.criteria = {};
  return data;
}
