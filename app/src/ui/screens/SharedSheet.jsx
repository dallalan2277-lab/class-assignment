// SharedSheet.jsx — 반편성 공동 편집 표(기본 화면).
// 담임들이 같은 주소에 구글로 로그인해 같은 표를 보고 고친다. 저장·실시간 반영·재연결은 Firestore SDK(collab/backend.mjs)가 한다.
// 화면 틀(ui/sheet/shell.jsx): 한 줄 머리(AppHeader: 방 제목·주 탭·저장 상태·최근 수정·담당자 도구·계정) + 연습 자료 띠 + 본문.
// 주 탭 2개: "학생 입력"(이전 반별 — 등급·관계·메모, ui/sheet/InputTab) / "반편성 결과"(새 반별 — 점검·자동 편성·내보내기, ui/sheet/PlanTab).
// 구독(학생·관계·담임·방)은 여기 한 벌이고 두 탭이 함께 쓴다. 문제 목록·반별 숫자(analysis)도 여기서 한 번 계산한다.
// 되돌리기 알림(토스트)은 여기 한 곳에서 한 번에 하나만 띄운다(입력 탭의 '0 일반' 되돌리기, 반편성 탭의 이동·자동 반영 되돌리기).
// 엔진·xlsx·가져오기·내보내기 모듈은 쓸 때 import() 로 불러온다(처음 화면 묶음에 싣지 않음).
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { connectBackend, friendlyError } from '../../collab/backend.mjs';
import { analyzeSheet } from '../../collab/analysis.mjs';
import { practiceSummary, recentEditors } from '../../collab/derived.mjs';
import { previewUndo } from '../../collab/swapPreview.mjs';
import { Banner, ConfirmModal, Icon, UndoToast } from '../components/common.jsx';
import { InputTab } from '../sheet/InputTab.jsx';
import { PlanTab } from '../sheet/PlanTab.jsx';
import { AppHeader, PracticeStrip } from '../sheet/shell.jsx';
import { readMyClass, writeMyClass, useRemoteFlashes, useWho } from '../sheet/shared.jsx';
import '../styles/sheet.css';

const APP_TITLE = '반편성 공동 편집 표';
const readTab = () => (globalThis.location?.hash === '#plan' ? 'plan' : 'input');
const UNDO_MS = 15000;
const NOTICE_MS = 8000;
let toastSeq = 0;

/** 로그인 전·불러오는 중·권한 없음 같은 안내 화면의 틀: 같은 머리(탭 없이) + 가운데 안내. */
function Gate({ user, onSignOut, children }) {
  return (
    <div class="sheet-app">
      <AppHeader title={APP_TITLE} showNav={false} user={user ?? null} onSignOut={onSignOut} />
      <main class="sheet-main">{children}</main>
    </div>
  );
}

