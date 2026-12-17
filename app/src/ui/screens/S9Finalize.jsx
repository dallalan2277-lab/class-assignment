// S9 — 최종 확정: 독립 검증 다시 실행 → 최신 자료인지 확인 → 선생님이 직접 체크 → 확정 → 엑셀 내보내기 → 작업 파일 저장·세션 끝내기
import { useState } from 'preact/hooks';
import { actions, selectors, MIN_PASSWORD_LENGTH } from '../state/appStore.mjs';
import { lookupsOf } from '../state/lookups.mjs';
import { StaleBanner, IncompatibleBanner } from '../components/StatusBanner.jsx';
import { MetricsTable, warningText } from '../components/MetricsTable.jsx';
import { violationLines, academicUnitOf } from '../state/teacherText.mjs';
import { ActionButton, SlidingSeg, Banner, ConfirmModal, SecretField, fmtTime } from '../components/common.jsx';
import { PlanTabs } from './S4Dashboard.jsx';

function FileAction({ run, ...props }) {
  const [status, setStatus] = useState('idle');
  const execute = async () => {
    setStatus('loading');
    let ok = false;
    try { ok = (await run()).ok; }
    finally { setStatus(ok ? 'done' : 'idle'); }
  };
  return <ActionButton {...props} loading={status === 'loading'} done={status === 'done'} onClick={execute} />;
}

/**
 * 3. 결과 내려받기. [F4] 내려받는 안은 언제나 최종 출력 대상(마지막으로 확정한 안) 하나다.
 * 확정한 뒤 자료(기초 배정안·제출·보정 기준·학급 구성)가 바뀌었으면 모든 내려받기를 끄고 이유를 보여 준다
 * (저장소의 내보내기 함수도 같은 조건을 다시 검사한다).
 * @param {object} p { exp: selectors.exportReady 결과, target: 최종 출력 대상 ctx|null, showTarget, academic, hasBase, onGoCollect }
 */
