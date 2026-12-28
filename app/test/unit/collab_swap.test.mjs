import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { analyzeSheet, problemCounts } from '../../src/collab/analysis.mjs';
import { demoSheet } from '../../src/collab/cells.mjs';
import {
  sheetSig, problemKey, computeSheetBundles, buildPlanOperation, previewMoves, previewUndo, resolvePlanPair,
} from '../../src/collab/swapPreview.mjs';

function sheet(classes = [1, 1, 2, 2, 3, 3], relations = [], mode = 'full') {
  const students = classes.map((newClass, i) => ({
    id: String.fromCharCode(97 + i), name: `학생${i + 1}(가상)`, prevClass: 1, number: i + 1,
    baseClass: newClass, newClass, grade: 0, gender: i % 2 ? '여' : '남', score: 60 + 5 * i,
  }));
  return { students, relations, settings: { classCount: 3, mode } };
}
const relation = (id, type, ...members) => ({ id, type, members });
const apart = (id, ...members) => relation(id, 'must_separate', ...members);
const together = (id, ...members) => relation(id, 'must_together', ...members);
const move = (studentId, from, to) => ({ studentId, from, to });
const swap = (data) => buildPlanOperation({ ...data, mode: 'swap', sourceIds: ['a'], targetIds: ['c'] });
const trySwap = (data) => previewMoves({ ...data, moves: swap(data).moves, before: analyzeSheet(data) });

test('지문에는 학생 핵심 값·관계 내용·설정이 반영되며 수정 기록은 무시한다', () => {
  const data = sheet(undefined, [apart('r', 'a', 'b')]);
  const sig = () => sheetSig(data.students, data.relations, data.settings);
  const first = sig();
  data.students[0].updatedField = 'note';
  assert.equal(sig(), first);
  for (const [obj, key, value] of [
    [data.students[0], 'grade', null], [data.students[0], 'score', 0], [data.students[0], 'name', '변경(가상)'],
    [data.relations[0], 'members', ['a', 'c']], [data.relations[0], 'type', 'fixed'], [data.relations[0], 'classNo', 2],
    [data.relations[0], 'splitAt', 1], [data.settings, 'mode', 'repair'],
  ]) {
    const old = sig();
    obj[key] = value;
    assert.notEqual(sig(), old);
  }
});

test('맞교환으로 필수 문제 2건 중 1건 해소, 원본 보존 및 바뀐 반의 현황만 비교', () => {
  const data = sheet(undefined, [apart('r', 'b', 'a'), apart('s', 'e', 'f')]);
  const original = structuredClone(data);
  const p = trySwap(data);
  assert.equal(p.ok, true);
  assert.equal(p.verdict, 'RESOLVES');
  assert.deepEqual(p.moves, [move('a', 1, 2), move('c', 2, 1)]);
  assert.deepEqual([p.hard.beforeCount, p.hard.afterCount, p.hard.remaining.length], [2, 1, 1]);
  assert.deepEqual(p.hard.resolved.map(problemKey), ['MUST_SEPARATE_VIOLATION|r|a,b']);
  assert.deepEqual(Object.keys(p.classes), ['1', '2']);
  assert.equal(p.classes[1].before.scoreMean, 62.5);
  assert.equal(p.classes[1].after.scoreMean, 67.5);
  assert.equal(p.classes[2].after.gradeCounts['0'], 2);
  assert.equal(p.baseMoved, null);
  assert.equal(p.sig, sheetSig(data.students, data.relations, data.settings));
  assert.deepEqual(data, original);
});

test('세 명 분리 관계에서 문제 수가 그대로여도 위반 학생 쌍이 바뀌면 차단', () => {
  const p = trySwap(sheet(undefined, [apart('r', 'a', 'b', 'c')]));
  assert.equal(p.ok, false);
  assert.equal(p.verdict, 'BLOCKED');
  assert.deepEqual(p.hard.resolved.map(problemKey), ['MUST_SEPARATE_VIOLATION|r|a,b']);
  assert.deepEqual(p.hard.introduced.map(problemKey), ['MUST_SEPARATE_VIOLATION|r|b,c']);
});

