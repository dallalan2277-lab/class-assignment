import { buildClassPackage, createDraftSubmission, markSubmitted } from './collector.mjs';

export function classData(collector, id) {
  const pkg = buildClassPackage(collector.project,id);
  const rec = collector.latest.get(id);
  return { pkg, draft:rec?.submission ?? createDraftSubmission(pkg), base:rec?.contentHash ?? null };
}

// 연결을 수락할 때 정한 학급만 허용한다. 버전·시각·검토 수는 담당자 PC에서 정한다.
export function acceptInput(collector, id, { base, input, submit }, actor) {
  const rec = collector.latest.get(id);
  if ((rec?.contentHash ?? null) !== base) return { error:'conflict' };
  const { pkg } = classData(collector,id);
  const prev = rec?.submission ?? createDraftSubmission(pkg);
  const draft = createDraftSubmission(pkg);
  if (!Array.isArray(input?.evaluations) || !Array.isArray(input?.relations)) return { error:'invalid' };
  draft.evaluations = input.evaluations;
  draft.relations = input.relations;
  draft.submissionVersion = (rec?.submission.submissionVersion ?? 0)+1;
  draft.reviewedCount = draft.evaluations.filter(e => e?.reviewed === true).length;
  if (submit || (prev.status === 'submitted' && draft.reviewedCount === pkg.ownStudents.length)) {
    if (!markSubmitted(draft).ok) return { error:'incomplete' };
  }
  const accepted = collector.ingest(draft);
  if (!accepted.accepted) return { error:'invalid' };
  return { entry:inputChange(prev,draft,actor) };
}

export function inputChange(prev,draft,actor) {
  const id = draft.currentClassId;
  const grades = new Map(prev.evaluations.map(e => [e.studentId,e]));
  const changes = draft.evaluations.filter(e => {
    const old = grades.get(e.studentId);
    return old.reviewed !== e.reviewed || old.schoolLifeGrade !== e.schoolLifeGrade;
  }).map(e => ({ id:e.studentId, from:grades.get(e.studentId).reviewed ? grades.get(e.studentId).schoolLifeGrade : null,
    to:e.reviewed ? e.schoolLifeGrade : null }));
  const difference = (a,b) => a.relations.filter(r => !b.relations.some(t => t.relationId === r.relationId &&
    t.relationType === r.relationType && JSON.stringify(t.studentIds) === JSON.stringify(r.studentIds)))
    .map(({relationType,studentIds}) => ({relationType,studentIds}));
  return { kind:'classInput', id, actor, at:new Date().toISOString(), changes, added:difference(draft,prev),
    removed:difference(prev,draft), submitted:draft.status === 'submitted', version:draft.submissionVersion };
}
