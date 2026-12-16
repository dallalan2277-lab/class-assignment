// R1 검수 4절 2·9: 학년 규모의 어려운 자료(촘촘한 필수 분리, 위반 10~15건, 갈라진 동반 묶음, 고정)에서
// 시간·상태를 재고, 시간 제한을 줄였을 때 증명 주장이 긴 계산과 어긋나지 않는지 본다.
// 실행: node test/review/r1_hard.mjs
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { rng, BALANCE, hardOkIndep, criteriaOkIndep, movedOf } from './r1_lib.mjs';

function school(n, k, violations, seed) {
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

const rows = [], problems = [];
for (const [n, k] of [[136, 5], [136, 6], [300, 10]]) for (const violations of [10, 15]) for (const seed of [1, 2]) {
  const data = school(n, k, violations, seed * 100 + n + k + violations);
  const ref = await runRepair({ ...data, timeLimitMs: 30000 });
  const row = { n, k, violations, seed, status: ref.status, hard: ref.stages.hard.movedCount, total: ref.movedCount, proven: ref.minimality.proven,
    method: ref.minimality.method, ms: Math.round(ref.timings.totalMs), highsMs: Math.round(ref.timings.highsMs), jsOnly: null, jsMs: null, short: [] };
  if (ref.assignment && (!hardOkIndep(data.instance, ref.assignment) || movedOf(data.instance, data.baseAssignment, ref.assignment) !== ref.movedCount)) problems.push(`n${n}k${k}v${violations}s${seed} invalid`);
  const js = await runRepair({ ...data, loadHighs: false, timeLimitMs: 30000 });
  row.jsOnly = js.status + '/' + js.stages.hard.movedCount + (js.minimality.proven ? '(증명)' : '');
  row.jsMs = Math.round(js.timings.totalMs);
  if (ref.minimality.proven && js.stages.hard.movedCount != null && js.stages.hard.movedCount < ref.stages.hard.movedCount) problems.push(`n${n}k${k}v${violations}s${seed} JS found fewer than proven`);
  for (const t of [200, 1000, 3000]) {
    const r = await runRepair({ ...data, timeLimitMs: t });
    row.short.push(`${t}ms:${r.status}/${r.stages.hard.movedCount ?? '-'}${r.minimality.proven ? '증명' : ''}`);
    if (r.minimality.proven && ref.minimality.proven && r.stages.hard.movedCount !== ref.stages.hard.movedCount) problems.push(`n${n}k${k}v${violations}s${seed} ${t}ms proven ${r.stages.hard.movedCount} vs ${ref.stages.hard.movedCount}`);
    if (r.status === 'INFEASIBLE' && ref.assignment) problems.push(`n${n}k${k}v${violations}s${seed} ${t}ms INFEASIBLE but solvable`);
    if (r.status === 'BLOCKED_BY_CRITERIA' && ref.assignment) problems.push(`n${n}k${k}v${violations}s${seed} ${t}ms BLOCKED but solvable`);
    if (r.status === 'UNKNOWN' && r.minimality.proven) problems.push('UNKNOWN with proof');
  }
  row.short = row.short.join(' ');
  rows.push(row);
  console.log(JSON.stringify(row));
}
console.log('problems', problems.length, problems.slice(0, 10));