/** 되돌리기 단추가 없는 알림(결과 안내). 되돌리기 알림과 같은 자리·모양을 쓴다. 마우스를 올리거나 초점이 있으면 멈춘다. */
function NoticeToast({ message, durationMs = NOTICE_MS, onClose }) {
  const [paused, setPaused] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (paused) return undefined;
    const t = setTimeout(() => close.current?.(), durationMs);
    return () => clearTimeout(t);
  }, [paused, durationMs]);
  return (
    <div class="undo-toast no-print" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      onFocusIn={() => setPaused(true)} onFocusOut={(e) => setPaused(e.currentTarget.contains(e.relatedTarget))}>
      <span role="status">{message}</span>
      <button type="button" class="btn btn--ghost" aria-label="닫기" onClick={() => onClose?.()}><Icon name="close" /></button>
    </div>
  );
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
  // 학생 상세 패널의 메모가 아직 서버에 닿지 않았는가(멈추기 전·저장 실패·다른 선생님과 충돌해 멈춤)
  const [draftUnsaved, setDraftUnsaved] = useState(false);
  const lastUser = useRef(undefined);

  // 탭(주소 #input / #plan 과 맞춤 — 새로고침·뒤로 가기 유지)과 두 탭이 함께 쓰는 보기 상태
  const [tab, setTabState] = useState(readTab);
  const [view, setViewState] = useState(() => ({ cls: readMyClass(), unseen: false }));
  const [importOpen, setImportOpen] = useState(false);
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [selectedId, setSelectedId] = useState(null); // 두 탭이 함께 쓰는 "고른 학생"
  const [jump, setJump] = useState(null); // { tab, ids } 다른 탭에서 "그 학생 줄로 가기"
  const [auto, setAuto] = useState({
    running: null, result: null, applying: false, doneMsg: '', undo: null,
    resizeLevel: 'compromise', emphasis: {}, resizeHistory: null,
  });

  // 알림(토스트): 한 번에 하나. { key, message, undoAction?, durationMs? }. 자동 반영 되돌리기(auto.undo)가 있으면 그것이 먼저.
  const [toast, setToast] = useState(null);
  const [autoToastKey, setAutoToastKey] = useState(0);
  // 자동 반영 되돌리기에서 그사이 다른 선생님이 고친 학생이 있을 때: { rest, skipped, missing, done, by }
  const [undoAsk, setUndoAsk] = useState(null);
  const [undoing, setUndoing] = useState(false);
  const undoBase = useRef(null); // 옛 모양({ back, n }) 되돌리기용: 반영 직후 표의 새 반
  const studentsRef = useRef(students);
  studentsRef.current = students;
  const sheetRef = useRef(null); // 되돌리기 점검에 쓸 최신 관계·설정·분석(알림이 뜬 뒤에 바뀌었을 수 있음)

  // "최근 수정" 칩이 10분이 지나면 저절로 빠지도록 1분마다 다시 센다
  const [minute, setMinute] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setMinute((n) => n + 1), 60000);
    return () => clearInterval(t);
  }, []);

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

  // 아직 서버에 닿지 않은 수정(보내는 중인 칸, 저장하지 않은 메모 초안)이 있으면 창을 닫거나 떠날 때 브라우저가 한 번 물어본다.
  const unsavedAny = status.pending > 0 || draftUnsaved;
  useEffect(() => {
    if (!unsavedAny) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsavedAny]);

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
  sheetRef.current = { relations, rawSettings, analysis };
  const me = user?.email ?? '';
  const owner = room?.room?.owner;
  const flashes = useRemoteFlashes(students, me);
  const who = useWho(members, owner);
  const practice = useMemo(() => practiceSummary(students), [students]);
  const recent = useMemo(() => recentEditors(students, { me, who }), [students, me, who, minute]);

  const setTab = useCallback((t) => {
    if (t === readTab() && t === tab) return;
    globalThis.location.hash = t; // hashchange 가 탭을 바꾼다(뒤로 가기로 돌아올 수 있음)
    setTabState(t);
  }, [tab]);
  // 담당자 도구 서랍은 학생 입력 탭에 붙어 있다. 다른 탭으로 가면 닫아 둔다(돌아왔을 때 저절로 열리지 않게).
  useEffect(() => { if (tab !== 'input') setOwnerOpen(false); }, [tab]);
  const setView = useCallback((v) => {
    setViewState((cur) => { if (v.cls !== cur.cls) writeMyClass(v.cls); return v; });
  }, []);
  const goInput = useCallback(({ view: v, ids } = {}) => {
    if (v) setView(v);
    if (ids?.length) setJump({ tab: 'input', ids, n: Date.now() });
    setTab('input');
  }, [setTab, setView]);
  const openImport = useCallback(() => { setOwnerOpen(false); setImportOpen(true); setTab('input'); }, [setTab]);
  const openOwner = useCallback(() => { if (tab !== 'input') setTab('input'); setOwnerOpen(true); }, [tab, setTab]);
  const clearJump = useCallback(() => setJump(null), []);

  // ── 알림(토스트) ──
  /** 두 탭이 함께 쓰는 알림. { message, undoAction?(또는 onUndo), durationMs? }. 새 알림이 오면 앞의 알림(자동 반영 되돌리기 포함)을 바꾼다. */
  const onToast = useCallback((t) => {
    if (!t?.message) return;
    setToast({ ...t, key: ++toastSeq });
    setAuto((a) => (a.undo ? { ...a, undo: null } : a));
  }, []);
  const closeToast = (key) => setToast((cur) => (cur && cur.key === key ? null : cur));
  // 자동 반영 되돌리기가 생기면: 다른 알림은 내리고(한 번에 하나), 옛 모양이면 반영 직후의 새 반을 기억해 둔다.
  useEffect(() => {
    const u = auto.undo;
    if (!u) return;
    setToast(null);
    setAutoToastKey((k) => k + 1);
    if (!(Array.isArray(u.moves) && u.moves.length)) {
      const now = new Map(studentsRef.current.map((s) => [s.id, s.newClass ?? null]));
      undoBase.current = { undo: u, from: new Map(Object.keys(u.back ?? {}).filter((id) => now.has(id)).map((id) => [id, now.get(id)])) };
    }
  }, [auto.undo]);

  // ── 자동 반영 되돌리기(공동 편집에 안전하게) ──
  /** 되돌릴 이동 목록: 각 학생이 "지금 있어야 할 반(from)"에 그대로 있을 때만 "반영 전 반(to)"으로 돌린다. */
  const undoMovesOf = (u) => {
    if (Array.isArray(u?.moves) && u.moves.length) {
      return u.moves.map((m) => ({ studentId: m.studentId, from: m.to ?? null, to: m.from ?? null })).filter((m) => m.from !== m.to);
    }
    // 옛 모양 { back, n }: 반영 직후 표에서 기억해 둔 새 반을 "지금 있어야 할 반"으로 본다(기억이 없으면 지금 표의 값).
    const base = undoBase.current?.undo === u ? undoBase.current.from : null;
    const now = new Map(studentsRef.current.map((s) => [s.id, s.newClass ?? null]));
    return Object.entries(u?.back ?? {})
      .map(([studentId, to]) => ({ studentId, from: base?.has(studentId) ? base.get(studentId) : (now.has(studentId) ? now.get(studentId) : null), to: to ?? null }))
      .filter((m) => m.from !== m.to);
  };
  /**
   * 되돌리기 전에 최신 표로 다시 계산해, 되돌리면 새로 생기는 꼭 고칠 문제(반영 전에도 없던 것)가 있는지 본다.
   * 반영 전에 원래 있던 문제(hardKeysBefore)로 돌아가는 것은 되돌리기의 뜻 그대로이므로 막지 않는다.
   * hardKeysBefore 가 없는 옛 모양 기록은 비교할 기준이 없어 이 점검을 건너뛴다.
   */
  const undoBlockReason = (moves, hardKeysBefore) => {
    if (!Array.isArray(hardKeysBefore)) return '';
    const { relations: rels, rawSettings: cfg, analysis: before } = sheetRef.current ?? {};
    const check = previewUndo({ students: studentsRef.current, relations: rels ?? [], settings: cfg ?? null, undoMoves: moves, hardKeysBefore, before });
    if (check.ok) return '';
    const list = [...(check.hard?.introduced ?? []), ...(check.hard?.worsened ?? [])].map((p) => p.text).filter(Boolean);
    return list.length ? list.join(' ') : '새 반 조건을 다시 확인해 주세요.';
  };
  /**
   * @param moves 되돌릴 이동
   * @param doneIds 앞선 시도에서 이미 되돌린 학생(다시 쓰지 않는다)
   * @param hardKeysBefore 반영 전에 원래 있던 꼭 고칠 문제(되돌려도 막지 않음)
   */
  const runUndo = async (moves, { doneIds = [], hardKeysBefore } = {}) => {
    setUndoAsk(null); setActionError('');
    const doneBefore = new Set(doneIds);
    const todo = moves.filter((m) => !doneBefore.has(m.studentId));
    if (!todo.length) {
      setAuto((a) => ({ ...a, undo: null, doneMsg: doneBefore.size ? `되돌릴 학생이 더 없습니다. (이미 ${doneBefore.size}명은 되돌렸습니다.)` : '되돌릴 학생이 없습니다. 새 반이 이미 반영 전과 같습니다.' }));
      return;
    }
    const blocked = undoBlockReason(todo, hardKeysBefore);
    if (blocked) {
      setAuto((a) => ({ ...a, undo: null }));
      setActionError(`되돌리지 않았습니다. 지금 표에서 되돌리면 반영 전에도 없던 꼭 고칠 문제가 새로 생깁니다: ${blocked}${doneBefore.size ? ` (이미 ${doneBefore.size}명은 되돌렸습니다.)` : ''} 반편성 결과 탭에서 직접 확인해 주세요.`);
      return;
    }
    setUndoing(true);
    let res;
    try { res = await backend.applyMovesChecked(todo); } catch (e) { setActionError(friendlyError(e)); return; } finally { setUndoing(false); }
    if (res?.ok) {
      const total = doneBefore.size + (res.count ?? todo.length);
      const msg = `되돌렸습니다. 학생 ${total}명의 새 반을 반영 전으로 돌려놓았습니다.`;
      setAuto((a) => ({ ...a, undo: null, doneMsg: msg }));
      setToast({ key: ++toastSeq, message: msg });
      return;
    }
    // 그사이 다른 선생님이 고친 학생이 있다: 그 묶음은 아무것도 쓰지 않았다. 덮어쓰지 않고, 나머지만 되돌릴지 묻는다.
    const conflicts = res?.conflicts ?? [];
    const bad = new Set(conflicts.map((c) => c.studentId));
    const now = new Map(studentsRef.current.map((s) => [s.id, s]));
    // 앞 묶음에서 이번에 되돌린 학생(400명이 넘을 때만): 묶음은 순서대로 쓰므로 앞에서부터 count 명이다
    const doneNow = todo.slice(0, res?.count ?? 0).map((m) => m.studentId);
    const allDone = [...doneBefore, ...doneNow];
    const doneSet = new Set(allDone);
    const rest = todo.filter((m) => !doneSet.has(m.studentId) && !bad.has(m.studentId) && now.has(m.studentId) && (now.get(m.studentId).newClass ?? null) === (m.from ?? null));
    const missing = new Set([...conflicts.filter((c) => c.missing).map((c) => c.studentId), ...todo.filter((m) => !now.has(m.studentId)).map((m) => m.studentId)]).size;
    const skipped = Math.max(todo.length - doneNow.length - rest.length, conflicts.length);
    const by = [...new Set(conflicts.map((c) => c.by).filter((e) => e && e !== me))].map((e) => who(e));
    setAuto((a) => ({ ...a, undo: null }));
    if (!rest.length) {
      setActionError(`되돌리지 않았습니다. 반영한 뒤 그사이 다른 선생님이 학생 ${skipped}명의 새 반을 고쳐서, 그 수정을 덮어쓰지 않았습니다.${allDone.length ? ` (이미 ${allDone.length}명은 되돌렸습니다.)` : ''} 반편성 결과 탭에서 직접 확인해 주세요.`);
      return;
    }
    setUndoAsk({ rest, skipped, missing, done: allDone.length, doneIds: allDone, hardKeysBefore, by });
  };
  const doUndo = (u) => { if (!u || undoing) return; runUndo(undoMovesOf(u), { hardKeysBefore: u.hardKeysBefore }); };

  if (!backend.configured) {
    return (
      <Gate>
        <section class="sheet-gate stack" data-screen="not-connected">
          <h2>아직 공동 저장소가 연결되지 않았습니다</h2>
          <p>담당 선생님이 공동 저장소(Firebase) 연결을 마치면 이 주소에서 바로 함께 고칠 수 있습니다.</p>
          <p><a href="?classic">예전 반편성 화면 열기</a></p>
        </section>
      </Gate>
    );
  }

  // 저장이 덜 끝났으면 로그아웃 전에 한 번 묻는다(로그아웃하면 화면을 새로 열어 미전송 내용이 사라진다).
  const signOut = () => { if (status.pending > 0 || draftUnsaved) setAskSignOut(true); else backend.signOut(); };
  const doSignIn = async () => {
    setActionError('');
    try { await backend.signIn(); } catch (e) { setActionError(friendlyError(e)); }
  };
  const signOutModal = askSignOut ? (
    <ConfirmModal title="아직 저장되지 않은 내용이 있습니다" danger confirmLabel="저장하지 않고 로그아웃" cancelLabel="돌아가기"
      onCancel={() => setAskSignOut(false)} onConfirm={() => { setAskSignOut(false); backend.signOut(); }}>
      {status.pending > 0 ? <p>인터넷이 끊겨 서버에 보내지 못한 수정이 있습니다. 지금 로그아웃하면 그 내용은 사라집니다. 연결이 돌아와 "저장됨"이 보일 때까지 이 창을 열어 두는 것이 안전합니다.</p> : null}
      {draftUnsaved ? <p>학생 상세 패널에 아직 저장하지 않은 메모가 있습니다(저장 전·저장 실패·다른 선생님 수정과 부딪혀 멈춤). 지금 로그아웃하면 그 글은 사라집니다. [돌아가기]를 누르고 메모 아래 안내를 확인해 주세요.</p> : null}
    </ConfirmModal>
  ) : null;

  if (user === undefined || (user && (!room || room.status === 'loading'))) {
    return (
      <Gate user={user} onSignOut={signOut}>
        <p class="sheet-gate muted" data-screen="loading">불러오는 중…</p>
        {signOutModal}
      </Gate>
    );
  }

  if (!user) {
    return (
      <Gate>
        <section class="sheet-gate stack" data-screen="signed-out">
          <h2>구글 계정으로 로그인해 주세요</h2>
          <p>담당 선생님이 초대한 구글 계정으로 로그인하면 학년 반편성 표를 함께 보고 고칠 수 있습니다.</p>
          <div><button type="button" class="btn btn--primary btn--lg" onClick={doSignIn}>구글 계정으로 로그인</button></div>
          {actionError ? <Banner kind="error">{actionError}</Banner> : null}
        </section>
      </Gate>
    );
  }

  if (room.status === 'none') {
    return <Gate user={user} onSignOut={signOut}><StartRoom backend={backend} onDone={loadRoom} />{signOutModal}</Gate>;
  }

  if (room.status === 'forbidden') {
    return (
      <Gate user={user} onSignOut={signOut}>
        <section class="sheet-gate stack" data-screen="forbidden">
          <h2>아직 초대받지 않은 계정입니다</h2>
          <p>지금 로그인한 주소는 <strong data-testid="my-email">{user.email}</strong> 입니다.</p>
          <p>담당 선생님께 이 주소를 알려 주세요. 초대를 받은 뒤 이 화면을 새로 고치면 표가 열립니다.</p>
          <p class="muted small">조금 전까지 표를 보고 있었다면, 담당 선생님 명단에서 빠졌거나 방이 지워졌을 수 있습니다. 담당 선생님께 확인해 주세요.</p>
          <div class="row">
            <button type="button" class="btn" onClick={loadRoom}>다시 확인</button>
            <button type="button" class="btn btn--ghost" onClick={signOut}>다른 계정으로 로그인</button>
          </div>
        </section>
        {signOutModal}
      </Gate>
    );
  }

  if (room.status === 'error') {
    return (
      <Gate user={user} onSignOut={signOut}>
        <section class="sheet-gate stack" data-screen="error">
          <Banner kind="error" title="표를 열지 못했습니다">{room.message}</Banner>
          <div><button type="button" class="btn" onClick={loadRoom}>다시 시도</button></div>
        </section>
        {signOutModal}
      </Gate>
    );
  }

  const isOwner = owner === user.email;
  const memberCount = members.length + 1;
  const offline = !!status.offline;
  const run = async (fn) => { setBusy(true); setActionError(''); try { await fn(); } catch (e) { setActionError(friendlyError(e)); } finally { setBusy(false); } };
  const hard = analysis.plan.problems.hard.length;
  const common = {
    backend, students, relations, analysis, rawSettings, isOwner, me, who, flashes, view, setView, jump, clearJump,
    selectedId, setSelectedId, practice, offline,
  };

  // 알림 한 개: 자동 반영 되돌리기 > 다른 알림(되돌리기 있음/없음)
  let toastEl = null;
  if (auto.undo) {
    const u = auto.undo;
    toastEl = (
      <UndoToast key={`auto-${autoToastKey}`} message={`새 반 ${u.n ?? undoMovesOf(u).length}명을 반영했습니다`} durationMs={UNDO_MS}
        onUndo={() => doUndo(u)} onClose={() => setAuto((a) => (a.undo === u ? { ...a, undo: null } : a))} />
    );
  } else if (toast) {
    const t = toast;
    const undoFn = t.undoAction ?? t.onUndo;
    toastEl = undoFn ? (
      <UndoToast key={t.key} message={t.message} durationMs={t.durationMs ?? UNDO_MS}
        onUndo={() => { Promise.resolve().then(undoFn).catch((e) => setActionError(friendlyError(e))); }}
        onClose={() => closeToast(t.key)} />
    ) : (
      <NoticeToast key={t.key} message={t.message} durationMs={t.durationMs ?? NOTICE_MS} onClose={() => closeToast(t.key)} />
    );
  }

  return (
    <div class="sheet-app">
      <AppHeader
        title={roomDoc?.title || room.room?.title || APP_TITLE}
        tab={tab} onTab={setTab} hardCount={hard}
        status={status} recent={recent} isOwner={isOwner} user={user} memberCount={memberCount}
        onOpenOwner={openOwner} onSignOut={signOut} showNav ownerOpen={ownerOpen}
      />
      <PracticeStrip practice={practice} isOwner={isOwner} />
      <main class="sheet-main sheet-main--wide">
        {status.lastError ? <Banner kind="error" title="저장하지 못한 칸이 있습니다">{status.lastError}</Banner> : null}
        {actionError ? (
          <Banner kind="error">
            <span class="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'nowrap' }}>
              <span>{actionError}</span>
              <button type="button" class="btn btn--ghost" aria-label="오류 알림 닫기" onClick={() => setActionError('')}><Icon name="close" size={18} /></button>
            </span>
          </Banner>
        ) : null}
        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} class="sheet-panel">
          {!loaded ? <p class="sheet-gate muted" data-screen="sheet-loading">학생 명단을 불러오는 중…</p>
            : tab === 'plan'
              ? <PlanTab {...common} goInput={goInput} openImport={openImport} auto={auto} setAuto={setAuto} onToast={onToast} />
              : <InputTab {...common} members={members} importOpen={importOpen} setImportOpen={setImportOpen}
                  ownerOpen={ownerOpen} setOwnerOpen={setOwnerOpen} busy={busy} run={run} onToast={onToast} onUnsavedDraft={setDraftUnsaved} />}
        </div>
      </main>
      {toastEl}
      {undoAsk ? (
        <ConfirmModal title="그사이 다른 선생님이 고친 학생이 있습니다" confirmLabel={`나머지 ${undoAsk.rest.length}명만 되돌리기`} cancelLabel="되돌리지 않기"
          disabled={undoing} onCancel={() => setUndoAsk(null)}
          onConfirm={() => runUndo(undoAsk.rest, { doneIds: undoAsk.doneIds, hardKeysBefore: undoAsk.hardKeysBefore })}>
          <p>자동 편성을 반영한 뒤 다른 선생님{undoAsk.by.length ? `(${undoAsk.by.join(', ')})` : ''}이 일부 학생의 새 반을 다시 고쳤습니다.
            그사이 다른 선생님이 고친 학생 {undoAsk.skipped}명은 건드리지 않았습니다.</p>
          {undoAsk.missing ? <p class="small muted">그중 {undoAsk.missing}명은 표에서 지워진 학생입니다.</p> : null}
          {undoAsk.done ? <p class="small muted">앞서 {undoAsk.done}명은 이미 반영 전으로 되돌렸습니다.</p> : null}
          <p>나머지 {undoAsk.rest.length}명만 반영 전 새 반으로 되돌릴 수 있습니다. 다른 선생님이 고친 학생은 그대로 둡니다.</p>
        </ConfirmModal>
      ) : null}
      {signOutModal}
    </div>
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
