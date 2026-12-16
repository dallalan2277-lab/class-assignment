// 다중 선택 토글 상태 머신 (05 §4.5, D-004) — 화면(키보드·마우스·끌어다 놓기)이 같은 함수를 부른다.
// 규칙: 내 쪽(sideA) = 처음 누른 학생(묶음 전체)의 반. 같은 반 다른 학생 → 내 쪽에 추가, 다시 누르면 빠짐(묶음 통째).
//       상대 쪽(sideB) = 다른 반. 다른 반 학생 → 상대 쪽에 추가(교체 아님), 다시 누르면 빠짐. 상대 반은 한 반만:
//       세 번째 반 학생 → pendingSwitch(확인 질문) → confirmSwitch / cancelSwitch.
// 상태는 불변 객체. ctx = { assignment, bundles(computeBundles 결과), instance? (이름 표시용) }

export function createSelection() {
  return Object.freeze({ sideA: null, sideB: null, pendingSwitch: null, notice: null });
}
export function clearSelection() { return createSelection(); }

const N = (ctx) => {
  const st = new Map((ctx.instance?.students || []).map((s) => [s.studentId, s.name || s.studentId]));
  const cl = new Map((ctx.instance?.classes || []).map((c) => [c.classId, c.name || c.classId]));
  return { s: (id) => st.get(id) ?? id, c: (id) => cl.get(id) ?? id };
};

function bundleNotice(ctx, members) {
  if (members.length < 2) return null;
  const n = N(ctx);
  return `${members.map(n.s).join('와 ')}는 필수 동반 묶음이라 함께 움직입니다.`;
}

const without = (ids, remove) => ids.filter((x) => !remove.includes(x));

export function toggleStudent(state, studentId, ctx) {
  const classId = ctx.assignment[studentId];
  if (classId === undefined) return state;
  const members = ctx.bundles ? ctx.bundles.membersOf(studentId) : [studentId];
  const notice = bundleNotice(ctx, members);
  const { sideA, sideB } = state;
  if (!sideA) return Object.freeze({ sideA: { classId, studentIds: members }, sideB: null, pendingSwitch: null, notice });
  if (sideA.studentIds.includes(studentId)) {
    const ids = without(sideA.studentIds, members);
    if (ids.length) return Object.freeze({ ...state, sideA: { classId: sideA.classId, studentIds: ids }, pendingSwitch: null, notice: null });
    // 내 쪽이 비면 상대 쪽이 내 쪽이 된다
    return Object.freeze({ sideA: sideB, sideB: null, pendingSwitch: null, notice: null });
  }
  if (classId === sideA.classId) return Object.freeze({ ...state, sideA: { classId, studentIds: [...sideA.studentIds, ...without(members, sideA.studentIds)] }, pendingSwitch: null, notice });
  if (sideB && sideB.studentIds.includes(studentId)) {
    const ids = without(sideB.studentIds, members);
    return Object.freeze({ ...state, sideB: ids.length ? { classId: sideB.classId, studentIds: ids } : null, pendingSwitch: null, notice: null });
  }
  if (!sideB || sideB.classId === classId) {
    const prev = sideB ? sideB.studentIds : [];
    return Object.freeze({ ...state, sideB: { classId, studentIds: [...prev, ...without(members, prev)] }, pendingSwitch: null, notice });
  }
  // 세 번째 반: 확인 질문
  const n = N(ctx);
  return Object.freeze({
    ...state,
    pendingSwitch: { fromClassId: sideB.classId, toClassId: classId, studentIds: members, question: `상대 반은 한 반만 고를 수 있습니다. ${n.c(sideB.classId)} 선택을 지우고 ${n.c(classId)}으로 바꿀까요?` },
    notice: null,
  });
}

export function confirmSwitch(state) {
  if (!state.pendingSwitch) return state;
  const p = state.pendingSwitch;
  return Object.freeze({ ...state, sideB: { classId: p.toClassId, studentIds: p.studentIds }, pendingSwitch: null });
}
export function cancelSwitch(state) { return state.pendingSwitch ? Object.freeze({ ...state, pendingSwitch: null }) : state; }

/** 선택 인원 비교 줄 (미리보기 패널 맨 위, 항상 보임) */
export function comparisonLine(state, ctx) {
  const n = N(ctx);
  if (!state.sideA) return '학생을 눌러 고르세요.';
  const size = (cid) => Object.values(ctx.assignment).filter((c) => c === cid).length;
  const fmt = (side) => `${n.c(side.classId)} ${side.studentIds.length}명 [${side.studentIds.map(n.s).join('+')}]`;
  const a = state.sideA, b = state.sideB;
  if (!b) return `${fmt(a)} 선택됨 — 상대 반 학생을 고르거나 옮길 반 머리글을 누르세요.`;
  const na = a.studentIds.length, nb = b.studentIds.length;
  if (na === nb) return `${fmt(a)} ↔ ${fmt(b)} 선택됨 — ${na}명 ↔ ${nb}명, 두 반 인원 그대로.`;
  const sa = size(a.classId), sb = size(b.classId);
  const lack = na > nb ? `${n.c(b.classId)}에서 ${na - nb}명 더` : `${n.c(a.classId)}에서 ${nb - na}명 더`;
  return `${fmt(a)} ↔ ${fmt(b)} 선택됨 — 같은 인원 교환이 되려면 ${lack} 고르세요. 지금 그대로면 ${n.c(a.classId)} ${sa}→${sa - na + nb}명, ${n.c(b.classId)} ${sb}→${sb - nb + na}명(정원 안이면 가능).`;
}

/** 현재 선택 → EditOp 재료. moveToClassId 가 있으면 MOVE(상대 쪽 무시) */
export function selectionToRequest(state, { moveToClassId } = {}) {
  if (!state.sideA) return null;
  if (moveToClassId) return { command: 'MOVE', sideAIds: state.sideA.studentIds, toClassId: moveToClassId };
  if (!state.sideB) return null;
  return { command: 'SWAP', sideAIds: state.sideA.studentIds, sideBIds: state.sideB.studentIds };
}