test('권장 조건만 나빠진 맞교환은 허용한다', () => {
  const p = trySwap(sheet(undefined, [relation('p', 'prefer_separate', 'a', 'd')]));
  assert.equal(p.verdict, 'SOFT_WORSE');
  assert.equal(p.prefer.introduced.length, 1);
  assert.equal(p.ok, true);
});

test('단순 이동과 잘못된 목표 반·같은 반·없는 학생 검사', () => {
  const data = sheet([1, 1, 1, 2, 2, 3, 3]);
  const op = (targetClassNo, id = 'a') => buildPlanOperation({ ...data, mode: 'move', sourceIds: [id], targetClassNo });
  assert.deepEqual(op(2), { ok: true, moves: [move('a', 1, 2)], notices: [], kind: 'move' });
  assert.equal(previewMoves({ ...data, moves: op(2).moves }).verdict, 'OK');
  assert.equal(op(1).code, 'SAME_CLASS');
  assert.equal(op(4).ok, false);
  assert.equal(op(2, 'missing').ok, false);
});

test('겹치는 꼭 같은 반 관계 3명과 상대 2명을 자동으로 펼쳐 맞교환한다', () => {
  const data = sheet([1, 1, 2, 2, 1, 3], [together('r', 'a', 'b'), together('s', 'b', 'e'), together('t', 'c', 'd')]);
  const { byStudent, bundleInfo } = computeSheetBundles(data);
  assert.deepEqual(byStudent.get('b'), { bundleId: 'a+b+e', members: ['a', 'b', 'e'], size: 3, split: false, incomplete: false, classes: [1] });
  assert.equal(bundleInfo.isBundled('f'), false);
  const op = swap(data);
  assert.deepEqual(op.moves, [move('a', 1, 2), move('b', 1, 2), move('e', 1, 2), move('c', 2, 1), move('d', 2, 1)]);
  assert.equal(op.notices.length, 2);
  assert.match(op.notices[0], /꼭 같은 반/);
  const single = buildPlanOperation({ ...data, mode: 'move', sourceIds: ['b', 'a'], targetClassNo: 3 });
  assert.equal(single.moves.length, 3);
});

test('갈라진 묶음은 이동·맞교환 대신 모으기를 안내하고 도착 반 학생은 그대로 둔다', () => {
  const data = sheet([1, 2, 3, 3], [together('r', 'a', 'b', 'd')]);
  for (const mode of ['move', 'swap']) {
    const op = buildPlanOperation({ ...data, mode, sourceIds: ['a'], targetIds: ['c'], targetClassNo: 2 });
    assert.equal(op.code, 'SPLIT_BUNDLE');
    assert.deepEqual(op.splitClasses, [1, 2, 3]);
  }
  const op = buildPlanOperation({ ...data, mode: 'gather', sourceIds: ['b'], targetClassNo: 2 });
  assert.deepEqual(op.moves, [move('a', 1, 2), move('d', 3, 2)]);
  assert.deepEqual(previewMoves({ ...data, moves: op.moves }).hard.resolved.map(problemKey), ['MUST_TOGETHER_VIOLATION|r']);
});

test('미배정·범위 밖 학생을 묶어서 배정할 때 되돌리기에 쓸 반 번호를 보존한다', () => {
  const data = sheet([null, 8, 1, 1, 2, 2], [together('r', 'a', 'b')]);
  const op = buildPlanOperation({ ...data, mode: 'assign', sourceIds: ['a'], targetClassNo: 3 });
  assert.deepEqual(op.moves, [move('a', null, 3), move('b', 8, 3)]);
  const p = previewMoves({ ...data, moves: op.moves });
  // 독립 검증기는 학급 수 밖의 반에 있는 학생을 꼭 고칠 문제로 센다. 범위 안으로 옮기면 그 문제가 풀린다.
  assert.equal(p.verdict, 'RESOLVES');
  assert.deepEqual(p.hard.resolved.map(problemKey), ['UNKNOWN_CLASS|b']);
  assert.deepEqual(p.hard.introduced, []);
  assert.deepEqual(Object.keys(p.classes), ['3']);
  assert.equal(p.afterAnalysis.plan.assigned, 6);
});

