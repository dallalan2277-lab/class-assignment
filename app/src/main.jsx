// main.jsx — 앱 시작점. 화면 조합은 ui/App.jsx 가 맡는다.
// 가이드(▶ 가이드 · ? 설명 보기 · 환영 카드)는 TourHost 로 App 의 tourSlot 자리에 꽂는다.
import { render } from 'preact';
import './ui/styles/tokens.css';
import './ui/styles/base.css';
import './ui/styles/components.css';
import { App } from './ui/App.jsx';
import { TourHost } from './ui/TourHost.jsx';
import { demoEndpoint } from './transport/cloudDemo.mjs';
import { CloudDemo } from './ui/screens/CloudDemo.jsx';

const demo = demoEndpoint(location.hash);
render(demo ? <CloudDemo demo={demo} /> : <App tourSlot={(api) => <TourHost api={api} />} />, document.getElementById('app'));
