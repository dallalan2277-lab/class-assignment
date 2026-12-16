// liveBoard.mjs — 실시간 현황판 저장소(선생님 구글 계정의 Apps Script 웹 앱)에 올리고 받아 오기.
// 저장소 주소는 프로그램 코드·저장소에 넣지 않는다. 담당자가 한 번 붙여 넣고, 담임에게는 주소가 든 링크와 암호로 전한다.

const ID_RE = /^[A-Za-z0-9_-]{20,}$/;
const URL_RE = /script\.google\.com\/macros\/s\/([A-Za-z0-9_-]{20,})\/(?:exec|dev)/;

/** 붙여 넣은 웹 앱 주소(또는 배포 ID)에서 배포 ID만 꺼낸다. 알아볼 수 없으면 null. */
export function boardIdOf(input) {
  const t = String(input ?? '').trim();
  if (!t) return null;
  const m = URL_RE.exec(t);
  if (m) return m[1];
  return ID_RE.test(t) ? t : null;
}

export const boardUrlOf = (id) => `https://script.google.com/macros/s/${id}/exec`;

/** 담임에게 보낼 보기 전용 링크. */
export function viewerLinkOf(id, pageUrl) {
  const base = String(pageUrl ?? '').split('#')[0];
  return `${base}#live=${id}`;
}

/** 주소 뒤 #live=… 에서 배포 ID를 읽는다. 없으면 null. */
export function boardIdFromHash(hash) {
  const m = /^#live=([A-Za-z0-9_-]{20,})$/.exec(String(hash ?? ''));
  return m ? m[1] : null;
}

/** 암호 글자를 그대로 보내지 않고, 암호로 만든 확인값(SHA-256)만 보낸다. */
export async function boardKeyOf(password) {
  const bytes = new TextEncoder().encode(`class-assignment-live:${String(password ?? '')}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 저장소가 돌려주는 오류 이름. */
export const BOARD_ERRORS = Object.freeze({ WRONG_PASSWORD: 'WRONG_PASSWORD', NEED_PASSWORD: 'NEED_PASSWORD' });

async function ask(res) {
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data || data.ok !== true) {
    const e = new Error(data?.error || 'BAD_RESPONSE');
    e.code = data?.error || 'BAD_RESPONSE';
    throw e;
  }
  return data;
}

/** 멈춘 요청이 화면을 붙잡지 않게 시간 제한을 건다(절전·망 전환 뒤에도 다음 확인이 이어지게). */
export const BOARD_TIMEOUT_MS = 20000;
const limit = () => (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(BOARD_TIMEOUT_MS) } : {});

const post = (id, body, f) => f(boardUrlOf(id), {
  method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), ...limit(),
}).then(ask);

/** 현황판 자료를 올린다. key = 지금 암호 확인값, newKey = 암호를 바꿀 때 새 확인값. → { rev } */
export function publishBoard(id, key, board, { fetch: f = fetch, newKey } = {}) {
  return post(id, newKey ? { action: 'put', key, newKey, board } : { action: 'put', key, board }, f);
}

/** 저장소를 비운다(암호도 함께 지워진다). */
export function clearBoard(id, key, { fetch: f = fetch } = {}) {
  return post(id, { action: 'clear', key }, f);
}

/** 현황판 자료를 받는다. rev 가 그대로면 { same:true }, 올라온 것이 없으면 { empty:true }, 아니면 { rev, board }. */
export function fetchBoard(id, key, rev = '', { fetch: f = fetch } = {}) {
  const q = `?key=${encodeURIComponent(key)}${rev ? `&rev=${encodeURIComponent(rev)}` : ''}`;
  return f(`${boardUrlOf(id)}${q}`, { method: 'GET', cache: 'no-store', ...limit() }).then(ask);
}
