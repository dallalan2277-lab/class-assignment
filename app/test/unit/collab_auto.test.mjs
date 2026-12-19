// collab_auto.test.mjs — 표 자료로 자동 편성(autoAssign.mjs) 단위 시험. 합성(가상) 학생만 쓴다.
// Node 에는 Web Worker 가 없으므로, 옛 Worker 처리기(createEngineHandler)를 그대로 쓰는 가짜 Worker 를 주입한다
// (메시지 규약 READY → RUN_* → PROGRESS/RESULT 는 실제와 같음). 최소 이동 증명 시험에서 HiGHS를 켠다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runAuto } from '../../src/collab/autoAssign.mjs';
import { analyzeSheet } from '../../src/collab/analysis.mjs';
import { verifyPlan } from '../../src/collab/verifyPlan.mjs';
import { buildInstance } from '../../src/collab/toInstance.mjs';
import { demoSheet, compareStudents } from '../../src/collab/cells.mjs';
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';
import { solveMoves } from '../../src/core/engine/repair/highs.mjs';

function fakeWorker({ reply = null, log = null, loadHighs = false } = {}) {
  const w = { terminated: false, terminate() { this.terminated = true; } };
  const post = (data) => { if (!w.terminated) w.onmessage?.({ data }); };
  const handle = createEngineHandler(post, { loadHighs });
  w.postMessage = (msg) => { log?.push(msg); if (reply) queueMicrotask(() => post({ requestId: msg.requestId, ...reply(msg) })); else handle(msg); };
  queueMicrotask(() => post({ type: 'READY' }));
  return w;
}
const factory = (opts) => { const made = []; const f = () => { const w = fakeWorker(opts); made.push(w); return w; }; f.made = made; return f; };

function demo() {
  const d = demoSheet();
  const students = d.students.map((s, i) => ({ id: `d${i}`, ...s }));
  const relations = d.relations.map((r, j) => ({ id: `r${j}`, type: r.type, members: r.memberIdx.map((i) => `d${i}`), ...(r.classNo ? { classNo: r.classNo } : {}), note: r.note }));
  return { students, relations };
}
// 성적·등급을 시험이 직접 정하는 경우에 쓰는 고정 입력: 남·여를 따로 이전 반·번호순으로 돌려 나눈 기초 반
// (가상 명단이 석차 지그재그로 바뀌기 전의 배정)과, 그 배정에 맞춰 고른 관계 다섯 건.
function roundRobinDemo() {
  const students = demoSheet().students.map((s, i) => ({ id: `d${i}`, ...s }));
  const idx = students.map((_, i) => i);
  const order = [...idx].sort((a, b) => compareStudents(students[a], students[b]));
  let turn = 0;
  for (const g of ['남', '여']) for (const i of order) if (students[i].gender === g) { students[i].baseClass = students[i].newClass = (turn % 5) + 1; turn += 1; }
  const used = [];
  const pick = (pred) => {
    for (const a of idx) for (const b of idx) {
      if (a < b && !used.includes(a) && !used.includes(b) && pred(students[a], students[b])) { used.push(a, b); return [a, b]; }
    }
    return null;
  };
  const pairs = [
    ['must_separate', pick((a, b) => a.baseClass === b.baseClass && a.prevClass !== b.prevClass && a.number > 3 && b.number > 3)],
    ['must_together', pick((a, b) => a.baseClass !== b.baseClass && a.gender === b.gender && a.prevClass === b.prevClass && a.number > 5)],
    ['must_together', pick((a, b) => a.baseClass === b.baseClass && a.prevClass !== b.prevClass && a.number > 8)],
    ['prefer_separate', pick((a, b) => a.baseClass === b.baseClass && a.prevClass === b.prevClass && a.number > 10)],
  ];
  const fixed = idx.find((i) => !used.includes(i) && students[i].number === 15);
  const relations = pairs.map(([type, m], j) => ({ id: `r${j}`, type, members: m.map((i) => `d${i}`), note: '연습용 예시(가상)' }));
  relations.push({ id: 'r4', type: 'fixed', members: [`d${fixed}`], classNo: students[fixed].baseClass, note: '연습용 예시(가상)' });
  return { students, relations };
}
function small(n = 12, k = 3) {
  return Array.from({ length: n }, (_, i) => ({
    id: `s${i}`, prevClass: Math.floor(i / 4) + 1, number: (i % 4) + 1, name: `학생${i}(가상)`, gender: i % 2 ? '여' : '남',
    score: null, grade: 0, note: '', newClass: (i % k) + 1, baseClass: (i % k) + 1,
  }));
}
const REPAIR3 = { classCount: 3, mode: 'repair', scoreKind: 'score' };
const classOf = (r, students) => (id) => r.assignment[id] ?? students.find((s) => s.id === id).newClass;

for (const n of [7, 3]) for (const level of ['full', 'compromise', 'balance']) {
  test(`-4 등급 ${n}명 · 가상 136명 ${level} 7개 반에 한 명씩 분산`, async () => {
    const sheet = { ...demo(), settings: { ...REPAIR3, classCount: 7, mode: level === 'full' ? 'full' : 'repair' } };
    const tied = new Set(sheet.relations.filter(r => r.type === 'must_together').flatMap(r => r.members));
    for (const s of sheet.students.filter(s => !tied.has(s.id)).slice(0, n)) s.grade = -4;
    const result = await runAuto(sheet, { workerFactory: factory({ loadHighs: level === 'compromise' }), resizeLevel: level });
    assert.ok(result.ok, result.message);
    const students = sheet.students.map(s => ({ ...s, newClass: result.assignment[s.id] }));
    const counts = analyzeSheet({ ...sheet, students }).plan.classes.map(c => c.gradeCounts[-4]);
    assert.deepEqual(counts.sort(), [...Array(7 - n).fill(0), ...Array(n).fill(1)]);
    if (level === 'compromise' && n === 7) {
      const related = new Set(sheet.relations.flatMap(r => r.members));
      const free = students.filter(s => !related.has(s.id));
      const a = free.find(s => s.grade === -4);
      const b = free.find(s => s.grade !== -4 && s.newClass !== a.newClass && s.gender === a.gender);
      [a.newClass, b.newClass] = [b.newClass, a.newClass];
      const { hard } = verifyPlan({ ...sheet, students }, { resizeLevel: level });
      assert.equal(hard.filter(h => h.code === 'RESIZE_CRITERIA' && h.text.includes('-4 등급 인원')).length, 2);
    }
  });
}

