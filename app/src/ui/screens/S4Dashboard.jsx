// S4 — 결과 보기: 등급 분포 막대 + 지표 표 + 남은 차이 설명 + 비교할 안 더 만들기(나란히 비교)
// 하나의 "점수"로 줄 세우지 않는다. 항목별 차이를 그대로 보여 주고 선택은 선생님이 한다.
import { useEffect, useMemo } from 'preact/hooks';
import { actions, selectors } from '../state/appStore.mjs';
import { lookupsOf } from '../state/lookups.mjs';
import { GradeBarChart } from '../components/GradeBarChart.jsx';
import { MetricsTable } from '../components/MetricsTable.jsx';
import { DeviationCard } from '../components/DeviationCard.jsx';
import { StaleBanner, IncompatibleBanner } from '../components/StatusBanner.jsx';
import { RepairDashboard } from '../components/RepairDashboard.jsx';
import { Banner, SlidingTabs, RollingNumber, fmt1 } from '../components/common.jsx';
import { repairPlanSummaryText, academicMeanLabel, academicUnitOf } from '../state/teacherText.mjs';

const PLAN_STATUS = {
  OPTIMAL: '조건을 모두 지키면서 더 균형 잡힌 안이 없음이 확인된 안입니다.',
  FEASIBLE: '조건을 모두 지킨 초안입니다(가장 좋은 안이라는 증명은 아닙니다).',
};
/** 안 머리 설명. [F4] 보정안은 필수 단계에서 옮긴 수와 더 옮긴 수를 나눠 쓴다. */
const planStatusText = (meta) => (meta?.mode === 'repair' || meta?.status === 'REPAIRED' || meta?.status === 'NO_CHANGE_NEEDED'
  ? repairPlanSummaryText(meta) : PLAN_STATUS[meta?.status] ?? '조건을 모두 지킨 안입니다.');
/** 직접 고친 내용 한 줄. 복제본(고친 횟수 0)도 원안을 고친 안이면 그 사실을 남긴다. */
const editedText = (ctx) => (ctx.plan.version ? ` 그 뒤 직접 ${ctx.plan.version}번 고쳤습니다.` : ctx.edited ? ' 복제하기 전에 직접 고친 내용이 들어 있습니다.' : '');
/** 확정 표시. [F4] 확정한 뒤 자료가 바뀌었으면 '다시 확인 필요'를 붙인다(전체 자동과 같은 규칙). */
export const confirmedMark = (ctx, short = false) => (ctx?.plan.status !== 'confirmed' ? '' : ctx.stale ? (short ? ' · 확정(다시 확인 필요)' : ' (최종 확정 · 다시 확인 필요)') : (short ? ' · 확정' : ' (최종 확정)'));

export function PlanTabs({ state, tour }) {
  if (state.planOrder.length < 2) return null;
  const options = state.planOrder.map(id => {
    const p = state.plans[id];
    const c = p?.status === 'confirmed' ? selectors.ctx(state, id) : null;
    const mark = c ? confirmedMark(c, true) : p?.status === 'confirmed' ? ' · 확정' : '';
    return { value: id, label: `${state.planMeta[id]?.label ?? id}${mark}${p?.version ? ` · 고침 ${p.version}번` : ''}` };
  });
  return <SlidingTabs aria-label="편성안 고르기" data-tour={tour} value={state.activePlanId} options={options} onChange={actions.selectPlan} />;
}

