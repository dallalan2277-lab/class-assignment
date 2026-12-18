// shell.jsx — 공동 편집 표의 공통 틀: 한 줄 머리(AppHeader) · 연습 자료 띠(PracticeStrip) · 오른쪽 상세 패널(SidePanel)
// · 오른쪽 서랍(Drawer) · 대화상자(Dialog).
// 그림은 새로 그리지 않는다(아이콘은 common.jsx 의 Icon 만). 로고가 필요하면 logoSrc 로 그림 파일을 <img> 로 붙인다.
//
// 높이를 화면에 맞추는 틀(바깥 이중 스크롤 없음)은 sheet.css 가 맡는다. 화면은 이 모양으로 조립한다:
//   <div class="sheet-app">            ← AppHeader 를 바로 아래 자식으로 두면 데스크톱에서 자동으로 화면 높이에 맞춘다
//     <AppHeader … />
//     <PracticeStrip … />
//     <main class="sheet-main sheet-main--wide">
//       (배너들)
//       <div role="tabpanel" class="sheet-panel"> <InputTab/> 또는 <PlanTab/> </div>
//     </main>
//   </div>
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../components/common.jsx';
import { useMedia } from './shared.jsx';

/** 상세 패널을 표 옆에 붙여 둘 수 있는 화면(그보다 좁거나 낮으면 겹침 서랍). sheet.css 의 기준과 같다. */
export const DOCK_QUERY = '(min-width: 1100px) and (min-height: 560px)';
export const useDocked = () => useMedia(DOCK_QUERY, true);

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** 확인 창(ConfirmModal, .modal-backdrop)이 떠 있으면 그 창이 Esc 를 받는다. 밑의 서랍·대화상자는 닫지 않는다. */
const confirmOpen = () => !!document.querySelector('.modal-backdrop');

/** 겹쳐 뜨는 판(서랍·대화상자): 열리면 안으로 초점, Tab 은 안에서만 돌고, Esc 로 닫고, 닫히면 원래 자리로 초점. */
function useOverlay(open, ref, onClose, { trap = true, autoFocus = true } = {}) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const back = document.activeElement;
    const el = ref.current;
    if (autoFocus && el && !el.contains(document.activeElement)) {
      // 머리의 닫기 단추보다 본문의 첫 칸·단추에 먼저 초점
      const first = el.querySelector('[data-autofocus]')
        ?? [...el.querySelectorAll(FOCUSABLE)].find((x) => !x.closest('.sheet-dialog-head, .sheet-drawer-head, .side-panel-head'))
        ?? el.querySelector(FOCUSABLE);
      (first ?? el).focus({ preventScroll: true });
    }
    const onKey = (e) => {
      if (e.defaultPrevented || confirmOpen()) return;
      if (e.isComposing || e.keyCode === 229) return; // 한글 조합 중 Esc 는 조합 취소일 뿐, 판을 닫지 않는다
      if (e.key === 'Escape') { e.preventDefault(); close.current?.(); return; }
      // 다른 겹침 판(서랍·대화상자)이 위에 떠 그 안에 초점이 있으면 그 판의 Tab 순환에 맡긴다
      const other = document.activeElement?.closest?.('[role="dialog"]');
      if (trap && e.key === 'Tab' && el && other && other !== el && !el.contains(other)) return;
      if (trap && e.key === 'Tab' && el) {
        const items = [...el.querySelectorAll(FOCUSABLE)].filter((x) => x.getClientRects().length);
        if (!items.length) { e.preventDefault(); el.focus(); return; }
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && (document.activeElement === first || !el.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || !el.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      // 닫힐 때: 초점이 판 안에 있었거나 사라졌으면 열기 전 자리로 돌려놓는다
      const active = document.activeElement;
      if (back && back.isConnected && (!active || active === document.body || el?.contains(active))) back.focus?.({ preventScroll: true });
    };
  }, [open]);
}

