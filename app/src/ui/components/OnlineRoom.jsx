import { useEffect, useState } from 'preact/hooks';
import { actions, selectors } from '../state/appStore.mjs';
import { useLiveShare } from '../state/useLiveShare.mjs';
import { roomStatus, startRoom, endRoom, editClass, leaveClass, reloadClass, usePeer } from '../state/classSession.mjs';
import { join, parseRoom } from '../../transport/classRoom.mjs';
import { RELATION_TYPES } from '../../core/schema/schema.mjs';
import { previewBoard } from '../state/liveShare.mjs';
import { readBoard } from '../../core/liveboard/snapshot.mjs';
import { CopyButton, StorePanel, serverCode, LiveSharePanel } from './LiveSharePanel.jsx';
import { LiveBoardView } from './LiveBoardView.jsx';
import { Banner, SecretField } from './common.jsx';
import { S2Homeroom } from '../screens/S2Homeroom.jsx';
import '../styles/online.css';

export function BoardPanel({state}) {
  const room = useRoom();
  const share = useLiveShare();
  return <LiveSharePanel state={state} direct={room.active && !share.on}/>;
}
function useRoom() {
  const [room,setRoom] = useState(roomStatus.get);
  useEffect(() => { setRoom(roomStatus.get()); return roomStatus.subscribe(setRoom); },[]);
  return room;
}
function History({state}) {
  const list = state.changeLog.filter(e => e.kind === 'classInput').reverse();
  const who = id => {
    const s = state.collector.studentById.get(id);
    return s ? state.project.currentClasses.find(c => c.currentClassId === s.currentClassId)?.label+' '+s.currentNumber+'번' : '명단 외';
  };
  const relations = (rows,label) => rows.map(r => label+' '+RELATION_TYPES[r.relationType]?.label+' ('+r.studentIds.map(who).join(', ')+')');
  return <details><summary>공동 입력 수정 이력 · {list.length}건</summary>
    {!list.length && <p>등급이나 관계를 바꾸면 여기에 표시됩니다.</p>}
    <ol class="room-log">{list.map(e => <li key={e.id+'-'+e.version}>
      <strong>{new Date(e.at).toLocaleString('ko-KR')} · {state.project.currentClasses.find(c => c.currentClassId === e.id)?.label} {e.actor === 'host' ? '담당자' : e.actor === 'file' ? '제출 파일로 교체' : '담임'}</strong>
      <p>{[...e.changes.map(c => who(c.id)+' '+(c.from ?? '미검토')+' → '+(c.to ?? '미검토')),
        ...relations(e.added,'추가'),...relations(e.removed,'삭제')].join(' · ') || (e.submitted ? '검토 완료' : '입력 저장')}</p>
    </li>)}</ol>
  </details>;
}

function Lock({state}) {
  if (selectors.finalPlanId(state)) return <strong>최종 확정 · 읽기 전용</strong>;
  return <button class="btn" onClick={() => actions.lockInputs(!state.inputLocked)}>{state.inputLocked ? '입력 잠금 해제' : '담임 입력 잠그기'}</button>;
}
export function FileOption({children}) {
  const room = useRoom();
  return room.active ? <details class="panel"><summary>파일로 참여하는 반이 있을 때</summary>{children}</details> : children;
}

