// S7 — 협의회 참여(읽기 전용). 고치는 기능은 하나도 없다. 실시간이 아닐 때는 표를 흐리게 하고 경고를 낸다.
import { useMemo, useState } from 'preact/hooks';
import { actions } from '../state/appStore.mjs';
import { RTC_STATUS } from '../../transport/webrtc.mjs';
import { LiveStatusLine } from '../components/StatusBanner.jsx';
import { Banner, genderText } from '../components/common.jsx';

const numLabel = (id) => { const n = String(id).match(/\d+/); return n ? `${n[0]}반` : String(id); };
const JOIN_ERRORS = {
  WRONG_CODE: '참여 코드가 맞지 않습니다. 진행 선생님 화면의 코드를 다시 확인해 주세요.',
  HOST_DENIED: '진행 선생님이 참여를 받지 않았습니다.',
  SESSION_ENDED: '이미 끝난 협의회입니다.',
};

function JoinForm({ p }) {
  const [name, setName] = useState(p?.displayName ?? '');
  const [code, setCode] = useState(p?.joinCode ?? '');
  const [offer, setOffer] = useState('');
  const ready = name.trim() && code.trim() && offer.trim();
  return (
    <section class="panel" aria-labelledby="s7-join" style={{ maxWidth: '760px' }}>
      <h2 id="s7-join">협의회에 참여하기</h2>
      <p class="muted">진행 선생님께 받은 참여 코드와 연결 문자열이 필요합니다. 이 화면은 보기 전용이고, 받은 자료는 협의회가 끝나면 지워집니다.</p>
      <div class="row">
        <div class="field" style={{ flex: '1 1 200px' }}>
          <label for="s7-name">내 이름(진행 선생님께 보입니다)</label>
          <input id="s7-name" class="input" value={name} maxLength={40} onInput={(e) => setName(e.currentTarget.value)} />
        </div>
        <div class="field" style={{ flex: '0 1 200px' }}>
          <label for="s7-code">참여 코드</label>
          <input id="s7-code" class="input" value={code} onInput={(e) => setCode(e.currentTarget.value.toUpperCase())} autocomplete="off" spellcheck={false} />
        </div>
      </div>
      <div class="field">
        <label for="s7-offer">진행 선생님이 보내 준 연결 문자열</label>
        <textarea id="s7-offer" class="textarea codebox" rows={4} value={offer} onInput={(e) => setOffer(e.currentTarget.value)} spellcheck={false} />
      </div>
      <div class="row"><button type="button" class="btn btn--primary" disabled={!ready} onClick={() => actions.participantConnect(offer.trim(), code, name)}>응답 문자열 만들기</button></div>
    </section>
  );
}

function Connecting({ p }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(p.answer); actions.say('ok', '복사했습니다. 진행 선생님께 보내 주세요.'); }
    catch { actions.say('warn', '자동 복사가 되지 않았습니다. 글상자 안을 직접 모두 선택해 복사해 주세요.'); }
  };
  const failed = p.rtc === RTC_STATUS.FAILED || p.rtc === RTC_STATUS.CLOSED;
  return (
    <section class="panel" aria-labelledby="s7-conn" style={{ maxWidth: '760px' }}>
      <h2 id="s7-conn">연결하는 중</h2>
      {p.rtcMessage ? <Banner kind="error"><p>{p.rtcMessage}</p></Banner> : null}
      {p.answer && !failed ? (
        <>
          <div class="field">
            <label for="s7-answer">이 응답 문자열을 진행 선생님께 보내 주세요</label>
            <textarea id="s7-answer" class="textarea codebox" rows={4} readOnly value={p.answer} onFocus={(e) => e.currentTarget.select()} />
          </div>
          <div class="row"><button type="button" class="btn btn--primary" onClick={copy}>복사</button></div>
          <p class="muted" role="status">진행 선생님이 응답 문자열을 넣으면 자동으로 이어집니다. 이 화면을 그대로 두고 기다려 주세요.</p>
        </>
      ) : !failed ? <p class="muted" role="status">응답 문자열을 만드는 중입니다…</p> : null}
      <div class="row"><button type="button" class="btn" onClick={actions.participantReset}>처음부터 다시</button></div>
    </section>
  );
}

