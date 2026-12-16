// liveboard.test.mjs — 실시간 현황판: 올릴 자료 만들기, 보는 쪽 계산, 저장소(Code.gs) 왕복. 합성 자료만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, readBoard, boardKey, byNewClass, oldClassesOf, movedOf, changedKeys, matches, hasGrades, relationsByStudent } from '../../src/core/liveboard/snapshot.mjs';
import { boardIdOf, boardUrlOf, viewerLinkOf, boardIdFromHash, boardKeyOf, publishBoard, fetchBoard, clearBoard } from '../../src/transport/liveBoard.mjs';
import { createFakeBoardServer } from '../support/fakeBoardServer.mjs';

const ID = 'AKfycbTESTtestTESTtestTESTtest_0123-abc';

function project({ base = true } = {}) {
  const students = [];
  for (const [ci, cls] of ['c1', 'c2'].entries()) {
    for (let n = 1; n <= 4; n += 1) {
      students.push({ studentId: `s${ci + 1}${n}`, currentClassId: cls, currentNumber: n, name: `가상${ci + 1}${n}`, gender: n % 2 ? 'M' : 'F', score: 90 - n });
    }
  }
  students.push({ studentId: 'sx', currentClassId: 'c2', currentNumber: 9, name: '가상제외', gender: 'M', excluded: true });
  const p = {
    currentClasses: [{ currentClassId: 'c1', label: '1반' }, { currentClassId: 'c2', label: '2반' }],
    targetClassSettings: { classIds: ['A', 'B'], classes: [{ classId: 'A', name: '가반' }, { classId: 'B', name: '나반' }] },
    students,
  };
  if (base) p.baseAssignment = { assignment: Object.fromEntries(students.filter((s) => !s.excluded).map((s, i) => [s.studentId, i % 2 ? 'B' : 'A'])) };
  return p;
}

/** 통합 입력(등급·관계) 합성 자료. s11·s13 은 기초 배정에서 같은 반(가반)이라 필수 분리가 어긋난다. */
function inputs() {
  return {
    evaluations: ['s11', 's12', 's13', 's14', 's21', 's22', 's23', 's24'].map((id, i) => ({ studentId: id, schoolLifeGrade: (i % 7) - 3, reviewed: id !== 's24' })),
    relations: [
      { relationType: 'must_separate', family: 'separate', strength: 'must', studentIds: ['s11', 's13'], status: 'active' },
      { relationType: 'prefer_together', family: 'together', strength: 'prefer', studentIds: ['s12', 's14'], status: 'active' },
      { relationType: 'must_together', family: 'together', strength: 'must', studentIds: ['s21', 's22'], status: 'conflict' },
      { relationType: 'must_separate', family: 'separate', strength: 'must', studentIds: ['s21', 'sx'], status: 'active' },
    ],
  };
}

const nowOf = (p, moves = {}) => ({ ...(p.baseAssignment?.assignment ?? Object.fromEntries(p.students.filter((s) => !s.excluded).map((s, i) => [s.studentId, i % 2 ? 'B' : 'A']))), ...moves });

test('올릴 자료: 이름·반 배정만 있을 때(등급·성적·관계 자료 없음)와 제외 학생', () => {
  const p = project();
  const board = buildBoard({ project: p, assignment: nowOf(p, { s11: 'B', s12: 'A' }), planLabel: '보정안 1', at: '2026-12-16T00:00:00.000Z' });
  assert.equal(board.v, 2);
  assert.deepEqual(board.classes, ['가반', '나반']);
  assert.equal(board.students.length, 8);
  assert.deepEqual(board.students[0], ['s11', '가상11', 'M', '1반', 1, 0, 1, null, null]);
  assert.equal(board.unit, null);
  assert.deepEqual(board.relations, []);
  assert.ok(!JSON.stringify(board).includes('가상제외'));
});

