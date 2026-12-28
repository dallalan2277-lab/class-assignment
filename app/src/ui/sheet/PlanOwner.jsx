// 계산과 반영은 별도로 확인한다. 탭을 옮겨도 계산 상태는 SharedSheet에 남는다.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { friendlyError } from '../../collab/backend.mjs';
import { MARK_KEYS } from '../../collab/cells.mjs';
import { CLASS_COUNT_MIN, CLASS_COUNT_MAX } from '../../collab/toInstance.mjs';
import { autoMoveBudget, validSoftMoveBudget } from '../../core/schema/schema.mjs';
import { NEGATIVE_TOLERANCE } from '../../core/validator/repairBurden.mjs';
import { problemKey, sheetSig } from '../../collab/swapPreview.mjs';
import { Banner, ConfirmModal, SlidingSeg } from '../components/common.jsx';
import { RUNNING_LOCK_TEXT } from '../state/teacherText.mjs';
import { downloadBytes, loadXlsx, settingsPatch } from './shared.jsx';
import { Drawer, Dialog } from './shell.jsx';

const PHASE = {
  repair: { diagnose: '기초 배정안을 점검하는 중…', highs_loading: '가장 적게 옮기는 방법 확인 중…', highs_done: '가장 적게 옮기는 방법 확인 중…', search: '가장 적게 옮기는 방법 확인 중…', soft: '되도록 조건을 살피는 중…', validated: '결과를 다시 확인하는 중…' },
  full: { preflight: '계산 중…', first_draft: '계산 중…', candidate: '더 고르게 나누는 방법을 찾는 중…', highs_loading: '더 고르게 나누는 방법을 찾는 중…', highs_done: '결과를 다시 확인하는 중…', validated: '결과를 다시 확인하는 중…', explaining: '결과를 다시 확인하는 중…' },
};
const TOL = [{ value: 0, label: '그대로' }, { value: 1, label: '±1명' }, { value: 2, label: '±2명' }];
const tolText = (v, what) => (v ? `${what} ±${v}명까지` : `${what} 그대로`);
function extraSettingsText(repair, n) {
  if (!repair.resolvePreferred && !repair.relieveBurden) return '꼭 고칠 문제만 풀기';
  const budget = repair.softMoveBudget ?? autoMoveBudget(n);
  return (repair.relieveBurden ? `종합점수 쏠림 판단 기준 ${repair.netTolerance}점 · ` : '') + (budget ? `추가 이동 ${budget}명까지` : '추가 이동 없음');
}

const EMPHASIS = [
  { key: 'academic', label: '성적' }, { key: 'burden', label: '지도 부담' },
  { key: 'net', label: '종합점수' }, { key: 'mixing', label: '이전 반별 학생 분산' },
];
const STRENGTH = { off: '안 봄', weak: '약하게', normal: '보통', strong: '강하게' };
const LEVELS = [
  { value: 'minimum', label: '가장 적게 옮기기', hint: '필수 조건을 지키면서 옮기는 학생 수를 먼저 줄입니다.' },
  { value: 'compromise', label: '절충', hint: '성비와 점수, 평균 성적을 일정 범위 안에서 맞추면서 이동을 줄입니다.' },
  { value: 'balance', label: '균형 먼저', hint: '반별 균형을 먼저 맞추고, 균형이 같으면 덜 옮깁니다.' },
];

function resizeNotice({ baseCount, minSize, maxSize, minimumMoves }, count) {
  const base = baseCount === count
    ? `기초 배정안의 반 번호가 새 1~${count}반과 다릅니다.`
    : `기초 배정안은 ${baseCount}개 반인데 새 학급 수는 ${count}개입니다.`;
  const size = minSize === maxSize ? minSize : `${minSize}~${maxSize}`;
  return base + (minimumMoves == null ? ' 학생 수가 부족하니 새 학급 수를 줄여 주세요.'
    : ` 반마다 ${size}명으로 다시 나눠야 하고, 기초 배정에서 적어도 ${minimumMoves}명이 옮겨집니다.`);
}

function emphasisText(emphasis) {
  return EMPHASIS.filter(({ key }) => emphasis[key] && emphasis[key] !== 'normal')
    .map(({ key, label }) => label + ' ' + STRENGTH[emphasis[key]]).join(' · ') || '모두 보통';
}

