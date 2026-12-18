// collab_store.test.mjs — 저장 함수(backend.mjs)가 "중간에 실패해도 원래 자료를 잃지 않는지" 확인한다.
// Firebase 대신 메모리 모형만 쓴다(네트워크·에뮬레이터 없음). 합성(가상) 자료만 쓴다.
// 독립 검수(docs/collab/review-assign-astra.md) 1~6·8번의 재현 시험을 고친 뒤의 기대 동작으로 바꾼 것이다.
import { registerHooks } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSheet } from '../../src/collab/analysis.mjs';

let seq, data, sizes, failWhen, hidden, serverDown, beforeCommit, listeners;

/** 문서 참조 모형: 실제 SDK 처럼 .id 와 .path 가 있다. 자료는 path(문자열)로 찾는다. */
const refOf = (path) => ({ path, id: path.split('/').pop() });
const key = (p) => (typeof p === 'string' ? p : p.path);
function listDocs(q, { server }) {
  const col = q.col ?? q;
  const docs = [...data]
    .filter(([p, d]) => p.startsWith(`${col}/`) && (!q.id || (d.members ?? []).includes(q.id)) && (server || p !== hidden))
    .map(([path, d]) => ({ ref: refOf(path), id: path.split('/').pop(), data: () => d }));
  return { docs, size: docs.length, metadata: { fromCache: !server } };
}
const sdk = {
  initializeApp: () => ({}), getAuth: () => ({ currentUser: { email: 'owner@example.com' } }), getFirestore: () => ({}),
  collection: (_db, _a, _b, c) => c,
  doc: (a, ...rest) => refOf([typeof a === 'string' ? a : 'db', ...(rest.length ? rest : [`new${++seq}`])].join('/')),
  where: (_k, _op, v) => v, query: (col, id) => ({ col, id }), serverTimestamp: () => 0,
  getDocs: async (q) => listDocs(q, { server: false }),
  getDocsFromServer: async (q) => { if (serverDown) throw Object.assign(new Error('모의 끊김'), { code: 'unavailable' }); return listDocs(q, { server: true }); },
  onSnapshot: (ref, opts, fn) => { listeners.push({ ref, fn: typeof opts === 'function' ? opts : fn }); return () => {}; },
  writeBatch: () => {
    const ops = [];
    return {
      delete: (p) => ops.push([key(p)]), set: (p, v) => ops.push([key(p), v]), update: (p, v) => ops.push([key(p), v, true]),
      async commit() {
        sizes.push(ops.length);
        const hook = beforeCommit; beforeCommit = null; hook?.(); // 한 번만
        if (failWhen?.(sizes.length) || ops.some(([p, , u]) => u && !data.has(p))) throw new Error('모의 실패');
        for (const [p, v, u] of ops) { if (!v) data.delete(p); else data.set(p, u ? { ...data.get(p), ...v } : v); }
      },
    };
  },
  runTransaction: async (_db, fn) => {
    const ops = sdk.writeBatch();
    const result = await fn({ get: async (p) => ({ exists: () => data.has(key(p)), data: () => data.get(key(p)) }), set: ops.set, update: ops.update });
    await ops.commit();
    return result;
  },
};
globalThis.storeMock = sdk;
const defs = Object.keys(sdk).map((k) => `export const ${k}=globalThis.storeMock.${k};`).join('');
const stub = `${defs}export let connectAuthEmulator,GoogleAuthProvider,signInWithPopup,signInWithCredential,signOut,onAuthStateChanged,connectFirestoreEmulator,getDoc,getDocFromServer,setDoc,updateDoc,deleteDoc;`;
const config = "export const activeFirebaseConfig=()=>({}),isEmulatorMode=()=>false,ROOM_ID='main';export let EMULATOR,emulatorLoginEmail;";
const hooks = registerHooks({
  resolve(s, ctx, next) {
    if (s.startsWith('firebase/') || s === './config.mjs') return { url: `data:text/javascript,${encodeURIComponent(s === './config.mjs' ? config : stub)}`, shortCircuit: true };
    return next(s, ctx);
  },
});
const { connectBackend, friendlyError } = await import('../../src/collab/backend.mjs');
hooks.deregister();

