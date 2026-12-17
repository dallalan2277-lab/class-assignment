// SLiveView — 담임 선생님이 링크(#live=…)로 여는 보기 전용 현황판.
// 암호를 한 번 넣으면 이 기기에 기억해 두고, 몇 초마다 저장소에 물어 바뀐 내용을 받아 온다(새로고침해도 그대로 보인다).
// App 이 key={boardId} 로 띄우므로, 링크의 저장소가 바뀌면 이 화면은 처음부터 다시 시작한다.
import { useEffect, useRef, useState } from 'preact/hooks';
import { readBoard, changedKeys } from '../../core/liveboard/snapshot.mjs';
import { fetchBoard, boardKeyOf, BOARD_ERRORS } from '../../transport/liveBoard.mjs';
import { LiveBoardView } from '../components/LiveBoardView.jsx';
import { Banner, SyncCloudBadge, SecretField, fmtTime } from '../components/common.jsx';
import '../styles/liveboard.css';

export const LIVE_POLL_MS = 4000;
export const LIVE_PASSWORD_MIN = 6;

const keySlot = (id) => `ca.live.key.${id}`;
const loadKey = (id) => { try { return localStorage.getItem(keySlot(id)) ?? ''; } catch { return ''; } };
const saveKey = (id, key) => { try { if (key) localStorage.setItem(keySlot(id), key); else localStorage.removeItem(keySlot(id)); } catch { /* 기억하지 못해도 보는 데는 지장 없다 */ } };

const EMPTY_VIEW = Object.freeze({ board: null, empty: false, broken: false, fresh: new Map(), freshAt: null });

function Gate({ wrong, onSubmit }) {
  const [pw, setPw] = useState('');
  const ok = pw.length >= LIVE_PASSWORD_MIN;
  return (
    <section class="panel live-gate" aria-labelledby="live-gate-title">
      <h2 id="live-gate-title">현황판 암호를 넣어 주세요</h2>
      <p class="muted">담당 선생님이 알려 준 암호입니다. 한 번 넣으면 이 기기에서는 다시 묻지 않습니다.</p>
      <SecretField
        label="현황판 암호" value={pw} onInput={setPw} minLength={LIVE_PASSWORD_MIN} narrow
        error={wrong && !pw ? '암호가 맞지 않습니다. 다시 넣어 주세요.' : undefined} onEnter={() => { if (ok) onSubmit(pw); }}
      />
      <div class="row">
        <button type="button" class="btn btn--primary" disabled={!ok} onClick={() => onSubmit(pw)}>현황판 보기</button>
      </div>
    </section>
  );
}

