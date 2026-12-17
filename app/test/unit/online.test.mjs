import {test} from 'node:test';
import assert from 'node:assert/strict';
import { classData } from '../../src/core/collect/online.mjs';
import { Collector } from '../../src/core/collect/collector.mjs';
import { createPlan } from '../../src/core/editor/history.mjs';
import { actions, store, selectors } from '../../src/ui/state/appStore.mjs';
import { createRepairDemoData } from '../../src/ui/state/demoData.mjs';
import { packWorkspace, packClasspack } from '../../src/core/crypto/crypto_pack.mjs';
import { usePeer, leaveClass } from '../../src/ui/state/classSession.mjs';
import { newCode, mailbox } from '../../src/transport/classRoom.mjs';
import { previewBoard, previewClassBoard, currentBoard } from '../../src/ui/state/liveShare.mjs';
import { readBoard } from '../../src/core/liveboard/snapshot.mjs';

async function setup(withPlan=false) {
  const {project,submissions} = createRepairDemoData();
  const c = new Collector(project);
  if (withPlan) {
    c.ingestMany(submissions);
    const {snapshot} = c.createSnapshot();
    const plan = createPlan({planId:'working',snapshotId:snapshot.snapshotId,assignment:project.baseAssignment.assignment});
    assert.ok(c.registerPlan(plan).ok);
  }
  const secret = newCode();
  const ws = await packWorkspace(c.toWorkspace(),secret);
  assert.ok((await actions.loadWorkspace(ws,secret)).ok);
  return store.get().collector;
}
function message(c,id) {
  const {draft,base} = classData(c,id);
  return {base,input:structuredClone(draft)};
}

test('공동 입력 뒤 낮은 버전의 제출 파일은 담당자가 명시적으로 교체할 때만 반영',async t=>{
  const c = await setup(true);
  const id = c.classIds[0], file = message(c,id).input;
  const key = newCode();
  const bytes = await packClasspack(file,key);
  actions.setClassKey(id,key);
  const m = message(c,id);
  const first = m.input.evaluations[0];
  first.schoolLifeGrade = first.schoolLifeGrade === 3 ? -3 : 3;
  assert.ok(actions.saveInput(id,m).ok);
  const current = c.latest.get(id);
  const send = () => actions.importSubmissionFiles([{name:'demo.classpack',bytes}]);
  t.after(()=>{ delete globalThis.confirm; });
  globalThis.confirm = () => false;
  assert.equal((await send()).report[0].code,'KEPT_ONLINE');
  assert.equal(c.latest.get(id),current);
  globalThis.confirm = () => true;
  assert.equal((await send()).summary.accepted,1);
  assert.deepEqual(c.latest.get(id).submission.evaluations,file.evaluations);
  assert.ok(c.latest.get(id).submission.submissionVersion > current.submission.submissionVersion);
  assert.equal(store.get().changeLog.at(-1).actor,'file');
  assert.equal(selectors.ctx().stale,false);
});

test('파일로 이전 안이 낡아도 첫 수정부터 현황판 갱신, 참조 중인 사본만 유지',async()=>{
  const c = await setup(true);
  const id = c.classIds[0];
  const file = message(c,id).input;
  file.submissionVersion++;
  assert.ok(c.ingest(file).accepted);
  assert.equal(selectors.ctx().stale,true);
  const before = selectors.ctx().plan.assignment;
  for (const grade of [-3,2,0,3,-1]) {
    const m = message(c,id);
    m.input.evaluations.forEach(e=>e.schoolLifeGrade=grade);
    assert.ok(actions.saveInput(id,m).ok);
    assert.deepEqual(selectors.ctx().plan.assignment,before);
    assert.equal(selectors.ctx().stale,false);
    assert.equal(c.snapshots.size,1);
    assert.equal(selectors.ctx().snapshot.evaluations.filter(e=>e.currentClassId===id).every(e=>e.schoolLifeGrade===grade),true);
  }
  actions.setPriorities({academic:'high'});
  assert.equal(selectors.ctx().settingsChanged,true);
  const edit = message(store.get().collector,id);
  edit.input.evaluations.forEach(e=>e.schoolLifeGrade=-3);
  assert.ok(actions.saveInput(id,edit).ok);
  assert.ok(selectors.ctx().stale);
  const board = readBoard(previewBoard());
  const own = new Set(classData(c,id).pkg.ownStudents.map(s=>s.name));
  assert.equal(board.students.filter(s=>own.has(s.name) && s.grade===-3).length,own.size);
});