// ── 저장 상태 ──
/** 저장 상태 한 칸. 우선순위: 연결 끊김 > 저장 중 > 저장 실패 > 저장됨("저장됨"은 서버가 확인한 뒤에만). */
export function SaveState({ status }) {
  const st = status ?? {};
  const offline = st.offline || (st.fromCache && st.everServer);
  const [kind, icon, short, long] = offline
    ? ['offline', 'offline', '연결 끊김', st.pending > 0
      ? '연결 끊김 — 이 창을 열어 두면 다시 연결될 때 저장합니다'
      : '연결 끊김 — 다시 연결되면 자동으로 저장합니다']
    : st.pending > 0 ? ['syncing', 'syncing', '저장 중…', '저장 중…']
      : st.lastError ? ['error', 'offline', '저장 실패', '저장하지 못한 칸이 있습니다'] : ['synced', 'synced', '저장됨', '저장됨'];
  return (
    <span class={`sh-save is-${kind}`} data-save-state={kind} role="status" aria-live="polite" title={long}>
      <Icon name={icon} size={18} />
      <span aria-hidden={short !== long ? 'true' : undefined}>{short}</span>
      {short !== long ? <span class="sr-only">{long}</span> : null}
    </span>
  );
}

const TABS = [
  { value: 'input', label: '학생 입력' },
  { value: 'plan', label: '반편성 결과' },
];

