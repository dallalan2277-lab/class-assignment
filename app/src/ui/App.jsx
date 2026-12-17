// App.jsx — 화면 조합. 머리 줄 + 알림 + 화면(S0~S9) + 가이드 꽂는 자리(tourSlot).
//
// 가이드(TourOverlay) 연결:  <App tourSlot={(api) => <Tour api={api} />} />
//   api = { screen, role, store, actions }  ·  tourSlot 은 vnode 를 그대로 넘겨도 된다.
//   [? 설명 보기]·[▶ 가이드]·S0 체험 버튼은 actions.requestTour(kind) 를 부르고,
//   store.setTourHandler(fn) 로 가로채지 않으면 내장 동작(화면별 설명 펼치기·가상 자료 체험)을 한다.
import { useEffect, useState } from 'preact/hooks';
import { useStore, store, actions } from './state/useStore.mjs';
import { Icon } from './components/common.jsx';
import { HeaderNav } from './components/HeaderNav.jsx';
import { S0Home } from './screens/S0Home.jsx';
import { S1Setup } from './screens/S1Setup.jsx';
import { S2Homeroom } from './screens/S2Homeroom.jsx';
import { S3Collect } from './screens/S3Collect.jsx';
import { S4Dashboard } from './screens/S4Dashboard.jsx';
import { S5Editor } from './screens/S5Editor.jsx';
import { S6LiveBoard } from './screens/S6LiveBoard.jsx';
import { S9Finalize } from './screens/S9Finalize.jsx';
import { SLiveView } from './screens/SLiveView.jsx';
import { boardIdFromHash, boardIdOf } from '../transport/liveBoard.mjs';
import { JoinLink, JoinPage, RoomBar, Teacher } from './components/OnlineRoom.jsx';
import { parseRoom } from '../transport/classRoom.mjs';
import { liveActions } from './state/liveShare.mjs';

const hashNow = () => (typeof window !== 'undefined' ? window.location.hash : '');
/** 담당자용 연결 링크(#live-store=배포 ID): 한 번 열면 이 브라우저가 저장소 주소를 기억한다. */
function takeStoreLink() {
  const m = /^#live-store=(.+)$/.exec(hashNow());
  if (!m) return false;
  const ok = !!boardIdOf(m[1]) && liveActions.connect(m[1]).ok;
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return ok;
}

const SCREENS = { S0: S0Home, S1: S1Setup, S2: S2Homeroom, S3: S3Collect, S4: S4Dashboard, S5: S5Editor, S6: S6LiveBoard, S9: S9Finalize };

/** 화면별 내장 설명([? 설명 보기]). 가이드가 연결되면 가이드 쪽 설명이 대신 열린다. */
const HELP = {
  S0: ['맡은 역할을 고르면 그 역할의 화면으로 갑니다.', '처음이라면 아래 "체험하기"로 가상 학생 자료를 써서 미리 해 볼 수 있습니다. 체험이 끝나면 하던 작업이 그대로 돌아옵니다.', '공동 입력은 담당자와 담임의 기기를 직접 연결합니다. 별도의 보기 전용 공유를 켜면 구글 저장소에 현황판이 올라갑니다. 이어서 하려면 작업 파일로 저장해 두세요.'],
  S1: ['학생 명단(엑셀·CSV)을 불러오면 반별 인원을 요약해 보여 줍니다.', '새 학급 수와 정원, 성비 기준을 정한 뒤, 반별 비밀번호를 정해 배포 파일을 만들어 담임 선생님께 드립니다.', '성적은 쓰지 않아도 됩니다. 쓰려면 "성적 미사용" 체크를 풀고 성적 파일을 불러옵니다.'],
  S2: ['학생마다 학교생활 종합 등급 하나(−3 ~ +3)를 고릅니다. 아직 보지 않은 학생은 "미검토"로 따로 표시됩니다.', '꼭 떨어뜨리거나 함께 두어야 하는 학생이 있으면 관계로 등록합니다.', '공동 입력은 검토 완료를 누르면 담당자에게 반영됩니다. 파일 방식에서는 제출 파일을 만들어 전달하세요.'],
  S3: ['담임 선생님들의 제출 파일을 한꺼번에 끌어다 놓으면 반별 비밀번호로 자동으로 엽니다.', '같은 두 학생에 대해 "분리"와 "동반"이 같이 들어오면 충돌입니다. 프로그램이 대신 고르지 않으니 직접 정해 주세요.', '모든 반이 제출하고 충돌이 정리되면 [자동 반편성 생성]이 켜집니다. 필수 조건은 자동으로 풀리지 않습니다.'],
  S4: ['막대 하나가 한 반입니다. 왼쪽이 −3, 오른쪽이 +3이며 구간을 누르면 학생을 볼 수 있습니다.', '양(+)과 음(−)은 따로 봅니다. 둘을 합친 숫자 하나로 판단하지 않습니다.', '"남은 차이 설명"을 펼치면 반 사이에 차이가 남은 까닭을 볼 수 있습니다. [비교할 안 더 만들기]로 다른 안과 나란히 비교할 수 있습니다.'],
  S5: ['학생을 누르면 고르고, 다른 반 학생을 누르면 맞바꾸기 미리보기가 나옵니다. 한쪽만 고르고 다른 반의 [여기로 옮기기]를 누르면 옮기기입니다.', '🔗 표시가 있는 학생은 필수 동반 묶음이라 함께 움직입니다.', '미리보기가 "불가"이면 필수 조건에 걸린 것이라 적용되지 않습니다. 잘못 바꿨으면 [되돌리기]를 누르세요.'],
  S6: ['담임 선생님들이 각자 기기에서 지금 편성안을 함께 보는 현황판을 엽니다.', '암호를 정하고 [공유 켜기]를 누른 뒤, 링크와 암호를 담임 선생님들에게 알려 줍니다. 학생을 옮기면 몇 초 안에 담임 화면에도 반영됩니다.', '현황판에는 이름·반 배정과 함께 등급·성적·관계가 올라갑니다. 회의가 끝나면 [현황판 비우기]를 눌러 지워 주세요.'],
  S9: ['독립 검증을 다시 실행해 필수 조건을 모두 지켰는지, 최신 제출 자료로 만든 안인지 확인합니다.', '확인 칸에 체크하고 [최종 확정]을 누르면 그 안은 더 고칠 수 없습니다.', '게시용 파일에는 등급·성적·관계가 들어가지 않습니다. 끝나면 작업 파일을 저장하고 세션을 끝내 주세요.'],
};