function BalanceFields({ control, resize, anyScore, onChange }) {
  const { emphasis, locked } = control;
  const choices = EMPHASIS.filter(({ key }) => (key !== 'academic' || anyScore) && (key !== 'net' || !resize));
  return (
    <div class="plan-settings">
      {choices.map(({ key, label }) => (
        <div class="field" key={key}>
          <span class="field-label" id={`emphasis-${key}`}>{label}</span>
          <SlidingSeg class="seg--fill" aria-labelledby={`emphasis-${key}`} value={emphasis[key] ?? 'normal'}
            aria-describedby={key === 'mixing' ? 'emphasis-mixing-hint' : undefined}
            options={Object.entries(STRENGTH).filter(([v]) => key === 'academic' || v !== 'off')
              .map(([value, label]) => ({ value, label, disabled: locked }))}
            onChange={value => {
              if (!locked && value !== (emphasis[key] ?? 'normal')) onChange(key, value);
            }} />
          {key === 'mixing' && <p class="small muted" id="emphasis-mixing-hint">같은 반이었던 학생들이 특정 새 반에 몰리지 않도록 합니다.</p>}
        </div>
      ))}
    </div>
  );
}

function ResizeOptions({ control, resize, anyScore }) {
  const { resizeLevel, emphasis, history, locked, patchAuto } = control;
  return (
    <>
      {resize && (
        <div class="plan-settings">
          <div class="field">
            <span class="field-label" id="resize-level-label">옮기는 정도</span>
            <SlidingSeg class="seg--fill" aria-labelledby="resize-level-label" data-testid="resize-level" value={resizeLevel}
              options={LEVELS.map(({ value, label }) => ({ value, label, disabled: locked }))}
              onChange={value => {
                if (!locked && value !== resizeLevel) patchAuto({ resizeLevel: value });
              }} />
            <p class="small muted">{resizeLevel === 'compromise' && (!anyScore || emphasis.academic === 'off')
              ? '성비와 점수를 일정 범위 안에서 맞추면서 이동을 줄입니다.' : LEVELS.find(l => l.value === resizeLevel).hint}</p>
            {Object.keys(history).length ? <p class="small muted" data-testid="resize-history">
              돌려 본 결과 · {LEVELS.filter(l => history[l.value] != null)
                .map(l => `${l.label} ${history[l.value]}명`).join(' · ')}
            </p> : null}
          </div>
        </div>
      )}
      <details class="panel panel--muted plan-criteria" key="balance" data-testid="balance-emphasis">
        <summary><span><strong>균형에서 더 볼 것</strong> <span class="small muted">{emphasisText(emphasis)}</span></span></summary>
        <BalanceFields control={control} resize={resize} anyScore={anyScore}
          onChange={(key, value) => patchAuto({ emphasis: { ...emphasis, [key]: value }, resizeHistory: null })} />
        {resize && resizeLevel === 'minimum'
          ? <p class="small muted">‘가장 적게 옮기기’에서는 옮기는 학생 수가 같은 방법들 사이에서만 이 선택을 따릅니다.</p> : null}
        <p class="small muted">하나를 강하게 하면 다른 균형은 그만큼 덜 맞을 수 있고, 이미 고르게 맞은 항목은 더 나아지지 않을 수 있습니다. 이 선택은 저장되지 않고, 화면을 다시 열면 모두 '보통'으로 돌아갑니다.</p>
      </details>
    </>
  );
}

// 확인 창의 마지막 단추에서도 Tab으로 첫 고르기에 돌아온다.
function cycleRunFocus(e) {
  if (e.key !== 'Tab') return;
  const modal = e.target.closest('[role="alertdialog"]');
  if (!modal) return;
  const items = [...modal.querySelectorAll('button:enabled, summary')].filter(el => el.getClientRects().length);
  if (e.target !== (e.shiftKey ? items[0] : items.at(-1))) return;
  e.preventDefault();
  (e.shiftKey ? items.at(-1) : items[0]).focus();
}

