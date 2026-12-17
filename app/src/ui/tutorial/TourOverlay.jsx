// TourOverlay.jsx — 스포트라이트 튜토리얼 화면 (D-007)
//   CoachOverlay  : `▶ 가이드` 실습형 코치 — 가상 학생 샌드박스에서 직접 눌러 보며 배운다
//   HelpSpotlight : `? 설명 보기` — 지금 화면의 버튼과 영역을 하나씩 짚어 준다(작업 자료는 건드리지 않음)
//   WelcomeModal  : 첫 진입 환영 카드
//   FreeExploreBar: 연습 자료로 자유롭게 살펴보기 — 하이라이트·가리개·누르기 막기 없이 위쪽 띠 하나만
//   PracticeSession: 연습 한 번(가상 자료 넣기 ~ 되돌리기)을 맡고, 그 안에서 가이드 ↔ 자유롭게 살펴보기를 오간다
//   TourOverlay   : 위 셋 가운데 하나를 mode 에 따라 그려 주는 꽂이(App 의 tourSlot 자리에 넣는다)
//
// 연결 규칙 (통합 담당자에게)
// - 이 파일은 ui/state·ui/components 를 import 하지 않는다. 필요한 것은 모두 props 로 받는다.
// - 화면 요소는 `data-tour` 값으로만 찾는다(tourSteps.mjs). 계산은 tourLogic.mjs(순수 함수)에 있다.
// - 그림(아이콘 그림 포함)은 코드로 그리지 않는다. 문구 안의 👆·🌱·🎉 는 글자다.

import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import './tutorial.css';
import {
  COACH_TRACKS, SCREEN_HELP_TOURS, SCREEN_HELP_TITLES, COACH_REQUIREMENT_IMPLIES,
  SOLID_NUDGE, OUTSIDE_NUDGE, COACH_RIBBON_TEXT, COACH_RIBBON_EXIT,
  FREE_EXPLORE_BUTTON, FREE_BAR_TEXT, FREE_BAR_FOLLOW, FREE_BAR_END, FREE_TRACK_LABELS, FREE_RESUME_NOTE, FREE_RESTART_NOTE,
} from './tourSteps.mjs';
import { createTutorialSandbox } from './tourSandbox.mjs';
import {
  isVisibleRect, unionRect, clampRect, holeClipPath, sameRect, placeTip, coachBarDock,
  flattenTrack, progressOf, firstBeatOfStep, matchesAction, textMatches, resumePoint,
  hasSeenWelcome, markWelcomeSeen,
} from './tourLogic.mjs';

const OVERLAY_ATTR = 'data-tour-overlay';
const HOLE_PAD = 6;
const SPOT_PAD = 7;
const ADVANCE_DELAY_MS = 500; // 실습을 마친 뒤 다음 장면으로 넘어가기 전 잠깐(앱이 클릭을 처리할 시간)
const DEFAULT_GRACE_MS = 1200; // 실습 직후 앱이 스스로 다음 화면을 띄울 때까지 기다리는 시간
const MISSING_AFTER_MS = 6000; // 이만큼 기다려도 대상이 없으면 "지금은 보이지 않아요"로 바꿈
const SAMPLE_AFTER_MS = 250;
const RESCROLL_MS = 700; // 대상이 화면 밖에 그대로 있으면(화면 전환 때 앱이 맨 위로 되돌린 경우 등) 이만큼 뒤 다시 스크롤
const NUDGE_MS = 3200;
const ESC_TWICE = '가이드를 끝내려면 Esc를 한 번 더 눌러 주세요.';
const ACTIVE_CLASS = 'tour-coach-active'; // <html> 에 붙는다: 위쪽 띠 높이만큼 화면을 아래로 내림
const APP_OWNS_ESC = 'input, textarea, select, [contenteditable="true"], [role="slider"], [role="combobox"], [role="listbox"], [role="dialog"]';
const GENERIC_WAIT = '화면을 준비하고 있어요.';
const GENERIC_MISSING = '이 부분이 지금 화면에 보이지 않아요. [다음 ▸]으로 넘어가도 괜찮아요.';

// ---------------------------------------------------------------------------
// 공통 도우미
// ---------------------------------------------------------------------------

/**
 * 선택자에 맞는 요소 가운데 지금 화면에 보이는 것만(튜토리얼 자신의 요소는 제외).
 * firstOnly: 선택자마다 처음 보이는 것 하나만 — 코치 단계에서 같은 표시가 여러 개일 때(🔗 듀엣 카드 등)
 *            구멍이 화면 전체로 커지지 않게 한다.
 */
/**
 * 접힌 <details> 안(요약 줄 제외)에 있는가. 일부 브라우저는 접힌 내용에도 크기를 돌려주므로
 * 크기만으로는 "보인다"고 판단할 수 없다(보정 방식 S1 의 접힌 '기초 배정안 다시 가져오기' 등).
 */
function insideClosedDetails(el) {
  for (let d = el.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) {
    if (d.open) continue;
    const summary = d.querySelector(':scope > summary');
    if (!summary || !summary.contains(el)) return true;
  }
  return false;
}

function visibleElements(selectors, firstOnly = false) {
  const out = [];
  for (const s of selectors || []) {
    let found;
    try {
      found = document.querySelectorAll(s);
    } catch {
      continue; // 잘못된 선택자는 없는 것으로 본다
    }
    for (const el of found) {
      if (el.closest(`[${OVERLAY_ATTR}]`)) continue;
      if (!isVisibleRect(el.getBoundingClientRect()) || insideClosedDetails(el)) continue;
      out.push(el);
      if (firstOnly) break;
    }
  }
  return out;
}

function boxOf(els, pad) {
  const box = clampRect(unionRect(els.map((el) => el.getBoundingClientRect()), pad), window.innerWidth, window.innerHeight);
  return box && box.width >= 2 && box.height >= 2 ? box : null;
}

function prefersReducedMotion() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function bringIntoView(el) {
  try {
    el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center', inline: 'nearest' });
  } catch {
    el.scrollIntoView();
  }
}

function insideAny(target, selectors) {
  if (!target || typeof target.closest !== 'function') return false;
  return (selectors || []).some((s) => {
    try {
      return !!target.closest(s);
    } catch {
      return false;
    }
  });
}

