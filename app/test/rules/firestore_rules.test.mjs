// firestore_rules.test.mjs — 보안 규칙(firestore.rules) 시험. Firestore 에뮬레이터 + @firebase/rules-unit-testing.
// 실행: npm.cmd run test:rules (firebase-tools 가 에뮬레이터를 띄우고 FIRESTORE_EMULATOR_HOST 를 넘겨 준다).
// 모든 계정·학생은 가상(example.com, "(가상)" 이름)이다.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';

const here = path.dirname(fileURLToPath(import.meta.url));
const RULES = fs.readFileSync(path.resolve(here, '..', '..', 'firestore.rules'), 'utf8');
const TS = () => firebase.firestore.FieldValue.serverTimestamp();
firebase.firestore.setLogLevel('silent'); // 의도한 거부(PERMISSION_DENIED) 로그를 숨긴다

const OWNER = 'owner@example.com';
const HOMEROOM = 'homeroom.b@example.com';
const STRANGER = 'stranger@example.com';

let env;
const as = (uid, email, verified = true) => env.authenticatedContext(uid, { email, email_verified: verified }).firestore();
const owner = () => as('u-owner', OWNER);
const hr = () => as('u-b', HOMEROOM);
const hrUnverified = () => as('u-b-unverified', HOMEROOM, false);
const stranger = () => as('u-c', STRANGER);
const anon = () => env.unauthenticatedContext().firestore();

const student = (by, extra = {}) => ({
  prevClass: 1, number: 1, name: '김가람(가상)', gender: '남', score: null, grade: null, note: '', newClass: null,
  updatedBy: by, updatedAt: TS(), updatedField: 'create', ...extra,
});
const cell = (by, field, value) => ({ [field]: value, updatedBy: by, updatedAt: TS(), updatedField: field });

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-class-assignment', firestore: { rules: RULES } });
  await env.clearFirestore();
});
after(async () => { await env?.cleanup(); });

test('방이 없을 때: 비로그인·이메일 미확인은 거부, 로그인한 사람은 "없음"을 확인할 수 있다', async () => {
  await assertFails(anon().doc('rooms/main').get());
  await assertFails(hrUnverified().doc('rooms/main').get());
  await assertSucceeds(stranger().doc('rooms/main').get());
  await assertFails(stranger().doc('rooms/other').get());
});

test('방 만들기: main 만, 내 이메일로만, 이미 있으면 남이 못 만든다', async () => {
  await assertFails(owner().doc('rooms/other').set({ title: '1학년', owner: OWNER, createdAt: TS() }));
  await assertFails(owner().doc('rooms/main').set({ title: '1학년', owner: STRANGER, createdAt: TS() }));
  await assertFails(anon().doc('rooms/main').set({ title: '1학년', owner: OWNER, createdAt: TS() }));
  await assertFails(hrUnverified().doc('rooms/main').set({ title: '1학년', owner: HOMEROOM, createdAt: TS() }));
  await assertFails(owner().doc('rooms/main').set({ title: '1학년', owner: OWNER, createdAt: TS(), extra: 1 }));
  await assertSucceeds(owner().doc('rooms/main').set({ title: '1학년 반편성(가상)', owner: OWNER, createdAt: TS() }));
  // 이미 있는 방에 남이 create(set) → 덮어쓰기 거부
  await assertFails(stranger().doc('rooms/main').set({ title: '가로채기', owner: STRANGER, createdAt: TS() }));
  await assertFails(hr().doc('rooms/main').set({ title: '가로채기', owner: HOMEROOM, createdAt: TS() }));
});

test('담당자: 담임 초대(소문자 이메일만)·학생 행 추가', async () => {
  await assertFails(owner().doc('rooms/main/members/Homeroom.B@example.com').set({ name: '2반 담임', addedAt: TS() }));
  await assertSucceeds(owner().doc(`rooms/main/members/${HOMEROOM}`).set({ name: '2반 담임', addedAt: TS() }));
  await assertSucceeds(owner().doc('rooms/main/students/s1').set(student(OWNER)));
  await assertSucceeds(owner().doc('rooms/main/students/s2').set(student(OWNER, { number: 2, name: '이나래(가상)', gender: '여' })));
  await assertSucceeds(owner().doc('rooms/main/students/s1').get());
  await assertSucceeds(owner().collection('rooms/main/students').get());
});

test('비로그인: 방·명단·학생 읽기와 쓰기 모두 거부', async () => {
  const db = anon();
  await assertFails(db.doc('rooms/main').get());
  await assertFails(db.doc('rooms/main/students/s1').get());
  await assertFails(db.collection('rooms/main/students').get());
  await assertFails(db.collection('rooms/main/members').get());
  await assertFails(db.doc('rooms/main/students/s1').update(cell('', 'grade', 1)));
});