export function useAutoAssign({ auto, setAuto, backend, students, relations, analysis, rawSettings, offline, showAuto, conflictText }) {
  const [dialog, setDialog] = useState(null);
  const { running, applying, result, resizeLevel, resizeHistory } = auto;
  const { resize } = analysis.plan;
  const mode = resize ? 'resize' : analysis.settings.mode;
  const runLabel = resize ? '학급 수 변경 재편성' : mode === 'repair' ? '자동 보정' : '자동 편성';
  const emphasis = { ...(resize ? auto.emphasis : rawSettings?.emphasis) };
  if (!students.some(s => typeof s.score === 'number')) emphasis.academic = 'normal';
  if (resize) delete emphasis.net;
  const patchAuto = (patch) => setAuto((a) => ({ ...a, ...(typeof patch === 'function' ? patch(a) : patch) }));
  const sig = useMemo(() => sheetSig(students, relations, rawSettings), [students, relations, rawSettings]);
  // 새 반만 손으로 고쳤을 때는 같은 기초 자료로 돌린 결과를 계속 비교할 수 있다.
  const resizing = !!resize;
  const baseSig = useMemo(() => resizing
    ? sheetSig(students.map(s => ({ ...s, newClass: null })), relations, rawSettings) : null,
    [resizing, students, relations, rawSettings]);
  const history = resizeHistory?.sig === baseSig ? resizeHistory.counts : {};
  useEffect(() => {
    if (resizeHistory && resizeHistory.sig !== baseSig) patchAuto({ resizeHistory: null });
  }, [baseSig, resizeHistory]);
  const locked = !!running || applying;
  const stale = result?.ok && result.sig !== sig;
  const close = () => setDialog(null);
  const askRun = () => setDialog('run');
  const askApply = () => setDialog('apply');
  const settings = () => setDialog('settings');
  const clear = () => patchAuto({ result: null, error: '', doneMsg: '' });

  const start = async () => {
    close();
    if (!analysis.canRun.ok || locked || (resize && resize.minimumMoves == null)) return;
    showAuto();
    const ctrl = new AbortController();
    patchAuto({ running: { phase: null, ctrl }, result: null, doneMsg: '', error: '', undo: null });
    let outcome;
    try {
      const { runAuto } = await import('../../collab/autoAssign.mjs');
      outcome = await runAuto({ students, relations, settings: rawSettings }, {
        resizeLevel, emphasis, signal: ctrl.signal,
        onProgress: ({ phase }) => patchAuto((a) => a.running?.ctrl === ctrl ? { running: { ctrl, phase } } : {}),
      });
    } catch {
      outcome = { ok: false, status: 'ERROR', message: '자동 편성 중 오류가 났습니다. 다시 시도해 주세요.' };
    }
    const level = resize ? `옮기는 정도 ${LEVELS.find(l => l.value === resizeLevel).label} · ` : '';
    patchAuto((a) => a.running?.ctrl === ctrl ? {
      running: null,
      result: { ...outcome, sig, mode, scoreKind: analysis.settings.scoreKind, choices: level + '균형 ' + emphasisText(emphasis) },
      ...(resize && outcome.ok ? {
        resizeHistory: { sig: baseSig, counts: { ...history, [resizeLevel]: outcome.summary.baseMovedCount } },
      } : {}),
    } : {});
  };

  const apply = async () => {
    close();
    if (!result?.ok || locked || stale || offline || !result.changes.length) return;
    patchAuto({ applying: true, error: '' });
    const moves = result.changes.map(({ studentId, from, to }) => ({ studentId, from: from ?? null, to }));
    const back = Object.fromEntries(moves.map((m) => [m.studentId, m.from]));
    const hardKeysBefore = analysis.plan.problems.hard.map(problemKey);
    try {
      const res = await backend.applyMovesChecked(moves);
      if (!res.ok) {
        patchAuto({ applying: false, error: conflictText(res), result: { ...result, sig: null } });
        return;
      }
      const n = res.count;
      patchAuto({ applying: false, result: null, doneMsg: `새 반 ${n}명을 표에 반영했습니다. 모든 선생님 화면에 바로 보입니다.`,
        undo: { back, moves, hardKeysBefore, n } });
    } catch (e) { patchAuto({ applying: false, error: friendlyError(e) }); }
  };
  return { ...auto, patchAuto, runLabel, history, emphasis, locked, stale, dialog, close, setDialog, settings, askRun, askApply, start, apply, clear, showAuto };
}

