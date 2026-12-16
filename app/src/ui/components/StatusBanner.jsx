// StatusBanner.jsx — 상태를 한 문장으로 알려 주는 배너 모음
//   OneClickStatus : 원클릭 편성 준비·결과 문장(05 §4.3 표의 문장 그대로)
//   StaleBanner    : 입력이나 설정이 바뀌어 편성안을 다시 봐야 할 때
//   LiveStatusLine : 협의회 참여 화면의 실시간/확인 중/끊김 상태 줄
//   FallbackBanner : 다른 기기 실시간 열람이 아직 안 되는 학교망에서의 정직한 안내
// 오류 문장은 계산 쪽의 message 를 그대로 쓰지 않고 teacherText.mjs 가 학생·반 이름으로 새로 만든다(내부 키·ID 노출 금지).
import { fmtTime } from './common.jsx';
import { preflightIssueLines, blockedRunText, solverConflictText, GENERIC_RUN_ERROR_TEXT, RUN_INPUT_CHANGED_TEXT, RUN_RESULT_OUTDATED_TEXT, incompatiblePlanText } from '../state/teacherText.mjs';

function Sentence({ kind, children, extra }) {
  return <div class={`banner banner--${kind}`} role="status" data-tour="s3-status-banner"><p class="banner-title">{children}</p>{extra}</div>;
}