test('미배정·범위 밖 학생과 배정 학생은 선택 순서와 관계없이 빈 쪽만 배정한다', () => {
  for (const from of [null, 8]) {
    const data = sheet([from, 1, 2]);
    for (const [source, target] of [['a', 'c'], ['c', 'a']]) {
      const op = buildPlanOperation({ ...data, mode: 'swap', sourceIds: [source], targetIds: [target] });
      assert.equal(op.kind, 'assign');
      assert.deepEqual(op.moves, [move('a', from, 2)]);
    }
  }
  const data = sheet([null, 2, 8]);
  assert.equal(swap(data).code, 'NEED_TARGET');
  assert.match(swap(data).message, /여기로 옮기기/);
});

test('일부 배정된 묶음은 배정 학생을 눌러도 묶음 전체를 배정하고 도착 반 학생은 남긴다', () => {
  const data = sheet([1, null, 2, 8], [together('r', 'a', 'b', 'd')]);
  const { byStudent } = computeSheetBundles(data);
  assert.deepEqual(resolvePlanPair(data.students[2], data.students[0], byStudent, 3), { a: 'a', target: 2, gather: false });
  const op = swap(data);
  assert.equal(op.kind, 'assign');
  assert.deepEqual(op.moves, [move('a', 1, 2), move('b', null, 2), move('d', 8, 2)]);
  const fill = buildPlanOperation({ ...data, mode: 'move', sourceIds: ['a'], targetClassNo: 1 });
  assert.equal(fill.kind, 'assign');
  assert.deepEqual(fill.moves, [move('b', null, 1), move('d', 8, 1)]);
  data.students[3].newClass = 3;
  assert.equal(swap(data).kind, 'gather');
  assert.deepEqual(swap(data).moves, [move('a', 1, 2), move('b', null, 2), move('d', 3, 2)]);
});

test('이미 초과한 정원과 이미 부족한 정원이 더 나빠지면 문제 수가 같아도 차단한다', () => {
  const data = sheet([1, 1, 1, 2, 3, 3]);
  const p = previewMoves({ ...data, moves: [move('d', 2, 1)] });
  assert.deepEqual(p.hard.worsened.map(problemKey), ['CAPACITY_VIOLATION|1', 'CAPACITY_VIOLATION|2']);
  assert.equal(p.hard.introduced.length, 0);
  assert.equal(p.verdict, 'BLOCKED');
  const gender = { code: 'GENDER_RULE_VIOLATION', raw: { classId: 'N2', gender: 'F' } };
  assert.equal(problemKey(gender), 'GENDER_RULE_VIOLATION|2|F');
});

test('전원 배정 시 처음 드러난 정원 부족과 지도 부담은 참고로, 새 정원 초과는 차단', () => {
  const data = sheet([1, 1, 1, 1, 2, 2, 2, 3, null]);
  for (const s of data.students.slice(0, 3)) s.grade = -3;
  const last = (to) => previewMoves({ ...data, moves: [move('i', null, to)] });
  const p = last(3);
  assert.deepEqual(p.hard.revealed.map(problemKey), ['CAPACITY_VIOLATION|3']);
  assert.deepEqual(p.burden.revealed.map(problemKey), ['BURDEN|1']);
  assert.equal(p.burden.introduced.length, 0);
  assert.equal(p.verdict, 'OK');
  const blocked = last(2);
  assert.deepEqual(blocked.hard.introduced.map(problemKey), ['CAPACITY_VIOLATION|2']);
  assert.equal(blocked.verdict, 'BLOCKED');
});

test('고정 반을 계속 어긴 채 다른 반으로 옮긴 경우 같은 문제로 남는다', () => {
  const data = sheet(undefined, [{ id: 'r', type: 'fixed', members: ['a'], classNo: 3 }]);
  const p = trySwap(data);
  assert.deepEqual(p.hard.remaining.map(problemKey), ['FIXED_VIOLATION|a|N3']);
  assert.equal(p.verdict, 'OK');
});