function CompareTable({ state, L }) {
  const cols = useMemo(() => state.planOrder.map((id) => ({ id, meta: state.planMeta[id], plan: state.plans[id], r: selectors.report(state, id) })).filter((c) => c.r), [state.plans, state.planOrder, state.collector, state.rev]);
  if (cols.length < 2) return null;
  const acad = cols.some((c) => c.r.report.academic?.enabled);
  const meanLabel = academicMeanLabel(academicUnitOf(state.collector?.project ?? state.project));
  const rows = [
    ['필수 조건', (c) => (c.r.hard.violations.length ? `위반 ${c.r.hard.violations.length}건 ✖` : '모두 지킴 ✔')],
    ['인원 차이(가장 많은 반 − 적은 반)', (c) => `${c.r.report.summary.sizeRange}명`],
    ['남학생 수 차이', (c) => `${c.r.report.summary.maleRange}명`],
    ['여학생 수 차이', (c) => `${c.r.report.summary.femaleRange}명`],
    ['양(+) 학생 수 차이', (c) => `${c.r.report.summary.posRange}명`],
    ['음(−) 학생 수 차이', (c) => `${c.r.report.summary.negRange}명`],
    ['양의 합계 차이', (c) => `${c.r.report.summary.PRange}`],
    ['음의 강도 합계 차이', (c) => `${c.r.report.summary.NRange}`],
    ['+3 학생 수 차이', (c) => `${c.r.report.summary.gradeRange[3]}명`],
    ['−3 학생 수 차이', (c) => `${c.r.report.summary.gradeRange[-3]}명`],
    ...(acad ? [[`${meanLabel} 차이`, (c) => fmt1(c.r.report.summary.acadMeanRange)]] : []),
    ['분리 권장 지킴', (c) => `${c.r.report.soft.preferSeparate.satisfied}/${c.r.report.soft.preferSeparate.total}건`],
    ['동반 권장 지킴', (c) => `${c.r.report.soft.preferTogether.satisfied}/${c.r.report.soft.preferTogether.total}건`],
    ['쏠림 경고', (c) => `${c.r.report.warnings.length}건`],
    ['같은 기존 반 학생 수의 반별 차이(최대)', (c) => `${c.r.report.summary.fromMaxRange}명`],
  ];
  return (
    <section class="section" aria-labelledby="s4-compare">
      <div class="section-head">
        <h2 id="s4-compare">편성안 나란히 비교</h2>
        <span class="muted">숫자가 작을수록 반 사이가 고릅니다. 무엇을 더 중요하게 볼지는 선생님이 정합니다.</span>
      </div>
      <div class="table-wrap">
        <table class="table">
          <caption class="sr-only">편성안별 항목 비교</caption>
          <thead>
            <tr>
              <th scope="col">비교 항목</th>
              {cols.map((c) => <th scope="col" class="num" key={c.id}>{c.meta?.label ?? c.id}{c.id === state.activePlanId ? ' (보는 중)' : ''}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, pick]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                {cols.map((c) => <td class={`num${c.id === state.activePlanId ? ' is-selected' : ''}`} key={c.id}>{pick(c)}</td>)}
              </tr>
            ))}
            <tr>
              <th scope="row">이 안 보기</th>
              {cols.map((c) => <td class="num" key={c.id}>{c.id === state.activePlanId ? '보는 중' : <button type="button" class="btn" onClick={() => actions.selectPlan(c.id)}>이 안 보기</button>}</td>)}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FromTable({ report, project, L }) {
  const cur = project.currentClasses;
  return (
    <details class="panel panel--muted">
      <summary><strong>기존 반 학생이 새 반에 몇 명씩 갔는지 보기</strong></summary>
      <div class="table-wrap">
        <table class="table">
          <caption class="sr-only">기존 반별 새 반 배정 인원</caption>
          <thead><tr><th scope="col">새 반</th>{cur.map((c) => <th scope="col" class="num" key={c.currentClassId}>{c.label}에서</th>)}</tr></thead>
          <tbody>{report.perClass.map((p) => <tr key={p.classId}><th scope="row">{L.target(p.classId)}</th>{cur.map((c) => <td class="num" key={c.currentClassId}>{p.from?.[c.currentClassId] ?? 0}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

export function S4Dashboard({ state }) {
  const ctx = selectors.ctx(state);
  const rep = selectors.report(state);
  const card = selectors.card(state);
  const L = lookupsOf(state.collector?.project ?? state.project);
  const planId = ctx?.plan.planId;
  const repair = selectors.mode(state) === 'repair';
  const compare = repair ? selectors.baseCompare(state) : null;
  const version = ctx?.plan.version;
  // [F4] 편차 설명 카드(가중치 점수로 교환을 추천)는 전체 자동 방식에서만 계산·표시한다.
  useEffect(() => { if (ctx && !ctx.incompatible && !repair && !card) actions.requestCard(planId); }, [planId, version, repair]);

  const names = useMemo(() => {
    if (!ctx || ctx.incompatible) return null;
    const m = new Map();
    for (const s of ctx.instance.students) {
      if (s.excluded) continue;
      const k = `${ctx.plan.assignment[s.studentId]}|${s.schoolLifeGrade}`;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(L.studentFull(s.studentId));
    }
    return m;
  }, [ctx?.plan, ctx?.instance]);

  if (ctx?.incompatible) {
    return (
      <div class="page">
        <div class="page-head"><h1>결과 보기 — {ctx.meta.label}{confirmedMark(ctx)}</h1></div>
        <PlanTabs state={state} />
        <IncompatibleBanner ctx={ctx} onGoCollect={() => actions.go('S3')} />
      </div>
    );
  }
  if (!ctx || !rep) {
    return (
      <div class="page">
        <div class="page-head"><h1>결과 보기</h1></div>
        <Banner kind="warn" title="아직 만든 편성안이 없습니다.">
          <p>{repair ? '수합 화면에서 [자동 보정]을 누르면 여기에 결과가 나옵니다.' : '수합 화면에서 [자동 반편성 생성]을 누르면 여기에 결과가 나옵니다.'}</p>
          <div class="row"><button type="button" class="btn btn--primary" onClick={() => actions.go('S3')}>수합 화면으로 가기</button></div>
        </Banner>
        <div class="empty" data-tour="s4-grade-chart"><strong>편성안을 만들면 여기에 반별 등급 분포 막대가 나옵니다.</strong></div>
        <div class="empty" data-tour="s4-deviation-card"><strong>반 사이에 남은 차이의 까닭을 여기에서 설명합니다.</strong></div>
      </div>
    );
  }

  const { report, hard } = rep;
  const rows = report.perClass.map((p) => ({ classId: p.classId, label: L.target(p.classId), size: p.size, grade: p.grade }));
  const running = state.run.status === 'running';
  const confirmed = ctx.plan.status === 'confirmed';

  return (
    <div class="page">
      <div class="page-head">
        <h1>결과 보기 — {ctx.meta.label}{confirmedMark(ctx)}</h1>
        <div class="row">
          <span class="badge badge--info">편성 대상 <RollingNumber value={rows.reduce((n, row) => n + row.size, 0)} />명</span>
          <span class="badge">새 학급 <RollingNumber value={rows.length} />개 반</span>
          <span class="small muted">아래 숫자는 독립 검증기가 다시 계산한 값입니다.</span>
        </div>
        <p>{planStatusText(ctx.meta)}{editedText(ctx)}</p>
      </div>
      <PlanTabs state={state} />
      <StaleBanner ctx={ctx} classLabel={L.current} onGoCollect={() => actions.go('S3')} />
      {compare ? <RepairDashboard compare={compare} ctx={ctx} L={L} /> : null}

      <section class="section" aria-labelledby="s4-chart">
        <div class="section-head">
          <h2 id="s4-chart">반별 학교생활 등급 분포</h2>
          <span class="muted">막대 하나가 한 반입니다. 구간을 누르면 그 학생들을 볼 수 있습니다.</span>
        </div>
        <GradeBarChart rows={rows} namesOf={(cid, g) => names?.get(`${cid}|${g}`) ?? []} tour="s4-grade-chart" />
      </section>

      <section class="section" aria-labelledby="s4-metrics">
        <div class="section-head"><h2 id="s4-metrics">반별 지표</h2></div>
        <MetricsTable report={report} hard={hard} className={L.target} tour="s4-metrics-table" unit={academicUnitOf(state.collector?.project ?? state.project)} />
      </section>

      {repair ? null : (
        <DeviationCard
          card={card} onRequest={() => actions.requestCard(planId)}
          onPreview={(rec) => actions.previewSuggestion(planId, rec)}
          disabledReason={confirmed ? '이미 확정한 안이라 고칠 수 없습니다.' : ctx.stale ? '예전 자료로 만든 안입니다. 다시 자동 편성해 주세요.' : null}
        />
      )}

      <FromTable report={report} project={state.project} L={L} />

      <section class="panel next-actions" aria-labelledby="s4-next">
        <h2 id="s4-next">다음에 할 일</h2>
        {running ? (
          <div class="banner banner--info" role="status" aria-live="polite">
            <p class="banner-title">{state.run.kind === 'repair' ? '보정하는 중입니다…' : state.run.candidateLabel ? `비교할 ${state.run.candidateLabel}안을 만드는 중입니다…` : '비교할 안을 만드는 중입니다…'}</p>
            <div class="progress" aria-hidden="true" />
            <div class="row"><button type="button" class="btn" onClick={actions.cancelRun}>취소</button></div>
          </div>
        ) : null}
        {state.run.status === 'done' && state.run.mode === 'multi' && !running ? <p class="muted">비교할 안 {state.run.candidateCount}개를 만들었습니다. 위쪽에서 안을 바꿔 가며 볼 수 있습니다.</p> : null}
        <div class="row">
          <button type="button" class={confirmed ? 'btn' : 'btn btn--primary'} disabled={confirmed} onClick={() => actions.go('S5')}>직접 고치기</button>
          {repair
            ? <button type="button" class="btn" disabled={running} onClick={() => actions.go('S3')}>다시 점검·보정</button>
            : <button type="button" class="btn" data-tour="s4-btn-more-candidates" disabled={running || ctx.stale} onClick={() => actions.generate({ mode: 'multi', candidateCount: 3 })}>비교할 안 더 만들기(2~3안)</button>}
          <button type="button" class="btn" onClick={() => actions.go('S6')}>실시간 현황판으로</button>
          <button type="button" class={confirmed ? 'btn btn--primary' : 'btn'} onClick={() => actions.go('S9')}>최종 확정으로</button>
        </div>
        <p class="small muted">{repair ? '[다시 점검·보정]은 수합 화면으로 가서 보정 기준을 확인하고 다시 보정합니다. 지금 안과 고친 내용은 그대로 남습니다.' : '[비교할 안 더 만들기]는 무엇을 더 고르게 할지 기준을 달리한 안을 2~3개 더 만듭니다. 지금 안과 고친 내용은 그대로 남습니다.'}</p>
      </section>

      <CompareTable state={state} L={L} />
    </div>
  );
}
