// collab_review.test.mjs — 독립 검수(docs/collab/review-assign-astra.md) 10~17번을 고친 뒤의 기대 동작. 합성(가상) 자료만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { analyzeSheet } from '../../src/collab/analysis.mjs';
import { buildInstance } from '../../src/collab/toInstance.mjs';
import { runAuto } from '../../src/collab/autoAssign.mjs';
import { validateHard } from '../../src/core/validator/validator.mjs';
import { compareToBase, diagnoseBase } from '../../src/core/validator/repairCheck.mjs';
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';

/** 가상 n명 2반(앞 절반 1반, 뒤 절반 2반), 보정 방식·허용 폭 0. */
function sheet(n = 4) {
  const students = Array.from({ length: n }, (_, i) => {
    const c = i < n / 2 ? 1 : 2;
    return { id: `s${i}`, name: `가상${i}`, number: i + 1, prevClass: c, baseClass: c, newClass: c, grade: 0, gender: '남', score: null, note: '가상메모' };
  });
  return { students, relations: [], settings: { mode: 'repair', scoreKind: 'score', classCount: 2, repair: { sizeTolerance: 0, genderTolerance: 0, softMoveBudget: 0 } } };
}
/** result 를 주면 그 응답만 돌려주는 가짜 계산기, 안 주면 실제 엔진 처리기. */
function factory(result) {
  const w = { ended: 0, terminate() { this.ended += 1; } };
  const send = (data) => w.onmessage({ data });
  w.postMessage = result ? (m) => send({ requestId: m.requestId, type: 'RESULT', result }) : createEngineHandler(send, { loadHighs: false });
  const workerFactory = () => { queueMicrotask(() => send({ type: 'READY' })); return w; };
  return { w, workerFactory };
}

test("10번: 보정 방식인데 기초 반이 비어 있으면 정원 판정은 보류하고 '기초 반이 비었다'만 알린다", () => {
  const s = sheet(6); for (const t of s.students) delete t.baseClass;
  const a = analyzeSheet(s);
  assert.equal(a.canRun.blockers[0].code, 'BASE_INCOMPLETE');
  assert.deepEqual(a.plan.problems.hard, []);
  // 관계 위반은 기초 반이 없어도 그대로 알린다
  s.relations.push({ id: 'r', members: ['s0', 's1'], type: 'must_separate', note: '' });
  assert.deepEqual(analyzeSheet(s).plan.problems.hard.map((p) => p.relationId), ['r']);
});

test('11번: 새 반이 빈 학생은 관계 위반 문장과 대상 목록에 넣지 않는다', () => {
  const s = sheet(); s.students[1].newClass = null;
  s.relations.push({ id: 'r', members: ['s0', 's1', 's2'], type: 'must_together', note: '' });
  const a = analyzeSheet(s);
  assert.deepEqual(a.plan.unassignedIds, ['s1']);
  const p = a.plan.problems.hard.find((x) => x.relationId === 'r');
  assert.deepEqual(p.studentIds, ['s0', 's2']);
  assert.doesNotMatch(p.text, /가상1/);
  assert.match(p.text, /가상0/);
  assert.match(p.text, /가상2/);
});

test('12번: 계산 결과에 없는 반·없는 학생·빠진 학생이 있으면 쓰지 않는다(VERIFY_FAILED)', async () => {
  const s = sheet(); s.settings.mode = 'full';
  s.students.push({ id: 'blank', name: '', prevClass: null, number: null, newClass: null });
  const cases = {
    '없는 반': { s0: 'X1', s1: 'N1', s2: 'N2', s3: 'N2' },
    '없는 학생·빈 줄': { s0: 'N1', s1: 'N1', s2: 'N2', s3: 'N2', blank: 'N1', ghost: 'N30' },
    '빠진 학생': { s0: 'N1', s1: 'N1', s2: 'N2' },
  };
  for (const [name, assignment] of Object.entries(cases)) {
    const r = await runAuto(s, factory({ status: 'FEASIBLE', candidates: [{ assignment }] }));
    assert.deepEqual([r.ok, r.status], [false, 'VERIFY_FAILED'], name);
    assert.equal(r.assignment, undefined, name);
  }
  // 정상 결과는 그대로 쓴다(빈 줄은 건드리지 않음)
  const good = await runAuto(s, factory({ status: 'FEASIBLE', candidates: [{ assignment: { s0: 'N2', s1: 'N1', s2: 'N1', s3: 'N2' } }] }));
  assert.equal(good.ok, true, good.message);
  assert.deepEqual(good.changes.map((c) => c.studentId).sort(), ['s0', 's2']);
});

test('13번: 보정 결과가 교사가 정한 허용 폭(인원 0명)을 어기면 쓰지 않는다', async () => {
  const s = sheet(); const assignment = { s0: 'N2', s1: 'N1', s2: 'N2', s3: 'N2' }; // 1명·3명
  const b = buildInstance(s);
  assert.equal(validateHard(b.instance, assignment).valid, true, '필수 정원(기초 인원 ±2) 안이라 필수 위반은 아니다');
  assert.equal(compareToBase(b.instance, b.baseAssignment, assignment, b.criteria).criteriaCheck.ok, false);
  const r = await runAuto(s, factory({ status: 'REPAIRED', assignment, minimality: { proven: false }, movedCount: 1 }));
  assert.deepEqual([r.ok, r.status], [false, 'VERIFY_FAILED']);
});