function ViewTables({ p, d }) {
  const [tab, setTab] = useState('all');
  const [myClass, setMyClass] = useState('');
  const [focusClass, setFocusClass] = useState('');
  const view = d.view;
  const tLabel = (id) => p.labels?.target?.[id] ?? numLabel(id);
  const cLabel = (id) => p.labels?.current?.[id] ?? numLabel(id);
  const data = useMemo(() => {
    const byTarget = new Map(view.classIds.map((c) => [c, []]));
    const curIds = [];
    for (const s of view.students) {
      byTarget.get(view.assignment[s.studentId])?.push(s);
      if (!curIds.includes(s.currentClassId)) curIds.push(s.currentClassId);
    }
    for (const l of byTarget.values()) l.sort((a, b) => String(a.name).localeCompare(String(b.name), 'ko'));
    curIds.sort((a, b) => String(a).localeCompare(String(b), 'ko', { numeric: true }));
    return { byTarget, curIds, byId: new Map(view.students.map((s) => [s.studentId, s])) };
  }, [view]);
  const stale = !d.isLive;
  const full = Object.values(view.classStats ?? {}).some((r) => r && r.gradeCounts);
  const target = focusClass || view.classIds[0];
  const mine = myClass || data.curIds[0];
  const lc = d.lastChange;
  const changedSet = new Set(lc?.studentIds ?? []);
  const cs = view.constraintSummary;

  return (
    <div class="stack-lg">
      {stale ? <Banner kind="warn" role="alert" title="지금 보이는 표는 최신이 아닐 수 있습니다."><p>진행 선생님 화면과 다시 맞춰질 때까지 표를 흐리게 표시합니다. 이 화면만 보고 결정하지 마세요.</p></Banner> : null}
      {cs ? <p class="row"><span class={`badge ${cs.mustViolationCount ? 'badge--err' : 'badge--ok'}`}>{cs.mustViolationCount ? `필수 조건 위반 ${cs.mustViolationCount}건 ✖` : '필수 조건 모두 지킴 ✔'}</span>{typeof cs.preferTotalCount === 'number' ? <span class="badge">권장 조건 {cs.preferSatisfiedCount}/{cs.preferTotalCount}건 지킴</span> : null}</p> : null}

      <div class="tabs" role="tablist" aria-label="보기 방식" data-tour="s7-tabs">
        <button type="button" role="tab" class="tab" aria-selected={tab === 'all'} onClick={() => setTab('all')}>전체</button>
        <button type="button" role="tab" class="tab" aria-selected={tab === 'target'} onClick={() => setTab('target')}>새 반별</button>
        <button type="button" role="tab" class="tab" aria-selected={tab === 'mine'} data-tour="s7-my-class-tab" onClick={() => setTab('mine')}>내 기존 반 학생은 어디로?</button>
        <button type="button" role="tab" class="tab" aria-selected={tab === 'recent'} onClick={() => setTab('recent')}>최근 변경</button>
      </div>

      <div class={`table-wrap${stale ? ' is-stale' : ''}`} data-tour="s7-table" aria-busy={stale}>
        {tab === 'all' ? (
          <table class="table">
            <caption class="sr-only">새 반별 인원</caption>
            <thead>
              <tr>
                <th scope="col">새 반</th><th scope="col" class="num">인원</th><th scope="col" class="num">남</th><th scope="col" class="num">여</th>
                {full ? <><th scope="col" class="num">양(+) 학생 수</th><th scope="col" class="num">음(−) 학생 수</th><th scope="col" class="num">양의 합계</th><th scope="col" class="num">음의 강도 합계</th></> : null}
              </tr>
            </thead>
            <tbody>
              {view.classIds.map((cid) => {
                const r = view.classStats?.[cid] ?? {};
                return (
                  <tr key={cid} class={lc && (lc.toClassIds?.includes(cid) || lc.fromClassIds?.includes(cid)) ? 'cell-changed' : ''}>
                    <th scope="row">{tLabel(cid)}</th><td class="num">{r.total ?? '—'}</td><td class="num">{r.male ?? '—'}</td><td class="num">{r.female ?? '—'}</td>
                    {full ? <><td class="num">{r.positiveCount ?? '—'}</td><td class="num">{r.negativeCount ?? '—'}</td><td class="num">{r.P ?? '—'}</td><td class="num">{r.N ?? '—'}</td></> : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}

        {tab === 'target' ? (
          <>
            <div class="row" style={{ padding: '8px' }}>
              <label for="s7-target">새 반 고르기</label>
              <select id="s7-target" class="select" value={target} onChange={(e) => setFocusClass(e.currentTarget.value)}>{view.classIds.map((c) => <option key={c} value={c}>{tLabel(c)}</option>)}</select>
              <span class="muted">{data.byTarget.get(target)?.length ?? 0}명</span>
            </div>
            <table class="table">
              <caption class="sr-only">{tLabel(target)} 학생 목록</caption>
              <thead><tr><th scope="col">이름</th><th scope="col">성별</th><th scope="col">기존 반</th><th scope="col" class="num">기존 번호</th></tr></thead>
              <tbody>{(data.byTarget.get(target) ?? []).map((s) => <tr key={s.studentId} class={changedSet.has(s.studentId) ? 'cell-changed' : ''}><th scope="row">{s.name}</th><td>{genderText(s.gender)}</td><td>{cLabel(s.currentClassId)}</td><td class="num">{s.currentNumber}</td></tr>)}</tbody>
            </table>
          </>
        ) : null}

        {tab === 'mine' ? (
          <>
            <div class="row" style={{ padding: '8px' }}>
              <label for="s7-mine">내 기존 반</label>
              <select id="s7-mine" class="select" value={mine} onChange={(e) => setMyClass(e.currentTarget.value)}>{data.curIds.map((c) => <option key={c} value={c}>{cLabel(c)}</option>)}</select>
            </div>
            <table class="table">
              <caption class="sr-only">{cLabel(mine)} 학생의 새 반</caption>
              <thead><tr><th scope="col" class="num">번호</th><th scope="col">이름</th><th scope="col">성별</th><th scope="col">새 반</th></tr></thead>
              <tbody>
                {view.students.filter((s) => s.currentClassId === mine).sort((a, b) => a.currentNumber - b.currentNumber).map((s) => (
                  <tr key={s.studentId} class={changedSet.has(s.studentId) ? 'cell-changed' : ''}><td class="num">{s.currentNumber}</td><th scope="row">{s.name}</th><td>{genderText(s.gender)}</td><td><strong>{tLabel(view.assignment[s.studentId])}</strong></td></tr>
                ))}
              </tbody>
            </table>
          </>
        ) : null}

        {tab === 'recent' ? (
          lc?.studentIds?.length ? (
            <table class="table">
              <caption class="sr-only">가장 최근에 바뀐 학생</caption>
              <thead><tr><th scope="col">이름</th><th scope="col">기존 반</th><th scope="col">옮기기 전 새 반</th><th scope="col">옮긴 뒤 새 반</th></tr></thead>
              <tbody>
                {lc.studentIds.map((id, i) => {
                  const s = data.byId.get(id);
                  return <tr key={id}><th scope="row">{s?.name ?? '—'}</th><td>{s ? `${cLabel(s.currentClassId)} ${s.currentNumber}번` : '—'}</td><td>{tLabel(lc.fromClassIds?.[i])}</td><td><strong>{tLabel(lc.toClassIds?.[i])}</strong></td></tr>;
                })}
              </tbody>
            </table>
          ) : <div class="empty"><strong>참여한 뒤로 바뀐 내용이 아직 없습니다.</strong><span>진행 선생님이 학생을 옮기면 여기에 가장 최근 변경이 나옵니다.</span></div>
        ) : null}
      </div>
    </div>
  );
}

export function S7Participant({ state }) {
  const p = state.participant;
  const [code, setCode] = useState('');

  if (p?.ended) {
    return (
      <div class="page">
        <div class="page-head"><h1>협의회 참여</h1></div>
        <Banner kind="ok" title={p.left ? '참여를 끝냈습니다.' : '협의회가 끝났습니다.'}>
          <p>이 화면이 받았던 학생 자료는 모두 지웠습니다. 창을 닫아도 됩니다.</p>
          <div class="row">
            <button type="button" class="btn" onClick={actions.participantReset}>다른 협의회에 참여하기</button>
            <button type="button" class="btn" onClick={() => { actions.participantReset(); actions.goHome(); }}>처음 화면으로</button>
          </div>
        </Banner>
      </div>
    );
  }

  const d = p?.display ?? null;
  const connected = p?.rtc === RTC_STATUS.CONNECTED;
  const hasView = !!d?.view;

  return (
    <div class="page">
      <div class="page-head">
        <h1>협의회 참여 <span class="badge">보기 전용</span></h1>
        {hasView ? <LiveStatusLine display={d} /> : <p data-tour="s7-status-line" class="muted">아직 협의회에 연결되지 않았습니다.</p>}
      </div>

      {!p ? <JoinForm p={null} /> : null}
      {p && !hasView && !connected ? <Connecting p={p} /> : null}
      {p && !hasView && connected ? (
        <section class="panel" style={{ maxWidth: '760px' }}>
          {d?.status === 'rejected' ? (
            <>
              <Banner kind="error" title="참여하지 못했습니다."><p>{JOIN_ERRORS[d.lastError] ?? '참여 요청이 받아들여지지 않았습니다.'}</p></Banner>
              {d.lastError === 'WRONG_CODE' ? (
                <div class="row">
                  <div class="field"><label for="s7-recode">참여 코드 다시 넣기</label><input id="s7-recode" class="input input--mid" value={code} onInput={(e) => setCode(e.currentTarget.value.toUpperCase())} autocomplete="off" /></div>
                  <button type="button" class="btn btn--primary" disabled={!code.trim()} onClick={() => actions.participantRejoin(code, p.displayName)}>다시 요청</button>
                </div>
              ) : null}
            </>
          ) : (
            <Banner kind="info" title="진행 선생님의 승인을 기다리는 중입니다."><p>승인되면 편성안이 바로 나타납니다. 승인 전에는 학생 자료를 받지 않습니다.</p></Banner>
          )}
          <div class="row"><button type="button" class="btn" onClick={actions.participantLeave}>참여 그만두기</button></div>
        </section>
      ) : null}

      {p && hasView ? (
        <>
          <ViewTables p={p} d={d} />
          <div class="row"><button type="button" class="btn" onClick={actions.participantLeave}>참여 끝내기(받은 자료 지우기)</button></div>
        </>
      ) : (
        <>
          <div class="tabs" data-tour="s7-tabs" aria-hidden="true">
            <span class="tab">전체</span><span class="tab">새 반별</span><span class="tab" data-tour="s7-my-class-tab">내 기존 반 학생은 어디로?</span><span class="tab">최근 변경</span>
          </div>
          <div class="empty" data-tour="s7-table"><strong>연결되고 승인을 받으면 여기에 편성안이 나옵니다.</strong><span>반별 인원, 새 반별 학생, 내 반 학생이 간 반, 가장 최근 변경을 볼 수 있습니다.</span></div>
        </>
      )}
    </div>
  );
}