/** 주 탭 2개. 좌우 화살표·Home·End 로 옮겨 다닌다(고르면 바로 바뀜). */
function MainTabs({ tab, onTab, hardCount }) {
  const root = useRef(null);
  const onKey = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const i = TABS.findIndex((t) => t.value === tab);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : (i + (e.key === 'ArrowLeft' ? -1 : 1) + TABS.length) % TABS.length;
    onTab?.(TABS[n].value);
    setTimeout(() => root.current?.querySelector(`#tab-${TABS[n].value}`)?.focus(), 0);
  };
  return (
    <nav class="sh-nav" aria-label="화면 고르기">
      <div class="sh-tabs" role="tablist" aria-label="화면" ref={root} onKeyDown={onKey}>
        {TABS.map((t) => {
          const on = t.value === tab;
          const hard = t.value === 'plan' && hardCount > 0 ? hardCount : 0;
          return (
            <button key={t.value} type="button" role="tab" class="sh-tab" id={`tab-${t.value}`} aria-controls={`panel-${t.value}`}
              aria-selected={on} tabIndex={on ? 0 : -1} aria-label={hard ? `${t.label}, 꼭 고칠 문제 ${hard}건` : undefined}
              onClick={() => onTab?.(t.value)}>
              <span>{t.label}</span>
              {hard ? <span class="sh-tab-count" data-testid="tab-problems" aria-hidden="true">문제 {hard}</span> : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/** "최근 수정: 박·이" — 최근 10분 사이 마지막으로 고친 선생님(나 제외). 접속 중 표시가 아니다. */
function RecentEditors({ recent }) {
  if (!recent?.length) return null;
  const names = recent.map((r) => r.name || r.email);
  const shown = names.slice(0, 2).join('·') + (names.length > 2 ? ` 외 ${names.length - 2}명` : '');
  const help = `최근 10분 사이 마지막으로 고친 선생님(접속 중 표시 아님): ${names.join(', ')}`;
  return (
    <span class="sh-recent" title={help}>
      <span class="sh-recent-label">최근 수정</span>
      <span class="sh-recent-names">{shown}</span>
      <span class="sr-only">. {help}</span>
    </span>
  );
}

/** 계정: 이메일(항상 보임, data-testid="me") 단추 → 펼치면 계정 정보. 로그아웃은 메뉴를 열지 않아도 바로 누를 수 있다. */
function Account({ user, memberCount, isOwner, onSignOut }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape' && !confirmOpen()) { setOpen(false); box.current?.querySelector('button')?.focus(); } };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open]);
  if (!user) return null;
  return (
    <div class="sh-account" ref={box}>
      <button type="button" class="sh-account-btn" aria-expanded={open} aria-controls="sh-account-menu" onClick={() => setOpen(!open)}
        aria-label={`계정 ${user.email}`} title={user.email}>
        <span class="sh-account-email" data-testid="me">{user.email}</span>
        <Icon name="down" size={14} class="sh-caret" />
      </button>
      {open ? (
        <div class="sh-account-menu" id="sh-account-menu">
          <p class="small muted">로그인한 계정</p>
          <p class="sh-account-full">{user.email}</p>
          {isOwner ? <p class="small">이 표의 <strong>담당자</strong>입니다.</p> : null}
          {Number.isInteger(memberCount) ? <p class="small muted">함께 고치는 선생님 {memberCount}명</p> : null}
        </div>
      ) : null}
      <button type="button" class="btn btn--ghost sh-signout" onClick={onSignOut}>로그아웃</button>
    </div>
  );
}

/**
 * 한 줄 머리(50px, 위에 붙음). 좌: 로고(있으면)·방 제목·주 탭 / 우: 저장 상태·최근 수정·담당자 꼬리표와 도구·계정.
 * 좁은 화면(1100px 미만)에서는 주 탭이 둘째 줄로 내려간다.
 */
export function AppHeader({
  title, tab, onTab, hardCount = 0, status, recent, isOwner = false, user, memberCount, onOpenOwner, onSignOut,
  showNav = true, logoSrc, ownerOpen = false,
}) {
  return (
    <header class={`sheet-header${showNav ? ' has-nav' : ''}`}>
      <div class="sh-left">
        {logoSrc ? <img class="sh-logo" src={logoSrc} alt="" width="28" height="28" /> : null}
        <h1 class="sh-title" title={title}>{title}</h1>
        {showNav ? <MainTabs tab={tab} onTab={onTab} hardCount={hardCount} /> : null}
      </div>
      <div class="sh-right">
        {status ? <SaveState status={status} /> : null}
        <RecentEditors recent={recent} />
        {isOwner ? (
          <>
            <span class="sh-owner-tag" title="이 표를 만든 선생님입니다. 명단·초대·자동 편성을 맡습니다.">담당자</span>
            {onOpenOwner ? (
              <button type="button" class="btn sh-btn" aria-haspopup="dialog" aria-expanded={ownerOpen} onClick={onOpenOwner}>담당자 도구</button>
            ) : null}
          </>
        ) : null}
        <Account user={user} memberCount={memberCount} isOwner={isOwner} onSignOut={onSignOut} />
      </div>
    </header>
  );
}

/** 연습(가상) 학생이 표에 있을 때 머리 아래 얇은 띠. 실제 학생과 섞이면 주의 색. */
export function PracticeStrip({ practice, isOwner = false }) {
  if (!practice || !(practice.practiceCount > 0)) return null;
  const mixed = !!practice.isMixed;
  return (
    <div class={`practice-strip ${mixed ? 'is-warn' : 'is-info'}`} role="note" aria-label="연습 자료 안내">
      <span class="practice-strip-tag">{mixed ? '주의' : '연습'}</span>
      {mixed ? (
        <span>연습용 가상 학생 {practice.practiceCount}명과 실제 학생 {practice.realCount}명이 섞여 있습니다.
          {isOwner ? ' 실제 반편성 전에 가상 학생을 지우거나 명단 가져오기의 "지우고 새로 채우기"로 바꿔 주세요.' : ' 실제 반편성 전에 담당 선생님께 알려 주세요.'}</span>
      ) : (
        <span>지금 표는 연습용 가상 학생 {practice.practiceCount}명입니다. 마음껏 고쳐 봐도 됩니다.
          {isOwner ? ' 실제 명단은 담당자 도구의 "명단 가져오기"로 넣습니다.' : ' 실제 명단은 담당 선생님이 넣습니다.'}</span>
      )}
    </div>
  );
}

/**
 * 오른쪽 상세 패널. 넓은 화면(DOCK_QUERY)에서는 표 옆에 붙고, 좁거나 낮은 화면에서는 겹쳐 뜨는 서랍(Esc·바깥 누르면 닫힘).
 * open=false 면 그리지 않는다(붙는 화면에서 늘 보이게 하려면 부르는 쪽이 open 을 true 로 준다).
 */
export function SidePanel({ open, title, onClose, children, class: cls = '', docked: dockedProp }) {
  const media = useDocked();
  const docked = dockedProp ?? media;
  const ref = useRef(null);
  useOverlay(open && !docked, ref, onClose, { trap: true }); // 겹침 서랍: Shift+Tab 이 가려진 표로 빠지지 않게
  if (!open) return null;
  const head = (
    <div class="side-panel-head">
      <h2 class="side-panel-title">{title}</h2>
      {onClose ? (
        <button type="button" class="btn btn--ghost side-panel-close" onClick={onClose} aria-label={`${title} 닫기`}>
          <Icon name="close" size={18} />
        </button>
      ) : null}
    </div>
  );
  if (docked) {
    return (
      <aside class={`side-panel is-docked ${cls}`} aria-label={title} ref={ref}>
        {head}
        <div class="side-panel-body">{children}</div>
      </aside>
    );
  }
  return (
    <>
      <div class="side-panel-scrim" onClick={() => onClose?.()} aria-hidden="true" />
      <aside class={`side-panel is-overlay ${cls}`} role="dialog" aria-modal="false" aria-label={title} ref={ref} tabIndex={-1}>
        {head}
        <div class="side-panel-body">{children}</div>
      </aside>
    </>
  );
}

/** 오른쪽 서랍(480px). Esc·바깥·닫기 단추로 닫고, 닫히면 연 단추로 초점이 돌아간다. 닫혀 있으면 내용을 그리지 않는다. */
export function Drawer({ open, title, ariaLabel, onClose, children }) {
  const ref = useRef(null);
  useOverlay(open, ref, onClose);
  if (!open) return null;
  return (
    <div class="sheet-drawer-layer">
      <div class="sheet-drawer-scrim" onClick={() => onClose?.()} aria-hidden="true" />
      <div class="sheet-drawer" role="dialog" aria-modal="true" aria-label={ariaLabel ?? title} ref={ref} tabIndex={-1}>
        <div class="sheet-drawer-head">
          <h2>{title}</h2>
          <button type="button" class="btn btn--ghost sheet-drawer-close" onClick={() => onClose?.()} aria-label={`${title} 닫기`}>
            <Icon name="close" size={20} />
          </button>
        </div>
        <div class="sheet-drawer-body">{children}</div>
      </div>
    </div>
  );
}

let dialogSeq = 0;
/** 가운데 대화상자. Esc·바깥(어두운 바탕) 누르면 닫힌다. wide 는 명단 가져오기처럼 넓은 내용용. */
export function Dialog({ open, title, wide = false, onClose, children }) {
  const ref = useRef(null);
  const idRef = useRef(null);
  if (!idRef.current) idRef.current = `sheet-dialog-${++dialogSeq}`;
  useOverlay(open, ref, onClose);
  if (!open) return null;
  return (
    <div class="sheet-dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div class={`sheet-dialog${wide ? ' is-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={idRef.current} ref={ref} tabIndex={-1}>
        <div class="sheet-dialog-head">
          <h2 id={idRef.current}>{title}</h2>
          <button type="button" class="btn btn--ghost sheet-dialog-close" onClick={() => onClose?.()} aria-label={`${title} 닫기`}>
            <Icon name="close" size={20} />
          </button>
        </div>
        <div class="sheet-dialog-body">{children}</div>
      </div>
    </div>
  );
}