test('-4가 있을 때만 기본 가중치 6을 지도 부담 설정에 따라 조정한다', () => {
  const sheet = { students: small(), settings: { mode: 'full', classCount: 3 } };
  const weight = burden => buildInstance(sheet, { emphasis: { burden } }).instance.balance.weights['g-4'];
  assert.equal(weight('weak'), 6);
  sheet.students[0].grade = -4;
  assert.deepEqual(['weak', 'normal', 'strong'].map(weight), [1.5, 6, 12]);
});

test('필수 동반인 -4 두 명을 갈라야 하는 절충 기준은 적용하지 않고 이유를 알린다', async () => {
  const students = small(12, 2).map((s, i) => ({ ...s, grade: i < 3 ? -4 : i < 8 ? -2 : 0 }));
  const relations = [{ id: 'r', type: 'must_together', members: ['s0', 's1'] }];
  const blocked = await runAuto({ students, relations, settings: REPAIR3 },
    { workerFactory: factory({ loadHighs: true }), emphasis: { burden: 'strong' } });
  assert.equal(blocked.status, 'BLOCKED_BY_CRITERIA');
  assert.match(blocked.diagnosis.lines.join(' '), /-4 등급 인원/);
  assert.match(blocked.message, /보통/);
});

test('① 문제 없는 기초 배정안은 0명 이동(NO_CHANGE_NEEDED)', async () => {
  const { students } = demo();
  for (const s of students) s.grade = 0; // 지도 부담 집중도 없게
  const sheet = { students, relations: [], settings: { classCount: 5, mode: 'repair', scoreKind: 'score' } };
  const before = JSON.stringify(sheet);
  const f = factory();
  const r = await runAuto(sheet, { workerFactory: f, timeLimitMs: 3000 });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.status, 'NO_CHANGE_NEEDED');
  assert.deepEqual(r.changes, []);
  assert.equal(r.summary.movedCount, 0);
  assert.equal(r.summary.baseMovedCount, 0);
  assert.match(r.message, /바뀌는 학생이 없습니다/);
  assert.equal(JSON.stringify(sheet), before, '표 자료를 바꾸지 않는다');
  assert.equal(f.made.length, 1);
  assert.ok(f.made[0].terminated, 'Worker 를 끝낸다');
});

test("② '꼭 다른 반' 두 학생이 같은 반 → 보정으로 해소(맞교환 2명), 필수 위반 0", async () => {
  const students = small();
  const relations = [{ id: 'sep', type: 'must_separate', members: ['s0', 's3'], note: '' }]; // 둘 다 기초 1반
  const phases = [];
  const r = await runAuto({ students, relations, settings: REPAIR3 }, { workerFactory: factory(), timeLimitMs: 3000, onProgress: (p) => phases.push(p.phase) });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.status, 'REPAIRED');
  assert.equal(r.summary.hardBefore, 1);
  assert.equal(r.summary.hardAfter, 0);
  assert.equal(r.changes.length, 2);
  assert.equal(r.summary.minimalityProven, true, '작은 자료는 전부 세어 최소임을 확인한다');
  const c = classOf(r, students);
  assert.notEqual(c('s0'), c('s3'));
  for (const ch of r.changes) assert.equal(students.find((s) => s.id === ch.studentId).newClass, ch.from);
  // 남녀 수 허용 폭 0: 같은 성별끼리 바꿈
  const g = (id) => students.find((s) => s.id === id).gender;
  assert.equal(g(r.changes[0].studentId), g(r.changes[1].studentId));
  assert.ok(phases.length > 0, '진행 단계를 알린다');
  const after = analyzeSheet({ students: students.map((s) => ({ ...s, newClass: r.assignment[s.id] })), relations, settings: REPAIR3 });
  assert.equal(after.plan.problems.hard.length, 0);
});

test("③ '꼭 같은 반' 묶음은 갈라지지 않는다(보정·전체 자동 모두)", async () => {
  const students = small();
  const relations = [{ id: 'tog', type: 'must_together', members: ['s0', 's1', 's4'], note: '' }]; // 기초 1반·2반·2반으로 갈라짐
  const rep = await runAuto({ students, relations, settings: REPAIR3 }, { workerFactory: factory(), timeLimitMs: 3000 });
  assert.equal(rep.ok, true, rep.message);
  assert.equal(new Set(['s0', 's1', 's4'].map(classOf(rep, students))).size, 1);
  const full = await runAuto({ students, relations, settings: { ...REPAIR3, mode: 'full' } }, { workerFactory: factory(), timeLimitMs: 1500 });
  assert.equal(full.ok, true, full.message);
  assert.equal(new Set(['s0', 's1', 's4'].map((id) => full.assignment[id])).size, 1);
  assert.equal(full.summary.minimalityProven, null);
});