function fresh() {
  data = new Map(); seq = 0; sizes = []; failWhen = null; hidden = null; serverDown = false; beforeCommit = null; listeners = [];
  return connectBackend({});
}
const stu = (i) => `students/s${i}`;
const rel = (i) => `relations/r${i}`;
const rows = (n) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, number: 1 + (i % 99), prevClass: 1 + Math.floor(i / 99), name: `가상${i}`, gender: '남', grade: 0, newClass: 1 }));
const relation = (members = ['s0', 's1']) => ({ type: 'must_separate', members, note: '' });
const keys = (prefix) => [...data.keys()].filter((k) => k.startsWith(prefix));

test('명단 바꾸기(작은 명단): 지우기와 만들기가 한 번에 — 실패하면 이전 학생·관계가 그대로 남는다', async () => {
  const b = fresh(); data.set(stu(0), { name: '이전' }); data.set(rel(0), relation()); failWhen = (n) => n === 1;
  await assert.rejects(b.importStudents(rows(2), { replace: true }), /모의 실패/);
  assert.deepEqual(sizes, [4], '지우기 2건 + 만들기 2건이 한 묶음');
  assert.deepEqual([...data.keys()], [stu(0), rel(0)]);
  // 성공하면 이전 것은 사라지고 새 2명만
  failWhen = null;
  assert.equal(await b.importStudents(rows(2), { replace: true }), 2);
  assert.equal(keys('relations/').length, 0);
  assert.equal(keys('students/').length, 2);
  assert.ok(!data.has(stu(0)));
});

test('명단 바꾸기(큰 명단): 새 명단을 다 넣은 뒤에야 이전 것을 지우고, 넣다 실패하면 되돌린다', async () => {
  // 이전 10명 + 새 500명 → 400 + 100 두 번에 나눠 넣는다. 두 번째에서 실패.
  const b = fresh(); for (let i = 0; i < 10; i++) data.set(stu(i), { name: '이전' }); failWhen = (n) => n === 2;
  const err = await b.importStudents(rows(500), { replace: true }).catch((e) => e);
  assert.match(err.message, /넣던 것을 모두 되돌렸습니다/);
  assert.equal(friendlyError(err), err.message, '화면에는 이 문장이 그대로 나간다');
  assert.deepEqual([...data.keys()], Array.from({ length: 10 }, (_, i) => stu(i)), '이전 10명만 그대로');
  // 이전 것 지우기가 한 번 실패해도 한 번 더 해서 마친다
  const c = fresh(); for (let i = 0; i < 10; i++) data.set(stu(i), { name: '이전' }); failWhen = (n) => n === 3;
  assert.equal(await c.importStudents(rows(500), { replace: true }), 500);
  assert.equal(data.size, 500);
  assert.ok(!data.has(stu(0)));
  // 두 번 다 실패하면: 새 명단은 남기고(자료를 잃지 않음) 무엇을 하면 되는지 알린다
  const d = fresh(); for (let i = 0; i < 10; i++) data.set(stu(i), { name: '이전' }); failWhen = (n) => n >= 3;
  await assert.rejects(d.importStudents(rows(500), { replace: true }), /이전 학생이 섞여 있습니다.*모두 지우기/);
  assert.equal(data.size, 510);
});

test('끊긴 동안의 불완전한 사본으로 지울 대상을 정하지 않는다(서버에서 읽고, 못 읽으면 시작하지 않는다)', async () => {
  const b = fresh(); data.set(stu(0), {}); data.set(stu(1), {}); hidden = stu(1); // 사본에는 한 명만 보인다
  assert.equal(await b.importStudents(rows(1), { replace: true }), 1);
  assert.deepEqual([...data.keys()], ['students/new1'], '이전 두 명 모두 지워지고 새 한 명만');

  for (const op of ['importStudents', 'clearAll', 'deleteStudent']) {
    const c = fresh(); data.set(stu(0), {}); data.set(rel(0), relation()); serverDown = true;
    const args = { importStudents: [rows(1), { replace: true }], clearAll: [], deleteStudent: ['s0'] }[op];
    await assert.rejects(c[op](...args), /모의 끊김/);
    assert.deepEqual(sizes, [], `${op}: 아무것도 쓰지 않는다`);
    assert.deepEqual([...data.keys()], [stu(0), rel(0)]);
  }
});

