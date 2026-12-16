import { rng, BALANCE } from './r1_lib.mjs';
// r1_hard.mjs 와 같은 학년 규모 합성 자료 생성기(공용).
export function school(n, k, violations, seed) {
  const R = rng(seed);
  const students = [], base = {};
  for (let i = 0; i < n; i++) {
    const c = Math.floor(i / k) % 2 ? k - (i % k) - 1 : i % k; // 석차 지그재그
    const id = 'S' + i;
    base[id] = 'N' + (c + 1);
    students.push({ studentId: id, name: '가상' + i, gender: R() < 0.5 ? 'M' : 'F', gradeReviewed: true,
      schoolLifeGrade: R.pick([-3, -2, -1, 0, 0, 0, 0, 1, 2, 3]), scores: R() < 0.05 ? {} : { rank: i + 1 } });
  }
  const byClass = c => students.filter(s => base[s.studentId] === 'N' + (c + 1)).map(s => s.studentId);
  const relations = [], rel = (type, members) => relations.push({ relationId: 'R' + relations.length, type, members });
  for (let v = 0; v < violations; v++) { const ids = R.shuffle(byClass(v % k)); rel('MUST_SEPARATE', ids.slice(0, 2)); }
  for (let v = 0; v < 40; v++) { // 이미 지켜진 분리(촘촘하게)
    const a = R.pick(students).studentId, b = R.pick(students).studentId;
    if (a !== b && base[a] !== base[b]) rel('MUST_SEPARATE', [a, b]);
  }
  for (let v = 0; v < 3; v++) { const a = R.pick(byClass(0)), b = R.pick(byClass(1)); rel('MUST_TOGETHER', [a, b]); } // 갈라진 동반
  for (let v = 0; v < 15; v++) { const a = R.pick(students).studentId, b = R.pick(students).studentId; if (a !== b) rel(R() < 0.5 ? 'PREFER_SEPARATE' : 'PREFER_TOGETHER', [a, b]); }
  const fixed = [];
  for (let v = 0; v < 5; v++) { const s = R.pick(students).studentId; if (!fixed.some(f => f.studentId === s) && !relations.some(r => r.type === 'MUST_TOGETHER' && r.members.includes(s))) fixed.push({ studentId: s, classId: base[s] }); }
  const sizes = Array.from({ length: k }, (_, c) => byClass(c).length);
  const classes = sizes.map((s, c) => ({ classId: 'N' + (c + 1), minSize: Math.max(0, s - 2), maxSize: s + 2 }));
  const instance = { synthetic: true, students, classes, relations, fixed, genderRule: null, balance: BALANCE,
    academic: { enabled: true, direction: 'lower_better', subjects: ['rank'], minSubjects: 1 } };
  return { instance, baseAssignment: base, criteria: {} };
}