export function PlanActionBar({ isOwner, analysis, rawSettings, offline, control, ...props }) {
  const { settings: eff, canRun, plan } = analysis;
  const { running, locked, result, dialog, close, stale, applying } = control;
  const repair = eff.mode === 'repair';
  const { runLabel } = control;
  const { resize } = plan;
  const summary = `${resize ? runLabel : repair ? '기초 배정안 보정' : '전체 자동 편성'} · 새 학급 ${eff.classCount}개 · ${eff.scoreKind === 'rank' ? '석차' : '성적'}`;
  const blocker = canRun.blockers[0];
  const reason = blocker?.code === 'UNREVIEWED_GRADES' ? `등급 ${blocker.studentIds.length}명 입력 필요`
    : blocker?.code === 'BASE_INCOMPLETE' ? '기초 반 입력 필요' : '편성 전 확인하기';
  return (
    <section class="plan-bar" onKeyDown={dialog === 'run' ? cycleRunFocus : undefined} aria-label={isOwner ? '편성(담당자)' : '반편성 결과'} data-testid={isOwner ? 'owner-panel' : undefined}>
      <div class="plan-bar-title">
        <h2>반편성 결과</h2>
        {isOwner ? (
          !rawSettings && !resize ? <p class="small plan-note">설정 미저장 · 기본값(새 학급 {eff.classCount}개 · {repair ? '기초 배정안 보정' : '전체 자동 편성'} · 성적)</p>
            : <span class="small muted">{summary}</span>
        ) : <p class="small muted" data-testid="plan-homeroom-note">새 반은 모든 담임이 고칠 수 있습니다. 자동 편성·표에 반영·엑셀 내려받기는 담당 선생님이 합니다.</p>}
        {isOwner && resize && <span class="small muted" data-testid="resize-summary">
          {resize.baseCount === eff.classCount ? `기초 배정안의 반 번호가 새 1~${eff.classCount}반과 다름`
            : `기초 배정안 ${resize.baseCount}개 반 → 새 ${eff.classCount}개 반`}
        </span>}
        {offline && <p class="small plan-note">연결이 끊겼습니다. 보드 이동과 자동 편성 반영은 다시 연결된 뒤 가능합니다.</p>}
        {running && <>
          <span class="plan-running small" role="status" data-testid="auto-progress">{PHASE[resize ? 'full' : eff.mode]?.[running.phase] ?? '계산 중…'}</span>
          <button type="button" class="btn" onClick={() => running.ctrl.abort()}>멈추기</button>
        </>}
      </div>
      {isOwner && <>
        <div class="plan-bar-actions">
          <button type="button" class="btn" onClick={control.settings}>편성 기준</button>
          <button type="button" class="btn" onClick={() => control.setDialog('export')}>내보내기</button>
          <div class="plan-run row">
            {!canRun.ok && <button type="button" class="btn btn--ghost plan-note" onClick={control.showAuto}>{reason}</button>}
            {!repair && plan.assigned > 0 && !result && !running && <span class="small plan-note">처음부터 다시 짜므로 대부분의 학생이 바뀝니다.</span>}
            <button type="button" class="btn btn--primary" disabled={!canRun.ok || locked} data-testid="auto-run" onClick={control.askRun}>{runLabel}</button>
          </div>
        </div>
        {dialog === 'settings' && <PlanSettingsDrawer {...props} analysis={analysis} rawSettings={rawSettings} control={control} />}
        {dialog === 'export' && <ExportDialog {...props} analysis={analysis} close={close} />}
        {dialog === 'run' && <ConfirmModal title={resize ? '학급 수를 바꿔 다시 편성할까요?' : repair ? '기초 배정안을 보정할까요?' : '전체 자동 편성을 시작할까요?'}
          confirmLabel={runLabel} disabled={!canRun.ok || locked || (resize && resize.minimumMoves == null)} onConfirm={control.start} onCancel={close}>
          <strong>{summary} · {analysis.total}명</strong>
          {resize ? <p data-testid="resize-notice">{resizeNotice(resize, eff.classCount)}</p> : repair ? <>
            <p>기초 반에서 다시 시작하므로 직접 고친 새 반이 달라질 수 있습니다.</p>
            <p>{tolText(eff.repair.sizeTolerance, '반별 인원')} · {tolText(Math.max(eff.repair.genderTolerance, eff.repair.sizeTolerance), '남녀 수')}
              {props.anyScore && (eff.repair.limitAcademic ? ' · 반 평균 변화 폭 제한' : ' · 반 평균 제한 없음')}
              {eff.repair.resolvePreferred && ' · 되도록 조건 풀기'}{eff.repair.relieveBurden && ' · 지도 부담 줄이기'} · {extraSettingsText(eff.repair, analysis.total)}</p>
          </> : <p>정원과 필수 조건을 지키면서 반을 처음부터 다시 짭니다. 대부분의 학생이 바뀝니다.</p>}
          {resize ? <ResizeOptions control={control} resize={resize} anyScore={props.anyScore} />
            : <p>균형 중요도 · {emphasisText(control.emphasis)}</p>}
          <p>계산만 먼저 하고 표에는 바로 반영하지 않습니다.</p>
          {!canRun.ok && <p class="field-error">입력 내용이 바뀌었습니다. 편성 전 확인할 내용을 살펴보세요.</p>}
        </ConfirmModal>}
        {dialog === 'apply' && result?.ok && <ConfirmModal title={`새 반 ${result.changes.length}명을 표에 반영할까요?`} confirmLabel="표에 반영"
          disabled={stale || applying || offline} onCancel={close} onConfirm={control.apply}>
          <p>미리 보기에 나온 학생의 새 반만 바뀝니다. 모든 선생님 화면에 바로 보이며 반영 직후 되돌릴 수 있습니다.</p>
          {(stale || offline) && <p class="field-error">{offline ? '연결이 끊겼습니다.' : '표가 바뀌었습니다. 다시 계산해 주세요.'}</p>}
        </ConfirmModal>}
      </>}
    </section>
  );
}