test('되돌리기는 원래 문제만 복원하면 경고 후 허용하고 새 문제 또는 악화는 차단한다', () => {
  const data = sheet(undefined, [apart('r', 'a', 'd')]);
  const undoMoves = swap(data).moves;
  const hardKeysBefore = new Set(['MUST_SEPARATE_VIOLATION|r|a,d']);
  const allowed = previewUndo({ ...data, undoMoves, hardKeysBefore });
  assert.equal(allowed.allowedWithWarn && allowed.ok, true);
  assert.match(allowed.message, /원래/);
  data.relations.push(apart('s', 'b', 'c'));
  const blocked = previewUndo({ ...data, undoMoves, hardKeysBefore });
  assert.equal(blocked.allowedWithWarn || blocked.ok, false);
  assert.equal(blocked.verdict, 'BLOCKED');
  const worse = previewUndo({ ...sheet([1, 1, 1, 2, 3, 3]), undoMoves: [move('d', 2, 1)], hardKeysBefore: [] });
  assert.equal(worse.verdict, 'BLOCKED');
});

test('되돌려서 원래의 분리 문제만 다시 생겨도 기존 정원 위반이 악화되면 허용하지 않는다', () => {
  const data = sheet([1, 1, 1, 2, 3, 3], [apart('r', 'a', 'd')]);
  const hardKeysBefore = ['MUST_SEPARATE_VIOLATION|r|a,d', 'CAPACITY_VIOLATION|1', 'CAPACITY_VIOLATION|2'];
  const p = previewUndo({ ...data, undoMoves: [move('d', 2, 1)], hardKeysBefore });
  assert.deepEqual(p.hard.introduced.map(problemKey), hardKeysBefore.slice(0, 1));
  assert.deepEqual(p.hard.worsened.map(problemKey), hardKeysBefore.slice(1));
  assert.equal(p.verdict, 'BLOCKED');
  assert.equal(p.ok, false);
  assert.equal(p.allowedWithWarn, false);
});

test('보정 방식 인원·남녀·성적 기준 초과는 참고 안내이며 필수 차단과 구분한다', () => {
  const data = sheet(undefined, [], 'repair');
  const p = previewMoves({ ...data, moves: [move('a', 1, 2)] });
  assert.deepEqual(p.baseMoved, { before: 0, after: 1 });
  assert.equal(p.verdict, 'OK');
  for (const label of ['인원', '남학생', '성적']) assert.ok(p.criteriaNotices.some((s) => s.includes(label)));
  data.students[0].baseClass = null;
  const incomplete = trySwap(data);
  assert.equal(incomplete.baseMoved, null);
  assert.deepEqual(incomplete.criteriaNotices, []);
});

// 기존 저장소 시험과 같은 방식으로 Firebase 가져오기만 바꿔 실제 backend 메서드를 검사한다.
const store = new Map();
const me = 'teacher@example.test';
const sdk = {
  initializeApp: () => ({}), getAuth: () => ({ currentUser: { email: me } }), getFirestore: () => ({}),
  doc: (_, id) => id, collection: () => ({}), serverTimestamp: () => 123,
  updateDoc: async (id, patch) => store.set(id, patch),
  runTransaction: async (_, run) => {
    const writes = [];
    const result = await run({
      async get(id) {
        assert.equal(writes.length, 0, '쓰기 전에 전부 읽어야 한다');
        return { exists: () => store.has(id), data: () => store.get(id) };
      },
      update(id, patch) {
        const field = patch.updatedField;
        assert.deepEqual(Object.keys(patch).sort(), [field, 'updatedAt', 'updatedBy', 'updatedField']);
        assert.equal(patch.updatedBy, me);
        assert.equal(patch.updatedAt, 123);
        writes.push([id, patch]);
      },
    });
    assert.ok(writes.length <= 400);
    for (const [id, patch] of writes) store.set(id, { ...store.get(id), ...patch });
    return result;
  },
};
globalThis.swapMock = sdk;
const stub = Object.keys(sdk).map((k) => `export const ${k}=globalThis.swapMock.${k};`).join('') +
  'export let connectAuthEmulator,GoogleAuthProvider,signInWithPopup,signInWithCredential,signOut,onAuthStateChanged,' +
  'connectFirestoreEmulator,getDoc,getDocFromServer,getDocs,getDocsFromServer,setDoc,deleteDoc,onSnapshot,writeBatch,query,where;';
