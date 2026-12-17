// 개인 계정의 가상 연습 전용 경로. 파일 가져오기와 일반 작업 상태를 연결하지 않는다.
import { useEffect, useState, useRef } from 'preact/hooks';
import { useStore } from '../state/useStore.mjs';
import { usePeer, leaveClass } from '../state/classSession.mjs';
import { cloudClient, cloudPeer } from '../../transport/cloudDemo.mjs';
import { readBoard } from '../../core/liveboard/snapshot.mjs';
import { repairCloudWorkspace } from '../state/cloudRepair.mjs';
import { LiveBoardView } from '../components/LiveBoardView.jsx';
import { Teacher } from '../components/OnlineRoom.jsx';
import { CopyButton } from '../components/LiveSharePanel.jsx';
import { SecretField, Banner } from '../components/common.jsx';

const messages = {
  denied:'역할과 접속 암호를 확인해 주세요. 연습을 초기화하면 암호가 바뀝니다.',
  empty:'담당자가 먼저 연습을 시작해야 합니다.',
  conflict:'다른 화면의 수정이 먼저 저장됐습니다. 최신 내용을 확인하고 다시 시도해 주세요.',
  network:'구글 드라이브에 연결하지 못했습니다. 인터넷 연결과 최초 설정을 확인해 주세요.',
  invalid:'입력이 바뀌었거나 보정 조건을 충족하지 못했습니다. 다시 확인해 주세요.',
};
const errorText = key => messages[key] || '저장소가 응답하지 않습니다. 잠시 후 다시 시도해 주세요.';

function Manager({ session, id, onExit }) {
  const [data,setData] = useState(session.first);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState('');
  const active = useRef(true);
  const guard = useRef(false);
  async function run(op) {
    if (guard.current || !active.current) return;
    if (op==='clear' && !confirm('연습 자료와 수정 이력을 모두 지우고 현재 접속 암호를 폐기할까요?')) return;
    guard.current=true;
    if (op!=='read') setBusy(op==='plan'?'자동 보정 중…':'저장 중…');
    try {
      const params = {rev:data.rev};
      if (op==='lock') params.locked=!data.locked;
      if (op==='plan') {
        const result = await repairCloudWorkspace(data.workspace);
        if (!result.ok) { setError(result.message); return; }
        params.assignment=result.assignment;
      }
      if (!active.current) return;
      const res = await session.call(op,params);
      if (!active.current) return;
      if (res.cleared || res.error==='denied' || res.error==='empty') return onExit();
      if (res.error) { setError(errorText(res.error)); return; }
      if (!res.unchanged) setData(res);
      if (op!=='read' || error===messages.network) setError('');
    } finally {
      guard.current=false;
      if (active.current) setBusy('');
    }
  }
  useEffect(()=>{
    active.current=true;
    const poll=()=>{if (!document.hidden) run('read');};
    const timer=setInterval(poll,8000);
    document.addEventListener('visibilitychange',poll);
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',poll);};
  },[data,error]);
  useEffect(()=>()=>{active.current=false;},[]);
  const {project,submissions,changeLog}=data.workspace;
  const board=readBoard(data.board,{classRoom:true});
  const link=location.origin+location.pathname+'#drive-demo='+id;
  return <div class="page">
    <div class="section-head">
      <h2>담당자 · 공동 입력</h2>
      <button class="btn" onClick={onExit} disabled={!!busy}>담당자 나가기</button>
    </div>
    <section class="panel room">
      <h3>담임 초대</h3>
      <p>담임에게 공통 링크와 해당 반의 번호·암호를 알려 주세요. 이 창을 닫아도 담임들은 입력을 계속할 수 있습니다.</p>
      <div class="row"><input class="input" aria-label="공통 접속 링크" value={link} readOnly onFocus={e=>e.target.select()} />
        <CopyButton text={link} label="공통 링크 복사" primary /></div>
      <div class="room-list">
        {project.currentClasses.map((c,i)=>{
          const d=submissions.find(s=>s.currentClassId===c.currentClassId);
          return <div class="row" key={c.currentClassId}>
            <strong>{c.label}</strong><span>접속 번호 {i+1}</span>
            <span>{d?.status==='submitted'?'검토 완료':'검토 중'} · {d.reviewedCount}/{d.evaluations.length}명</span>
            <div class="row row-end"><CopyButton label={c.label+' 암호 복사'} text={data.codes[i]}/>
              <details><summary>암호 확인</summary><code>{data.codes[i]}</code></details>
            </div>
          </div>;
        })}
      </div>
      <div class="row">
        <button class="btn btn--primary" disabled={!!busy} onClick={()=>run('plan')}>자동 보정</button>
        <button class="btn" disabled={!!busy} onClick={()=>run('lock')}>{data.locked?'입력 잠금 해제':'담임 입력 잠그기'}</button>
        <button class="btn" disabled={!!busy} onClick={()=>run('read')}>새로고침</button>
        <span role="status">{busy || (data.locked?'입력 잠김':'8초마다 변경 확인')+' · 수정 '+changeLog.length+'건'}</span>
      </div>
      {data.pending && <Banner kind="warn">서로 충돌하는 관계가 있습니다. 각 반 담임이 관계를 확인해 주세요.</Banner>}
      {error && <Banner kind="warn">{error}</Banner>}
    </section>
    <section class="panel">
      <h2>학년 현황판 · {data.board.plan.label}</h2>
      <p>담임의 등급과 관계는 자동 반영됩니다. 배정을 바꾸려면 자동 보정을 눌러 주세요.</p>
      <LiveBoardView board={board}/>
    </section>
    <details class="panel"><summary>연습 자료 관리</summary>
      <p>초기화하면 저장한 연습 자료가 지워지고 기존 접속 암호가 만료됩니다. 다음에 담당자가 접속하면 새 연습이 시작됩니다.</p>
      <button class="btn btn--danger" disabled={!!busy} onClick={()=>run('clear')}>연습 자료 초기화</button>
    </details>
  </div>;
}

