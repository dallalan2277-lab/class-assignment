// node test/review/r2_import.mjs  (app 폴더, 합성 통합 문서만 메모리에서 생성)
// CHECK 는 정상 동작 확인, PROBE 는 반례 관측값. 수정 뒤에도 결과를 비교할 수 있다.
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {parseBasePlan,buildProjectFromBasePlan,matchBasePlanToProject,applyBasePlan} from '../../src/core/importers/basePlan.mjs';
import {importRoster,buildProjectFromRoster} from '../../src/core/importers/roster.mjs';

const H=['현재 반','번호','이름','성별','배정 반','학번','석차','성적'];
const rows=Array.from({length:6},(_,i)=>[i<3?1:2,i+1,'가상A'+i,i%2?'여':'남',1+(i%2),'00'+(11+i),i+1,80+i]);
const clone=structuredClone;
function book(sheets){
  const wb=XLSX.utils.book_new();
  for(const [name,table,edit,hidden] of sheets){
    const ws=XLSX.utils.aoa_to_sheet(table);
    edit?.(ws);
    XLSX.utils.book_append_sheet(wb,ws,name);
    if(hidden)XLSX.utils.book_set_sheet_visibility(wb,name,1);
  }
  return XLSX.write(wb,{type:'buffer',bookType:'xlsx'});
}
const parse=(sheets,opts={})=>parseBasePlan(book(sheets),{XLSX,...opts});
const one=(data=rows,head=H,edit)=>parse([['배정표',[head,...data],edit]]);
const build=(p,measure='auto')=>buildProjectFromBasePlan(p,{projectId:'r2',measure});
function roster(data){
  const list=importRoster([['반','번호','이름','성별','학번','제외'],...data.map(r=>[...r.slice(0,4),r[5],r[8]??''])]);
  assert(list.ok);
  const r=buildProjectFromRoster(list,{projectId:'r2',targetClassIds:['N1','N2']});
  assert(r.ok);
  return {project:r.project,studentNoById:list.studentNoById};
}
const base=roster(rows);
function match(p,b=base){return matchBasePlanToProject(p,b.project,b)}
const codes=r=>[...new Set(r.issues.map(i=>i.code))].join(',');
const log=(id,r,...args)=>console.log('PROBE',id,'ok='+r.ok,codes(r)||'없음',...args);
function blocked(id,p,code,b=base){
  const before=clone(b.project), m=match(p,b);
  assert(!m.ok && m.issues.some(i=>i.code===code),id+' '+codes(m));
  assert.deepEqual(m.assignmentByStudentId,{});
  assert.equal(m.scoresByStudentId,null);
  assert.throws(()=>applyBasePlan(b.project,m),{code:'BASE_PLAN_NOT_OK'});
  assert.deepEqual(b.project,before);
  if(!p.ok)assert.equal(build(p).project,null);
  console.log('CHECK',id,codes(m));
}
function edit(fn){const data=clone(rows);fn(data);return data}
for(const other of [2,4]){
  const same=edit(d=>d[other][2]=d[0][2]), b=roster(same);
  assert(match(one(same),b).ok);
  const short=same.filter((_,i)=>i!==other);
  blocked('동명 한 명만 '+other,one(short),'MISSING_FROM_PLAN',b);
  blocked('이름만 '+other,one(short.map(r=>[r[2],r[4]]),['이름','배정반']),'AMBIGUOUS_NAME',b);
  const flipped=clone(same);
  flipped[0][4]=2;
  [flipped[0][5],flipped[other][5]]=[flipped[other][5],flipped[0][5]];
  const p=one(flipped), m=match(p,b);
  const bySeat=project=>project.students.map(s=>project.baseAssignment.assignment[s.studentId]);
  log('A1 동명 학번 교환 '+other,m,m.ok?'두 경로 반 불일치 '+bySeat(build(p).project).filter((v,i)=>v!==bySeat(applyBasePlan(b.project,m))[i]).length:'차단');
}
for(const target of [1,2]){
  const d=clone(rows);d.push([...rows[0]]);d.at(-1)[4]=target;
  blocked('두 줄 '+target,one(d),target===1?'DUPLICATE_ROW_SAME_TARGET':'DUPLICATE_ROW_DIFF_TARGET');
}
blocked('누락',one(rows.slice(1)),'MISSING_FROM_PLAN');
blocked('없는 학생',one([...rows,[3,7,'가상Z','남',1,'099',7,91]]),'UNMATCHED_ROW');
for(const name of ['가상B0','가 상A0','가상Ａ0']){
  blocked('이름 불일치',one(edit(d=>{d[0][2]=name;d[0][5]=''})),'SEAT_NAME_MISMATCH');
}
assert(match(one(edit(d=>d[0][2]='  가상A0  '))).ok);
blocked('성별',one(edit(d=>d[0][3]='여')),'GENDER_MISMATCH');
blocked('반 하나',one(rows.map(r=>r.slice(0,4)),['반',...H.slice(1,4)]),'TARGET_CLASS_COLUMN_AMBIGUOUS');
blocked('빈 배정',one(edit(d=>d[0][4]='')),'TARGET_CLASS_BLANK');
blocked('파일 전출',one(edit(d=>d[0][8]='전출'),[...H,'제외']),'EXCLUDED_ASSIGNED');
blocked('명단 전출',one(), 'EXCLUDED_ASSIGNED',roster(edit(d=>d[0][8]='전출')));
const mixed=edit(d=>{d[0][5]=11;d[1][5]='0012'});
const mix=match(one(mixed));
assert(mix.ok && mix.matchedBy.seat===1 && mix.matchedBy.studentNo===5);
blocked('학번 앞 0 소실·동명',one(rows.map((r,i)=>[i===4?rows[0][2]:r[2],r[4],i===0?11:r[5]]),['이름','배정반','학번']),'AMBIGUOUS_NAME',roster(edit(d=>d[4][2]=d[0][2])));
const swapped=edit(d=>{for(const r of d)[r[0],r[4]]=[r[4],r[0]]});
log('A2 현재·배정 교환 학번 있음',match(one(swapped)));
blocked('교환 학번 없음',one(swapped.map(r=>r.slice(0,5)),H.slice(0,5)),'UNMATCHED_ROW');
assert(codes(one(edit(d=>d.forEach(r=>r[4]=r[0])))).includes('CURRENT_EQUALS_TARGET'));
const twice=one(rows.map(r=>[...r,3-r[4]]),[...H,'새 반']);
log('B 상충하는 배정 열',build(twice),'선택 열 '+twice.sheets[0]?.mapping.targetClass);
const per=(i,label)=>[i+'반',[[label+'반 배정표'],H.slice(0,4),...rows.filter(r=>r[4]===i).map(r=>r.slice(0,4))]];
const conflict=parse([per(1,2),per(2,1)]);
log('C 시트·제목 교환',build(conflict),conflict.sheets.map(s=>s.name+'→'+s.targetLabel).join(' '));
const odd=parse([per(1,1),per(2,2),['3반',[['현재 반','번호','','성별'],[3,1,'가상X','여']],ws=>ws['!merges']=[XLSX.utils.decode_range('B1:C1')]]]);
log('D 세 번째 시트 이름 머리글 병합',build(odd),'인원 '+odd.rows.length);
const decimal=one(rows,H,ws=>{ws.A2.z=ws.B2.z='0.0'});
log('E 숫자 서식 0.0',decimal);
const targetDecimal=one(rows,H,ws=>ws.E2.z='0.0');
log('E 배정 숫자 하나만 서식 0.0',build(targetDecimal),targetDecimal.targetLabels);
const normalDecimal=one(rows,H,ws=>{ws.A2.v=ws.B2.v=1.0});
assert(build(normalDecimal).ok);
const swappedWithId=match(one(swapped));
if(swappedWithId.ok){
  const project=applyBasePlan(base.project,swappedWithId);
  console.log('PROBE A2 잘못된 배정 수',project.students.filter(s=>project.baseAssignment.assignment[s.studentId]!=='N'+rows.find(r=>r[2]===s.name)[4]).length);
}
log('E 문자열 1.0',one(edit(d=>{d[0][0]=d[0][1]='1.0'})));
const summary=parse([['요약',[['반','인원'],['합계',6]],null,true],['빈 시트',[]],
  ['배정',[['제목'],H,...rows,['','','합계'],['','','평균']]]]);