test('작성 도중 잠금이 풀리면 같은 버전일 때만 자동 재전송',async t=>{
  const c = await setup(), id = c.classIds[0], sent = [];
  const peer = {send:msg=>sent.push(msg),close(){ this.onclose(); }};
  usePeer(peer);
  t.after(leaveClass);
  const send = (locked,reply) => peer.onmessage({kind:'data',...classData(c,id),locked,reply});
  send(false,{reload:true});
  actions.setGrade(store.get().homeroom.selectedId,-2);
  send(true);
  assert.equal(store.get().homeroom.online.locked,true);
  send(false);
  assert.equal(sent[0].input.evaluations[0].schoolLifeGrade,-2);
  assert.equal(store.get().homeroom.online.locked,false);
  send(true,{error:'locked'});
  assert.ok(actions.saveInput(id,message(c,id)).ok);
  send(false);
  assert.equal(sent.length,1);
  assert.equal(store.get().homeroom.online.locked,true);
});

test('접속 암호와 접속 번호가 모두 맞아야 연결 정보를 열 수 있다',async()=>{
  const code = newCode();
  const host = await mailbox(code,1);
  const packet = await host.seal('offer',{ok:true});
  assert.equal((await host.open('offer',packet)).ok,true);
  await assert.rejects((await mailbox(newCode(),1)).open('offer',packet));
  await assert.rejects((await mailbox(code,2)).open('offer',packet));
  await assert.rejects(host.open('answer',packet));
});
test('학급 권한, 검토 상태, 동시 수정, 잠금 검증',async()=>{
  const c = await setup();
  const [id, other] = c.classIds;
  const m = message(c,id);
  assert.ok(actions.saveInput(id,message(c,other)).error);
  assert.ok(actions.saveInput(id,{...m,submit:true}).error);
  assert.equal(c.latest.size,0);
  m.input.evaluations[0].reviewed = true;
  assert.ok(actions.saveInput(id,m).ok);
  assert.equal(c.latest.get(id).reviewedCount,1);
  assert.equal(actions.saveInput(id,m).error,'conflict');
  actions.lockInputs(true);
  assert.equal(actions.saveInput(id,message(c,id)).error,'locked');
  actions.lockInputs(false);
  const done = message(c,id);
  done.input.evaluations.forEach(e=>e.reviewed=true);
  assert.ok(actions.saveInput(id,{...done,submit:true}).ok);
  assert.equal(c.latest.get(id).submission.status,'submitted');
  assert.equal(store.get().changeLog.length,2);
});
test('공동 입력 현황판에만 새 메모를 반별로 표시하고 재제출한 기존 메모는 제외', async () => {
  const c = await setup(true);
  const [a,b] = c.classIds;
  const pair = [a,b].map(id => message(c,id).input.evaluations[0].studentId);
  for (const id of c.classIds) {
    const m = message(c,id);
    m.input.relations = [];
    if (id === a || id === b) {
      const rel = {relationId:id+'-r1', sourceClassId:id, studentIds:pair, relationType:'must_separate'};
      if (id === a) m.input.relations.push({...rel, relationId:id+'-old', relationReason:'기존 가상 사유'});
      m.input.relations.push({...rel, relationReason:'공유 가상 사유 '+id, shareReasonWithGrade:true});
    }
    assert.ok(actions.saveInput(id,m).ok);
  }
  assert.ok(actions.saveInput(a,message(c,a)).ok);
  const check = () => {
    const raw = previewClassBoard();
    assert.ok(!JSON.stringify(raw).includes('기존 가상 사유'));
    const board = readBoard(raw,{classRoom:true});
    assert.deepEqual(board.relations[0].notes.map(n=>n[1]).sort(), [a,b].map(id=>'공유 가상 사유 '+id).sort());
    assert.equal(readBoard(raw).relations[0].notes,undefined);
    assert.ok(currentBoard());
    for (const board of [currentBoard(),previewBoard()]) assert.ok(!JSON.stringify(board).includes('가상 사유'));
  };
  check();
  const key = newCode();
  assert.ok((await actions.loadWorkspace(await packWorkspace(c.toWorkspace(),key),key)).ok);
  check();
});

