// RepairCriteriaPanel.jsx — [G2A] 보정 기준: 한 줄 요약 + 접어 둔 "기준 확인·변경".
//   값은 project.repairSettings 에 저장한다. 반 평균 제한 해제는 limitAcademic:false 로만 저장한다(빈 칸 = 자동). [개정 1]
//   인원 허용 폭을 바꿔도 새 학급의 꼭 지킬 정원(기초 인원 ±2명)은 바뀌지 않는다.
import { useState } from 'preact/hooks';
import { actions, selectors } from '../state/appStore.mjs';
import { criteriaSummaryText, academicSubject, academicWord, genderToleranceNote, criteriaInvalidText, RUNNING_LOCK_TEXT } from '../state/teacherText.mjs';

const TOL = [[0, '그대로'], [1, '±1명'], [2, '±2명']];
const fmtNum = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '');

function Seg({ label, value, options, onPick, disabled }) {
  return (
    <div class="row">
      <span class="strong" style={{ minWidth: '12rem' }}>{label}</span>
      <div class="seg" role="group" aria-label={label}>
        {options.map(([v, t]) => <button type="button" class="seg-btn" key={String(v)} aria-pressed={value === v} disabled={disabled} onClick={() => onPick(v)}>{t}</button>)}
      </div>
    </div>
  );
}

