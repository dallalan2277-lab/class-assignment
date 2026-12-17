// S1 — 담당자 준비: 편성 방식 고르기 →
//   전체 자동: ① 명단 ② 성적 ③ 새 학급 설정·학급 고정 ④ 학급별 배포 파일
//   보정(G2A): ① 기초 반편성 엑셀(또는 명단만 먼저) ② 새 학급(기초 배정안에서, 읽기 전용)·학급 고정 ③ 학급별 배포 파일
import { RoomPanel, FileOption } from '../components/OnlineRoom.jsx';
import { useMemo, useState } from 'preact/hooks';
import { actions, selectors, readFileBytes, MIN_PASSWORD_LENGTH } from '../state/appStore.mjs';
import { lookupsOf } from '../state/lookups.mjs';
import { projectErrorLines, START_OVER_CONFIRM_TEXT, RUNNING_LOCK_TEXT } from '../state/teacherText.mjs';
import { ROSTER_FIELDS, ROSTER_REQUIRED_FIELDS, ROSTER_FIELD_LABELS } from '../../core/importers/roster.mjs';
import { ActionButton, Dropzone, RollingNumber, SlidingSeg, Banner, ConfirmModal, FileButton, SecretField, fmtDateTime } from '../components/common.jsx';
import { ModeChooser } from '../components/ModeChooser.jsx';
import { BasePlanImport } from '../components/BasePlanImport.jsx';

const TABLE_ACCEPT = '.xlsx,.xls,.csv,.tsv,.txt';
const PRIORITY_ROWS = [
  ['gender', '남녀 수를 반마다 비슷하게'],
  ['life', '학교생활 등급을 반마다 비슷하게'],
  ['academic', '성적을 반마다 비슷하게'],
  ['origin', '기존 반 친구들을 고르게 섞기'],
];
const LEVELS = [['low', '낮음'], ['normal', '보통'], ['high', '높음']];

function IssueList({ issues, max = 12 }) {
  if (!issues?.length) return null;
  const order = { error: 0, warning: 1, info: 2 };
  const sorted = [...issues].sort((a, b) => order[a.level] - order[b.level]);
  const word = { error: '고쳐야 함', warning: '확인', info: '알림' };
  return (
    <ul class="stack" style={{ listStyle: 'none', padding: 0 }}>
      {sorted.slice(0, max).map((i, k) => (
        <li key={k} class="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
          <span class={`badge badge--${i.level === 'error' ? 'err' : i.level === 'warning' ? 'warn' : 'info'}`}>{word[i.level]}</span>
          <span>{i.message}{i.rowNumber ? ` (${i.rowNumber}번째 줄)` : i.rowNumbers?.length ? ` (${i.rowNumbers.join(', ')}번째 줄)` : ''}{i.name ? ` — ${i.name}` : ''}</span>
        </li>
      ))}
      {sorted.length > max ? <li class="muted">그 밖에 {sorted.length - max}건이 더 있습니다.</li> : null}
    </ul>
  );
}