export function OneClickStatus({ dash, run, classLabel, studentName, targetName, onRetryLonger, readyText }) {
  const names = { student: studentName, cls: targetName ?? ((id) => id) };
  const blockers = dash?.blockers ?? [];
  const out = [];
  for (const b of blockers) {
    if (b.code === 'NOT_SUBMITTED') {
      const names = (b.classes ?? dash.notSubmittedClasses ?? []).map((c) => classLabel(typeof c === 'string' ? c : c.currentClassId));
      out.push(<Sentence kind="warn" key="ns">{names.join('·')}의 제출 완료가 필요합니다.</Sentence>);
    } else if (b.code === 'OPEN_CONFLICTS') {
      const n = b.conflictKeys?.length ?? dash.conflicts.filter((c) => c.status === 'open').length;
      out.push(<Sentence kind="warn" key="oc">관계 충돌 {n}건을 먼저 정해 주세요.</Sentence>);
    } else if (b.code === 'INCONSISTENT_RESOLUTIONS') {
      const n = b.issues?.length ?? dash.conflicts.filter((c) => c.status === 'inconsistent').length;
      out.push(<Sentence kind="error" key="ir">관계 충돌 해소 결정 {n}건이 서로 맞지 않습니다(같은 관계를 한 곳에서는 유지, 다른 곳에서는 제외). 다시 정해 주세요.</Sentence>);
    }
  }
  if (out.length) return <div class="stack">{out}</div>;

  const st = run?.status;
  if (st === 'blocked') {
    if (run.code === 'NOT_READY' || run.code === 'MISSING_EVALUATION') {
      const n = run.studentIds?.length ?? 0;
      return <Sentence kind="warn">아직 검토하지 않은 등급이 {n ? `${n}명` : '일부'} 있습니다(검토 전 0은 확정 0이 아닙니다).</Sentence>;
    }
    return <Sentence kind="error">{blockedRunText(run)}</Sentence>;
  }
  if (st === 'error') return <Sentence kind="error">{GENERIC_RUN_ERROR_TEXT}</Sentence>;
  if (st === 'cancelled') return <Sentence kind="neutral">편성을 취소했습니다. 만들어 둔 안은 그대로입니다.</Sentence>;
  // [F4] 계산하는 동안 자료가 바뀌어 결과를 버렸거나, 끝난 결과가 지금 자료와 맞지 않을 때
  if (st === 'discarded') return <Sentence kind="warn">{RUN_INPUT_CHANGED_TEXT.full}</Sentence>;
  if (st === 'outdated') return <Sentence kind="warn">{RUN_RESULT_OUTDATED_TEXT.full}</Sentence>;
  if (st === 'done') {
    const d = run.diagnosis ?? {};
    if (run.resultStatus === 'NOT_READY') {
      const ids = new Set((d.issues ?? []).flatMap((i) => i.studentIds ?? []));
      return <Sentence kind="warn">아직 검토하지 않은 등급이 {ids.size ? `${ids.size}명` : '일부'} 있습니다(검토 전 0은 확정 0이 아닙니다).</Sentence>;
    }
    if (run.resultStatus === 'INFEASIBLE' && d.source === 'preflight') {
      const lines = preflightIssueLines((d.issues ?? []).filter((i) => i.severity === 'error'), names);
      return (
        <Sentence kind="error" extra={<><ul>{lines.map((t, k) => <li key={k}>{t}</li>)}</ul><p class="small">필수 조건은 자동으로 풀지 않습니다. 설정이나 관계를 고친 뒤 다시 눌러 주세요.</p></>}>
          지금 조건으로는 반을 나눌 수 없습니다:
        </Sentence>
      );
    }
    if (run.resultStatus === 'INFEASIBLE' && d.source === 'solver') {
      return (
        <Sentence kind="error" extra={<>
          <ul>
            {(d.conflict ?? []).map((c, k) => <li key={k}>{solverConflictText(c, names)}</li>)}
            {!(d.conflict ?? []).length ? <li>관계나 학급 고정을 빼고 보아도, 정원(또는 꼭 지킬 남녀 수 범위)만으로 반을 나눌 수 없습니다. 준비 화면에서 정원을 확인해 주세요.</li> : null}
          </ul>
          {d.partial ? <p class="small">이 목록은 일부일 수 있습니다.</p> : null}
          <p class="small">필수 조건은 자동으로 풀지 않습니다. 담임 선생님과 상의해 관계를 고친 뒤 다시 눌러 주세요.</p>
        </>}>
          계산으로 확인한 결과, 아래 조건들을 동시에 지키는 편성은 없습니다:
        </Sentence>
      );
    }
    if (run.resultStatus === 'INFEASIBLE') return <Sentence kind="error">만든 안이 모두 독립 검증을 통과하지 못해 버렸습니다. 다시 눌러 주세요.</Sentence>;
    if (run.resultStatus === 'UNKNOWN') {
      return (
        <Sentence kind="warn" extra={<button type="button" class="btn" onClick={onRetryLonger}>시간을 늘려 다시 찾기</button>}>
          정해진 시간 안에 조건을 모두 지키는 안을 찾지 못했습니다. <strong>불가능하다는 뜻은 아닙니다.</strong>
        </Sentence>
      );
    }
    if (run.resultStatus === 'OPTIMAL') return <Sentence kind="ok">조건을 모두 지키면서 더 균형 잡힌 안이 없음이 확인되었습니다.</Sentence>;
    if (run.resultStatus === 'FEASIBLE') return <Sentence kind="ok">조건을 모두 지킨 초안을 만들었습니다(가장 좋은 안이라는 증명은 아닙니다).</Sentence>;
  }
  if (dash?.readyForOneClick) {
    if (readyText === false) return null; // [G2A] 보정 방식은 자기 문장을 따로 보여 준다
    return <Sentence kind="info">{readyText ?? '모든 반이 제출했고 충돌도 정리되었습니다. 아래 [자동 반편성 생성]을 누르면 됩니다.'}</Sentence>;
  }
  return null;
}