const config = "export const activeFirebaseConfig=()=>({}),isEmulatorMode=()=>false,ROOM_ID='main';export let EMULATOR,emulatorLoginEmail;";
const hooks = registerHooks({
  resolve(s, ctx, next) {
    if (s.startsWith('firebase/') || s === './config.mjs') {
      return { url: `data:text/javascript,${encodeURIComponent(s === './config.mjs' ? config : stub)}`, shortCircuit: true };
    }
    return next(s, ctx);
  },
});
const { connectBackend } = await import('../../src/collab/backend.mjs');
hooks.deregister();
delete globalThis.swapMock;

test('공동 보정 기준 저장은 추가 이동 한도와 종합 허용 폭을 모두 보존한다', async () => {
  store.clear();
  await connectBackend().updateSettings({ mode: 'repair', repair: { softMoveBudget: null, netTolerance: 7, unknown: 12 } });
  assert.deepEqual([...store.values()][0].settings.repair, { softMoveBudget: null, netTolerance: 7 });
});

test('새 반 저장은 삭제·다른 선생님의 변경이 있으면 전원 중단하고, 일치하면 새 반만 바꾼다', async () => {
  const backend = connectBackend();
  store.clear();
  store.set('a', { newClass: 1, grade: 0 });
  store.set('b', { newClass: 3, updatedBy: 'other@example.test', updatedField: 'newClass' });
  const moves = [move('a', 1, null), move('b', 2, 1), move('c', null, 2)];
  assert.deepEqual(await backend.applyMovesChecked([]), { ok: true, count: 0 });
  assert.deepEqual(await backend.applyMovesChecked(moves), { ok: false, conflicts: [
    { studentId: 'b', expected: 2, actual: 3, by: 'other@example.test', missing: false },
    { studentId: 'c', expected: null, actual: null, by: '', missing: true },
  ] });
  store.set('b', { newClass: 3, updatedBy: 'note@example.test', updatedField: 'note' });
  assert.equal((await backend.applyMovesChecked(moves)).conflicts[0].by, '');
  assert.deepEqual(store.get('a'), { newClass: 1, grade: 0 });
  store.set('b', { newClass: 2 });
  store.set('c', {});
  assert.deepEqual(await backend.applyMovesChecked(moves), { ok: true, count: 3 });
  assert.deepEqual(store.get('a'), { newClass: null, grade: 0, updatedBy: me, updatedAt: 123, updatedField: 'newClass' });
  assert.equal(store.get('c').newClass, 2);
});

test('큰 되돌리기는 400건씩 반영하고 뒤에서 충돌하면 저장된 건수를 알린다', async () => {
  store.clear();
  const moves = Array.from({ length: 402 }, (_, i) => move(String(i), 2, 1));
  for (const m of moves) store.set(m.studentId, { newClass: 2 });
  store.set('400', { newClass: 3 });
  const result = await connectBackend().applyMovesChecked(moves);
  assert.equal(result.ok, false);
  assert.equal(result.count, 400);
  assert.equal(store.get('399').newClass, 1);
  assert.equal(store.get('401').newClass, 2);
});

test('0 일반 되돌리기는 마지막에 내가 등급 0을 넣은 학생만 빈칸으로 돌린다', async () => {
  store.clear();
  const zero = { grade: 0, updatedField: 'grade', updatedBy: me, newClass: 1 };
  store.set('a', zero);
  store.set('b', { ...zero, updatedBy: 'other@example.test' });
  store.set('c', { ...zero, updatedField: 'newClass' });
  store.set('d', { ...zero, grade: -1 });
  const backend = connectBackend();
  assert.deepEqual(await backend.revertGradeZero(['a', 'b', 'c', 'd', 'missing', 'a']), { reverted: 1, skipped: 4 });
  assert.deepEqual(store.get('a'), { ...zero, grade: null, updatedAt: 123 });
  assert.deepEqual(['b', 'c', 'd'].map((id) => store.get(id).grade), [0, 0, -1]);
  assert.deepEqual(await backend.revertGradeZero(['a']), { reverted: 0, skipped: 1 });
});

