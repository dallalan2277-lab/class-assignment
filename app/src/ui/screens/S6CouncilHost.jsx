// S6 — 협의회(진행자): 참여 코드·승인·전자칠판 창·공개 범위·다른 기기 연결(수동 문자열 교환)·종료
import { useState } from 'preact/hooks';
import { actions, selectors } from '../state/appStore.mjs';
import { lookupsOf } from '../state/lookups.mjs';
import { WEBRTC_FIELD_STATUS, RTC_STATUS } from '../../transport/webrtc.mjs';
import { FallbackBanner, StaleBanner } from '../components/StatusBanner.jsx';
import { Banner, ConfirmModal, fmtTime } from '../components/common.jsx';

const PEER_STATUS = {
  [RTC_STATUS.IDLE]: '준비 전',
  [RTC_STATUS.GATHERING]: '연결 문자열을 만드는 중…',
  [RTC_STATUS.WAITING_ANSWER]: '상대 선생님의 응답 문자열을 기다리는 중',
  [RTC_STATUS.CONNECTING]: '연결하는 중…',
  [RTC_STATUS.CONNECTED]: '연결됨',
  [RTC_STATUS.FAILED]: '연결 실패',
  [RTC_STATUS.CLOSED]: '연결 끊김',
};

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); actions.say('ok', '복사했습니다. 메신저 등으로 상대 선생님께 붙여 넣어 보내 주세요.'); }
  catch { actions.say('warn', '자동 복사가 되지 않았습니다. 글상자 안을 직접 모두 선택해 복사해 주세요.'); }
}

function PeerRow({ peer, index }) {
  const [answer, setAnswer] = useState('');
  const connected = peer.status === RTC_STATUS.CONNECTED;
  return (
    <li class="subblock">
      <div class="row">
        <strong>연결 {index + 1}</strong>
        <span class={`badge ${connected ? 'badge--ok' : peer.status === RTC_STATUS.FAILED ? 'badge--err' : 'badge--warn'}`}>{PEER_STATUS[peer.status] ?? peer.status}</span>
        <button type="button" class="btn btn--ghost row-end" onClick={() => actions.removePeer(peer.clientId)}>이 연결 지우기</button>
      </div>
      {peer.message ? <p class="field-error">{peer.message}</p> : null}
      {!connected && peer.offer ? (
        <div class="grid-2">
          <div class="field">
            <label for={`offer-${peer.clientId}`}>① 이 문자열을 상대 선생님께 보냅니다</label>
            <textarea id={`offer-${peer.clientId}`} class="textarea codebox" rows={4} readOnly value={peer.offer} onFocus={(e) => e.currentTarget.select()} />
            <div class="row"><button type="button" class="btn" onClick={() => copyText(peer.offer)}>복사</button></div>
          </div>
          <div class="field">
            <label for={`answer-${peer.clientId}`}>② 상대 선생님이 보내 준 응답 문자열을 붙여 넣습니다</label>
            <textarea id={`answer-${peer.clientId}`} class="textarea codebox" rows={4} value={answer} onInput={(e) => setAnswer(e.currentTarget.value)} spellcheck={false} />
            <div class="row"><button type="button" class="btn btn--primary" disabled={!answer.trim()} onClick={async () => { const r = await actions.acceptPeerAnswer(peer.clientId, answer.trim()); if (r.ok) setAnswer(''); }}>연결하기</button></div>
          </div>
        </div>
      ) : null}
      {connected ? <p class="small muted">연결되었습니다. 상대 선생님이 참여 코드를 넣으면 위 "승인 대기"에 나타납니다.</p> : null}
    </li>
  );
}