test('로그인했지만 명단 밖: get·list·쓰기 거부, 스스로 명단에 넣기 거부', async () => {
  const db = stranger();
  await assertFails(db.doc('rooms/main').get());
  await assertFails(db.collection('rooms').get());
  await assertFails(db.doc('rooms/main/students/s1').get());
  await assertFails(db.collection('rooms/main/students').get());
  await assertFails(db.collection('rooms/main/members').get());
  await assertFails(db.doc('rooms/main/students/s1').update(cell(STRANGER, 'grade', 1)));
  await assertFails(db.doc('rooms/main/students/s9').set(student(STRANGER)));
  await assertFails(db.doc(`rooms/main/members/${STRANGER}`).set({ name: '나', addedAt: TS() }));
});

test('email_verified 가 거짓이면 명단에 있는 이메일이어도 거부', async () => {
  const db = hrUnverified();
  await assertFails(db.doc('rooms/main').get());
  await assertFails(db.doc('rooms/main/students/s1').get());
  await assertFails(db.collection('rooms/main/students').get());
  await assertFails(db.doc('rooms/main/students/s1').update(cell(HOMEROOM, 'grade', 1)));
});

test('구성원(담임): 방·명단·학생 읽기와 칸 수정 허용', async () => {
  const db = hr();
  await assertSucceeds(db.doc('rooms/main').get());
  await assertSucceeds(db.collection('rooms/main/members').get());
  await assertSucceeds(db.doc('rooms/main/students/s1').get());
  await assertSucceeds(db.collection('rooms/main/students').get());
  await assertSucceeds(db.doc('rooms/main/students/s1').update(cell(HOMEROOM, 'grade', -2)));
  await assertSucceeds(db.doc('rooms/main/students/s1').update(cell(HOMEROOM, 'grade', 0)));
  await assertSucceeds(db.doc('rooms/main/students/s1').update(cell(HOMEROOM, 'grade', null)));
  await assertSucceeds(db.doc('rooms/main/students/s1').update(cell(HOMEROOM, 'score', 87.5)));
  await assertSucceeds(db.doc('rooms/main/students/s1').update(cell(HOMEROOM, 'note', '가'.repeat(500))));
  await assertSucceeds(db.doc('rooms/main/students/s2').update(cell(HOMEROOM, 'newClass', 3)));
  await assertSucceeds(db.doc('rooms/main/students/s2').update(cell(HOMEROOM, 'gender', '')));
});

test('구성원: 허용 밖 필드·범위 밖 값·잘못된 종류·남의 이메일·서버 시각 아님은 거부', async () => {
  const db = hr();
  const ref = db.doc('rooms/main/students/s1');
  await assertFails(ref.update({ ...cell(HOMEROOM, 'grade', 1), secret: 'x' }));
  await assertFails(ref.update(cell(HOMEROOM, 'grade', 4)));
  await assertSucceeds(ref.update(cell(HOMEROOM, 'grade', -4)));
  await assertFails(ref.update(cell(HOMEROOM, 'grade', -5)));
  await assertFails(ref.update(cell(HOMEROOM, 'grade', 1.5)));
  await assertFails(ref.update(cell(HOMEROOM, 'grade', '1')));
  await assertFails(ref.update(cell(HOMEROOM, 'score', 1001)));
  await assertFails(ref.update(cell(HOMEROOM, 'score', '90')));
  await assertFails(ref.update(cell(HOMEROOM, 'note', '가'.repeat(501))));
  await assertSucceeds(ref.update(cell(HOMEROOM, 'name', 'ㄱ'.repeat(80))));
  await assertFails(ref.update(cell(HOMEROOM, 'name', 'ㄱ'.repeat(81))));
  await assertFails(ref.update(cell(HOMEROOM, 'gender', '기타')));
  await assertFails(ref.update(cell(HOMEROOM, 'prevClass', 0)));
  await assertFails(ref.update(cell(HOMEROOM, 'newClass', 31)));
  await assertFails(ref.update(cell(OWNER, 'grade', 1)), '남의 이메일로 updatedBy');
  await assertFails(ref.update({ grade: 1, updatedBy: HOMEROOM, updatedAt: new Date(0), updatedField: 'grade' }));
  await assertFails(ref.update({ grade: 1 }), '수정자 표시 없이');
  await assertFails(ref.update({ name: firebase.firestore.FieldValue.delete(), updatedBy: HOMEROOM, updatedAt: TS(), updatedField: 'name' }));
});