test('④ 전체 자동(가상 136명 5반): 정원·필수 조건(꼭 다른 반·꼭 같은 반·새 반 고정)을 모두 지킨다', async () => {
  const sheet = { ...demo(), settings: { classCount: 5, mode: 'full', scoreKind: 'score' } };
  const r = await runAuto(sheet, { workerFactory: factory(), timeLimitMs: 2500 });
  assert.equal(r.ok, true, r.message);
  assert.ok(['FEASIBLE', 'OPTIMAL'].includes(r.status));
  assert.equal(Object.keys(r.assignment).length, 136);
  const sizes = [1, 2, 3, 4, 5].map((n) => Object.values(r.assignment).filter((v) => v === n).length);
  assert.ok(sizes.every((n) => n >= 27 && n <= 28), sizes.join(','));
  for (const rel of sheet.relations) {
    const cls = rel.members.map((id) => r.assignment[id]);
    if (rel.type === 'must_separate') assert.equal(new Set(cls).size, cls.length, rel.id);
    if (rel.type === 'must_together') assert.equal(new Set(cls).size, 1, rel.id);
    if (rel.type === 'fixed') assert.equal(cls[0], rel.classNo, rel.id);
  }
  assert.equal(r.summary.hardBefore, 2);
  assert.equal(r.summary.hardAfter, 0);
  assert.equal(r.changes.length, r.summary.movedCount);
  for (const ch of r.changes) assert.notEqual(ch.from, ch.to);
});

test('⑤ 등급을 안 본 학생이 있으면 계산을 시작하지 않고(NOT_READY) 어느 학생인지 알린다', async () => {
  const students = small();
  students[7].grade = null;
  const f = factory();
  const r = await runAuto({ students, relations: [], settings: REPAIR3 }, { workerFactory: f });
  assert.deepEqual([r.ok, r.status], [false, 'NOT_READY']);
  const b = r.blockers.find((x) => x.code === 'UNREVIEWED_GRADES');
  assert.deepEqual(b.studentIds, ['s7']);
  assert.equal(f.made.length, 0, 'Worker 를 만들지 않는다');
});

test('⑥ 지워진 학생을 가리키는 관계는 건너뛰고 편성한다', async () => {
  const students = small();
  const relations = [
    { id: 'gone', type: 'must_separate', members: ['s0', 'deleted-1'], note: '' },
    { id: 'goneFix', type: 'fixed', members: ['deleted-2'], classNo: 2, note: '' },
  ];
  const r = await runAuto({ students, relations, settings: REPAIR3 }, { workerFactory: factory(), timeLimitMs: 3000 });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.status, 'NO_CHANGE_NEEDED');
});

test('⑨ 불가능한 조건: 꼭 같은 반 묶음이 정원보다 크면 ok:false 와 이유 문장(이름·관계 종류만)', async () => {
  const students = small();
  const relations = [{ id: 'big', type: 'must_together', members: ['s0', 's1', 's2', 's3', 's4'], note: '' }];
  const full = await runAuto({ students, relations, settings: { ...REPAIR3, mode: 'full' } }, { workerFactory: factory(), timeLimitMs: 1500 });
  assert.deepEqual([full.ok, full.status], [false, 'INFEASIBLE']);
  assert.match(full.message, /불가능/);
  assert.ok(full.diagnosis.lines.some((l) => /꼭 같은 반이어야 하는\(필수 동반\) 학생이 5명이라 한 반 최대 인원 4명을 넘습니다/.test(l) && l.includes('학생0(가상)(이전 1반 1번)')), full.diagnosis.lines.join('\n'));

  const rep = await runAuto({ students, relations, settings: REPAIR3 }, { workerFactory: factory(), timeLimitMs: 3000 });
  assert.equal(rep.ok, false);
  assert.equal(rep.status, 'BLOCKED_BY_CRITERIA', '필수 정원(기초 인원 ±2)으로는 가능하고 인원 유지 기준 때문에만 막힌다');
  assert.ok(rep.diagnosis.lines.length > 0);
  // 서로 모두 다른 반이어야 하는 학생 4명, 학급 3개
  const clique = [{ id: 'c', type: 'must_separate', members: ['s0', 's1', 's2', 's4'], note: '' }];
  const c = await runAuto({ students, relations: clique, settings: { ...REPAIR3, mode: 'full' } }, { workerFactory: factory(), timeLimitMs: 1500 });
  assert.deepEqual([c.ok, c.status], [false, 'INFEASIBLE']);
  assert.ok(c.diagnosis.lines.some((l) => /반이 4개 필요한데 새 학급은 3개뿐/.test(l)), c.diagnosis.lines.join('\n'));
  for (const x of [full, rep, c]) assert.doesNotMatch([x.message, ...x.diagnosis.lines].join(' '), /등급|성적|석차/);
});

test('보정 기준으로 막히면 BLOCKED_BY_CRITERIA 와 가정 계산(whatIf)', async () => {
  // 남녀 수 허용 폭 0인데, 풀려면 성별이 다른 학생끼리 바꿔야만 하는 경우: 1반 남학생 둘이 꼭 다른 반이고 다른 반 남학생은 모두 고정
  const students = small();
  const relations = [
    { id: 'sep', type: 'must_separate', members: ['s0', 's6'], note: '' }, // s0·s6: 1반 남학생
    { id: 'f1', type: 'fixed', members: ['s4'], classNo: 2, note: '' },     // 2반 남학생들 고정
    { id: 'f2', type: 'fixed', members: ['s10'], classNo: 2, note: '' },
    { id: 'f3', type: 'fixed', members: ['s2'], classNo: 3, note: '' },     // 3반 남학생들 고정
    { id: 'f4', type: 'fixed', members: ['s8'], classNo: 3, note: '' },
  ];
  const r = await runAuto({ students, relations, settings: REPAIR3 }, { workerFactory: factory(), timeLimitMs: 3000 });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'BLOCKED_BY_CRITERIA', r.message);
  assert.ok(Array.isArray(r.diagnosis.whatIf) && r.diagnosis.whatIf.length > 0);
});

