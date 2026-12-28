// shared.jsx — 공동 편집 표의 두 탭("입력 표" / "새 반 보기")이 함께 쓰는 작은 도구.
// 새 시각 요소를 만들지 않는다. 그림·아이콘은 common.jsx 의 Icon 만 쓴다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { FIELD_KEYS, MARK_KEYS } from '../../collab/cells.mjs';
import { GRADE_META } from '../components/common.jsx';

export const FLASH_MS = 4000;
export const MY_CLASS_KEY = 'collab-my-class';

export const shortName = (email) => String(email ?? '').split('@')[0];
export const gradeClass = (g) => (g === null || g === undefined ? 'g-un' : GRADE_META[g]?.cls ?? 'g-0');
export const gradeLabel = (g) => (g === null || g === undefined ? '아직 안 봄' : `${GRADE_META[g].num} ${GRADE_META[g].name}`);
const isInt = (v) => Number.isInteger(v);

/** "1반 3번" (이전 반·번호). 빈 값은 '?'. */
export const seatText = (s) => `${isInt(s?.prevClass) ? s.prevClass : '?'}반 ${isInt(s?.number) ? s.number : '?'}번`;
/** "김가상(이전 1반 3번)" — 새 반과 헷갈리지 않게 이전 반에는 늘 '이전'을 붙인다. */
export const studentLabel = (s) => `${s?.name || '(이름 없음)'}(이전 ${seatText(s)})`;

/** 이전 반 고르기(전체 / n반) 기억값. 'all' 또는 숫자, 이전 반이 빈 학생 묶음은 'none'. */
export function readMyClass() {
  try {
    const v = globalThis.localStorage?.getItem(MY_CLASS_KEY);
    if (v === 'none') return 'none';
    const n = Number(v);
    return v && Number.isInteger(n) && n > 0 ? n : 'all';
  } catch { return 'all'; }
}
export function writeMyClass(v) {
  try { globalThis.localStorage?.setItem(MY_CLASS_KEY, String(v)); } catch { /* 저장이 막힌 브라우저 */ }
}
export const inClass = (cls) => (s) => (cls === 'all' ? true : cls === 'none' ? !isInt(s.prevClass) : s.prevClass === cls);

/** 엑셀 도구(xlsx)는 쓸 때만 불러온다(처음 화면 묶음에 싣지 않음). */
let xlsxPromise = null;
export function loadXlsx() {
  if (!xlsxPromise) xlsxPromise = import('xlsx').catch((e) => { xlsxPromise = null; throw e; });
  return xlsxPromise;
}

