import {createRequire} from 'node:module';
const XLSX=createRequire(import.meta.url)('xlsx');
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {actions as a,selectors as q,store,setEngineFactory} from '../../src/ui/state/appStore.mjs';
import {createEngineHandler} from '../../src/worker/engine.worker.mjs';
import {createTutorialSandbox} from '../../src/ui/tutorial/tourSandbox.mjs';
import {validateProject} from '../../src/core/schema/schema.mjs';
import {buildClassPackage,createDraftSubmission,markSubmitted} from '../../src/core/collect/collector.mjs';
import {compareToBase} from '../../src/core/validator/repairCheck.mjs';
import {participantSnapshot,boardView,publicExcelRows,scanForLeaks} from '../../src/core/projections/projections.mjs';
import {makeBaseStudents,singleSheetAoa,aoaToCsv} from '../fixtures/basePlanFiles.mjs';
import {repairMinimalityLines} from '../../src/ui/state/teacherText.mjs';
const S=()=>store.get(), C=()=>q.ctx(S()), B=()=>q.baseCompare(S()).comparison;
const people=makeBaseStudents({total:8,male:4,currentClassCount:2,targetClassCount:2});
const csv=p=>aoaToCsv(singleSheetAoa(p));
const key=randomUUID();
let ended=0,sendLate;
function factory(hold=false){
  return ()=>{
    const w={terminate(){ended++}};
    const post=data=>queueMicrotask(()=>w.onmessage({data}));
    const run=createEngineHandler(post,{loadHighs:false});
    w.postMessage=m=>{ if(hold)sendLate=()=>run(m); else run(m); };
    post({type:'READY'});return w;
  };
}
async function start(){
  a.wipeAll();setEngineFactory(factory());
  await a.importBasePlanInput(csv(people));assert(a.applyBasePlan().ok);
  const p=S().project;
  for(const c of p.currentClasses){
    const pkg=buildClassPackage(p,c.currentClassId);
    assert(!/baseAssignment|baseClassId|repairSettings|schoolLifeGrade|academicScore|"score"|relations|rank/i.test(JSON.stringify(pkg)));
    const d=createDraftSubmission(pkg);
    for(const e of d.evaluations){e.schoolLifeGrade=0;e.reviewed=true;}
    d.reviewedCount=d.evaluations.length;markSubmitted(d);assert(S().collector.ingest(d).accepted);
  }
  a.go('S3');
}
async function run(){
  await a.runRepair({timeLimitMs:500});
  for(let i=0;i<200 && S().run.status==='running';i++)await delay(10);
  assert.equal(S().run.status,'done');assert(C());
}
function swap(){
  const ids=Object.keys(C().plan.assignment);
  const second=ids.find(id=>C().plan.assignment[id]!==C().plan.assignment[ids[0]]);
  a.go('S5');a.toggleSelect(ids[0]);a.toggleSelect(second);assert(a.commitEdit().ok);
  assert.deepEqual(B(),compareToBase(C().instance,S().project.baseAssignment.assignment,C().plan.assignment,q.repairSettings(S())));
}
async function roundtrip(){
  const saved=await a.saveWorkspace(key);assert(saved.ok);a.wipeAll();assert((await a.loadWorkspace(saved.bytes,key)).ok);
}
try{
  await start();assert(a.chooseMode('full').ok);assert(!S().project.baseAssignment);
  await start();setEngineFactory(factory(true));await a.runRepair();const count=ended;
  a.cancelRun();assert.equal(ended,count+1);sendLate();await delay(20);assert.equal(S().planOrder.length,0);
  setEngineFactory(factory());await run();assert(!a.chooseMode('full').ok);
  const original=structuredClone(S().project.baseAssignment);
  const sb=createTutorialSandbox('repair');assert.deepEqual(validateProject(sb.project),[]);
  assert.deepEqual(sb,createTutorialSandbox('repair'));
  const real=S();assert(a.enterTutorialSandbox(sb).ok);a.setRepairSettings({sizeTolerance:2});assert(a.exitTutorialSandbox().ok);
  assert.equal(S().project,real.project);assert.equal(S().collector,real.collector);assert.equal(S().plans,real.plans);
  assert(a.openCouncil().ok);
  const host=S().council.host.state;
  for(const [profile,v] of [['participant',participantSnapshot(host)],['board',boardView(host,{level:'names'})],['publicExcel',publicExcelRows(host)]])assert(scanForLeaks(v,profile).ok);
  const first=S().activePlanId;swap();assert.equal(B().moved,2);a.undoEdit();assert.equal(B().moved,0);
  await run();assert.equal(S().activePlanId,first);a.selectPlan(S().planOrder.at(-1));assert.equal(S().activePlanId,first);
  a.endCouncil();swap();a.undoEdit();assert.equal(B().moved,0);a.redoEdit();assert.equal(B().moved,2);
  assert.deepEqual(S().project.baseAssignment,original);
  assert(!/baseAssignment|baseClassId|repairSettings|schoolLifeGrade|academicScore|"score"|relations|rank/i.test(JSON.stringify(S().changeLog)));
  assert(a.runFinalCheck().valid);assert(a.confirmFinal().ok);a.duplicatePlan();
  console.log('clone',{version:C().plan.version,actualMoved:B().moved,metaMoved:C().meta.movedCount,proof:repairMinimalityLines(C().meta)});
  const previousId=S().activePlanId,meta=C().meta,cmp=B();await roundtrip();
  console.log('restore active clone',S().activePlanId===previousId,'selected status',C().plan.status);
  a.selectPlan(previousId);assert.deepEqual(C().meta,meta);assert.deepEqual(B(),cmp);assert.deepEqual(S().project.baseAssignment,original);
  console.log('OK mode/cancel/council/undo/privacy/sandbox/roundtrip per plan');
  await start();setEngineFactory(factory(true));await a.runRepair();a.go('S1');
  const switched=a.chooseMode('full');sendLate();await delay(60);
  console.log('mid-run switch',{switched:switched.ok,mode:q.mode(S()),planMode:C()?.meta.mode,stale:C()?.stale,count:S().planOrder.length});
  await start();await run();const old=S().activePlanId;
  assert(a.setRepairSettings({sizeTolerance:1}).ok);assert(C().stale);a.runFinalCheck();assert(!a.confirmFinal().ok);
  await roundtrip();console.log('criteria reload',{stale:C().stale,valid:a.runFinalCheck().valid,confirmed:a.confirmFinal().ok});
  await start();await run();a.setRepairSettings({sizeTolerance:1});await run();a.selectPlan(old);
  console.log('criteria rerun old',{stale:C().stale,valid:a.runFinalCheck().valid,confirmed:a.confirmFinal().ok});
  await start();await run();assert(a.runFinalCheck().valid);assert(a.confirmFinal().ok);
  const replaced=people.map(s=>({...s,target:s.target===1?2:1}));
  await a.importBasePlanInput(csv(replaced));assert(a.applyBasePlan().ok);
  console.log('result after reimport',S().run.resultStatus,'moved in old summary',S().run.movedCount);
  const exp=await a.exportResult({kind:'teacher'});
  const wb=exp.ok?XLSX.read(exp.bytes,{type:'array'}):null;
  console.log('reimport confirmed',{status:C().plan.status,stale:C().stale,moved:B().moved,teacherExport:exp.ok,changes:wb?XLSX.utils.sheet_to_json(wb.Sheets['변경 내역']).length:null});
  await roundtrip();assert(C().baseStale);
  console.log('old confirmed after reimport and reload',{status:C().plan.status,stale:C().stale,moved:B().moved});
  await run();assert(!C().stale);assert(a.runFinalCheck().valid);assert(a.confirmFinal().ok);
  const last=S().activePlanId;await roundtrip();
  console.log('after second confirmation and reload',{restoredLast:S().activePlanId===last,stale:C().stale,confirmed:S().planOrder.filter(id=>S().plans[id].status==='confirmed').length});
  await start();setEngineFactory(factory(true));await a.runRepair();a.go('S1');
  await a.importBasePlanInput(csv(replaced));assert(a.applyBasePlan().ok);
  sendLate();await delay(60);
  console.log('new base while running',{result:S().run.resultStatus,stale:C()?.stale,actualMoved:B().moved});
}finally{a.wipeAll();}