test('엔진 결과를 독립 검증기로 다시 확인한다: 필수 위반이 있는 결과는 쓰지 않는다(VERIFY_FAILED)', async () => {
  const students = small();
  const relations = [{ id: 'sep', type: 'must_separate', members: ['s0', 's3'], note: '' }];
  const bad = Object.fromEntries(students.map((s) => [s.id, `N${s.newClass}`])); // 그대로(s0·s3 같은 반)
  const reply = () => ({ type: 'RESULT', result: { status: 'REPAIRED', assignment: bad, movedCount: 0, minimality: { proven: true } } });
  const r = await runAuto({ students, relations, settings: REPAIR3 }, { workerFactory: factory({ reply }) });
  assert.deepEqual([r.ok, r.status], [false, 'VERIFY_FAILED']);
  assert.ok(r.diagnosis.lines[0].includes('필수 분리'));
  const missing = () => ({ type: 'RESULT', result: { status: 'REPAIRED', assignment: { s0: 'N1' }, movedCount: 0, minimality: {} } });
  const m = await runAuto({ students, relations: [], settings: REPAIR3 }, { workerFactory: factory({ reply: missing }) });
  assert.deepEqual([m.ok, m.status], [false, 'VERIFY_FAILED']);
});

test('Worker 오류·만들기 실패·취소는 쉬운 문장으로 끝나고 Worker 를 끝낸다', async () => {
  const students = small();
  const sheet = { students, relations: [], settings: REPAIR3 };
  const f = factory({ reply: () => ({ type: 'ERROR', error: { code: 'INTERNAL', message: 'x' } }) });
  const e = await runAuto(sheet, { workerFactory: f });
  assert.deepEqual([e.ok, e.status], [false, 'ERROR']);
  assert.ok(f.made[0].terminated);
  const thrown = await runAuto(sheet, { workerFactory: () => { throw new Error('no worker'); } });
  assert.deepEqual([thrown.ok, thrown.status], [false, 'ERROR']);
  const ac = new AbortController();
  ac.abort();
  const cancelled = await runAuto(sheet, { workerFactory: factory(), signal: ac.signal });
  assert.deepEqual([cancelled.ok, cancelled.status], [false, 'CANCELLED']);
  const log = [];
  const unknown = await runAuto(sheet, { workerFactory: factory({ log, reply: () => ({ type: 'RESULT', result: { status: 'UNKNOWN', diagnosis: null } }) }) });
  assert.deepEqual([unknown.ok, unknown.status], [false, 'UNKNOWN']);
  assert.equal(log[0].type, 'RUN_REPAIR');
  assert.deepEqual(Object.keys(log[0].baseAssignment).length, 12);
});

test('5→7에서 새 반이 1~5에만 있으면 빈 학급은 필수 문제다', () => {
  const { students } = demo();
  const a = analyzeSheet({ students, settings: { mode: 'repair', classCount: 7 } });
  assert.deepEqual(a.plan.problems.hard.filter(p => p.code === 'EMPTY_CLASS').flatMap(p => p.classNos), [6, 7]);
});

test('5→7은 기초 반을 그대로 두지 않고 정원을 다시 계산한다', async () => {
  const { students } = demo();
  const sheet = { students: students.map(s => ({ ...s, grade: 0 })), settings: { mode: 'repair', classCount: 7 } };
  const r = await runAuto(sheet, { workerFactory: factory() });
  assert.equal(r.ok, true, r.message);
  assert.notEqual(r.status, 'NO_CHANGE_NEEDED');
  assert.equal(r.summary.minimumMoves, 38);
  assert.equal(r.summary.hardAfter, 0);
});

for (const [base, target] of [[5, 7], [7, 5]]) {
  test(`가상 136명 ${base}→${target} 재편성 — 각 1회, 정원·필수 관계·기초 대비·반복 실행`, async () => {
    const sheet = { ...demo(), settings: { mode: 'repair', classCount: target } };
    if (base === 7) sheet.students.forEach((s, i) => { s.newClass = s.baseClass = i % 7 + 1; });
    const run = () => runAuto(sheet, { workerFactory: factory(), seed: 1 });
    const result = await run();
    assert.ok(result.ok, result.message);
    assert.equal(result.status, 'FEASIBLE');
    assert.deepEqual(Object.keys(result.assignment).sort(), sheet.students.map(s => s.id).sort());
    const where = id => result.assignment[id];
    for (const r of sheet.relations) {
      const assigned = r.members.map(where);
      if (r.type === 'must_together') assert.equal(new Set(assigned).size, 1);
      if (r.type === 'must_separate') assert.equal(new Set(assigned).size, r.members.length);
      if (r.type === 'fixed') assert.equal(assigned[0], r.classNo);
    }
    assert.equal(result.summary.minimumMoves, 38);
    assert.equal(result.summary.baseMovedCount, sheet.students.filter(s => s.baseClass !== where(s.id)).length);
    assert.ok(result.summary.baseMovedCount >= 38);
    assert.equal(result.summary.hardAfter, 0);
    assert.deepEqual((await run()).assignment, result.assignment);
    for (const s of sheet.students) {
      s.newClass = where(s.id);
      assert.ok(s.newClass >= 1 && s.newClass <= target);
    }
    const { plan } = analyzeSheet(sheet);
    assert.equal(plan.compare.moved, result.summary.baseMovedCount);
    assert.equal(plan.classes.length, target);
    assert.ok(plan.classes.every(c => c.size >= Math.floor(136/target) && c.size <= Math.ceil(136/target)));
    assert.deepEqual(plan.problems.hard, []);
    assert.deepEqual((await run()).changes, []);
  });
}