assert(summary.ok && summary.rows.length===6 && summary.issues.filter(i=>i.code==='SHEET_SKIPPED').length===2 && codes(summary).includes('ROW_SKIPPED'));
const refs=parse([['원본',[['제목'],['설명'],H,[],...edit(d=>{d[0][4]='';d[1][6]='98765오류';d[2][7]='92345오류'})]]]);
assert.deepEqual(refs.issues.filter(i=>i.severity==='error').map(i=>[i.code,i.ref.sheet,i.ref.row]),
  [['TARGET_CLASS_BLANK','원본',5],['INVALID_RANK','원본',6],['INVALID_SCORE','원본',7]]);
assert(!/98765|92345/.test(JSON.stringify([refs.issues,build(refs).issues,match(refs).issues])));
console.log('CHECK 줄 번호·문구',refs.issues.map(i=>i.message).join(' / '));
const labels=one(edit(d=>['1반','2-1','1','10반','2반','11반'].forEach((v,i)=>d[i][4]=v)));
assert.deepEqual(labels.targetClasses.map(t=>[t.key,t.count]),[['1',3],['2',1],['10',1],['11',1]]);
for(const field of [6,7]){
  const data=edit(d=>['결시','','-'].forEach((v,i)=>d[i][field]=v));
  const single=one(data.map(r=>[...r.slice(0,6),r[field]]),[...H.slice(0,6),H[field]]);
  const p=one(data), key=field===6?'rank':'score';
  for(const project of [build(single).project,build(p,key).project,applyBasePlan(base.project,matchBasePlanToProject(p,base.project,{...base,measure:key}))]){
    assert.equal(project.academicSettings.direction,field===6?'lower_better':'higher_better');
    assert.deepEqual(project.students.map(s=>s.score),[null,null,null,...rows.slice(3).map(r=>r[field])]);
    assert(project.students.every(s=>s.scores[H[field]]===s.score));
  }
  assert.equal(build(p).project.academicSettings.direction,'lower_better');
  log('F 두 열 중 '+key+' 누락·해당 열 선택',build(p,key));
}
const both=one(edit(d=>{d[0][6]='결시';d[1][7]='-'}));
console.log('PROBE F 성적 선택 시 경고 위치',build(both,'score').issues.map(i=>[i.field,i.ref?.row]));
const ties=one(Array.from({length:12},(_,i)=>[1,i+1,'가상'+i,'남',1+i%2,'',1]),H.slice(0,7));
assert(codes(ties).includes('RANK_TIES_EXCESSIVE') && build(ties).project.students.every(s=>s.score===1));
const bytes=book(Array.from({length:10},(_,i)=>[(i+1)+'반',[H.slice(0,4),...Array.from({length:30},(_,j)=>[i+1,j+1,'가상'+(i*30+j),j%2?'남':'여'])]]));
const times=[];
for(let n=0;n<5;n++){
  const start=performance.now(), p=parseBasePlan(bytes,{XLSX});
  times.push(+(performance.now()-start).toFixed(1));
  assert(p.ok && p.rows.length===300 && p.sheets.length===10 && p.targetLabels[9]==='10반' && build(p).ok);
}
console.log('CHECK 300명 10시트',bytes.length,'bytes',times,'ms');