test('구성원: 한 번에 한 칸만 — 여러 칸·행 전체 다시 쓰기·없는 칸 이름은 거부(다른 선생님이 고친 칸을 되돌리지 못함)', async () => {
  const ref = hr().doc('rooms/main/students/s1');
  await assertSucceeds(owner().doc('rooms/main/students/s1').update(cell(OWNER, 'score', 85)));
  // 오래된 화면 값으로 행 전체를 다시 쓰기(성적을 빈 값으로 되돌림)
  await assertFails(ref.set(student(HOMEROOM, { note: '메모(가상)', updatedField: 'note' })));
  await assertFails(ref.update({ ...cell(HOMEROOM, 'note', '메모(가상)'), score: null }));
  await assertFails(ref.update({ ...cell(HOMEROOM, 'note', '메모(가상)'), grade: 2 }));
  // 없는 칸 이름, 실제로 바꾼 칸과 다른 칸 이름
  await assertFails(ref.update({ note: '메모(가상)', updatedBy: HOMEROOM, updatedAt: TS(), updatedField: 'nothing' }));
  await assertFails(ref.update({ note: '메모(가상)', updatedBy: HOMEROOM, updatedAt: TS(), updatedField: 'grade' }));
  await assertSucceeds(ref.update(cell(HOMEROOM, 'note', '메모(가상)')));
  const snap = await owner().doc('rooms/main/students/s1').get();
  assert.equal(snap.data().score, 85, '담당자가 넣은 성적이 그대로 남아야 한다');
  assert.equal(snap.data().note, '메모(가상)');
});

test('학생 표시(다문화·특수반): 구성원은 하나씩 켜고 끄고, 표시가 없는 예전 문서도 그대로 쓴다', async () => {
  const ref = hr().doc('rooms/main/students/s1');
  assert.equal('multicultural' in (await ref.get()).data(), false, 's1 은 표시가 없는 예전 모양');
  for (const key of ['multicultural', 'specialClass']) {
    for (const on of [true, false, true]) await assertSucceeds(ref.update(cell(HOMEROOM, key, on)));
    for (const bad of ['O', 1, null]) await assertFails(ref.update(cell(HOMEROOM, key, bad)), `${key} ${bad}`);
  }
  await assertFails(ref.update({ ...cell(HOMEROOM, 'multicultural', false), specialClass: false }), '두 표시를 한꺼번에');
  await assertFails(ref.update({ ...cell(HOMEROOM, 'grade', 1), multicultural: false }), '다른 칸에 끼워 넣기');
  await assertSucceeds(ref.update(cell(HOMEROOM, 'grade', 1)), '표시가 있는 학생의 다른 칸');
  await assertFails(stranger().doc('rooms/main/students/s1').update(cell(STRANGER, 'multicultural', true)));
  const saved = (await ref.get()).data();
  assert.deepEqual([saved.multicultural, saved.specialClass], [true, true]);
  // 명단 가져오기는 표시를 켠 채로 학생을 만든다
  const made = owner().doc('rooms/main/students/marked');
  await assertFails(made.set(student(OWNER, { number: 20, multicultural: 'O' })));
  await assertFails(made.set(student(OWNER, { number: 20, sameName: true })), '없는 표시');
  await assertSucceeds(made.set(student(OWNER, { number: 20, multicultural: true })));
  await assertFails(made.update({ multicultural: false, updatedBy: OWNER, updatedAt: TS(), updatedField: 'import' }), '기초 반 연결은 표시를 못 바꾼다');
  await assertSucceeds(made.delete());
});

test('방 문서 없이 명단만 남은 다른 방: 그 계정도 학생·명단을 읽지 못한다', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc(`rooms/other/members/${STRANGER}`).set({ name: '남은 명단', addedAt: new Date() });
  });
  const db = stranger();
  await assertFails(db.collection('rooms/other/students').get());
  await assertFails(db.collection('rooms/other/members').get());
  await assertFails(db.doc('rooms/other/students/x').get());
});

test('담임: 행 추가·삭제·명단 수정·방 수정 거부', async () => {
  const db = hr();
  await assertFails(db.doc('rooms/main/students/s3').set(student(HOMEROOM)));
  await assertFails(db.collection('rooms/main/students').add(student(HOMEROOM)));
  await assertFails(db.doc('rooms/main/students/s1').delete());
  await assertFails(db.doc(`rooms/main/members/${STRANGER}`).set({ name: '친구', addedAt: TS() }));
  await assertFails(db.doc(`rooms/main/members/${HOMEROOM}`).delete());
  await assertFails(db.doc('rooms/main').update({ title: '바꿈' }));
  await assertFails(db.doc('rooms/main').delete());
});