test('학생 지우기: 걸린 관계가 400건이어도 모두 지운다', async () => {
  const b = fresh(); data.set(stu(0), {}); data.set(stu(1), {});
  for (let i = 0; i < 400; i++) data.set(rel(i), relation());
  await b.deleteStudent('s0');
  assert.deepEqual([...data.keys()], [stu(1)]);
  assert.equal(sizes.reduce((a, n) => a + n, 0), 401);
});

test('학생 지우기: 지우는 사이 다른 선생님이 건 관계도 한 번 더 찾아 정리한다', async () => {
  const b = fresh(); data.set(stu(0), {}); data.set(stu(1), {});
  beforeCommit = () => data.set(rel(0), relation());
  await b.deleteStudent('s0');
  assert.deepEqual([...data.keys()], [stu(1)]);
});

test("학생 지우기: 세 명 '꼭 다른 반'에서 한 명이 빠져도 남은 두 명의 조건은 그대로 지킨다", async () => {
  const b = fresh(); const students = rows(5); students[3].newClass = 2; students[4].newClass = 2;
  students.forEach((s, i) => data.set(stu(i), s));
  data.set(rel(0), relation(['s0', 's1', 's2'])); // s1·s2 는 둘 다 1반 → 위반
  data.set(rel(1), { type: 'prefer_together', members: ['s0', 's3'], note: '' }); // 두 명짜리는 그냥 지운다
  data.set(rel(2), { type: 'fixed', members: ['s0'], classNo: 1, note: '' });
  const check = () => analyzeSheet({
    students: students.slice(1), settings: { classCount: 2, mode: 'full', scoreKind: 'score' },
    relations: keys('relations/').map((k) => ({ id: k, ...data.get(k) })),
  }).plan.problems.hard.filter((p) => p.code !== 'CAPACITY_VIOLATION').length;
  assert.equal(check(), 1);
  await b.deleteStudent('s0');
  assert.ok(!data.has(stu(0)));
  const left = keys('relations/').map((k) => data.get(k));
  assert.deepEqual(left.map((r) => [r.type, r.members, r.note, r.createdBy]), [['must_separate', ['s1', 's2'], '', 'owner@example.com']]);
  assert.equal(check(), 1, '남은 두 명의 위반은 여전히 보인다');
  assert.equal(sizes.length, 1, '관계 정리와 학생 지우기가 한 묶음');
});

test('나눠 쓰다 중간에 실패하면 어디까지 됐는지 알린다(다시 하면 이어서 된다)', async () => {
  // 새 반 반영: 표를 아직 못 받은 상태에서 401번째 학생이 그사이 지워졌다
  for (const op of ['applyNewClasses', 'applyBaseRows']) {
    const b = fresh(); const list = rows(401);
    for (const s of list) data.set(`students/${s.id}`, { ...s, baseClass: 1 });
    data.delete(stu(400));
    const arg = op === 'applyNewClasses' ? Object.fromEntries(list.map((s) => [s.id, 2])) : list.map((s) => ({ id: s.id, baseClass: 2, newClass: 2 }));
    const err = await b[op](arg).catch((e) => e);
    assert.match(err.message, /401건 가운데 400건까지만 저장됐습니다/, op);
    assert.deepEqual([err.done, err.total], [400, 401]);
    assert.equal([...data.values()].filter((s) => s.newClass === 2).length, 400);
  }
  // 표를 받은 뒤라면 지워진 학생은 처음부터 빼고 보낸다
  const b = fresh(); const list = rows(401);
  for (const s of list.slice(0, 400)) data.set(`students/${s.id}`, { ...s });
  b.subscribeStudents(() => {});
  listeners.at(-1).fn({ metadata: { fromCache: false }, docs: list.slice(0, 400).map((s) => ({ id: s.id, data: () => s, metadata: { hasPendingWrites: false } })) });
  assert.equal(await b.applyNewClasses(Object.fromEntries(list.map((s) => [s.id, 2]))), 400);
  assert.deepEqual(sizes, [400]);

  // 등급 0 처리·모두 지우기: 두 번째 묶음 실패
  const g = fresh(); for (const s of rows(401)) data.set(`students/${s.id}`, { ...s, grade: null }); failWhen = (n) => n === 2;
  await assert.rejects(g.markGradeZero(rows(401).map((s) => s.id)), /401명 가운데 400명까지만 처리됐습니다/);
  failWhen = null;
  assert.equal(await g.markGradeZero(rows(401).map((s) => s.id)), 1, '다시 누르면 남은 한 명만');
  const c = fresh(); for (const s of rows(401)) data.set(`students/${s.id}`, s); failWhen = (n) => n === 2;
  await assert.rejects(c.clearAll(), /401건 가운데 400건까지만/);
  failWhen = null;
  assert.equal(await c.clearAll(), 1);
  assert.equal(data.size, 0);
});