function checkWidths(students, classes) {
  const n = students.length, k = classes.length;
  const avg = list => list.reduce((a, b) => a + b, 0) / list.length;
  const mean = avg(students.map(s => s.score));
  const sd = Math.sqrt(avg(students.map(s => (s.score - mean) ** 2)));
  for (const row of classes) {
    const group = students.filter(s => s.newClass === row.classNo);
    assert.ok(group.length >= Math.floor(n/k) && group.length <= Math.ceil(n/k));
    for (const [get, width] of [
      [s => +(s.gender === '남'), 1], [s => +(s.gender === '여'), 1],
      [s => Math.min(0, s.grade), 3], [s => Math.max(0, s.grade), 3], [s => s.grade, 3],
      [s => +(s.grade === -3), 1], [s => +(s.grade === 3), 1],
    ]) {
      const sum = list => list.reduce((a, s) => a + get(s), 0);
      assert.ok(sum(group) >= Math.floor(sum(students)/k) - width && sum(group) <= Math.ceil(sum(students)/k) + width);
    }
    assert.ok(Math.abs(avg(group.map(s => s.score)) - mean) <= sd * 0.1 + 1e-9);
  }
}

for (const [base, target] of [[5, 7], [7, 5]]) {
  test(`가상 136명 ${base}→${target} 세 단계의 이동 순서·증명·허용 폭·재실행`, async () => {
    const sheet = { ...demo(), settings: { ...REPAIR3, scoreKind: 'rank', classCount: target } };
    sheet.students.forEach((s, i) => {
      if (base === 7) s.newClass = s.baseClass = i % 7 + 1;
      s.score = (i * 53) % 136 + 1;
    });
    const moves = [];
    for (const resizeLevel of ['minimum', 'compromise', 'balance']) {
      const opts = { workerFactory: factory({ loadHighs: true }), resizeLevel };
      const result = await runAuto(sheet, opts);
      assert.ok(result.ok, result.message);
      const students = sheet.students.map(s => ({ ...s, newClass: result.assignment[s.id] }));
      const after = { ...sheet, students };
      const { plan } = analyzeSheet(after);
      assert.deepEqual(plan.problems.hard, []);
      assert.equal(plan.assigned, 136);
      assert.ok(plan.classes.every(c => c.size >= Math.floor(136/target) && c.size <= Math.ceil(136/target)));
      assert.equal(result.summary.baseMovedCount, students.filter(s => s.newClass !== s.baseClass).length);
      assert.equal(result.summary.minimumMoves, 38);
      moves.push(result.summary.baseMovedCount);
      if (resizeLevel !== 'balance') assert.equal(result.summary.minimalityProven, true);
      else assert.match(result.message, /더 적게 옮기는 방법이 있을 수 있습니다/);
      // 정원만 따진 최소(38명)보다 많이 옮길 때는 그 까닭과 차이를 함께 알린다.
      if (resizeLevel === 'minimum') {
        const extra = result.summary.baseMovedCount - 38;
        if (extra > 0) assert.match(result.message, new RegExp(`꼭 지킬 관계와 고정된 반 때문에 정원만 따질 때보다 ${extra}명 더 옮깁니다`));
        else assert.doesNotMatch(result.message, /더 옮깁니다/);
      }
      if (resizeLevel === 'compromise') {
        checkWidths(students, plan.classes);
        assert.equal(verifyPlan(after, { resizeLevel }).valid, true);
        assert.deepEqual((await runAuto(sheet, { workerFactory: opts.workerFactory })).assignment, result.assignment);
      }
      assert.deepEqual((await runAuto(after, opts)).changes, []);
    }
    // 7→5에서는 사라지는 6·7반 38명에 더해 1반에 있던 4반 고정 1명이 더 옮겨야 한다.
    assert.equal(moves[0], base === 5 ? 38 : 39);
    assert.ok(moves[0] <= moves[1] && moves[1] <= moves[2], moves.join(','));
  });
}

test('절충 폭이 막으면 해당 지표를 밝히고, 필수만 불가능하면 따로 알린다', async () => {
  const students = small(12, 2);
  const relations = [0, 2, 4, 6].map(i => ({ id: 'r' + i, type: 'fixed', classNo: 1, members: ['s' + i] }));
  const sheet = { students, relations, settings: REPAIR3 };
  const workerFactory = factory({ loadHighs: true });
  const blocked = await runAuto(sheet, { workerFactory });
  assert.equal(blocked.status, 'BLOCKED_BY_CRITERIA');
  assert.match(blocked.diagnosis.lines.join(' '), /[남여]학생 수/);
  assert.match(blocked.message, /가장 적게 옮기기.*균형 먼저/);
  assert.equal(blocked.assignment, undefined);
  assert.ok((await runAuto(sheet, { workerFactory, resizeLevel: 'minimum' })).ok);
  students.forEach((s, i) => { s.score = i === 0 ? 100 : 0; });
  const academic = await runAuto({ ...sheet, relations: [] }, { workerFactory });
  assert.equal(academic.status, 'BLOCKED_BY_CRITERIA');
  assert.match(academic.diagnosis.lines.join(' '), /평균 성적/);
  relations.push({ id: 'extra', type: 'fixed', classNo: 1, members: ['s3'] });
  for (const resizeLevel of ['minimum', 'compromise', 'balance']) {
    const impossible = await runAuto(sheet, { workerFactory, resizeLevel });
    assert.equal(impossible.status, 'INFEASIBLE');
    assert.match(impossible.diagnosis.lines.join(' '), /고정/);
  }
});

