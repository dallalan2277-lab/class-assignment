// SharedSheet.jsx — 반편성 공동 편집 표(기본 화면).
// 담임들이 같은 주소에 구글로 로그인해 같은 표를 보고 고친다. 저장·실시간 반영·재연결은 Firestore SDK(collab/backend.mjs)가 한다.
// 파일 올리기·내려받기·제출·수합 단추와 역할 선택 화면은 두지 않는다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { connectBackend, friendlyError } from '../../collab/backend.mjs';
import { FIELDS, FIELD_KEYS, GRADE_VALUES, parseCell, formatCell, sortStudents, groupByPrevClass } from '../../collab/cells.mjs';
import { Banner, ConfirmModal, SyncCloudBadge, GRADE_META } from '../components/common.jsx';
import '../styles/sheet.css';

const FLASH_MS = 4000;
const gradeClass = (g) => (g === null || g === undefined ? 'g-un' : GRADE_META[g]?.cls ?? 'g-0');
const gradeLabel = (g) => (g === null || g === undefined ? '아직 안 봄' : `${GRADE_META[g].num} ${GRADE_META[g].name}`);
const shortName = (email) => String(email ?? '').split('@')[0];

/** 화면 틀: 위쪽 고정 막대 + 본문. */
function Shell({ title, sub, right, children, wide = false }) {
  return (
    <div class="sheet-app">
      <header class="sheet-top">
        <div class="sheet-top-title">
          <h1>{title}</h1>
          {sub ? <p class="muted small">{sub}</p> : null}
        </div>
        <div class="sheet-top-right">{right}</div>
      </header>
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
  const [students, setStudents] = useState([]);
  const [members, setMembers] = useState([]);
  const [status, setStatus] = useState({ pending: 0, offline: false, fromCache: false, lastError: null });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const [loaded, setLoaded] = useState(false); // 서버에서 학생 명단을 한 번 받았는가
  const [askSignOut, setAskSignOut] = useState(false);
  const lastUser = useRef(undefined);

  useEffect(() => {
    if (!backend.configured) return undefined;
    const offA = backend.onAuth((u) => {
      const prev = lastUser.current;
      lastUser.current = u;
      // 로그인했던 계정이 로그아웃하거나 다른 계정으로 바뀌면(다른 탭에서 바뀐 것 포함) 화면을 통째로 새로 연다.
      // → 메모리에 남은 이전 계정의 학생 자료·입력 중이던 글자를 모두 버린다(다음 계정에게 보이지 않게).
      if (prev && (!u || u.email !== prev.email)) {
        setStudents([]); setMembers([]); setRoom(null); setUser(undefined);
        globalThis.location.reload();
        return;
      }
      setUser(u);
    });
    const offS = backend.onStatus(setStatus);
    return () => { offA(); offS(); };
  }, [backend]);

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
    setStudents([]); setMembers([]);
    if (!backend.configured || !user) { setRoom(null); return; }
    loadRoom();
  }, [backend, user?.email]);

  // 방에 들어가면 학생·담임 명단을 실시간 구독. 권한이 사라지면(명단에서 빠짐) 바로 표를 지운다.
  useEffect(() => {
    setLoaded(false);
    if (room?.status !== 'ok') return undefined;
    const lost = (e) => {
      setStudents([]); setMembers([]); setLoaded(false);
      setRoom(String(e?.code ?? '').endsWith('permission-denied') ? { status: 'forbidden' } : { status: 'error', message: friendlyError(e) });
    };
    const offS = backend.subscribeStudents(({ students: list }) => { setStudents(list); setLoaded(true); }, lost);
    const offM = backend.subscribeMembers(setMembers, lost);
    return () => { offS(); offM(); };
  }, [backend, room?.status]);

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

  const isOwner = room.room?.owner === user.email;
  const memberCount = members.length + 1;
  return (
    <Shell
      wide
      title={room.room?.title || '반편성 공동 편집 표'}
      sub={`학생 ${students.length}명 · 함께 고치는 선생님 ${memberCount}명${isOwner ? ' · 내가 담당자' : ''}`}
      right={<><SaveState status={status} />{account}</>}
    >
      {status.lastError ? <Banner kind="error" title="저장하지 못한 칸이 있습니다">{status.lastError}</Banner> : null}
      {actionError ? <Banner kind="error">{actionError}</Banner> : null}
      {isOwner ? (
        <OwnerTools backend={backend} members={members} count={students.length} busy={busy}
          run={async (fn) => { setBusy(true); setActionError(''); try { await fn(); } catch (e) { setActionError(friendlyError(e)); } finally { setBusy(false); } }} />
      ) : null}
      {loaded
        ? <Sheet backend={backend} students={students} members={members} me={user.email} owner={room.room?.owner} isOwner={isOwner} />
        : <p class="sheet-gate muted" data-screen="sheet-loading">학생 명단을 불러오는 중…</p>}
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

/** 담당자 도구: 담임 초대·학생 추가·가상 명단 채우기·모두 지우기. */
function OwnerTools({ backend, members, count, busy, run }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState(null); // 'fill' | 'clear1' | 'clear2'

  const invite = () => {
    const e = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { setErr('이메일 주소를 확인해 주세요(예: teacher@school.kr).'); return; }
    setErr('');
    run(async () => { await backend.addMember(e, name); setEmail(''); setName(''); });
  };
  const fill = () => run(() => backend.fillDemo());
  const siteUrl = `${globalThis.location?.origin ?? ''}${globalThis.location?.pathname ?? ''}`;
  const [copied, setCopied] = useState(false);
  const copyUrl = async () => {
    try { await globalThis.navigator.clipboard.writeText(siteUrl); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { /* 복사가 막힌 브라우저: 주소 칸을 눌러 직접 복사 */ }
  };

  return (
    <section class="sheet-tools" aria-label="담당자 도구">
      <div class="row">
        <button type="button" class="btn" aria-expanded={open} onClick={() => setOpen(!open)}>담임 초대 ({members.length}명)</button>
        <button type="button" class="btn" disabled={busy} onClick={() => run(() => backend.addStudent({}))}>학생 추가</button>
        <button type="button" class="btn" disabled={busy} onClick={() => (count > 0 ? setConfirm('fill') : fill())}>연습용 가상 명단 채우기</button>
        <button type="button" class="btn btn--danger row-end" disabled={busy || count === 0} onClick={() => setConfirm('clear1')}>모두 지우기</button>
      </div>
      {open ? (
        <div class="sheet-invite stack">
          <p class="small muted">초대한 이메일로 로그인한 선생님만 표를 보고 고칠 수 있습니다. 학생 추가·삭제와 초대는 담당자만 할 수 있습니다.</p>
          <p class="small" data-testid="invite-howto"><strong>초대 메일은 보내지지 않습니다.</strong> 이메일을 등록한 뒤 아래 주소를 메신저로 직접 알려 주세요. 그 선생님이 주소를 열고 등록한 구글 계정으로 로그인하면 바로 표가 보입니다.</p>
          <div class="row">
            <input class="input input--mid" readOnly value={siteUrl} aria-label="담임 선생님께 알려 줄 사이트 주소" onFocus={(e) => e.currentTarget.select()} data-testid="invite-url" />
            <button type="button" class="btn" onClick={copyUrl}>{copied ? '복사했습니다' : '주소 복사'}</button>
          </div>
          <div class="row">
            <input class="input input--mid" type="email" placeholder="담임 선생님 구글 이메일" aria-label="초대할 이메일" value={email}
              onInput={(e) => setEmail(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') invite(); }} data-testid="invite-email" />
            <input class="input input--mid" placeholder="이름(선택, 예: 2반 담임)" aria-label="초대할 선생님 이름" value={name} maxLength={50}
              onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') invite(); }} />
            <button type="button" class="btn btn--primary" disabled={busy} onClick={invite} data-testid="invite-add">초대하기</button>
          </div>
          {err ? <p class="field-error" role="alert">{err}</p> : null}
          {members.length ? (
            <ul class="sheet-members">
              {members.map((m) => (
                <li key={m.email} class="row" data-member={m.email}>
                  <span>{m.email}</span>{m.name ? <span class="muted small">{m.name}</span> : null}
                  <button type="button" class="btn btn--ghost row-end" disabled={busy} onClick={() => run(() => backend.removeMember(m.email))}>빼기</button>
                </li>
              ))}
            </ul>
          ) : <p class="small muted">아직 초대한 선생님이 없습니다.</p>}
        </div>
      ) : null}
      {confirm === 'fill' ? (
        <ConfirmModal title="가상 명단을 더 넣을까요?" confirmLabel="136명 더 넣기" onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); fill(); }}>
          <p>이미 학생 {count}명이 있습니다. 연습용 가상 학생 136명이 더 들어갑니다.</p>
        </ConfirmModal>
      ) : null}
      {confirm === 'clear1' ? (
        <ConfirmModal title="학생을 모두 지울까요?" danger confirmLabel="계속" onCancel={() => setConfirm(null)} onConfirm={() => setConfirm('clear2')}>
          <p>표의 학생 {count}명이 모든 선생님 화면에서 사라집니다.</p>
        </ConfirmModal>
      ) : null}
      {confirm === 'clear2' ? (
        <ConfirmModal title="정말 모두 지울까요? 되돌릴 수 없습니다" danger confirmLabel="모두 지우기" onCancel={() => setConfirm(null)}
          onConfirm={() => { setConfirm(null); run(() => backend.clearAll()); }}>
          <p>한 번 더 확인합니다. 지운 학생 정보는 되살릴 수 없습니다.</p>
        </ConfirmModal>
      ) : null}
    </section>
  );
}

/** 표 본체. 다른 사람이 고친 칸은 잠깐 강조하고 누가 고쳤는지 보여 준다. */
function Sheet({ backend, students, members, me, owner, isOwner }) {
  const [flashes, setFlashes] = useState({}); // "id:field" → { by, until }
  const [removing, setRemoving] = useState(null);
  const prevRef = useRef(null);
  const names = useMemo(() => {
    const m = new Map(members.map((x) => [x.email, x.name || shortName(x.email)]));
    if (owner) m.set(owner, m.get(owner) ?? `${shortName(owner)}(담당)`);
    return m;
  }, [members, owner]);
  const who = (email) => names.get(email) ?? shortName(email);

  useEffect(() => {
    const prev = prevRef.current;
    const next = new Map(students.map((s) => [s.id, s]));
    prevRef.current = next;
    if (!prev) return;
    const add = {};
    const until = Date.now() + FLASH_MS;
    for (const s of students) {
      const old = prev.get(s.id);
      if (!old || s._local || !s.updatedBy || s.updatedBy === me) continue;
      for (const k of FIELD_KEYS) if (old[k] !== s[k]) add[`${s.id}:${k}`] = { by: s.updatedBy, until };
    }
    if (Object.keys(add).length) setFlashes((f) => ({ ...f, ...add }));
  }, [students, me]);
  useEffect(() => {
    const keys = Object.keys(flashes);
    if (!keys.length) return undefined;
    const t = setTimeout(() => {
      const now = Date.now();
      setFlashes((f) => Object.fromEntries(Object.entries(f).filter(([, v]) => v.until > now)));
    }, 500);
    return () => clearTimeout(t);
  }, [flashes]);

  // 내가 칸에 글자를 넣는 동안에는 줄 순서를 그대로 둔다. 다른 선생님이 '이전 반'·'번호'를 바꿔 줄이 옮겨 가면
  // 입력 칸이 다시 만들어져 치던 글자가 사라지거나 반쯤 쓴 값이 저장되기 때문이다. 값은 계속 바뀌고, 입력이 끝나면 다시 정렬한다.
  const typing = useRef(new Set());
  const [frozen, setFrozen] = useState(false);
  const onTyping = useCallback((cellId, on) => {
    if (on) typing.current.add(cellId); else typing.current.delete(cellId);
    setFrozen(typing.current.size > 0);
  }, []);
  const orderRef = useRef(null); // 마지막으로 정렬해 그린 순서 [{ key, ids }]
  const groups = useMemo(() => {
    if (frozen && orderRef.current) {
      const byId = new Map(students.map((s) => [s.id, s]));
      const seen = new Set();
      const kept = orderRef.current
        .map((g) => ({ key: g.key, tkey: String(g.key), students: g.ids.filter((id) => byId.has(id)).map((id) => { seen.add(id); return byId.get(id); }) }))
        .filter((g) => g.students.length);
      const fresh = groupByPrevClass(sortStudents(students.filter((s) => !seen.has(s.id))));
      return [...kept, ...fresh.map((g) => ({ ...g, tkey: `new-${g.key}` }))];
    }
    const sorted = groupByPrevClass(sortStudents(students)).map((g) => ({ ...g, tkey: String(g.key) }));
    orderRef.current = sorted.map((g) => ({ key: g.key, ids: g.students.map((s) => s.id) }));
    return sorted;
  }, [students, frozen]);
  const cols = FIELDS.length + (isOwner ? 1 : 0);

  if (!students.length) {
    return (
      <section class="sheet-empty stack" data-screen="sheet" data-empty="true">
        <h2>아직 학생이 없습니다</h2>
        <p class="muted">{isOwner ? '위의 "학생 추가"로 한 명씩 넣거나, 연습용 가상 명단을 채워 써 보세요.' : '담당 선생님이 명단을 넣으면 여기에 바로 나타납니다.'}</p>
      </section>
    );
  }

  return (
    <section class="sheet-wrap" data-screen="sheet" aria-label="학생 표">
      <table class="sheet">
        <colgroup>
          {FIELDS.map((f) => <col key={f.key} class={`col-${f.key}`} />)}
          {isOwner ? <col class="col-del" /> : null}
        </colgroup>
        <thead>
          <tr>
            {FIELDS.map((f) => <th key={f.key} scope="col" title={f.hint} class={f.kind === 'int' || f.kind === 'number' ? 'num' : undefined}>{f.label}</th>)}
            {isOwner ? <th scope="col"><span class="sr-only">행 삭제</span></th> : null}
          </tr>
        </thead>
        {groups.map((g) => {
          const male = g.students.filter((s) => s.gender === '남').length;
          const female = g.students.filter((s) => s.gender === '여').length;
          return (
            <tbody key={g.tkey}>
              <tr class="sheet-group">
                <th colSpan={cols} scope="rowgroup">
                  {g.key == null ? '이전 반 미입력' : `${g.key}반`}
                  <span class="muted small"> · {g.students.length}명 (남 {male} · 여 {female})</span>
                </th>
              </tr>
              {g.students.map((s) => (
                <tr key={s.id} data-id={s.id}>
                  {FIELDS.map((f) => (
                    <Cell key={f.key} backend={backend} student={s} field={f} flash={flashes[`${s.id}:${f.key}`]} who={who} onTyping={onTyping} />
                  ))}
                  {isOwner ? (
                    <td class="cell-del">
                      <button type="button" class="btn btn--ghost sheet-del" aria-label={`${s.name || '이름 없는 학생'} 행 삭제`} onClick={() => setRemoving(s)}>삭제</button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          );
        })}
      </table>
      {removing ? (
        <ConfirmModal title="이 학생 행을 지울까요?" danger confirmLabel="지우기" onCancel={() => setRemoving(null)}
          onConfirm={() => { const id = removing.id; setRemoving(null); backend.deleteStudent(id).catch(() => {}); }}>
          <p>{removing.prevClass ?? '?'}반 {removing.number ?? '?'}번 {removing.name || '(이름 없음)'} 학생이 모든 선생님 화면에서 사라집니다.</p>
        </ConfirmModal>
      ) : null}
    </section>
  );
}

/** 칸 하나. 글자 칸은 Enter(아래)·Tab(오른쪽)·벗어남에서 저장, Esc 취소. 성별·등급은 고르는 즉시 저장. */
function Cell({ backend, student, field, flash, who, onTyping }) {
  const key = field.key;
  const value = student[key];
  const id = `${student.id}:${key}`;
  const [draft, setDraft] = useState(null); // null = 입력 중 아님
  const [error, setError] = useState('');
  const editing = useRef(false);
  const setEditing = (on) => { if (editing.current !== on) { editing.current = on; onTyping?.(id, on); } };
  useEffect(() => () => { if (editing.current) onTyping?.(id, false); }, []);
  const errId = `err-${student.id}-${key}`;
  const lastBy = student.updatedBy && student.updatedField === key ? `마지막 수정: ${who(student.updatedBy)}` : undefined;
  const cls = ['cell', `cell-${key}`, flash ? 'is-remote' : '', error ? 'is-error' : ''].filter(Boolean).join(' ');
  const tag = flash ? <span class="cell-by" data-testid="cell-by">{who(flash.by)}</span> : null;

  const save = (v) => {
    if (v === value) return;
    backend.updateCell(student.id, key, v).catch((e) => setError(friendlyError(e)));
  };

  if (field.kind === 'gender' || field.kind === 'grade') {
    const opts = field.kind === 'gender'
      ? [['', '—'], ['남', '남'], ['여', '여']]
      : [['', '아직 안 봄'], ...GRADE_VALUES.map((g) => [String(g), gradeLabel(g)])];
    const cur = value === null || value === undefined ? '' : String(value);
    return (
      <td class={cls} title={lastBy}>
        <select class={`sheet-select${field.kind === 'grade' ? ` sheet-grade ${gradeClass(value)}` : ''}`} value={cur}
          aria-label={`${student.name || '학생'} ${field.label}`} data-cell={id} data-col={key}
          onChange={(e) => {
            const p = parseCell(key, e.currentTarget.value);
            if (!p.ok) { setError(p.message); return; }
            setError(''); save(p.value);
          }}>
          {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {tag}
        {error ? <p class="cell-error" id={errId} role="alert">{error}</p> : null}
      </td>
    );
  }

  const shown = draft !== null ? draft : formatCell(key, value);
  /** 저장 시도. 잘못된 값이면 저장하지 않고 false. */
  const commit = (raw) => {
    if (!editing.current) return true;
    const p = parseCell(key, raw);
    if (!p.ok) { setError(p.message); return false; }
    setEditing(false);
    setError(''); setDraft(null);
    save(p.value);
    return true;
  };
  const cancel = () => { setEditing(false); setError(''); setDraft(null); };
  const moveDown = (el) => {
    const all = [...document.querySelectorAll(`[data-col="${key}"]`)];
    const next = all[all.indexOf(el) + 1];
    if (next) next.focus(); else el.blur();
  };

  return (
    <td class={cls} title={lastBy}>
      <input class="sheet-input" value={shown} data-cell={id} data-col={key}
        inputMode={field.kind === 'text' ? undefined : 'decimal'}
        aria-label={`${student.name || '학생'} ${field.label}`} aria-invalid={error ? 'true' : undefined} aria-describedby={error ? errId : undefined}
        onInput={(e) => { setEditing(true); setDraft(e.currentTarget.value); if (error) setError(''); }}
        onBlur={(e) => { commit(e.currentTarget.value); }}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return; // 한글 조합 중에는 건드리지 않는다
          if (e.key === 'Enter') { e.preventDefault(); if (commit(e.currentTarget.value)) moveDown(e.currentTarget); }
          else if (e.key === 'Tab') { if (!commit(e.currentTarget.value)) e.preventDefault(); }
          else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        }} />
      {tag}
      {error ? <p class="cell-error" id={errId} role="alert">{error}</p> : null}
    </td>
  );
}