export function RoomPanel({state}) {
  const room = useRoom(), share = useLiveShare();
  if (state.tutorial?.active || !state.collector || state.projectErrors.length) return null;
  const locked = actions.inputsLocked(state);
  return <section class="panel room" aria-label="담임 공동 입력">
    <div class="row"><h2>담임 공동 입력</h2>
      {room.active && <span class="badge badge--ok">연결한 기기 {room.connected?.length ?? 0}대</span>}
      <div class="row row-end"><Lock state={state} />
        {room.active && <button class="btn" onClick={() => { if (confirm('담임 연결을 모두 끊을까요? 아직 전송 중인 내용은 반영되지 않을 수 있습니다. 받은 자료는 이 창에 남습니다.')) endRoom(); }}>공동 입력 종료</button>}
      </div>
    </div>
    {!room.active ? <>
      <p>명단을 한 번만 불러오고 담임에게 공통 링크와 각 반의 접속 번호·암호를 알려 주세요. 담임이 입력하는 동안 이 창을 열어 두세요.</p>
      <p class="muted">구글은 기기의 네트워크 주소 확인과 연결을 중개합니다. 명단과 입력 내용은 기기끼리 직접 주고받습니다. 편성 후에는 접속한 모든 담임에게 학년 전체의 배정·등급·석차·관계가 보입니다. 학교에서 허용한 기기와 계정만 사용하세요.</p>
      <details open={!share.id}><summary>{share.id ? '연결 주소와 저장소 코드 확인' : '처음 한 번만 연결 설정하기'}</summary>
        <StorePanel share={share} practice={false} direct/>
        {share.id && <div class="row"><p>기존 현황판 사용자는 최신 코드로 교체하고 웹 앱에 새 버전을 배포하세요.</p><CopyButton text={serverCode} label="최신 저장소 코드 복사" /></div>}
      </details>
      <div class="row"><button class="btn btn--primary" disabled={!share.id || room.starting} onClick={() => startRoom(share.id)}>
        {room.starting ? '연결 확인 중…' : '공동 입력 시작'}</button>
        {!share.id && <span>먼저 웹 앱 주소를 연결해 주세요.</span>}
      </div>
      {room.error && <Banner kind="warn">{room.error}</Banner>}
    </> : <>
      <p>담임은 아래 링크에서 접속 번호를 고르고 자기 반 암호를 붙여 넣습니다. 암호는 해당 담임에게만 별도로 알려 주세요.</p>
      {['localhost','127.0.0.1'].includes(location.hostname) && <Banner kind="warn">지금은 이 PC에서만 열리는 미리보기입니다. 다른 PC로 연결하려면 배포한 사이트에서 시작하세요.</Banner>}
      <div class="row"><input class="input" aria-label="공통 접속 링크" readOnly value={room.link} onFocus={e=>e.target.select()} /><CopyButton primary text={room.link} label="공통 링크 복사" /></div>
      {!room.healthy && <Banner kind="warn">새 연결 요청을 받지 못하고 있습니다. 인터넷을 확인해 주세요. 자동으로 다시 시도합니다.</Banner>}
      <p class="muted">별도 현황판 공유를 켜지 않아도 편성 후 담임 화면에 현황판이 나타납니다. 이 창을 닫거나 처음 화면으로 가면 연결이 끊깁니다. 받은 자료와 이력을 보관하려면 작업 파일로 저장하세요.</p>
    </>}
    {(room.active || state.screen !== 'S1') && <div class="room-list">{state.project.currentClasses.map(({currentClassId:id,label},i) => {
      const rec = state.collector.latest.get(id);
      return <div class="row" key={id}>
        <strong>{label}</strong>
        {room.active && <span>{room.connected?.includes(id) ? '접속 중' : '미접속'} · 접속 번호 {i+1}</span>}
        <span>{rec?.submission.status === 'submitted' ? '검토 완료' : '검토 '+(rec?.reviewedCount ?? 0)+'/'+state.collector.rosterByClass.get(id).length+'명'}</span>
        <div class="row row-end">
          {room.active && <><CopyButton text={room.codes[i]} label={label+' 암호 복사'}/><details><summary>암호 확인</summary><code>{room.codes[i]}</code></details></>}
          <button class="btn" disabled={locked || !!state.busy} onClick={() => editClass(id)}>{label} 직접 입력</button>
        </div>
      </div>;
    })}</div>}
    <History state={state}/>
    {state.screen === 'S1' && room.active && <div><button class="btn btn--primary" onClick={()=>actions.go('S3')}>수합 현황 보기</button></div>}
  </section>;
}

function Alert({board,pending}) {
  const broken = board?.relations.filter(r => r.must && !r.ok).length ?? 0;
  if (!pending && !broken) return null;
  return <Banner kind="warn"><strong>{broken ? '필수 관계 위반 '+broken+'건. ' : ''}{pending ? '현재 배정은 최신 입력이나 설정으로 다시 검증해야 합니다. 담당자가 수합 화면에서 검토 상태와 관계 충돌을 확인해 주세요.' : '배정은 그대로입니다. 확정 전에 담당자가 조정해 주세요.'}</strong></Banner>;
}
export function RoomBar({state}) {
  const room = useRoom();
  if (state.role !== 'coordinator' || state.tutorial?.active || !state.collector) return null;
  const showChanges = room.active || state.changeLog.some(e => e.kind === 'classInput');
  const raw = showChanges && previewBoard(state);
  return <>
    {room.active && !['S1','S3'].includes(state.screen) && <div class="row room-bar"><strong>공동 입력 중 · {room.connected?.length ?? 0}대 접속</strong>
      <span>담당자 창을 열어 두세요.</span><button class="btn" onClick={()=>actions.go('S3')}>수합 현황</button>
      <Lock state={state} /></div>}
    {showChanges && <Alert board={raw && readBoard(raw)} pending={selectors.ctx(state)?.stale}/>}
  </>;
}

