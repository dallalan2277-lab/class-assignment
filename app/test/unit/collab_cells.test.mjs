// collab_cells.test.mjs — 공동 편집 표 칸 정의(값 해석·정렬·합성 명단) 단위 시험. 합성 자료만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FIELDS, FIELD_KEYS, parseCell, formatCell, isValidStudent, compareStudents, sortStudents,
  groupByPrevClass, demoStudents, emptyStudent, planComparator, MARKS, RELATION_LABELS, relationConflict, relationProblem,
} from '../../src/collab/cells.mjs';

test('칸 정의: 데이터 모델의 8칸이 순서대로 있다', () => {
  assert.deepEqual(FIELD_KEYS, ['prevClass', 'number', 'name', 'gender', 'score', 'grade', 'note', 'newClass']);
  for (const f of FIELDS) assert.ok(f.label && f.kind, f.key);
});

test('parseCell: 정수 칸(이전 반·번호·새 반)', () => {
  assert.deepEqual(parseCell('prevClass', '3'), { ok: true, value: 3 });
  assert.deepEqual(parseCell('prevClass', ' 3반 '), { ok: true, value: 3 });
  assert.deepEqual(parseCell('number', '１２'), { ok: true, value: 12 });
  assert.deepEqual(parseCell('newClass', ''), { ok: true, value: null });
  for (const bad of ['0', '31', '2.5', '-1', 'abc']) assert.equal(parseCell('prevClass', bad).ok, false, bad);
  assert.equal(parseCell('number', '100').ok, false);
  assert.match(parseCell('number', 'x').message, /숫자/);
});

test('parseCell: 성적(0~1000 숫자, 빈칸은 null)', () => {
  assert.deepEqual(parseCell('score', '87.5'), { ok: true, value: 87.5 });
  assert.deepEqual(parseCell('score', '90점'), { ok: true, value: 90 });
  assert.deepEqual(parseCell('score', ''), { ok: true, value: null });
  assert.equal(parseCell('score', '1001').ok, false);
  assert.equal(parseCell('score', '-1').ok, false);
  assert.equal(parseCell('score', '1e2').ok, false);
});

test('parseCell: 학교생활 등급(-4~+3 정수, 빈칸 = 아직 안 봄 null, 0 은 확인한 0)', () => {
  assert.deepEqual(parseCell('grade', '+2'), { ok: true, value: 2 });
  assert.deepEqual(parseCell('grade', '−3'), { ok: true, value: -3 });
  assert.deepEqual(parseCell('grade', '0'), { ok: true, value: 0 });
  assert.deepEqual(parseCell('grade', '-0'), { ok: true, value: 0 });
  assert.deepEqual(parseCell('grade', ''), { ok: true, value: null });
  assert.notEqual(parseCell('grade', '').value, parseCell('grade', '0').value);
  for (const value of ['-4', '−4']) assert.deepEqual(parseCell('grade', value), { ok: true, value: -4 });
  for (const bad of ['4', '-5', '1.5', '좋음']) assert.deepEqual(parseCell('grade', bad),
    { ok: false, message: '학교생활 등급은 -4부터 +3 사이 정수로 넣어 주세요.' }, bad);
});

test('parseCell: 성별·이름·메모', () => {
  assert.deepEqual(parseCell('gender', '남자'), { ok: true, value: '남' });
  assert.deepEqual(parseCell('gender', 'F'), { ok: true, value: '여' });
  assert.deepEqual(parseCell('gender', ''), { ok: true, value: '' });
  assert.equal(parseCell('gender', '기타').ok, false);
  assert.deepEqual(parseCell('name', '  홍길동(가상) '), { ok: true, value: '홍길동(가상)' });
  assert.equal(parseCell('name', 'ㄱ'.repeat(80)).ok, true, '이름이 긴 다문화 학생');
  assert.equal(parseCell('name', 'ㄱ'.repeat(81)).ok, false);
  assert.equal(parseCell('note', '가'.repeat(500)).ok, true);
  assert.equal(parseCell('note', '가'.repeat(501)).ok, false);
  assert.equal(parseCell('nope', '1').ok, false);
});

test('formatCell: 등급은 + 기호, null 은 빈칸', () => {
  assert.equal(formatCell('grade', 2), '+2');
  assert.equal(formatCell('grade', -1), '-1');
  assert.equal(formatCell('grade', 0), '0');
  assert.equal(formatCell('grade', null), '');
  assert.equal(formatCell('score', 77.5), '77.5');
});

test('정렬: 이전 반 → 번호, 빈 값은 뒤로 / 반별 묶기', () => {
  const list = [
    { id: 'd', prevClass: 2, number: 1, name: '라' },
    { id: 'a', prevClass: 1, number: 2, name: '가' },
    { id: 'e', prevClass: null, number: null, name: '' },
    { id: 'b', prevClass: 1, number: 1, name: '나' },
    { id: 'c', prevClass: 1, number: null, name: '다' },
  ];
  assert.deepEqual(sortStudents(list).map((s) => s.id), ['b', 'a', 'c', 'd', 'e']);
  assert.equal(compareStudents(list[0], list[0]), 0);
  const groups = groupByPrevClass(sortStudents(list));
  assert.deepEqual(groups.map((g) => [g.key, g.students.length]), [[1, 3], [2, 1], [null, 1]]);
});