export function App({ tourSlot = null }) {
  const state = useStore();
  const { screen, role } = state;
  // 담임용 링크(#live=배포 ID)로 열면 보기 전용 현황판만 보여 준다.
  const [room,setRoom] = useState(() => parseRoom(hashNow()));
  const [liveId, setLiveId] = useState(() => boardIdFromHash(hashNow()));
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    // 담당자용 연결 링크: 저장소를 기억하고 담당자 역할로 현황판 화면을 연다.
    const openStore = () => { if (takeStoreLink()) { if (store.get().role !== 'coordinator') actions.setRole('coordinator'); actions.go('S6'); } };
    openStore();
    const onHash = () => {
      if (store.get().homeroom?.online) return;
      setRoom(parseRoom(hashNow()));
      openStore(); setLiveId(boardIdFromHash(hashNow())); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => { if (typeof window !== 'undefined') window.scrollTo(0, 0); }, [screen]);
  // 자료를 어디에도 저장하지 않으므로, 저장하지 않은 작업이 있으면 창을 닫기 전에 한 번 묻는다(체험 중에는 묻지 않는다).
  const unsaved = !state.tutorial?.active && (!!state.homeroom?.dirty || !!state.project);
  useEffect(() => {
    if (!unsaved || typeof window === 'undefined') return undefined;
    const ask = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [unsaved]);

  if (room && !state.project) return <JoinPage room={room} state={state}/>;
  if (state.homeroom?.online?.local) return <div class="app"><main class="app-main"><Teacher state={state}/></main></div>;
  if (liveId) return <SLiveView key={liveId} boardId={liveId} />;

  const Screen = SCREENS[screen] ?? S0Home;
  const help = HELP[screen];
  const slot = typeof tourSlot === 'function' ? tourSlot({ screen, role, store, actions }) : tourSlot;
  const n = state.notice;

  return (
    <div class="app" data-screen={screen} data-role={role ?? ''}>
      <a class="sr-only" href="#main">본문으로 건너뛰기</a>
      <HeaderNav state={state} />
      {state.tutorial?.active && !tourSlot ? (
        <div class="ribbon" role="status">
          <span><strong>가상 학생 자료로 체험 중입니다.</strong> 여기서 하는 일은 실제 작업에 영향을 주지 않습니다.</span>
          <button type="button" class="btn" onClick={actions.exitTutorialSandbox}>체험 끝내고 돌아가기</button>
        </div>
      ) : null}
      {state.busy ? <div class="busy-bar" role="status" aria-live="polite">{state.busy}</div> : null}
      {n ? (
        <div class={`notice-bar banner banner--${n.kind === 'error' ? 'error' : n.kind === 'warn' ? 'warn' : n.kind === 'ok' ? 'ok' : 'info'}`} role={n.kind === 'error' ? 'alert' : 'status'}>
          <Icon name={n.kind === 'error' ? 'blocked' : n.kind === 'warn' ? 'worse' : n.kind === 'ok' ? 'ok' : 'info'} />
          <p>{n.text}</p>
          <button type="button" class="btn btn--ghost" onClick={actions.clearNotice}>닫기</button>
        </div>
      ) : null}
      <main class="app-main" id="main">
        {state.helpOpen && help ? (
          <aside class="help" aria-label="이 화면 설명">
            <div class="row">
              <Icon name="info" /><h2>이 화면에서 하는 일</h2>
              <button type="button" class="btn btn--ghost row-end" onClick={actions.toggleHelp}>설명 닫기</button>
            </div>
            <ul>{help.map((t, i) => <li key={i}>{t}</li>)}</ul>
          </aside>
        ) : null}
        <RoomBar state={state}/>
        {screen === 'S2' && !state.homeroom && !state.tutorial?.active && <JoinLink/>}
        <Screen state={state} />
      </main>
      {slot}
    </div>
  );
}
