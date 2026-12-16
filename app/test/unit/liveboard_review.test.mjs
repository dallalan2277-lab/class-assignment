// liveboard_review.test.mjs — 교차 리뷰(네온)에서 나온 실시간 현황판 지적의 회귀 시험. 합성 자료만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, readBoard, byNewClass, changedKeys } from '../../src/core/liveboard/snapshot.mjs';
import { boardKeyOf, publishBoard, fetchBoard } from '../../src/transport/liveBoard.mjs';
import { createFakeBoardServer } from '../support/fakeBoardServer.mjs';
import { store, enterTutorialSandbox, exitTutorialSandbox } from '../../src/ui/state/appStore.mjs';
import { liveShare, liveActions, currentBoard, resetLiveShareForTest, liveShareIdle } from '../../src/ui/state/liveShare.mjs';

const ID = 'AKfycbTESTtestTESTtestTESTtest_0123-abc';
const board = (extra = {}) => ({ v: 2, at: 'x', plan: { label: '안', final: false }, hasBase: true, unit: null, classes: ['가반', '나반'], students: [['a', '가상가', 'M', '1반', 1, 0, 0, 0, null], ['b', '가상나', 'F', '1반', 2, 0, 1, 1, null]], relations: [], ...extra });

test('저장소: 기억해 둔 값이 옛것이어도 예전 암호로는 새 자료를 읽지 못하고, 기억이 바로잡힌다', async () => {
  const server = createFakeBoardServer();
  const io = { fetch: server.fetch };
  const oldKey = await boardKeyOf('처음암호-1');
  const newKey = await boardKeyOf('바꾼암호-2');
  const first = await publishBoard(ID, oldKey, board(), io);
  const stale = server.cache.get('meta');
  await publishBoard(ID, oldKey, board({ at: 'y' }), { ...io, newKey });
  server.cache.set('meta', stale); // 올리는 도중에 읽은 화면이 옛 값을 기억에 되돌려 놓은 상황
  await assert.rejects(fetchBoard(ID, oldKey, '', io), (e) => e.code === 'WRONG_PASSWORD');
  assert.equal(JSON.parse(server.cache.get('meta')).key, newKey);
  const got = await fetchBoard(ID, newKey, first.rev, io);
  assert.equal(got.board.at, 'y');
});

test('저장소: 비운 뒤 기억이 옛것이어도 자료를 돌려주지 않는다', async () => {
  const server = createFakeBoardServer();
  const io = { fetch: server.fetch };
  const key = await boardKeyOf('처음암호-1');
  await publishBoard(ID, key, board(), io);
  const stale = server.cache.get('meta');
  server.handle('POST', `https://script.google.com/macros/s/${ID}/exec`, JSON.stringify({ action: 'clear', key }));
  server.cache.set('meta', stale);
  assert.deepEqual(await fetchBoard(ID, key, '', io), { ok: true, empty: true });
  assert.equal(JSON.parse(server.cache.get('meta')).rev, '');
});

test('저장소: 같은 순간에 두 번 올려도 판 번호가 겹치지 않고, 이상한 요청은 거절한다', async () => {
  const server = createFakeBoardServer();
  const io = { fetch: server.fetch };
  const key = await boardKeyOf('처음암호-1');
  const revs = new Set();
  for (let i = 0; i < 20; i += 1) revs.add((await publishBoard(ID, key, board({ at: String(i) }), io)).rev);
  assert.equal(revs.size, 20);
  const url = `https://script.google.com/macros/s/${ID}/exec`;
  for (const body of ['null', '3', '"글자"', '{나쁜 JSON', JSON.stringify({ action: 'put', key, board: '글자' })]) {
    assert.deepEqual(JSON.parse(server.handle('POST', url, body)), { ok: false, error: 'BAD_REQUEST' }, body);
  }
});

test('관계: 그룹에 제외 학생이 끼어 있어도 남은 학생이 둘 이상이면 그대로 올린다', () => {
  const students = ['s1', 's2', 's3', 's4'].map((id, i) => ({ studentId: id, currentClassId: 'c1', currentNumber: i + 1, name: `가상${i + 1}`, gender: 'M', excluded: id === 's3' }));
  const project = { currentClasses: [{ currentClassId: 'c1', label: '1반' }], targetClassSettings: { classIds: ['A', 'B'], classes: [] }, students };
  const snapshot = { evaluations: [], relations: [
    { relationType: 'separate_group', studentIds: ['s1', 's2', 's3'], status: 'active' },
    { relationType: 'must_separate', studentIds: ['s3', 's4'], status: 'active' },
    { relationType: 'toString', studentIds: ['s1', 's2'], status: 'active' },
  ] };
  const raw = buildBoard({ project, snapshot, assignment: { s1: 'A', s2: 'A', s4: 'B' } });
  assert.deepEqual(raw.relations, [['separate_group', ['s1', 's2']]]);
  const view = readBoard(raw);
  assert.deepEqual([view.relations[0].ok, view.relations[0].members.length], [false, 2]);
});