export function CloudDemo({demo}) {
  const state=useStore();
  const [role,setRole]=useState(demo.role);
  const [code,setCode]=useState('');
  const [admin,setAdmin]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const hr=state.homeroom;
  useEffect(()=>()=>leaveClass(),[]);
  useEffect(()=>{
    if (!hr?.dirty && !hr?.online?.sending) return;
    const warn=e=>{e.preventDefault(); e.returnValue='';};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[hr?.dirty,hr?.online?.sending]);
  async function connect(e) {
    e.preventDefault();
    if (busy || !code.trim()) return;
    setBusy(true); setError('');
    const call=cloudClient(demo.id,role,code.trim());
    const first=await call(role===0?'init':'read');
    setBusy(false);
    if (first.error) { setError(errorText(first.error)); return; }
    setCode('');
    if (role===0) setAdmin({call,first});
    else {
      const peer=cloudPeer(call,first,setError);
      usePeer(peer);
      peer.start();
    }
  }
  return <div class="app"><main class="app-main stack-lg">
    <div class="page-head">
      <h1>반편성 공동 연습</h1>
      <p>가상 학생 136명으로 연습합니다. 입력 내용은 개인 구글 드라이브에 저장됩니다. 실제 학생 이름과 사건 내용은 적지 마세요.</p>
    </div>
    {error && <Banner kind="warn">{error}</Banner>}
    {admin ? <Manager id={demo.id} session={admin} onExit={()=>setAdmin(null)} /> :
      hr?.online ? <Teacher state={state}/> :
      <form class="panel" onSubmit={connect} style={{maxWidth:'600px'}}>
        <label>접속 번호<select class="select" disabled={busy} value={role} onChange={e=>{setRole(Number(e.target.value));setCode('');setError('');}}>
          {[1,2,3,4,5].map(n=><option key={n} value={n}>{n}번 · 현재 {n}반 담임</option>)}
          <option value="0">담당자</option>
        </select></label>
        <SecretField label={role===0?'담당자 접속 암호':'우리 반 접속 암호'} value={code} onInput={setCode} minLength={1}
          hint={role===0?'이 PC에서 ‘공동 연습 시작’을 열었다면 90초 안에 Ctrl+V로 암호를 붙여 넣으세요.':'담당자가 알려 준 우리 반 암호를 붙여 넣으세요.'}/>
        <button class="btn btn--primary" type="submit" disabled={!code.trim()||busy}>{busy?'연결 중…':role===0?'담당자 화면 열기':'우리 반 열기'}</button>
      </form>}
  </main></div>;
}
