// 편집 동작 정의 (05 §7.2, D-004): SWAP / MOVE, 묶음 펼치기, 적용 사본, 전송용 델타, 반대 동작
// - 순수 함수. 원래 배정표를 바꾸지 않고 새 사본을 돌려준다. core/engine 을 import 하지 않는다.
//
// EditOp = { command:'SWAP'|'MOVE', sideA:{ fromClassId, studentIds }, sideB:{ fromClassId, studentIds }|null,
//            toClassIdForA, toClassIdForB? , undoOfVersion? }

const err = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });

function expandSide(bundleInfo, assignment, ids) {
  const studentIds = bundleInfo ? bundleInfo.expand(ids) : [...new Set(ids)];
  for (const id of studentIds) if (assignment[id] === undefined) return err('UNKNOWN_STUDENT', '배정표에 없는 학생이 있습니다. 화면을 다시 열어 주세요.', { studentIds: [id] });
  const classes = new Set(studentIds.map((id) => assignment[id]));
  if (classes.size !== 1) return err('STRUCTURE_INVALID', '한쪽에 고른 학생(묶음 포함)이 서로 다른 반에 있습니다.', { studentIds, classIds: [...classes] });
  return { ok: true, fromClassId: [...classes][0], studentIds };
}

/** 맞교환: sideA 전원 → sideB 의 반, sideB 전원 → sideA 의 반 (1:1 = 양쪽 묶음 크기 1) */
export function buildSwap(assignment, bundleInfo, sideAIds, sideBIds) {
  if (!sideAIds?.length || !sideBIds?.length) return err('EMPTY_SELECTION', '맞교환할 학생을 양쪽 모두 골라 주세요.');
  const a = expandSide(bundleInfo, assignment, sideAIds);
  if (!a.ok) return a;
  const b = expandSide(bundleInfo, assignment, sideBIds);
  if (!b.ok) return b;
  if (a.fromClassId === b.fromClassId) return err('SAME_CLASS', '같은 반 학생끼리는 맞교환할 수 없습니다.');
  return {
    ok: true,
    op: { command: 'SWAP', sideA: { fromClassId: a.fromClassId, studentIds: a.studentIds }, sideB: { fromClassId: b.fromClassId, studentIds: b.studentIds }, toClassIdForA: b.fromClassId, toClassIdForB: a.fromClassId },
  };
}

/** 단순 이동: sideA 전원 → 목표 반 */
export function buildMove(assignment, bundleInfo, sideAIds, toClassId) {
  if (!sideAIds?.length) return err('EMPTY_SELECTION', '옮길 학생을 골라 주세요.');
  const a = expandSide(bundleInfo, assignment, sideAIds);
  if (!a.ok) return a;
  if (!toClassId) return err('EMPTY_SELECTION', '옮길 반을 골라 주세요.');
  if (a.fromClassId === toClassId) return err('SAME_CLASS', '이미 그 반에 있습니다.');
  return { ok: true, op: { command: 'MOVE', sideA: { fromClassId: a.fromClassId, studentIds: a.studentIds }, sideB: null, toClassIdForA: toClassId } };
}

/** 동작으로 움직이는 학생 목록 [{ studentId, fromClassId, toClassId }] */
export function movesOf(op) {
  const out = op.sideA.studentIds.map((id) => ({ studentId: id, fromClassId: op.sideA.fromClassId, toClassId: op.toClassIdForA }));
  if (op.command === 'SWAP' && op.sideB) for (const id of op.sideB.studentIds) out.push({ studentId: id, fromClassId: op.sideB.fromClassId, toClassId: op.toClassIdForB });
  return out;
}

/** 적용 사본 (원본 불변) */
export function applyOp(assignment, op) {
  const next = { ...assignment };
  for (const m of movesOf(op)) next[m.studentId] = m.toClassId;
  return next;
}

/** 협의회 DELTA.op 모양 (05 §2.11): { command, studentIds, toClassIds, fromClassIds, undoOfVersion? } */
export function toDeltaOp(op) {
  const ms = movesOf(op);
  const out = { command: op.command, studentIds: ms.map((m) => m.studentId), toClassIds: ms.map((m) => m.toClassId), fromClassIds: ms.map((m) => m.fromClassId) };
  if (Number.isInteger(op.undoOfVersion)) out.undoOfVersion = op.undoOfVersion;
  return out;
}

/** 반대 동작 (되돌리기용): 같은 학생들을 fromClassIds 로 보낸다 */
export function inverseOp(op) {
  if (op.command === 'MOVE') {
    return { command: 'MOVE', sideA: { fromClassId: op.toClassIdForA, studentIds: op.sideA.studentIds.slice() }, sideB: null, toClassIdForA: op.sideA.fromClassId };
  }
  return {
    command: 'SWAP',
    sideA: { fromClassId: op.toClassIdForA, studentIds: op.sideA.studentIds.slice() },
    sideB: { fromClassId: op.toClassIdForB, studentIds: op.sideB.studentIds.slice() },
    toClassIdForA: op.sideA.fromClassId, toClassIdForB: op.sideB.fromClassId,
  };
}

/** 두 반 인원 변화 (선택 인원 비교 줄·정원 안내용) */
export function sizeChange(assignment, op) {
  const count = (cid) => Object.values(assignment).filter((c) => c === cid).length;
  const out = {};
  for (const m of movesOf(op)) {
    for (const cid of [m.fromClassId, m.toClassId]) if (!out[cid]) out[cid] = { before: count(cid), after: 0 };
  }
  const next = applyOp(assignment, op);
  for (const cid of Object.keys(out)) out[cid].after = Object.values(next).filter((c) => c === cid).length;
  return out;
}
