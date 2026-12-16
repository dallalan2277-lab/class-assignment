// R3 재검수(R1 사본, 새 정의) 4절 4: 동률 규칙 반례 — 성적 누락 학생이 끼면 '성적 합' 변화량이 석차 차이를 반영하지 못한다.
// 실행: node test/review/r3_tiebreak.mjs
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { BALANCE } from './r3_lib.mjs';
const ranks = [null, 60, 62, 64, 1, 62, 63, 65]; // N1: S0(누락) S1 S2 S3 / N2: S4(1등) S5 S6 S7
const students = ranks.map((r, i) => ({ studentId: 'S' + i, name: '가상' + i, gender: 'M', gradeReviewed: true, schoolLifeGrade: 0, scores: r == null ? {} : { rank: r } }));
const baseAssignment = Object.fromEntries(students.map((s, i) => [s.studentId, i < 4 ? 'N1' : 'N2']));
const instance = { synthetic: true, students, classes: [{ classId: 'N1', minSize: 2, maxSize: 6 }, { classId: 'N2', minSize: 2, maxSize: 6 }],
  relations: [{ relationId: 'R0', type: 'MUST_SEPARATE', members: ['S0', 'S1'] }], fixed: [], genderRule: null, balance: BALANCE,
  academic: { enabled: true, direction: 'lower_better', subjects: ['rank'], minSubjects: 1 } };
for (const academicTolerance of [20, 1]) for (const loadHighs of [false, true]) {
  const r = await runRepair({ instance, baseAssignment, criteria: { academicTolerance, softMoveBudget: 0 }, loadHighs });
  const moved = r.comparison?.movedStudents.map(m => `${m.studentId}(${ranks[+m.studentId.slice(1)] ?? '누락'})`).join('↔');
  console.log(JSON.stringify({ academicTolerance, loadHighs, status: r.status, moved, meanChange: r.comparison?.perClass.map(p => +(p.after.acadMean - p.before.acadMean).toFixed(2)) }));
}
console.log('기대: S1(60)↔S5(62) 처럼 평균 변화가 작은 교환(N1 +0.67, N2 -0.5). 허용 폭 1이면 실제로 그 교환이 가능하다.');
// R3 추가: 평균 제한을 끈 경우(limitAcademic:false)에도 성적 변화량 정의(개정 2)로 같은 교환을 고르는가
for (const loadHighs of [false, true]) {
  const r = await runRepair({ instance, baseAssignment, criteria: { limitAcademic: false, softMoveBudget: 0 }, loadHighs });
  const moved = r.comparison?.movedStudents.map(m => `${m.studentId}(${ranks[+m.studentId.slice(1)] ?? '누락'})`).join('↔');
  console.log(JSON.stringify({ limitAcademic: false, loadHighs, status: r.status, moved, academicDrift: +r.comparison?.academicDrift.toFixed(3), tie: r.minimality.tieBreakProven }));
}
