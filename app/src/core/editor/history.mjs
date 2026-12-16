// 편성안 버전·변경 이력·되돌리기/다시 하기·복제·확정 (05 §2.7, §4.5, §7.5)
// - 되돌리기는 버전을 거꾸로 돌리지 않고 "반대 동작"을 새 버전(version+1, op.undoOfVersion)으로 적용한다.
// - 모든 적용 전에 독립 검증기로 다시 검사한다(previewOp). 필수 위반이면 적용하지 않는다.
// - 편성안 객체는 불변으로 다룬다(함수마다 새 객체를 돌려줌).
import { previewOp } from './preview.mjs';
import { inverseOp, toDeltaOp } from './editOps.mjs';
import { validate } from '../validator/validator.mjs';

const freeze = (o) => Object.freeze(o);

export function createPlan({ planId, snapshotId = null, assignment, version = 0, clonedFrom = null }) {
  return freeze({ kind: 'PlanVersion', planId, snapshotId, version, assignment: freeze({ ...assignment }), status: 'draft', createdAt: new Date().toISOString(), log: freeze([]), undoStack: freeze([]), redoStack: freeze([]), clonedFrom });
}

function nextPlan(plan, op, pv, { undoOfVersion, fromUndo = false, fromRedo = false, now }) {
  const delta = toDeltaOp({ ...op, ...(Number.isInteger(undoOfVersion) ? { undoOfVersion } : {}) });
  const entry = freeze({
    planId: plan.planId, fromVersion: plan.version, toVersion: plan.version + 1, at: now || new Date().toISOString(), actor: 'host',
    op: delta,
    validation: { valid: true, scoreBefore: pv.scoreBefore, scoreAfter: pv.scoreAfter, newWarnings: pv.warnings.map((w) => w.code) },
  });
  let undoStack = plan.undoStack, redoStack = plan.redoStack;
  if (fromUndo) { undoStack = undoStack.slice(0, -1); redoStack = [...redoStack, undoStackTop(plan)]; }
  else if (fromRedo) { redoStack = redoStack.slice(0, -1); undoStack = [...undoStack, { op, version: plan.version + 1 }]; }
  else { undoStack = [...undoStack, { op, version: plan.version + 1 }]; redoStack = []; }
  return freeze({ ...plan, version: plan.version + 1, assignment: freeze({ ...pv.next }), log: freeze([...plan.log, entry]), undoStack: freeze(undoStack), redoStack: freeze(redoStack) });
}
const undoStackTop = (plan) => plan.undoStack[plan.undoStack.length - 1];

/** 확정(적용): 미리보기와 같은 검증기 결과로 판정. 실패면 { ok:false, preview } */
export function commitOp(instance, plan, op, { now } = {}) {
  if (plan.status === 'confirmed') return { ok: false, code: 'PLAN_CONFIRMED', message: '확정된 편성안은 고칠 수 없습니다. 복제해서 고쳐 주세요.' };
  const pv = previewOp(instance, plan.assignment, op);
  if (!pv.ok) return { ok: false, code: 'HARD_VIOLATION', preview: pv };
  return { ok: true, plan: nextPlan(plan, op, pv, { now }), preview: pv };
}

export function canUndo(plan) { return plan.status !== 'confirmed' && plan.undoStack.length > 0; }
export function canRedo(plan) { return plan.status !== 'confirmed' && plan.redoStack.length > 0; }

export function undo(instance, plan, { now } = {}) {
  if (!canUndo(plan)) return { ok: false, code: 'NOTHING_TO_UNDO', message: '되돌릴 변경이 없습니다.' };
  const top = undoStackTop(plan);
  const inv = inverseOp(top.op);
  const pv = previewOp(instance, plan.assignment, inv);
  if (!pv.ok) return { ok: false, code: 'UNDO_BLOCKED', message: '되돌리기를 적용하면 필수 조건에 걸립니다.', preview: pv };
  return { ok: true, plan: nextPlan(plan, inv, pv, { undoOfVersion: top.version, fromUndo: true, now }), preview: pv };
}

export function redo(instance, plan, { now } = {}) {
  if (!canRedo(plan)) return { ok: false, code: 'NOTHING_TO_REDO', message: '다시 할 변경이 없습니다.' };
  const top = plan.redoStack[plan.redoStack.length - 1];
  const pv = previewOp(instance, plan.assignment, top.op);
  if (!pv.ok) return { ok: false, code: 'REDO_BLOCKED', message: '다시 하기를 적용하면 필수 조건에 걸립니다.', preview: pv };
  return { ok: true, plan: nextPlan(plan, top.op, pv, { fromRedo: true, now }), preview: pv };
}

/** 편성안 복제: 현재 버전을 새 planId(draft)로 */
export function clonePlan(plan, newPlanId) {
  return createPlan({ planId: newPlanId, snapshotId: plan.snapshotId, assignment: plan.assignment, clonedFrom: { planId: plan.planId, version: plan.version } });
}

/** 최종 확정: 확정 직전 독립 검증 통과해야 함 */
export function confirmPlan(instance, plan) {
  if (plan.status === 'confirmed') return { ok: true, plan };
  const v = validate(instance, plan.assignment);
  if (!v.valid) return { ok: false, code: 'HARD_VIOLATION', violations: v.violations };
  return { ok: true, plan: freeze({ ...plan, status: 'confirmed', confirmedAt: new Date().toISOString() }), validation: { valid: true, score: v.score, warnings: v.balance.warnings.map((w) => w.code) } };
}
