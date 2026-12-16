// tourLogic.mjs — 튜토리얼 화면(TourOverlay.jsx)이 쓰는 순수 계산 모음
// - DOM·시계·저장소를 직접 만지지 않는다(필요한 값은 모두 인자로 받음) → Node 단위 시험으로 그대로 확인할 수 있다.
// - 브라우저·Node 공용 순수 ESM.

export const SPOT_COLOR = '#FFD23F';
export const WELCOME_STORAGE_KEY = 'ca_seen_welcome';

/** `data-tour` 값 → CSS 선택자 */
export function tourSelector(id) {
  return `[data-tour="${id}"]`;
}

const MIN_VISIBLE_PX = 2;

/** 화면에 실제로 보이는 크기인가(숨은 요소는 가로·세로 0). */
export function isVisibleRect(r) {
  return !!r && r.width >= MIN_VISIBLE_PX && r.height >= MIN_VISIBLE_PX;
}

/** 여러 요소를 한 덩어리로 묶은 사각형. 보이는 것이 하나도 없으면 null. */
export function unionRect(rects, pad = 0) {
  let box = null;
  for (const r of rects || []) {
    if (!isVisibleRect(r)) continue;
    const right = r.right ?? r.left + r.width;
    const bottom = r.bottom ?? r.top + r.height;
    box = box
      ? { left: Math.min(box.left, r.left), top: Math.min(box.top, r.top), right: Math.max(box.right, right), bottom: Math.max(box.bottom, bottom) }
      : { left: r.left, top: r.top, right, bottom };
  }
  if (!box) return null;
  return makeRect(box.left - pad, box.top - pad, box.right + pad, box.bottom + pad);
}