test('덧붙여 가져오기·연습용 채우기: 중간에 실패하면 넣던 것을 되돌린다', async () => {
  const b = fresh(); data.set(stu(0), { name: '이전' }); failWhen = (n) => n === 2;
  await assert.rejects(b.importStudents(rows(401)), /넣던 것을 모두 되돌렸습니다/);
  assert.deepEqual([...data.keys()], [stu(0)]);
  const d = fresh();
  data.set('db/rooms/main', {});
  assert.equal(await d.fillDemo(), 136);
  assert.deepEqual(data.get('db/rooms/main').settings, { classCount: 5, mode: 'repair', scoreKind: 'rank' });
  assert.equal(sizes.length, 1, '가상 학생 136명과 가상 관계가 한 묶음');
  assert.equal(keys('students/').length, 136);
  assert.ok(keys('students/').every((key) => Number.isInteger(data.get(key).grade)), '연습용 학생 전원의 등급을 함께 저장');
  assert.ok(keys('relations/').length >= 3);
});

test('방·관계 구독은 서버가 한 번 답하기 전의 사본을 넘기지 않는다', () => {
  const b = fresh(); const got = [];
  b.subscribeRoom((r) => got.push(r.settings.classCount));
  b.subscribeRelations((rs) => got.push(rs[0].note));
  const [room, rels] = listeners;
  const roomSnap = (fromCache, classCount) => ({ metadata: { fromCache }, exists: () => true, data: () => ({ settings: { classCount } }) });
  const relSnap = (fromCache, note) => ({ metadata: { fromCache }, docs: [{ id: 'r', data: () => ({ note }) }] });
  room.fn(roomSnap(true, 2)); rels.fn(relSnap(true, '이전 사본(가상)'));
  assert.deepEqual(got, []);
  room.fn(roomSnap(false, 5)); rels.fn(relSnap(false, '가상메모'));
  assert.deepEqual(got, [5, '가상메모']);
  room.fn(roomSnap(true, 6)); // 한 번 서버를 본 뒤에는 끊긴 동안의 내 수정도 보여 준다
  assert.deepEqual(got, [5, '가상메모', 6]);
});

test('같은 칸은 나중 값이 남고 다른 칸은 보존, 이미 채운 등급은 건너뜀, 관계 바꾸기는 한 묶음', async () => {
  const b = fresh(); data.set(stu(0), { grade: 1, newClass: 1 });
  beforeCommit = () => data.set(stu(0), { grade: 2, newClass: 3 });
  await b.applyNewClasses({ s0: 2 });
  assert.deepEqual(data.get(stu(0)), { grade: 2, newClass: 2, updatedBy: 'owner@example.com', updatedAt: 0, updatedField: 'newClass' });
  assert.equal(await b.markGradeZero(['s0']), 0);
  data.set(rel(0), relation());
  await b.replaceRelation('r0', relation());
  assert.equal(sizes.at(-1), 2);
});
