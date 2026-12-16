// S9 — 최종 확정: 독립 검증 다시 실행 → 최신 자료인지 확인 → 선생님이 직접 체크 → 확정 → 엑셀 내보내기 → 작업 파일 저장·세션 끝내기
import { useState } from 'preact/hooks';
import { actions, selectors, MIN_PASSWORD_LENGTH } from '../state/appStore.mjs';
import { lookupsOf } from '../state/lookups.mjs';
import { StaleBanner } from '../components/StatusBanner.jsx';
import { MetricsTable, warningText } from '../components/MetricsTable.jsx';
import { violationLines } from '../state/teacherText.mjs';
import { Banner, ConfirmModal, SecretField, fmtTime } from '../components/common.jsx';
import { PlanTabs } from './S4Dashboard.jsx';

function ExportPanel({ ready, academic }) {
  const [format, setFormat] = useState('xlsx');
  const [withGrade, setWithGrade] = useState(false);
  const [withScore, setWithScore] = useState(false);
  const [agree, setAgree] = useState(false);
  const sensitive = [withGrade ? 'schoolLifeGrade' : null, withScore && academic ? 'score' : null].filter(Boolean);
  const needAgree = sensitive.length > 0;
  return (
    <section class="panel" aria-labelledby="s9-export" data-tour="s9-export-panel">
      <h2 id="s9-export">3. 결과 내려받기</h2>
      {!ready ? <Banner kind="neutral"><p>편성안을 최종 확정하면 내려받을 수 있습니다.</p></Banner> : null}
      <div class="seg" role="group" aria-label="파일 형식">
        <button type="button" class="seg-btn" aria-pressed={format === 'xlsx'} onClick={() => setFormat('xlsx')}>엑셀(.xlsx)</button>
        <button type="button" class="seg-btn" aria-pressed={format === 'csv'} onClick={() => setFormat('csv')}>CSV</button>
      </div>
      <div class="grid-2">
        <div class="subblock">
          <h3>게시용</h3>
          <p class="muted" data-export-columns="public">새 반·새 번호·이름만 들어갑니다. 성별·이전 반·이전 번호·등급·성적·관계는 들어가지 않습니다.</p>
          <div class="row"><button type="button" class="btn btn--primary" disabled={!ready} onClick={() => actions.exportResult({ kind: 'public', format })}>게시용 내려받기</button></div>
        </div>
        <div class="subblock">
          <h3>교사용</h3>
          <p class="muted" data-export-columns="teacher">기본으로 새 반·새 번호·이름·성별·이전 반·이전 번호가 들어갑니다. 아래 민감 항목은 학교에서 허용한 경우에만 골라 넣어 주세요.</p>
          <label class="check"><input type="checkbox" checked={withGrade} onChange={(e) => { setWithGrade(e.currentTarget.checked); setAgree(false); }} /> 학교생활 종합 등급 열 넣기</label>
          {academic
            ? <label class="check"><input type="checkbox" checked={withScore} onChange={(e) => { setWithScore(e.currentTarget.checked); setAgree(false); }} /> 성적 열 넣기</label>
            : <p class="small muted">성적을 쓰지 않는 편성이라 성적 열은 넣을 수 없습니다.</p>}
          {needAgree ? <label class="check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.currentTarget.checked)} /> 이 파일에 민감한 항목이 들어가며, 담임 선생님들끼리만 보관·전달한다는 것을 확인했습니다.</label> : null}
          <div class="row"><button type="button" class="btn" disabled={!ready || (needAgree && !agree)} onClick={() => actions.exportResult({ kind: 'teacher', format, approvedSensitiveFields: sensitive })}>교사용 내려받기</button></div>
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
      <h2 id="s9-end">4. 작업 파일 저장과 세션 끝내기</h2>
      <p class="muted">이 프로그램은 자료를 서버나 브라우저에 남기지 않습니다. 나중에 이어서 보려면 작업 파일로 저장해 두세요. 반별 비밀번호는 작업 파일에 들어가지 않습니다.</p>
      <SecretField label={`작업 파일 비밀번호(${MIN_PASSWORD_LENGTH}자 이상)`} value={key} onInput={setKey} minLength={MIN_PASSWORD_LENGTH} hint="이 비밀번호를 잊으면 작업 파일을 열 수 없습니다." narrow />
      <div class="row">
        <button type="button" class="btn" disabled={key.length < MIN_PASSWORD_LENGTH || !!state.busy} onClick={async () => { const r = await actions.saveWorkspace(key); if (r.ok) setKey(''); }}>작업 파일 저장</button>
        <button type="button" class="btn btn--danger" onClick={() => setWipe(true)}>세션 끝내기(이 창의 자료 지우기)</button>
      </div>
      {wipe ? (
        <ConfirmModal title="이 창의 자료를 모두 지울까요?" confirmLabel="모두 지우고 끝내기" danger onConfirm={() => { setWipe(false); actions.wipeAll(); }} onCancel={() => setWipe(false)}>
          <p>명단·제출 자료·편성안이 이 창에서 모두 지워집니다. 작업 파일을 저장하지 않았다면 되살릴 수 없습니다.</p>
          <p class="muted">이미 내려받은 엑셀·작업 파일은 PC에 그대로 남습니다.</p>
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

  if (!ctx || !rep) {
    return (
      <div class="page">
        <div class="page-head"><h1>최종 확정</h1></div>
        <Banner kind="warn" title="아직 만든 편성안이 없습니다.">
          <div class="row"><button type="button" class="btn btn--primary" onClick={() => actions.go('S3')}>수합 화면으로 가기</button></div>
        </Banner>
        <ExportPanel ready={false} academic={false} />
        {state.collector ? <SessionPanel state={state} /> : null}
      </div>
    );
  }

  const fc = state.finalCheck;
  const checked = !!fc && fc.planId === ctx.plan.planId && fc.version === ctx.plan.version;
  const confirmed = ctx.plan.status === 'confirmed';
  const canConfirm = checked && fc.valid && !ctx.stale && !state.council && !confirmed;
  const names = { student: L.studentFull, cls: L.target };

  return (
    <div class="page">
      <div class="page-head">
        <h1>최종 확정 — {ctx.meta.label}{confirmed ? ' (확정됨)' : ''}</h1>
        <p>확정하면 이 안은 더 고칠 수 없습니다(고치려면 복제해서 새 안으로). 확정 전에 독립 검증기로 한 번 더 확인합니다.</p>
      </div>
      <PlanTabs state={state} />
      <StaleBanner ctx={ctx} classLabel={L.current} onGoCollect={() => actions.go('S3')} />
      {state.council ? <Banner kind="warn" title="협의회가 아직 열려 있습니다."><p>협의회를 끝낸 뒤 확정해 주세요.</p><div class="row"><button type="button" class="btn" onClick={() => actions.go('S6')}>협의회 화면으로</button></div></Banner> : null}

      <section class="panel" aria-labelledby="s9-check" data-tour="s9-validate">
        <h2 id="s9-check">1. 독립 검증 다시 실행</h2>
        <p class="muted">편성을 만든 계산과는 따로 만든 검증기가, 지금 이 편성안을 처음부터 다시 검사합니다.</p>
        <div class="row">
          <button type="button" class={`btn${checked ? '' : ' btn--primary'}`} disabled={confirmed} onClick={() => { setAgree(false); actions.runFinalCheck(); }}>{checked ? '다시 검증하기' : '독립 검증 실행'}</button>
          {fc && !checked ? <span class="small muted">검증한 뒤에 편성안이 바뀌었습니다. 다시 실행해 주세요.</span> : null}
        </div>
        {checked ? (
          <div class="stack" aria-live="polite">
            <p class="row">
              <span class={`badge ${fc.valid ? 'badge--ok' : 'badge--err'}`}>{fc.valid ? '필수 조건 모두 지킴 ✔' : `필수 조건 위반 ${fc.violations.length}건 ✖`}</span>
              <span class={`badge ${ctx.stale ? 'badge--err' : 'badge--ok'}`}>{ctx.stale ? '예전 자료로 만든 안 ✖' : '최신 제출 자료로 만든 안 ✔'}</span>
              <span class="badge">{fmtTime(fc.at)} 검증</span>
            </p>
            {!fc.valid ? <ul class="viol-list">{violationLines(fc.violations, names).map((t, i) => <li key={i}>{t}</li>)}</ul> : null}
            {fc.warnings.length ? (
              <div class="banner banner--warn" role="status">
                <p class="banner-title">확정은 할 수 있지만 확인해 주세요 — 쏠림 경고 {fc.warnings.length}건</p>
                <ul>{fc.warnings.map((w, i) => <li key={i}>{warningText(w, L.target)}</li>)}</ul>
              </div>
            ) : null}
          </div>
        ) : null}
        <MetricsTable report={rep.report} hard={rep.hard} className={L.target} compact />
      </section>

      <section class="panel" aria-labelledby="s9-confirm">
        <h2 id="s9-confirm">2. 최종 확정</h2>
        {confirmed ? <Banner kind="ok" title={`${ctx.meta.label}을 최종 확정했습니다.`}><p>{ctx.plan.confirmedAt ? `${fmtTime(ctx.plan.confirmedAt)}에 확정했습니다. ` : ''}아래에서 결과를 내려받을 수 있습니다.</p></Banner> : (
          <>
            <label class="check" data-tour="s9-confirm-check">
              <input type="checkbox" checked={agree} disabled={!canConfirm} onChange={(e) => setAgree(e.currentTarget.checked)} />
              학년 선생님들과 협의를 마쳤고, 이 편성안({ctx.meta.label}, 직접 고친 횟수 {ctx.plan.version}번)을 최종안으로 확정합니다.
            </label>
            {!checked ? <p class="small muted">먼저 위에서 독립 검증을 실행해 주세요.</p> : !fc.valid ? <p class="field-error">필수 조건 위반이 있어 확정할 수 없습니다. 직접 고치기 화면에서 고친 뒤 다시 검증해 주세요.</p> : ctx.stale ? <p class="field-error">예전 자료로 만든 안이라 확정할 수 없습니다.</p> : null}
            <div class="row"><button type="button" class="btn btn--primary btn--lg" disabled={!canConfirm || !agree} onClick={() => setAsking(true)}>최종 확정</button></div>
          </>
        )}
      </section>

      <ExportPanel ready={confirmed} academic={!!rep.report.academic?.enabled} />
      <SessionPanel state={state} />

      {asking ? (
        <ConfirmModal title={`${ctx.meta.label}을 최종 확정할까요?`} confirmLabel="최종 확정" onConfirm={() => { setAsking(false); const r = actions.confirmFinal(); if (r.ok) setAgree(false); }} onCancel={() => setAsking(false)}>
          <p>확정한 뒤에는 이 안을 고칠 수 없습니다. 고쳐야 하면 직접 고치기 화면에서 복제해 새 안으로 고친 뒤 다시 확정합니다.</p>
        </ConfirmModal>
      ) : null}
    </div>
  );
}