test("14번: 손으로 바꾼 표를 보정하면 '지금 표 기준'과 '기초 배정안 기준'을 나눠 말한다", async () => {
  const s = sheet(); s.students[1].newClass = 2; s.students[2].newClass = 1;
  const r = await runAuto(s, factory());
  assert.equal(r.status, 'NO_CHANGE_NEEDED');
  assert.equal(r.changes.length, 2);
  assert.equal(r.summary.baseMovedCount, 0);
  assert.match(r.message, /지금 표에서 새 반이 바뀌는 학생은 2명/);
  assert.match(r.message, /기초 반으로 돌아가는/);
  assert.doesNotMatch(r.message, /아무도 옮기지/);
  // 손대지 않은 기초 배정안은 예전처럼 "바꿀 것 없음"
  const same = await runAuto(sheet(), factory());
  assert.equal(same.status, 'NO_CHANGE_NEEDED');
  assert.equal(same.changes.length, 0);
});

test('15번: 계산이 끝나면 취소 처리기를 떼어 낸다(끝난 계산기를 다시 끝내지 않는다)', async () => {
  const ac = new AbortController(); const f = factory();
  const r = await runAuto(sheet(), { ...f, signal: ac.signal });
  assert.equal(r.ok, true);
  assert.equal(f.w.ended, 1);
  assert.equal(getEventListeners(ac.signal, 'abort').length, 0);
  ac.abort();
  assert.equal(f.w.ended, 1);
});

test('계산 중 취소와 무응답 강제 종료', async (t) => {
  const s = sheet(); const ac = new AbortController();
  let ended = 0;
  const workerFactory = () => ({ terminate() { ended += 1; } });
  const pending = runAuto(s, { workerFactory, signal: ac.signal }); ac.abort();
  assert.equal((await pending).status, 'CANCELLED');
  assert.equal(ended, 1);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hung = runAuto(s, { workerFactory, timeLimitMs: 50 }); t.mock.timers.tick(15050);
  assert.equal((await hung).status, 'UNKNOWN');
  assert.equal(ended, 2);
});

test("16번(정한 동작): 지도 부담은 '부담이 몰린 반' 단위로 센다 — 한 반에 경고 세 종류가 떠도 그 반 한 줄", () => {
  const s = sheet(16); for (const t of s.students.slice(0, 8)) t.grade = -3;
  const b = buildInstance(s);
  assert.equal(diagnoseBase(b.instance, b.assignment, b.criteria).counts.burden, 3, '−3 수, 음 학생 수, 합계 부담은 각각 한 건');
  const burden = analyzeSheet(s).plan.problems.burden;
  assert.equal(burden.length, 1);
  assert.deepEqual(burden[0].classNos, [1]);
});

test('종합 허용 폭에 따라 목록과 보정 결과가 일치하고, 추가 한도로 멈춘 경우만 안내한다', async () => {
  const s = sheet(12);
  const grades = [-2, -2, -2, 0, 0, 0, -1, -1, -1, 3, 3, 3];
  s.students.forEach((t, i) => { t.grade = grades[i]; });
  const run = () => runAuto(s, factory());
  const [issue] = analyzeSheet(s).plan.problems.burden;
  assert.equal(issue.code, 'BURDEN_SUM');
  assert.doesNotMatch(issue.text, /등급|성적|석차|점/);
  for (const softMoveBudget of [0, 1]) {
    s.settings.repair.softMoveBudget = softMoveBudget;
    const r = await run();
    assert.equal(r.status, 'NO_CHANGE_NEEDED');
    assert.match(r.message, /추가 이동 한도를 다 써서 지도 부담 쏠림 1개 반/);
    assert.match(r.summary.burdenBudgetNote, /한도를 늘려/);
  }
  s.settings.repair.netTolerance = 7;
  assert.deepEqual(analyzeSheet(s).plan.problems.burden, []);
  assert.equal((await run()).summary.burdenAfter, 0);
  s.settings.repair = { softMoveBudget: 2, netTolerance: 5 };
  const r = await run();
  assert.deepEqual([r.summary.burdenBefore, r.summary.burdenAfter], [1, 0]);
  assert.doesNotMatch(r.message, /추가 이동 한도/);
  s.students.forEach((t, i) => { t.grade = [-2, -2, 0, 0, 0, 0, -1, -1, 3, 3, 3, 3][i]; });
  s.settings.repair.netTolerance = 1;
  const partial = await run();
  assert.deepEqual([partial.summary.burdenBefore, partial.summary.burdenAfter], [1, 1]);
  assert.match(partial.summary.burdenReductionNote, /1개 반의 합계 부담이 줄었지만/);
  assert.match(partial.summary.burdenBudgetNote, /한도를 늘려/);
});

test('17번: 5명 꼭 같은 반은 필수 정원(6명)으로는 가능하고, 인원 유지 기준 때문에만 막힌다(BLOCKED_BY_CRITERIA)', async () => {
  const students = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, name: `가상${i}`, prevClass: 1 + Math.floor(i / 4), number: 1 + (i % 4),
    gender: i % 2 ? '여' : '남', grade: 0, score: null, note: '', newClass: 1 + (i % 3), baseClass: 1 + (i % 3) }));
  const sh = { students, settings: { classCount: 3, mode: 'repair', scoreKind: 'score' },
    relations: [{ id: 'big', type: 'must_together', members: students.slice(0, 5).map((x) => x.id), note: '' }] };
  const b = buildInstance(sh);
  const possible = Object.fromEntries(students.map(({ id }, i) => [id, i < 5 ? 'N1' : i < 9 ? 'N2' : 'N3']));
  assert.equal(validateHard(b.instance, possible).valid, true);
  assert.equal(compareToBase(b.instance, b.baseAssignment, possible, b.criteria).criteriaCheck.ok, false);
  const r = await runAuto(sh, { ...factory(), timeLimitMs: 3000 });
  assert.equal(r.status, 'BLOCKED_BY_CRITERIA');
  assert.equal(r.ok, false);
});