test('반편성 정렬: 등급·석차·성적, 빈 값은 뒤로, 같은 값은 이전 반·번호순', () => {
  const rows = [
    { number: 3, grade: 0, score: 85.5 },
    { number: 1, grade: null, score: null },
    { number: 2, grade: 0, score: 85.5 },
    { number: 4, grade: -4, score: 100 },
    { number: 5, grade: 3, score: 0 },
  ];
  const numbers = (order, kind) => rows.slice().sort(planComparator(order, kind)).map(s => s.number);
  assert.deepEqual(numbers('seat'), [1, 2, 3, 4, 5]);
  assert.deepEqual(numbers('gradeHigh'), [5, 2, 3, 4, 1]);
  assert.deepEqual(numbers('gradeLow'), [4, 2, 3, 5, 1]);
  assert.deepEqual(numbers('score', 'rank'), [5, 2, 3, 4, 1]);
  assert.deepEqual(numbers('score', 'score'), [4, 2, 3, 5, 1]);
});

test('명단 이름순은 동명이인을 이전 반과 번호 순서로 구분한다', () => {
  const rows = [
    { name: '나예시', prevClass: 1, number: 1 },
    { name: '가예시', prevClass: 2, number: 2 },
    { name: '가예시', prevClass: 1, number: 3 },
    { name: '가예시', prevClass: 1, number: 2 },
  ];
  assert.deepEqual(rows.sort(planComparator('name')).map((s) => s.number), [2, 3, 2, 1]);
});

test('학생 표시: 다문화·특수반은 켬/끔이고, 표시가 없는 예전 학생도 맞는 값이다', () => {
  assert.deepEqual(MARKS.map((m) => m.label), ['다문화', '특수반']);
  assert.ok(MARKS.every((m) => m.key.length <= 20 && !FIELD_KEYS.includes(m.key)));
  for (const { key } of MARKS) {
    for (const v of [true, false, undefined]) assert.equal(isValidStudent({ ...emptyStudent(), [key]: v }), true, `${key} ${v}`);
    for (const v of [null, 'O', 1]) assert.equal(isValidStudent({ ...emptyStudent(), [key]: v }), false, `${key} ${v}`);
  }
});

test('남친/여친: 두 명 사이에만, 같은 두 명에게 한 번만, 같은 반 관계와는 함께 넣지 못한다', () => {
  const couple = { type: 'couple', members: ['a', 'b'], note: '' };
  assert.equal(relationProblem(couple), null);
  for (const bad of [{ members: ['a'] }, { members: ['a', 'b', 'c'] }, { members: ['a', 'a'] }, { classNo: 1 }, { splitAt: 1 }]) {
    assert.ok(relationProblem({ ...couple, ...bad }), JSON.stringify(bad));
  }
  const conflict = (type) => relationConflict(couple, [{ id: 'r', type, members: ['b', 'a'] }], (id) => id);
  assert.match(conflict('couple'), /이미 '남친\/여친\(되도록 다른 반\)' 관계가 있습니다/);
  for (const type of ['must_together', 'prefer_together']) assert.ok(conflict(type).includes(RELATION_LABELS[type]), type);
  for (const type of ['must_separate', 'prefer_separate']) assert.equal(conflict(type), null, type);
  assert.ok(relationConflict({ type: 'must_together', members: ['a', 'b'] }, [{ id: 'r', ...couple }], (id) => id));
});

test('합성 명단: 136명, 남 67·여 69, 5개 반, 이름에 (가상), 모두 규칙에 맞는 값', () => {
  const list = demoStudents();
  assert.equal(list.length, 136);
  assert.deepEqual(list.map(s => s.score).sort((a, b) => a - b), Array.from({ length: 136 }, (_, i) => i + 1));
  assert.equal(list.filter((s) => s.gender === '남').length, 67);
  assert.equal(list.filter((s) => s.gender === '여').length, 69);
  assert.deepEqual([...new Set(list.map((s) => s.prevClass))].sort(), [1, 2, 3, 4, 5]);
  assert.ok(list.every((s) => s.name.endsWith('(가상)')));
  assert.equal(new Set(list.map((s) => s.name)).size, 136);
  assert.ok(list.every(isValidStudent));
  assert.ok(list.every((s) => s.newClass === null));
  const counts = [-3, -2, -1, 0, 1, 2, 3].map((g) => list.filter((s) => s.grade === g).length);
  assert.deepEqual(counts, [4, 8, 16, 60, 26, 15, 7], '전원에게 가상 자료의 7단계 학교생활 등급을 배정');
  assert.equal(emptyStudent().grade, null, '직접 추가한 학생은 미검토로 시작');
  assert.deepEqual(demoStudents(), list, '같은 씨앗값이면 같은 명단');
  assert.ok(isValidStudent(emptyStudent()));
  assert.equal(isValidStudent({ ...emptyStudent(), grade: 5 }), false);
});