export function S6CouncilHost({ state }) {
  const ctx = selectors.ctx(state);
  const L = lookupsOf(state.collector?.project ?? state.project);
  const council = state.council;
  const [ending, setEnding] = useState(false);
  const [showRemote, setShowRemote] = useState(false);

  if (!ctx) {
    return (
      <div class="page">
        <div class="page-head"><h1>협의회</h1></div>
        <Banner kind="warn" title="먼저 편성안을 만들어 주세요.">
          <div class="row"><button type="button" class="btn btn--primary" onClick={() => actions.go('S3')}>수합 화면으로 가기</button></div>
        </Banner>
        <div class="row"><button type="button" class="btn btn--lg" data-tour="s6-btn-open-whiteboard" disabled>전자칠판 창 열기</button></div>
      </div>
    );
  }

  if (!council) {
    return (
      <div class="page">
        <div class="page-head">
          <h1>협의회 — {ctx.meta.label}</h1>
          <p>학년 선생님들과 편성안을 함께 보면서 의논하는 단계입니다. 협의회를 열면 전자칠판 창을 띄울 수 있고, 고치는 내용이 바로 그 화면에 나타납니다.</p>
        </div>
        <StaleBanner ctx={ctx} classLabel={L.current} onGoCollect={() => actions.go('S3')} />
        <section class="panel" aria-labelledby="s6-open">
          <h2 id="s6-open">협의회 열기</h2>
          <ul>
            <li>전자칠판에는 기본으로 <strong>반별 인원과 남녀 수만</strong> 나옵니다. 학생 이름은 선생님이 켰을 때만 나오고, 등급·성적·관계는 어떤 경우에도 나오지 않습니다.</li>
            <li>편성안을 고칠 수 있는 사람은 이 화면(진행자)뿐입니다. 다른 화면은 보기만 합니다.</li>
            <li>협의회를 여는 동안에는 지금 보고 있는 <strong>{ctx.meta.label}</strong>만 다룹니다.</li>
          </ul>
          <div class="row">
            <button type="button" class="btn btn--primary btn--lg" disabled={ctx.plan.status === 'confirmed' || ctx.incompatible} onClick={actions.openCouncil}>협의회 열기</button>
            <button type="button" class="btn btn--lg" data-tour="s6-btn-open-whiteboard" disabled title="협의회를 먼저 열어 주세요">전자칠판 창 열기</button>
          </div>
          {ctx.plan.status === 'confirmed' ? <p class="small muted">이미 최종 확정한 안입니다. 다시 협의하려면 직접 고치기 화면에서 복제해 주세요.</p> : null}
        </section>
      </div>
    );
  }

  const host = council.host;
  const pending = host.pendingClients();
  const approved = host.approvedClients();
  const nameOf = (id) => host.clients.get(id)?.displayName || '이름 없음';

  return (
    <div class="page">
      <div class="page-head">
        <h1>협의회 진행 중 — {ctx.meta.label}</h1>
        <p>{fmtTime(council.openedAt)}에 열었습니다 · 지금까지 {host.version}번 고쳤습니다. 학생을 옮기려면 [직접 고치기]에서 고치면 바로 반영됩니다.</p>
      </div>
      <FallbackBanner />
      {council.boardError ? <Banner kind="error" title="전자칠판 창으로 보내지 못했습니다."><p>{council.boardError}</p></Banner> : null}

      <div class="grid-2">
        <section class="panel" aria-labelledby="s6-board">
          <h2 id="s6-board">전자칠판(같은 PC의 다른 창)</h2>
          <p class="muted">교무실 큰 화면이나 전자칠판에 띄워 함께 봅니다. 창을 큰 화면으로 옮긴 뒤 F11로 전체 화면을 켜 주세요.</p>
          <div class="row">
            <button type="button" class="btn btn--primary btn--lg" data-tour="s6-btn-open-whiteboard" onClick={() => { if (!actions.openBoardWindow()) actions.say('warn', '창이 열리지 않았습니다. 브라우저의 팝업 차단을 풀고 다시 눌러 주세요.'); }}>전자칠판 창 열기</button>
            <button type="button" class="btn" onClick={() => actions.go('S5')}>직접 고치기로</button>
          </div>
          <fieldset class="field" data-tour="s6-visibility">
            <legend>전자칠판에 보여 줄 범위</legend>
            <label class="check"><input type="radio" name="board-level" checked={council.boardLevel === 'aggregate'} onChange={() => actions.setBoardLevel('aggregate')} /> 반별 인원·남녀 수만(기본)</label>
            <label class="check"><input type="radio" name="board-level" checked={council.boardLevel === 'names'} onChange={() => actions.setBoardLevel('names')} /> 반별 학생 이름도 함께</label>
            <p class="field-hint">어느 쪽이든 등급·성적·관계·등급 분포는 전자칠판에 나오지 않습니다.</p>
          </fieldset>
        </section>

        <section class="panel" aria-labelledby="s6-join">
          <h2 id="s6-join">참여 코드와 참여 선생님</h2>
          <div class="row" data-tour="s6-join-code">
            <span class="joincode" aria-label={`참여 코드 ${String(host.joinCode ?? '').split('').join(' ')}`}>{host.joinCode}</span>
            <button type="button" class="btn" onClick={actions.rotateJoinCode}>코드 새로 만들기</button>
          </div>
          <p class="small muted">다른 기기로 참여하는 선생님이 이 코드를 넣으면 아래 승인 대기에 나타납니다. 승인하기 전에는 학생 자료를 한 글자도 보내지 않습니다.</p>
          <div data-tour="s6-pending-list">
            <h3>승인 대기 {pending.length}명</h3>
            {pending.length ? (
              <ul class="stack" style={{ listStyle: 'none', padding: 0 }}>
                {pending.map((c) => (
                  <li class="row" key={c.clientId}>
                    <strong>{c.displayName || '이름 없음'}</strong>
                    <span class="row row-end">
                      <button type="button" class="btn btn--primary" onClick={() => actions.approveClient(c.clientId)}>승인</button>
                      <button type="button" class="btn" onClick={() => actions.denyClient(c.clientId)}>거절</button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p class="small muted">기다리는 선생님이 없습니다.</p>}
            <h3>참여 중 {approved.length}명</h3>
            {approved.length ? (
              <ul class="stack" style={{ listStyle: 'none', padding: 0 }}>
                {approved.map((id) => <li class="row" key={id}><span>{nameOf(id)}</span><button type="button" class="btn btn--ghost row-end" onClick={() => actions.removePeer(id)}>내보내기</button></li>)}
              </ul>
            ) : <p class="small muted">아직 다른 기기로 참여한 선생님이 없습니다.</p>}
          </div>
          <fieldset class="field">
            <legend>참여 선생님 화면에 보여 줄 반별 숫자</legend>
            <label class="check"><input type="radio" name="stats-level" checked={council.statsLevel === 'sizeGender'} onChange={() => actions.setStatsLevel('sizeGender')} /> 인원·남녀 수만(기본)</label>
            <label class="check"><input type="radio" name="stats-level" checked={council.statsLevel === 'full'} onChange={() => actions.setStatsLevel('full')} /> 반별 등급 분포 숫자까지(학생별 등급은 보내지 않음)</label>
          </fieldset>
        </section>
      </div>

      <section class="panel" aria-labelledby="s6-remote">
        <div class="row">
          <h2 id="s6-remote">다른 기기에서 실시간으로 보기(시험 기능)</h2>
          <span class="badge badge--warn">{WEBRTC_FIELD_STATUS.label}</span>
          <button type="button" class="btn btn--ghost row-end" aria-expanded={showRemote} onClick={() => setShowRemote(!showRemote)}>{showRemote ? '접기' : '펼치기'}</button>
        </div>
        <p class="muted">{WEBRTC_FIELD_STATUS.fallbackAdvice}</p>
        {showRemote ? (
          <div class="stack">
            <ol>
              <li>[연결 하나 추가]를 눌러 만든 문자열을 상대 선생님께 메신저로 보냅니다.</li>
              <li>상대 선생님이 "협의회 참여" 화면에 붙여 넣고, 거기서 나온 응답 문자열을 다시 보내 줍니다.</li>
              <li>응답 문자열을 붙여 넣고 [연결하기]를 누른 뒤, 승인 대기에서 [승인]합니다.</li>
            </ol>
            <div class="row"><button type="button" class="btn" onClick={actions.addPeer}>연결 하나 추가</button></div>
            {council.peers.length ? <ul class="stack" style={{ listStyle: 'none', padding: 0 }}>{council.peers.map((p, i) => <PeerRow key={p.clientId} peer={p} index={i} />)}</ul> : null}
          </div>
        ) : null}
      </section>

      <section class="panel" aria-labelledby="s6-end">
        <h2 id="s6-end">협의회 끝내기</h2>
        <p class="muted">끝내면 참여 코드가 사라지고, 참여 선생님 화면과 전자칠판 창의 자료가 지워집니다. 고친 편성안은 이 화면에 그대로 남습니다.</p>
        <div class="row">
          <button type="button" class="btn btn--danger" data-tour="s6-btn-end" onClick={() => setEnding(true)}>협의회 끝내기</button>
          <button type="button" class="btn" onClick={() => actions.go('S9')}>최종 확정으로</button>
        </div>
      </section>

      {ending ? (
        <ConfirmModal title="협의회를 끝낼까요?" confirmLabel="협의회 끝내기" danger onConfirm={() => { actions.endCouncil(); setEnding(false); }} onCancel={() => setEnding(false)}>
          <p>참여 선생님 {approved.length}명의 화면과 전자칠판 창에서 자료가 지워지고, 같은 코드로는 다시 들어올 수 없습니다.</p>
        </ConfirmModal>
      ) : null}
    </div>
  );
}