test('절충 계산이 시간에 걸리면 오류가 아니라 못 좁힘·못 찾음으로 알리고 다음에 해 볼 일을 말한다', async () => {
  const sheet = { students: small(12, 2), relations: [], settings: REPAIR3 };
  const reply = result => factory({ reply: () => ({ type: 'RESULT', result }) });
  const partial = await runAuto(sheet, { workerFactory: reply({ status: 'BLOCKED_BY_CRITERIA', diagnosis: { fields: ['M', 'mean'], narrowed: false } }), emphasis: { academic: 'strong' } });
  assert.equal(partial.status, 'BLOCKED_BY_CRITERIA');
  assert.match(partial.diagnosis.lines.join(' '), /남학생 수·평균 성적\(석차\) 가운데 있습니다\. 시간 안에 더 좁히지 못했습니다/);
  assert.match(partial.message, /보통/);
  const strong = await runAuto(sheet, { workerFactory: reply({ status: 'UNKNOWN', diagnosis: null }), emphasis: { academic: 'strong' } });
  assert.equal(strong.status, 'UNKNOWN');
  assert.match(strong.message, /불가능이 확인된 것은 아닙니다/);
  assert.match(strong.diagnosis.lines.join(' '), /‘강하게’로 둔 항목을 ‘보통’으로 낮추거나 다른 단계/);
  const plain = await runAuto(sheet, { workerFactory: reply({ status: 'UNKNOWN', diagnosis: null }) });
  assert.match(plain.diagnosis.lines.join(' '), /가장 적게 옮기기.*균형 먼저/);
  const minimum = await runAuto(sheet, { workerFactory: reply({ status: 'UNKNOWN', diagnosis: null }), resizeLevel: 'minimum' });
  assert.deepEqual(minimum.diagnosis.lines, []);
});

test('계산 모듈이 해 없이 시간 제한에 걸려도 예외를 내지 않는다', () => {
  const m = { students: [], classes: [{}], k: 1, units: [{ index: 0, cost: [0], fixedClass: -1, values: {} }], sepGroups: [], pairEdges: [] };
  const solver = { getColByName: () => 0, options: { set() {} }, run() {}, getModelStatus: () => 'timeLimit', dispose() {},
    getSolution() { throw new Error('getSolution failed with HiGHS status -1'); } };
  const highs = { createModel: () => solver, constants: { modelStatus: { infeasible: 'infeasible', optimal: 'optimal' } } };
  assert.deepEqual(solveMoves(highs, m, [{}], performance.now() + 1000, 1, () => true), {});
});

test('필수 조건만 맞춘 가짜 결과도 절충 지표가 어긋나면 독립 검사에서 거부한다', async () => {
  const students = small(12, 2).map((s, i) => ({ ...s, grade: i < 4 ? -3 : i < 8 ? 3 : 0, score: i < 4 ? 0 : 90 }));
  const assignment = Object.fromEntries(students.map((s, i) => [s.id, 'N' + (1 + Math.floor(i/4))]));
  const reply = () => ({ type: 'RESULT', result: { status: 'FEASIBLE', candidates: [{ assignment }] } });
  const sheet = { students, settings: REPAIR3 };
  const result = await runAuto(sheet, { workerFactory: factory({ reply }) });
  assert.equal(result.status, 'VERIFY_FAILED');
  for (const label of ['음의 합계', '양의 합계', '총합 점수', '-3 등급 인원', '+3 등급 인원', '평균 성적']) {
    assert.ok(result.diagnosis.lines.some(line => line.includes(label)), label);
  }
  assert.ok((await runAuto(sheet, { workerFactory: factory({ reply }), resizeLevel: 'minimum' })).ok);
});

test('같은 학급 수의 필수 분리 보정은 기존처럼 맞교환 2명으로 끝낸다', async () => {
  const sheet = { students: small(), settings: REPAIR3, relations: [{ id: 'r', type: 'must_separate', members: ['s1', 's7'] }] };
  const log = [];
  const r = await runAuto(sheet, { workerFactory: factory({ log }) });
  assert.equal(log[0].type, 'RUN_REPAIR');
  assert.equal(r.summary.baseMovedCount, 2);
  assert.equal(r.summary.hardAfter, 0);
});

test('반 번호에 빈 곳이 있어도 재편성하고 작은 반도 최소 1명이다', () => {
  const students = small(6);
  const sheet = { students, settings: REPAIR3 };
  assert.ok(buildInstance(sheet).instance.classes.every(c => c.minSize === 1));
  for (const s of students) if (s.baseClass === 2) s.baseClass = 4;
  const built = buildInstance(sheet);
  assert.equal(built.resize.minimumMoves, 2);
  assert.ok(built.instance.classes.every(c => c.minSize === 2 && c.maxSize === 2));
  students[0].baseClass = null;
  assert.equal(buildInstance(sheet).code, 'BASE_INCOMPLETE');
});

test('독립 검사 — 빈 반·누락·중복·범위 밖·정원 초과와 미달·명단 밖·필수 관계', () => {
  const sheet = { students: small(), settings: { ...REPAIR3, mode: 'full' } };
  const check = (code, students, relations, opts) => {
    const result = verifyPlan({ ...sheet, students, relations }, opts);
    assert.equal(result.valid, false);
    const issue = result.hard.find(p => p.code === code);
    assert.ok(issue?.text.length > 0, code);
    return issue;
  };
  const rows = sheet.students;
  const changed = newClass => rows.map((s, i) => i ? s : { ...s, newClass });
  check('EMPTY_CLASS', rows.map(s => s.newClass === 2 ? { ...s, newClass: 1 } : s));
  check('MISSING_ASSIGNMENT', changed(null));
  check('DUPLICATE_STUDENT', [...rows, rows[0]]);
  check('DUPLICATE_ASSIGNMENT', [...rows, rows[0]]);
  check('UNKNOWN_CLASS', changed(4));
  check('UNKNOWN_STUDENT', rows, [], { engineAssignment: { alien: 'N1' } });
  const issues = verifyPlan({ ...sheet, students: changed(2) }).hard;
  assert.deepEqual(issues.map(p => p.direction), ['under', 'over']);
  for (const [type, code, members] of [['must_together', 'MUST_TOGETHER_VIOLATION', ['s0','s1']],
    ['must_separate', 'MUST_SEPARATE_VIOLATION', ['s0','s3']], ['fixed', 'FIXED_VIOLATION', ['s0']]]) {
    check(code, rows, [{ id: 'r', type, members, classNo: 2 }]);
  }
});

