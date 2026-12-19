// BaseDiagnosis.jsx — [G2A] "무엇이 문제인가": 기초 배정안 진단(검증기 diagnoseBase 결과).
//   꼭 고쳐야 할 문제(필수 위반) 목록 · 권장 조건 충돌 · 지도 부담이 몰린 반. 등급·석차 값은 문장에 넣지 않는다.
import { violationLines, preferBrokenText, burdenCriteriaText } from '../state/teacherText.mjs';
import { warningText } from './MetricsTable.jsx';

const MAX = 10;

function Lines({ items, empty }) {
  if (!items.length) return <p class="small muted">{empty}</p>;
  return (
    <ul>
      {items.slice(0, MAX).map((t, i) => <li key={i}>{t}</li>)}
      {items.length > MAX ? <li class="muted">그 밖에 {items.length - MAX}건이 더 있습니다.</li> : null}
    </ul>
  );
}

export function BaseDiagnosis({ diag, names }) {
  const d = diag.diagnosis;
  const hard = violationLines(d.hard.violations, names);
  const prefer = d.prefer.broken.map((b) => preferBrokenText(b, names));
  const burden = d.burden.map((w) => warningText(w, names.cls));
  return (
    <div class="stack" data-tour="s3-base-diagnosis" aria-live="polite">
      <h3>무엇이 문제인가</h3>
      {d.counts.hard
        ? <div class="banner banner--warn" role="status"><p class="banner-title">기초 배정안에 꼭 고쳐야 할 문제(필수 조건 위반)가 {d.counts.hard}건 있습니다.</p><Lines items={hard} empty="" /></div>
        : <div class="banner banner--ok" role="status"><p class="banner-title">기초 배정안에 꼭 고쳐야 할 문제가 없습니다.</p></div>}
      <div class="grid-2 diagnosis-grid">
        <div class="stack">
          <p class="row"><strong>권장 조건 충돌</strong><span class={`badge ${d.counts.prefer ? 'badge--warn' : 'badge--ok'}`}>{d.counts.prefer}건</span></p>
          <Lines items={prefer} empty="되도록 떨어뜨리거나 함께 두어 달라는 요청은 모두 지켜지고 있습니다." />
        </div>
        <div class="stack">
          <p class="row"><strong>지도 부담이 몰린 반</strong><span class={`badge ${d.counts.burden ? 'badge--warn' : 'badge--ok'}`}>{d.counts.burden}건</span></p>
          <p class="small muted">{burdenCriteriaText(diag.criteria)}</p>
          <Lines items={burden} empty="지도 부담이 한 반에 몰린 곳은 없습니다." />
        </div>
      </div>
    </div>
  );
}