/** 숫자 칸: 바뀐 값을 칸에서 벗어날 때(또는 Enter) 저장한다. 빈 칸·잘못된 값은 저장하지 않고 되돌린다. */
function NumberInput({ id, value, placeholder, onCommit, disabled, step = '0.1', integer = false }) {
  const [text, setText] = useState(null);
  const shown = text ?? (value === null || value === undefined ? '' : String(value));
  const commit = () => {
    if (text === null) return;
    const v = Number(text);
    setText(null);
    if (text.trim() === '' || !Number.isFinite(v) || v < 0 || (integer && !Number.isInteger(v))) return;
    if (v !== value) onCommit(v);
  };
  return (
    <input
      id={id} class="input input--narrow num" type="number" min="0" step={step} inputMode={integer ? 'numeric' : 'decimal'} value={shown} placeholder={placeholder} disabled={disabled}
      onInput={(e) => setText(e.currentTarget.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
    />
  );
}

export function RepairCriteriaPanel({ state, diag }) {
  const settings = selectors.repairSettings(state);
  const project = state.collector?.project ?? state.project;
  const acad = project?.academicSettings?.enabled === true;
  const unit = acad ? (project.academicSettings.direction === 'lower_better' ? 'rank' : 'score') : null;
  const word = academicWord(unit);
  const criteria = diag?.ready ? diag.criteria : null;
  // 수합 전에는 settings 로 같은 규칙을 적용해 보여 준다(D-016: 남녀 수 허용 폭은 인원 허용 폭보다 좁게 적용하지 않음).
  const shownCriteria = criteria ?? {
    ...settings, academicUnit: unit, academicTolerance: settings.academicTolerance, softMoveBudget: settings.softMoveBudget,
    genderTolerance: Math.max(settings.genderTolerance ?? 0, settings.sizeTolerance ?? 0),
  };
  const genderNote = genderToleranceNote(criteria, settings);
  const invalidNote = criteriaInvalidText(criteria);
  const softOff = settings.resolvePreferred === false && settings.relieveBurden === false;
  const running = state.run.status === 'running';
  const hasPlans = state.planOrder.length > 0;
  const set = (patch) => actions.setRepairSettings(patch);
  const autoAcad = criteria?.defaults?.academicTolerance ?? null;
  const autoBudget = criteria?.defaults?.softMoveBudget ?? null;
  const budgetMode = settings.softMoveBudget === 0 ? 'none' : settings.softMoveBudget === null ? 'auto' : 'custom';
  const acadUnitWord = unit === 'rank' ? '등' : '점';

  return (
    <div class="stack" data-tour="s3-repair-criteria">
      <p class="row" style={{ alignItems: 'baseline' }}>
        <strong>보정 기준</strong>
        <span>{criteriaSummaryText(shownCriteria, settings)}{criteria ? '' : ' (자동 기본값의 실제 숫자는 수합이 끝나면 보여 드립니다)'}</span>
      </p>
      {invalidNote ? <div class="banner banner--warn" role="status"><p class="banner-title">{invalidNote}</p></div> : null}
      <details class="panel panel--muted">
        <summary><strong>기준 확인·변경</strong></summary>
        <div class="stack">
          <p class="small muted">자동 보정은 이 기준 안에서만 학생을 옮깁니다. 기준을 스스로 넓히지 않습니다.{hasPlans ? ' 기준을 바꾸면 이미 만든 안은 다시 보정해야 확정할 수 있습니다.' : ''}</p>
          {running ? <p class="small" role="note">{RUNNING_LOCK_TEXT}</p> : null}
          <Seg label="반별 인원" value={settings.sizeTolerance} options={TOL} disabled={running} onPick={(v) => set({ sizeTolerance: v })} />
          <Seg label="반별 남녀 수" value={settings.genderTolerance} options={TOL} disabled={running} onPick={(v) => set({ genderTolerance: v })} />
          {genderNote ? <p class="small" role="note">{genderNote}</p> : null}
          <p class="small muted">'그대로'는 반마다 인원(남녀 수)이 기초 배정과 같게 유지되는 교환만 한다는 뜻입니다. 인원을 넓혀도 반마다 꼭 지킬 정원(기초 인원 ±2명)은 그대로입니다.</p>
          {acad ? (
            <div class="stack">
              <Seg label={`반 평균 ${word}`} value={settings.limitAcademic !== false} options={[[true, '변화 폭 제한'], [false, '제한 없음']]} disabled={running} onPick={(v) => set({ limitAcademic: v })} />
              {settings.limitAcademic !== false ? (
                <div class="row">
                  <label class="strong" for="s3-acad-tol" style={{ minWidth: '12rem' }}>허용 폭({acadUnitWord})</label>
                  <NumberInput id="s3-acad-tol" value={settings.academicTolerance} placeholder={autoAcad !== null ? `자동 ${fmtNum(autoAcad)}` : '자동'} disabled={running} onCommit={(v) => set({ academicTolerance: v })} />
                  {settings.academicTolerance !== null ? <button type="button" class="btn btn--ghost" disabled={running} onClick={() => set({ academicTolerance: null })}>자동 값으로</button> : null}
                  <span class="small muted">{autoAcad !== null ? `자동 값은 ${fmtNum(autoAcad)}${acadUnitWord}입니다(학년 전체 ${word}가 흩어진 정도의 5%).` : '자동 값은 수합이 끝나면 계산합니다.'} 반 평균 {word}이(가) 이보다 많이 달라지는 교환은 하지 않습니다.</span>
                </div>
              ) : <p class="small muted">반 평균 {academicSubject(unit)} 얼마나 달라지는지는 보지 않습니다. 그래도 결과 화면에서 반별 평균을 전후로 보여 드립니다.</p>}
            </div>
          ) : <p class="small muted">석차·성적을 쓰지 않아 반 평균 기준은 없습니다.</p>}
          <div class="stack">
            <Seg label="되도록 떨어뜨리기·함께 두기 요청 풀기" value={settings.resolvePreferred !== false} options={[[true, '풀기'], [false, '풀지 않음']]} disabled={running} onPick={(v) => set({ resolvePreferred: v })} />
            <Seg label="지도 부담 쏠림 줄이기" value={settings.relieveBurden !== false} options={[[true, '줄이기'], [false, '줄이지 않음']]} disabled={running} onPick={(v) => set({ relieveBurden: v })} />
            <Seg
              label="권장 조건·지도 부담 때문에 더 옮기기" value={budgetMode} disabled={running || softOff}
              options={[['none', '하지 않음'], ['auto', autoBudget !== null ? `자동(최대 ${autoBudget}명)` : '자동'], ['custom', '직접 정하기']]}
              onPick={(v) => set({ softMoveBudget: v === 'none' ? 0 : v === 'auto' ? null : Math.max(1, autoBudget ?? 2) })}
            />
            {budgetMode === 'custom' ? (
              <div class="row">
                <label class="strong" for="s3-soft-budget" style={{ minWidth: '12rem' }}>최대 몇 명까지</label>
                <NumberInput id="s3-soft-budget" value={settings.softMoveBudget} step="1" integer disabled={running || softOff} onCommit={(v) => set({ softMoveBudget: v })} />
                <span class="small muted">명</span>
              </div>
            ) : null}
            <p class="small muted">{softOff
              ? '위 두 가지를 모두 끄면 꼭 고쳐야 할 문제만 풀고 더 옮기지 않습니다.'
              : '꼭 고쳐야 할 문제를 푼 다음, 위에서 켠 것(되도록 떨어뜨리기·함께 두기 요청, 지도 부담 쏠림)을 줄일 수 있을 때만 이 인원 안에서 더 옮깁니다. 문제 수가 실제로 줄지 않거나 새 문제가 생기는 이동은 하지 않습니다.'}</p>
          </div>
          <div class="banner banner--neutral">
            <p class="banner-title">'지도 부담이 몰린 반'은 이렇게 봅니다(바꿀 수 없음)</p>
            <ul>
              <li>−3 학생 수가 고르게 나눴을 때보다 많을 때</li>
              <li>음(−) 등급 학생 수가 고르게 나눴을 때보다 2명 이상 많을 때</li>
            </ul>
          </div>
        </div>
      </details>
    </div>
  );
}