test('담당자: 방 제목 수정은 되고 담당자 바꾸기·방 삭제·방 목록은 거부, 잘못된 행은 못 만든다', async () => {
  const db = owner();
  await assertSucceeds(db.doc('rooms/main').update({ title: '1학년 반편성(가상) 수정' }));
  await assertFails(db.doc('rooms/main').update({ owner: STRANGER }));
  await assertFails(db.doc('rooms/main').delete());
  await assertFails(db.collection('rooms').get());
  await assertFails(db.doc('rooms/main/students/bad').set(student(OWNER, { grade: 9 })));
  await assertFails(db.doc('rooms/main/students/bad').set(student(HOMEROOM)));
  await assertSucceeds(db.doc('rooms/main/students/s3').set(student(OWNER, { number: 3 })));
  await assertSucceeds(db.doc('rooms/main/students/s3').delete());
});

test('그 밖의 경로는 담당자도 거부', async () => {
  await assertFails(owner().doc('other/x').set({ a: 1 }));
  await assertFails(owner().doc('other/x').get());
  await assertFails(owner().doc('rooms/main/secret/x').set({ a: 1 }));
  await assertFails(hr().doc('rooms/main/secret/x').get());
});

// ── 반편성 기능(설계 03 2절): 기초 반·가져오기 반영·편성 설정·관계 ──
const HOMEROOM2 = 'homeroom.c@example.com';
const hr2 = () => as('u-c2', HOMEROOM2);
const rel = (by, extra = {}) => ({ type: 'must_separate', members: ['s1', 's2'], note: '', createdBy: by, createdAt: TS(), ...extra });
const SETTINGS = { classCount: 5, mode: 'repair', scoreKind: 'rank', repair: { sizeTolerance: 0, genderTolerance: 1, limitAcademic: true, softMoveBudget: null, netTolerance: 5, resolvePreferred: true, relieveBurden: false } };

test('기초 반: 담당자는 만들 때 넣을 수 있고, 기초 반 없는 예전 문서의 칸 수정은 그대로 된다', async () => {
  await assertSucceeds(owner().doc(`rooms/main/members/${HOMEROOM2}`).set({ name: '3반 담임', addedAt: TS() }));
  await assertSucceeds(owner().doc('rooms/main/students/b1').set(student(OWNER, { number: 11, baseClass: 2, newClass: 2 })));
  await assertSucceeds(owner().doc('rooms/main/students/b2').set(student(OWNER, { number: 12, baseClass: null })));
  await assertFails(owner().doc('rooms/main/students/b3').set(student(OWNER, { number: 13, baseClass: 31 })));
  await assertFails(owner().doc('rooms/main/students/b3').set(student(OWNER, { number: 13, baseClass: 0 })));
  await assertFails(owner().doc('rooms/main/students/b3').set(student(OWNER, { number: 13, baseClass: '2' })));
  // 기초 반 필드가 아예 없는 예전 문서(s1)와 기초 반이 있는 문서(b1) 모두 담임 칸 수정 가능
  const s1 = await owner().doc('rooms/main/students/s1').get();
  assert.equal('baseClass' in s1.data(), false, 's1 은 기초 반 필드가 없는 예전 모양');
  await assertSucceeds(hr().doc('rooms/main/students/s1').update(cell(HOMEROOM, 'grade', 1)));
  await assertSucceeds(hr().doc('rooms/main/students/b1').update(cell(HOMEROOM, 'grade', -1)));
  await assertSucceeds(hr().doc('rooms/main/students/b1').update(cell(HOMEROOM, 'newClass', 4)));
});

test('기초 반: 담임은 못 바꾸고(어떤 방법으로도), 가져오기 반영(import)도 못 한다', async () => {
  const ref = hr().doc('rooms/main/students/b1');
  await assertFails(ref.update(cell(HOMEROOM, 'baseClass', 3)));
  await assertFails(ref.update({ ...cell(HOMEROOM, 'grade', 2), baseClass: 3 }));
  await assertFails(ref.update({ baseClass: 3, updatedBy: HOMEROOM, updatedAt: TS(), updatedField: 'import' }));
  await assertFails(ref.update({ baseClass: firebase.firestore.FieldValue.delete(), updatedBy: HOMEROOM, updatedAt: TS(), updatedField: 'grade' }));
  await assertFails(hr().doc('rooms/main/students/s1').update({ ...cell(HOMEROOM, 'grade', 2), baseClass: 1 }), '예전 문서에 기초 반 끼워 넣기');
  const snap = await owner().doc('rooms/main/students/b1').get();
  assert.equal(snap.data().baseClass, 2);
});