function RosterSection({ state, title = '① 명단 가져오기', bare = false }) {
  const [paste, setPaste] = useState('');
  const [map, setMap] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const imp = state.rosterImport;
  const result = imp?.result;
  const incomplete = result?.issues?.find((i) => i.code === 'MAPPING_INCOMPLETE' || i.code === 'MAPPING_INVALID');
  const headerRow = incomplete?.headerRow ?? null;
  const mapping = map ?? result?.mapping ?? {};
  const hasWork = !!state.collector && (state.collector.dashboard().submittedCount > 0 || state.planOrder.length > 0 || state.packs.length > 0);
  const onFile = async (files) => { setMap(null); await actions.importRosterInput(await readFileBytes(files[0]), { fileName: files[0].name }); };
  const apply = () => { setConfirm(false); actions.applyRoster({ mode: selectors.mode(state) }); };
  const Wrap = bare ? 'div' : 'section';

  return (
    <Wrap class={bare ? 'stack' : 'panel'} aria-labelledby={bare ? undefined : 's1-roster'}>
      {bare ? null : <h2 id="s1-roster">{title}</h2>}
      <p class="muted">학년 전체 명단(엑셀 또는 CSV)을 고르거나, 엑셀에서 복사해 아래 칸에 붙여 넣으세요. 이름·성별·반·번호 열이 있어야 합니다. 전출 학생은 '제외' 열에 표시하면 편성에서 빠집니다.</p>
      <div class="stack" data-tour="s1-import-roster">
        <Dropzone onFiles={onFile} disabled={!!state.busy}>
          <strong>명단 파일을 여기에 끌어다 놓으세요.</strong>
          <div class="row">
            <FileButton disabled={!!state.busy} label="명단 파일 고르기" accept={TABLE_ACCEPT} onFiles={onFile} primary={!state.project} />
            <button type="button" class="btn btn--ghost" title="머리글과 예시 줄이 들어 있는 엑셀 파일을 내려받습니다. 예시 줄은 지우고 쓰세요." onClick={() => actions.downloadTemplate('roster')}>명단 양식 내려받기</button>
            <span class="muted">{imp?.fileName ?? ''}</span>
          </div>
        </Dropzone>
        <div class="field">
          <label for="s1-paste">또는 엑셀에서 복사해 붙여 넣기</label>
          <textarea id="s1-paste" class="textarea" value={paste} onInput={(e) => setPaste(e.currentTarget.value)} placeholder={'반\t번호\t이름\t성별\n1\t1\t…'} />
        </div>
        <div class="row">
          <button type="button" class="btn" disabled={!paste.trim()} onClick={() => { setMap(null); actions.importRosterInput(paste, { fileName: '붙여 넣은 명단' }); }}>붙여 넣은 내용 읽기</button>
        </div>
      </div>

      {result ? (
        <div class="subblock">
          <h3>읽은 결과</h3>
          {result.ok
            ? <Banner kind="ok"><p>학생 {result.summary.students}명을 읽었습니다 — 편성 대상 {result.summary.active}명(남 {result.summary.male}명, 여 {result.summary.female}명), 제외 {result.summary.excluded}명. 확인할 점 {result.summary.warnings}건.</p></Banner>
            : <Banner kind="error"><p>명단을 그대로 쓸 수 없습니다. 아래 내용을 고친 뒤 다시 읽어 주세요.</p></Banner>}
          <IssueList issues={result.issues} />
          {headerRow ? (
            <div class="stack">
              <h4>어느 열이 무엇인지 골라 주세요</h4>
              <div class="grid-auto">
                {ROSTER_FIELDS.map((f) => (
                  <div class="field" key={f}>
                    <label for={`s1-map-${f}`}>{ROSTER_FIELD_LABELS[f]}{ROSTER_REQUIRED_FIELDS.includes(f) ? ' (꼭 필요)' : ''}</label>
                    <select
                      id={`s1-map-${f}`} class="select" value={mapping[f] ?? ''}
                      onChange={(e) => { const v = e.currentTarget.value; const next = { ...mapping }; if (v === '') delete next[f]; else next[f] = Number(v); setMap(next); }}
                    >
                      <option value="">(없음)</option>
                      {headerRow.map((h, i) => <option key={i} value={i}>{i + 1}번째 열{h ? ` — ${h}` : ''}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              <div class="row">
                <button type="button" class="btn btn--primary" disabled={ROSTER_REQUIRED_FIELDS.some((f) => mapping[f] === undefined)} onClick={() => actions.importRosterInput(imp.input, { mapping, fileName: imp.fileName })}>이 맞춤으로 다시 읽기</button>
              </div>
            </div>
          ) : null}
          <div class="row">
            <button type="button" class="btn btn--primary" disabled={!result.ok} onClick={() => (hasWork ? setConfirm(true) : apply())}>
              {state.project ? '이 명단으로 바꾸기' : '이 명단으로 시작하기'}
            </button>
          </div>
        </div>
      ) : null}
      {confirm ? (
        <ConfirmModal title="명단을 바꿀까요?" confirmLabel="명단 바꾸기" danger onConfirm={apply} onCancel={() => setConfirm(false)}>
          <p>명단을 바꾸면 지금까지 만든 배포 파일, 받은 제출, 편성안이 모두 지워지고, 담임 선생님께 배포 파일을 다시 드려야 합니다.</p>
          <p>되돌릴 수 없습니다. 필요하면 먼저 작업 파일을 저장해 주세요.</p>
        </ConfirmModal>
      ) : null}
    </Wrap>
  );
}

function RosterSummary({ project }) {
  const info = useMemo(() => {
    const active = project.students.filter((s) => !s.excluded);
    const per = project.currentClasses.map((c) => {
      const list = active.filter((s) => s.currentClassId === c.currentClassId);
      return { id: c.currentClassId, label: c.label, n: list.length, m: list.filter((s) => s.gender === 'M').length, f: list.filter((s) => s.gender === 'F').length };
    });
    const names = new Map();
    for (const s of active) names.set(s.name, (names.get(s.name) ?? 0) + 1);
    return { active, per, excluded: project.students.length - active.length, dupNames: [...names].filter(([, n]) => n > 1).map(([name]) => name) };
  }, [project]);
  const male = info.active.filter((s) => s.gender === 'M').length;
  return (
    <section class="panel" data-tour="s1-roster-summary" aria-labelledby="s1-summary">
      <h2 id="s1-summary">지금 명단</h2>
      <div class="summary-strip roster-totals">
        <span>편성 대상 <strong><RollingNumber value={info.active.length} />명</strong></span>
        <span>남 <strong><RollingNumber value={male} />명</strong> · 여 <strong><RollingNumber value={info.active.length - male} />명</strong></span>
        <span>현재 <strong><RollingNumber value={project.currentClasses.length} />개 반</strong></span>
      </div>
      {info.excluded ? <p class="muted">제외 {info.excluded}명</p> : null}
      <div class="table-wrap">
        <table class="table">
          <caption class="sr-only">현재 반별 인원</caption>
          <thead><tr><th scope="col">현재 반</th><th scope="col" class="num">인원</th><th scope="col" class="num">남</th><th scope="col" class="num">여</th></tr></thead>
          <tbody>{info.per.map((c) => <tr key={c.id}><th scope="row">{c.label}</th><td class="num">{c.n}</td><td class="num">{c.m}</td><td class="num">{c.f}</td></tr>)}</tbody>
        </table>
      </div>
      {info.dupNames.length ? <Banner kind="warn"><p>이름이 같은 학생이 있습니다: {info.dupNames.join(', ')}. 화면에는 기존 반·번호를 함께 보여 주어 구분합니다.</p></Banner> : null}
    </section>
  );
}

function ScoresSection({ state }) {
  const { project } = state;
  const enabled = project.academicSettings?.enabled === true;
  const [want, setWant] = useState(enabled);
  const [paste, setPaste] = useState('');
  const [subjects, setSubjects] = useState(null);
  const [direction, setDirection] = useState('higher_better');
  const imp = state.scoresImport;
  const result = imp?.result;
  // 새 성적표를 읽을 때는 앞 성적표에서 고른 과목을 버린다(과목 구성이 다르면 없는 과목을 찾다가 오류가 난다).
  const read = (input, fileName) => { setSubjects(null); return actions.importScoresInput(input, { fileName, subjects: null, direction }); };
  const reread = (nextSubjects, nextDirection) => { if (imp) actions.importScoresInput(imp.input, { fileName: imp.fileName, subjects: nextSubjects, direction: nextDirection }); };
  const onFile = async (files) => read(await readFileBytes(files[0]), files[0].name);
  const chosen = subjects ?? result?.academicSettings?.subjects ?? result?.subjectCandidates ?? [];

  return (
    <section class="panel" aria-labelledby="s1-scores" data-tour="s1-import-scores">
      <h2 id="s1-scores">② 성적</h2>
      {enabled ? (
        <Banner kind="ok">
          <p>성적을 사용합니다 — 과목: {project.academicSettings.subjects.join(', ')} · {project.academicSettings.direction === 'lower_better' ? '석차(낮을수록 좋음)' : '점수(높을수록 좋음)'}. 성적이 없는 학생은 0점이 아니라 '성적 없음'으로 따로 셉니다.</p>
          <button type="button" class="btn" onClick={() => { actions.setAcademicOff(); setWant(false); }}>성적 쓰지 않기로 바꾸기</button>
        </Banner>
      ) : (
        <label class="check">
          <input type="checkbox" checked={!want} onChange={(e) => setWant(!e.currentTarget.checked)} />
          <span><strong>성적 미사용</strong> — 성적 없이 성비와 학교생활 등급만으로 반을 나눕니다.</span>
        </label>
      )}
      {want || enabled ? (
        <div class="subblock">
          <h3>{enabled ? '성적표 다시 가져오기' : '성적표 가져오기'}</h3>
          <p class="muted">학번 또는 반·번호(또는 이름) 열과 과목별 점수 열이 있는 표를 고르거나 붙여 넣으세요.</p>
          <Dropzone onFiles={onFile} disabled={!!state.busy}>
            <strong>성적표 파일을 여기에 끌어다 놓으세요.</strong>
            <div class="row">
              <FileButton disabled={!!state.busy} label="성적표 파일 고르기" accept={TABLE_ACCEPT} onFiles={onFile} />
              <button type="button" class="btn btn--ghost" title="머리글과 예시 줄이 들어 있는 엑셀 파일을 내려받습니다. 과목 열은 학교에 맞게 바꾸고, 예시 줄은 지우고 쓰세요." onClick={() => actions.downloadTemplate('scores')}>성적표 양식 내려받기</button>
              <span class="muted">{imp?.fileName ?? ''}</span>
            </div>
          </Dropzone>
          <div class="field">
            <label for="s1-score-paste">또는 붙여 넣기</label>
            <textarea id="s1-score-paste" class="textarea" value={paste} onInput={(e) => setPaste(e.currentTarget.value)} />
          </div>
          <div class="row"><button type="button" class="btn" disabled={!paste.trim()} onClick={() => read(paste, '붙여 넣은 성적표')}>붙여 넣은 내용 읽기</button></div>
          {result ? (
            <div class="stack">
              {result.subjectCandidates?.length ? (
                <fieldset class="stack" style={{ border: 0, padding: 0, margin: 0 }}>
                  <legend class="strong">반영할 과목</legend>
                  <div class="row">
                    {result.subjectCandidates.map((s) => (
                      <label class="check" key={s}>
                        <input type="checkbox" checked={chosen.includes(s)} onChange={(e) => { const next = e.currentTarget.checked ? [...chosen, s] : chosen.filter((x) => x !== s); setSubjects(next); reread(next, direction); }} />
                        <span>{s}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : null}
              <div class="row">
                <span class="strong">값의 뜻</span>
                <SlidingSeg aria-label="성적 값의 뜻" value={direction}
                  options={[{ value: 'higher_better', label: '점수(높을수록 좋음)' }, { value: 'lower_better', label: '석차(낮을수록 좋음)' }]}
                  onChange={value => { setDirection(value); reread(subjects, value); }} />
              </div>
              {result.summary?.rows !== undefined ? <p>성적표 {result.summary.rows}줄 가운데 명단과 맞은 학생 {result.summary.matched}명, 못 찾은 줄 {result.summary.unmatched}줄 · 성적 있음 {result.summary.validScore}명, 성적 없음 {result.summary.missingScore}명.</p> : null}
              <IssueList issues={result.issues} max={8} />
              <div class="row"><button type="button" class="btn btn--primary" disabled={!result.academicSettings || !result.students?.length || result.summary?.errors > 0} onClick={() => actions.applyScores()}>이 성적 반영하기</button></div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function NumberCell({ value, min = 0, max = 99, label, onCommit, disabled }) {
  return (
    <input
      class="input input--narrow num" type="number" inputMode="numeric" min={min} max={max} value={value} aria-label={label} disabled={disabled}
      onChange={(e) => { const v = Math.floor(Number(e.currentTarget.value)); if (Number.isFinite(v) && v >= min && v <= max) onCommit(v); else e.currentTarget.value = value; }}
    />
  );
}

/** 반 수를 줄여 사라지는 반에 고정된 학생이 있을 때: 학생마다 남는 새 반을 다시 고르거나 고정 풀기를 직접 정한다. */
function FixedLostPanel({ pending, project, onDone }) {
  const L = lookupsOf(project);
  const [choice, setChoice] = useState({});
  const newClasses = Array.from({ length: pending.classCount }, (_, i) => [`N${i + 1}`, `${i + 1}반`]);
  const allDecided = pending.affected.every((f) => choice[f.studentId]);
  const apply = () => {
    const r = actions.setTargetClassCount(pending.classCount, { fixedDecisions: choice });
    if (r?.code !== 'FIXED_AFFECTED') onDone();
  };
  return (
    <div data-testid="s1-fixed-lost" role="region" aria-label="반 수 변경으로 영향을 받는 학급 고정">
      <Banner kind="warn" title={`새 학급 수를 ${pending.classCount}개로 바꾸면 고정한 반이 사라지는 학생이 ${pending.affected.length}명 있습니다.`}>
        <p>고정은 자동으로 풀지 않습니다. 학생마다 새로 고정할 반을 고르거나 '고정 풀기'를 골라 주세요. 취소하면 반 수와 고정이 그대로 남습니다.</p>
        <ul class="stack" style={{ listStyle: 'none', padding: 0 }}>
          {pending.affected.map((f) => (
            <li key={f.studentId} class="row">
              <span style={{ minWidth: '14rem' }}>{L.studentFull(f.studentId)} — 지금 고정: {L.target(f.targetClassId)}</span>
              <select class="select" aria-label={`${L.studentFull(f.studentId)} 처리`} value={choice[f.studentId] ?? ''} onChange={(e) => setChoice({ ...choice, [f.studentId]: e.currentTarget.value })}>
                <option value="">고르세요</option>
                {newClasses.map(([id, name]) => <option key={id} value={id}>{name}에 고정</option>)}
                <option value="release">고정 풀기</option>
              </select>
            </li>
          ))}
        </ul>
        <div class="row">
          <button type="button" class="btn btn--primary" disabled={!allDecided} onClick={apply}>정한 대로 반 수 {pending.classCount}개로 바꾸기</button>
          <button type="button" class="btn" onClick={onDone}>취소(반 수·고정 그대로)</button>
        </div>
      </Banner>
    </div>
  );
}

/**
 * [F4] 남녀 수 조건(두 방식이 함께 쓰는 부품). 전체 자동 방식의 '새 학급 설정'과 보정 방식의 준비 화면이 같은 부품을 쓴다.
 * 필수(범위를 꼭 지키기)로 두면 자동 보정도 이 범위를 어기지 않는다.
 */
function GenderRuleSettings({ project, disabled = false }) {
  const ts = project.targetClassSettings;
  const active = project.students.filter((s) => !s.excluded);
  const n = active.length;
  const males = active.filter((s) => s.gender === 'M').length;
  const k = Math.max(1, ts.classIds.length);
  const rule = ts.genderRule;
  const defaultRule = () => ({ mode: 'hard', perClass: {
    M: { min: Math.max(0, Math.floor(males / k) - 1), max: Math.ceil(males / k) + 1 },
    F: { min: Math.max(0, Math.floor((n - males) / k) - 1), max: Math.ceil((n - males) / k) + 1 },
  } });
  const setRule = (g, key, v) => actions.setGenderRule({ ...rule, perClass: { ...rule.perClass, [g]: { ...rule.perClass[g], [key]: v } } });
  return (
    <>
      <SlidingSeg aria-label="남녀 수 조건" value={!!rule}
        options={[{ value: false, label: '되도록 비슷하게(권장)', disabled }, { value: true, label: '범위를 꼭 지키기(필수)', disabled }]}
        onChange={required => { if (required !== !!rule) actions.setGenderRule(required ? defaultRule() : null); }} />
      {rule ? (
        <div class="row">
          <span>반마다 남학생</span>
          <NumberCell value={rule.perClass.M.min} label="남학생 최소" disabled={disabled} onCommit={(v) => setRule('M', 'min', v)} /> <span>~</span>
          <NumberCell value={rule.perClass.M.max} label="남학생 최대" disabled={disabled} onCommit={(v) => setRule('M', 'max', v)} /> <span>명, 여학생</span>
          <NumberCell value={rule.perClass.F.min} label="여학생 최소" disabled={disabled} onCommit={(v) => setRule('F', 'min', v)} /> <span>~</span>
          <NumberCell value={rule.perClass.F.max} label="여학생 최대" disabled={disabled} onCommit={(v) => setRule('F', 'max', v)} /> <span>명</span>
        </div>
      ) : <p class="small muted">남 {males}명 · 여 {n - males}명을 반마다 비슷하게 나눕니다.</p>}
      {rule ? ['M', 'F'].filter((g) => rule.perClass[g].min > rule.perClass[g].max).map((g) => (
        <p class="field-error" role="alert" key={g}>{g === 'M' ? '남학생' : '여학생'} 최소 인원({rule.perClass[g].min}명)이 최대 인원({rule.perClass[g].max}명)보다 많습니다. 최소가 최대보다 크지 않게 고쳐 주세요.</p>
      )) : null}
    </>
  );
}

/** [F4] 보정 방식의 남녀 수 조건: 접어 두되, 필수 규칙이 있으면 펼쳐서 보여 준다. */
function RepairGenderRule({ state }) {
  const { project } = state;
  const rule = project.targetClassSettings.genderRule;
  const hard = rule?.mode === 'hard';
  const running = state.run.status === 'running';
  return (
    <details class="panel panel--muted" open={hard} data-testid="repair-gender-rule">
      <summary><strong>남녀 수 조건{hard ? ' — 범위를 꼭 지키기(필수)' : ''}</strong></summary>
      <div class="stack">
        <p class="small muted">필수로 두면 자동 보정과 직접 고치기 모두 이 범위를 어기지 않습니다. 반별 남녀 수를 얼마나 바꿔도 되는지는 수합 화면의 '보정 기준'에서 정합니다.</p>
        <GenderRuleSettings project={project} disabled={running} />
        {running ? <p class="small" role="note">{RUNNING_LOCK_TEXT}</p> : null}
      </div>
    </details>
  );
}

/**
 * [F4] 처음부터 새로 시작(두 방식이 함께 쓰는 부품). 접어 두고, 누르면 한 번 더 묻는다.
 * 이 화면(브라우저)의 명단·제출·편성안을 지운다. 저장해 둔 작업 파일은 그대로다.
 */
function StartOverSection({ state }) {
  const [asking, setAsking] = useState(false);
  const running = state.run.status === 'running';
  if (!state.project && !state.planOrder.length) return null;
  return (
    <details class="panel panel--muted" data-testid="start-over">
      <summary><strong>처음부터 새로 시작</strong></summary>
      <div class="stack">
        <p class="small muted">다른 편성 방식으로 하거나 명단부터 다시 가져오려면 처음부터 새로 시작합니다. 지우기 전에 위쪽 메뉴에서 작업 파일로 저장해 두면 나중에 다시 열 수 있습니다.</p>
        <div class="row">
          <button type="button" class="btn btn--danger" disabled={running} onClick={() => setAsking(true)}>처음부터 새로 시작</button>
          {running ? <span class="small muted">{RUNNING_LOCK_TEXT}</span> : null}
        </div>
      </div>
      {asking ? (
        <ConfirmModal title="처음부터 새로 시작할까요?" confirmLabel="지우고 새로 시작" danger onConfirm={() => { setAsking(false); actions.startOver(); }} onCancel={() => setAsking(false)}>
          <p>{START_OVER_CONFIRM_TEXT}</p>
        </ConfirmModal>
      ) : null}
    </details>
  );
}

function ClassSettings({ state }) {
  const { project } = state;
  const [fixedLost, setFixedLost] = useState(null);
  const ts = project.targetClassSettings;
  const active = project.students.filter((s) => !s.excluded);
  const n = active.length;
  const k = ts.classIds.length;
  const sumMin = ts.classes.reduce((a, c) => a + c.minSize, 0);
  const sumMax = ts.classes.reduce((a, c) => a + c.maxSize, 0);
  const pr = project.balanceSettings?.priorities ?? {};
  const acad = project.academicSettings?.enabled === true;

  return (
    <section class="panel" aria-labelledby="s1-classes" data-tour="s1-class-settings">
      <h2 id="s1-classes">③ 새 학급 설정</h2>
      <div class="row">
        <label class="strong" for="s1-k">새 학급 수</label>
        <input
          id="s1-k" class="input input--narrow num" type="number" min={2} max={30} value={k} disabled={!!fixedLost}
          onChange={(e) => {
            const r = actions.setTargetClassCount(e.currentTarget.value);
            if (r?.code === 'FIXED_AFFECTED') { e.currentTarget.value = k; setFixedLost({ classCount: r.classCount, affected: r.affected }); }
          }}
        />
        <span class="muted">학생 {n}명 ÷ {k}개 반 = 한 반에 {Math.floor(n / k)}{n % k ? `~${Math.ceil(n / k)}` : ''}명</span>
      </div>
      {fixedLost ? <FixedLostPanel key={`${fixedLost.classCount}`} pending={fixedLost} project={project} onDone={() => setFixedLost(null)} /> : null}
      <div class="table-wrap">
        <table class="table">
          <caption class="sr-only">새 학급별 이름과 정원</caption>
          <thead><tr><th scope="col">새 반 이름</th><th scope="col" class="num">최소 인원</th><th scope="col" class="num">최대 인원</th></tr></thead>
          <tbody>
            {ts.classes.map((c) => (
              <tr key={c.classId}>
                <td><input class="input input--mid" value={c.name} aria-label="새 반 이름" onChange={(e) => { const v = e.currentTarget.value.trim(); if (v) actions.setTargetClass(c.classId, { name: v }); else e.currentTarget.value = c.name; }} /></td>
                <td class="num"><NumberCell value={c.minSize} label={`${c.name} 최소 인원`} onCommit={(v) => actions.setTargetClass(c.classId, { minSize: v, maxSize: Math.max(v, c.maxSize) })} /></td>
                <td class="num"><NumberCell value={c.maxSize} label={`${c.name} 최대 인원`} onCommit={(v) => actions.setTargetClass(c.classId, { maxSize: v, minSize: Math.min(v, c.minSize) })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sumMin > n || sumMax < n
        ? <Banner kind="error"><p>정원이 학생 수와 맞지 않습니다 — 최소 인원 합계 {sumMin}명, 최대 인원 합계 {sumMax}명, 학생 {n}명. 최소 합계는 {n} 이하, 최대 합계는 {n} 이상이어야 합니다.</p></Banner>
        : <p class="small muted">정원은 꼭 지키는 조건입니다(자동으로 풀지 않습니다). 반 사이 인원 차이를 줄이려면 최소·최대를 좁게 두세요.</p>}

      <div class="subblock">
        <h3>남녀 수</h3>
        <GenderRuleSettings project={project} />
      </div>

      <div class="subblock">
        <h3>무엇을 더 고르게 맞출까요</h3>
        <p class="small muted">모두 함께 고려합니다. 더 중요하게 볼 것만 '높음'으로 올려 주세요.</p>
        {PRIORITY_ROWS.filter(([key]) => key !== 'academic' || acad).map(([key, label]) => (
          <div class="row" key={key}>
            <span style={{ minWidth: '17rem' }}>{label}</span>
            <SlidingSeg aria-label={label} value={pr[key] ?? 'normal'}
              options={LEVELS.map(([value, label]) => ({ value, label }))}
              onChange={value => actions.setPriorities({ ...pr, [key]: value })} />
          </div>
        ))}
      </div>
    </section>
  );
}

function FixedSection({ state }) {
  const { project } = state;
  const L = lookupsOf(project);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(null);
  const [targetPick, setTarget] = useState(project.targetClassSettings.classIds[0]);
  const target = project.targetClassSettings.classIds.includes(targetPick) ? targetPick : project.targetClassSettings.classIds[0];
  const fixed = project.fixedAssignments ?? [];
  const hits = q.trim() ? project.students.filter((s) => !s.excluded && s.name.includes(q.trim())).slice(0, 8) : [];
  return (
    <section class="panel" aria-labelledby="s1-fixed" data-tour="s1-fixed-assignments">
      <h2 id="s1-fixed">학급 고정(필요할 때만)</h2>
      <p class="muted">꼭 정해진 새 반에 가야 하는 학생이 있으면 여기에서 고정합니다. 고정은 자동으로 풀지 않는 필수 조건입니다.</p>
      <div class="row" style={{ alignItems: 'flex-end' }}>
        <div class="field">
          <label for="s1-fixed-q">학생 이름으로 찾기</label>
          <input id="s1-fixed-q" class="input input--mid" value={q} onInput={(e) => { setQ(e.currentTarget.value); setPicked(null); }} autocomplete="off" />
        </div>
        <div class="field">
          <label for="s1-fixed-c">고정할 새 반</label>
          <select id="s1-fixed-c" class="select" value={target} onChange={(e) => setTarget(e.currentTarget.value)}>
            {project.targetClassSettings.classes.map((c) => <option key={c.classId} value={c.classId}>{c.name}</option>)}
          </select>
        </div>
        <button type="button" class="btn" disabled={!picked} onClick={() => { actions.addFixed(picked, target); setQ(''); setPicked(null); }}>고정 추가</button>
      </div>
      {hits.length ? (
        <div class="row" role="listbox" aria-label="찾은 학생">
          {hits.map((s) => <button type="button" class="seg-btn" style={{ border: '1px solid var(--line-strong)', borderRadius: 'var(--radius)' }} role="option" aria-selected={picked === s.studentId} aria-pressed={picked === s.studentId} key={s.studentId} onClick={() => setPicked(s.studentId)}>{L.studentFull(s.studentId)}</button>)}
        </div>
      ) : q.trim() ? <p class="muted">그 이름의 학생이 없습니다.</p> : null}
      {fixed.length ? (
        <div class="table-wrap">
          <table class="table">
            <caption class="sr-only">고정한 학생</caption>
            <thead><tr><th scope="col">학생</th><th scope="col">고정한 새 반</th><th scope="col"><span class="sr-only">지우기</span></th></tr></thead>
            <tbody>
              {fixed.map((f) => <tr key={f.studentId}><td>{L.studentFull(f.studentId)}</td><td>{L.target(f.targetClassId)}</td><td><button type="button" class="btn btn--ghost" onClick={() => actions.removeFixed(f.studentId)}>고정 풀기</button></td></tr>)}
            </tbody>
          </table>
        </div>
      ) : <p class="small muted">고정한 학생이 없습니다.</p>}
    </section>
  );
}

function DistributeSection({ state, no = '④' }) {
  const { project, keyMode, classKeys, commonKey, packs } = state;
  const blocked = state.projectErrors.length > 0;
  const [build, setBuild] = useState('idle');
  const distribute = async () => {
    setBuild('loading');
    const result = await actions.buildPacks();
    setBuild(result.ok ? 'done' : 'idle');
  };
  const keysOk = keyMode === 'common' ? commonKey.length >= MIN_PASSWORD_LENGTH : project.currentClasses.every((c) => (classKeys[c.currentClassId] ?? '').length >= MIN_PASSWORD_LENGTH);
  return (
    <section class="panel" aria-labelledby="s1-dist">
      <h2 id="s1-dist">{no} 학급별 배포 파일 만들기</h2>
      <p class="muted">담임 선생님마다 자기 반 파일 하나를 드립니다. 파일은 비밀번호로 잠기고, 다른 반 학생은 이름·반·번호만 들어 있습니다. 비밀번호는 파일과 다른 길(전화·메신저)로 알려 주세요.</p>
      <SlidingSeg aria-label="비밀번호 방식" value={keyMode} onChange={actions.setKeyMode}
        options={[{ value: 'perClass', label: '반마다 다른 비밀번호(권장)' }, { value: 'common', label: '모든 반 같은 비밀번호' }]} />
      {keyMode === 'common'
        ? <SecretField label="공통 비밀번호(8자 이상)" value={commonKey} onInput={actions.setCommonKey} narrow />
        : <div class="grid-auto">{project.currentClasses.map((c) => <SecretField key={c.currentClassId} label={`${c.label} 비밀번호`} value={classKeys[c.currentClassId] ?? ''} onInput={(v) => actions.setClassKey(c.currentClassId, v)} />)}</div>}
      <p class="small muted">비밀번호는 이 창이 열려 있는 동안에만 기억하고, 작업 파일에도 저장하지 않습니다. 제출 파일을 받을 때 다시 쓰이니 따로 적어 두세요.</p>
      {blocked ? <Banner kind="error"><p>설정에 고칠 곳이 있어 배포 파일을 만들 수 없습니다.</p><ul>{projectErrorLines(state.projectErrors, project, { student: lookupsOf(project).studentFull }).map((t, i) => <li key={i}>{t}</li>)}</ul></Banner> : null}
      <div class="row">
        <ActionButton loading={build === 'loading'} done={build === 'done'} class="btn btn--primary btn--lg" data-tour="s1-btn-distribute" disabled={blocked || !keysOk || !!state.busy} onClick={distribute}>학급별 배포 파일 만들기</ActionButton>
        {!keysOk && !blocked ? <span class="muted">비밀번호를 모두 8자 이상으로 넣으면 만들 수 있습니다.</span> : null}
      </div>
      {packs.length ? (
        <div class="stack">
          <div class="table-wrap">
            <table class="table">
              <caption class="sr-only">만든 배포 파일</caption>
              <thead><tr><th scope="col">현재 반</th><th scope="col" class="num">학생</th><th scope="col">파일 이름</th><th scope="col"><span class="sr-only">내려받기</span></th></tr></thead>
              <tbody>
                {packs.map((p) => <tr key={p.classId}><th scope="row">{p.label}</th><td class="num">{p.count}명</td><td>{p.fileName}</td><td><button type="button" class="btn" onClick={() => actions.downloadPack(p.classId)}>내려받기</button></td></tr>)}
              </tbody>
            </table>
          </div>
          <div class="row">
            <button type="button" class="btn" onClick={() => packs.forEach((p, i) => setTimeout(() => actions.downloadPack(p.classId), i * 350))}>모두 내려받기</button>
            <button type="button" class="btn btn--primary" onClick={() => actions.go('S3')}>다음: 제출 모으기로</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** [G2A] 보정 방식: 새 학급은 기초 배정안의 반 이름·인원을 그대로 쓴다(읽기 전용). 필수 정원 = 기초 인원 ± 2명. */
function RepairClassTable({ project }) {
  const info = useMemo(() => {
    const base = project.baseAssignment?.assignment ?? {};
    const byId = new Map(project.students.map((s) => [s.studentId, s]));
    return project.targetClassSettings.classes.map((c) => {
      const ids = Object.keys(base).filter((id) => base[id] === c.classId);
      const m = ids.filter((id) => byId.get(id)?.gender === 'M').length;
      return { ...c, n: ids.length, m, f: ids.length - m };
    });
  }, [project]);
  return (
    <div class="stack" data-tour="s1-class-settings">
      <h3>새 학급(기초 배정안에서)</h3>
      <div class="table-wrap">
        <table class="table">
          <caption class="sr-only">기초 배정안의 새 학급별 인원과 정원</caption>
          <thead><tr><th scope="col">새 반</th><th scope="col" class="num">기초 인원</th><th scope="col" class="num">남</th><th scope="col" class="num">여</th><th scope="col" class="num">꼭 지킬 정원</th></tr></thead>
          <tbody>{info.map((c) => <tr key={c.classId}><th scope="row">{c.name}</th><td class="num">{c.n}명</td><td class="num">{c.m}</td><td class="num">{c.f}</td><td class="num">{c.minSize}~{c.maxSize}명</td></tr>)}</tbody>
        </table>
      </div>
      <p class="small muted">반 이름과 인원은 기초 반편성안 그대로입니다. 직접 고칠 때도 반마다 기초 인원 ±2명 안에서만 바꿀 수 있습니다(꼭 지킬 정원). 자동 보정이 지킬 인원 기준은 수합 화면의 '보정 기준'에서 정합니다.</p>
    </div>
  );
}

/** [G2A] 보정 방식의 ① 기초 반편성안 */
function BasePlanSection({ state }) {
  const { project } = state;
  const base = project?.baseAssignment;
  const L = lookupsOf(project);
  return (
    <section class="panel" aria-labelledby="s1-base">
      <h2 id="s1-base">① 기초 반편성 엑셀 가져오기</h2>
      {base ? (
        <>
          <p>기초 배정안: <strong>{base.sourceLabel || '이름 없는 파일'}</strong> · {fmtDateTime(base.importedAt)}에 가져옴. 이 원본은 자동 보정·직접 고치기·확정으로 바뀌지 않습니다.</p>
          <RepairClassTable project={project} />
          <details class="panel panel--muted">
            <summary><strong>기초 배정안 다시 가져오기</strong></summary>
            <BasePlanImport state={state} tour="s1-import-baseplan" names={L.studentFull} idPrefix="s1-bp" />
          </details>
        </>
      ) : project ? (
        <>
          <p class="muted">명단을 먼저 가져왔습니다. 기초 반편성 엑셀은 지금 결합해도 되고, 배포·수합을 먼저 한 뒤 수합 화면에서 결합해도 됩니다. 결합해도 명단과 이미 받은 제출은 바뀌지 않습니다.</p>
          <BasePlanImport state={state} tour="s1-import-baseplan" names={L.studentFull} idPrefix="s1-bp" />
        </>
      ) : (
        <>
          <p class="muted">평가 담당자가 만든 기초 반편성 엑셀(이름·성별·현재 반·번호·석차 또는 성적·배정 반)을 고르거나 붙여 넣으세요. 한 시트에 '배정 반' 열이 있는 양식과 배정 반마다 시트가 있는 양식 모두 읽습니다. 이 파일 하나로 명단과 새 학급, 기초 배정안이 함께 만들어집니다.</p>
          <BasePlanImport state={state} tour="s1-import-baseplan" idPrefix="s1-bp" />
          <details class="panel panel--muted">
            <summary><strong>기초 반편성안이 아직 없어요 — 명단만 먼저 가져오기</strong></summary>
            <p class="small muted">명단으로 먼저 배포·수합을 진행하고, 기초 반편성안은 나중에(준비 화면 또는 수합 화면에서) 결합합니다. 이미 받은 제출은 그대로 쓸 수 있습니다.</p>
            <RosterSection state={state} bare />
          </details>
        </>
      )}
    </section>
  );
}

function RepairSetup({ state }) {
  const { project } = state;
  return (
    <>
      {project ? <RosterSummary project={project} /> : (
        <div class="empty" data-tour="s1-roster-summary">
          <strong>아직 명단이 없습니다.</strong>
          <span>아래 ①에서 기초 반편성 엑셀을 가져오면, 여기에 현재 반별 인원과 남녀 수가 정리됩니다.</span>
        </div>
      )}
      <BasePlanSection state={state} />
      {project ? (
        <>
          <RepairGenderRule state={state} />
          {project.baseAssignment ? <FixedSection state={state} /> : null}
          <RoomPanel state={state}/>
          <FileOption><DistributeSection state={state} no={project.baseAssignment ? '③' : '②'} /></FileOption>
        </>
      ) : null}
    </>
  );
}

export function S1Setup({ state }) {
  const { project } = state;
  const mode = selectors.mode(state);
  if (mode === 'repair') {
    return (
      <div class="page">
        <div class="page-head">
          <h1>준비</h1>
          <p>기초 반편성 엑셀을 가져와 명단과 새 학급을 만들고, 담임 선생님께 드릴 반별 파일을 만듭니다.</p>
        </div>
        <ModeChooser state={state} />
        <RepairSetup state={state} />
        <StartOverSection state={state} />
      </div>
    );
  }
  return (
    <div class="page">
      <div class="page-head">
        <h1>준비</h1>
        <p>명단을 불러오고, 새 학급 수와 정원을 정한 뒤, 담임 선생님께 드릴 반별 파일을 만듭니다.</p>
      </div>
      <ModeChooser state={state} />
      {project ? <RosterSummary project={project} /> : (
        <div class="empty" data-tour="s1-roster-summary">
          <strong>아직 명단이 없습니다.</strong>
          <span>아래 ①에서 학년 명단을 불러오면, 여기에 반별 인원과 남녀 수가 정리됩니다.</span>
        </div>
      )}
      <RosterSection state={state} />
      {project ? (
        <>
          <ScoresSection state={state} />
          <div class="grid-2">
            <ClassSettings state={state} />
            <FixedSection state={state} />
          </div>
          <RoomPanel state={state}/>
          <FileOption><DistributeSection state={state} /></FileOption>
        </>
      ) : null}
      <StartOverSection state={state} />
    </div>
  );
}
