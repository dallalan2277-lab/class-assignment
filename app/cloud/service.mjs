// 가상 명단은 서버에서만 생성한다. 사용자 명단이나 작업 파일을 받는 기능은 없다.
import { createTutorialSandbox } from '../src/ui/tutorial/tourSandbox.mjs';
import { Collector } from '../src/core/collect/collector.mjs';
import { classData, acceptInput } from '../src/core/collect/online.mjs';
import { buildBoard } from '../src/core/liveboard/snapshot.mjs';
import { checkCloudPlan } from '../src/core/collect/checkCloudPlan.mjs';

function initialState() {
  const {project, submissions} = createTutorialSandbox('repair');
  const collector = new Collector(project);
  if (!collector.ingestMany(submissions).every(x=>x.accepted)) throw Error('seed');
  return {rev:1, locked:false, workspace:collector.toWorkspace(), assignment:null};
}

// adapter가 인증과 잠금을 마친 뒤에만 호출한다. role=0 담당자, 1~5 해당 반 담임.
export function request(message, role, db) {
  const {op} = message;
  const admin = role === 0;
  if (!Number.isInteger(role) || role < 0 || role > 5 ||
      !(admin ? ['init','read','lock','plan','clear'] : ['read','save']).includes(op)) return {error:'denied'};
  if (op === 'read' && message.rev > 0 && message.rev === db.revision()) return {unchanged:true};
  let data = db.read();
  if (!data) {
    if (op !== 'init') return {error:'empty'};
    data = initialState();
    db.write(data);
  }
  if (['lock','plan','clear'].includes(op) && message.rev !== data.rev) return {error:'conflict'};
  if (op === 'clear') { db.clear(); return {cleared:true}; }
  const {workspace} = data;
  const restored = Collector.fromWorkspace(workspace);
  if (!restored.ok || workspace.project.projectId !== 'tutorial-sandbox-repair') throw Error('workspace');
  const c = restored.collector;
  const id = c.classIds[role-1];
  if (op === 'save') {
    if (data.locked) return {error:'locked'};
    const input = message.input;
    if (!Array.isArray(input?.relations) || input.relations.length > 200 ||
        input.relations.some(r=> !r || typeof r.relationId !== 'string' || r.relationId.length>80 ||
          !Array.isArray(r.studentIds) || r.studentIds.length>136)) return {error:'invalid'};
    let saved;
    try {
      saved = acceptInput(c,id,{input,base:message.base,submit:message.submit===true},'teacher');
    } catch { return {error:'invalid'}; }
    if (saved.error) return saved;
    data.workspace = c.toWorkspace({changeLog:[...workspace.changeLog,saved.entry]});
  }
  if (op === 'lock') {
    if (typeof message.locked !== 'boolean') return {error:'invalid'};
    data.locked = message.locked;
  }
  if (op === 'plan') {
    const checked = checkCloudPlan(workspace,message.assignment);
    if (!checked.ok) return {error:'invalid'};
    data.assignment = checked.assignment;
  }
  if (['lock','plan','save'].includes(op)) {
    data.rev++;
    db.write(data);
  }
  const snapshot = c.merge();
  const project = c.project;
  const board = buildBoard({project,snapshot,assignment:data.assignment ?? project.baseAssignment.assignment,
    classInputs:c.latest,planLabel:data.assignment ? '자동 보정 결과' : '연습용 기초 배정'});
  const result = {rev:data.rev,locked:data.locked,board,pending:snapshot.conflicts.some(r=>r.status==='open')};
  return admin ? {...result,workspace:data.workspace} : {...result, ...classData(c,id)};
}
