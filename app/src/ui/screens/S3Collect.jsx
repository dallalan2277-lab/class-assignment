// S3 — 수합·자동 편성: 제출 파일 일괄 열기 → 수합 현황판 → 중복·충돌 확인 → [자동 반편성 생성]
import { RoomPanel, FileOption } from '../components/OnlineRoom.jsx';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { actions, selectors, readFileBytes, MIN_PASSWORD_LENGTH } from '../state/appStore.mjs';
import { lookupsOf } from '../state/lookups.mjs';
import { RELATION_TYPES, splitMemberKey } from '../../core/schema/schema.mjs';
import { ActionButton, Icon, RollingNumber, SlidingSeg, Banner, Dropzone, FileButton, SecretField, fmtDateTime } from '../components/common.jsx';
import { OneClickStatus } from '../components/StatusBanner.jsx';
import { BasePlanImport } from '../components/BasePlanImport.jsx';
import { BaseDiagnosis } from '../components/BaseDiagnosis.jsx';
import { RepairCriteriaPanel } from '../components/RepairCriteriaPanel.jsx';
import { repairConflictText, whatIfLineText, GENERIC_RUN_ERROR_TEXT, repairMinimalityLines, softTimeLimited, SOFT_TIME_LIMIT_TEXT, infeasibleView, INFEASIBLE_PARTIAL_TEXT, RUN_INPUT_CHANGED_TEXT, RUN_RESULT_OUTDATED_TEXT } from '../state/teacherText.mjs';

const STATUS_TEXT = {
  not_started: { text: '아직 안 받음', cls: '' },
  in_progress: { text: '임시 저장본(제출 전)', cls: 'badge--warn' },
  submitted: { text: '제출 완료', cls: 'badge--ok' },
  error: { text: '받지 못함', cls: 'badge--err' },
};
const PHASE_TEXT = {
  starting: '계산을 준비하는 중입니다…',
  preflight: '조건을 미리 점검하는 중입니다…',
  first_draft: '첫 초안을 만들었습니다. 더 균형 잡힌 안을 찾는 중입니다…',
  candidate: '비교할 안을 만드는 중입니다…',
  highs_loading: '정밀 계산 도구를 불러오는 중입니다…',
  highs_done: '정밀 계산을 마쳤습니다. 결과를 확인하는 중입니다…',
  validated: '독립 검증기로 다시 확인하는 중입니다…',
  explaining: '편차 설명을 만드는 중입니다…',
};
const RESOLVE_ERRORS = {
  RESOLVER_REQUIRED: '결정한 사람 이름을 적어 주세요.',
  RESOLUTION_STILL_CONFLICTS: '분리와 동반을 둘 다 남기면 충돌이 그대로입니다. 한쪽만 남기거나 둘 다 빼 주세요.',
  RESOLUTION_CONTRADICTS_PRIOR: '앞서 정한 다른 충돌의 결정과 서로 맞지 않습니다(같은 관계를 한 곳에서는 남기고 여기서는 뺌). 앞 결정을 철회한 뒤 다시 정해 주세요.',
  UNKNOWN_CONFLICT: '이 충돌은 이미 없어졌습니다(새 제출로 바뀌었을 수 있습니다).',
  INVALID_RESOLUTION: '이 충돌에 속하지 않은 관계가 들어 있습니다. 다시 골라 주세요.',
};

async function toInputs(fileList) {
  return Promise.all(fileList.map(async (f) => ({ name: f.name, bytes: await readFileBytes(f) })));
}

function KeysPanel({ state }) {
  const classes = state.project.currentClasses;
  const missing = state.keyMode === 'common' ? !state.commonKey : classes.some((c) => !state.classKeys[c.currentClassId]);
  const [open, setOpen] = useState(false);
  return (
    <div class="subblock">
      <div class="row">
        <strong>파일을 여는 비밀번호</strong>
        <span class={`badge ${missing ? 'badge--warn' : 'badge--ok'}`}>{missing ? '입력이 필요한 반이 있습니다' : '이 창에 기억하고 있습니다'}</span>
        <button type="button" class="btn btn--ghost row-end" aria-expanded={open || missing} onClick={() => setOpen(!open)}>{open ? '접기' : '비밀번호 보기·고치기'}</button>
      </div>
      <p class="small muted">비밀번호는 이 창이 열려 있는 동안만 기억하고, 작업 파일에도 저장하지 않습니다. 작업 파일을 불러온 뒤에는 다시 적어 주세요.</p>
      {open || missing ? (
        <div class="stack">
          <SlidingSeg aria-label="비밀번호 방식" value={state.keyMode} onChange={actions.setKeyMode}
            options={[{ value: 'perClass', label: '반마다 다른 비밀번호' }, { value: 'common', label: '학년 공통 비밀번호 하나' }]} />
          {state.keyMode === 'common'
            ? <SecretField label="학년 공통 비밀번호" value={state.commonKey} onInput={actions.setCommonKey} minLength={MIN_PASSWORD_LENGTH} narrow />
            : <div class="grid-auto">{classes.map((c) => <SecretField key={c.currentClassId} label={`${c.label} 비밀번호`} value={state.classKeys[c.currentClassId] ?? ''} onInput={(v) => actions.setClassKey(c.currentClassId, v)} minLength={MIN_PASSWORD_LENGTH} />)}</div>}
        </div>
      ) : null}
    </div>
  );
}