test('가져오기 반영(import): 담당자는 기초 반·새 반·성적만 한 번에 바꿀 수 있다', async () => {
  const db = owner();
  const imp = (extra) => ({ updatedBy: OWNER, updatedAt: TS(), updatedField: 'import', ...extra });
  await assertSucceeds(db.doc('rooms/main/students/b2').update(imp({ baseClass: 3, newClass: 3, score: 412 })));
  await assertSucceeds(db.doc('rooms/main/students/s1').update(imp({ baseClass: 1, newClass: 1 })), '기초 반이 없던 예전 문서에도 넣을 수 있다');
  await assertFails(db.doc('rooms/main/students/b2').update(imp({ baseClass: 3, name: '바꿈(가상)' })));
  await assertFails(db.doc('rooms/main/students/b2').update(imp({ baseClass: 3, grade: 1 })));
  await assertFails(db.doc('rooms/main/students/b2').update(imp({ note: '메모' })));
  await assertFails(db.doc('rooms/main/students/b2').update(imp({ baseClass: 31 })));
  await assertFails(db.doc('rooms/main/students/b2').update(imp({ baseClass: 2, extra: 1 })));
  await assertFails(db.doc('rooms/main/students/b2').update({ baseClass: 2, updatedBy: HOMEROOM, updatedAt: TS(), updatedField: 'import' }), '남의 이메일');
  const snap = await db.doc('rooms/main/students/b2').get();
  assert.deepEqual([snap.data().baseClass, snap.data().newClass, snap.data().score], [3, 3, 412]);
});

test('편성 설정: 담당자만 모양에 맞게 바꾸고, 담임은 못 바꾸며, 방의 담당자·만든 시각은 여전히 못 바꾼다', async () => {
  const db = owner();
  await assertFails(hr().doc('rooms/main').update({ settings: SETTINGS }));
  await assertFails(hr2().doc('rooms/main').update({ settings: { classCount: 5, mode: 'full', scoreKind: 'score' } }));
  await assertSucceeds(db.doc('rooms/main').update({ settings: SETTINGS }));
  await assertSucceeds(db.doc('rooms/main').update({ settings: { classCount: 6, mode: 'full', scoreKind: 'score' } }));
  await assertSucceeds(db.doc('rooms/main').update({ title: '1학년 반편성(가상)', settings: { classCount: 5, mode: 'repair', scoreKind: 'rank', repair: { softMoveBudget: 4 } } }));
  await assertSucceeds(db.doc('rooms/main').update({ settings: { ...SETTINGS, emphasis: { academic: 'off', burden: 'weak', net: 'strong', mixing: 'normal' } } }));
  for (const emphasis of [{ net: 'off' }, { mixing: 5 }, { other: 'weak' }, { academic: 'invalid' }, { burden: 'off' }]) {
    await assertFails(db.doc('rooms/main').update({ settings: { ...SETTINGS, emphasis } }));
  }
  for (const netTolerance of [1, 7, 15]) {
    await assertSucceeds(db.doc('rooms/main').update({ settings: { ...SETTINGS, repair: { netTolerance } } }));
    assert.equal((await db.doc('rooms/main').get()).data().settings.repair.netTolerance, netTolerance);
  }
  for (const bad of [
    { classCount: 1, mode: 'full', scoreKind: 'score' },
    { classCount: 21, mode: 'full', scoreKind: 'score' },
    { classCount: 5.5, mode: 'full', scoreKind: 'score' },
    { classCount: 5, mode: 'mix', scoreKind: 'score' },
    { classCount: 5, mode: 'full', scoreKind: 'grade' },
    { classCount: 5, mode: 'full' },
    { classCount: 5, mode: 'full', scoreKind: 'score', extra: 1 },
    { classCount: 5, mode: 'repair', scoreKind: 'score', repair: { sizeTolerance: 3 } },
    { classCount: 5, mode: 'repair', scoreKind: 'score', repair: { softMoveBudget: 51 } },
    ...[0, 16, 3.5, '5'].map(netTolerance => ({ ...SETTINGS, repair: { netTolerance } })),
    { classCount: 5, mode: 'repair', scoreKind: 'score', repair: { limitAcademic: 'yes' } },
    { classCount: 5, mode: 'repair', scoreKind: 'score', repair: { other: true } },
    'repair',
  ]) await assertFails(db.doc('rooms/main').update({ settings: bad }), JSON.stringify(bad));
  await assertFails(db.doc('rooms/main').update({ settings: SETTINGS, owner: STRANGER }));
  await assertFails(db.doc('rooms/main').update({ settings: SETTINGS, createdAt: TS() }));
  await assertFails(db.doc('rooms/main').update({ settings: SETTINGS, extra: 1 }));
  const room = (await db.doc('rooms/main').get()).data();
  assert.equal(room.owner, OWNER);
  assert.equal(room.settings.classCount, 5);
});