test('가짜 Worker가 빈 반을 허용한 편성안을 돌려줘도 원자료로 다시 검사한다', async () => {
  const sheet = { ...demo(), settings: { ...REPAIR3, classCount: 7 }, relations: [] };
  const reply = msg => {
    for (const c of msg.instance.classes) { c.minSize = 0; c.maxSize = 136; }
    const assignment = Object.fromEntries(sheet.students.map(s => [s.id, 'N' + s.baseClass]));
    return { type: 'RESULT', result: { status: 'FEASIBLE', candidates: [{ assignment }] } };
  };
  const r = await runAuto(sheet, { workerFactory: factory({ reply }) });
  assert.equal(r.status, 'VERIFY_FAILED');
  assert.ok(r.diagnosis.lines.some(line => line.includes('새 7반')));
});

const group = (type, n) => ({ id: 'r', type, members: Array.from({ length: n }, (_, i) => 's' + i) });
for (const [name, count, relations, reason] of [
  ['학생 수 부족', 2, [], /모두 채울/],
  ['필수 동반 초과', 12, [group('must_together', 5)], /필수 동반/],
  ['필수 분리 초과', 12, [group('must_separate', 4)], /다른 반/],
  ['고정 범위 밖', 12, [{ ...group('fixed', 1), classNo: 4 }], /고정/],
  ['고정 인원 초과', 12, Array.from({ length: 5 }, (_, i) => ({ id: 'r' + i, type: 'fixed', classNo: 1, members: ['s' + i] })), /고정된 학생/],
]) {
  test(`불가능한 재편성 — ${name}은 원인 문장을 돌려준다`, async () => {
    const r = await runAuto({ students: small(count, 2), settings: REPAIR3, relations }, { workerFactory: factory() });
    assert.equal(r.status, 'INFEASIBLE');
    assert.match(r.diagnosis.lines.join(' '), reason);
  });
}

// 07. 선택은 방 설정에 넣지 않고 계산할 때만 넘긴다.
const normal = { academic: 'normal', burden: 'normal', mixing: 'normal' };
test('균형 선택 · 해당 항목만 조정하고 공유 가중치와 필수 조건은 그대로 둔다', () => {
  const sheet = { ...demo(), settings: { mode: 'full', classCount: 5 } };
  const original = buildInstance(sheet).instance;
  const emphasis = { academic: 'strong', burden: 'weak', mixing: 'strong' };
  const adjusted = buildInstance(sheet, { emphasis }).instance;
  const weights = { ...original.balance.weights };
  for (const key of ['acadDev', 'acadTop', 'acadMid', 'acadLow', 'acadMissing']) weights[key] *= 3;
  for (const key of ['neg', 'N', 'g-3', 'g-2', 'g-1']) weights[key] *= 0.25;
  weights.from *= 4;
  assert.deepEqual(adjusted, { ...original, balance: { ...original.balance, weights } });
  assert.deepEqual(buildInstance(sheet).instance, original);
});

for (const mode of ['full', 'minimum', 'compromise', 'balance']) {
  test(`균형 선택 · ${mode} — 모두 보통은 기본 배정과 같고 안 봄은 성적과 무관하다`, async () => {
    const students = small(24, 2).map((s, i) => ({ ...s, score: i + 1, grade: i % 3 - 1 }));
    const settings = mode === 'full' ? { ...REPAIR3, mode } : REPAIR3;
    const opts = { workerFactory: factory({ loadHighs: true }), resizeLevel: mode };
    const plain = await runAuto({ students, settings }, opts);
    assert.ok(plain.ok, plain.message);
    assert.deepEqual(await runAuto({ students, settings }, { ...opts, emphasis: normal }), plain);
    const off = { ...opts, emphasis: { academic: 'off' } };
    const first = await runAuto({ students, settings }, off);
    const other = students.map((s, i) => ({ ...s, score: i === 0 ? 100 : null }));
    const second = await runAuto({ students: other, settings }, off);
    assert.ok(first.ok && second.ok);
    assert.deepEqual(second.assignment, first.assignment);
  });
}

test('균형 선택 · 같은 학급 수 보정은 중요도를 전달하고 필수 분리 맞교환 2명 유지', async () => {
  const sheet = { students: small(), settings: REPAIR3, relations: [{ id: 'r', type: 'must_separate', members: ['s1', 's7'] }] };
  const workerFactory = factory();
  const before = await runAuto(sheet, { workerFactory });
  const emphasis = { academic: 'off', burden: 'strong', mixing: 'weak', net: 'strong' };
  assert.equal(before.summary.baseMovedCount, 2);
  assert.deepEqual(await runAuto(sheet, { workerFactory, emphasis }), before);
  assert.deepEqual(buildInstance(sheet, { emphasis }).instance.repairBalance, emphasis);
});

test('보정 · 종합점수 중요도와 추가 이동 한도, 성적 안 봄과 별도 평균 제한', async () => {
  const students = small(8, 2).map((s, i) => ({ ...s, grade: [1, 0, 0, 0, 0, -1, 0, 0][i],
    gender: '남', score: i === 0 || i === 5 ? 100 : 0 }));
  async function run(net, softMoveBudget, limitAcademic = false, relations = []) {
    const settings = { mode: 'repair', classCount: 2, emphasis: { net, academic: 'off', burden: 'weak' },
      repair: { softMoveBudget, limitAcademic } };
    const result = await runAuto({ students, settings, relations }, { workerFactory: factory() });
    assert.ok(result.ok, result.message);
    assert.equal(result.summary.hardAfter, 0);
    return result;
  }
  for (const n of [0, 1]) assert.equal((await run('strong', n)).summary.baseMovedCount, 0);
  assert.equal((await run('weak', 2)).summary.baseMovedCount, 0);
  assert.equal((await run('strong', 2, true)).summary.baseMovedCount, 0);
  const plan = await run('strong', 2);
  assert.equal(plan.summary.baseMovedCount, 2);
  assert.equal(plan.assignment.s0, plan.assignment.s5);
  const fixed = [0, 5].map(i => ({ id: 'f' + i, type: 'fixed', members: ['s' + i], classNo: students[i].baseClass }));
  assert.equal((await run('strong', 2, false, fixed)).summary.baseMovedCount, 0);
  assert.equal((await run('strong', 2, false, [{ id: 'sep', type: 'must_separate', members: ['s0', 's5'] }])).summary.baseMovedCount, 0);
});