function setBox(el, box) {
  if (!el) return;
  if (!box) {
    el.style.display = 'none';
    return;
  }
  el.style.display = 'block';
  el.style.left = `${box.left}px`;
  el.style.top = `${box.top}px`;
  el.style.width = `${box.width}px`;
  el.style.height = `${box.height}px`;
}

/** 화면이 그려질 때마다 한 번씩 부른다(대상이 움직이거나 창 크기가 바뀌어도 테두리가 따라가게). */
function useFrameLoop(fn) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let id = 0;
    let alive = true;
    const tick = (now) => {
      if (!alive) return;
      ref.current(now);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(id);
    };
  }, []);
}

/** Tab 키가 안내 상자 밖(작업 화면)으로 나가지 않게 한다. */
function trapTab(e, container) {
  if (!container) return;
  const items = [...container.querySelectorAll('button, [href], input, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled && el.offsetParent !== null);
  if (!items.length) {
    e.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (!container.contains(active)) {
    e.preventDefault();
    first.focus();
  } else if (e.shiftKey && active === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

function Portal({ children }) {
  return typeof document === 'undefined' ? null : createPortal(children, document.body);
}

function storages() {
  const pick = (name) => {
    try {
      return window[name];
    } catch {
      return undefined; // 저장소가 막힌 브라우저 설정
    }
  };
  return { session: pick('sessionStorage'), local: pick('localStorage') };
}

// ---------------------------------------------------------------------------
// ▶ 가이드 — 실습형 코치
// ---------------------------------------------------------------------------

/**
 * @param {object} props
 * @param {'repair'|'coordinator'|'homeroom'} [props.track]
 * @param {string} [props.screen]                현재 화면 코드(S0~S9). 모르면 생략
 * @param {(screen:string)=>void} [props.onNavigate]      가이드가 그 화면으로 옮겨 달라고 할 때
 * @param {(sandbox:object)=>void} [props.onEnterSandbox] 가상 학생 자료를 넣을 때(실제 작업은 보관)
 * @param {()=>void} [props.onExitSandbox]                가상 자료를 빼고 실제 작업을 되돌릴 때(꼭 한 번만 부름)
 * @param {(key:string, ctx:object)=>void} [props.onEnsure] 사용자가 실습을 건너뛰어 준비('conflictsResolved'|'planReady')가 비어 있을 때,
 *        준비 하나당 한 번만 불린다. 직접 해낸 준비는 요청하지 않는다. 'planReady' 는 충돌 정리까지 포함한다.
 * @param {(info:object)=>void} [props.onStep]            장면이 바뀔 때 알림
 * @param {(reason:'finished'|'skip'|'ribbon'|'esc')=>void} [props.onExit]
 * @param {object} [props.sandbox]               직접 만든 샌드박스를 쓰고 싶을 때(없으면 createTutorialSandbox)
 * @param {object} [props.tracks]                시험용 트랙 교체
 * @param {boolean} [props.managed]              가상 자료 넣기·되돌리기를 PracticeSession 이 맡을 때(이때는 직접 넣거나 되돌리지 않는다)
 * @param {number} [props.startIndex]            이 장면부터 시작(자유롭게 살펴보다 돌아올 때)
 * @param {string} [props.startNote]             시작할 때 바 맨 위에 한 번 보여 줄 한 줄 안내
 * @param {boolean} [props.resetSandbox]         managed 일 때 시작하면서 가상 자료를 처음 상태로 다시 넣는다
 * @param {(index:number)=>void} [props.onFree]  [가이드 끄고 자유롭게 살펴보기] — 없으면 단추를 보이지 않는다
 */
export function CoachOverlay(props) {
  const tracks = props.tracks || COACH_TRACKS;
  const trackDef = tracks[props.track] || tracks.coordinator || Object.values(tracks)[0];
  const beats = useMemo(() => flattenTrack(trackDef), [trackDef]);

  const start = Math.max(0, Math.min(beats.length - 1, Number.isInteger(props.startIndex) ? props.startIndex : 0));
  const [index, setIndex] = useState(start);
  const [entry, setEntry] = useState(0);
  const [praise, setPraise] = useState(null);
  const [startNote, setStartNote] = useState(props.startNote || null);
  const [nudge, setNudge] = useState(null);
  const [status, setStatus] = useState(beats[start]?.spot ? 'waiting' : 'none');
  const [completed, setCompleted] = useState(false);
  const [alreadyDone, setAlreadyDone] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [side, setSide] = useState('bottom');
  const [folded, setFolded] = useState(false);

  const live = useRef(props);
  live.current = props;
  const st = useRef({
    index: start, enteredAt: 0, enteredBy: 'start', navigated: false, scrolled: false, done: false, sampled: false,
    pointerInside: false, timer: 0, nudgeTimer: 0, exited: false, sandbox: null, lastHole: undefined, paintedEntry: -1, scrolledAt: 0,
    status: 'none', side: 'bottom', sideWidth: '', escAt: -1e9, ribbonH: -1, ready: new Set(),
  }).current;

  const dimRef = useRef(null);
  const ringRef = useRef(null);
  const shieldRef = useRef(null);
  const barRef = useRef(null);
  const ribbonRef = useRef(null);
  const primaryRef = useRef(null);

  const leaveSandbox = () => {
    if (st.exited) return;
    st.exited = true;
    if (!live.current.managed) live.current.onExitSandbox?.(); // managed: PracticeSession 이 연습을 끝낼 때 되돌린다
  };
  const toFree = () => {
    clearTimeout(st.timer);
    live.current.onFree?.(st.index);
  };
  const exit = (reason) => {
    leaveSandbox();
    live.current.onExit?.(reason);
  };
  const showNudge = (text) => {
    setNudge(text);
    clearTimeout(st.nudgeTimer);
    st.nudgeTimer = setTimeout(() => setNudge(null), NUDGE_MS);
  };
  const go = (nextIndex, by, praiseText = null) => {
    const n = Math.max(0, Math.min(beats.length - 1, nextIndex));
    clearTimeout(st.timer);
    Object.assign(st, {
      index: n, enteredBy: by, enteredAt: performance.now(), navigated: false, scrolled: false, done: false, sampled: false,
      pointerInside: false, lastHole: undefined,
    });
    st.status = beats[n].spot ? 'waiting' : 'none';
    setIndex(n);
    setEntry((v) => v + 1);
    setPraise(praiseText);
    setStartNote(null);
    setNudge(null);
    setCompleted(false);
    setAlreadyDone(false);
    setTocOpen(false);
    // 작은 화면에서 긴 설명이 관계 검색과 현황판 버튼을 가리지 않게 시작한다.
    setFolded(beats[n].stepId === 'home-05-relation' && window.innerWidth <= 700);
    setStatus(st.status);
  };
  // 채워진 준비를 적어 둔다: 사용자가 직접 해냈거나 통합 쪽에 한 번 요청한 준비는 다시 요청하지 않는다
  const markReady = (keys) => {
    for (const key of keys || []) {
      st.ready.add(key);
      for (const implied of COACH_REQUIREMENT_IMPLIES[key] || []) st.ready.add(implied);
    }
  };
  const complete = (beat) => {
    if (st.done) return;
    st.done = true;
    markReady(beat.provides);
    if (beat.stay) {
      setPraise(beat.praise || null);
      setCompleted(true);
      return;
    }
    st.timer = setTimeout(() => go(st.index + 1, 'action', beat.praise || null), ADVANCE_DELAY_MS);
  };

  // 가상 학생 자료 넣기 → 끝나면(어떤 길로 끝나든) 꼭 한 번 되돌리기
  // managed: 이미 PracticeSession 이 넣어 두었다. resetSandbox 일 때만 처음 상태로 다시 넣는다(되돌리기는 PracticeSession 이 한다).
  useEffect(() => {
    st.enteredAt = performance.now();
    const managed = !!live.current.managed;
    let sandbox = live.current.sandbox || null;
    if (!sandbox && !managed) {
      try {
        sandbox = createTutorialSandbox(trackDef.id);
      } catch {
        sandbox = null; // 시험용 트랙처럼 샌드박스가 없는 경우
      }
    }
    st.sandbox = sandbox;
    if (!managed || live.current.resetSandbox) live.current.onEnterSandbox?.(sandbox);
    const html = document.documentElement;
    html.classList.add(ACTIVE_CLASS);
    return () => {
      clearTimeout(st.timer);
      clearTimeout(st.nudgeTimer);
      html.classList.remove(ACTIVE_CLASS);
      html.style.removeProperty('--tour-ribbon-height');
      leaveSandbox();
    };
  }, []);

  // 장면에 들어올 때: 필요한 준비 요청, 화면 이동, 초점
  useEffect(() => {
    const beat = beats[st.index];
    const p = live.current;
    if (!beat) return;
    p.onStep?.({ track: trackDef.id, beat, index: st.index, total: beats.length, sandbox: st.sandbox });
    for (const key of beat.requires || []) {
      if (st.ready.has(key)) continue;
      markReady([key]);
      p.onEnsure?.(key, { track: trackDef.id, beat, sandbox: st.sandbox });
    }
    if (!beat.spot && beat.screen && p.screen !== beat.screen) p.onNavigate?.(beat.screen);
    if (!beat.action) primaryRef.current?.focus({ preventScroll: true });
  }, [entry]);

  // 대상 따라가기 + 화면 상태로 판정하는 실습(observe·enabled)
  useFrameLoop((now) => {
    const beat = beats[st.index];
    if (!beat || !dimRef.current) return;
    const p = live.current;
    const waited = now - st.enteredAt;
    let hole = null;
    let nextStatus = 'none';
    if (beat.spot) {
      const els = visibleElements(beat.spot, true);
      if (els.length) {
        if (!st.scrolled) {
          st.scrolled = true;
          st.scrolledAt = now;
          bringIntoView(els[0]);
        }
        hole = boxOf(els, HOLE_PAD);
        if (!hole && now - st.scrolledAt > RESCROLL_MS) {
          st.scrolledAt = now;
          bringIntoView(els[0]);
        }
        nextStatus = 'found';
      } else {
        const grace = st.enteredBy === 'action' ? beat.graceMs ?? DEFAULT_GRACE_MS : 0;
        if (!st.navigated && waited >= grace) {
          st.navigated = true;
          if (beat.screen) p.onNavigate?.(beat.screen);
        }
        nextStatus = waited > grace + (beat.waitMs ?? MISSING_AFTER_MS) ? 'missing' : 'waiting';
      }
    }

    if (st.paintedEntry !== st.index || !sameRect(hole, st.lastHole) || st.lastHole === undefined) {
      st.paintedEntry = st.index;
      st.lastHole = hole;
      const dim = dimRef.current;
      const clip = beat.free ? 'none' : holeClipPath(hole);
      dim.style.display = beat.free ? 'none' : 'block';
      dim.style.clipPath = clip;
      dim.style.webkitClipPath = clip;
      setBox(ringRef.current, hole);
      setBox(shieldRef.current, beat.solid ? hole : null);
    }
    ringRef.current?.classList.toggle('pulse', !!beat.pulse && !st.done);

    const ribbonH = Math.round(ribbonRef.current?.offsetHeight || 0);
    if (ribbonH !== st.ribbonH) {
      st.ribbonH = ribbonH;
      document.documentElement.style.setProperty('--tour-ribbon-height', `${ribbonH}px`);
    }
    const bar = barRef.current;
    if (bar) {
      const topReserved = ribbonH + 8;
      // 아래 → 위 → 대상 옆 순서로, 바가 대상을 가리지 않는 자리를 고른다
      const dock = coachBarDock({ hole, barHeight: bar.offsetHeight, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight, topReserved });
      if (dock.side !== st.side) {
        st.side = dock.side;
        setSide(dock.side);
      }
      const sideWidth = dock.sideWidth ? `${dock.sideWidth}px` : '';
      if (sideWidth !== st.sideWidth) {
        st.sideWidth = sideWidth;
        if (sideWidth) bar.style.setProperty('--tcoach-side-width', sideWidth);
        else bar.style.removeProperty('--tcoach-side-width');
      }
      bar.style.setProperty('--tcoach-top', `${Math.round(topReserved)}px`);
    }

    const action = beat.action;
    if (action && !st.done && (action.type === 'observe' || action.type === 'enabled')) {
      const els = visibleElements(action.target || beat.spot);
      if (els.length) {
        const ok = action.type === 'observe'
          ? textMatches(action, els.map((el) => el.textContent || '').join(' '))
          : els.some((el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true');
        if (!st.sampled) {
          if (!ok) {
            // 처음에 미완료 상태임을 확인했으므로 즉시 관측 준비 완료(빠른 조작도 놓치지 않음)
            st.sampled = true;
          } else if (waited >= SAMPLE_AFTER_MS) {
            st.sampled = true;
            // 들어올 때부터 이미 되어 있던 일은 "방금 해냈다"로 치지 않는다
            st.done = true;
            markReady(beat.provides);
            setAlreadyDone(true);
          }
        } else if (ok) {
          complete(beat);
        }
      }
    }

    if (nextStatus !== st.status) {
      st.status = nextStatus;
      setStatus(nextStatus);
    }
  });

  // 실습 판정(누르기·값 바꾸기) + 설명 단계 보호 + Esc
  useEffect(() => {
    const handle = (e) => {
      const beat = beats[st.index];
      if (!beat) return;
      const t = e.target;
      if (e.type === 'keydown' && e.key === 'Escape') {
        const inOverlay = !!t && typeof t.closest === 'function' && !!t.closest(`[${OVERLAY_ATTR}]`);
        // 입력 칸·슬라이더·작업 화면의 대화 상자에 초점이 있으면 그쪽의 Esc 동작을 그대로 둔다
        if (!inOverlay && t && typeof t.closest === 'function' && t.closest(APP_OWNS_ESC)) return;
        const now = performance.now();
        if (inOverlay || now - st.escAt < NUDGE_MS) {
          e.preventDefault();
          e.stopPropagation();
          exit('esc');
        } else {
          // 작업 화면 쪽의 Esc(선택 풀기 등)와 겹치지 않게, 한 번 더 눌러야 가이드가 끝난다
          st.escAt = now;
          showNudge(ESC_TWICE);
        }
        return;
      }
      const inSpot = insideAny(t, beat.spot);
      if (beat.solid && inSpot && e.type === 'keydown' && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        e.stopPropagation();
        showNudge(SOLID_NUDGE);
        return;
      }
      if (e.type === 'pointerdown') {
        st.pointerInside = inSpot;
        return;
      }
      const action = beat.action;
      if (!action || st.done) return;
      const startedInside = st.pointerInside;
      if (e.type === 'pointerup') st.pointerInside = false;
      if (!matchesAction(action, { type: e.type, key: e.key, startedInside })) return;
      if (inSpot || (e.type === 'pointerup' && startedInside)) complete(beat);
    };
    const types = ['pointerdown', 'pointerup', 'click', 'keydown', 'input', 'change'];
    for (const type of types) document.addEventListener(type, handle, true);
    return () => {
      for (const type of types) document.removeEventListener(type, handle, true);
    };
  }, []);

  const beat = beats[index];
  if (!beat) return null;
  const prog = progressOf(beats, index);
  const isLast = index === beats.length - 1;
  const isAction = !!beat.action;
  const nextIsPrimary = !isAction || completed || alreadyDone || status === 'missing';
  const stepLabels = trackDef.steps.map((s) => s.label);

  let note = null;
  if (nudge) note = { kind: 'nudge', text: nudge };
  else if (status === 'waiting') note = { kind: 'wait', text: beat.waitText || GENERIC_WAIT };
  else if (status === 'missing') note = { kind: 'missing', text: beat.missingText || GENERIC_MISSING };
  else if (alreadyDone) note = { kind: 'info', text: '이미 해 본 단계예요. [다음 ▸]을 눌러 주세요.' };
  else if (completed) note = { kind: 'info', text: '충분히 살펴본 뒤 [다음 ▸]을 눌러 주세요.' };
  else if (isAction) note = { kind: 'hint', text: '직접 해 보면 다음으로 넘어가요. 어려우면 [다음 ▸]을 눌러도 돼요.' };

  const onDimDown = () => {
    if (beat.solid) showNudge(SOLID_NUDGE);
    else if (isAction) showNudge(OUTSIDE_NUDGE);
  };

  return (
    <Portal>
      <div class="tour-root" {...{ [OVERLAY_ATTR]: 'coach' }}>
        <div class="tdim" ref={dimRef} onPointerDown={onDimDown} aria-hidden="true" />
        <div class="tshield" ref={shieldRef} onPointerDown={() => showNudge(SOLID_NUDGE)} aria-hidden="true" />
        <div class="tring" ref={ringRef} aria-hidden="true" />

        <div class="tribbon" ref={ribbonRef} role="status">
          <span class="tribbon-text">{COACH_RIBBON_TEXT}</span>
          <button type="button" class="tribbon-exit" onClick={() => exit('ribbon')}>{COACH_RIBBON_EXIT}</button>
        </div>

        <section
          class={`tcoach${side === 'bottom' ? '' : ` is-${side}`}${folded ? ' is-folded' : ''}${beat.finish ? ' is-finish' : ''}`}
          ref={barRef}
          role="dialog"
          aria-modal="false"
          aria-label={`${trackDef.title} 안내`}
        >
          <div class="tcoach-meta">
            <span class="tcoach-track">{trackDef.title}</span>
            <span
              class="tcoach-bar"
              role="progressbar"
              aria-label="가이드 진행률"
              aria-valuemin="0"
              aria-valuemax="100"
              aria-valuenow={prog.percent}
            >
              <i style={{ width: `${prog.percent}%` }} />
            </span>
            <span class="tcoach-count">{prog.stepNo} / {prog.stepCount} 단계</span>
            <button type="button" class="tcoach-toc-toggle" aria-expanded={tocOpen ? 'true' : 'false'} onClick={() => setTocOpen((v) => !v)}>
              목차 {tocOpen ? '▴' : '▾'}
            </button>
            <button
              type="button"
              class="tcoach-toc-toggle tcoach-fold-toggle"
              aria-expanded={folded ? 'false' : 'true'}
              title={folded ? '설명을 다시 펼칩니다' : '설명이 화면을 가리면 접어 둘 수 있어요'}
              onClick={() => { setFolded((v) => !v); setTocOpen(false); }}
            >
              {folded ? '설명 펴기 ▴' : '설명 접기 ▾'}
            </button>
          </div>

          {tocOpen && (
            <ol class="tcoach-toc" aria-label="단계 목차">
              {stepLabels.map((label, i) => (
                <li key={label}>
                  <button
                    type="button"
                    class={i === beat.stepIndex ? 'is-current' : ''}
                    aria-current={i === beat.stepIndex ? 'step' : undefined}
                    onClick={() => go(firstBeatOfStep(beats, i), 'jump')}
                  >
                    <span class="tcoach-toc-no">{i + 1}</span>
                    {label}
                  </button>
                </li>
              ))}
            </ol>
          )}

          {/* 목차를 펼친 동안에는 설명 글을 접어 둔다(좁은 바 안에서 둘이 겹쳐 잘리지 않게) */}
          {folded && !tocOpen ? <p class="tcoach-folded-title">{beat.stepId === 'home-05-relation' ? '교우관계를 등록하고 학년 현황판에서 확인해 보세요.' : beat.title}</p> : null}
          <div class="tcoach-text" aria-live="polite" hidden={tocOpen || folded}>
            {startNote && <p class="tcoach-note is-nudge tcoach-start-note">{startNote}</p>}
            {praise && <p class="tcoach-praise">{praise}</p>}
            <h2 class="tcoach-title">{beat.title}</h2>
            {(beat.body || []).map((line) => <p class="tcoach-body" key={line}>{line}</p>)}
            {beat.flow && (
              <ol class="tcoach-flow">
                {beat.flow.map((item) => <li key={item}>{item}</li>)}
              </ol>
            )}
            {beat.recap && (
              <ul class="tcoach-recap">
                {beat.recap.map((item) => <li key={item}>{item} ✓</li>)}
              </ul>
            )}
            {note && <p class={`tcoach-note is-${note.kind}`}>{note.text}</p>}
          </div>

          <div class="tcoach-actions">
            {beat.finish ? (
              <>
                <button type="button" class="tbtn" onClick={() => go(0, 'jump')}>처음부터 다시 보기</button>
                {props.onFree ? <button type="button" class="tbtn" data-free-explore="" onClick={toFree}>{FREE_EXPLORE_BUTTON}</button> : null}
                <span class="tcoach-gap" />
                <button type="button" class="tbtn is-primary" ref={primaryRef} onClick={() => exit('finished')}>가이드 마치고 돌아가기</button>
              </>
            ) : (
              <>
                <button type="button" class="tbtn is-ghost" onClick={() => exit('skip')}>건너뛰기</button>
                {props.onFree ? <button type="button" class="tbtn" data-free-explore="" onClick={toFree}>{FREE_EXPLORE_BUTTON}</button> : null}
                <span class="tcoach-gap" />
                <button type="button" class="tbtn" disabled={index === 0} onClick={() => go(index - 1, 'prev')}>◂ 이전</button>
                <button
                  type="button"
                  class={`tbtn${nextIsPrimary ? ' is-primary' : ''}`}
                  ref={primaryRef}
                  onClick={() => (isLast ? exit('finished') : go(index + 1, 'next'))}
                >
                  {isLast ? '마치기' : '다음 ▸'}
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    </Portal>
  );
}

// ---------------------------------------------------------------------------
// ? 설명 보기 — 현재 화면 요소 짚어 주기
// ---------------------------------------------------------------------------

/**
 * @param {object} props
 * @param {string} props.screen                 현재 화면 코드(S0~S6, S9)
 * @param {Array} [props.steps]                 직접 넘길 때(없으면 SCREEN_HELP_TOURS[screen])
 * @param {(reason:'done'|'skip'|'esc')=>void} [props.onClose]
 */
export function HelpSpotlight(props) {
  const tours = props.tours || SCREEN_HELP_TOURS;
  const list = props.steps || tours[props.screen] || [];
  const [view, setView] = useState({ i: -1, ordinal: 0, total: 0, ready: false });
  const live = useRef(props);
  live.current = props;
  const st = useRef({ i: -1, lastRect: undefined, lastTip: '', opener: null, closed: false }).current;
  const spotRef = useRef(null);
  const tipRef = useRef(null);
  const nextRef = useRef(null);

  const showable = (step) => !step.targets || visibleElements(step.targets).length > 0;
  const findFrom = (start, dir) => {
    for (let i = start; i >= 0 && i < list.length; i += dir) if (showable(list[i])) return i;
    return -1;
  };
  const close = (reason) => {
    if (st.closed) return;
    st.closed = true;
    const opener = st.opener;
    if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
    live.current.onClose?.(reason);
  };
  const goTo = (i) => {
    const flags = list.map(showable);
    st.i = i;
    st.lastRect = undefined;
    st.lastTip = '';
    setView({ i, ordinal: flags.slice(0, i + 1).filter(Boolean).length, total: flags.filter(Boolean).length, ready: true });
    const step = list[i];
    if (step.targets) {
      const els = visibleElements(step.targets);
      if (els.length) bringIntoView(els[0]);
    }
  };
  const next = () => {
    const n = findFrom(st.i + 1, 1);
    if (n < 0) close('done');
    else goTo(n);
  };
  const prev = () => {
    const n = findFrom(st.i - 1, -1);
    if (n >= 0) goTo(n);
  };

  useEffect(() => {
    st.opener = document.activeElement;
    const first = findFrom(0, 1);
    if (first < 0) setView({ i: -1, ordinal: 0, total: 0, ready: true });
    else goTo(first);

    // 설명을 보는 동안 키 입력이 작업 화면으로 새지 않게 한다(슬라이더 값이 바뀌면 안 된다)
    const onKey = (e) => {
      const tip = tipRef.current;
      e.stopPropagation();
      if (e.type !== 'keydown') return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close('esc');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        prev();
      } else if (e.key === 'Tab') {
        trapTab(e, tip);
      } else if (!(e.ctrlKey || e.metaKey || e.altKey) && !/^F\d+$/.test(e.key) && (!tip || !tip.contains(e.target))) {
        e.preventDefault(); // 새로 고침 같은 브라우저 단축키는 막지 않는다
      }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
    };
  }, []);

  useEffect(() => {
    if (view.ready) (nextRef.current || tipRef.current)?.focus({ preventScroll: true });
  }, [view.i, view.ready]);

  useFrameLoop(() => {
    const tip = tipRef.current;
    if (!tip || st.closed) return;
    const step = list[st.i];
    let rect = null;
    if (step && step.targets) {
      const els = visibleElements(step.targets);
      if (!els.length) {
        // 보고 있던 요소가 사라졌으면 다음 보이는 항목으로(없으면 앞 항목, 그것도 없으면 닫기)
        const n = findFrom(st.i + 1, 1);
        const alt = n >= 0 ? n : findFrom(st.i - 1, -1);
        if (alt >= 0) goTo(alt);
        else close('done');
        return;
      }
      rect = boxOf(els, SPOT_PAD);
    }
    if (st.lastRect === undefined || !sameRect(rect, st.lastRect)) {
      st.lastRect = rect;
      setBox(spotRef.current, rect);
    }
    const pos = placeTip({
      target: rect, tipWidth: tip.offsetWidth, tipHeight: tip.offsetHeight,
      viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
    });
    const key = `${Math.round(pos.left)}|${Math.round(pos.top)}|${pos.side}`;
    if (key !== st.lastTip) {
      st.lastTip = key;
      tip.style.left = `${Math.round(pos.left)}px`;
      tip.style.top = `${Math.round(pos.top)}px`;
      tip.dataset.side = pos.side;
      tip.style.visibility = 'visible';
    }
  });

  if (!view.ready) return null;
  const step = list[view.i];
  const screenTitle = SCREEN_HELP_TITLES[props.screen];
  const hasPrev = step ? findFrom(view.i - 1, -1) >= 0 : false;
  const isLastShown = step ? view.ordinal >= view.total : true;

  return (
    <Portal>
      <div class={`tour${step && step.targets ? '' : ' is-plain'}`} {...{ [OVERLAY_ATTR]: 'help' }}>
        <div class="tspot" ref={spotRef} aria-hidden="true" />
        <div class="tip" ref={tipRef} role="dialog" aria-modal="true" aria-labelledby="tour-tip-title" tabIndex={-1} style={{ visibility: 'hidden' }}>
          {step ? (
            <>
              <p class="tip-count">
                {screenTitle ? `${screenTitle} 설명 · ` : ''}{view.ordinal} / {view.total}
              </p>
              <h2 class="tip-title" id="tour-tip-title">{step.title}</h2>
              <p class="tip-body">{step.body}</p>
              <div class="tip-actions">
                <button type="button" class="tbtn is-ghost" onClick={() => close('skip')}>건너뛰기</button>
                <span class="tcoach-gap" />
                {hasPrev && <button type="button" class="tbtn" onClick={prev}>◀ 이전</button>}
                <button type="button" class="tbtn is-primary" ref={nextRef} onClick={next}>{isLastShown ? '끝' : '다음 ▶'}</button>
              </div>
              <p class="tip-keys">← → 키로 넘기고 Esc로 닫아요</p>
            </>
          ) : (
            <>
              <h2 class="tip-title" id="tour-tip-title">지금은 짚어 드릴 항목이 없어요</h2>
              <p class="tip-body">이 화면에는 설명할 버튼이나 영역이 아직 보이지 않아요. 화면이 준비된 뒤에 다시 눌러 주세요.</p>
              <div class="tip-actions">
                <span class="tcoach-gap" />
                <button type="button" class="tbtn is-primary" ref={nextRef} onClick={() => close('done')}>닫기</button>
              </div>
            </>
          )}
        </div>
      </div>
    </Portal>
  );
}

// ---------------------------------------------------------------------------
// 첫 진입 환영 카드
// ---------------------------------------------------------------------------

/**
 * @param {object} props
 * @param {(track:'repair'|'coordinator'|'homeroom')=>void} [props.onStartCoach] "가이드와 함께 시작"을 골랐을 때(담당자 → 추천 방식인 보정 트랙)
 * @param {()=>void} [props.onStartNow]                                "바로 시작하기"(Esc 포함)
 * 기억하는 것은 `ca_seen_welcome=1` 하나뿐이다(이번 창은 sessionStorage, 표시했을 때만 localStorage).
 */
export function WelcomeModal(props) {
  const [persist, setPersist] = useState(false);
  const live = useRef({ props, persist });
  live.current = { props, persist };
  const cardRef = useRef(null);
  const firstRef = useRef(null);

  const choose = (track) => {
    markWelcomeSeen({ ...storages(), persist: live.current.persist });
    const p = live.current.props;
    if (track) p.onStartCoach?.(track);
    else p.onStartNow?.();
  };

  useEffect(() => {
    firstRef.current?.focus({ preventScroll: true });
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        choose(null);
      } else if (e.key === 'Tab') {
        trapTab(e, cardRef.current);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const tracks = props.tracks || COACH_TRACKS;
  return (
    <Portal>
      <div class="twelcome-layer" {...{ [OVERLAY_ATTR]: 'welcome' }}>
        <div class="twelcome" ref={cardRef} role="dialog" aria-modal="true" aria-labelledby="tour-welcome-title">
          <h2 class="twelcome-title" id="tour-welcome-title">반편성 도우미에 오신 것을 환영합니다</h2>
          <p class="twelcome-lead">
            처음이라면 가상 학생 136명으로 먼저 연습해 볼 수 있어요. 연습에서 누른 것은 실제 자료에 남지 않아요.
          </p>
          <p class="twelcome-lead">
            반편성 방식은 두 가지예요. 평가 담당자의 기초 반편성안을 최대한 그대로 두고 문제만 고치는 "기존 반편성안 보정"(추천)과, 반을 처음부터 새로 나누는 "전체 자동 반편성"이에요.
          </p>

          <h3 class="twelcome-group">🌱 처음이에요 — 가이드와 함께 시작</h3>
          <div class="twelcome-choices">
            <button type="button" class="twelcome-choice" ref={firstRef} onClick={() => choose(tracks.repair ? 'repair' : 'coordinator')}>
              <strong>반편성 담당자</strong>
              <span>{tracks.repair ? `추천 방식 "${tracks.repair.title.replace(/ 가이드$/, '')}" — ${tracks.repair.summary}` : tracks.coordinator?.summary}</span>
            </button>
            <button type="button" class="twelcome-choice" onClick={() => choose('homeroom')}>
              <strong>담임 선생님</strong>
              <span>{tracks.homeroom?.summary}</span>
            </button>
          </div>

          <div class="twelcome-foot">
            <label class="twelcome-remember">
              <input type="checkbox" checked={persist} onChange={(e) => setPersist(e.currentTarget.checked)} />
              이 PC에서는 다음부터 이 안내를 보지 않기
            </label>
            <button type="button" class="tbtn" onClick={() => choose(null)}>바로 시작하기</button>
          </div>
          <p class="twelcome-note">
            이 안내를 봤다는 표시 하나만 브라우저에 남겨요. 학생 정보와 비밀번호는 저장하지 않아요. 가이드는 위쪽 "▶ 가이드" 버튼으로 언제든 다시 볼 수 있고, "전체 자동 반편성" 연습은 처음 화면의 연습 단추에서 고를 수 있어요.
          </p>
        </div>
      </div>
    </Portal>
  );
}

// ---------------------------------------------------------------------------
// 연습 자료로 자유롭게 살펴보기 — 위쪽 띠 하나만 둔다
//   하이라이트·어둡게 가리기·누르기 막기·단계 이동·Esc 가로채기가 없다(이벤트를 하나도 붙이지 않는다).
//   띠는 앱 머리글 위에 붙고, 화면 전체를 띠 높이만큼 내려 머리글·본문을 가리지 않는다(가이드 위쪽 띠와 같은 방식).
//   띠는 <body> 맨 앞에 넣어 키보드 Tab 으로 가장 먼저 닿게 한다.
// ---------------------------------------------------------------------------

/**
 * @param {object} props
 * @param {object} props.trackDef
 * @param {()=>void} props.onFollow   [가이드 따라가기]
 * @param {()=>void} props.onEnd      [연습 끝내기] — 가상 자료를 버리고 선생님 원래 자료로 돌아간다
 */
export function FreeExploreBar({ trackDef, onFollow, onEnd }) {
  const [host] = useState(() => (typeof document === 'undefined' ? null : document.createElement('div')));
  const barRef = useRef(null);
  const st = useRef({ h: -1 }).current;

  useLayoutEffect(() => {
    if (!host) return undefined;
    host.setAttribute(OVERLAY_ATTR, 'free');
    document.body.prepend(host);
    const html = document.documentElement;
    html.classList.add(ACTIVE_CLASS);
    return () => {
      html.classList.remove(ACTIVE_CLASS);
      html.style.removeProperty('--tour-ribbon-height');
      host.remove();
    };
  }, []);

  // 띠 높이(창 폭에 따라 달라질 수 있음)만큼 화면을 내린다
  useFrameLoop(() => {
    const h = Math.round(barRef.current?.offsetHeight || 0);
    if (h !== st.h) {
      st.h = h;
      document.documentElement.style.setProperty('--tour-ribbon-height', `${h}px`);
    }
  });

  if (!host) return null;
  const label = FREE_TRACK_LABELS[trackDef?.id] || trackDef?.title || '연습';
  return createPortal(
    <div class="ribbon practice-bar" ref={barRef} role="region" aria-label={`${label} — 자유롭게 살펴보기`}>
      <span class="role-tag">{label}</span>
      <p class="practice-bar-text" role="status">{FREE_BAR_TEXT}</p>
      <button type="button" class="btn btn--primary" data-free-follow="" title={`${trackDef?.title ?? '가이드'}를 다시 따라갑니다`} onClick={onFollow}>{FREE_BAR_FOLLOW}</button>
      <button type="button" class="btn" data-free-end="" title="연습 자료를 버리고 선생님 원래 자료로 돌아갑니다" onClick={onEnd}>{FREE_BAR_END}</button>
    </div>,
    host,
  );
}

/**
 * 연습 한 번: 시작할 때 가상 자료를 넣고(지금 작업은 appStore 가 통째로 보관), 끝날 때 꼭 한 번 되돌린다.
 * 그 사이에 가이드(view 'coach') ↔ 자유롭게 살펴보기(view 'free')를 오가도 연습 자료는 그대로 이어진다.
 * 자유롭게 살펴보다 가이드로 돌아올 때: 멈췄던 장면이 지금 자료와 맞으면 그 장면부터, 아니면 자료를 처음 상태로 되돌리고 처음부터.
 * @param {object} props
 * @param {'coach'|'free'} props.view
 * @param {()=>object} [props.getFacts]          지금 연습 자료 상태(appStore store.practiceFacts)
 * @param {(view:'coach'|'free')=>void} [props.onSwitchView] 가이드 ↔ 자유롭게 살펴보기 전환 요청(없으면 전환 단추를 숨긴다)
 * @param {(view:'coach'|'free')=>void} [props.onView]       전환된 뒤 알림(appStore setTutorialView)
 * 그 밖의 props 는 CoachOverlay 와 같다.
 */
function PracticeSession(props) {
  const { view, getFacts, onSwitchView, onView, ...rest } = props;
  const tracks = props.tracks || COACH_TRACKS;
  const trackDef = tracks[props.track] || tracks.coordinator || Object.values(tracks)[0];
  const live = useRef(props);
  live.current = props;
  const [sandbox] = useState(() => {
    if (props.sandbox) return props.sandbox;
    try {
      return createTutorialSandbox(trackDef.id);
    } catch {
      return null; // 시험용 트랙처럼 샌드박스가 없는 경우
    }
  });
  const st = useRef({ exited: false, view: null, saved: null, coach: { key: 0, index: 0, note: null, reset: false } }).current;

  // 가상 자료는 안쪽 가이드가 첫 장면을 준비하기(화면 이동·준비 요청) 전에 넣는다 → useLayoutEffect
  useLayoutEffect(() => {
    live.current.onEnterSandbox?.(sandbox);
    return () => {
      if (st.exited) return;
      st.exited = true;
      live.current.onExitSandbox?.();
    };
  }, []);

  useEffect(() => {
    live.current.onView?.(view);
  }, [view]);

  if (view === 'coach' && st.view !== 'coach') {
    if (st.view === null) {
      st.coach = { key: st.coach.key + 1, index: 0, note: null, reset: false };
    } else {
      const point = resumePoint(flattenTrack(trackDef), trackDef.id, st.saved, getFacts?.() ?? null);
      st.coach = { key: st.coach.key + 1, index: point.index, reset: point.restart, note: point.restart ? FREE_RESTART_NOTE : FREE_RESUME_NOTE };
    }
  }
  st.view = view;

  if (view === 'free') {
    return <FreeExploreBar trackDef={trackDef} onFollow={() => onSwitchView?.('coach')} onEnd={() => props.onExit?.('free-end')} />;
  }
  return (
    <CoachOverlay
      key={`coach-${st.coach.key}`}
      {...rest}
      track={trackDef.id}
      sandbox={sandbox}
      managed
      startIndex={st.coach.index}
      startNote={st.coach.note}
      resetSandbox={st.coach.reset}
      onFree={onSwitchView ? (index) => { st.saved = index; onSwitchView('free'); } : undefined}
    />
  );
}

// ---------------------------------------------------------------------------
// 꽂이: App 의 tourSlot 자리에 이것 하나만 넣으면 된다
// ---------------------------------------------------------------------------

/**
 * @param {object} props
 * @param {null|'welcome'|'coach'|'free'|'help'} props.mode   'free' = 연습 자료로 자유롭게 살펴보기
 * @param {'repair'|'coordinator'|'homeroom'} [props.track]   coach·free 일 때
 * @param {number} [props.run]                       연습 번호: 바뀌면 새 연습(가상 자료를 처음부터 다시 넣는다)
 * @param {boolean} [props.help]                     자유롭게 살펴보는 중에 설명 보기를 함께 열었는가
 * @param {string} [props.screen]                    현재 화면 코드
 * @param {(track:string)=>void} [props.onStartCoach] 환영 카드에서 가이드를 골랐을 때 → mode='coach', track 으로 바꿔 주세요
 * @param {(reason:string)=>void} [props.onClose]     어떤 모드든 닫힐 때 → mode=null 로 바꿔 주세요(연습이면 원래 자료로 돌아간다)
 * @param {(view:'coach'|'free')=>void} [props.onSwitchView] 같은 연습 안에서 가이드 ↔ 자유롭게 살펴보기
 * @param {()=>void} [props.onCloseHelp]             자유롭게 살펴보는 중에 연 설명 보기를 닫을 때
 * 그 밖의 onNavigate / onEnterSandbox / onExitSandbox / onEnsure / onStep / sandbox / getFacts / onView 는 연습(PracticeSession)으로 넘어간다.
 */
export function TourOverlay(props) {
  const { mode, track = 'coordinator', screen, run = 0, help = false, onStartCoach, onClose, onCloseHelp, ...coach } = props;
  if (mode === 'welcome') {
    return <WelcomeModal onStartCoach={onStartCoach} onStartNow={() => onClose?.('welcome')} />;
  }
  if (mode === 'coach' || mode === 'free') {
    return (
      <>
        <PracticeSession key={`practice-${track}-${run}`} {...coach} view={mode} track={track} screen={screen} onExit={onClose} />
        {mode === 'free' && help ? <HelpSpotlight key={`help-${screen}`} screen={screen} onClose={() => onCloseHelp?.()} /> : null}
      </>
    );
  }
  if (mode === 'help') {
    return <HelpSpotlight key={`help-${screen}`} screen={screen} onClose={onClose} />;
  }
  return null;
}

/**
 * 튜토리얼 열림 상태를 App 에서 한 줄로 쓰기 위한 훅.
 *   const tour = useTourState();
 *   <HeaderNav onOpenHelp={tour.openHelp} onOpenTutorial={() => tour.startCoach('coordinator')} />
 *   <TourOverlay {...tour.overlayProps} screen={screen} onNavigate={go} onEnterSandbox={...} onExitSandbox={...} />
 */
export function useTourState({ showWelcomeOnFirstVisit = true } = {}) {
  const [state, setState] = useState(() => ({
    mode: showWelcomeOnFirstVisit && !hasSeenWelcome(storages()) ? 'welcome' : null,
    track: 'coordinator',
    run: 0,
    help: false,
  }));
  const inPractice = (s) => s.mode === 'coach' || s.mode === 'free';
  // 새 연습(가상 자료를 처음부터): 가이드와 함께 / 가이드 없이 자유롭게
  const startCoach = (track = 'coordinator') => setState((s) => ({ mode: 'coach', track, run: s.run + 1, help: false }));
  const startFree = (track = 'coordinator') => setState((s) => ({ mode: 'free', track, run: s.run + 1, help: false }));
  // 같은 연습 안에서 바꾸기(연습 자료는 그대로)
  const switchView = (view) => setState((s) => (inPractice(s) ? { ...s, mode: view === 'free' ? 'free' : 'coach', help: false } : s));
  const followGuide = () => switchView('coach');
  // 가이드 중에는 설명 보기를 겹쳐 열지 않는다. 자유롭게 살펴보는 중에는 연습을 그대로 두고 설명만 겹쳐 연다.
  const openHelp = () => setState((s) => (s.mode === 'coach' ? s : s.mode === 'free' ? { ...s, help: true } : { ...s, mode: 'help' }));
  const closeHelp = () => setState((s) => (s.mode === 'free' ? { ...s, help: false } : s.mode === 'help' ? { ...s, mode: null } : s));
  const openWelcome = () => setState((s) => ({ ...s, mode: 'welcome', help: false }));
  const close = () => setState((s) => ({ ...s, mode: null, help: false }));
  return {
    mode: state.mode,
    track: state.track,
    help: state.help,
    startCoach,
    startFree,
    switchView,
    followGuide,
    openHelp,
    closeHelp,
    openWelcome,
    close,
    overlayProps: {
      mode: state.mode, track: state.track, run: state.run, help: state.help,
      onStartCoach: startCoach, onClose: close, onSwitchView: switchView, onCloseHelp: closeHelp,
    },
  };
}

export default TourOverlay;
