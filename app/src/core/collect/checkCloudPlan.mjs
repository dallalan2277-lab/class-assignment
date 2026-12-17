import { Collector } from './collector.mjs';
import { toEngineInstance } from '../adapter/toEngineInstance.mjs';
import { defaultRepairSettings } from '../schema/schema.mjs';
import { compareToBase, isBaseComplete } from '../validator/repairCheck.mjs';

// 브라우저와 서버 모두 각자 받은 최신 제출물로 수합한다. 이전에 만든 편성안은 쓰지 않는다.
export function prepareCloudRepair(workspace) {
  const invalid = { ok: false, message: '가상 학급의 기초 배정안과 제출 자료를 확인해 주세요.' };
  try {
    const project = workspace?.project;
    if (project?.projectId !== 'tutorial-sandbox-repair' || project.assignmentMode !== 'repair'
      || !project.students.every(s => /^가상학생\d{3}$/.test(s.name))) return invalid;
    const restored = Collector.fromWorkspace(workspace);
    if (!restored.ok) return invalid;
    const snap = restored.collector.createSnapshot();
    if (!snap.ok) return { ok: false, message: '모든 반이 제출을 마쳤는지, 서로 충돌하는 관계가 있는지 확인해 주세요.' };
    const input = toEngineInstance(project, snap.snapshot);
    const baseAssignment = project.baseAssignment?.assignment;
    if (!input.ok || !isBaseComplete(input.instance, baseAssignment).ok) return invalid;
    const criteria = { ...defaultRepairSettings(), ...project.repairSettings };
    return { ok: true, instance: input.instance, baseAssignment, criteria };
  } catch {
    return invalid;
  }
}

export function checkCloudPlan(workspace, assignment) {
  const input = prepareCloudRepair(workspace);
  if (!input.ok) return input;
  const { instance, baseAssignment, criteria } = input;
  const invalid = { ok: false, message: '배정 누락, 필수 조건 또는 보정 기준을 확인해 주세요.' };
  try {
    if (!isBaseComplete(instance, assignment).ok) return invalid;
    const check = compareToBase(instance, baseAssignment, assignment, criteria);
    if (check.hard.after.length || !check.criteriaCheck.ok) return invalid;
    return { ok: true, assignment };
  } catch {
    return invalid;
  }
}