function PlanSettingsDrawer({ backend, analysis, rawSettings, control, anyScore, rows, openImport }) {
  const { close, locked, clear } = control;
  const eff = analysis.settings;
  const repair = eff.mode === 'repair';
  const { resize } = analysis.plan;
  const noBase = repair && !rows.some((s) => Number.isInteger(s.baseClass));
  const [err, setErr] = useState('');
  const [countDraft, setCountDraft] = useState(null);
  const [countErr, setCountErr] = useState('');
  const [budgetDraft, setBudgetDraft] = useState(null);
  const { softMoveBudget, netTolerance, relieveBurden, resolvePreferred } = eff.repair;
  const autoBudget = autoMoveBudget(analysis.total);
  const budgetMode = softMoveBudget == null ? 'auto' : softMoveBudget === 0 ? 'none' : 'custom';
  const softOff = !relieveBurden && !resolvePreferred;
  const budgetInvalid = budgetDraft != null && (!/^\d+$/.test(budgetDraft) || !validSoftMoveBudget(Number(budgetDraft)));
  const netChoices = [3, 5, 7];
  if (!netChoices.includes(netTolerance)) netChoices.push(netTolerance);

  const save = (patch) => {
    setErr('');
    backend.updateSettings(settingsPatch(rawSettings, eff, patch)).catch((e) => setErr(friendlyError(e)));
    clear();
  };
  /** 보정 기준 저장(담당자가 고른 값만 바꾸고 나머지는 지금 값 그대로). */
  const saveRepair = (patch) => save({ repair: { ...eff.repair, ...patch } });
  const pickBudget = mode => {
    if (locked || softOff || mode === budgetMode) return;
    setBudgetDraft(null);
    saveRepair({ softMoveBudget: mode === 'none' ? 0 : mode === 'auto' ? null : Math.min(50, Math.max(1, autoBudget)) });
  };
  const commitBudget = () => {
    if (locked || softOff || budgetDraft == null || budgetInvalid) return;
    const n = Number(budgetDraft);
    setBudgetDraft(null);
    if (n !== softMoveBudget) saveRepair({ softMoveBudget: n });
  };
  const commitCount = () => {
    if (countDraft === null) return;
    const t = countDraft.trim();
    const n = Number(t);
    if (!/^\d+$/.test(t) || n < CLASS_COUNT_MIN || n > CLASS_COUNT_MAX) { setCountErr(`새 학급 수는 ${CLASS_COUNT_MIN}~${CLASS_COUNT_MAX} 사이 숫자로 넣어 주세요.`); return; }
    setCountErr(''); setCountDraft(null);
    if (n !== eff.classCount || !rawSettings) save({ classCount: n });
  };

  return (
    <Drawer open title="편성 기준" onClose={close}>
      <div class="stack">
        <p class="muted small">값을 고르면 모든 선생님의 표에 바로 저장됩니다.</p>
        <div class="plan-settings">
          <div class="field">
            <label for="plan-class-count">새 학급 수</label>
            <input id="plan-class-count" data-autofocus class="input input--narrow" inputMode="numeric" disabled={locked}
              value={countDraft ?? String(eff.classCount || '')} aria-invalid={countErr ? 'true' : undefined} aria-describedby={countErr ? 'plan-class-count-err' : undefined}
              onInput={(e) => { setCountDraft(e.currentTarget.value); setCountErr(''); }} onBlur={commitCount}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitCount(); } else if (e.key === 'Escape') { setCountDraft(null); setCountErr(''); } }}
              data-testid="class-count" />
            {countErr ? <p id="plan-class-count-err" class="field-error" role="alert">{countErr}</p> : null}
          </div>
          {resize && <Banner kind="info"><p data-testid="resize-notice">{resizeNotice(resize, eff.classCount)}</p></Banner>}
          <div class="field">
            <span class="field-label" id="plan-mode-label">편성 방식</span>
            <SlidingSeg aria-labelledby="plan-mode-label" value={eff.mode} onChange={(v) => !locked && save({ mode: v })}
              options={[{ value: 'repair', label: '기초 배정안 보정(추천)', disabled: locked }, { value: 'full', label: '전체 자동 편성', disabled: locked }]} />
          </div>
          <div class="field">
            <span class="field-label" id="plan-score-label">성적 종류</span>
            <SlidingSeg aria-labelledby="plan-score-label" value={eff.scoreKind} onChange={(v) => !locked && save({ scoreKind: v })}
              options={[{ value: 'score', label: '성적(높을수록 좋음)', disabled: locked }, { value: 'rank', label: '석차(낮을수록 좋음)', disabled: locked }]} />
          </div>
        </div>
        {!resize && <section class="panel panel--muted repair-criteria" data-testid="balance-emphasis" aria-labelledby="balance-title">
          <h3 id="balance-title" class="field-label">균형 중요도</h3>
          <BalanceFields control={control} anyScore={anyScore}
            onChange={(key, value) => save({ emphasis: { ...rawSettings?.emphasis, [key]: value } })} />
          <p class="small muted">{!repair
            ? '종합점수는 반마다 양수와 음수를 모두 더한 값입니다. 최고 반과 최저 반의 차이를 0~1점으로 줄이는 것이 목표입니다.'
            : softOff || softMoveBudget === 0
              ? '추가 이동이 꺼져 있어 중요도가 보정에 적용되지 않습니다. 아래 보정 기준에서 추가 이동을 허용해 주세요.'
              : '꼭 고칠 문제를 먼저 풀고, 추가 이동 한도 안에서 중요도에 따라 균형을 맞춥니다.'}</p>
          {repair && !softOff && !relieveBurden && <p class="small muted">지도 부담은 아래 보정 기준에서 ‘줄이기’를 선택하면 적용됩니다.</p>}
          {repair && anyScore && eff.repair.limitAcademic && control.emphasis.academic === 'off'
            && <p class="small muted">성적을 안 봐도 반 평균 변화 폭 제한은 지킵니다.</p>}
        </section>}
        {resize ? <p class="small muted">학급 수가 바뀌면 보정 기준 대신 ‘옮기는 정도’를 재편성을 시작할 때 고릅니다.</p> : repair ? (
          <details class="panel panel--muted plan-criteria repair-criteria" data-testid="repair-criteria">
            <summary>
              <span class="repair-summary">
                <strong>보정 기준</strong>
                <span class="small muted">{tolText(eff.repair.sizeTolerance, '반별 인원')} · {tolText(Math.max(eff.repair.genderTolerance, eff.repair.sizeTolerance), '남녀 수')}</span>
                <span class="small muted">{extraSettingsText(eff.repair, analysis.total)}</span>
              </span>
            </summary>
            <div class="stack">
              <section class="plan-settings" aria-labelledby="plan-required">
                <h3 id="plan-required">꼭 지킬 범위</h3>
                <p class="small muted">‘그대로’를 고르면 기초 반의 인원을 유지합니다. 최대 ±2명까지 넓힐 수 있습니다.</p>
                <div class="field">
                  <span class="field-label" id="plan-tol-size">반별 인원</span>
                  <SlidingSeg aria-labelledby="plan-tol-size" value={eff.repair.sizeTolerance} onChange={(v) => !locked && saveRepair({ sizeTolerance: v })}
                    options={TOL.map((o) => ({ ...o, disabled: locked }))} />
                </div>
                <div class="field">
                  <span class="field-label" id="plan-tol-gender">반별 남녀 수</span>
                  <SlidingSeg aria-labelledby="plan-tol-gender" value={eff.repair.genderTolerance} onChange={(v) => !locked && saveRepair({ genderTolerance: v })}
                    options={TOL.map((o) => ({ ...o, disabled: locked }))} />
                </div>
                {anyScore ? (
                  <div class="field">
                    <span class="field-label" id="plan-tol-acad">반 평균 {eff.scoreKind === 'rank' ? '석차' : '성적'}</span>
                    <SlidingSeg aria-labelledby="plan-tol-acad" value={eff.repair.limitAcademic} onChange={(v) => !locked && saveRepair({ limitAcademic: v })}
                      options={[{ value: true, label: '변화 폭 제한', disabled: locked }, { value: false, label: '제한 없음', disabled: locked }]} />
                  </div>
                ) : null}
                {eff.repair.sizeTolerance > eff.repair.genderTolerance ? <p class="small plan-note">반별 인원을 넓히면 남녀 수도 같은 폭(±{eff.repair.sizeTolerance}명)까지 함께 허용됩니다.</p> : null}
              </section>
              <section class="plan-settings" aria-labelledby="plan-extra">
                <h3 id="plan-extra">더 고칠 것</h3>
                <div class="field">
                  <span class="field-label" id="plan-soft-prefer">되도록 같은 반·다른 반 요청</span>
                  <SlidingSeg aria-labelledby="plan-soft-prefer" value={eff.repair.resolvePreferred} onChange={(v) => !locked && saveRepair({ resolvePreferred: v })}
                    options={[{ value: true, label: '풀기', disabled: locked }, { value: false, label: '풀지 않음', disabled: locked }]} />
                </div>
                <div class="field">
                  <span class="field-label" id="plan-soft-burden">지도 부담 쏠림</span>
                  <SlidingSeg aria-labelledby="plan-soft-burden" value={eff.repair.relieveBurden} onChange={(v) => !locked && saveRepair({ relieveBurden: v })}
                    options={[{ value: true, label: '줄이기', disabled: locked }, { value: false, label: '줄이지 않음', disabled: locked }]} />
                  <div class="field plan-net-tolerance">
                    <span class="field-label" id="plan-net-tolerance">종합점수 쏠림 판단 기준</span>
                    <SlidingSeg aria-labelledby="plan-net-tolerance" aria-describedby="plan-net-hint" value={netTolerance}
                      onChange={v => !locked && relieveBurden && saveRepair({ netTolerance: v })}
                      options={netChoices.map(value => ({ value, label: value === 5 ? '5점(기본)' : `${value}점`, disabled: locked || !relieveBurden }))} />
                    <p class="small muted" id="plan-net-hint">
                      음수 등급 학생이 있는 반의 종합점수가 반 인원에 맞춰 고르게 나눈 값보다 {netTolerance}점 넘게 낮으면 쏠림으로 봅니다.
                      숫자가 작을수록 더 엄격하게 판단합니다.
                    </p>
                    <p class="small muted">음의 합계에는 별도 기준을 씁니다. 고르게 나눈 값보다 {NEGATIVE_TOLERANCE}점 넘게 크면 쏠림으로 봅니다.</p>
                    {!relieveBurden && <p class="small muted">지도 부담 쏠림을 ‘줄이기’로 바꾸면 정할 수 있습니다.</p>}
                  </div>
                </div>
                <div class="field">
                  <span class="field-label" id="plan-move-budget">추가로 옮길 학생</span>
                  <SlidingSeg class="seg--fill" aria-labelledby="plan-move-budget" aria-describedby="plan-budget-hint" value={budgetMode} onChange={pickBudget}
                    options={[['auto', `자동 ${autoBudget}명`], ['custom', '직접'], ['none', '더 옮기지 않음']]
                      .map(([value, label]) => ({ value, label, disabled: locked || softOff }))} />
                  {budgetMode === 'custom' && <div class="row">
                    <label for="plan-budget-count">최대 인원(0~50명)</label>
                    <input id="plan-budget-count" class="input input--narrow num" inputMode="numeric" type="number" min="0" max="50" step="1"
                      disabled={locked || softOff} value={budgetDraft ?? String(softMoveBudget)}
                      aria-invalid={budgetInvalid || undefined} aria-describedby={budgetInvalid ? 'plan-budget-error' : undefined}
                      onInput={e => setBudgetDraft(e.currentTarget.value)} onBlur={commitBudget}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { e.preventDefault(); commitBudget(); }
                        if (e.key === 'Escape' && budgetDraft != null) { e.stopPropagation(); setBudgetDraft(null); }
                      }} />
                  </div>}
                  {budgetInvalid && <p id="plan-budget-error" class="field-error" role="alert">0~50 사이의 정수를 넣어 주세요. 아직 저장되지 않았습니다.</p>}
                  <p class="small muted" id="plan-budget-hint">{softOff
                    ? '되도록 요청과 지도 부담을 모두 꺼서 더 옮기지 않습니다.'
                    : '꼭 고칠 문제를 푼 뒤, 되도록 요청과 반별 균형을 위해 이 인원 안에서만 더 옮깁니다.'}</p>
                </div>
              </section>
            </div>
          </details>
        ) : null}
        {locked ? <p class="small muted">{RUNNING_LOCK_TEXT}</p> : null}
        {noBase ? (
          <Banner kind="info">
            <p>기초 배정안을 먼저 가져와 주세요(입력 표 → 명단 가져오기). 기초 반이 있어야 가장 적게 옮기는 보정을 할 수 있습니다.</p>
            <button type="button" class="btn" onClick={() => { close(); openImport(); }}>명단 가져오기 열기</button>
          </Banner>
        ) : null}
        {err && <Banner kind="error">{err}</Banner>}
        <button type="button" class="btn" onClick={close}>닫기</button>
      </div>
    </Drawer>
  );
}

