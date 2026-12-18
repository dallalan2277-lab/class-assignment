// PlanOwner.jsx — "새 반 보기"의 담당자 판(담임에게는 보이지 않는다).
// 편성 설정(바로 저장) → 자동 편성/자동 보정(못 돌리는 이유와 가는 단추) → 진행·멈추기 → 미리 보기 → 표에 반영(확인 창) → 되돌리기
// → 엑셀 내려받기(교사용·게시용). 엔진·xlsx·내보내기 모듈은 누를 때 import() 로 불러온다. 표에는 바뀐 새 반 칸만 쓴다.
import { useMemo, useRef, useState } from 'preact/hooks';
import { friendlyError } from '../../collab/backend.mjs';
import { normalizeSheet, CLASS_COUNT_MIN, CLASS_COUNT_MAX } from '../../collab/toInstance.mjs';
import { Banner, ConfirmModal, SlidingSeg } from '../components/common.jsx';
import { RUNNING_LOCK_TEXT } from '../state/teacherText.mjs';
import { downloadBytes, loadXlsx, settingsPatch, studentLabel } from './shared.jsx';

const PHASE = {
  repair: { diagnose: '기초 배정안을 점검하는 중…', highs_loading: '가장 적게 옮기는 방법 확인 중…', highs_done: '가장 적게 옮기는 방법 확인 중…', search: '가장 적게 옮기는 방법 확인 중…', soft: '되도록 조건을 살피는 중…', validated: '결과를 다시 확인하는 중…' },
  full: { preflight: '계산 중…', first_draft: '계산 중…', candidate: '더 고르게 나누는 방법을 찾는 중…', highs_loading: '더 고르게 나누는 방법을 찾는 중…', highs_done: '결과를 다시 확인하는 중…', validated: '결과를 다시 확인하는 중…', explaining: '결과를 다시 확인하는 중…' },
};
const TOL = [{ value: 0, label: '그대로' }, { value: 1, label: '±1명' }, { value: 2, label: '±2명' }];
const EMPHASIS = [
  { key: 'academic', label: '성적' }, { key: 'burden', label: '지도 부담' }, { key: 'mixing', label: '이전 반 섞기' },
];
const STRENGTH = { off: '안 봄', weak: '약하게', normal: '보통', strong: '강하게' };
const LEVELS = [
  { value: 'minimum', label: '가장 적게 옮기기', hint: '필수 조건을 지키면서 옮기는 학생 수를 먼저 줄입니다.' },
  { value: 'compromise', label: '절충', hint: '성비와 점수, 평균 성적을 일정 범위 안에서 맞추면서 이동을 줄입니다.' },
  { value: 'balance', label: '균형 먼저', hint: '반별 균형을 먼저 맞추고, 균형이 같으면 덜 옮깁니다.' },
];
const tolText = (v, what) => (v ? `${what} ±${v}명까지` : `${what} 그대로`);
const FAIL_KIND = { INFEASIBLE: 'error', VERIFY_FAILED: 'error', ERROR: 'error', BLOCKED_BY_CRITERIA: 'warn', UNKNOWN: 'warn', NOT_READY: 'warn', CANCELLED: 'neutral' };

/** 표 자료의 지문 — 미리 보기를 만든 뒤 표가 바뀌었는지 알아본다. */
function sheetSig(students, relations, raw, includeNewClass = true) {
  return JSON.stringify([
    students.map((s) => [s.id, includeNewClass ? s.newClass ?? null : null, s.baseClass ?? null, s.grade ?? null, s.gender, s.prevClass ?? null, s.number ?? null, s.score ?? null, s.name]),
    (relations ?? []).map((r) => r.id).sort(), raw ?? null,
  ]);
}

/**
 * auto/setAuto: 계산 상태는 화면 맨 위(SharedSheet)에 둔다 — 탭을 바꿔도 계산·미리 보기·되돌리기가 끊기지 않게.
 * auto = { running:{ phase, ctrl }|null, result|null, applying, doneMsg, undo:{ back, n }|null }
 */