test('관계: 구성원은 모양에 맞게 내 이름으로만 만들고, 수정은 아무도 못 한다', async () => {
  const col = hr().collection('rooms/main/relations');
  await assertSucceeds(hr().doc('rooms/main/relations/r1').set(rel(HOMEROOM)));
  await assertSucceeds(hr2().doc('rooms/main/relations/r2').set(rel(HOMEROOM2, { type: 'prefer_together', members: ['s1', 'b1'], note: '가'.repeat(200) })));
  await assertSucceeds(hr().doc('rooms/main/relations/r3').set(rel(HOMEROOM, { type: 'must_together', members: ['s1', 's2', 'b1', 'b2', 'x5', 'x6'] })));
  await assertSucceeds(hr().doc('rooms/main/relations/r4').set(rel(HOMEROOM, { type: 'fixed', members: ['b1'], classNo: 3 })));
  await assertSucceeds(owner().doc('rooms/main/relations/r5').set(rel(OWNER, { type: 'prefer_separate' })));
  // 위조·모양 위반
  await assertFails(col.add(rel(HOMEROOM2)), 'createdBy 위조');
  await assertFails(col.add(rel(HOMEROOM, { createdAt: new Date(0) })), '서버 시각 아님');
  await assertFails(col.add({ type: 'must_separate', members: ['s1', 's2'], note: '', createdBy: HOMEROOM }), 'createdAt 없음');
  for (const bad of [
    { type: 'friend' },
    { members: ['s1'] },
    { members: ['s1', 's1'] },
    { members: ['s1', 's2', 'b1', 'b2', 'x5', 'x6', 'x7'] },
    { members: [] },
    { members: 's1,s2' },
    { members: ['s1', 7] },
    { members: ['s1', ''] },
    { type: 'prefer_separate', members: ['s1', 's2', 'b1'] },
    { type: 'prefer_together', members: ['s1'] },
    { type: 'fixed', members: ['b1'] },
    { type: 'fixed', members: ['b1'], classNo: 31 },
    { type: 'fixed', members: ['b1'], classNo: '3' },
    { type: 'fixed', members: ['b1', 's1'], classNo: 3 },
    { classNo: 2 },
    { note: '가'.repeat(201) },
    { note: null },
    { reason: '사유' },
  ]) await assertFails(col.add(rel(HOMEROOM, bad)), JSON.stringify(bad));
  // 수정 없음(만든 사람·담당자 모두)
  await assertFails(hr().doc('rooms/main/relations/r1').update({ note: '바꿈' }));
  await assertFails(owner().doc('rooms/main/relations/r1').update({ note: '바꿈' }));
  await assertFails(hr().doc('rooms/main/relations/r1').set(rel(HOMEROOM, { type: 'must_together' })), '덮어쓰기(set)도 수정');
  const all = await hr().collection('rooms/main/relations').get();
  assert.equal(all.size, 5);
});

test('관계: 남친/여친은 두 명 사이에만 만든다', async () => {
  const couple = (extra) => rel(HOMEROOM, { type: 'couple', ...extra });
  const ref = hr().doc('rooms/main/relations/couple');
  await assertSucceeds(ref.set(couple()));
  await assertFails(ref.update({ note: '바꿈' }));
  await assertSucceeds(ref.delete());
  const col = hr().collection('rooms/main/relations');
  for (const bad of [{ members: ['s1'] }, { members: ['s1', 's2', 'b1'] }, { members: ['s1', 's1'] }, { classNo: 1 }, { splitAt: 1 }, { createdBy: HOMEROOM2 }]) {
    await assertFails(col.add(couple(bad)), JSON.stringify(bad));
  }
});

