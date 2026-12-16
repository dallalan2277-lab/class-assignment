// S5 — 직접 고치기: 새 반 열 보드에서 학생을 골라 맞교환·이동. 바꾸기 전에 오른쪽 미리보기가 먼저 검증한다.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { actions, selectors } from '../state/appStore.mjs';
import { lookupsOf } from '../state/lookups.mjs';
import { PreviewPanel } from '../components/PreviewPanel.jsx';
import { StaleBanner, IncompatibleBanner } from '../components/StatusBanner.jsx';
import { academicUnitOf, baseMovedHintText } from '../state/teacherText.mjs';
import { Banner, GradeToken, MiniGradeBar, fmtTime, genderText } from '../components/common.jsx';
import { PlanTabs, confirmedMark } from './S4Dashboard.jsx';

const HIGHLIGHT_MS = 8000;

function ChangeLog({ state, planId, L }) {
  const log = state.changeLog.filter((e) => e.planId === planId).slice(-6).reverse();
  if (!log.length) return null;
  return (
    <details class="panel panel--muted">
      <summary><strong>최근 바꾼 내용 {log.length}건 보기</strong></summary>
      <ul>
        {log.map((e) => (
          <li key={`${e.toVersion}-${e.at}`}>
            <span class="muted">{fmtTime(e.at)} · {e.toVersion}번째 변경{Number.isInteger(e.op.undoOfVersion) ? ' (되돌리기)' : ''}</span>{' — '}
            {e.op.studentIds.map((id, i) => `${L.student(id)}(${L.target(e.op.fromClassIds[i])} → ${L.target(e.op.toClassIds[i])})`).join(', ')}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function S5Editor({ state }) {
  const ctx = selectors.ctx(state);
  const rep = selectors.report(state);
  const L = lookupsOf(state.collector?.project ?? state.project);
  const [q, setQ] = useState('');
  const [curFilter, setCurFilter] = useState('');
  const [tgtFilter, setTgtFilter] = useState('');
  const [, tick] = useState(0);

  const lc = state.lastChanged;
  const fresh = !!(ctx && lc && lc.planId === ctx.plan.planId && Date.now() - lc.at < HIGHLIGHT_MS);
  useEffect(() => {
    if (!fresh) return undefined;
    const t = setTimeout(() => tick((n) => n + 1), HIGHLIGHT_MS - (Date.now() - lc.at) + 50);
    return () => clearTimeout(t);
  }, [lc?.at, fresh]);

  const columns = useMemo(() => {
    if (!ctx || ctx.incompatible) return [];
    const by = new Map(ctx.instance.classes.map((c) => [c.classId, []]));
    for (const s of ctx.instance.students) {
      if (s.excluded) continue;
      by.get(ctx.plan.assignment[s.studentId])?.push(s);
    }
    for (const list of by.values()) list.sort((a, b) => String(a.name).localeCompare(String(b.name), 'ko') || String(a.studentId).localeCompare(String(b.studentId)));
    return ctx.instance.classes.map((c) => ({ cls: c, students: by.get(c.classId) }));
  }, [ctx?.plan, ctx?.instance]);

  // [F4] 예전 학급 구성으로 만든 안은 보드를 그리지 않는다(사라진 반의 학생이 조용히 빠져 보이지 않게).
  if (ctx?.incompatible) {
    return (
      <div class="page">
        <div class="page-head"><h1>직접 고치기 — {ctx.meta.label}{confirmedMark(ctx)}</h1></div>
        <PlanTabs state={state} />
        <IncompatibleBanner ctx={ctx} onGoCollect={() => actions.go('S3')} />
      </div>
    );
  }
  if (!ctx || !rep) {
    return (
      <div class="page">
        <div class="page-head"><h1>직접 고치기</h1></div>
        <Banner kind="warn" title="아직 만든 편성안이 없습니다.">
          <div class="row"><button type="button" class="btn btn--primary" onClick={() => actions.go('S3')}>수합 화면으로 가기</button></div>
        </Banner>
        <div class="split">
          <div class="empty" data-tour="s5-board"><strong>편성안을 만들면 여기에 새 반별 학생 보드가 나옵니다.</strong></div>
          <PreviewPanel ctx={null} selection={null} moveTarget={null} pv={null} className={L.target} studentName={L.student} />
        </div>
      </div>
    );
  }

  const sel = state.selection;
  const pv = selectors.preview(state);
  const hist = selectors.history(state);
  const confirmed = ctx.plan.status === 'confirmed';
  const aIds = new Set(sel.sideA?.studentIds ?? []);
  const bIds = new Set(sel.sideB?.studentIds ?? []);
  const canPickTarget = !!sel.sideA && !sel.sideB && !confirmed;
  const needle = q.trim();
  const filtering = !!needle || !!curFilter;
  const matches = (s) => (!needle || String(s.name).includes(needle)) && (!curFilter || s.currentClassId === curFilter);
  const shownCols = columns.filter((c) => !tgtFilter || c.cls.classId === tgtFilter || c.cls.classId === sel.sideA?.classId || c.cls.classId === sel.sideB?.classId);
  const perClass = new Map(rep.report.perClass.map((p) => [p.classId, p]));
  const changedIds = fresh ? new Set(lc.studentIds) : new Set();
  let duetId = null;
  for (const c of shownCols) { const hit = c.students.find((s) => ctx.bundles.isBundled(s.studentId) && (!filtering || matches(s))); if (hit) { duetId = hit.studentId; break; } }
  let matchCount = 0;
  if (filtering) for (const c of shownCols) matchCount += c.students.filter(matches).length;
  // [G2A] 기초 배정과 반이 달라진 학생은 카드에 '기초 ○반'을 글자로 붙인다(색만으로 구분하지 않음).
  const base = selectors.mode(state) === 'repair' ? state.collector?.project?.baseAssignment?.assignment ?? null : null;
  const baseMove = selectors.baseMovedPreview(state);
  const lockedReason = confirmed ? '이미 최종 확정한 안입니다. 고치려면 [복제해서 고치기]로 새 안을 만들어 주세요.' : null;

  return (
    <div class="page page--wide">
      <div class="page-head">
        <h1>직접 고치기 — {ctx.meta.label}{confirmedMark(ctx)}</h1>
        <p>학생을 눌러 고르면 오른쪽에서 결과를 먼저 보여 줍니다. 필수 조건에 걸리는 변경은 적용되지 않습니다.{state.council ? ' 지금 협의회가 열려 있어, 확정한 변경은 참여 선생님 화면과 전자칠판에 바로 나타납니다.' : ''}</p>
      </div>
      <PlanTabs state={state} />
      <StaleBanner ctx={ctx} classLabel={L.current} onGoCollect={() => actions.go('S3')} />

      <div class="toolbar" role="group" aria-label="찾기와 편집 도구">
        <div class="field" data-tour="s5-search">
          <label for="s5-q">학생 이름 찾기</label>
          <input id="s5-q" class="input input--mid" value={q} onInput={(e) => setQ(e.currentTarget.value)} autocomplete="off" />
        </div>
        <div class="field">
          <label for="s5-cur">기존 반</label>
          <select id="s5-cur" class="select" value={curFilter} onChange={(e) => setCurFilter(e.currentTarget.value)}>
            <option value="">모든 반</option>
            {state.project.currentClasses.map((c) => <option key={c.currentClassId} value={c.currentClassId}>{c.label}</option>)}
          </select>
        </div>
        <div class="field">
          <label for="s5-tgt">새 반</label>
          <select id="s5-tgt" class="select" value={tgtFilter} onChange={(e) => setTgtFilter(e.currentTarget.value)}>
            <option value="">모든 반</option>
            {ctx.instance.classes.map((c) => <option key={c.classId} value={c.classId}>{L.target(c.classId)}</option>)}
          </select>
        </div>
        {filtering || tgtFilter ? <button type="button" class="btn btn--ghost" onClick={() => { setQ(''); setCurFilter(''); setTgtFilter(''); }}>찾기 조건 지우기{filtering ? ` (${matchCount}명 찾음)` : ''}</button> : null}
        <div class="row row-end">
          <button type="button" class="btn" data-tour="s5-btn-undo" disabled={!hist.canUndo} onClick={actions.undoEdit}>되돌리기</button>
          <button type="button" class="btn" disabled={!hist.canRedo} onClick={actions.redoEdit}>다시 하기</button>
          <button type="button" class="btn" data-tour="s5-btn-clone" disabled={!!state.council} onClick={actions.duplicatePlan}>복제해서 고치기</button>
        </div>
      </div>

      <div class="split">
        <div class="board" data-tour="s5-board" role="group" aria-label="새 반별 학생 보드">
          {shownCols.map(({ cls, students }) => {
            const p = perClass.get(cls.classId);
            const isOwn = sel.sideA?.classId === cls.classId;
            const targetable = canPickTarget && !isOwn;
            const isTarget = state.moveTarget === cls.classId;
            const list = filtering ? students.filter((s) => matches(s) || aIds.has(s.studentId) || bIds.has(s.studentId)) : students;
            return (
              <section class={`board-col${isTarget ? ' is-target' : ''}`} key={cls.classId} aria-label={`${L.target(cls.classId)} ${p?.size ?? students.length}명`}>
                <div class="board-head">
                  <h3><span>{L.target(cls.classId)}</span><span class="num">{p?.size ?? students.length}명</span></h3>
                  <span class="small muted">남 {p?.M ?? 0} · 여 {p?.F ?? 0} · 정원 {cls.minSize === cls.maxSize ? cls.maxSize : `${cls.minSize}~${cls.maxSize}`}</span>
                  {p ? <MiniGradeBar grade={p.grade} label={`${L.target(cls.classId)} 등급 분포`} /> : null}
                  {targetable ? (
                    <button type="button" class={`btn${isTarget ? ' btn--primary' : ''}`} aria-pressed={isTarget} onClick={() => actions.setMoveTarget(cls.classId)}>
                      {isTarget ? '여기로 옮기기 고름' : '여기로 옮기기'}
                    </button>
                  ) : null}
                </div>
                <ul class="board-list">
                  {list.map((s) => {
                    const id = s.studentId;
                    const a = aIds.has(id), b = bIds.has(id);
                    const bundled = ctx.bundles.isBundled(id);
                    return (
                      <li key={id}>
                        <button
                          type="button" class={`scard${a ? ' is-a' : b ? ' is-b' : ''}${changedIds.has(id) ? ' is-changed' : ''}`}
                          aria-pressed={a || b} disabled={confirmed}
                          data-tour={id === duetId ? 's5-student-card-duet' : undefined}
                          title={bundled ? `필수 동반 묶음: ${ctx.bundles.membersOf(id).map(L.student).join(' · ')} (함께 움직입니다)` : undefined}
                          onClick={() => actions.toggleSelect(id)}
                        >
                          <span class="scard-main">
                            <span class="scard-name">{bundled ? <span aria-label="필수 동반 묶음">🔗 </span> : null}{s.name}</span>
                            <span class="scard-sub">{L.currentShort(s.currentClassId)} {s.currentNumber}번 · {genderText(s.gender)}{changedIds.has(id) ? ' · 방금 바뀜' : ''}</span>
                            {base && base[id] && base[id] !== cls.classId ? <span class="scard-sub scard-base">기초 {L.target(base[id])}에서 옮김</span> : null}
                          </span>
                          <span class="row" style={{ flexWrap: 'nowrap', gap: '4px' }}>
                            {a ? <span class="pick-tag pick-tag--a">내 쪽</span> : b ? <span class="pick-tag pick-tag--b">상대</span> : null}
                            <GradeToken grade={s.schoolLifeGrade} reviewed={s.gradeReviewed !== false} />
                          </span>
                        </button>
                      </li>
                    );
                  })}
                  {!list.length ? <li class="small muted" style={{ padding: '8px' }}>찾는 학생이 이 반에 없습니다.</li> : null}
                </ul>
              </section>
            );
          })}
        </div>

        <div class="split-side">
          {baseMove ? (
            <p class="compare-line" role="status">기초 배정과 달라지는 학생 수 <strong>{baseMove.before}명 → {baseMove.after}명</strong> <span class="small muted">{baseMovedHintText(baseMove.before, baseMove.after)}</span></p>
          ) : null}
          <PreviewPanel
            ctx={ctx} selection={sel} moveTarget={state.moveTarget} pv={pv}
            className={L.target} studentName={L.studentFull}
            onCommit={actions.commitEdit} onCancel={actions.clearSelect}
            onConfirmSwitch={actions.confirmSwitchSel} onCancelSwitch={actions.cancelSwitchSel}
            lockedReason={lockedReason} unit={academicUnitOf(state.collector?.project ?? state.project)}
            repair={selectors.repairPreview(state)}
          />
        </div>
      </div>

      <ChangeLog state={state} planId={ctx.plan.planId} L={L} />
      <div class="row">
        <button type="button" class="btn" onClick={() => actions.go('S4')}>결과 보기로</button>
        <button type="button" class="btn" onClick={() => actions.go('S6')}>협의회 열기</button>
        <button type="button" class="btn" onClick={() => actions.go('S9')}>최종 확정으로</button>
      </div>
    </div>
  );
}
