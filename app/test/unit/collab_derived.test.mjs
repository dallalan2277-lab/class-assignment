import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSheet } from '../../src/collab/analysis.mjs';
import {
  practiceSummary, recentEditors, duplicateNameSet, markLabels, classProgressSummary, filterInputStudents, findNextUnreviewed,
} from '../../src/collab/derived.mjs';
import { decideCellKey } from '../../src/ui/sheet/gridKeys.mjs';

const students = [
  { id: 'a', name: '가 나(가상)', prevClass: 1, number: 15, grade: 0 },
  { id: 'b', name: '가나(가상) ', prevClass: 2, number: 15, grade: null },
  { id: 'c', name: '다라(가상)', prevClass: 2, number: 16, grade: -1 },
  { id: 'd', name: '', prevClass: null, number: 1, grade: null },
];

test('가상 명단은 이름 끝 표시로만 구분하고 빈 표는 연습 전용이 아니다', () => {
  assert.deepEqual(practiceSummary(students), { total: 4, practiceCount: 2, realCount: 2, isPracticeOnly: false, isMixed: true });
  assert.equal(practiceSummary([]).isPracticeOnly, false);
  assert.equal(practiceSummary([students[0]]).isPracticeOnly, true);
});

test('최근 수정자마다 가장 최근 시각만 남기며 내 수정·생성·기한 밖 기록은 뺀다', () => {
  const row = (updatedBy, updatedAt, updatedField = 'grade') => ({ updatedBy, updatedAt, updatedField });
  const now = 1000000;
  const rows = [
    row('a', new Date(now - 1)), row('a', now - 3), row('b', { toMillis: () => now - 2 }), row('c', now - 600000),
    row('me', now), row('d', now, 'create'), row('e', now - 600001), row('f', null), row('', now), row('g', now + 1),
  ];
  assert.deepEqual(recentEditors(rows, { me: 'me', who: (id) => id + ' 선생님', now }), [
    { email: 'a', name: 'a 선생님', at: now - 1 },
    { email: 'b', name: 'b 선생님', at: now - 2 },
    { email: 'c', name: 'c 선생님', at: now - 600000 },
  ]);
});

test('동명이인은 공백을 정리하고 빈 이름은 빼고 찾는다', () => {
  assert.deepEqual(duplicateNameSet([...students, { name: '  ' }]), new Set(['가나(가상)']));
});

test('학생에게 붙일 표시: 다문화·특수반은 저장된 값, 동명이인은 이름으로 정한다', () => {
  const duplicates = duplicateNameSet(students);
  assert.deepEqual(markLabels({ ...students[0], multicultural: true, specialClass: true }, duplicates), ['다문화', '특수반', '동명이인']);
  assert.deepEqual(markLabels({ ...students[2], multicultural: false }, duplicates), []);
  assert.deepEqual(markLabels(students[0]), []);
});

test('전체와 이전 반별 진행률은 확인한 0과 미검토를 구분한다', () => {
  const relations = [{ id: 'r', type: 'must_separate', members: ['a', 'b'] }];
  assert.deepEqual(classProgressSummary(analyzeSheet({ students, relations })), {
    total: 4, done: 2, remaining: 2, pct: 50, classes: [
      { prevClass: 1, total: 1, done: 1, remaining: 0, pct: 100, complete: true, relationCount: 1 },
      { prevClass: 2, total: 2, done: 1, remaining: 1, pct: 50, complete: false, relationCount: 1 },
      { prevClass: null, total: 1, done: 0, remaining: 1, pct: 0, complete: false, relationCount: 0 },
    ],
  });
  assert.equal(classProgressSummary(analyzeSheet()).pct, 0);
});

test('이름 일부·반과 번호·반 검색 및 범위 밖 일치 수, 미검토 필터를 켠 뒤 입력한 행 유지', () => {
  const filter = (query, range, options) => filterInputStudents(students, { query, range, ...options });
  assert.deepEqual(filter('나', 1), { items: [students[0]], outsideMatchCount: 1 });
  for (const query of ['2-15', '2반 15번']) {
    assert.deepEqual(filter(query, 'all'), { items: [students[1]], outsideMatchCount: 0 });
    assert.equal(filter(query, 1).outsideMatchCount, 1);
  }
  assert.deepEqual(filter('2반', 'all').items, students.slice(1, 3));
  assert.deepEqual(filter('', 'none'), { items: [students[3]], outsideMatchCount: 0 });
  const opt = { unseenOnly: true, unseenIds: ['b', 'd'], unseenSnap: new Set(['c']) };
  assert.deepEqual(filter('', 2, opt).items, students.slice(1, 3));
  assert.deepEqual(filter('다', 2, { ...opt, unseenSnap: null }).items, []);
});

test('다음 미검토 학생을 찾고 끝에서 돌아오되 자기 자신만 남으면 멈춘다', () => {
  const unseen = new Set(['b', 'd']);
  assert.equal(findNextUnreviewed(students, 'b', unseen), 'd');
  assert.equal(findNextUnreviewed(students, 'd', unseen), 'b');
  assert.equal(findNextUnreviewed(students, null, unseen), 'b');
  assert.equal(findNextUnreviewed(students, 'b', new Set(['b'])), null);
  assert.equal(findNextUnreviewed([], 'b', unseen), null);
});

test('한글 조합 중에는 Ctrl+Enter와 방향키도 무시한다', () => {
  for (const guard of [{ isComposing: true }, { keyCode: 229 }]) {
    assert.deepEqual(decideCellKey({ kind: 'text', key: 'Enter', ctrlKey: true, ...guard }), { action: 'none' });
    assert.deepEqual(decideCellKey({ kind: 'grade', key: 'ArrowUp', ...guard }), { action: 'none' });
  }
});

test('선택 칸 방향키는 행 이동, Alt+아래·공백·F4는 기본 동작', () => {
  for (const kind of ['grade', 'gender']) {
    const choose = (key, flags) => decideCellKey({ kind, key, isDirty: true, ...flags }).action;
    assert.equal(choose('ArrowDown'), 'move_down');
    assert.equal(choose('ArrowUp'), 'move_up');
    assert.equal(choose('ArrowDown', { altKey: true }), 'none');
    assert.equal(choose('ArrowUp', { metaKey: true }), 'none');
    assert.equal(choose('Enter', { ctrlKey: true }), 'open_detail');
    for (const key of ['F4', ' ', 'Enter']) assert.equal(choose(key), 'none');
  }
});

test('입력 칸은 편집 중 행 이동을 막고 Enter·Shift+Enter로 저장, Escape로 취소한다', () => {
  for (const kind of ['text', 'int', 'number']) {
    const choose = (key, flags) => decideCellKey({ kind, key, ...flags }).action;
    assert.equal(choose('ArrowDown'), 'move_down');
    assert.equal(choose('ArrowUp'), 'move_up');
    assert.equal(choose('ArrowDown', { isDirty: true }), 'none');
    assert.equal(choose('ArrowUp', { ctrlKey: true }), 'none');
    assert.equal(choose('Enter', { isDirty: true }), 'commit_down');
    assert.equal(choose('Enter', { shiftKey: true }), 'commit_up');
    assert.equal(choose('Enter', { ctrlKey: true }), 'open_detail');
    assert.equal(choose('Escape'), 'cancel');
  }
});