export function JoinLink() {
  const [url,setUrl] = useState('');
  const info = parseRoom(url.trim().split('#').length === 2 ? '#'+url.trim().split('#')[1] : '');
  return <section class="panel room"><h2>공동 입력 참여</h2>
    <p>담당자가 보낸 공통 링크를 바로 열거나 여기에 붙여 넣으세요.</p>
    <div class="row"><input class="input" aria-label="공통 링크" value={url} onInput={e=>setUrl(e.target.value)}/>
      <button class="btn btn--primary" disabled={!info} onClick={()=>window.open(location.pathname+'#join='+info.id+'.'+info.count,'_blank','noopener')}>접속 화면 열기</button></div>
    {url && !info && <p role="alert">공동 입력 링크 전체를 붙여 넣어 주세요.</p>}
  </section>;
}

export function JoinPage({room,state}) {
  const [code,setCode] = useState(''), [number,setNumber] = useState(1);
  const [busy,setBusy] = useState(false), [error,setError] = useState('');
  useEffect(() => () => leaveClass(),[]);
  async function connect() {
    setBusy(true); setError('');
    try {
      const peer = await join(room.id,number,code);
      setCode('');
      usePeer(peer);
    } catch {
      setError('담당자와 연결되지 않았습니다. 접속 번호와 암호, 담당자 창이 열려 있는지 확인해 주세요. 학교망에서 직접 연결을 막으면 파일 방식으로 참여해 주세요.');
    } finally { setBusy(false); }
  }
  return <div class="app"><main class="app-main">
    {state.homeroom?.online ? <Teacher state={state}/> :
      <div class="page room-join"><div class="page-head"><h1>담임 공동 입력</h1>
        <p>담당자가 알려 준 번호와 암호로 우리 반에 접속하세요.</p></div>
        <form class="panel" onSubmit={e=>{e.preventDefault();if (!busy && code.trim()) connect();}}>
          <label>접속 번호<select class="select" value={number} disabled={busy} onChange={e=>setNumber(Number(e.target.value))}>
            {Array.from({length:room.count},(_,i)=><option key={i} value={i+1}>{i+1}번</option>)}</select></label>
          <SecretField label="우리 반 접속 암호" value={code} onInput={setCode}/>
          <button type="submit" class="btn btn--primary" disabled={busy || !code.trim()}>{busy ? '연결 중… 잠시 기다려 주세요' : '우리 반 열기'}</button>
          {error && <Banner kind="warn">{error}</Banner>}
          <p class="muted">연결에 최대 1분이 걸릴 수 있습니다. 입력은 담당자 PC에 자동으로 반영됩니다.</p>
        </form></div>}
  </main></div>;
}
export function Teacher({state}) {
  const {online:o,dirty,draft} = state.homeroom;
  const [show,setShow] = useState(false);
  const status = o.disconnected ? '연결이 끊겼습니다. 다시 접속해 주세요.' : o.error || (o.final ? '최종 확정 · 읽기 전용' : o.locked ? '입력 잠김 · 읽기 전용' : dirty || o.sending ? (o.cloud ? '드라이브에 저장 중…' : '담당자에게 저장 중…') : draft.status === 'submitted' ? '검토 완료 · 변경 시 자동 반영' : o.cloud ? '드라이브에 자동 저장' : '담당자 PC에 자동 저장');
  return <div class="page">
    <div class="row room-bar"><strong role="status">{status}</strong>
      {o.board && <button class="btn" onClick={()=>setShow(!show)}>{show ? '우리 반 입력으로' : '학년 현황판 보기'}</button>}
      <button class="btn row-end" onClick={()=>{if (!dirty || confirm('저장되지 않은 입력이 사라집니다. 나갈까요?')) leaveClass();}}>{o.local ? '담당자 화면으로' : '연결 종료'}</button>
    </div>
    {(o.error || (o.disconnected && dirty)) && <Banner kind="warn">저장하지 못한 변경이 있습니다.
      {!o.disconnected && <button class="btn" onClick={()=>{if(confirm('저장하지 못한 내 변경을 버리고 최신 내용을 받을까요?'))reloadClass();}}>최신 입력 다시 받기</button>}</Banner>}
    <Alert board={o.board} pending={o.warning}/>
    {show && o.board ? <section class="panel"><h1>학년 현황판</h1><LiveBoardView board={o.board}/></section> : <S2Homeroom state={state}/>}
  </div>;
}