test('합계 부담이 다른 반으로 옮겨 가면 맞교환에서 해소와 새 쏠림을 구별한다', () => {
  const data = sheet([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3], [], 'repair');
  data.settings.repair = { netTolerance: 1 };
  data.students.forEach((s, i) => { s.grade = [-2, -1, -1, 0, 3, -1, -1, 0, -1, -1, 1, 1][i]; });
  const p = previewMoves({ ...data, moves: [move('a', 1, 2), move('e', 2, 1)] });
  assert.deepEqual(p.burden.resolved.map(problemKey), ['BURDEN_SUM|1']);
  assert.deepEqual(p.burden.introduced.map(problemKey), ['BURDEN_SUM|2']);
  assert.deepEqual([p.burden.beforeCount, p.burden.afterCount], [1, 1]);
  assert.equal(p.verdict, 'SOFT_WORSE');
});

test('이미 지도 부담이 몰린 반에 -4 학생을 더하면 새 쏠림으로 세고, 빼면 풀린 것으로 센다', () => {
  const d = demoSheet();
  const students = d.students.map((s, i) => ({ id: `d${i}`, ...s, score: null }));
  const relations = d.relations.map((r, j) => ({ id: `r${j}`, type: r.type, members: r.memberIdx.map(i => `d${i}`), ...(r.classNo ? { classNo: r.classNo } : {}), note: r.note }));
  const tied = new Set(relations.flatMap(r => r.members));
  for (let c = 1; c <= d.classCount; c++) students.find(s => s.newClass === c && !tied.has(s.id) && s.grade === 0).grade = -4;
  const data = { students, relations, settings: { classCount: d.classCount, mode: 'repair', scoreKind: 'score' } };
  const before = analyzeSheet(data);
  const crowded = before.plan.problems.burden.find(p => p.code === 'BURDEN').classNos[0];
  assert.ok(!before.plan.problems.burden.some(p => p.code === 'BURDEN_WORST'), '반마다 -4 한 명이면 -4 쏠림은 없다');
  const from = [1, 2, 3, 4, 5].find(c => c !== crowded);
  const worst = students.find(s => s.newClass === from && s.grade === -4);
  const plain = students.find(s => s.newClass === crowded && s.grade === 0 && !tied.has(s.id) && s.gender === worst.gender);
  const op = buildPlanOperation({ ...data, mode: 'swap', sourceIds: [worst.id], targetIds: [plain.id] });
  const p = previewMoves({ ...data, moves: op.moves, before });
  assert.equal(p.afterAnalysis.plan.classes[crowded - 1].gradeCounts['-4'], 2);
  assert.equal(p.verdict, 'SOFT_WORSE');
  assert.deepEqual(p.burden.introduced.map(problemKey), [`BURDEN_WORST|${crowded}`]);
  assert.ok(p.burden.introduced[0].text.includes('-4 등급'));
  assert.ok(p.burden.remaining.map(problemKey).includes(`BURDEN|${crowded}`), '원래 있던 쏠림은 그대로 남은 문제');
  // 한 반에 두 가지 쏠림이 있어도 '몇 개 반'은 한 반으로 센다
  assert.equal(problemCounts(p.afterAnalysis).burden, new Set(p.afterAnalysis.plan.problems.burden.flatMap(x => x.classNos)).size);
  // 되돌리는 맞교환은 -4 쏠림만 풀린 것으로 센다
  const after = { ...data, students: students.map(s => ({ ...s, newClass: op.moves.find(m => m.studentId === s.id)?.to ?? s.newClass })) };
  const back = buildPlanOperation({ ...after, mode: 'swap', sourceIds: [worst.id], targetIds: [plain.id] });
  const undo = previewMoves({ ...after, moves: back.moves, before: analyzeSheet(after) });
  assert.deepEqual(undo.burden.resolved.map(problemKey), [`BURDEN_WORST|${crowded}`]);
  assert.deepEqual(undo.burden.introduced, []);
});