function ExportPanel({ exp = null, target = null, showTarget = false, academic, hasBase = false, onGoCollect = null }) {
  const ready = !!exp?.ok;
  const blocked = exp?.code === 'STALE';
  const [format, setFormat] = useState('xlsx');
  const [withGrade, setWithGrade] = useState(false);
  const [withScore, setWithScore] = useState(false);
  const [agree, setAgree] = useState(false);
  const sensitive = [withGrade ? 'schoolLifeGrade' : null, withScore && academic ? 'score' : null].filter(Boolean);
  const needAgree = sensitive.length > 0;
  return (
    <section class="panel" aria-labelledby="s9-export" data-tour="s9-export-panel">
      <h2 id="s9-export" class="row"><span class="step-number">3.</span> 결과 내려받기</h2>
      {blocked ? (
        <Banner kind="warn" title="확정한 뒤 자료가 바뀌어 내려받을 수 없습니다.">
          <p>{exp.message}</p>
          {onGoCollect ? <div class="row"><button type="button" class="btn" onClick={onGoCollect}>{target?.meta?.mode === 'repair' ? '수합 화면에서 다시 보정' : '수합 화면에서 다시 자동 편성'}</button></div> : null}
        </Banner>
      ) : !ready ? <Banner kind="neutral"><p>편성안을 최종 확정하면 내려받을 수 있습니다.</p></Banner> : null}
      {target && showTarget ? <p class="small">내려받는 안: <strong>{target.meta?.label ?? target.plan.planId}</strong>(마지막으로 확정한 안)</p> : null}
      <SlidingSeg aria-label="파일 형식" value={format} onChange={setFormat}
        options={[{ value: 'xlsx', label: '엑셀(.xlsx)' }, { value: 'csv', label: 'CSV' }]} />
      <div class="grid-2">
        <div class="subblock">
          <h3>게시용</h3>
          <p class="muted" data-export-columns="public">새 반·새 번호·이름만 들어갑니다. 성별·이전 반·이전 번호·등급·성적·관계는 들어가지 않습니다.</p>
          <div class="row"><FileAction class="btn btn--primary" disabled={!ready} run={() => actions.exportResult({ kind: 'public', format })}>게시용 내려받기</FileAction></div>
        </div>
        <div class="subblock">
          <h3>교사용</h3>
          <p class="muted" data-export-columns="teacher">기본으로 새 반·새 번호·이름·성별·이전 반·이전 번호가 들어갑니다.{hasBase ? " 기초 배정안이 있어 '기초 배정 반'·'변경' 열과, 엑셀이면 바꾼 학생의 근거를 적은 '변경 내역' 시트가 함께 들어갑니다." : ''} 아래 민감 항목은 학교에서 허용한 경우에만 골라 넣어 주세요.</p>
          <label class="check"><input type="checkbox" checked={withGrade} onChange={(e) => { setWithGrade(e.currentTarget.checked); setAgree(false); }} /> 학교생활 종합 등급 열 넣기</label>
          {academic
            ? <label class="check"><input type="checkbox" checked={withScore} onChange={(e) => { setWithScore(e.currentTarget.checked); setAgree(false); }} /> 성적 열 넣기</label>
            : <p class="small muted">성적을 쓰지 않는 편성이라 성적 열은 넣을 수 없습니다.</p>}
          {needAgree ? <label class="check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.currentTarget.checked)} /> 이 파일에 민감한 항목이 들어가며, 담임 선생님들끼리만 보관·전달한다는 것을 확인했습니다.</label> : null}
          <div class="row">
            <FileAction class="btn" disabled={!ready || (needAgree && !agree)} run={() => actions.exportResult({ kind: 'teacher', format, approvedSensitiveFields: sensitive })}>교사용 내려받기</FileAction>
            {hasBase && format === 'csv' ? <FileAction class="btn" disabled={!ready} run={() => actions.exportChanges({ format: 'csv' })}>변경 내역만 CSV로 내려받기</FileAction> : null}
          </div>
          {hasBase && format === 'csv' ? <p class="small muted">CSV는 표 하나만 담을 수 있어, 바꾼 학생의 근거를 적은 변경 내역은 따로 내려받습니다.</p> : null}
        </div>
      </div>
    </section>
  );
}

function SessionPanel({ state }) {
  const [key, setKey] = useState('');
  const [wipe, setWipe] = useState(false);
  return (
    <section class="panel" aria-labelledby="s9-end" data-tour="s9-end-session">
      <h2 id="s9-end" class="row"><span class="step-number">4.</span> 작업 파일 저장과 세션 끝내기</h2>
      <p class="muted">이 프로그램은 명단·편성안을 브라우저에 남기지 않습니다. 나중에 이어서 보려면 작업 파일로 저장해 두세요. 실시간 현황판을 공유했다면 올라간 현황판은 [⑤ 현황판]의 [현황판 비우기]로 따로 지웁니다. 반별 비밀번호는 작업 파일에 들어가지 않습니다.</p>
      <SecretField label={`작업 파일 비밀번호(${MIN_PASSWORD_LENGTH}자 이상)`} value={key} onInput={setKey} minLength={MIN_PASSWORD_LENGTH} hint="이 비밀번호를 잊으면 작업 파일을 열 수 없습니다." narrow />
      <div class="row">
        <FileAction class="btn" disabled={key.length < MIN_PASSWORD_LENGTH || !!state.busy} run={async () => { const r = await actions.saveWorkspace(key); if (r.ok) setKey(''); return r; }}>작업 파일 저장</FileAction>
        <button type="button" class="btn btn--danger" onClick={() => setWipe(true)}>세션 끝내기(이 창의 자료 지우기)</button>
      </div>
      {wipe ? (
        <ConfirmModal title="이 창의 자료를 모두 지울까요?" confirmLabel="모두 지우고 끝내기" danger onConfirm={() => { setWipe(false); actions.wipeAll(); }} onCancel={() => setWipe(false)}>
          <p>명단·제출 자료·편성안이 이 창에서 모두 지워집니다. 작업 파일을 저장하지 않았다면 되살릴 수 없습니다.</p>
          <p class="muted">이미 내려받은 엑셀·작업 파일은 PC에 그대로 남습니다. 실시간 현황판 공유는 꺼지지만 이미 올라간 현황판은 남으니, 지우려면 먼저 [⑤ 현황판]에서 [현황판 비우기]를 눌러 주세요.</p>
        </ConfirmModal>
      ) : null}
    </section>
  );
}

export function S9Finalize({ state }) {
  const ctx = selectors.ctx(state);
  const rep = selectors.report(state);
  const L = lookupsOf(state.collector?.project ?? state.project);
  const [agree, setAgree] = useState(false);
  const [asking, setAsking] = useState(false);

  if (!ctx || (!rep && !ctx.incompatible)) {
    return (
      <div class="page">
        <div class="page-head"><h1>최종 확정</h1></div>
        <Banner kind="warn" title="아직 만든 편성안이 없습니다.">
          <div class="row"><button type="button" class="btn btn--primary" onClick={() => actions.go('S3')}>수합 화면으로 가기</button></div>
        </Banner>
        <ExportPanel exp={null} academic={false} />
        {state.collector ? <SessionPanel state={state} /> : null}
      </div>
    );
  }

  const exp = selectors.exportReady(state);
  const finalId = selectors.finalPlanId(state);
  const target = finalId ? selectors.ctx(state, finalId) : null;
  const confirmedCount = state.planOrder.filter((id) => state.plans[id]?.status === 'confirmed').length;
  const hasBase = !!(state.collector?.project ?? state.project)?.baseAssignment;
  const exportPanel = (
    <ExportPanel
      exp={exp} target={target} showTarget={!!target && (confirmedCount > 1 || finalId !== ctx?.plan.planId)}
      academic={!!(state.collector?.project ?? state.project)?.academicSettings?.enabled} hasBase={hasBase} onGoCollect={() => actions.go('S3')}
    />
  );
  // [F4] 예전 학급 구성으로 만든 안은 검증·확정 내용을 그리지 않는다.
  if (ctx.incompatible) {
    return (
      <div class="page">
        <div class="page-head"><h1>최종 확정 — {ctx.meta.label}{ctx.plan.status === 'confirmed' ? ' (확정됨 · 다시 확인 필요)' : ''}</h1></div>
        <PlanTabs state={state} />
        <IncompatibleBanner ctx={ctx} onGoCollect={() => actions.go('S3')} />
        {exportPanel}
        <SessionPanel state={state} />
      </div>
    );
  }

  const fc = state.finalCheck;
  const checked = !!fc && fc.planId === ctx.plan.planId && fc.version === ctx.plan.version;
  const confirmed = ctx.plan.status === 'confirmed';
  const canConfirm = checked && fc.valid && !ctx.stale && !confirmed;
  const names = { student: L.studentFull, cls: L.target };
  const compare = selectors.baseCompare(state);

  return (
    <div class="page">
      <div class="page-head">
        <h1>최종 확정 — {ctx.meta.label}{confirmed ? (ctx.stale ? ' (확정됨 · 다시 확인 필요)' : ' (확정됨)') : ''}</h1>
        <p>확정하면 이 안은 더 고칠 수 없습니다(고치려면 복제해서 새 안으로). 확정 전에 독립 검증기로 한 번 더 확인합니다.</p>
      </div>
      <PlanTabs state={state} />
      <StaleBanner ctx={ctx} classLabel={L.current} onGoCollect={() => actions.go('S3')} />

      <section class="panel" aria-labelledby="s9-check" data-tour="s9-validate">
        <h2 id="s9-check" class="row"><span class="step-number">1.</span> 독립 검증 다시 실행</h2>
        <p class="muted">편성을 만든 계산과는 따로 만든 검증기가, 지금 이 편성안을 처음부터 다시 검사합니다.</p>
        <div class="row">
          <ActionButton done={checked && fc.valid && !ctx.stale ? fc.at : false} class={`btn${checked ? '' : ' btn--primary'}`} disabled={confirmed} onClick={() => { setAgree(false); actions.runFinalCheck(); }}>{checked ? '다시 검증하기' : '독립 검증 실행'}</ActionButton>
          {fc && !checked ? <span class="small muted">검증한 뒤에 편성안이 바뀌었습니다. 다시 실행해 주세요.</span> : null}
        </div>
        {checked ? (
          <div class="stack" aria-live="polite">
            <p class="row">
              <span class={`badge ${fc.valid ? 'badge--ok' : 'badge--err'}`}>{fc.valid ? '필수 조건 모두 지킴 ✔' : `필수 조건 위반 ${fc.violations.length}건 ✖`}</span>
              <span class={`badge ${ctx.stale ? 'badge--err' : 'badge--ok'}`}>{ctx.stale ? '예전 자료로 만든 안 ✖' : '최신 제출 자료로 만든 안 ✔'}</span>
              <span class="badge">{fmtTime(fc.at)} 검증</span>
            </p>
            {compare ? <p>기초 배정안 대비: <strong>{compare.comparison.kept}명 유지</strong> · <strong>{compare.comparison.moved}명 변경</strong>(전체 {compare.comparison.total}명){compare.comparison.criteriaCheck.ok ? '' : ` · 보정 기준을 벗어난 곳 ${compare.comparison.criteriaCheck.violations.length}건`}</p> : null}
            {!fc.valid ? <ul class="viol-list">{violationLines(fc.violations, names).map((t, i) => <li key={i}>{t}</li>)}</ul> : null}
            {fc.warnings.length ? (
              <div class="banner banner--warn" role="status">
                <p class="banner-title">확정은 할 수 있지만 확인해 주세요 — 쏠림 경고 {fc.warnings.length}건</p>
                <ul>{fc.warnings.map((w, i) => <li key={i}>{warningText(w, L.target)}</li>)}</ul>
              </div>
            ) : null}
          </div>
        ) : null}
        <MetricsTable report={rep.report} hard={rep.hard} className={L.target} compact unit={academicUnitOf(state.collector?.project ?? state.project)} />
      </section>

      <section class="panel" aria-labelledby="s9-confirm">
        <h2 id="s9-confirm" class="row"><span class="step-number">2.</span> 최종 확정</h2>
        {confirmed && ctx.stale ? (
          <Banner kind="warn" title={`${ctx.meta.label}은 확정한 안이지만 다시 확인이 필요합니다.`}>
            <p>{ctx.plan.confirmedAt ? `${fmtTime(ctx.plan.confirmedAt)}에 확정한 뒤 ` : '확정한 뒤 '}자료가 바뀌었습니다. 이 안으로는 내려받을 수 없습니다. 수합 화면에서 {ctx.meta?.mode === 'repair' ? '다시 보정하고' : '다시 자동 편성하고'} 다시 확정해 주세요.</p>
          </Banner>
        ) : confirmed ? <Banner kind="ok" title={`${ctx.meta.label}을 최종 확정했습니다.`}><p>{ctx.plan.confirmedAt ? `${fmtTime(ctx.plan.confirmedAt)}에 확정했습니다. ` : ''}아래에서 결과를 내려받을 수 있습니다.</p></Banner> : (
          <>
            <label class="check" data-tour="s9-confirm-check">
              <input type="checkbox" checked={agree} disabled={!canConfirm} onChange={(e) => setAgree(e.currentTarget.checked)} />
              학년 선생님들과 협의를 마쳤고, 이 편성안({ctx.meta.label}, 직접 고친 횟수 {ctx.plan.version}번)을 최종안으로 확정합니다.
            </label>
            {!checked ? <p class="small muted">먼저 위에서 독립 검증을 실행해 주세요.</p> : !fc.valid ? <p class="field-error">필수 조건 위반이 있어 확정할 수 없습니다. 직접 고치기 화면에서 고친 뒤 다시 검증해 주세요.</p> : ctx.stale ? <p class="field-error">예전 자료로 만든 안이라 확정할 수 없습니다.</p> : null}
            <div class="row"><ActionButton class="btn btn--primary btn--lg" disabled={!canConfirm || !agree} onClick={() => setAsking(true)}>최종 확정</ActionButton></div>
          </>
        )}
      </section>

      {exportPanel}
      <SessionPanel state={state} />

      {asking ? (
        <ConfirmModal title={`${ctx.meta.label}을 최종 확정할까요?`} confirmLabel="최종 확정" onConfirm={() => { setAsking(false); const r = actions.confirmFinal(); if (r.ok) setAgree(false); }} onCancel={() => setAsking(false)}>
          <p>확정한 뒤에는 이 안을 고칠 수 없습니다. 고쳐야 하면 직접 고치기 화면에서 복제해 새 안으로 고친 뒤 다시 확정합니다.</p>
        </ConfirmModal>
      ) : null}
    </div>
  );
}