test('담임 의견 충돌은 담당자가 해소할 때까지 확정 차단, 재접속에도 이력 유지',async()=>{
  const c = await setup(true);
  const [a,b] = c.classIds;
  for (const id of c.classIds) {
    const m = message(c,id);
    m.input.relations = [];
    assert.ok(actions.saveInput(id,m).ok);
  }
  const pair = [a,b].map(id=>message(c,id).input.evaluations[0].studentId);
  for (const id of [a,b]) {
    const m = message(c,id);
    m.input.relations.push({relationId:id+'-r1',sourceClassId:id,studentIds:pair,
      relationType:id===a?'must_separate':'prefer_together'});
    assert.ok(actions.saveInput(id,m).ok);
  }
  assert.ok(selectors.ctx().stale);
  assert.ok(store.get().refreshPlanId);
  actions.runFinalCheck();
  assert.ok(!actions.confirmFinal().ok);
  const {conflicts,relations} = c.merge();
  const keepRelationKeys = [relations.find(r=>r.relationType==='must_separate').relationKey];
  assert.ok(actions.resolveConflict(conflicts[0].conflictKey,{keepRelationKeys,resolvedBy:'담당'}).ok);
  assert.ok(!selectors.ctx().stale);
  const ws = c.toWorkspace({changeLog:store.get().changeLog});
  const secret = newCode();
  assert.ok((await actions.loadWorkspace(await packWorkspace(ws,secret),secret)).ok);
  assert.equal(store.get().changeLog.length,c.classIds.length+2);
  assert.equal(store.get().collector.merge().conflicts[0].status,'resolved');
  assert.equal(selectors.ctx().stale,false);
});

test('현황판 수정 시 배정 유지, 위반 재검증, 확정 후 차단',async()=>{
  const c = await setup(true);
  const before = selectors.ctx().plan.assignment;
  actions.runFinalCheck();
  for (const id of c.classIds) {
    const m = message(c,id);
    m.input.relations = [];
    m.input.evaluations[0].schoolLifeGrade = -3;
    assert.ok(actions.saveInput(id,m).ok);
  }
  assert.equal(store.get().finalCheck,null);
  assert.equal(selectors.ctx().stale,false);
  const id = c.classIds[0];
  const m = message(c,id);
  const x = m.input.evaluations[0].studentId;
  const y = Object.keys(before).find(k=>k!==x && before[x]===before[k]);
  m.input.relations.push({relationId:'r1',sourceClassId:id,studentIds:[x,y],relationType:'must_separate'});
  assert.ok(actions.saveInput(id,m).ok);
  assert.deepEqual(selectors.ctx().plan.assignment,before);
  assert.equal(readBoard(previewBoard()).relations[0].ok,false);
  assert.equal(actions.runFinalCheck().valid,false);
  assert.equal(actions.confirmFinal().ok,false);
  const fixed = message(c,id);
  fixed.input.relations = [];
  assert.ok(actions.saveInput(id,fixed).ok);
  assert.ok(actions.runFinalCheck().valid);
  assert.ok(actions.confirmFinal().ok);
  actions.lockInputs(false);
  assert.equal(actions.saveInput(id,message(c,id)).error,'locked');
});