test('받은 자료: 프로토타입 이름·범위 밖 값은 받아들이지 않는다', () => {
  assert.equal(readBoard(board({ students: [['a', '가상가', 'M', '1반', 1, 0, 'push', 0, null]] })), null);
  assert.equal(readBoard(board({ students: [['a', '가상가', 'M', '1반', 1, 0, 'length', 0, null]] })), null);
  assert.equal(readBoard(board({ students: [['a', '가상가', 'M', '1반', 1, 0, 1.5, 0, null]] })), null);
  const view = readBoard(board({
    students: [['a', '가상가', 'M', '1반', 1, 'push', 0, 99, null], ['b', '가상나', 'F', '1반', 2, 0, 1, -3, null]],
    relations: [['__proto__', ['a', 'b']], ['toString', ['a', 'b']], ['constructor', ['a', 'b']], ['must_separate', ['a', 'b']]],
  }));
  assert.deepEqual(view.relations.map((r) => r.label), ['필수 분리(절대분리)']);
  assert.deepEqual(view.students.map((s) => [s.base, s.grade]), [[null, null], ['가반', -3]]);
  const rows = byNewClass(view);
  assert.deepEqual([rows[0].ungraded, rows[1].grades[-3]], [1, 1]);
});

test('연습(가상 자료) 중에는 공유를 켜거나 암호를 바꾸거나 비울 수 없고, 저장소를 부르지 않는다', async () => {
  const server = createFakeBoardServer();
  resetLiveShareForTest({ fetch: server.fetch });
  assert.equal(liveActions.connect(`https://script.google.com/macros/s/${ID}/exec`).ok, true);
  assert.equal(enterTutorialSandbox().ok, true);
  try {
    assert.equal(store.get().tutorial?.active, true);
    assert.equal(currentBoard(), null, '연습 자료는 올릴 자료가 아니다');
    for (const run of [() => liveActions.start('연습암호-123'), () => liveActions.resume(), () => liveActions.changePassword('연습암호-456'), () => liveActions.clear()]) {
      assert.equal((await run()).ok, false);
    }
    await liveShareIdle();
    assert.equal(server.calls.length, 0);
    assert.deepEqual([liveShare.get().on, liveShare.get().key], [false, '']);
    assert.match(liveShare.get().error, /연습 중/);
  } finally {
    exitTutorialSandbox();
    resetLiveShareForTest();
  }
});

test('공유 상태: 저장소 주소가 잘못되면 받지 않고, 주소를 바꾸면 공유가 꺼진다', () => {
  resetLiveShareForTest();
  const bad = liveActions.connect('https://example.com/');
  assert.equal(bad.ok, false);
  assert.match(bad.error, /웹 앱 주소/);
  assert.equal(liveShare.get().id, '');
  assert.equal(liveActions.connect(ID).ok, true);
  assert.deepEqual([liveShare.get().id, liveShare.get().on], [ID, false]);
  resetLiveShareForTest();
});

test('새 반 이름이 겹쳐도 반 순번으로 가른다', () => {
  const view = readBoard(board({
    classes: ['같은이름', '같은이름'],
    students: [['a', '가상가', 'M', '1반', 1, 0, 0, 0, null], ['b', '가상나', 'F', '1반', 2, 0, 1, 0, null], ['c', '가상다', 'F', '1반', 3, 1, 1, 0, null]],
    relations: [['must_separate', ['a', 'b']], ['must_together', ['a', 'b']]],
  }));
  const rows = byNewClass(view);
  assert.deepEqual(rows.map((r) => [r.total, r.baseTotal, r.movedIn.length, r.movedOut.length]), [[1, 2, 0, 1], [2, 1, 1, 0]]);
  assert.deepEqual(view.relations.map((r) => [r.type, r.ok]).sort(), [['must_separate', true], ['must_together', false]]);
  assert.equal(view.students.find((s) => s.key === 'b').moved, true);
  const next = readBoard(board({ classes: ['같은이름', '같은이름'], students: [['a', '가상가', 'M', '1반', 1, 0, 1, 0, null], ['b', '가상나', 'F', '1반', 2, 0, 1, 0, null], ['c', '가상다', 'F', '1반', 3, 1, 1, 0, null]] }));
  assert.deepEqual([...changedKeys(view, next)], ['a']);
});