function ImportSection({ state, L }) {
  const [fileKeys, setFileKeys] = useState({});
  const onFiles = async (list) => { const picked = list.filter((f) => /\.classpack$/i.test(f.name)); const rest = list.length - picked.length; if (rest) actions.say('warn', `제출 파일(.classpack)이 아닌 파일 ${rest}개는 건너뛰었습니다.`); if (picked.length) await actions.importSubmissionFiles(await toInputs(picked)); };
  const rep = state.importReport;
  const accepted = rep?.report.filter((r) => r.accepted) ?? [];
  const refused = rep?.report.filter((r) => !r.accepted && r.code !== 'NEEDS_PASSWORD') ?? [];
  return (
    <section class="panel" aria-labelledby="s3-import">
      <h2 id="s3-import">1. 담임 선생님들의 제출 파일 받기</h2>
      <KeysPanel state={state} />
      <Dropzone onFiles={onFiles} tour="s3-dropzone">
        <p><strong>제출 파일을 여기에 한꺼번에 끌어다 놓으세요.</strong></p>
        <p class="muted">반별 비밀번호로 자동으로 열고, 어느 반 파일인지는 파일 내용으로 확인합니다. 같은 반의 새 파일을 다시 넣으면 최신 것으로 바뀝니다.</p>
        <FileButton label="파일 고르기" accept=".classpack" multiple onFiles={onFiles} />
      </Dropzone>

      {state.pendingFiles.length ? (
        <div class="banner banner--warn" role="status">
          <p class="banner-title">자동으로 열지 못한 파일 {state.pendingFiles.length}개 — 파일마다 비밀번호를 적어 주세요.</p>
          {state.pendingFiles.map((f) => (
            <div class="row" key={f.name}>
              <div style={{ flex: '1 1 320px' }}><SecretField label={f.name} value={fileKeys[f.name] ?? ''} onInput={(v) => setFileKeys({ ...fileKeys, [f.name]: v })} minLength={1} narrow /></div>
              <button type="button" class="btn btn--ghost" onClick={() => actions.dropPendingFile(f.name)}>이 파일 빼기</button>
            </div>
          ))}
          <div class="row"><button type="button" class="btn btn--primary" disabled={!state.pendingFiles.some((f) => fileKeys[f.name])} onClick={async () => { await actions.retryPendingFiles(fileKeys); setFileKeys({}); }}>적은 비밀번호로 다시 열기</button></div>
        </div>
      ) : null}

      {rep ? (
        <div class="subblock" aria-live="polite">
          <div class="row">
            <strong>방금 연 결과</strong>
            <span class="badge badge--ok">받음 {accepted.length}개</span>
            {refused.length ? <span class="badge badge--err">받지 않음 {refused.length}개</span> : null}
            <button type="button" class="btn btn--ghost row-end" onClick={actions.clearImportReport}>목록 지우기</button>
          </div>
          <ul class="stack" style={{ listStyle: 'none', padding: 0, gap: '6px' }}>
            {rep.report.map((r, i) => (
              <li key={`${r.file}-${i}`} class={`dev-line import-result ${r.accepted ? 'is-ok' : r.code === 'NEEDS_PASSWORD' ? 'is-warn' : 'is-error'}`}>
                <Icon name={r.accepted ? 'ok' : r.code === 'NEEDS_PASSWORD' ? 'worse' : 'blocked'} />
                <span>
                  <strong><span class="sr-only" aria-hidden="true">{r.accepted ? '✔' : r.code === 'NEEDS_PASSWORD' ? '⚠' : '✖'} </span>{r.file}</strong>
                  {r.currentClassId ? ` — ${L.current(r.currentClassId)}${r.submissionVersion ? ` v${r.submissionVersion}` : ''}` : ''} · {r.message}
                  {(r.notices ?? []).map((n, k) => <span key={k} class="small"> ({n.message})</span>)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function CollectTable({ dash }) {
  return (
    <section class="section" aria-labelledby="s3-table">
      <div class="section-head">
        <h2 id="s3-table">2. 수합 현황</h2>
        <span class="summary-strip">
          <span>제출 완료 <strong><RollingNumber value={dash.submittedCount} />/{dash.totalClasses}반</strong></span>
          <span>모은 관계 <strong><RollingNumber value={dash.relationCount} />건</strong></span>
          <span>정해야 할 충돌 <strong><RollingNumber value={dash.conflicts.filter(c => c.status === 'open').length} />건</strong></span>
        </span>
      </div>
      <progress class="completion" aria-label="제출 완료율" max={dash.totalClasses || 1} value={dash.submittedCount} />
      <div class="table-wrap" data-tour="s3-collect-table">
        <table class="table">
          <caption class="sr-only">반별 제출 현황</caption>
          <thead><tr><th scope="col">반</th><th scope="col">상태</th><th scope="col" class="num">검토한 학생</th><th scope="col" class="num">관계</th><th scope="col" class="num">버전</th><th scope="col">받은 때</th><th scope="col">알림</th></tr></thead>
          <tbody>
            {dash.classes.map((c) => {
              const st = STATUS_TEXT[c.status] ?? STATUS_TEXT.not_started;
              return (
                <tr key={c.currentClassId}>
                  <th scope="row">{c.label}</th>
                  <td><span class={`badge ${st.cls}`}>{st.text}</span></td>
                  <td class={`num${c.status !== 'not_started' && c.reviewedCount < c.rosterCount ? ' cell-warn' : ''}`}>{c.reviewedCount}/{c.rosterCount}명</td>
                  <td class="num">{c.relationCount}건</td>
                  <td class="num">{c.submissionVersion ? `v${c.submissionVersion}` : '—'}</td>
                  <td>{fmtDateTime(c.lastReceivedAt)}</td>
                  <td class="small">{c.errors.length ? `받지 않은 파일 ${c.errors.length}건` : c.status === 'in_progress' ? '담임이 [검토 완료 — 제출 파일 만들기]로 만든 파일이 필요합니다' : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DuplicateSection({ merged, L }) {
  const dups = merged.relations.filter((r) => r.sources.length > 1);
  const mism = merged.warnings.filter((w) => w.code === 'STRENGTH_MISMATCH');
  if (!dups.length && !mism.length) return null;
  // pairKey 는 학생 ID 를 memberKey('+')로 이은 값이다 — 나누는 방법도 같은 곳(schema.mjs)의 것을 쓴다.
  const pairNames = (pk) => splitMemberKey(pk).map(L.studentFull).join(' · ');
  return (
    <section class="panel panel--muted" aria-labelledby="s3-dup">
      <h2 id="s3-dup">겹쳐 들어온 관계 확인</h2>
      {dups.length ? (
        <>
          <p>두 반 이상에서 똑같이 입력한 관계 {dups.length}건은 하나로 합쳤습니다. 확인만 하면 됩니다.</p>
          <ul>{dups.map((r) => <li key={r.relationKey}><strong>{RELATION_TYPES[r.relationType].label}</strong>: {r.studentIds.map(L.studentFull).join(' · ')} — {r.sources.map((s) => L.current(s.sourceClassId)).join(', ')} 입력</li>)}</ul>
        </>
      ) : null}
      {mism.length ? (
        <>
          <p>같은 학생 사이에 세기가 다른 요청이 함께 들어온 {mism.length}건은 둘 다 반영합니다(더 강한 쪽이 지켜집니다).</p>
          <ul>{mism.map((w) => <li key={`${w.pairKey}-${w.family}`}>{pairNames(w.pairKey)} — {w.relationTypes.map((t) => RELATION_TYPES[t].label).join(' + ')}</li>)}</ul>
        </>
      ) : null}
    </section>
  );
}

function ConflictItem({ c, relByKey, L, resolver, setResolver }) {
  const [choice, setChoice] = useState({}); // relationKey → 'keep' | 'drop' (처음에는 아무것도 고르지 않은 상태)
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const allChosen = c.relationKeys.every((k) => choice[k]);
  const keep = c.relationKeys.filter((k) => choice[k] === 'keep');
  const pv = allChosen ? actions.previewResolution(c.conflictKey, keep) : null;
  const relText = (k) => { const r = relByKey.get(k); return r ? `${RELATION_TYPES[r.relationType].label}: ${r.studentIds.map(L.studentFull).join(' · ')}` : k; };
  const srcText = (k) => { const r = relByKey.get(k); return r ? [...new Set(r.sources.map((s) => L.current(s.sourceClassId)))].join(', ') : ''; };
  const pairText = (pr) => pr.map(L.student).join(' · ');
  const confirm = () => {
    const r = actions.resolveConflict(c.conflictKey, { keepRelationKeys: keep, resolvedBy: resolver, note });
    setError(r.ok ? null : RESOLVE_ERRORS[r.code] ?? '결정을 저장하지 못했습니다.');
  };

  if (c.status !== 'open') {
    const res = c.resolution;
    return (
      <li class="subblock">
        <div class="row">
          <strong>{c.studentIds.map(L.studentFull).join(' ↔ ')}</strong>
          <span class={`badge ${c.status === 'resolved' ? 'badge--ok' : 'badge--err'}`}>{c.status === 'resolved' ? '정함' : '결정이 서로 맞지 않음'}</span>
          <button type="button" class="btn btn--ghost row-end" onClick={() => actions.withdrawResolution(c.conflictKey)}>결정 철회하고 다시 정하기</button>
        </div>
        <ul>
          {c.relationKeys.map((k) => <li key={k}>{res?.keepRelationKeys.includes(k) ? '남김' : '뺌'} — {relText(k)} <span class="muted small">({srcText(k)} 입력)</span></li>)}
        </ul>
        <p class="small muted">결정한 사람: {res?.resolvedBy} · {fmtDateTime(res?.resolvedAt)}{res?.note ? ` · ${res.note}` : ''}</p>
        {c.status === 'inconsistent' ? <p class="field-error">다른 충돌의 결정과 같은 관계를 반대로 정했습니다. 둘 중 하나를 철회하고 다시 정해 주세요. 그때까지 자동 편성은 막혀 있습니다.</p> : null}
      </li>
    );
  }

  return (
    <li class="subblock conflict-decision">
      <div class="row">
        <strong>{c.studentIds.map(L.studentFull).join(' ↔ ')}</strong>
        <span class="badge badge--warn">정해야 함</span>
        {c.severity === 'hard' ? <span class="badge badge--err">필수 조건끼리 충돌</span> : null}
      </div>
      <p>이 두 학생에 대해 "떨어뜨려 달라"와 "함께 두어 달라"가 같이 들어왔습니다. 프로그램이 대신 고르지 않습니다. 관계마다 남길지 뺄지 정해 주세요.</p>
      <ul class="stack" style={{ listStyle: 'none', padding: 0 }}>
        {c.relationKeys.map((k) => (
          <li key={k} class="row">
            <span style={{ flex: '1 1 320px' }}>{relText(k)} <span class="muted small">({srcText(k)} 입력)</span></span>
            <SlidingSeg aria-label={`${relText(k)} 처리`} value={choice[k]}
              options={[{ value: 'keep', label: '남김' }, { value: 'drop', label: '뺌' }]}
              onChange={value => { setChoice({ ...choice, [k]: value }); setError(null); }} />
          </li>
        ))}
      </ul>
      {!allChosen ? <p class="small muted">관계마다 [남김] 또는 [뺌]을 고르면, 확정 전에 어떤 영향이 있는지 먼저 보여 드립니다.</p> : null}
      {pv && !pv.ok ? <p class="field-error" role="alert">{RESOLVE_ERRORS[pv.code] ?? '이렇게는 정할 수 없습니다.'}</p> : null}
      {pv?.ok ? (
        <div class="banner banner--neutral" role="status">
          <p class="banner-title">이렇게 정하면</p>
          {pv.impact.excludedRelations.length ? (
            <ul>
              {pv.impact.excludedRelations.map((x) => (
                <li key={x.relationKey}>
                  <strong>{RELATION_TYPES[x.relationType].label}</strong>({x.studentIds.map(L.student).join(' · ')})이(가) 편성에서 빠집니다.
                  {x.pairsOutsideConflict.length ? <> 이 충돌과 상관없는 <strong>{x.pairsOutsideConflict.map(pairText).join(', ')}</strong> 사이의 조건도 함께 사라집니다.</> : null}
                </li>
              ))}
            </ul>
          ) : <p>빠지는 관계가 없습니다.</p>}
          {keep.length ? <p>남는 관계: {keep.map(relText).join(' / ')}</p> : <p>이 두 학생 사이의 관계는 모두 빠집니다.</p>}
          {pv.contradictions.length ? <p class="field-error">앞서 정한 다른 충돌의 결정과 맞지 않아 이대로는 저장할 수 없습니다. 앞 결정을 철회한 뒤 다시 정해 주세요.</p> : null}
        </div>
      ) : null}
      <div class="row">
        <div class="field" style={{ flex: '0 1 220px' }}>
          <label for={`res-by-${c.conflictKey}`}>결정한 사람(필수)</label>
          <input id={`res-by-${c.conflictKey}`} class="input" value={resolver} onInput={(e) => setResolver(e.currentTarget.value)} placeholder="예: 학년부장 ○○○" />
        </div>
        <div class="field" style={{ flex: '1 1 280px' }}>
          <label for={`res-note-${c.conflictKey}`}>메모(선택)</label>
          <input id={`res-note-${c.conflictKey}`} class="input" value={note} maxLength={100} onInput={(e) => setNote(e.currentTarget.value)} />
        </div>
      </div>
      {error ? <p class="field-error" role="alert">{error}</p> : null}
      <div class="row">
        <button type="button" class="btn btn--primary" disabled={!pv?.ok || pv.contradictions.length > 0 || !resolver.trim()} onClick={confirm}>이 결정 확정</button>
        {!resolver.trim() && pv?.ok ? <span class="small muted">결정한 사람 이름을 적어야 확정할 수 있습니다.</span> : null}
      </div>
    </li>
  );
}

function ConflictPanel({ dash, merged, L }) {
  const [resolver, setResolver] = useState('');
  const relByKey = useMemo(() => new Map(merged.relations.map((r) => [r.relationKey, r])), [merged]);
  const open = dash.conflicts.filter((c) => c.status === 'open').length;
  return (
    <section class="panel" aria-labelledby="s3-conf" data-tour="s3-conflict-panel">
      <div class="row">
        <h2 id="s3-conf">3. 관계 충돌 검토</h2>
        {dash.conflicts.length ? <span class={`badge ${open ? 'badge--warn' : 'badge--ok'}`}>{open ? `정해야 할 충돌 ${open}건` : '모두 정함'}</span> : null}
      </div>
      {dash.conflicts.length ? (
        <ul class="stack-lg" style={{ listStyle: 'none', padding: 0 }}>
          {dash.conflicts.map((c) => <ConflictItem key={`${c.conflictKey}:${c.status}:${c.relationKeys.join(',')}`} c={c} relByKey={relByKey} L={L} resolver={resolver} setResolver={setResolver} />)}
        </ul>
      ) : (
        <div class="empty">
          <strong>서로 부딪치는 관계가 없습니다.</strong>
          <span>같은 두 학생에 대해 "떨어뜨려 달라"와 "함께 두어 달라"가 같이 들어오면 여기에 나타나고, 담당 선생님이 직접 정할 때까지 자동 편성이 막힙니다.</span>
        </div>
      )}
    </section>
  );
}

function RunSection({ state, dash, L }) {
  // [F4] 끝난 결과는 계산할 때의 입력이 지금과 같을 때만 보여 준다
  const run = selectors.runFresh(state) ? state.run : { status: 'outdated' };
  const running = run.status === 'running';
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [running]);
  const elapsed = running ? Math.max(0, Math.round((Date.now() - run.startedAt) / 1000)) : 0;
  const hasPlans = state.planOrder.length > 0;
  return (
    <section class="panel" aria-labelledby="s3-run">
      <h2 id="s3-run">4. 자동 반편성</h2>
      <OneClickStatus dash={dash} run={run} classLabel={L.current} studentName={L.studentFull} targetName={lookupsOf(state.collector?.project ?? state.project).target} onRetryLonger={() => actions.generate({ mode: 'single', timeLimitMs: 30000 })} />
      {running ? (
        <div class="banner banner--info" role="status" aria-live="polite">
          <p class="banner-title">{run.phase === 'candidate' && run.candidateLabel ? `비교할 ${run.candidateLabel}안을 만드는 중입니다…` : PHASE_TEXT[run.phase] ?? '계산하는 중입니다…'}</p>
          <div class="progress" aria-hidden="true" />
          <p class="small">{elapsed}초 지남 · 보통 몇 초 안에 끝납니다(최대 약 {Math.round((run.timeLimitMs ?? 5000) / 1000) + 5}초). 필수 조건은 어떤 경우에도 풀지 않습니다.</p>
          <div class="row"><button type="button" class="btn" onClick={actions.cancelRun}>취소</button></div>
        </div>
      ) : null}
      {state.projectErrors.length ? (
        <Banner kind="error" title="준비 단계의 설정에 고칠 곳이 있어 자동 편성을 할 수 없습니다.">
          <p>모은 제출 자료와 만든 편성안은 그대로 있습니다. 설정을 고치면 다시 할 수 있습니다.</p>
          <div class="row"><button type="button" class="btn" onClick={() => actions.go('S1')}>준비 화면으로 가기</button></div>
        </Banner>
      ) : null}
      <div class="row">
        <ActionButton loading={running} done={run.status === 'done' && run.mode === 'single' && run.candidateCount > 0} class="btn btn--primary btn--lg" data-tour="s3-btn-oneclick" disabled={!dash.readyForOneClick || state.projectErrors.length > 0} onClick={() => actions.generate({ mode: 'single' })}>
          {hasPlans ? '자동 반편성 다시 생성' : '자동 반편성 생성'}
        </ActionButton>
        {hasPlans ? <button type="button" class="btn" onClick={() => actions.go('S4')}>만든 편성안 보기</button> : null}
      </div>
      {hasPlans ? <p class="small muted">다시 생성해도 지금까지 만든 안과 직접 고친 내용은 지워지지 않고, 새 안이 목록에 더해집니다.</p> : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// [G2A] 보정 방식의 넷째 구역: 기초 배정안 점검과 자동 보정
// ---------------------------------------------------------------------------
const REPAIR_PHASE_TEXT = {
  starting: '계산을 준비하는 중입니다…',
  diagnose: '기초 배정안을 점검하는 중입니다…',
  search: '되도록 적게 옮기는 방법을 찾는 중입니다…',
  highs_loading: '정밀 계산 도구를 불러오는 중입니다…',
  highs_done: '더 적게 옮기는 방법이 없는지 확인했습니다…',
  soft: '권장 조건과 지도 부담을 덜 수 있는지 보는 중입니다…',
  validated: '독립 검증기로 다시 확인했습니다…',
};

function RepairResult({ run, names, unit, settings }) {
  if (run?.kind !== 'repair') return null;
  if (run.status === 'cancelled') return <Banner kind="neutral" title="자동 보정을 취소했습니다. 만들어 둔 안은 그대로입니다." />;
  // [F4] 계산하는 동안 자료가 바뀌어 결과를 버렸거나, 끝난 결과가 지금 자료와 맞지 않을 때(결과·진단·가정 계산은 숨긴다)
  if (run.status === 'discarded') return <Banner kind="warn" title={RUN_INPUT_CHANGED_TEXT.repair} />;
  if (run.status === 'outdated') return <Banner kind="warn" title={RUN_RESULT_OUTDATED_TEXT.repair} />;
  if (run.status === 'error') return <Banner kind="error" title={GENERIC_RUN_ERROR_TEXT} />;
  if (run.status === 'blocked') {
    return <Banner kind="warn" title={run.code === 'NO_BASE_ASSIGNMENT' ? '기초 배정안을 먼저 가져와 주세요.' : '아직 자동 보정을 시작할 수 없습니다. 위 수합 현황과 관계 충돌을 확인해 주세요.'} />;
  }
  if (run.status !== 'done') return null;
  const d = run.diagnosis ?? {};
  const conflicts = (d.conflicts ?? []).map((c) => repairConflictText(c, names));
  const list = conflicts.length ? <ul>{[...new Set(conflicts)].slice(0, 10).map((t, i) => <li key={i}>{t}</li>)}</ul> : null;
  const keep = <p class="small">필수 조건은 어떤 경우에도 스스로 풀지 않습니다.</p>;
  if (run.resultStatus === 'REPAIRED' || run.resultStatus === 'NO_CHANGE_NEEDED') {
    const m = run.minimality ?? {};
    const lines = repairMinimalityLines({
      status: run.resultStatus, proven: m.proven, tieBreakProven: m.tieBreakProven, movedCount: run.movedCount, hardMovedCount: run.stages?.hard?.movedCount,
    });
    const timeShort = softTimeLimited(run.stages);
    return (
      <Banner kind="ok" title={run.resultStatus === 'REPAIRED' ? `보정안을 만들었습니다 — 학생 ${run.movedCount}명을 바꿨습니다.` : '옮길 학생이 없습니다. 기초 배정안을 그대로 쓸 수 있습니다.'}>
        {run.resultStatus === 'REPAIRED' && lines.length ? <p>{lines.join(' ')}</p> : null}
        {timeShort ? <p class="strong">{SOFT_TIME_LIMIT_TEXT}</p> : null}
        <div class="row">
          <button type="button" class="btn" onClick={() => actions.go('S4')}>{run.resultStatus === 'REPAIRED' ? '보정 결과 보기' : '결과 보기'}</button>
          {timeShort ? <button type="button" class="btn" onClick={() => actions.runRepair({ timeLimitMs: 30000 })}>시간을 더 주고 다시 보정(30초)</button> : null}
        </div>
      </Banner>
    );
  }
  if (run.resultStatus === 'INFEASIBLE') {
    const v = infeasibleView(d, names);
    const section = (title, items) => (items.length ? (
      <div class="stack">
        <p class="strong">{title}</p>
        <ul>{items.slice(0, 12).map((t, i) => <li key={i}>{t}</li>)}{items.length > 12 ? <li class="muted">그 밖에 {items.length - 12}건이 더 있습니다.</li> : null}</ul>
      </div>
    ) : null);
    return (
      <Banner kind="error" title="계산으로 확인한 결과, 필수 조건만으로도 반을 나눌 방법이 없습니다(불가능이 확인됨).">
        {v.partial ? <p>{INFEASIBLE_PARTIAL_TEXT}</p> : null}
        {section(v.partial ? '서로 부딪치는 조건(일부는 관계없을 수 있음)' : '서로 함께 지킬 수 없는 조건', v.conditions)}
        {section('선생님이 결정할 일', v.decisions)}
        {section('기초 배정안의 다른 문제', v.baseViolations)}
        {!v.conditions.length ? <p>할 일: 담임 선생님과 상의해 필수 분리·필수 동반 관계나 학급 고정, 정원을 고친 뒤 다시 눌러 주세요.</p> : null}
        {v.settingKinds.has('relation') ? <p class="small">필수 분리·필수 동반 관계는 담임 선생님과 상의해 정해 주세요.</p> : null}
        {keep}
        {v.settingKinds.has('class') ? <div class="row"><button type="button" class="btn" onClick={() => actions.go('S1')}>준비 화면에서 학급 고정·정원 보기</button></div> : null}
      </Banner>
    );
  }
  if (run.resultStatus === 'BLOCKED_BY_CRITERIA') {
    const whatIf = d.whatIf ?? [];
    return (
      <Banner kind="warn" title="필수 조건은 지킬 수 있지만, 지금 정한 보정 기준 안에서는 풀 방법이 없음이 확인되었습니다.">
        {list}
        {whatIf.length ? (
          <div class="stack">
            <p>기준을 하나씩 넓혀 보면(가정 계산이며, 아직 적용하지 않았습니다):</p>
            <ul class="stack" style={{ listStyle: 'none', padding: 0, gap: '6px' }}>
              {whatIf.map((w, i) => (
                <li key={i} class="dev-line">
                  <span>{w.status === 'REPAIRED' ? <strong>{whatIfLineText(w, unit, settings)}</strong> : whatIfLineText(w, unit, settings)}</span>
                  {w.status === 'REPAIRED' ? <button type="button" class="btn" onClick={() => actions.applyWhatIf(w.change)}>이 기준으로 바꾸고 다시 보정</button> : null}
                </li>
              ))}
            </ul>
            <p class="small">기준은 선생님이 버튼을 눌러야만 바뀝니다. 허용할지 정해 주세요.</p>
          </div>
        ) : <p>보정 기준을 넓히거나, 관계·학급 고정을 확인해 주세요.</p>}
      </Banner>
    );
  }
  if (run.resultStatus === 'UNKNOWN') {
    return (
      <Banner kind="warn" title={d.code === 'CANCELLED' ? '자동 보정을 멈췄습니다.' : '정해진 시간 안에 보정안을 찾지 못했습니다. 불가능하다는 뜻은 아닙니다(불가능이 확인된 것은 아님).'}>
        <p>시간을 늘려 다시 해 보거나, 보정 기준을 확인해 주세요.</p>
        <div class="row"><button type="button" class="btn" onClick={() => actions.runRepair({ timeLimitMs: 30000 })}>시간을 늘려 다시 보정</button></div>
      </Banner>
    );
  }
  if (run.resultStatus === 'NOT_READY') {
    return <Banner kind="warn" title="아직 보정할 준비가 되지 않았습니다. 아래를 확인해 주세요.">{list ?? <p>기초 배정안과 담임 입력이 모두 들어왔는지 확인해 주세요.</p>}</Banner>;
  }
  return null;
}

function RepairSection({ state, dash, L }) {
  // [F4] 끝난 결과는 계산할 때의 입력(기초 배정안·보정 기준·제출)이 지금과 같을 때만 보여 준다
  const run = selectors.runFresh(state) ? state.run : { status: 'outdated', kind: 'repair' };
  const running = run.status === 'running';
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [running]);
  const project = state.collector.project;
  const base = project.baseAssignment;
  const diag = selectors.baseDiagnosis(state);
  const names = { student: L.studentFull, cls: L.target };
  const unit = project.academicSettings?.enabled ? (project.academicSettings.direction === 'lower_better' ? 'rank' : 'score') : null;
  const elapsed = running ? Math.max(0, Math.round((Date.now() - run.startedAt) / 1000)) : 0;
  const repairPlans = state.planOrder.filter((id) => state.planMeta[id]?.mode === 'repair');
  const statusRun = run.kind === 'repair' && run.status === 'blocked' && run.code === 'COLLECT_NOT_READY' ? run : { status: 'idle' };
  return (
    <section class="panel" aria-labelledby="s3-run">
      <h2 id="s3-run">4. 기초 배정안 점검과 자동 보정</h2>
      {!base ? (
        <>
          <p class="muted">기초 반편성안을 아직 결합하지 않았습니다. 평가 담당자의 기초 반편성 엑셀을 여기에서 가져오면, 이미 받은 제출을 그대로 둔 채 결합합니다.</p>
          <BasePlanImport state={state} names={L.studentFull} idPrefix="s3-bp" locked={running} />
        </>
      ) : (
        <>
          {!diag?.ready ? (
            <>
              <OneClickStatus dash={dash} run={statusRun} classLabel={L.current} studentName={L.studentFull} targetName={L.target} readyText={false} />
              {diag?.reason === 'INSTANCE' ? <Banner kind="warn" title="아직 검토하지 않은 등급이 있거나 입력이 덜 모였습니다. 수합 현황을 확인해 주세요." /> : null}
              <div class="empty" data-tour="s3-base-diagnosis"><strong>모든 반이 제출하고 관계 충돌을 정하면, 기초 배정안에서 무엇이 문제인지 여기에 보여 드립니다.</strong></div>
            </>
          ) : <BaseDiagnosis diag={diag} names={names} />}
          <RepairCriteriaPanel state={state} diag={diag} />
          {running && run.kind === 'repair' ? (
            <div class="banner banner--info" role="status" aria-live="polite">
              <p class="banner-title">{REPAIR_PHASE_TEXT[run.phase] ?? '계산하는 중입니다…'}</p>
              <div class="progress" aria-hidden="true" />
              <p class="small">{elapsed}초 지남 · 보통 몇 초 안에 끝납니다(최대 약 {Math.round((run.timeLimitMs ?? 10000) / 1000) + 5}초). 필수 조건은 어떤 경우에도 풀지 않습니다.</p>
              <div class="row"><button type="button" class="btn" onClick={actions.cancelRun}>취소</button></div>
            </div>
          ) : <RepairResult run={run} names={names} unit={unit} settings={selectors.repairSettings(state)} />}
          {state.projectErrors.length ? (
            <Banner kind="error" title="준비 단계의 설정에 고칠 곳이 있어 자동 보정을 할 수 없습니다.">
              <div class="row"><button type="button" class="btn" onClick={() => actions.go('S1')}>준비 화면으로 가기</button></div>
            </Banner>
          ) : null}
          <div class="row">
            <ActionButton loading={running} done={run.status === 'done' && run.kind === 'repair' && ['REPAIRED', 'NO_CHANGE_NEEDED'].includes(run.resultStatus)} class="btn btn--primary btn--lg" data-tour="s3-btn-repair" disabled={!diag?.ready || state.projectErrors.length > 0} onClick={() => actions.runRepair()}>
              {repairPlans.length ? '다시 점검·보정' : '자동 보정'}
            </ActionButton>
            {state.planOrder.length ? <button type="button" class="btn" onClick={() => actions.go('S4')}>만든 안 보기</button> : null}
          </div>
          <p class="small muted">자동 보정은 기초 배정안에서 꼭 고쳐야 할 문제를 되도록 적은 학생만 옮겨 풀고, 정해 둔 한도 안에서 권장 조건도 덜어 봅니다. 필수 조건은 어떤 경우에도 스스로 풀지 않고, 보정 기준도 선생님이 바꾸기 전에는 넓히지 않습니다.{repairPlans.length ? ' 다시 보정해도 지금까지 만든 안과 직접 고친 내용은 지워지지 않습니다.' : ''}</p>
        </>
      )}
    </section>
  );
}

export function S3Collect({ state }) {
  const collector = state.collector;
  const data = useMemo(() => (collector ? { dash: collector.dashboard(), merged: collector.merge() } : null), [collector, state.rev]);
  if (!state.project || !collector || !data) {
    return (
      <div class="page">
        <div class="page-head"><h1>수합·자동 편성</h1></div>
        <Banner kind="warn" title="먼저 준비 단계에서 학생 명단을 불러와 주세요.">
          <div class="row"><button type="button" class="btn btn--primary" onClick={() => actions.go('S1')}>준비 화면으로 가기</button></div>
        </Banner>
        <div class="empty" data-tour="s3-collect-table"><strong>명단을 불러오면 여기에 반별 제출 현황이 나옵니다.</strong></div>
        <div class="empty" data-tour="s3-conflict-panel"><strong>관계 충돌이 있으면 여기에서 정합니다.</strong></div>
        <div class="row"><button type="button" class="btn btn--primary btn--lg" data-tour="s3-btn-oneclick" disabled>자동 반편성 생성</button></div>
      </div>
    );
  }
  const L = lookupsOf(state.project);
  const { dash, merged } = data;
  const repair = selectors.mode(state) === 'repair';
  return (
    <div class="page">
      <div class="page-head">
        <h1>{repair ? '수합·자동 보정' : '수합·자동 편성'}</h1>
        <p>{repair ? '공동 입력 또는 파일로 제출받고, 모두 모이면 기초 배정안을 점검해 꼭 고쳐야 할 문제를 되도록 적은 학생만 옮겨 풉니다.' : '공동 입력 또는 파일로 제출받고, 모두 모이면 버튼 하나로 반편성 초안을 만듭니다.'}</p>
      </div>
      <RoomPanel state={state}/>
      {!state.inputLocked && !selectors.finalPlanId(state) && <FileOption><ImportSection state={state} L={L} /></FileOption>}
      <CollectTable dash={dash} />
      <DuplicateSection merged={merged} L={L} />
      <ConflictPanel dash={dash} merged={merged} L={L} />
      {repair ? <RepairSection state={state} dash={dash} L={L} /> : <RunSection state={state} dash={dash} L={L} />}
    </div>
  );
}