/** 브라우저 내려받기(서버로 보내지 않음). 임시 링크는 바로 지운다. */
export function downloadBytes(bytes, fileName, mimeType = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const a = document.createElement('a');
  a.href = url; a.download = fileName; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** 선생님 이메일 → 화면 이름(초대할 때 적은 이름, 없으면 이메일 앞부분). */
export function useWho(members, owner) {
  const names = useMemo(() => {
    const m = new Map(members.map((x) => [x.email, x.name || shortName(x.email)]));
    if (owner) m.set(owner, m.get(owner) ?? `${shortName(owner)}(담당)`);
    return m;
  }, [members, owner]);
  return useCallback((email) => names.get(email) ?? shortName(email), [names]);
}

/**
 * 다른 선생님이 고친 칸: "id:field" → { by, until }. 두 탭이 같은 표시를 쓰도록 화면 맨 위에서 한 번만 계산한다.
 * 내가 고친 것(updatedBy == 나)·아직 서버에 안 닿은 내 수정(_local)은 표시하지 않는다.
 */
export function useRemoteFlashes(students, me) {
  const [flashes, setFlashes] = useState({});
  const prevRef = useRef(null);
  useEffect(() => {
    const prev = prevRef.current;
    const next = new Map(students.map((s) => [s.id, s]));
    prevRef.current = next;
    if (!prev || !prev.size) return;
    const add = {};
    const until = Date.now() + FLASH_MS;
    for (const s of students) {
      const old = prev.get(s.id);
      if (!old || s._local || !s.updatedBy || s.updatedBy === me) continue;
      for (const k of [...FIELD_KEYS, ...MARK_KEYS]) if (old[k] !== s[k]) add[`${s.id}:${k}`] = { by: s.updatedBy, until };
    }
    if (Object.keys(add).length) setFlashes((f) => ({ ...f, ...add }));
  }, [students, me]);
  useEffect(() => {
    if (!Object.keys(flashes).length) return undefined;
    const t = setTimeout(() => {
      const now = Date.now();
      setFlashes((f) => Object.fromEntries(Object.entries(f).filter(([, v]) => v.until > now)));
    }, 500);
    return () => clearTimeout(t);
  }, [flashes]);
  return flashes;
}

/**
 * 입력 중 줄 고정: 내가 칸을 고치는 동안에는 줄 순서·묶음을 그대로 둔다(다른 선생님의 수정으로 줄이 옮겨 가면
 * 입력 칸이 다시 만들어져 치던 글자가 사라지기 때문). 값은 계속 바뀌고, 입력이 끝나면 다시 정렬한다.
 * build(list) → [{ key, students, ...meta }]
 */
export function useStableGroups(list, build, frozen, deps = []) {
  const orderRef = useRef(null);
  return useMemo(() => {
    if (frozen && orderRef.current) {
      const byId = new Map(list.map((s) => [s.id, s]));
      const seen = new Set();
      const kept = orderRef.current
        .map((g) => ({ ...g.meta, tkey: String(g.key), students: g.ids.filter((id) => byId.has(id)).map((id) => { seen.add(id); return byId.get(id); }) }))
        .filter((g) => g.students.length);
      const fresh = build(list.filter((s) => !seen.has(s.id)));
      return [...kept, ...fresh.map((g) => ({ ...g, tkey: `new-${g.key}` }))];
    }
    const groups = build(list).map((g) => ({ ...g, tkey: String(g.key) }));
    orderRef.current = groups.map(({ students, tkey, ...meta }) => ({ key: meta.key, meta, ids: students.map((s) => s.id) }));
    return groups;
  }, [list, frozen, ...deps]);
}

/** 칸 입력 상태 모음(어느 칸이든 입력 중이면 frozen). */
export function useTyping() {
  const typing = useRef(new Set());
  const [frozen, setFrozen] = useState(false);
  const onTyping = useCallback((cellId, on) => {
    if (on) typing.current.add(cellId); else typing.current.delete(cellId);
    setFrozen(typing.current.size > 0);
  }, []);
  return [frozen, onTyping];
}

const FOCUSABLE = 'select, input, textarea, button, [tabindex]:not([tabindex="-1"]), a[href]';
const isFocusable = (el) => el?.matches?.(FOCUSABLE) && !el.disabled;

/**
 * 표 안의 줄(또는 새 반 보드의 학생 카드 [data-plan-id]·반 칸 [data-class-no])로 가서 2초 강조.
 * selector 로 찾은 첫 대상을 화면(그 대상이 든 스크롤 영역) 가운데로 옮기고, 대상 자체가 누를 수 있으면 그것에,
 * 아니면 그 안의 첫 입력 칸·단추에 초점. 같은 대상이 여러 selector 에 걸려도 한 번만 센다.
 * @returns {boolean} 찾았는가
 */
export function jumpToRows(selectors, ms = 2000) {
  const rows = [...new Set((selectors ?? []).flatMap((sel) => [...document.querySelectorAll(sel)]))]
    .filter((el) => el.getClientRects().length > 0 || el.tagName === 'TR');
  if (!rows.length) return false;
  for (const r of rows) r.classList.add('is-target');
  const first = rows[0];
  const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  first.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  const target = isFocusable(first) ? first : first.querySelector(FOCUSABLE);
  target?.focus({ preventScroll: true });
  setTimeout(() => { for (const r of rows) r.classList.remove('is-target'); }, ms);
  return true;
}

const SCORE_KEY = 'collab-show-score';
export function readScorePref() {
  try { const v = globalThis.localStorage?.getItem(SCORE_KEY); return v === '1' ? true : v === '0' ? false : null; } catch { return null; }
}
export function writeScorePref(on) {
  try { globalThis.localStorage?.setItem(SCORE_KEY, on ? '1' : '0'); } catch { /* 저장이 막힌 브라우저 */ }
}

/** 새 반 보기의 보기 방식 기억값('board' | 'table'). 저장값이 없으면 null(화면이 기본값을 정한다). */
export const PLAN_VIEW_KEY = 'collab-plan-view';
export function readPlanView() {
  try {
    const v = globalThis.localStorage?.getItem(PLAN_VIEW_KEY);
    return v === 'board' || v === 'table' ? v : null;
  } catch { return null; }
}
export function writePlanView(v) {
  if (v !== 'board' && v !== 'table') return;
  try { globalThis.localStorage?.setItem(PLAN_VIEW_KEY, v); } catch { /* 저장이 막힌 브라우저 */ }
}

/** 화면 크기 조건(matchMedia)을 따라가는 값. 서버 렌더·옛 브라우저에서는 fallback. */
export function useMedia(query, fallback = true) {
  const get = () => {
    try { return globalThis.matchMedia ? globalThis.matchMedia(query).matches : fallback; } catch { return fallback; }
  };
  const [ok, setOk] = useState(get);
  useEffect(() => {
    const mq = globalThis.matchMedia?.(query);
    if (!mq) return undefined;
    const on = () => setOk(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, [query]);
  return ok;
}

/** 학생별 관계 목록(관계는 양쪽 학생 줄 모두에 보인다). */
export function relationsByStudent(relations) {
  const map = new Map();
  for (const r of relations ?? []) {
    for (const m of new Set(Array.isArray(r?.members) ? r.members : [])) {
      if (!map.has(m)) map.set(m, []);
      map.get(m).push(r);
    }
  }
  return map;
}

/**
 * 편성 설정 저장용 값. 아직 설정이 없으면 기본값(analysis.settings)에서 시작한다. 보안 규칙의 모양(classCount 2~20 등)에 맞춘다.
 */
export function settingsPatch(raw, eff, patch) {
  const base = raw && typeof raw === 'object' ? raw : {};
  const clamp = (n) => Math.min(20, Math.max(2, Number.isInteger(n) ? n : 2));
  const out = {
    classCount: clamp(base.classCount ?? eff?.classCount),
    mode: base.mode === 'repair' || base.mode === 'full' ? base.mode : (eff?.mode ?? 'full'),
    scoreKind: base.scoreKind === 'rank' || base.scoreKind === 'score' ? base.scoreKind : (eff?.scoreKind ?? 'score'),
    ...(base.repair ? { repair: base.repair } : {}),
    ...(base.emphasis ? { emphasis: base.emphasis } : {}),
    ...patch,
  };
  out.classCount = clamp(out.classCount);
  return out;
}

/** 이전 반 고르기 단추 묶음에 쓸 목록. */
export function classOptions(inputClasses) {
  const opts = [{ value: 'all', label: '전체' }];
  for (const c of inputClasses ?? []) {
    opts.push(c.prevClass == null ? { value: 'none', label: '이전 반 미입력' } : { value: c.prevClass, label: `${c.prevClass}반` });
  }
  return opts;
}
