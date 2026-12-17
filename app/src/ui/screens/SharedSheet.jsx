// SharedSheet.jsx — 반편성 공동 편집 표(기본 화면).
// 담임들이 같은 주소에 구글로 로그인해 같은 표를 보고 고친다. 저장·실시간 반영·재연결은 Firestore SDK(collab/backend.mjs)가 한다.
// 화면은 탭 2개: "입력 표"(이전 반별 — 등급·관계·메모, ui/sheet/InputTab) / "새 반 보기"(새 반별 — 문제 점검·자동 편성·내보내기, ui/sheet/PlanTab).
// 구독(학생·관계·담임·방)은 여기 한 벌이고 두 탭이 함께 쓴다. 문제 목록·반별 숫자(analysis)도 여기서 한 번 계산한다.
// 엔진·xlsx·가져오기·내보내기 모듈은 쓸 때 import() 로 불러온다(처음 화면 묶음에 싣지 않음).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { connectBackend, friendlyError } from '../../collab/backend.mjs';
import { analyzeSheet } from '../../collab/analysis.mjs';
import { Banner, ConfirmModal, SlidingTabs, SyncCloudBadge, UndoToast } from '../components/common.jsx';
import { InputTab } from '../sheet/InputTab.jsx';
import { PlanTab } from '../sheet/PlanTab.jsx';
import { readMyClass, writeMyClass, useRemoteFlashes, useWho } from '../sheet/shared.jsx';
import '../styles/sheet.css';

const readTab = () => (globalThis.location?.hash === '#plan' ? 'plan' : 'input');