function makeRect(left, top, right, bottom) {
  return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/** 화면 밖으로 나간 부분을 잘라 낸다(테두리가 화면 가장자리에서 잘려 보이지 않게 margin 만큼 안쪽으로). */
export function clampRect(rect, viewportWidth, viewportHeight, margin = 4) {
  if (!rect) return null;
  const left = Math.max(margin, Math.min(rect.left, viewportWidth - margin));
  const top = Math.max(margin, Math.min(rect.top, viewportHeight - margin));
  const right = Math.max(margin, Math.min(rect.right, viewportWidth - margin));
  const bottom = Math.max(margin, Math.min(rect.bottom, viewportHeight - margin));
  return makeRect(left, top, right, bottom);
}

const px = (n) => `${Math.round(n * 10) / 10}px`;

/**
 * 어둡게 덮는 막에 구멍을 뚫는 clip-path. 바깥 사각형 + 안쪽 사각형을 evenodd 로 그려 안쪽만 비운다.
 * 구멍 안은 막이 잘려 나가므로 클릭이 아래 화면으로 그대로 통과한다.
 */
export function holeClipPath(rect) {
  if (!rect || rect.width <= 0 || rect.height <= 0) return 'none';
  const x1 = px(rect.left), y1 = px(rect.top), x2 = px(rect.right), y2 = px(rect.bottom);
  return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${x1} ${y1}, ${x1} ${y2}, ${x2} ${y2}, ${x2} ${y1}, ${x1} ${y1})`;
}

export function sameRect(a, b) {
  if (!a || !b) return a === b;
  return Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.right - b.right) < 0.5 && Math.abs(a.bottom - b.bottom) < 0.5;
}

/**
 * 말풍선 자리 정하기: 대상 아래에 넣을 자리가 있으면 아래, 없으면 위, 둘 다 좁으면 넓은 쪽.
 * 어느 경우에도 화면 밖으로 나가지 않게 가장자리에서 margin 만큼 안쪽으로 붙인다. 대상이 없으면 화면 가운데.
 */
export function placeTip({ target, tipWidth, tipHeight, viewportWidth, viewportHeight, gap = 14, margin = 12 }) {
  const clampX = (x) => Math.max(margin, Math.min(x, viewportWidth - tipWidth - margin));
  const clampY = (y) => Math.max(margin, Math.min(y, viewportHeight - tipHeight - margin));
  if (!target) {
    return { side: 'center', left: clampX((viewportWidth - tipWidth) / 2), top: clampY((viewportHeight - tipHeight) / 2) };
  }
  const below = viewportHeight - target.bottom;
  const above = target.top;
  const need = tipHeight + gap + margin;
  const side = below >= need ? 'below' : above >= need ? 'above' : below >= above ? 'below' : 'above';
  const top = side === 'below' ? target.bottom + gap : target.top - gap - tipHeight;
  return { side, left: clampX((target.left + target.right) / 2 - tipWidth / 2), top: clampY(top) };
}

/**
 * 하단 코치 바가 대상을 가리면 위로 옮긴다. 위에도 자리가 없으면(대상이 화면을 거의 다 차지) 아래에 둔다.
 */
export function coachBarSide({ hole, barHeight, viewportHeight, topReserved = 0, gap = 12 }) {
  if (!hole) return 'bottom';
  const hiddenByBottomBar = hole.bottom > viewportHeight - barHeight - gap;
  const roomAbove = hole.top - topReserved >= barHeight + gap;
  return hiddenByBottomBar && roomAbove ? 'top' : 'bottom';
}

/**
 * 코치 바 자리 정하기: 아래 → (대상을 가리면) 위 → (위에도 자리가 없으면) 대상 옆의 빈 쪽.
 * 옆에 둘 때는 대상과 겹치지 않는 폭(sideWidth)을 함께 돌려준다(오른쪽 긴 패널을 짚을 때 바가 패널 아래쪽을 가리지 않게).
 * 옆에도 자리가 없으면 아래에 둔다(이때는 화면의 [설명 접기] 버튼으로 바를 줄일 수 있다).
 */
export function coachBarDock({ hole, barHeight, viewportWidth, viewportHeight, topReserved = 0, gap = 12, margin = 16, minSideWidth = 340, maxSideWidth = 880 }) {
  const side = coachBarSide({ hole, barHeight, viewportHeight, topReserved, gap });
  if (!hole || side === 'top') return { side, sideWidth: null };
  const hiddenByBottomBar = hole.bottom > viewportHeight - barHeight - gap;
  if (!hiddenByBottomBar) return { side: 'bottom', sideWidth: null };
  const leftRoom = Math.floor(hole.left - gap - margin);
  const rightRoom = Math.floor(viewportWidth - hole.right - gap - margin);
  if (leftRoom >= minSideWidth && leftRoom >= rightRoom) return { side: 'left', sideWidth: Math.min(maxSideWidth, leftRoom) };
  if (rightRoom >= minSideWidth) return { side: 'right', sideWidth: Math.min(maxSideWidth, rightRoom) };
  return { side: 'bottom', sideWidth: null };
}

// ---------------------------------------------------------------------------
// 코치 단계 펼치기
// ---------------------------------------------------------------------------

/**
 * 자유롭게 살펴보던 연습 자료로 그 장면을 이어서 안내할 수 있는가.
 * facts: appStore 의 store.practiceFacts() — { active, track, role, hasHomeroom, hasCollector, mode, hasBase, planCount, allSubmitted }
 * - 담임 트랙: 담임 화면(담임 자료가 열린 상태)이어야 한다.
 * - 담당자 트랙: 담당자 화면 + 명단이 들어 있고, 편성 방식이 트랙과 같아야 한다(보정 트랙은 기초 배정안도).
 * - 편성 결과가 필요한 장면(requires 'planReady'): 결과가 있거나, 모든 반이 제출해 가이드가 대신 만들 수 있어야 한다.
 *   (충돌 정리 'conflictsResolved' 는 가이드가 연습 자료에서 대신 채우므로 따로 보지 않는다.)
 */
export function practiceFits(trackId, beat, facts) {
  if (!beat || !facts || facts.active === false) return false;
  if (facts.track && facts.track !== trackId) return false;
  if (trackId === 'homeroom') return facts.role === 'homeroom' && !!facts.hasHomeroom;
  if (facts.role !== 'coordinator' || !facts.hasCollector) return false;
  if (trackId === 'repair' && (facts.mode !== 'repair' || !facts.hasBase)) return false;
  if (trackId === 'coordinator' && facts.mode !== 'full') return false;
  if ((beat.requires || []).includes('planReady') && !(facts.planCount > 0) && !facts.allSubmitted) return false;
  return true;
}

/**
 * [가이드 따라가기]로 돌아올 장면. 멈췄던 장면(savedIndex)이 지금 연습 자료와 맞으면 그 장면부터,
 * 아니면(멈춘 장면이 없거나 첫 장면이거나 맞지 않으면) 처음부터 — 이때는 연습 자료도 처음 상태로 되돌린다(restart).
 * @returns {{ index:number, restart:boolean }}
 */
export function resumePoint(beats, trackId, savedIndex, facts) {
  const n = Number.isInteger(savedIndex) ? savedIndex : -1;
  if (n > 0 && n < (beats || []).length && practiceFits(trackId, beats[n], facts)) return { index: n, restart: false };
  return { index: 0, restart: true };
}

/**
 * 트랙의 단계(steps)를 화면이 한 번에 하나씩 보여 주는 "장면(beat)" 목록으로 편다.
 * 한 단계가 대상 둘을 차례로 짚을 때(예: ⑨ 듀엣 카드 → 미리보기 패널) step.then 에 뒤 장면을 적는다.
 */
export function flattenTrack(track) {
  const beats = [];
  track.steps.forEach((step, stepIndex) => {
    const { then = [], ...first } = step;
    [first, ...then].forEach((part, partIndex) => {
      beats.push({
        ...part,
        screen: part.screen ?? step.screen,
        stepId: step.id,
        stepIndex,
        stepNo: stepIndex + 1,
        stepLabel: step.label,
        partIndex,
        partCount: then.length + 1,
        beatId: partIndex === 0 ? step.id : `${step.id}#${partIndex + 1}`,
      });
    });
  });
  return beats;
}

