// app에서 node test/review/r2_roundtrip.mjs. 옛 내보내기 모듈은 로컬 Git에서 메모리로만 읽는다.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import * as XLSX from 'xlsx';
import {parseBasePlan,buildProjectFromBasePlan,matchBasePlanToProject,applyBasePlan,makeBaseAssignment} from '../../src/core/importers/basePlan.mjs';
import {importRoster,buildProjectFromRoster} from '../../src/core/importers/roster.mjs';
import {validateProject,validateWorkspace,assignmentModeOf,defaultRepairSettings} from '../../src/core/schema/schema.mjs';
import {Collector,buildAllClassPackages,createDraftSubmission,markSubmitted} from '../../src/core/collect/collector.mjs';
import {packWorkspace,unpackWorkspace} from '../../src/core/crypto/crypto_pack.mjs';
import {participantSnapshot,boardView,scanForLeaks,publicExcelRows} from '../../src/core/projections/projections.mjs';
import {exportAssignment,exportChangeList} from '../../src/core/exporters/excel.mjs';

const original='bb1337c1332ef541ac289535b9e5bec4bb0a6717';
function oldModule(path,dep,url){
  const src=execFileSync('git',['show',original+':app/src/core/'+path],{encoding:'utf8',cwd:new URL('../../',import.meta.url)});
  assert(src.includes(dep));
  return 'data:text/javascript;base64,'+Buffer.from(src.replace(dep,url)).toString('base64');
}
const legacyProjection=oldModule('projections/projections.mjs','../schema/schema.mjs',new URL('../../src/core/schema/schema.mjs',import.meta.url).href);
const legacy=await import(oldModule('exporters/excel.mjs','../projections/projections.mjs',legacyProjection));
const head=['반','번호','이름','성별','학번','배정 반','석차'];
const symbols=['=','+','-','@'];
const data=Array.from({length:36},(_,i)=>[1+Math.floor(i/12),i%12+1,(symbols[i]??'')+'합성'+i,i%2?'여':'남','00'+(100+i),1+i%3+'반',765001+i]);
const wb=XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([head,...data]),'합성');
const parsed=parseBasePlan(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}),{XLSX});
const roster=importRoster([head.slice(0,5),...data.slice().reverse().map(r=>r.slice(0,5))]);
const opts={projectId:'r2',rosterVersion:'v8',targetClassIds:['T1','T2','T3'],sourceLabel:'C:/test/BASE_ONLY.xlsx'};
const old=buildProjectFromRoster(roster,opts).project;
const oldCopy=structuredClone(old);
const collector=new Collector(old);
for(const pkg of buildAllClassPackages(old)){
  const sub=createDraftSubmission(pkg);
  for(const ev of sub.evaluations){ev.reviewed=true;ev.schoolLifeGrade=1}
  assert(markSubmitted(sub).ok && collector.ingest(sub).accepted);
}
const ws=collector.toWorkspace();
assert.equal(ws.submissions.length,3);
async function roundtrip(workspace){
  assert.deepEqual(validateWorkspace(workspace),[]);
  const pw=randomUUID(), bytes=await packWorkspace(workspace,pw,{iterations:1000});
  const opened=await unpackWorkspace(bytes,pw);
  assert.deepEqual(opened.workspace.project,workspace.project);
  const restored=Collector.fromWorkspace(opened.workspace);
  assert(restored.ok);
  const after=restored.collector.toWorkspace();
  assert.deepEqual(after.submissions,ws.submissions);
  assert.deepEqual(after.project,workspace.project);
  return restored.collector.project;
}
for(const k of ['assignmentMode','baseAssignment','repairSettings']) assert(!Object.hasOwn(old,k));
assert.equal(assignmentModeOf(await roundtrip(ws)),'full');
const m=matchBasePlanToProject(parsed,old,{studentNoById:roster.studentNoById});
assert(m.ok);
const project=applyBasePlan(old,m,opts);
assert.deepEqual(old,oldCopy);
assert.deepEqual(project.students.map(s=>s.studentId),old.students.map(s=>s.studentId));
assert.equal(project.rosterVersion,old.rosterVersion);
const bySeat=p=>Object.fromEntries(p.students.map(s=>[s.currentClassId+'/'+s.currentNumber,[s.name,p.baseAssignment.assignment[s.studentId],s.score]]));
for(const sizeTolerance of [0,1,2]){
  const o={...opts,sizeTolerance}, direct=buildProjectFromBasePlan(parsed,o).project, attached=applyBasePlan(old,m,o);
  assert.deepEqual(bySeat(direct),bySeat(attached));
  for(const p of [direct,attached]){
    assert.equal(p.repairSettings.sizeTolerance,sizeTolerance);
    assert(p.targetClassSettings.classes.every(c=>c.minSize===10&&c.maxSize===14));
    for(const s of p.students){
      const r=data.find(r=>r[2]===s.name);
      assert.equal(p.baseAssignment.assignment[s.studentId],'N'+r[5][0]);
      assert.equal(s.score,r[6]);
    }
  }
}
const little=buildProjectFromBasePlan(parseBasePlan([head,...data.slice(0,3)]),opts).project;
assert(little.targetClassSettings.classes.every(c=>c.minSize===0&&c.maxSize===3));
assert(defaultRepairSettings().limitAcademic && defaultRepairSettings().academicTolerance===null);
const off={...project,repairSettings:{...project.repairSettings,limitAcademic:false}};
assert.equal((await roundtrip({...ws,project:off})).repairSettings.limitAcademic,false);
assert(validateProject({...off,repairSettings:{limitAcademic:0}}).length>0);
const restored=await roundtrip({...ws,project});
const ba=project.baseAssignment, originalMap=structuredClone(ba.assignment);
const first=project.students[0].studentId;
for(const b of [ba,restored.baseAssignment,makeBaseAssignment(originalMap,opts)]){
  assert.equal(b.sourceLabel,'BASE_ONLY.xlsx');
  assert(Object.isFrozen(b)&&Object.isFrozen(b.assignment));
  assert.throws(()=>{b.assignment[first]='N9'},TypeError);
}
for(const mutate of [b=>b.assignment[first]=b.assignment[first]==='N1'?'N2':'N1',b=>b.assignment.extra='N1',b=>delete b.assignment[first],b=>b.contentHash='bad']){
  const p=structuredClone(project);mutate(p.baseAssignment);
  assert(validateProject(p).some(e=>e.code==='BASE_ASSIGNMENT_TAMPERED'));
  assert(!Collector.fromWorkspace({...ws,project:p}).ok);
}
for(const [key,change] of [['UNKNOWN_STUDENT',a=>a.extra='N1'],['MISSING_STUDENT',a=>delete a[first]],['UNKNOWN_CLASS',a=>a[first]='N99']]){
  const a={...originalMap};change(a);
  assert(validateProject({...project,baseAssignment:makeBaseAssignment(a)}).some(e=>e.code==='BASE_ASSIGNMENT_'+key));
}
const excluded=structuredClone(project);excluded.students[0].excluded=true;
assert(validateProject(excluded).some(e=>e.code==='BASE_ASSIGNMENT_EXCLUDED_STUDENT'));
console.log('CHECK 옛/새 작업 파일, 제출 3건, 두 경로 36명, 정원·설정, 변조·얼림');
function probe(id,p){
  try{const errors=validateProject(p);console.log('PROBE',id,'오류 수',errors.length,'수합기 복원',Collector.fromWorkspace({...ws,project:p}).ok)}
  catch(e){console.log('PROBE',id,e.name,e.message)}
}
probe('G 잘못된 학급 목록',{...project,targetClassSettings:{...project.targetClassSettings,classIds:{}}});
probe('H 잘못된 가져온 시각',{...project,baseAssignment:{...ba,importedAt:'어제'}});
const wide=structuredClone(project);
wide.targetClassSettings.classes[0].maxSize=99;
probe('I 필수 정원 상한 99',wide);
if(!validateProject(wide).length){
  const loaded=await roundtrip({...ws,project:wide});
  console.log('PROBE I 저장·복원 후 상한',loaded.targetClassSettings.classes[0].maxSize);
}
const snapshot={evaluations:ws.submissions.flatMap(s=>s.evaluations),relations:[],fixedAssignments:[]};
function clean(v){
  const text=JSON.stringify(v);
  assert(!/BASE_ONLY|7650\d\d|석차|기초 배정|"(?:baseAssignment|baseClassId|contentHash|repairSettings|rank|scores?|changed)":/.test(text));
  assert(!text.includes(ba.contentHash));
}
for(const pkg of buildAllClassPackages(project)){clean(pkg);clean(createDraftSubmission(pkg))}
clean(ws.submissions);
const target=Object.fromEntries(project.targetClassSettings.classes.map(c=>[c.classId,c.name]));
const current=Object.fromEntries(project.currentClasses.map(c=>[c.currentClassId,c.label]));
const safe=v=>symbols.includes(v[0])?"'"+v:v;
const students=project.students,ids=students.map(s=>s.studentId);
const reason=s=>symbols[Number(s.name.split('합성')[1])%4]+'근거, "확인"';
const changeRows=students.map(s=>({studentId:s.studentId,reason:reason(s)}));
function tables(result,format){
  assert(result.ok,result.code);
  const wb=format==='xlsx'?XLSX.read(result.bytes,{type:'array'}):XLSX.read(new TextDecoder().decode(result.bytes),{type:'string',raw:true});
  return wb.SheetNames.map(name=>{
    const ws=wb.Sheets[name];
    assert(!Object.values(ws).some(cell=>cell?.f));
    return {name,rows:XLSX.utils.sheet_to_json(ws,{header:1,raw:false,defval:'',blankrows:false})};
  });
}
function verify(rows,a,changes){
  const [header,...body]=rows;
  const get=(row,key)=>{assert(header.includes(key),key);return row[header.indexOf(key)]};
  const expected=students.filter(s=>!changes||a[s.studentId]!==originalMap[s.studentId]);
  assert.equal(body.length,expected.length);
  const todo=new Map(expected.map(s=>[safe(s.name),s]));
  for(const row of body){
    const name=get(row,'이름'),s=todo.get(name);
    assert(s);todo.delete(name);
    const id=s.studentId;
    assert.equal(get(row,'기초 배정 반'),target[originalMap[id]]);
    assert.equal(get(row,changes?'최종 반':'새 반'),target[a[id]]);
    assert.equal(get(row,'이전 반'),current[s.currentClassId]);
    assert.equal(+get(row,'이전 번호'),s.currentNumber);
    if(changes)assert.equal(get(row,'근거'),safe(reason(s)));
    else assert.equal(get(row,'변경'),originalMap[id]===a[id]?'':'변경');
  }
  assert.equal(todo.size,0);
}
let seed=24681357,total=0;
function rand(n){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n}
for(let trial=0;trial<22;trial++){
  const values=ids.map(id=>originalMap[id]);
  if(trial===1)values.forEach((v,i)=>values[i]='N'+(Number(v[1])%3+1));
  if(trial>=2)for(let i=values.length-1;i>0;--i){const j=rand(i+1);[values[i],values[j]]=[values[j],values[i]]}
  const a=Object.fromEntries(ids.map((id,i)=>[id,values[i]]));
  total+=ids.filter(id=>originalMap[id]!==a[id]).length;
  const host={project,snapshot,plan:{planId:'p',version:1,assignment:a}};
  if(trial===1){
    for(const [kind,v] of [['participant',participantSnapshot(host)],['board',boardView(host,{level:'aggregate'})],['board',boardView(host,{level:'names'})]]){
      clean(v);assert(scanForLeaks(v,kind).ok);
    }
    clean(publicExcelRows(host));
  }
  for(const format of ['xlsx','csv']){
    const options={format,XLSX,changeRows};
    const main=tables(exportAssignment(host,{...options,kind:'teacher'}),format);
    verify(main[0].rows,a,false);
    if(format==='xlsx'){
      assert.deepEqual(main.map(t=>t.name),['교사용','변경 내역']);
      verify(main[1].rows,a,true);
    }else verify(tables(exportChangeList(host,options),format)[0].rows,a,true);
    const pub={...options,kind:'public'};
    const now=tables(exportAssignment(host,pub),format),before=tables(legacy.exportAssignment(host,pub),format);
    assert.deepEqual(now,before);
    clean(now);
  }
}
assert.deepEqual(ba.assignment,originalMap);
console.log('CHECK 22안 × 36명, 변경 합계',total,'명, xlsx·csv 전 셀 대조·수식·공개 범위 통과');