/** 편성안을 만든 뒤 입력(제출·충돌 결정)이나 설정이 바뀌었을 때. */
export function StaleBanner({ ctx, classLabel, onGoCollect }) {
  if (!ctx?.stale) return null;
  const reasons = [];
  for (const r of ctx.staleReasons) {
    if (r.code === 'NEWER_SUBMISSION') reasons.push(`${r.currentClassId ? classLabel(r.currentClassId) : '어느 반'}이(가) 이 안을 만든 뒤 새로 제출했습니다.`);
    else if (r.code === 'CONFLICT_RESOLUTION_CHANGED') reasons.push('관계 충돌 결정이 이 안을 만든 뒤 바뀌었습니다.');
    else reasons.push('입력 자료가 이 안을 만든 뒤 바뀌었습니다.');
  }
  if (ctx.incompatible) reasons.push('새 학급 구성이 이 안을 만든 뒤 바뀌었습니다. 이 안은 예전 학급 구성으로 만든 안입니다.');
  if (ctx.baseStale) reasons.push('기초 배정안을 이 안을 만든 뒤 다시 가져왔습니다. 이 안은 예전 기초 배정안으로 만든 안입니다.');
  if (ctx.settingsStale && !ctx.baseStale) reasons.push('보정 기준이 이 안을 만든 뒤 바뀌었습니다. 기준을 원래대로 되돌리거나 다시 보정해 주세요.');
  else if (ctx.settingsChanged) reasons.push(ctx.baseStale ? '기초 배정안과 함께 새 학급 설정도 바뀌었습니다.' : '학급 수·정원·성비·우선순위·보정 기준 같은 설정이 이 안을 만든 뒤 바뀌었습니다.');
  return (
    <div class="banner banner--warn" role="alert">
      <p class="banner-title">다시 검토가 필요합니다 — 이 편성안은 예전 자료로 만든 것입니다.{ctx.plan?.status === 'confirmed' ? ' 확정한 안이지만 다시 확인이 필요합니다.' : ''}</p>
      <ul>{reasons.map((t, i) => <li key={i}>{t}</li>)}</ul>
      <p>이 안으로는 최종 확정할 수 없습니다. 수합 화면에서 {ctx.meta?.mode === 'repair' ? '다시 보정해' : '다시 자동 편성해'} 주세요.</p>
      {onGoCollect ? <button type="button" class="btn" onClick={onGoCollect}>수합 화면으로 가기</button> : null}
    </div>
  );
}

/**
 * [F4] 예전 학급 구성으로 만든 안: 내용을 그리지 않고(학생이 화면에서 조용히 빠지지 않게) 수합 화면으로만 안내한다.
 * S4·S5·S6·S9 가 함께 쓴다.
 */
export function IncompatibleBanner({ ctx, onGoCollect }) {
  if (!ctx?.incompatible) return null;
  return (
    <div class="banner banner--warn" role="alert" data-testid="plan-incompatible">
      <p class="banner-title">{incompatiblePlanText(ctx.meta?.mode)}</p>
      {onGoCollect ? <div class="row"><button type="button" class="btn btn--primary" onClick={onGoCollect}>수합 화면으로 가기</button></div> : null}
    </div>
  );
}

/** 협의회 참여 화면 상태 줄. isLive 일 때만 "실시간"이라고 쓴다. */
export function LiveStatusLine({ display }) {
  const v = display?.version ?? '—';
  const at = fmtTime(display?.lastSyncAt);
  if (display?.isLive) return <p class="status-line status-line--live" data-tour="s7-status-line" role="status">● 실시간 v{v} · {at}</p>;
  if (display?.status === 'disconnected' || display?.status === 'ended' || display?.status === 'rejected') {
    return <p class="status-line status-line--lost" data-tour="s7-status-line" role="alert">○ 연결 끊김 · 마지막 동기화 v{v} · {at} — 이 화면은 최신이 아닐 수 있습니다</p>;
  }
  return <p class="status-line status-line--checking" data-tour="s7-status-line" role="status">◐ 최신 상태 확인 중 · 마지막 확인 v{v} · {at}</p>;
}

export function FallbackBanner() {
  return (
    <div class="banner banner--warn" role="status" data-tour="s6-connection-banner">
      <p class="banner-title">⚠ 지금은 같은 PC 전자칠판 모드입니다. '각 선생님 기기에서 실시간 열람' 기능은 이 학교망에서 아직 동작하지 않습니다(임시 대안).</p>
      <p>교무실 큰 화면이나 전자칠판에 [전자칠판 창 열기]로 띄운 화면을 함께 보면서 협의해 주세요.</p>
    </div>
  );
}