/** 화면 틀: 위쪽 고정 막대(+ 탭 줄) + 본문. 탭 줄은 머리 바로 아래에 붙어 스크롤해도 보인다. */
function Shell({ title, sub, right, tabs, children, wide = false }) {
  const app = useRef(null);
  const top = useRef(null);
  useLayoutEffect(() => {
    const el = top.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const set = () => app.current?.style.setProperty('--sheet-top-h', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div class="sheet-app" ref={app}>
      <header class="sheet-top" ref={top}>
        <div class="sheet-top-title">
          <h1>{title}</h1>
          {sub ? <p class="muted small">{sub}</p> : null}
        </div>
        <div class="sheet-top-right">{right}</div>
      </header>
      {tabs ? <nav class="sheet-tabs" aria-label="화면 고르기">{tabs}</nav> : null}
      <main class={wide ? 'sheet-main sheet-main--wide' : 'sheet-main'}>{children}</main>
    </div>
  );
}

function Account({ user, onSignOut }) {
  return (
    <div class="row sheet-account">
      <span class="small muted" data-testid="me">{user.email}</span>
      <button type="button" class="btn" onClick={onSignOut}>로그아웃</button>
    </div>
  );
}

function SaveState({ status }) {
  const offline = status.offline || (status.fromCache && status.everServer);
  // 우선순위: 연결 끊김 > 저장 중 > 저장 실패 > 저장됨. 실패가 남아 있으면 "저장됨"이라고 하지 않는다.
  const [kind, icon, label] = offline
    ? ['offline', 'offline', status.pending > 0
      ? '연결 끊김 — 이 창을 열어 두면 다시 연결될 때 저장합니다'
      : '연결 끊김 — 다시 연결되면 자동으로 저장합니다']
    : status.pending > 0 ? ['syncing', 'syncing', '저장 중…']
      : status.lastError ? ['error', 'offline', '저장하지 못한 칸이 있습니다'] : ['synced', 'synced', '저장됨'];
  return <SyncCloudBadge status={icon} label={label} data-save-state={kind} role="status" aria-live="polite" />;
}

export function SharedSheet() {
  const backend = useMemo(() => connectBackend(), []);
  const [user, setUser] = useState(undefined); // undefined = 확인 중, null = 로그인 전
  const [room, setRoom] = useState(null); // {status:'loading'|'none'|'ok'|'forbidden'|'error', room?, message?}
  const [roomDoc, setRoomDoc] = useState(null); // 방 문서 실시간 사본(제목·편성 설정)
  const [students, setStudents] = useState([]);
  const [relations, setRelations] = useState([]);
  const [members, setMembers] = useState([]);
  const [status, setStatus] = useState({ pending: 0, offline: false, fromCache: false, lastError: null });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const [loaded, setLoaded] = useState(false); // 서버에서 학생 명단을 한 번 받았는가
  const [askSignOut, setAskSignOut] = useState(false);
  const lastUser = useRef(undefined);

  // 탭(주소 #input / #plan 과 맞춤 — 새로고침·뒤로 가기 유지)과 두 탭이 함께 쓰는 보기 상태
  const [tab, setTabState] = useState(readTab);
  const [view, setViewState] = useState(() => ({ cls: readMyClass(), unseen: false }));
  const [importOpen, setImportOpen] = useState(false);
  const [jump, setJump] = useState(null); // { tab, ids } 다른 탭에서 "그 학생 줄로 가기"
  const [auto, setAuto] = useState({ running: null, result: null, applying: false, doneMsg: '', undo: null });

  const resetData = () => { setStudents([]); setRelations([]); setMembers([]); setRoomDoc(null); setLoaded(false); };

  useEffect(() => {
    if (!backend.configured) return undefined;
    const offA = backend.onAuth((u) => {
      const prev = lastUser.current;
      lastUser.current = u;
      // 로그인했던 계정이 로그아웃하거나 다른 계정으로 바뀌면(다른 탭에서 바뀐 것 포함) 화면을 통째로 새로 연다.
      // → 메모리에 남은 이전 계정의 학생 자료·입력 중이던 글자를 모두 버린다(다음 계정에게 보이지 않게).
      if (prev && (!u || u.email !== prev.email)) {
        resetData(); setRoom(null); setUser(undefined);
        globalThis.location.reload();
        return;
      }
      setUser(u);
    });
    const offS = backend.onStatus(setStatus);
    return () => { offA(); offS(); };
  }, [backend]);

  useEffect(() => {
    const on = () => setTabState(readTab());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // 아직 서버에 닿지 않은 수정이 있으면 창을 닫거나 떠날 때 브라우저가 한 번 물어본다.
  useEffect(() => {
    if (!(status.pending > 0)) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [status.pending > 0]);

  const loadRoom = async () => {
    setRoom({ status: 'loading' });
    try { setRoom(await backend.getRoom()); } catch (e) { setRoom({ status: 'error', message: friendlyError(e) }); }
  };
  useEffect(() => {
    resetData();
    if (!backend.configured || !user) { setRoom(null); return; }
    loadRoom();
  }, [backend, user?.email]);

  // 방에 들어가면 학생·관계·담임 명단·방 문서를 실시간 구독(두 탭이 함께 쓰는 한 벌). 권한이 사라지면(명단에서 빠짐) 바로 표를 지운다.
  useEffect(() => {
    setLoaded(false);
    if (room?.status !== 'ok') return undefined;
    const lost = (e) => {
      resetData();
      setRoom(String(e?.code ?? '').endsWith('permission-denied') ? { status: 'forbidden' } : { status: 'error', message: friendlyError(e) });
    };
    const offS = backend.subscribeStudents(({ students: list }) => { setStudents(list); setLoaded(true); }, lost);
    const offM = backend.subscribeMembers(setMembers, lost);
    const offR = backend.subscribeRelations(setRelations, lost);
    const offRoom = backend.subscribeRoom((d) => { if (d) setRoomDoc(d); }, lost);
    return () => { offS(); offM(); offR(); offRoom(); };
  }, [backend, room?.status]);

  const rawSettings = roomDoc?.settings ?? room?.room?.settings ?? null;
  const analysis = useMemo(() => analyzeSheet({ students, relations, settings: rawSettings }), [students, relations, rawSettings]);
  const me = user?.email ?? '';
  const owner = room?.room?.owner;
  const flashes = useRemoteFlashes(students, me);
  const who = useWho(members, owner);

  const setTab = useCallback((t) => {
    if (t === readTab() && t === tab) return;
    globalThis.location.hash = t; // hashchange 가 탭을 바꾼다(뒤로 가기로 돌아올 수 있음)
    setTabState(t);
  }, [tab]);
  const setView = useCallback((v) => {
    setViewState((cur) => { if (v.cls !== cur.cls) writeMyClass(v.cls); return v; });
  }, []);
  const goInput = useCallback(({ view: v, ids } = {}) => {
    if (v) setView(v);
    if (ids?.length) setJump({ tab: 'input', ids, n: Date.now() });
    setTab('input');
  }, [setTab, setView]);
  const openImport = useCallback(() => { setImportOpen(true); setTab('input'); }, [setTab]);
  const clearJump = useCallback(() => setJump(null), []);
  const doUndo = async (back) => {
    try {
      const n = await backend.applyNewClasses(back);
      setAuto((a) => ({ ...a, doneMsg: `되돌렸습니다. 학생 ${n}명의 새 반을 반영 전으로 돌려놓았습니다.` }));
    } catch (e) { setActionError(friendlyError(e)); }
  };

  if (!backend.configured) {
    return (
      <Shell title="반편성 공동 편집 표">
        <section class="sheet-gate stack" data-screen="not-connected">
          <h2>아직 공동 저장소가 연결되지 않았습니다</h2>
          <p>담당 선생님이 공동 저장소(Firebase) 연결을 마치면 이 주소에서 바로 함께 고칠 수 있습니다.</p>
          <p><a href="?classic">예전 반편성 화면 열기</a></p>
        </section>
      </Shell>
    );
  }

  // 저장이 덜 끝났으면 로그아웃 전에 한 번 묻는다(로그아웃하면 화면을 새로 열어 미전송 내용이 사라진다).
  const signOut = () => { if (status.pending > 0) setAskSignOut(true); else backend.signOut(); };
  const doSignIn = async () => {
    setActionError('');
    try { await backend.signIn(); } catch (e) { setActionError(friendlyError(e)); }
  };

  if (user === undefined || (user && (!room || room.status === 'loading'))) {
    return (
      <Shell title="반편성 공동 편집 표" right={user ? <Account user={user} onSignOut={signOut} /> : null}>
        <p class="sheet-gate muted" data-screen="loading">불러오는 중…</p>
      </Shell>
    );
  }

  if (!user) {
    return (
      <Shell title="반편성 공동 편집 표">
        <section class="sheet-gate stack" data-screen="signed-out">
          <h2>구글 계정으로 로그인해 주세요</h2>
          <p>담당 선생님이 초대한 구글 계정으로 로그인하면 학년 반편성 표를 함께 보고 고칠 수 있습니다.</p>
          <div><button type="button" class="btn btn--primary btn--lg" onClick={doSignIn}>구글 계정으로 로그인</button></div>
          {actionError ? <Banner kind="error">{actionError}</Banner> : null}
        </section>
      </Shell>
    );
  }

  const account = <Account user={user} onSignOut={signOut} />;

  if (room.status === 'none') {
    return <Shell title="반편성 공동 편집 표" right={account}><StartRoom backend={backend} onDone={loadRoom} /></Shell>;
  }

  if (room.status === 'forbidden') {
    return (
      <Shell title="반편성 공동 편집 표" right={account}>
        <section class="sheet-gate stack" data-screen="forbidden">
          <h2>아직 초대받지 않은 계정입니다</h2>
          <p>지금 로그인한 주소는 <strong data-testid="my-email">{user.email}</strong> 입니다.</p>
          <p>담당 선생님께 이 주소를 알려 주세요. 초대를 받은 뒤 이 화면을 새로 고치면 표가 열립니다.</p>
          <div class="row">
            <button type="button" class="btn" onClick={loadRoom}>다시 확인</button>
            <button type="button" class="btn btn--ghost" onClick={signOut}>다른 계정으로 로그인</button>
          </div>
        </section>
      </Shell>
    );
  }

  if (room.status === 'error') {
    return (
      <Shell title="반편성 공동 편집 표" right={account}>
        <section class="sheet-gate stack" data-screen="error">
          <Banner kind="error" title="표를 열지 못했습니다">{room.message}</Banner>
          <div><button type="button" class="btn" onClick={loadRoom}>다시 시도</button></div>
        </section>
      </Shell>
    );
  }

  const isOwner = owner === user.email;
  const memberCount = members.length + 1;
  const run = async (fn) => { setBusy(true); setActionError(''); try { await fn(); } catch (e) { setActionError(friendlyError(e)); } finally { setBusy(false); } };
  const hard = analysis.plan.problems.hard.length;
  const tabs = (
    <SlidingTabs aria-label="화면" value={tab} onChange={setTab} options={[
      { value: 'input', label: '입력 표', id: 'tab-input', 'aria-controls': 'panel-input' },
      {
        value: 'plan', id: 'tab-plan', 'aria-controls': 'panel-plan',
        'aria-label': hard ? `새 반 보기, 꼭 고칠 문제 ${hard}건` : '새 반 보기',
        label: <>새 반 보기{hard ? <span class="badge badge--err tab-count" data-testid="tab-problems" aria-hidden="true">문제 {hard}</span> : null}</>,
      },
    ]} />
  );
  const common = { backend, students, relations, analysis, rawSettings, isOwner, me, who, flashes, view, setView, jump, clearJump };
  return (
    <Shell
      wide
      title={roomDoc?.title || room.room?.title || '반편성 공동 편집 표'}
      sub={`학생 ${students.length}명 · 함께 고치는 선생님 ${memberCount}명${isOwner ? ' · 내가 담당자' : ''}`}
      right={<><SaveState status={status} />{account}</>}
      tabs={tabs}
    >
      {status.lastError ? <Banner kind="error" title="저장하지 못한 칸이 있습니다">{status.lastError}</Banner> : null}
      {actionError ? <Banner kind="error">{actionError}</Banner> : null}
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} class="sheet-panel">
        {!loaded ? <p class="sheet-gate muted" data-screen="sheet-loading">학생 명단을 불러오는 중…</p>
          : tab === 'plan'
            ? <PlanTab {...common} goInput={goInput} openImport={openImport} offline={status.offline} auto={auto} setAuto={setAuto} />
            : <InputTab {...common} members={members} importOpen={importOpen} setImportOpen={setImportOpen} busy={busy} run={run} />}
      </div>
      {auto.undo ? (
        <UndoToast message={`새 반 ${auto.undo.n}명을 반영했습니다`} durationMs={15000}
          onUndo={() => doUndo(auto.undo.back)} onClose={() => setAuto((a) => ({ ...a, undo: null }))} />
      ) : null}
      {askSignOut ? (
        <ConfirmModal title="아직 저장되지 않은 내용이 있습니다" danger confirmLabel="저장하지 않고 로그아웃" cancelLabel="돌아가기"
          onCancel={() => setAskSignOut(false)} onConfirm={() => { setAskSignOut(false); backend.signOut(); }}>
          <p>인터넷이 끊겨 서버에 보내지 못한 수정이 있습니다. 지금 로그아웃하면 그 내용은 사라집니다. 연결이 돌아와 "저장됨"이 보일 때까지 이 창을 열어 두는 것이 안전합니다.</p>
        </ConfirmModal>
      ) : null}
    </Shell>
  );
}

function StartRoom({ backend, onDone }) {
  const [title, setTitle] = useState('1학년 반편성');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const start = async () => {
    const t = title.trim();
    if (!t) { setErr('표 이름을 넣어 주세요.'); return; }
    setBusy(true); setErr('');
    try { await backend.createRoom(t); await onDone(); } catch (e) { setErr(friendlyError(e)); setBusy(false); }
  };
  return (
    <section class="sheet-gate stack" data-screen="no-room">
      <h2>이 학년 반편성 시작하기</h2>
      <p>아직 만들어진 표가 없습니다. <strong>학년 반편성 담당 선생님만</strong> 시작해 주세요. 시작한 사람이 담당자가 되고, 담임 선생님들을 이메일로 초대할 수 있습니다.</p>
      <p class="muted small">담임 선생님은 담당 선생님이 표를 만들고 초대한 뒤에 다시 들어와 주세요.</p>
      <label class="field">
        <span>표 이름</span>
        <input class="input input--mid" value={title} maxLength={100} onInput={(e) => setTitle(e.currentTarget.value)} />
      </label>
      <div><button type="button" class="btn btn--primary btn--lg" onClick={start} disabled={busy}>이 학년 반편성 시작하기</button></div>
      {err ? <Banner kind="error">{err}</Banner> : null}
    </section>
  );
}