export function PlanOwner({ backend, students, relations, analysis, rawSettings, offline, goInput, openImport, auto, setAuto }) {
  const [open, setOpen] = useState(true);
  const [err, setErr] = useState('');
  const [ask, setAsk] = useState(false);
  const { running, result, applying, doneMsg } = auto;
  const patchAuto = (p) => setAuto((a) => ({ ...a, ...(typeof p === 'function' ? p(a) : p) }));
  const setResult = (r) => patchAuto({ result: r });
  const setDoneMsg = (m) => patchAuto({ doneMsg: m });
  const [sens, setSens] = useState({ grade: false, score: false });
  const [countDraft, setCountDraft] = useState(null);
  const [countErr, setCountErr] = useState('');
  const countRef = useRef(null);

  const eff = analysis.settings;
  const plan = analysis.plan;
  const { resize } = plan;
  const rows = useMemo(() => normalizeSheet(students).rows, [students]);
  const byId = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);
  const sig = useMemo(() => sheetSig(students, relations, rawSettings), [students, relations, rawSettings]);
  const repair = eff.mode === 'repair';
  const anyBase = rows.some((s) => Number.isInteger(s.baseClass));
  const anyScore = rows.some((s) => typeof s.score === 'number');
  const locked = !!running || applying;
  const stale = result?.ok && result.sig !== sig;
  const resizeLevel = auto.resizeLevel ?? 'compromise';
  const emphasis = auto.emphasis ?? {};
  const choices = EMPHASIS.filter(({ key }) => key !== 'academic' || anyScore);
  const emphasisText = choices.filter(({ key }) => emphasis[key] && emphasis[key] !== 'normal')
    .map(({ key, label }) => label + ' ' + STRENGTH[emphasis[key]]).join(' · ') || '모두 보통';
  const resizeDone = resize && plan.assigned === analysis.total && !plan.problems.hard.length;
  const baseSig = useMemo(() => resize ? sheetSig(students, relations, rawSettings, false) : null,
    [!!resize, students, relations, rawSettings]);
  const history = auto.resizeHistory?.sig === baseSig ? auto.resizeHistory.counts : {};


  const save = (patch) => {
    setErr('');
    backend.updateSettings(settingsPatch(rawSettings, eff, patch)).catch((e) => setErr(friendlyError(e)));
    setResult(null);
  };
  /** 보정 기준 저장(담당자가 고른 값만 바꾸고 나머지는 지금 값 그대로). */
  const saveRepair = (patch) => save({ repair: { ...eff.repair, ...patch } });
  const commitCount = () => {
    if (countDraft === null) return;
    const t = countDraft.trim();
    const n = Number(t);
    if (!/^\d+$/.test(t) || n < CLASS_COUNT_MIN || n > CLASS_COUNT_MAX) { setCountErr(`새 학급 수는 ${CLASS_COUNT_MIN}~${CLASS_COUNT_MAX} 사이 숫자로 넣어 주세요.`); return; }
    setCountErr(''); setCountDraft(null);
    if (n !== eff.classCount || !rawSettings) save({ classCount: n });
  };

  const start = async () => {
    const ctrl = new AbortController();
    patchAuto({ running: { phase: null, ctrl }, result: null, doneMsg: '', undo: null }); setErr('');
    const at = sig;
    const mode = resize ? 'resize' : eff.mode;
    let r;
    try {
      const { runAuto } = await import('../../collab/autoAssign.mjs');
      r = await runAuto({ students, relations, settings: rawSettings }, {
        resizeLevel, emphasis,
        signal: ctrl.signal, onProgress: ({ phase }) => patchAuto((a) => (a.running ? { running: { ...a.running, phase } } : {})),
      });
      r = { ...r, sig: at, mode };
    } catch {
      r = { ok: false, status: 'ERROR', message: '자동 편성 중 오류가 났습니다. 다시 시도해 주세요.', mode };
    }
    patchAuto({ running: null, result: r, ...(resize && r.ok ? {
      resizeHistory: { sig: baseSig, counts: { ...history, [resizeLevel]: r.summary.baseMovedCount } },
    } : {}) });
  };
  const stop = () => running?.ctrl.abort();

  const apply = async () => {
    setAsk(false); setErr('');
    patchAuto({ applying: true });
    const changes = result.changes;
    const forward = Object.fromEntries(changes.map((c) => [c.studentId, c.to]));
    const back = Object.fromEntries(changes.map((c) => [c.studentId, c.from]));
    try {
      const n = await backend.applyNewClasses(forward);
      patchAuto({ applying: false, result: null, doneMsg: `새 반 ${n}명을 표에 반영했습니다. 모든 선생님 화면에 바로 보입니다.`, undo: { back, n } });
    } catch (e) { patchAuto({ applying: false }); setErr(friendlyError(e)); }
  };

  const exportBlocked = plan.unassignedIds.length + plan.outOfRangeIds.length;
  const doExport = async (kind) => {
    setErr('');
    try {
      const [{ buildExport }, XLSX] = await Promise.all([import('../../collab/exportSheet.mjs'), loadXlsx()]);
      const includeSensitive = kind === 'teacher' ? Object.keys(sens).filter((k) => sens[k]) : [];
      const r = await buildExport({ students: rows, relations, settings: eff }, { kind, format: 'xlsx', XLSX, includeSensitive });
      if (!r.ok) { setErr(r.issues.slice(0, 3).map((i) => i.message).join(' ')); return; }
      downloadBytes(r.data, r.fileName, r.mime);
    } catch { setErr('엑셀 파일을 만들지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); }
  };

  // 자동 편성을 막는 것들 + 가는 단추
  const noBase = repair && !anyBase && rows.length > 0;
  const blockers = analysis.canRun.blockers.filter((b) => !(noBase && b.code === 'BASE_INCOMPLETE'));
  const perClass = (ids) => {
    const m = new Map();
    for (const id of ids) { const c = byId.get(id)?.prevClass ?? null; m.set(c, (m.get(c) ?? 0) + 1); }
    return [...m].sort((a, b) => (a[0] ?? 99) - (b[0] ?? 99)).map(([c, n]) => `${c == null ? '이전 반 미입력' : `이전 ${c}반`} ${n}명`).join(', ');
  };
  const goFor = (b) => {
    if (b.code === 'UNREVIEWED_GRADES') {
      const classes = [...new Set(b.studentIds.map((id) => byId.get(id)?.prevClass ?? null))];
      goInput({ view: { cls: classes.length === 1 && classes[0] != null ? classes[0] : 'all', unseen: true } });
    } else if (b.code === 'NO_STUDENTS' || b.code === 'BASE_INCOMPLETE') openImport();
    else if (b.code === 'CLASS_COUNT' && !b.studentIds.length) countRef.current?.focus();
    else goInput({ view: { cls: 'all', unseen: false }, ids: b.studentIds });
  };
  const goLabel = (b) => (b.code === 'NO_STUDENTS' || b.code === 'BASE_INCOMPLETE' ? '명단 가져오기 열기'
    : b.code === 'CLASS_COUNT' && !b.studentIds.length ? '새 학급 수 고치기' : '입력 표에서 보기');

  const runLabel = resize ? '학급 수 변경 재편성' : repair ? '자동 보정' : '자동 편성';
  const total = analysis.total;
  const s = result?.ok ? result.summary : null;

  return (
    <section class="plan-owner" aria-label="편성(담당자)" data-testid="owner-panel">
      <div class="plan-owner-head row">
        <h2 class="sheet-sub-head">편성 <span class="muted small">담당자만 보입니다</span></h2>
        {!open ? <span class="small muted">{repair ? '기초 배정안 보정' : '전체 자동 편성'} · 새 학급 {eff.classCount}개 · {eff.scoreKind === 'rank' ? '석차' : '성적'}</span> : null}
        <button type="button" class="btn btn--ghost row-end" aria-expanded={open} aria-controls="plan-owner-body" onClick={() => setOpen(!open)}>{open ? '접기' : '펼치기'}</button>
      </div>
      <div id="plan-owner-body" class="stack" hidden={!open}>
        {!rawSettings && rows.length ? (
          <p class="small plan-note">아직 편성 설정을 저장하지 않았습니다. 지금은 기본값(새 학급 {eff.classCount}개 · {repair ? '기초 배정안 보정' : '전체 자동 편성'} · 성적)으로 보여 줍니다. 아래 설정 줄에서 값을 고르면 바로 저장됩니다.</p>
        ) : null}
        <div class="plan-settings">
          <div class="field">
            <label for="plan-class-count">새 학급 수</label>
            <input id="plan-class-count" ref={countRef} class="input input--narrow" inputMode="numeric" disabled={locked}
              value={countDraft ?? String(eff.classCount || '')} aria-invalid={countErr ? 'true' : undefined} aria-describedby={countErr ? 'plan-class-count-err' : undefined}
              onInput={(e) => { setCountDraft(e.currentTarget.value); setCountErr(''); }} onBlur={commitCount}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitCount(); } else if (e.key === 'Escape') { setCountDraft(null); setCountErr(''); } }}
              data-testid="class-count" />
            {countErr ? <p id="plan-class-count-err" class="field-error" role="alert">{countErr}</p> : null}
          </div>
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
        {resize ? <>
          <Banner kind={resizeDone ? 'info' : 'warn'}>
            <p data-testid="resize-notice">
              {resizeDone ? `이미 ${eff.classCount}개 반으로 나뉘어 있습니다(기초 배정에서 ${plan.compare.moved}명 변경).` : <>
              {resize.baseCount === eff.classCount
                ? `기초 배정안의 반 번호가 새 1~${eff.classCount}반과 다릅니다. `
                : `기초 배정안은 ${resize.baseCount}개 반인데 새 학급 수는 ${eff.classCount}개입니다. `}
              {resize.minimumMoves == null ? '학생 수가 부족하니 새 학급 수를 줄여 주세요.' : (
                <>반마다 {resize.minSize === resize.maxSize ? resize.minSize : `${resize.minSize}~${resize.maxSize}`}명으로 다시 나눠야 하고, 기초 배정에서 적어도 {resize.minimumMoves}명이 옮겨집니다.</>
              )}
              </>}
            </p>
          </Banner>
          <div class="plan-settings">
            <div class="field">
              <span class="field-label" id="resize-level-label">옮기는 정도</span>
              <SlidingSeg class="seg--fill" aria-labelledby="resize-level-label" data-testid="resize-level" value={resizeLevel}
                options={LEVELS.map(({ value, label }) => ({ value, label, disabled: locked }))}
                onChange={value => {
                  if (!locked && value !== resizeLevel) patchAuto({ resizeLevel: value, result: null });
                }} />
              <p class="small muted">{resizeLevel === 'compromise' && (!anyScore || emphasis.academic === 'off')
                ? '성비와 점수를 일정 범위 안에서 맞추면서 이동을 줄입니다.' : LEVELS.find(l => l.value === resizeLevel).hint}</p>
              {Object.keys(history).length ? <p class="small muted" data-testid="resize-history">
                돌려 본 결과 · {LEVELS.filter(l => history[l.value] != null)
                  .map(l => `${l.label} ${history[l.value]}명`).join(' · ')}
              </p> : null}
            </div>
          </div>
        </> : null}
        {repair && !resize ? (
          <details class="panel panel--muted plan-criteria" key="repair" data-testid="repair-criteria">
            <summary><strong>보정 기준</strong> <span class="small muted">{tolText(eff.repair.sizeTolerance, '반별 인원')} · {tolText(Math.max(eff.repair.genderTolerance, eff.repair.sizeTolerance), '남녀 수')}{eff.repair.resolvePreferred || eff.repair.relieveBurden ? '' : ' · 꼭 고칠 문제만 풀기'}</span></summary>
            <div class="stack">
              <p class="small muted">자동 보정은 이 기준 안에서만 학생을 옮깁니다. 기준을 스스로 넓히지 않습니다. "그대로"는 반마다 인원(남녀 수)이 기초 배정과 같게 유지되는 교환만 한다는 뜻입니다.</p>
              <div class="plan-settings">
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
                <div class="field">
                  <span class="field-label" id="plan-soft-prefer">되도록 같은 반·다른 반 요청</span>
                  <SlidingSeg aria-labelledby="plan-soft-prefer" value={eff.repair.resolvePreferred} onChange={(v) => !locked && saveRepair({ resolvePreferred: v })}
                    options={[{ value: true, label: '풀기', disabled: locked }, { value: false, label: '풀지 않음', disabled: locked }]} />
                </div>
                <div class="field">
                  <span class="field-label" id="plan-soft-burden">지도 부담 쏠림</span>
                  <SlidingSeg aria-labelledby="plan-soft-burden" value={eff.repair.relieveBurden} onChange={(v) => !locked && saveRepair({ relieveBurden: v })}
                    options={[{ value: true, label: '줄이기', disabled: locked }, { value: false, label: '줄이지 않음', disabled: locked }]} />
                </div>
              </div>
              {eff.repair.sizeTolerance > eff.repair.genderTolerance ? <p class="small plan-note">반별 인원을 넓히면 남녀 수도 같은 폭(±{eff.repair.sizeTolerance}명)까지 함께 허용됩니다.</p> : null}
              <p class="small muted">인원을 넓혀도 반마다 꼭 지킬 정원(기초 인원 ±2명)은 그대로입니다. 되도록 요청과 지도 부담은 꼭 고칠 문제를 푼 다음, 문제가 실제로 줄 때만 몇 명 더 옮깁니다.</p>
            </div>
          </details>
        ) : (
          <details class="panel panel--muted plan-criteria" key="balance" data-testid="balance-emphasis">
            <summary><span><strong>균형에서 더 볼 것</strong> <span class="small muted">{emphasisText}</span></span></summary>
            <div class="plan-settings">
              {choices.map(({ key, label }) => (
                <div class="field" key={key}>
                  <span class="field-label" id={`emphasis-${key}`}>{label}</span>
                  <SlidingSeg class="seg--fill" aria-labelledby={`emphasis-${key}`} value={emphasis[key] ?? 'normal'}
                    options={Object.entries(STRENGTH).filter(([v]) => key === 'academic' || v !== 'off')
                      .map(([value, label]) => ({ value, label, disabled: locked }))}
                    onChange={value => {
                      if (!locked && value !== (emphasis[key] ?? 'normal')) {
                        patchAuto({ emphasis: { ...emphasis, [key]: value }, result: null, resizeHistory: null });
                      }
                    }} />
                </div>
              ))}
            </div>
            {resize && resizeLevel === 'minimum'
              ? <p class="small muted">‘가장 적게 옮기기’에서는 옮기는 학생 수가 같은 방법들 사이에서만 이 선택을 따릅니다.</p> : null}
            <p class="small muted">하나를 강하게 하면 다른 균형은 그만큼 덜 맞을 수 있고, 이미 고르게 맞은 항목은 더 나아지지 않을 수 있습니다. 이 선택은 저장되지 않고, 화면을 다시 열면 모두 '보통'으로 돌아갑니다.</p>
          </details>
        )}
        {locked ? <p class="small muted">{RUNNING_LOCK_TEXT}</p> : null}
        {noBase ? (
          <Banner kind="info">
            <p>기초 배정안을 먼저 가져와 주세요(입력 표 → 명단 가져오기). 기초 반이 있어야 가장 적게 옮기는 보정을 할 수 있습니다.</p>
            <button type="button" class="btn" onClick={openImport}>명단 가져오기 열기</button>
          </Banner>
        ) : null}

        <div class="plan-run row">
          <button type="button" class="btn btn--primary" disabled={!analysis.canRun.ok || locked} onClick={start} data-testid="auto-run">{runLabel}</button>
          {running ? (
            <>
              <span class="plan-running" role="status" data-testid="auto-progress">{PHASE[resize ? 'full' : eff.mode]?.[running.phase] ?? '계산 중…'}</span>
              <button type="button" class="btn" onClick={stop}>멈추기</button>
            </>
          ) : null}
          {!running && analysis.canRun.ok && !repair && plan.assigned > 0 && !result ? (
            <span class="small muted">이미 새 반이 채워져 있습니다. 전체 자동 편성은 반을 처음부터 다시 짜므로 대부분의 학생이 바뀝니다. 미리 보기에서 확인한 뒤에만 표에 반영됩니다.</span>
          ) : null}
        </div>
        {!analysis.canRun.ok && blockers.length ? (
          <div class="plan-blockers" data-testid="auto-blockers">
            <p><strong>{runLabel}을 아직 할 수 없습니다.</strong> 아래를 먼저 채워 주세요.</p>
            <ul>
              {blockers.map((b, i) => (
                <li key={i} class="row">
                  <span>{b.text}{b.code === 'UNREVIEWED_GRADES' ? ` — ${perClass(b.studentIds)}` : ''}</span>
                  <button type="button" class="btn btn--ghost" onClick={() => goFor(b)}>{goLabel(b)}</button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {offline ? <p class="small plan-note">연결이 끊겨 있습니다. 계산은 할 수 있고, 표에 반영한 내용은 다시 연결되면 저장됩니다.</p> : null}

        {result && !result.ok ? (
          <Banner kind={FAIL_KIND[result.status] ?? 'error'} title={result.message}>
            {result.diagnosis?.lines?.length ? <ul data-testid="auto-diagnosis">{result.diagnosis.lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : null}
            {result.blockers?.length ? <ul>{result.blockers.map((b, i) => <li key={i}>{b.text}</li>)}</ul> : null}
            {result.status === 'BLOCKED_BY_CRITERIA' && result.diagnosis?.whatIf?.length ? <p class="small">위 "넓히면" 문장은 가정 계산입니다. 기준을 저절로 넓히지 않습니다.</p> : null}
            {['UNKNOWN', 'VERIFY_FAILED', 'ERROR', 'CANCELLED'].includes(result.status) ? <button type="button" class="btn" onClick={start} disabled={!analysis.canRun.ok}>다시 시도</button> : null}
          </Banner>
        ) : null}

        {result?.ok ? (
          <div class="plan-preview stack" data-testid="auto-preview" data-moved={result.changes.length}>
            <h3>미리 보기 <span class="small muted">아직 표에는 반영하지 않았습니다</span></h3>
            <p class="plan-preview-head">
              <strong>{total}명 중 {total - result.changes.length}명 그대로, {result.changes.length}명 변경</strong>
            </p>
            <p>
              <span>꼭 고칠 문제 {s.hardBefore} → {s.hardAfter}건</span>
              {' · '}<span>되도록 조건 {s.preferBefore} → {s.preferAfter}건</span>
              {s.burdenBefore || s.burdenAfter ? <>{' · '}<span>지도 부담 쏠림 {s.burdenBefore} → {s.burdenAfter}건</span></> : null}
              {s.baseMovedCount != null ? <>{' · '}<span>기초 배정에서 {s.baseMovedCount}명 변경</span></> : null}
            </p>
            {result.mode === 'repair' ? (
              <p data-testid="auto-minimal">{s.minimalityProven ? '가장 적게 옮기는 방법임을 확인했습니다.' : '찾은 것 중 가장 적게 옮기는 방법입니다.'}</p>
            ) : null}
            {s.ranges ? <div>
              <p class="small" id="plan-ranges-title">반별 차이 (가장 큰 반 − 가장 작은 반)</p>
              <div class="table-wrap plan-ranges-wrap">
                <table class="table plan-ranges" aria-labelledby="plan-ranges-title" data-testid="resize-ranges">
                  <thead><tr>
                    <th scope="col">인원</th><th scope="col">남</th><th scope="col">여</th>
                    <th scope="col">음의 합계</th><th scope="col">양의 합계</th><th scope="col">총합 점수</th>
                    <th scope="col">평균 {eff.scoreKind === 'rank' ? '석차' : '성적'}</th><th scope="col">이전 반 출신</th>
                  </tr></thead>
                  <tbody><tr>
                    <td>{s.ranges.size}명</td><td>{s.ranges.M}명</td><td>{s.ranges.F}명</td>
                    <td>{s.ranges.negSum}점</td><td>{s.ranges.posSum}점</td><td>{s.ranges.totalScore}점</td>
                    <td>{s.ranges.scoreMean == null ? '자료 부족' : s.ranges.scoreMean.toFixed(2) + (eff.scoreKind === 'rank' ? '등' : '점')}</td>
                    <td>{s.ranges.mixing}명</td>
                  </tr></tbody>
                </table>
              </div>
            </div> : null}
            <p class="small muted">{result.mode === 'resize'
              ? `정원 때문에 기초 배정에서 적어도 ${s.minimumMoves}명이 옮겨야 합니다. ${s.minimalityProven
                ? '이 단계에서 가장 적게 옮기는 방법임을 확인했습니다.' : '더 적게 옮기는 방법이 있을 수 있습니다.'}`
              : result.mode === 'repair'
              ? '"변경"은 지금 표의 새 반과 견준 것입니다. 보정은 늘 기초 반에서 다시 출발하므로, 손으로 고친 새 반이 기초 반으로 돌아가는 학생도 여기에 나옵니다.'
              : '"변경"은 지금 표의 새 반과 견준 것입니다. 전체 자동 편성은 반을 처음부터 다시 짭니다.'}</p>
            {result.changes.length ? (
              <div class="table-wrap plan-changes">
                <table class="table">
                  <caption class="sr-only">새 반이 바뀌는 학생</caption>
                  <thead><tr><th scope="col">학생</th><th scope="col">지금 새 반</th><th scope="col">바뀔 새 반</th></tr></thead>
                  <tbody>
                    {result.changes.map((c) => (
                      <tr key={c.studentId}><td>{studentLabel(byId.get(c.studentId))}</td><td>{c.from == null ? '없음' : `새 ${c.from}반`}</td><td><strong>새 {c.to}반</strong></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {stale ? <Banner kind="warn">미리 보기를 만든 뒤 표가 바뀌었습니다(다른 선생님의 수정 포함). 다시 계산해 주세요.</Banner> : null}
            <div class="row">
              <button type="button" class="btn btn--primary" disabled={stale || applying || !result.changes.length} onClick={() => setAsk(true)} data-testid="auto-apply">표에 반영</button>
              <button type="button" class="btn" onClick={() => setResult(null)}>취소</button>
              {stale ? <button type="button" class="btn" onClick={start} disabled={!analysis.canRun.ok}>다시 계산</button> : null}
            </div>
          </div>
        ) : null}
        {applying ? <p role="status" class="plan-running">반영 중…</p> : null}
        {doneMsg ? <Banner kind="ok">{doneMsg}</Banner> : null}
        {err ? <Banner kind="error">{err}</Banner> : null}

        <div class="plan-export stack">
          <h3>엑셀 내려받기</h3>
          <div class="row">
            <button type="button" class="btn" disabled={!!exportBlocked} onClick={() => doExport('teacher')} data-testid="export-teacher">교사용 엑셀 내려받기</button>
            <button type="button" class="btn" disabled={!!exportBlocked} onClick={() => doExport('public')} data-testid="export-public">게시용 엑셀 내려받기</button>
            <label class="check small"><input type="checkbox" checked={sens.grade} onChange={(e) => setSens({ ...sens, grade: e.currentTarget.checked })} data-testid="export-grade" /><span>교사용에 등급 넣기</span></label>
            {anyScore ? <label class="check small"><input type="checkbox" checked={sens.score} onChange={(e) => setSens({ ...sens, score: e.currentTarget.checked })} /><span>교사용에 {eff.scoreKind === 'rank' ? '석차' : '성적'} 넣기</span></label> : null}
          </div>
          {exportBlocked ? (
            <p class="small field-error" data-testid="export-blocked">새 반이 비었거나 새 학급 수 밖인 학생이 {exportBlocked}명 있어 내려받을 수 없습니다. 아래 표에서 새 반을 모두 채운 뒤 내려받아 주세요.</p>
          ) : plan.problems.hard.length ? <p class="small plan-note">꼭 고칠 문제가 {plan.problems.hard.length}건 남아 있습니다. 확인한 뒤 내려받아 주세요.</p> : null}
          <p class="small muted">게시용에는 새 반·새 번호·이름·성별·이전 반·이전 번호만 들어갑니다(등급·성적·메모·관계·기초 반 없음).</p>
        </div>
      </div>

      {ask ? (
        <ConfirmModal title={`새 반 ${result.changes.length}명을 표에 반영할까요?`} confirmLabel="표에 반영" onCancel={() => setAsk(false)} onConfirm={apply}>
          <p>모든 선생님 화면의 새 반 칸이 바로 바뀝니다. 바뀌는 학생은 미리 보기의 {result.changes.length}명뿐이고, 반영한 직후에는 "되돌리기"로 되돌릴 수 있습니다.</p>
        </ConfirmModal>
      ) : null}
    </section>
  );
}
