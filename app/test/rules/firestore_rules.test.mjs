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
  await assertFails(ref.update(cell(HOMEROOM, 'grade', -4)));
  await assertFails(ref.update(cell(HOMEROOM, 'grade', 1.5)));
  await assertFails(ref.update(cell(HOMEROOM, 'grade', '1')));
  await assertFails(ref.update(cell(HOMEROOM, 'score', 1001)));
  await assertFails(ref.update(cell(HOMEROOM, 'score', '90')));
  await assertFails(ref.update(cell(HOMEROOM, 'note', '가'.repeat(501))));
  await assertFails(ref.update(cell(HOMEROOM, 'name', 'ㄱ'.repeat(41))));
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

test('명단에서 빠진 뒤에는 읽기·수정 모두 거부', async () => {
  await assertSucceeds(owner().doc(`rooms/main/members/${HOMEROOM}`).delete());
  const db = hr();
  await assertFails(db.doc('rooms/main').get());
  await assertFails(db.doc('rooms/main/students/s1').get());
  await assertFails(db.collection('rooms/main/students').get());
  await assertFails(db.doc('rooms/main/students/s1').update(cell(HOMEROOM, 'grade', 1)));
});
