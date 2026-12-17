import test from 'node:test';
import assert from 'node:assert/strict';
import { addRelation, Collector } from '../../src/core/collect/collector.mjs';
import { checkCloudPlan } from '../../src/core/collect/checkCloudPlan.mjs';
import { createTutorialSandbox } from '../../src/ui/tutorial/tourSandbox.mjs';
import { repairCloudWorkspace } from '../../src/ui/state/cloudRepair.mjs';
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';

function workspace() {
  const { project, submissions } = createTutorialSandbox('repair');
  const c = new Collector(project);
  c.ingestMany(submissions);
  return c.toWorkspace({ changeLog: [] });
}

function localWorker(reply) {
  const worker = { terminate() { this.stopped = true; } };
  const post = data => worker.onmessage({ data });
  worker.postMessage = reply ? msg => post({ requestId: msg.requestId, ...reply })
    : createEngineHandler(post, { loadHighs: false });
  queueMicrotask(() => post({ type: 'READY' }));
  return worker;
}

test('가상 다섯 반을 실제 엔진으로 보정하고 최신 관계 조건으로 다시 검사한다', async () => {
  const ws = workspace();
  const before = JSON.stringify(ws);
  const worker = localWorker();
  const result = await repairCloudWorkspace(ws, { workerFactory: () => worker, timeLimitMs: 3000 });
  assert.equal(result.ok, true, result.message);
  assert.ok(worker.stopped);
  assert.equal(JSON.stringify(ws), before);
  const { assignment } = result;
  assert.equal(Object.keys(assignment).length, ws.project.students.length);
  assert.equal(checkCloudPlan(ws, assignment).ok, true);
  assert.equal(checkCloudPlan(ws, { ...assignment, extra: 'X' }).ok, false);
  assert.equal(checkCloudPlan(ws, Object.entries(assignment)).ok, false);
  const ids = ws.submissions[0].evaluations.map(e => e.studentId);
  const pair = ids.filter(id => assignment[id] === assignment[ids[0]]).slice(0, 2);
  assert.equal(pair.length, 2);
  addRelation(ws.submissions[0], { relationType: 'must_separate', studentIds: pair });
  assert.equal(checkCloudPlan(ws, assignment).ok, false);
});

test('미제출·충돌·가상 보정용이 아닌 자료는 계산 전에 차단한다', async () => {
  let started = false;
  const workerFactory = () => { started = true; throw new Error(); };
  const ws = workspace();
  const conflict = workspace();
  const sub = conflict.submissions.find(s => s.relations.some(r => r.relationType === 'must_separate'));
  const { studentIds } = sub.relations.find(r => r.relationType === 'must_separate');
  addRelation(sub, { relationType: 'must_together', studentIds });
  ws.submissions.pop();
  const other = workspace();
  other.project.projectId = 'other';
  for (const input of [ws, conflict, other, null]) {
    assert.equal((await repairCloudWorkspace(input, { workerFactory })).ok, false);
  }
  assert.equal(started, false);
});

test('엔진이 잘못 승인한 결과는 거부하고 시간 부족과 불가능을 구분한다', async () => {
  const ws = workspace();
  const assignment = ws.project.baseAssignment.assignment;
  for (const [status, pattern] of [['REPAIRED', /필수 조건/], ['UNKNOWN', /시간/],
    ['INFEASIBLE', /불가능/], ['BLOCKED_BY_CRITERIA', /기준/], ['ERROR', /오류/]]) {
    const worker = localWorker({ type: status === 'ERROR' ? 'ERROR' : 'RESULT', result: { status, assignment } });
    const result = await repairCloudWorkspace(ws, { workerFactory: () => worker });
    assert.equal(result.ok, false);
    assert.match(result.message, pattern);
    assert.ok(worker.stopped);
  }
});
