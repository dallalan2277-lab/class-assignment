// S8 — 전자칠판(공개 화면). 같은 PC의 진행자 창이 보내 주는 공개 자료만 받아 큰 글씨로 보여 준다.
// 기본은 반별 인원·남녀 수만. 진행자가 켰을 때만 이름 목록. 등급·성적·관계·등급 분포는 이 화면에 오지 않는다.
import { useEffect, useRef, useState } from 'preact/hooks';
import { LOBBY_CHANNEL } from '../state/appStore.mjs';
import { BoardDisplay, makeBoardChannelName } from '../../transport/broadcast.mjs';

const numLabel = (id) => { const n = String(id).match(/\d+/); return n ? `${n[0]}반` : String(id); };

export function S8Whiteboard({ onExit }) {
  const [view, setView] = useState(null);
  const [phase, setPhase] = useState('waiting'); // waiting | live | ended | unsupported
  const [names, setNames] = useState({});
  const ref = useRef({ display: null, sessionId: null });

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') { setPhase('unsupported'); return undefined; }
    const lobby = new BroadcastChannel(LOBBY_CHANNEL);
    const drop = () => { try { ref.current.display?.close(); } catch { /* 이미 닫힘 */ } ref.current.display = null; ref.current.sessionId = null; };
    const attach = (sessionId) => {
      if (ref.current.sessionId === sessionId) return;
      drop();
      ref.current.sessionId = sessionId;
      setView(null);
      setPhase('waiting');
      try {
        ref.current.display = new BoardDisplay({
          channelName: makeBoardChannelName(sessionId),
          onUpdate: (v) => { setView(v); setPhase('live'); },
          onEnd: () => { setView(null); setPhase('ended'); drop(); },
        });
      } catch { setPhase('unsupported'); }
    };
    lobby.onmessage = (ev) => {
      const m = ev.data;
      if (m?.type === 'SESSION' && typeof m.sessionId === 'string') { if (m.classNames && typeof m.classNames === 'object') setNames(m.classNames); attach(m.sessionId); }
      if (m?.type === 'NONE') { setView(null); setPhase('ended'); drop(); }
    };
    lobby.postMessage({ type: 'WHO' });
    const retry = setInterval(() => { if (!ref.current.display) lobby.postMessage({ type: 'WHO' }); else ref.current.display.requestSnapshot(); }, 4000);
    return () => { clearInterval(retry); lobby.onmessage = null; lobby.close(); drop(); };
  }, []);

  const label = (id) => names[id] ?? numLabel(id);
  const changed = new Set(view?.lastChange?.changedClassIds ?? []);
  const total = view ? view.classes.reduce((n, c) => n + c.total, 0) : 0;
  const fullscreen = () => { try { document.documentElement.requestFullscreen?.(); } catch { /* 브라우저가 막으면 F11 안내 */ } };

  return (
    <div class="wb">
      <header class="wb-head">
        <h1>새 학급 편성안</h1>
        <p class="wb-meta">{view ? `전체 ${total}명 · ${view.classes.length}개 반 · ${view.planVersion}번째 수정본` : '협의회 화면'}</p>
        <div class="row row-end">
          <button type="button" class="btn" onClick={fullscreen}>전체 화면</button>
          {onExit ? <button type="button" class="btn btn--ghost" onClick={onExit}>닫기</button> : null}
        </div>
      </header>

      {phase === 'unsupported' ? <div class="wb-wait"><strong>이 브라우저에서는 전자칠판 화면을 쓸 수 없습니다.</strong><span>크롬이나 엣지 최신 버전으로 열어 주세요.</span></div> : null}
      {phase === 'waiting' ? <div class="wb-wait" role="status"><strong>협의회가 열리기를 기다리는 중입니다.</strong><span>진행 선생님이 같은 PC에서 [협의회 열기]를 누르면 여기에 편성안이 나타납니다.</span></div> : null}
      {phase === 'ended' ? <div class="wb-wait" role="status"><strong>협의회가 끝났습니다.</strong><span>이 화면의 자료는 지워졌습니다. 창을 닫아도 됩니다.</span></div> : null}

      {phase === 'live' && view ? (
        <main class="wb-grid" aria-live="polite">
          {view.classes.map((c) => (
            <section class={`wb-class${changed.has(c.classId) ? ' is-changed' : ''}`} key={c.classId} aria-label={`${label(c.classId)} ${c.total}명`}>
              <h2>{label(c.classId)}{changed.has(c.classId) ? <span class="badge badge--info"> 방금 바뀜</span> : null}</h2>
              <p class="wb-count">{c.total}<span>명</span></p>
              <p class="wb-gender">남 {c.male} · 여 {c.female}</p>
              {Array.isArray(c.students) ? <ul class="wb-names">{c.students.map((s, i) => <li key={`${s.name}-${i}`}>{s.name}</li>)}</ul> : null}
            </section>
          ))}
        </main>
      ) : null}
    </div>
  );
}