test('관계: 그룹 대 그룹은 한 그룹 1~6명일 때만 만들고, 나누는 자리(splitAt)는 이 종류에만 적는다', async () => {
  const col = hr().collection('rooms/main/relations');
  const ids = (n) => Array.from({ length: n }, (_, i) => `g${i}`);
  const groups = (left, right, extra = {}) => rel(HOMEROOM, { type: 'must_separate_groups', members: ids(left + right), splitAt: left, ...extra });
  const swapped = (i, value) => ids(12).map((id, j) => (j === i ? value : id));
  for (const [left, right] of [[1, 1], [2, 3], [6, 1], [1, 6], [6, 6]]) {
    const ref = hr().doc(`rooms/main/relations/group-${left}-${right}`);
    await assertSucceeds(ref.set(groups(left, right)));
    const saved = (await ref.get()).data();
    assert.deepEqual([saved.splitAt, saved.members], [left, ids(left + right)]);
    await assertFails(ref.update({ splitAt: 1, note: '바꿈' }), '만든 뒤에는 못 고친다');
    await assertSucceeds(ref.delete());
  }
  const noSplit = groups(2, 2); delete noSplit.splitAt;
  for (const [why, doc] of [
    ['나누는 자리 없음', noSplit],
    ['앞 그룹 0명', groups(0, 2)], ['상대 그룹 0명', groups(2, 0)], ['앞 그룹 7명', groups(7, 1)], ['상대 그룹 7명', groups(1, 7)], ['모두 13명', groups(6, 7)],
    ['음수', groups(2, 2, { splitAt: -1 })], ['정수 아님', groups(2, 2, { splitAt: 1.5 })], ['글자', groups(2, 2, { splitAt: '2' })], ['빈 값', groups(2, 2, { splitAt: null })],
    ['같은 학생이 두 그룹에', groups(2, 2, { members: ['g0', 'g1', 'g2', 'g0'] })],
    ['반 번호를 함께 적음', groups(2, 2, { classNo: 1 })], ['모르는 칸', groups(2, 2, { reason: '사유' })], ['남의 이름으로', groups(2, 2, { createdBy: HOMEROOM2 })],
    ...[6, 7, 8, 9, 10, 11].flatMap((i) => [[`${i + 1}번째 학생이 빈 글자`, groups(6, 6, { members: swapped(i, '') })], [`${i + 1}번째 학생이 숫자`, groups(6, 6, { members: swapped(i, 7) })]]),
    ['꼭 다른 반에 나누는 자리', rel(HOMEROOM, { splitAt: 1 })],
    ['되도록 다른 반에 나누는 자리', rel(HOMEROOM, { type: 'prefer_separate', splitAt: 1 })],
    ['새 반 고정에 나누는 자리', rel(HOMEROOM, { type: 'fixed', members: ['b1'], classNo: 3, splitAt: 1 })],
    ['꼭 같은 반 7명', rel(HOMEROOM, { type: 'must_together', members: ids(7) })],
  ]) await assertFails(col.add(doc), why);
  await assertFails(stranger().collection('rooms/main/relations').add({ ...groups(2, 2), createdBy: STRANGER }), '외부인');
});

test('관계: 지우기는 만든 사람 또는 담당자만', async () => {
  await assertFails(hr2().doc('rooms/main/relations/r1').delete(), '남이 만든 관계');
  await assertFails(hr().doc('rooms/main/relations/r2').delete(), '남이 만든 관계');
  await assertSucceeds(hr().doc('rooms/main/relations/r1').delete());
  await assertSucceeds(owner().doc('rooms/main/relations/r2').delete());
  await assertSucceeds(hr2().doc('rooms/main/relations/r2').get().then((s) => { assert.equal(s.exists, false); }));
});

test('관계·설정: 외부인·비로그인·이메일 미확인은 읽지도 쓰지도 못한다', async () => {
  for (const [db, who] of [[stranger(), STRANGER], [anon(), ''], [hrUnverified(), HOMEROOM]]) {
    await assertFails(db.collection('rooms/main/relations').get());
    await assertFails(db.doc('rooms/main/relations/r3').get());
    await assertFails(db.collection('rooms/main/relations').add(rel(who)));
    await assertFails(db.doc('rooms/main/relations/r3').delete());
    await assertFails(db.doc('rooms/main').get(), '방 문서(설정 포함) 읽기');
    await assertFails(db.doc('rooms/main').update({ settings: SETTINGS }));
  }
  // 방 문서 없이 명단만 남은 다른 방에서도 관계를 못 본다
  await assertFails(stranger().collection('rooms/other/relations').get());
  await assertFails(stranger().collection('rooms/other/relations').add(rel(STRANGER)));
});

test('명단에서 빠진 뒤에는 읽기·수정 모두 거부', async () => {
  await assertSucceeds(owner().doc(`rooms/main/members/${HOMEROOM}`).delete());
  const db = hr();
  await assertFails(db.doc('rooms/main').get());
  await assertFails(db.doc('rooms/main/students/s1').get());
  await assertFails(db.collection('rooms/main/students').get());
  await assertFails(db.doc('rooms/main/students/s1').update(cell(HOMEROOM, 'grade', 1)));
});

test('명단에서 빠진 담임은 관계를 읽거나 만들거나 지우지 못한다(자기가 만든 것도)', async () => {
  await assertSucceeds(hr2().doc('rooms/main/relations/r6').set(rel(HOMEROOM2)));
  await assertSucceeds(owner().doc(`rooms/main/members/${HOMEROOM2}`).delete());
  const db = hr2();
  await assertFails(db.collection('rooms/main/relations').get());
  await assertFails(db.collection('rooms/main/relations').add(rel(HOMEROOM2)));
  await assertFails(db.doc('rooms/main/relations/r6').delete());
});