test('올릴 자료: 등급·성적(석차)·관계가 함께 들어간다', () => {
  const p = { ...project(), academicSettings: { enabled: true, direction: 'lower_better' } };
  const raw = buildBoard({ project: p, snapshot: inputs(), assignment: nowOf(p) });
  assert.equal(raw.unit, 'rank');
  assert.deepEqual(raw.students[0], ['s11', '가상11', 'M', '1반', 1, 0, 0, -3, 89]);
  assert.equal(raw.students.find((r) => r[0] === 's24')[7], null, '미검토 학생은 등급이 비어 있다');
  assert.deepEqual(raw.relations, [['must_separate', ['s11', 's13']], ['prefer_together', ['s12', 's14']]], '충돌 중인 관계·제외 학생이 낀 관계는 빠진다');

  const board = readBoard(raw);
  assert.ok(hasGrades(board));
  const [broken, kept] = board.relations;
  assert.deepEqual([broken.label, broken.must, broken.ok, broken.members.map((m) => m.name)], ['필수 분리(절대분리)', true, false, ['가상11', '가상13']]);
  assert.deepEqual([kept.label, kept.must, kept.ok], ['동반 배정 권장', false, true]);
  assert.equal(relationsByStudent(board).get('s11').length, 1);
  const a = byNewClass(board)[0];
  assert.deepEqual([a.grades[-3], a.grades[-1], a.ungraded, a.scoreMean], [1, 1, 0, 88]);

  const fixed = readBoard(buildBoard({ project: p, snapshot: inputs(), assignment: nowOf(p, { s11: 'B' }) }));
  assert.ok(fixed.relations.every((r) => r.ok), '옮기면 지켜진 것으로 바뀐다');
  const score = buildBoard({ project: { ...p, academicSettings: { enabled: true, direction: 'higher_better' } }, snapshot: inputs(), assignment: nowOf(p) });
  assert.equal(score.unit, 'score');
  const off = buildBoard({ project: { ...p, academicSettings: { enabled: false } }, snapshot: inputs(), assignment: nowOf(p) });
  assert.deepEqual([off.unit, off.students[0][8]], [null, null], '성적을 쓰지 않는 편성이면 성적을 올리지 않는다');
});

test('보는 쪽: 기초 배정과 달라진 학생, 새 반별 인원, 들어온·나간 학생을 계산한다', () => {
  const p = project();
  const board = readBoard(buildBoard({ project: p, assignment: nowOf(p, { s11: 'B', s12: 'A' }) }));
  assert.deepEqual(movedOf(board).map((s) => `${s.name}:${s.base}>${s.now}`), ['가상11:가반>나반', '가상12:나반>가반']);
  const [a, b] = byNewClass(board);
  assert.deepEqual([a.name, a.total, a.male, a.female, a.baseTotal], ['가반', 4, 3, 1, 4]);
  assert.deepEqual([b.total, b.male, b.female], [4, 1, 3]);
  assert.deepEqual(a.movedIn.map((s) => s.name), ['가상12']);
  assert.deepEqual(a.movedOut.map((s) => s.name), ['가상11']);
  assert.deepEqual(oldClassesOf(board), ['1반', '2반']);
  assert.ok(matches(board.students[0], '상11'));
  assert.ok(matches(board.students[0], '1반 1'));
  assert.ok(!matches(board.students[0], '없는이름'));
});

test('기초 배정이 없으면(전체 자동) 달라진 학생을 세지 않는다', () => {
  const p = project({ base: false });
  const raw = buildBoard({ project: p, assignment: nowOf(p) });
  assert.equal(raw.hasBase, false);
  const board = readBoard(raw);
  assert.equal(movedOf(board).length, 0);
  assert.equal(byNewClass(board)[0].baseTotal, null);
  assert.equal(board.students[0].base, null);
});

test('방금 바뀐 학생만 골라낸다 · 시각만 다른 자료는 같은 자료로 본다', () => {
  const p = project();
  const one = buildBoard({ project: p, assignment: nowOf(p), at: 'a' });
  const two = buildBoard({ project: p, assignment: nowOf(p, { s21: 'B' }), at: 'b' });
  assert.deepEqual([...changedKeys(readBoard(one), readBoard(two))], ['s21']);
  assert.equal(changedKeys(null, readBoard(two)).size, 0);
  assert.equal(boardKey(one), boardKey({ ...one, at: 'z' }));
  assert.notEqual(boardKey(one), boardKey(two));
});

test('모양이 맞지 않는 자료는 받지 않는다', () => {
  assert.equal(readBoard(null), null);
  assert.equal(readBoard({ v: 99, classes: [], students: [] }), null);
  assert.equal(readBoard({ v: 2, classes: ['가반'], students: [['k', '이름', 'M', '1반', 1, 0, 5]] }), null);
  assert.equal(readBoard({ v: 2, classes: ['가반'], students: [['k', '이름']] }), null);
  const loose = readBoard({ v: 2, classes: ['가반'], students: [['k', '이름', 'M', '1반', 1, -1, 0]], relations: [['모르는종류', ['k', 'k']], ['must_separate', ['k', '없는학생']]] });
  assert.deepEqual([loose.students.length, loose.relations.length, loose.students[0].grade], [1, 0, null], '모르는 관계는 버리고 나머지는 보여 준다');
});

