// main.jsx — 앱 시작점.
// 기본 화면은 공동 편집 표(ui/screens/SharedSheet.jsx). 옛 단계형 화면은 주소에 ?classic 이 있을 때만 연다
// (옛 #live= · #join= · #drive-demo= 링크는 ?classic 없이도 옛 화면으로).
// 두 화면을 동적 import 로 나눠, Firebase 코드가 옛 화면 묶음에 들어가지 않게 한다.
import { render } from 'preact';
import './ui/styles/tokens.css';
import './ui/styles/base.css';
import './ui/styles/components.css';

const root = document.getElementById('app');
const classic = new URLSearchParams(location.search).has('classic') || /^#(live|join|drive-demo)=/.test(location.hash);

if (classic) {
  Promise.all([import('./ui/App.jsx'), import('./ui/TourHost.jsx'), import('./transport/cloudDemo.mjs'), import('./ui/screens/CloudDemo.jsx')])
    .then(([{ App }, { TourHost }, { demoEndpoint }, { CloudDemo }]) => {
      const demo = demoEndpoint(location.hash);
      render(demo ? <CloudDemo demo={demo} /> : <App tourSlot={(api) => <TourHost api={api} />} />, root);
    });
} else {
  import('./ui/screens/SharedSheet.jsx').then(({ SharedSheet }) => render(<SharedSheet />, root));
}
