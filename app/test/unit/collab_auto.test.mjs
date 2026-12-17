// collab_auto.test.mjs — 표 자료로 자동 편성(autoAssign.mjs) 단위 시험. 합성(가상) 학생만 쓴다.
// Node 에는 Web Worker 가 없으므로, 옛 Worker 처리기(createEngineHandler)를 그대로 쓰는 가짜 Worker 를 주입한다
// (메시지 규약 READY → RUN_* → PROGRESS/RESULT 는 실제와 같음). HiGHS 지연 로딩은 끈다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runAuto } from '../../src/collab/autoAssign.mjs';
import { analyzeSheet } from '../../src/collab/analysis.mjs';
import { demoSheet } from '../../src/collab/cells.mjs';
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';

function fakeWorker({ reply = null, log = null } = {}) {
  const w = { terminated: false, terminate() { this.terminated = true; } };
  const post = (data) => { if (!w.terminated) w.onmessage?.({ data }); };
  const handle = createEngineHandler(post, { loadHighs: false });
  w.postMessage = (msg) => { log?.push(msg); if (reply) queueMicrotask(() => post({ requestId: msg.requestId, ...reply(msg) })); else handle(msg); };
  queueMicrotask(() => post({ type: 'READY' }));
  return w;
}
const factory = (opts) => { const made = []; const f = () => { const w = fakeWorker(opts); made.push(w); return w; }; f.made = made; return f; };

function demo() {
  const d = demoSheet();
  const students = d.students.map((s, i) => ({ id: `d${i}`, ...s, grade: ((i * 3) % 7) - 3 }));
  const relations = d.relations.map((r, j) => ({ id: `r${j}`, type: r.type, members: r.memberIdx.map((i) => `d${i}`), ...(r.classNo ? { classNo: r.classNo } : {}), note: r.note }));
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