test('저장소 주소·링크를 알아본다', async () => {
  assert.equal(boardIdOf(`https://script.google.com/macros/s/${ID}/exec`), ID);
  assert.equal(boardIdOf(`  https://script.google.com/a/macros/school.kr/s/${ID}/exec?x=1 `), null);
  assert.equal(boardIdOf(ID), ID);
  assert.equal(boardIdOf('https://example.com/'), null);
  assert.equal(boardIdOf(''), null);
  assert.equal(boardUrlOf(ID), `https://script.google.com/macros/s/${ID}/exec`);
  const link = viewerLinkOf(ID, 'https://example.github.io/class-assignment/#/old');
  assert.equal(link, `https://example.github.io/class-assignment/#live=${ID}`);
  assert.equal(boardIdFromHash(new URL(link).hash), ID);
  assert.equal(boardIdFromHash('#board'), null);
  const key = await boardKeyOf('우리학년1234');
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.notEqual(key, await boardKeyOf('우리학년12345'));
});

test('저장소 왕복: 올리고, 암호가 맞을 때만 받고, 안 바뀌었으면 다시 보내지 않는다', async () => {
  const server = createFakeBoardServer();
  const io = { fetch: server.fetch };
  const p = project();
  const key = await boardKeyOf('abcd');
  assert.deepEqual(await fetchBoard(ID, key, '', io), { ok: true, empty: true });

  const board = buildBoard({ project: p, assignment: nowOf(p), planLabel: '보정안 1' });
  const put = await publishBoard(ID, key, board, io);
  const got = await fetchBoard(ID, key, '', io);
  assert.equal(got.rev, put.rev);
  assert.deepEqual(got.board, JSON.parse(JSON.stringify(board)));
  assert.deepEqual(await fetchBoard(ID, key, put.rev, io), { ok: true, same: true, rev: put.rev });

  await assert.rejects(fetchBoard(ID, await boardKeyOf('틀린암호'), '', io), (e) => e.code === 'WRONG_PASSWORD');
  await assert.rejects(publishBoard(ID, await boardKeyOf('틀린암호'), board, io), (e) => e.code === 'WRONG_PASSWORD');
  await assert.rejects(clearBoard(ID, '', io), (e) => e.code === 'WRONG_PASSWORD');

  const next = buildBoard({ project: p, assignment: nowOf(p, { s11: 'B' }) });
  const put2 = await publishBoard(ID, key, next, io);
  assert.notEqual(put2.rev, put.rev);
  server.dropCache();
  const got2 = await fetchBoard(ID, key, put.rev, io);
  assert.equal(got2.rev, put2.rev);
  assert.deepEqual([...changedKeys(readBoard(got.board), readBoard(got2.board))], ['s11']);
});

test('저장소: 암호 바꾸기와 비우기, 암호 없이 올리기 거절', async () => {
  const server = createFakeBoardServer();
  const io = { fetch: server.fetch };
  const p = project();
  const board = buildBoard({ project: p, assignment: nowOf(p) });
  await assert.rejects(publishBoard(ID, '', board, io), (e) => e.code === 'NEED_PASSWORD');
  const oldKey = await boardKeyOf('처음암호');
  const newKey = await boardKeyOf('바꾼암호');
  await publishBoard(ID, oldKey, board, io);
  await publishBoard(ID, oldKey, board, { ...io, newKey });
  await assert.rejects(fetchBoard(ID, oldKey, '', io), (e) => e.code === 'WRONG_PASSWORD');
  assert.ok((await fetchBoard(ID, newKey, '', io)).board);
  assert.deepEqual(await clearBoard(ID, newKey, io), { ok: true, empty: true });
  assert.equal(server.props.size, 0);
  assert.deepEqual(await fetchBoard(ID, oldKey, '', io), { ok: true, empty: true });
});

test('저장소: 학생이 많아도 나눠 담아 그대로 돌려준다', async () => {
  const server = createFakeBoardServer();
  const io = { fetch: server.fetch };
  const students = Array.from({ length: 320 }, (_, i) => [`s${i}`, `가상학생${i}`, i % 2 ? 'M' : 'F', `${(i % 10) + 1}반`, (i % 32) + 1, i % 10, (i + 3) % 10, (i % 7) - 3, 60 + (i % 40)]);
  const relations = Array.from({ length: 40 }, (_, i) => ['must_separate', [`s${i}`, `s${i + 100}`]]);
  const board = { v: 2, at: 'x', plan: { label: '안', final: false }, hasBase: true, unit: 'score', classes: Array.from({ length: 10 }, (_, i) => `${i + 1}반`), students, relations };
  const key = await boardKeyOf('abcd');
  await publishBoard(ID, key, board, io);
  assert.ok(Number(server.props.get('n')) > 3);
  const got = await fetchBoard(ID, key, '', io);
  assert.deepEqual(got.board, board);
  assert.equal(readBoard(got.board).students.length, 320);
});
