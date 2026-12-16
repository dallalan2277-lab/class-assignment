// TourHost.jsx — 가이드(▶ 가이드 · ? 설명 보기 · 첫 진입 환영 카드)를 앱 상태 저장소에 연결하는 꽂이.
// main.jsx 에서 <App tourSlot={(api) => <TourHost api={api} />} /> 로 꽂는다.
//  - 머리 줄 [? 설명 보기]·[▶ 가이드], S0 [보정·전체 자동·담임 연습] 단추는 actions.requestTour(kind) 를 부르고,
//    여기서 store.setTourHandler 로 가로채 TourOverlay 를 연다(내장 대체 동작은 쓰지 않는다).
//  - 가이드를 시작하면 TourOverlay 가 onEnterSandbox 로 가상 학생 136명을 넣는다 → appStore 가 지금 작업을 통째로 보관.
//    어떤 길로 끝나든 onExitSandbox 가 한 번 불려 보관한 작업을 그대로 되돌린다.
//  - 단계를 건너뛰어 준비가 비었을 때(onEnsure)는 appStore.tutorialEnsure 가 체험 자료에서만 대신 채운다.
//  - 연습 자료로 자유롭게 살펴보기(가이드 없이): S0 [… 자유롭게 살펴보기] = requestTour(track, { view:'free' }),
//    가이드 바의 [가이드 끄고 자유롭게 살펴보기]는 같은 연습 안에서 바꾼다(자료 그대로).
//    자유롭게 살펴보는 중 [▶ 가이드] = 띠의 [가이드 따라가기], [? 설명 보기] = 연습을 그대로 두고 설명만 겹쳐 연다.
//    S0 의 연습 단추는 언제 눌러도 새 연습(가상 자료를 처음부터)으로 시작한다.
import { useEffect, useRef } from 'preact/hooks';
import { TourOverlay, useTourState } from './tutorial/index.mjs';

export function TourHost({ api }) {
  const { screen, role, store, actions } = api;
  const tour = useTourState();
  const live = useRef(null);
  live.current = { tour, role };

  useEffect(() => {
    store.setTourHandler((req) => {
      const { tour: t, role: r } = live.current;
      if (req.kind === 'help') {
        // 가이드(실습) 중에는 설명 보기를 겹쳐 열지 않는다. 설명 보기가 이미 열려 있으면 닫는다(토글).
        if (t.mode === 'help' || (t.mode === 'free' && t.help)) t.closeHelp();
        else t.openHelp();
        return true;
      }
      // 자유롭게 살펴보는 중의 [▶ 가이드]: 지금 연습 자료 그대로 가이드를 다시 따라간다
      if (req.kind === 'tutorial' && t.mode === 'free') { t.followGuide(); return true; }
      // req.track: 'repair'(보정) | 'coordinator'(전체 자동) | 'homeroom'(담임). [▶ 가이드]는 appStore 가 지금 방식에 맞춰 골라 준다.
      if (req.track && req.view === 'free') { t.startFree(req.track); return true; }
      if (req.track) { t.startCoach(req.track); return true; }
      if (req.kind === 'tutorial') { t.startCoach((req.role ?? r) === 'homeroom' ? 'homeroom' : 'coordinator'); return true; }
      return false;
    });
    return () => store.setTourHandler(null);
  }, []);

  // 연습 중에는 App 이 창 닫기 확인을 하지 않는다(가상 자료뿐이라서). 보관해 둔 선생님 자료에 저장하지 않은 작업이 있으면 여기서 묻는다.
  const guardClose = !!store.practiceHidesUnsaved?.();
  useEffect(() => {
    if (!guardClose || typeof window === 'undefined') return undefined;
    const ask = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [guardClose]);

  return (
    <TourOverlay
      {...tour.overlayProps}
      onStartCoach={(track) => {
        // 환영 카드에서 고른 가이드도 진행 중인 작업(파일 암호화 등)이 있으면 끝난 뒤에 시작한다.
        const busy = store.tourBlockedBy?.();
        if (busy) { actions.say('warn', `${String(busy).replace(/[…\s]+$/, '')}… 이 일이 끝나면 가이드를 열 수 있습니다. 잠시 뒤 다시 눌러 주세요.`); return; }
        tour.overlayProps.onStartCoach(track);
      }}
      screen={screen}
      onNavigate={actions.go}
      onEnterSandbox={actions.enterTutorialSandbox}
      onExitSandbox={actions.exitTutorialSandbox}
      onEnsure={(key, ctx) => actions.tutorialEnsure(key, ctx)}
      getFacts={() => store.practiceFacts()}
      onView={(view) => actions.setTutorialView(view)}
    />
  );
}