function ExportDialog({ rows, relations, analysis, practice, anyScore, close }) {
  const { settings: eff, plan } = analysis;
  const [err, setErr] = useState('');
  const [sens, setSens] = useState({ grade: false, score: false, marks: false });
  const anyMark = rows.some((s) => MARK_KEYS.some((k) => s[k] === true));
  const exportBlocked = plan.unassignedIds.length + plan.outOfRangeIds.length;
  const doExport = async (kind) => {
    setErr('');
    try {
      const [{ buildExport }, XLSX] = await Promise.all([import('../../collab/exportSheet.mjs'), loadXlsx()]);
      const includeSensitive = kind === 'teacher' ? Object.keys(sens).filter((k) => sens[k] && (k !== 'score' || anyScore) && (k !== 'marks' || anyMark)) : [];
      const r = await buildExport({ students: rows, relations, settings: eff }, { kind, format: 'xlsx', XLSX, includeSensitive });
      if (!r.ok) { setErr(r.issues.slice(0, 3).map((i) => i.message).join(' ')); return; }
      downloadBytes(r.data, r.fileName, r.mime);
    } catch { setErr('엑셀 파일을 만들지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); }
  };

  return (
    <Dialog open title="내보내기" onClose={close}>
      <div class="plan-export stack">
        <h3>엑셀 내려받기</h3>
        {practice?.practiceCount > 0 && <Banner kind="warn">연습 자료 {practice.practiceCount}명이 들어 있습니다. 실제 명단과 섞이지 않았는지 확인해 주세요.</Banner>}
        {err && <Banner kind="error">{err}</Banner>}
        <div class="row">
          <button type="button" class="btn" disabled={!!exportBlocked} onClick={() => doExport('teacher')} data-testid="export-teacher">교사용 엑셀 내려받기</button>
          <button type="button" class="btn" disabled={!!exportBlocked} onClick={() => doExport('public')} data-testid="export-public">게시용 엑셀 내려받기</button>
          <label class="check small"><input type="checkbox" checked={sens.grade} onChange={(e) => setSens({ ...sens, grade: e.currentTarget.checked })} data-testid="export-grade" /><span>교사용에 등급 넣기</span></label>
          {anyScore ? <label class="check small"><input type="checkbox" checked={sens.score} onChange={(e) => setSens({ ...sens, score: e.currentTarget.checked })} /><span>교사용에 {eff.scoreKind === 'rank' ? '석차' : '성적'} 넣기</span></label> : null}
          {anyMark ? <label class="check small"><input type="checkbox" checked={sens.marks} onChange={(e) => setSens({ ...sens, marks: e.currentTarget.checked })} data-testid="export-marks" /><span>교사용에 다문화·특수반 넣기</span></label> : null}
        </div>
        {exportBlocked ? (
          <p class="small field-error" data-testid="export-blocked">새 반이 비었거나 새 학급 수 밖인 학생이 {exportBlocked}명 있어 내려받을 수 없습니다. 학생 표에서 새 반을 모두 채운 뒤 내려받아 주세요.</p>
        ) : null}
        {plan.problems.hard.length ? <p class="small plan-note">꼭 고칠 문제가 {plan.problems.hard.length}건 남아 있습니다. 확인한 뒤 내려받아 주세요.</p> : null}
        <p class="small muted">게시용에는 새 반·새 번호·이름·성별·이전 반·이전 번호만 들어갑니다(등급·성적·메모·관계·다문화·특수반·기초 반 없음).</p>
      </div>
    </Dialog>
  );
}
