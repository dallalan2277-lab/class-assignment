// S6 — 실시간 현황판(담당자): 저장소 연결 → 암호 정하고 공유 켜기 → 담임에게 보이는 화면 미리보기.
// 담임 선생님은 받은 링크(#live=…)와 암호로 SLiveView 화면을 연다.
import { actions } from '../state/appStore.mjs';
import { LiveSharePanel } from '../components/LiveSharePanel.jsx';

export function S6LiveBoard({ state }) {
  return (
    <div class="page" data-testid="s6-liveboard">
      <div class="page-head">
        <h1>실시간 현황판</h1>
        <p><strong>공유를 켜면 담임 선생님들이 각자 기기에서 지금 편성안을 함께 봅니다.</strong></p>
        <p class="small">[직접 고치기]에서 학생을 옮기면 몇 초 안에 담임 화면에도 반영됩니다.</p>
      </div>
      <LiveSharePanel state={state} />
      <div class="row">
        <button type="button" class="btn" onClick={() => actions.go('S5')}>직접 고치기로</button>
        <button type="button" class="btn" onClick={() => actions.go('S9')}>최종 확정으로</button>
      </div>
    </div>
  );
}