export function progressOf(beats, index) {
  const beat = beats[index];
  const stepCount = beats.length ? beats[beats.length - 1].stepNo : 0;
  return {
    stepNo: beat ? beat.stepNo : 0,
    stepCount,
    percent: beats.length ? Math.round(((index + 1) / beats.length) * 100) : 0,
  };
}

/** 목차에서 단계를 누르면 그 단계의 첫 장면으로 간다. */
export function firstBeatOfStep(beats, stepIndex) {
  const i = beats.findIndex((b) => b.stepIndex === stepIndex);
  return i < 0 ? 0 : i;
}

// ---------------------------------------------------------------------------
// 실습 단계: 사용자가 정말로 해 봤는지 판정
// ---------------------------------------------------------------------------

const ADJUST_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' ']);

/**
 * 대상 안에서 일어난 사건이 그 단계의 "해 보기"로 인정되는가.
 * - click  : 버튼·카드·행을 누름(키보드 Enter/Space 도 브라우저가 click 으로 바꿔 줌)
 * - adjust : 슬라이더처럼 끌거나 키로 값을 바꿈(끌기는 대상 안에서 누른 뒤 손을 뗄 때)
 * - observe / enabled 는 사건이 아니라 화면 상태를 보고 판정한다(textMatches, 버튼 켜짐) → 여기서는 항상 false
 */
export function matchesAction(action, event) {
  if (!action || !event) return false;
  if (action.type === 'click') return event.type === 'click';
  if (action.type === 'adjust') {
    if (event.type === 'click' || event.type === 'input' || event.type === 'change') return true;
    if (event.type === 'pointerup') return event.startedInside === true;
    if (event.type === 'keydown') return ADJUST_KEYS.has(event.key) || /^[0-9]$/.test(event.key ?? '');
    return false;
  }
  return false;
}

/** observe 단계: 대상 글 안에 기다리는 문구 가운데 하나라도 있으면 true. */
export function textMatches(action, text) {
  if (!action || action.type !== 'observe' || typeof text !== 'string') return false;
  return (action.includes || []).some((needle) => text.includes(needle));
}

// ---------------------------------------------------------------------------
// 환영 카드를 본 적이 있는지 — 불리언 1개만 기억한다(학생 정보·비밀번호 저장 금지)
// ---------------------------------------------------------------------------

function readFlag(storage) {
  try {
    return storage?.getItem(WELCOME_STORAGE_KEY) === '1';
  } catch {
    return false; // 저장소를 쓸 수 없는 브라우저 설정이어도 화면은 그대로 동작
  }
}

function writeFlag(storage) {
  if (!storage) return false;
  try {
    storage.setItem(WELCOME_STORAGE_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

export function hasSeenWelcome({ session, local } = {}) {
  return readFlag(session) || readFlag(local);
}

/** 이번 창에서는 항상 기억하고(sessionStorage), 사용자가 고른 경우에만 이 PC 에 남긴다(localStorage). */
export function markWelcomeSeen({ session, local, persist = false } = {}) {
  const inSession = writeFlag(session);
  const inLocal = persist ? writeFlag(local) : false;
  return { session: inSession, local: inLocal };
}