test('보정 · 지도 부담, 이전 반 섞기, 성적 강하게는 해당 균형을 위해 추가 한도 안에서만 맞교환', async () => {
  for (const key of ['burden', 'mixing', 'academic']) {
    const students = small(8, 2).map((s, i) => ({
      ...s, gender: '남', prevClass: key === 'mixing' ? s.baseClass : s.prevClass, number: i + 1,
      grade: key === 'burden' && (i === 0 || i === 4) ? -1 : 0,
      score: key === 'academic' ? (s.baseClass === 1 ? 100 : 0) : null,
    }));
    const run = async level => {
      const emphasis = { burden: 'weak', net: 'weak', mixing: 'weak', academic: 'off', [key]: level };
      const settings = { classCount: 2, mode: 'repair', emphasis, repair: { softMoveBudget: 2, limitAcademic: false } };
      const r = await runAuto({ students, settings }, { workerFactory: factory() });
      assert.ok(r.ok, r.message);
      assert.equal(r.summary.hardAfter, 0);
      return r.summary.baseMovedCount;
    };
    assert.equal(await run(key === 'academic' ? 'off' : 'weak'), 0, key);
    assert.equal(await run('strong'), 2, key);
  }
});

test('균형 선택 · 절충 지도 부담 강하게는 -3 인원을 정확히 맞춰야 한다. 별도 검사도 같은 위반을 잡는다', async () => {
  const students = small(12, 2).map((s, i) => ({ ...s, grade: i < 3 ? -3 : 0 }));
  const relations = [{ id: 'r', type: 'must_together', members: ['s0', 's1'] }];
  const sheet = { students, relations, settings: REPAIR3 };
  const workerFactory = factory({ loadHighs: true });
  const plain = await runAuto(sheet, { workerFactory });
  assert.ok(plain.ok, plain.message);
  const emphasis = { burden: 'strong' };
  const blocked = await runAuto(sheet, { workerFactory, emphasis });
  assert.equal(blocked.status, 'BLOCKED_BY_CRITERIA');
  assert.match(blocked.message, /보통/);
  assert.match(blocked.diagnosis.lines.join(' '), /-3 등급 인원|음의 합계/);
  const assignment = Object.fromEntries(students.map(s => [s.id, 'N' + plain.assignment[s.id]]));
  const reply = () => ({ type: 'RESULT', result: { status: 'FEASIBLE', candidates: [{ assignment }] } });
  const invalid = await runAuto(sheet, { workerFactory: factory({ reply }), emphasis });
  assert.equal(invalid.status, 'VERIFY_FAILED');
  assert.match(invalid.diagnosis.lines.join(' '), /-3 등급 인원/);
});

test('균형 선택 · 절충 성적 허용 폭을 독립 검사하고 이전 반 출신 0명도 차이에 포함', async () => {
  const students = small(12, 2).map((s, i) => ({ ...s, score: [10, 90][i % 2] + (i < 4 ? 4 : -2) }));
  const sheet = { students, settings: REPAIR3 };
  const assignment = Object.fromEntries(students.map(s => [s.id, 'N' + s.prevClass]));
  const workerFactory = factory({ reply: () => ({ type: 'RESULT', result: { candidates: [{ assignment }] } }) });
  const plain = await runAuto(sheet, { workerFactory });
  assert.equal(plain.summary.ranges.mixing, 4);
  const invalid = await runAuto(sheet, { workerFactory, emphasis: { academic: 'strong' } });
  assert.equal(invalid.status, 'VERIFY_FAILED');
  assert.match(invalid.diagnosis.lines.join(' '), /평균 성적/);
});

for (const varied of [false, true]) for (const [gradeStep, scoreStep] of [[3, 53], [5, 29], [2, 17]]) {
  test(`균형 선택 · 136명 5→7 균형 먼저 ${varied ? "불규칙" : "규칙"} (${gradeStep}, ${scoreStep}) — 강하게 ≤ 보통 ≤ 약하게`, async () => {
    const sheet = { ...roundRobinDemo(), settings: { ...REPAIR3, classCount: 7, scoreKind: 'rank' } };
    sheet.students.forEach((s, i) => {
      s.grade = (i * gradeStep + (varied ? i * i + Math.floor(i / 5) : 0)) % 7 - 3;
      s.score = i * scoreStep % (varied ? 137 : 136) + 1;
    });
    async function measure(emphasis) {
      const r = await runAuto(sheet, { workerFactory: factory(), resizeLevel: 'balance', emphasis });
      assert.ok(r.ok, r.message);
      const counts = Array(7).fill(0);
      for (const s of sheet.students) if (s.grade === -3) counts[r.assignment[s.id] - 1]++;
      return { ...r.summary.ranges, low: Math.max(...counts) - Math.min(...counts), moved: r.summary.baseMovedCount };
    }
    const middle = await measure(normal);
    for (const [item, keys] of Object.entries({ academic: ['scoreMean'], burden: ['negSum', 'low'], mixing: ['mixing'] })) {
      const weak = await measure({ [item]: 'weak' });
      const strong = await measure({ [item]: 'strong' });
      for (const key of keys) {
        const values = [strong[key], middle[key], weak[key]];
        assert.ok(values.every(Number.isFinite) && strong[key] <= middle[key] && middle[key] <= weak[key], key + ' ' + values.join(', '));
      }
    }
  });
}
