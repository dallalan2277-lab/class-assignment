// liveShare.mjs — 담당자 쪽 "실시간 현황판 공유" 상태와 자동 올리기.
// 공유를 켜 두면 지금 보고 있는 편성안이 바뀔 때마다 현황판 자료(이름·성별·기존 반·번호·기초 반·지금 반·등급·성적·관계)를 저장소에 올린다.
// 저장소 주소와 암호 확인값은 이 PC 브라우저에만 기억한다(작업 파일·저장소 코드에는 들어가지 않는다).
// 공유가 켜져 있는지는 기억하지 않는다: 창을 새로 열면 꺼진 채로 시작하고, 담당자가 다시 켜야 올라간다.
// 연습(가상 자료) 중에는 올리지도, 저장소를 건드리지도 않는다. 다른 자료로 바뀌면(새로 시작·세션 끝내기·다른 작업 파일) 스스로 끈다.
import { store } from './appStore.mjs';
import { buildBoard, boardKey } from '../../core/liveboard/snapshot.mjs';
import { boardIdOf, boardKeyOf, publishBoard, clearBoard, viewerLinkOf, BOARD_ERRORS } from '../../transport/liveBoard.mjs';

export const LIVE_PASSWORD_MIN = 6;
const SLOT = 'ca.live.share';
const SEND_DELAY_MS = 600;
const RETRY_MS = 5000;

export const LIVE_TEXT = Object.freeze({
  wrong: '이 저장소에는 다른 암호가 걸려 있습니다. 전에 정한 암호를 넣어 주세요.',
  net: '저장소에 올리지 못했습니다. 인터넷 연결과 저장소 주소를 확인해 주세요. 몇 초 뒤 다시 시도합니다.',
  netOnce: '저장소에 닿지 못했습니다. 인터넷 연결과 저장소 주소를 확인한 뒤 다시 눌러 주세요.',
  badUrl: '웹 앱 주소를 알아볼 수 없습니다. "https://script.google.com/macros/s/…/exec" 꼴의 주소를 붙여 넣어 주세요.',
  practice: '연습 중에는 현황판을 공유하거나 비울 수 없습니다. 연습을 끝낸 뒤 해 주세요.',
  switched: '편성 자료가 바뀌어 현황판 공유를 껐습니다. 이 자료를 올리려면 공유를 다시 켜 주세요.',
  needPlan: '편성안을 만든 뒤에 암호를 바꿀 수 있습니다.',
});

function load() {
  try {
    const v = JSON.parse(localStorage.getItem(SLOT) ?? 'null');
    if (v && typeof v === 'object') return { id: String(v.id ?? ''), key: v.id ? String(v.key ?? '') : '' };
  } catch { /* 처음 쓰는 브라우저 */ }
  return { id: '', key: '' };
}

/** @type {{ id:string, key:string, on:boolean, sending:boolean, lastAt:number|null, lastLabel:string, error:string|null }} */
let share = { ...load(), on: false, sending: false, lastAt: null, lastLabel: '', error: null };
const listeners = new Set();
let sentKey = '';       // 마지막으로 올린 자료(시각 뺀 내용)
let sharedProject = ''; // 공유를 켤 때의 프로젝트. 다른 자료로 바뀌면 공유를 끈다.
let timer = null;
let io = {};
let queue = Promise.resolve();

function put(patch) {
  share = { ...share, ...patch };
  try { localStorage.setItem(SLOT, JSON.stringify({ id: share.id, key: share.key })); } catch { /* 기억하지 못해도 이번 창에서는 동작한다 */ }
  for (const fn of [...listeners]) { try { fn(share); } catch { /* 화면 오류가 공유를 멈추지 않게 */ } }
}