test('한꺼번에 쓰기(batch): 담임의 새 반 150명 반영·담당자의 가져오기 반영·학생과 그 관계 함께 지우기', async () => {
  const HR3 = 'homeroom.d@example.com';
  const hr3 = () => as('u-d', HR3);
  await assertSucceeds(owner().doc(`rooms/main/members/${HR3}`).set({ name: '4반 담임', addedAt: TS() }));
  const o = owner();
  const ids = Array.from({ length: 150 }, (_, i) => `m${i}`);
  const make = o.batch();
  ids.forEach((id, i) => make.set(o.doc(`rooms/main/students/${id}`), student(OWNER, { prevClass: 9, number: (i % 99) + 1, baseClass: 1, newClass: 1 })));
  await assertSucceeds(make.commit());
  const db = hr3();
  const move = db.batch();
  for (const id of ids) move.update(db.doc(`rooms/main/students/${id}`), cell(HR3, 'newClass', 2));
  await assertSucceeds(move.commit());
  const grade = db.batch();
  for (const id of ids) grade.update(db.doc(`rooms/main/students/${id}`), cell(HR3, 'grade', 0));
  await assertSucceeds(grade.commit());
  const sneaky = db.batch();
  sneaky.update(db.doc('rooms/main/students/m0'), cell(HR3, 'newClass', 3));
  sneaky.update(db.doc('rooms/main/students/m1'), { baseClass: 3, updatedBy: HR3, updatedAt: TS(), updatedField: 'import' });
  await assertFails(sneaky.commit(), '하나라도 어긋나면 batch 전체가 거부');
  const imp = o.batch();
  for (const id of ids) imp.update(o.doc(`rooms/main/students/${id}`), { baseClass: 4, newClass: 4, updatedBy: OWNER, updatedAt: TS(), updatedField: 'import' });
  await assertSucceeds(imp.commit());
  await assertSucceeds(db.doc('rooms/main/relations/m-rel').set(rel(HR3, { members: ['m0', 'm1'] })));
  const del = o.batch();
  del.delete(o.doc('rooms/main/relations/m-rel'));
  del.delete(o.doc('rooms/main/students/m0'));
  await assertSucceeds(del.commit());
  const m1 = (await o.doc('rooms/main/students/m1').get()).data();
  assert.deepEqual([m1.baseClass, m1.newClass, m1.grade], [4, 4, 0]);
});

test('명단 통째로 바꾸기(batch 하나): 이전 학생·관계를 지우고 표시가 든 새 명단과 관계를 함께 만든다', async () => {
  const o = owner();
  const count = async (col) => (await o.collection(`rooms/main/${col}`).get()).size;
  const wipe = async (batch) => { for (const col of ['relations', 'students']) for (const d of (await o.collection(`rooms/main/${col}`).get()).docs) batch.delete(d.ref); };
  const ids = Array.from({ length: 134 }, (_, i) => `n${i}`);
  const relations = [
    ...Array.from({ length: 9 }, (_, i) => ({ type: 'must_separate', members: ids.slice(i * 6, i * 6 + 6) })),
    { type: 'must_separate_groups', members: ids.slice(60, 72), splitAt: 6 }, { type: 'must_together', members: ids.slice(80, 84) },
    ...Array.from({ length: 5 }, (_, i) => ({ type: 'couple', members: ids.slice(90 + i * 2, 92 + i * 2) })),
    { type: 'prefer_separate', members: ['n101', 'n102'], note: '동명이인' }, { type: 'fixed', members: ['n103'], classNo: 6 },
  ];
  const replace = async (bad = {}) => {
    const batch = o.batch();
    await wipe(batch);
    ids.forEach((id, i) => batch.set(o.doc(`rooms/main/students/${id}`), student(OWNER, {
      prevClass: i % 7 + 1, number: Math.floor(i / 7) + 1, name: i ? `새가상${i}(가상)` : '가'.repeat(48), score: 477.25,
      ...(i % 10 === 0 && { multicultural: true }), ...(i % 30 === 0 && { specialClass: true }),
    })));
    relations.forEach((r, i) => batch.set(o.doc(`rooms/main/relations/n${i}`), rel(OWNER, { ...r, ...(i === relations.length - 1 && bad) })));
    return batch.commit();
  };
  const before = [await count('students'), await count('relations')];
  await assertFails(replace({ classNo: 31 }), '관계 하나라도 어긋나면 전체가 거부');
  assert.deepEqual([await count('students'), await count('relations')], before, '거부되면 이전 명단이 그대로 남는다');
  await assertSucceeds(replace());
  assert.deepEqual([await count('students'), await count('relations')], [134, relations.length]);
});