export function SLiveView({ boardId }) {
  const [key, setKey] = useState(() => loadKey(boardId));
  const [wrong, setWrong] = useState(false);
  const [view, setView] = useState(EMPTY_VIEW);
  const [net, setNet] = useState({ ok: true });
  const live = useRef({ rev: '', board: null });

  useEffect(() => { document.title = '반편성 실시간 현황판'; }, []);

  useEffect(() => {
    if (!key) return undefined;
    let stop = false;
    let running = false;
    live.current = { rev: '', board: null };

    const tick = async () => {
      if (stop || running) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      running = true;
      try {
        const r = await fetchBoard(boardId, key, live.current.rev);
        if (stop) return;
        setWrong(false);
        setNet({ ok: true });
        if (r.empty) {
          live.current = { rev: '', board: null };
          setView({ ...EMPTY_VIEW, empty: true });
        } else if (!r.same) {
          const next = readBoard(r.board);
          const prev = live.current.board;
          // 읽을 수 없는 자료여도 판 번호는 기억해, 같은 자료를 몇 초마다 다시 받지 않는다.
          live.current = { rev: r.rev, board: next };
          if (!next) {
            setView({ ...EMPTY_VIEW, broken: true });
          } else {
            const keys = changedKeys(prev, next);
            const before = new Map((prev?.students ?? []).map((s) => [s.key, s.now]));
            setView((v) => (keys.size
              ? { ...EMPTY_VIEW, board: next, fresh: new Map([...keys].map((k) => [k, before.get(k)])), freshAt: Date.now() }
              : { ...EMPTY_VIEW, board: next, fresh: prev ? v.fresh : new Map(), freshAt: prev ? v.freshAt : null }));
          }
        }
      } catch (e) {
        if (stop) return;
        if (e?.code === BOARD_ERRORS.WRONG_PASSWORD) {
          // 암호가 틀렸거나 바뀌었다: 기억한 암호와 화면의 자료를 모두 지우고 암호를 다시 묻는다.
          stop = true;
          saveKey(boardId, '');
          live.current = { rev: '', board: null };
          setView(EMPTY_VIEW);
          setWrong(true);
          setKey('');
        } else {
          setNet({ ok: false });
        }
      } finally {
        running = false;
      }
    };

    tick();
    const timer = setInterval(tick, LIVE_POLL_MS);
    const onShow = () => { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { stop = true; clearInterval(timer); document.removeEventListener('visibilitychange', onShow); };
  }, [boardId, key]);

  const reset = () => { live.current = { rev: '', board: null }; setView(EMPTY_VIEW); setNet({ ok: true }); };
  const submit = async (pw) => {
    const k = await boardKeyOf(pw);
    reset();
    setWrong(false);
    saveKey(boardId, k);
    setKey(k);
  };
  const forget = () => { saveKey(boardId, ''); reset(); setWrong(false); setKey(''); };

  const { board } = view;
  return (
    <div class="app live-page" data-screen="LIVE">
      <header class="live-head">
        <h1>반편성 실시간 현황판</h1>
        {board?.plan.label ? <span class="badge">{board.plan.label}</span> : null}
        {board?.plan.final ? <span class="badge badge--ok">최종 확정</span> : board ? <span class="badge badge--warn">확정 전</span> : null}
        {key ? (
          <div class="row row-end live-status" data-testid="live-status">
            <span role="status" class="row live-status">
              {net.ok
                ? <SyncCloudBadge status="synced" label="실시간" />
                : <SyncCloudBadge status="offline" label="연결이 끊겼습니다. 다시 시도하는 중" />}
              {board ? <span class="muted live-num">바뀐 시각 {fmtTime(board.at)}</span> : null}
            </span>
            <button type="button" class="btn btn--ghost" onClick={forget}>암호 다시 넣기</button>
          </div>
        ) : null}
      </header>
      <main class="live-main" id="main">
        {!key ? <Gate wrong={wrong} onSubmit={submit} /> : null}
        {key && board ? <LiveBoardView board={board} fresh={view.fresh} freshAt={view.freshAt} /> : null}
        {key && !board && view.empty ? (
          <Banner kind="neutral" title="아직 올라온 현황판이 없습니다.">
            <p>담당 선생님이 공유를 켜면 이 화면에 바로 나타납니다. 창을 그대로 두셔도 됩니다.</p>
          </Banner>
        ) : null}
        {key && !board && view.broken ? (
          <Banner kind="warn" title="현황판 자료를 읽을 수 없습니다.">
            <p>프로그램이 새로 바뀌었을 수 있습니다. 이 화면을 새로고침해 주세요. 그래도 같으면 담당 선생님께 공유를 껐다 켜 달라고 알려 주세요.</p>
          </Banner>
        ) : null}
        {key && !board && !view.empty && !view.broken ? (
          net.ok
            ? <p class="live-empty" role="status">현황판을 불러오는 중입니다.</p>
            : <Banner kind="warn" title="현황판을 불러오지 못했습니다."><p>인터넷 연결과 링크를 확인해 주세요. 몇 초마다 다시 시도합니다.</p></Banner>
        ) : null}
      </main>
    </div>
  );
}