/** 저장소를 건드리는 일은 한 번에 하나씩, 누른 순서대로 한다(늦게 온 응답이 앞선 결과를 뒤집지 않게). */
function inOrder(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

export const liveShare = {
  get: () => share,
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

const practicing = (state = store.get()) => !!state?.tutorial?.active;
const projectOf = (state) => state?.collector?.project ?? state?.project ?? null;

/** 지금 보고 있는 편성안으로 만든 현황판 자료(미리보기용, 연습 자료도 만든다). 편성안이 없으면 null. */
export function previewBoard(state = store.get()) {
  return makePreview(state);
}

/** 공동 입력으로 직접 연결된 담임과 담당자 화면에서만 사용한다. */
export function previewClassBoard(state = store.get()) {
  return makePreview(state, state?.collector?.latest);
}

function makePreview(state, classInputs) {
  if (!state) return null;
  const c = store.selectors.ctx(state);
  const project = projectOf(state);
  if (!c || c.incompatible || !project) return null;
  const snapshot = c.stale && c.plan.status === 'draft' ? state.collector.merge() : c.snapshot;
  return buildBoard({ project, snapshot, classInputs, assignment: c.plan.assignment, planLabel: c.meta?.label ?? '', final: c.plan.status === 'confirmed' });
}

/** 저장소에 올릴 자료. 연습(가상 자료) 중이면 null. */
export function currentBoard(state = store.get()) {
  return practicing(state) ? null : previewBoard(state);
}

export function viewerLink() {
  if (!share.id || typeof window === 'undefined') return '';
  return viewerLinkOf(share.id, window.location.href);
}

/** 큐 안에서만 부른다. 켜져 있고 올릴 자료가 달라졌을 때 올린다. */
async function sendNow({ newKey, force = false } = {}) {
  if (!share.on || !share.id || !share.key) return { ok: false, code: 'OFF' };
  const board = currentBoard();
  if (!board) return { ok: false, code: 'NOTHING' };
  const k = boardKey(board);
  if (!force && !newKey && k === sentKey) {
    if (share.error) put({ error: null });
    return { ok: true, same: true };
  }
  put({ sending: true });
  try {
    await publishBoard(share.id, share.key, board, { ...io, newKey });
    sentKey = k;
    put({ sending: false, error: null, lastAt: Date.now(), lastLabel: board.plan.label, ...(newKey ? { key: newKey } : {}) });
    return { ok: true };
  } catch (e) {
    const wrong = e?.code === BOARD_ERRORS.WRONG_PASSWORD;
    if (wrong) turnOff({ key: '', error: LIVE_TEXT.wrong });
    else { put({ sending: false, error: LIVE_TEXT.net }); schedule(RETRY_MS); }
    return { ok: false, code: wrong ? 'WRONG_PASSWORD' : 'NETWORK' };
  }
}

function turnOff(patch = {}) {
  clearTimeout(timer);
  sharedProject = '';
  put({ on: false, sending: false, ...patch });
}

/** 공유 중에 편성 자료가 통째로 바뀌었는지 본다(연습 중에는 보지 않는다: 연습이 끝나면 원래 자료로 돌아온다). */
function guard() {
  if (!share.on || practicing()) return;
  const id = projectOf(store.get())?.projectId ?? '';
  if (!sharedProject) { sharedProject = id; return; }
  if (id !== sharedProject) turnOff({ error: LIVE_TEXT.switched });
}

function schedule(ms = SEND_DELAY_MS) {
  if (!share.on) return;
  clearTimeout(timer);
  timer = setTimeout(() => { if (share.on) inOrder(() => sendNow()); }, ms);
}

store.subscribe(() => { guard(); schedule(); });

async function turnOn(key) {
  sentKey = '';
  sharedProject = projectOf(store.get())?.projectId ?? '';
  put({ key, on: true, error: null });
  if (!currentBoard()) return { ok: true, waiting: true };
  return sendNow({ force: true });
}

export const liveActions = {
  /** 붙여 넣은 웹 앱 주소를 기억한다. 주소가 바뀌면 공유는 꺼지고 암호도 다시 정한다. */
  connect(input) {
    const id = boardIdOf(input);
    if (!id) return { ok: false, error: LIVE_TEXT.badUrl };
    if (id !== share.id) { sentKey = ''; turnOff({ id, key: '', lastAt: null, error: null }); } else put({ error: null });
    return { ok: true };
  },
  /** 담당자가 정한 암호로 공유를 켠다. 편성안이 있으면 바로 한 번 올린다. */
  start(password) {
    if (practicing()) { put({ error: LIVE_TEXT.practice }); return Promise.resolve({ ok: false }); }
    if (!share.id || String(password ?? '').length < LIVE_PASSWORD_MIN) return Promise.resolve({ ok: false });
    return inOrder(async () => turnOn(await boardKeyOf(password)));
  },
  /** 이 브라우저가 기억하는 암호로 공유를 다시 켠다(창을 새로 열었을 때). */
  resume() {
    if (practicing()) { put({ error: LIVE_TEXT.practice }); return Promise.resolve({ ok: false }); }
    if (!share.id || !share.key) return Promise.resolve({ ok: false });
    return inOrder(() => turnOn(share.key));
  },
  /** 공유를 끈다. 이미 올라간 현황판은 그대로 보인다(지우려면 clear). */
  stop() { return inOrder(async () => { turnOff({ error: null }); return { ok: true }; }); },
  /** 암호를 바꾼다. 바꾸면 담임 화면은 새 암호를 다시 넣어야 한다. */
  changePassword(password) {
    if (practicing()) { put({ error: LIVE_TEXT.practice }); return Promise.resolve({ ok: false }); }
    if (String(password ?? '').length < LIVE_PASSWORD_MIN) return Promise.resolve({ ok: false });
    return inOrder(async () => {
      if (!share.on) return { ok: false };
      if (!currentBoard()) { put({ error: LIVE_TEXT.needPlan }); return { ok: false }; }
      return sendNow({ newKey: await boardKeyOf(password), force: true });
    });
  },
  /** 저장소에 올라간 현황판과 암호를 지우고 공유를 끈다. */
  clear() {
    if (practicing()) { put({ error: LIVE_TEXT.practice }); return Promise.resolve({ ok: false }); }
    if (!share.id) return Promise.resolve({ ok: false });
    return inOrder(async () => {
      clearTimeout(timer);
      try {
        await clearBoard(share.id, share.key, io);
        sentKey = '';
        turnOff({ key: '', lastAt: null, error: null });
        return { ok: true };
      } catch (e) {
        put({ error: e?.code === BOARD_ERRORS.WRONG_PASSWORD ? LIVE_TEXT.wrong : LIVE_TEXT.netOnce });
        return { ok: false };
      }
    });
  },
  /** 화면의 오류 문구를 닫는다. */
  dismissError() { if (share.error) put({ error: null }); },
};

/** 시험용: 가짜 저장소(fetch)를 꽂고 상태를 처음으로 돌린다. */
export function resetLiveShareForTest(next = {}) {
  clearTimeout(timer);
  io = next.fetch ? { fetch: next.fetch } : {};
  sentKey = '';
  sharedProject = '';
  queue = Promise.resolve();
  share = { id: '', key: '', on: false, sending: false, lastAt: null, lastLabel: '', error: null };
}

/** 시험용: 줄 서 있는 저장소 작업이 끝날 때까지 기다린다. */
export const liveShareIdle = () => queue;
