// S2 — 담임 입력: 배포 파일 열기 → 왼쪽 명단 + 오른쪽 고정 패널(등급 슬라이더·관계 등록) → 제출 파일 만들기
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { submitClass } from '../state/classSession.mjs';
import { actions, readFileBytes } from '../state/appStore.mjs';
import { pkgLookups } from '../state/lookups.mjs';
import { RELATION_TYPES, MAX_RELATION_REASON_LENGTH } from '../../core/schema/schema.mjs';
import { searchStudents } from '../../core/collect/collector.mjs';
import { GradeSlider } from '../components/GradeSlider.jsx';
import { LiveBoardView } from '../components/LiveBoardView.jsx';
import { homeroomPracticeBoard } from '../tutorial/tourSandbox.mjs';
import { ActionButton, UnsavedSaveBar, UndoToast, Banner, ConfirmModal, FileButton, GradeToken, CLASSIC_GRADES_DESC as GRADES_DESC, GRADE_META, SecretField, genderText } from '../components/common.jsx';

function OpenFile({ state }) {
  const [file, setFile] = useState(null);
  const [key, setKey] = useState('');
  const open = async () => { if (file && key) { const r = await actions.openHomeroomFile(await readFileBytes(file), key); if (r.ok) { setFile(null); } } };
  return (
    <section class="panel" aria-labelledby="s2-open" style={{ maxWidth: '760px' }}>
      <h2 id="s2-open">{state.homeroom ? '저장해 둔 입력 이어서 열기' : '우리 반 파일 열기'}</h2>
      <p class="muted">{state.homeroom
        ? '전에 [임시 저장]으로 내려받은 파일이 있으면 열어서 이어서 입력할 수 있습니다.'
        : '반편성 담당 선생님께 받은 우리 반 파일(.classpack)과 비밀번호가 필요합니다. 파일은 이 PC에서만 열리고 어디로도 보내지 않습니다.'}</p>
      <div class="row">
        <FileButton label="파일 고르기" accept=".classpack" onFiles={(f) => setFile(f[0])} primary={!state.homeroom} />
        <span class="muted">{file ? file.name : '고른 파일 없음'}</span>
      </div>
      <SecretField label="파일 비밀번호" value={key} onInput={setKey} minLength={1} onEnter={open} narrow />
      <div class="row"><button type="button" class="btn btn--primary" disabled={!file || !key || !!state.busy} onClick={open}>열기</button></div>
    </section>
  );
}

function PracticeBoard({ draft, onClose }) {
  const dialog = useRef(null);
  const board = useMemo(() => homeroomPracticeBoard(draft), [draft]);
  useLayoutEffect(() => { dialog.current.showModal(); }, []);
  return (
    <dialog ref={dialog} role="dialog" class="practice-board" aria-labelledby="practice-board-title" onClose={onClose}>
      <div class="row practice-board-head">
        <h2 id="practice-board-title">학년 현황판</h2>
        <button type="button" class="btn row-end" onClick={() => dialog.current.close()}>우리 반 입력으로</button>
      </div>
      <div class="stack practice-board-body">
        <p>연습용 반 배정은 그대로 두고 등급과 관계만 반영합니다. 다른 사람에게 전송되지 않습니다.</p>
        {board ? <LiveBoardView board={board} practice /> : <Banner kind="warn">연습 자료를 불러오지 못했습니다. 우리 반 입력으로 돌아가 다시 열어 주세요.</Banner>}
      </div>
    </dialog>
  );
}

function RelationPanel({ hr, L, selectedId, rememberRemoval, locked = false, practice }) {
  const [showBoard, setShowBoard] = useState(false);
  const { pkg, draft } = hr;
  const [q, setQ] = useState('');
  const [type, setType] = useState('must_separate');
  const [members, setMembers] = useState([]);
  const [reason, setReason] = useState('');
  const meta = RELATION_TYPES[type];
  const isGroup = meta.arity === 'group';
  const all = [...new Set([selectedId, ...members])].filter(Boolean);
  const hits = q.trim() ? searchStudents(pkg, q).filter((s) => !all.includes(s.studentId)).slice(0, 8) : [];
  const enough = isGroup ? all.length >= 3 : all.length === 2;
  const add = () => {
    const r = actions.addHomeroomRelation({ relationType: type, studentIds: all, relationReason: reason, shareReasonWithGrade: true });
    if (r.ok) { setMembers([]); setReason(''); setQ(''); }
  };
  const mine = draft.relations.filter((r) => !selectedId || r.studentIds.includes(selectedId));
  return (
    <div class="subblock">
      <h3>관계 등록</h3>
      <p class="small muted">이 학생과 꼭 떨어뜨리거나 함께 두어야 하는 학생이 있으면 등록합니다. 다른 반 학생도 찾을 수 있지만, 이름·반·번호만 보입니다.</p>
      <div class="field">
        <label for="s2-rel-type">관계 종류</label>
        <select id="s2-rel-type" class="select" value={type} disabled={locked} onChange={(e) => { setType(e.currentTarget.value); setMembers([]); }}>
          {Object.entries(RELATION_TYPES).map(([k, m]) => <option key={k} value={k}>{m.label}{m.strength === 'must' ? ' — 꼭 지킴' : ''}</option>)}
        </select>
        <p class="field-hint">{isGroup ? '세 명 이상을 한 묶음으로 등록합니다.' : '이 학생과 다른 학생 한 명을 고릅니다.'}{meta.strength === 'must' ? ' 필수 조건은 자동으로 풀리지 않습니다.' : ' 권장은 되도록 지키지만 다른 균형 때문에 어긋날 수 있습니다.'}</p>
      </div>
      {/* 담임 가이드에서도 등록과 현황판 확인, 삭제를 이어서 연습할 수 있게 한다. */}
      <div class="stack" data-tour="s2-relation-search">
        <div class="field">
          <label for="s2-rel-q">상대 학생 찾기(이름)</label>
          <input id="s2-rel-q" class="input" value={q} onInput={(e) => setQ(e.currentTarget.value)} autocomplete="off" placeholder="이름을 적어 주세요" />
        </div>
        {hits.length ? (
          <ul class="stack" style={{ listStyle: 'none', padding: 0, gap: '4px' }} aria-label="찾은 학생">
            {hits.map((s) => (
              <li key={s.studentId}>
                <button type="button" class="btn btn--block" style={{ justifyContent: 'flex-start' }} disabled={locked || (!isGroup && members.length >= 1)} onClick={() => { setMembers([...members, s.studentId]); setQ(''); }}>
                  {L.studentFull(s.studentId)}{s.currentClassId !== pkg.currentClassId ? ' · 다른 반' : ''}
                </button>
              </li>
            ))}
          </ul>
        ) : q.trim() ? <p class="small muted">그 이름의 학생을 찾지 못했습니다.</p> : null}
        {members.length ? (
          <p class="row">
            <span class="muted">고른 학생</span>
            {members.map((id) => <button type="button" class="badge" key={id} title="눌러서 빼기" onClick={() => setMembers(members.filter((x) => x !== id))}>{L.studentFull(id)} ✕</button>)}
          </p>
        ) : null}
        <div class="field">
          <label for="s2-rel-reason">메모(사유) <span class="muted">선택 · {MAX_RELATION_REASON_LENGTH}자까지</span></label>
          <input id="s2-rel-reason" aria-describedby="s2-rel-hint" disabled={locked} class="input" maxLength={MAX_RELATION_REASON_LENGTH} value={reason} onInput={(e) => setReason(e.currentTarget.value)} />
          <p id="s2-rel-hint" class="field-hint">{reason.length}/{MAX_RELATION_REASON_LENGTH}자 · 편성 후 공동 입력 현황판에서 같은 학년 담임 전원과 담당자가 봅니다. 자세한 사건 내용은 적지 마세요.</p>
        </div>
        <div class="row">
          <button type="button" class="btn" disabled={!enough || locked} onClick={add}>관계 등록</button>
          {practice && <button type="button" class="btn" aria-haspopup="dialog" onClick={() => setShowBoard(true)}>학년 현황판 보기</button>}
        </div>
        {practice && showBoard && <PracticeBoard draft={draft} onClose={() => setShowBoard(false)} />}
        <h4>{selectedId ? '이 학생의 관계' : '등록한 관계'} {mine.length}건</h4>
        {mine.length ? (
          <ul class="stack s2-registered" style={{ listStyle: 'none', padding: 0 }}>
            {mine.map((r) => (
              <li key={r.relationId} class="dev-line">
                <span><strong>{RELATION_TYPES[r.relationType]?.label ?? r.relationType}</strong>: {r.studentIds.map(L.studentFull).join(' · ')}{r.relationReason ? ` — ${r.relationReason} (${r.shareReasonWithGrade ? '학년 공유' : '현황판 비공개'})` : ''}</span>
                <button type="button" class="btn btn--ghost" disabled={locked} onClick={() => actions.removeHomeroomRelation(rememberRemoval(r))}>지우기</button>
              </li>
            ))}
          </ul>
        ) : <p class="small muted">등록한 관계가 없습니다. 없으면 비워 두어도 됩니다.</p>}
      </div>
    </div>
  );
}

// 관계를 다시 등록하면 내부 번호가 바뀔 수 있으므로 입력 내용과 같은 관계의 개수를 비교한다.
function relationCounts(relations) {
  const counts = new Map();
  for (const { relationType, studentIds, relationReason, shareReasonWithGrade } of relations) {
    const key = JSON.stringify([relationType, studentIds, relationReason ?? '', !!shareReasonWithGrade]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function S2Homeroom({ state }) {
  const hr = state.homeroom;
  const practice = state.tutorial?.active && state.tutorial.track === 'homeroom' && !hr?.online;
  const [key, setKey] = useState('');
  const [bulk, setBulk] = useState(false);
  const [resume, setResume] = useState(false);
  const [removed, setRemoved] = useState(null);
  const [saving, setSaving] = useState(null);
  const [saved, setSaved] = useState(null);
  const detail = useRef(null);
  const previous = useRef(null);
  const index = hr?.pkg.ownStudents.findIndex(s => s.studentId === hr.selectedId) ?? -1;
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = index;
    if (!detail.current || index < 0) return;
    detail.current.scrollTop = 0;
    if (from == null || from < 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const motion = detail.current.animate([
      { transform: `translateY(${index > from ? 7 : -7}px)`, opacity: 0.76 },
      { transform: 'translateY(0)', opacity: 1 },
    ], { duration: 160, easing: 'ease-out' });
    return () => motion.cancel();
  }, [index]);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(null), 1800);
    return () => clearTimeout(timer);
  }, [saved]);
  useEffect(() => { setRemoved(null); }, [hr?.pkg]);
  useEffect(() => { if (hr?.savedNote) setRemoved(null); }, [hr?.savedNote]);
  // 등급은 학생별로, 관계는 추가·삭제한 건별로 센다. 화면에 다시 들어오면 저장 전 원본을 추측하지 않는다.
  const baseline = useRef(null);
  useLayoutEffect(() => {
    if (!hr?.dirty) baseline.current = hr ? {
      pkg: hr.pkg,
      grades: new Map(hr.draft.evaluations.map(e => [e.studentId, [e.reviewed, e.schoolLifeGrade]])),
      relations: relationCounts(hr.draft.relations),
    } : null;
  }, [hr?.pkg, hr?.dirty, hr?.savedNote]);
  const info = useMemo(() => {
    if (!hr) return null;
    const evalBy = new Map(hr.draft.evaluations.map((e) => [e.studentId, e]));
    const unreviewed = hr.draft.evaluations.filter((e) => !e.reviewed).map((e) => e.studentId);
    const dist = Object.fromEntries(GRADES_DESC.map((g) => [g, 0]));
    for (const e of hr.draft.evaluations) if (e.reviewed) dist[e.schoolLifeGrade] += 1;
    const relCount = new Map();
    for (const r of hr.draft.relations) for (const id of r.studentIds) relCount.set(id, (relCount.get(id) ?? 0) + 1);
    return { evalBy, unreviewed, dist, relCount };
  }, [hr?.draft, state.rev]);

  if (!hr) {
    return (
      <div class="page">
        <div class="page-head">
          <h1>우리 반 입력</h1>
          <p>파일로 참여할 때는 아래에서 우리 반 파일을 열고 학생의 등급과 관계를 입력한 뒤 제출 파일을 만들어 전달하세요.</p>
        </div>
        <OpenFile state={state} />
        <div class="empty" data-tour="s2-student-list">
          <strong>파일을 열면 여기에 우리 반 명단이 나옵니다.</strong>
          <span>처음에는 모든 학생이 '미검토'입니다. 한 명씩 눌러 등급을 정해 주세요.</span>
        </div>
      </div>
    );
  }

  const { pkg, draft } = hr;
  const L = pkgLookups(pkg);
  const total = pkg.ownStudents.length;
  const done = total - info.unreviewed.length;
  const firstUnreviewed = info.unreviewed[0] ?? null;
  const sel = hr.selectedId ? L.byId.get(hr.selectedId) : null;
  const selEval = sel ? info.evalBy.get(sel.studentId) : null;
  const submitted = draft.status === 'submitted';
  // 파일을 만드는(암호화하는) 동안에는 등급·관계 입력을 잠근다 — 내려받는 파일과 화면 내용이 어긋나지 않게.
  const locked = !!state.busy || !!hr.online?.locked;
  const selectAt = i => {
    const student = pkg.ownStudents[i];
    if (student) actions.selectHomeroomStudent(student.studentId);
  };
  const save = async submit => {
    setSaving(submit);
    setSaved(null);
    try {
      const result = await actions.exportHomeroom(key, { submit });
      if (result.ok && result.unchanged) setSaved({ submit });
    } finally { setSaving(null); }
  };
  const goToSave = submit => {
    const section = document.getElementById('s2-finish').closest('section');
    const target = submit ? section : section.querySelector('input');
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center' });
  };
  const base = baseline.current;
  let changes = 0;
  if (hr.dirty && base?.pkg === pkg) {
    for (const e of draft.evaluations) {
      const before = base.grades.get(e.studentId);
      if (before?.[0] !== e.reviewed || before?.[1] !== e.schoolLifeGrade) changes++;
    }
    const current = relationCounts(draft.relations);
    for (const key of new Set([...base.relations.keys(), ...current.keys()])) {
      changes += Math.abs((base.relations.get(key) ?? 0) - (current.get(key) ?? 0));
    }
  }
  const listRef = () => document.querySelector('[data-tour="s2-student-list"] tr.is-selected .rowbtn')?.focus();

  return (
    <div class="page">
      <div class="page-head">
        <h1>{pkg.classLabel} 입력</h1>
        {practice && <p>교우관계에서 메모를 적고 ‘관계 등록’을 누른 뒤 ‘학년 현황판 보기’로 확인해 보세요.</p>}
        <p>학생을 선택해 등급과 관계를 입력하세요. 검토한 학생 <strong>{done}/{total}명</strong> · 등록한 관계 {draft.relations.length}건 · 입력 버전 v{draft.submissionVersion}{submitted ? (hr.online ? ' (검토 완료)' : ' (제출 파일을 만든 상태)') : ''}</p>
      </div>
      <progress class="completion" aria-label="우리 반 검토 진행률" max={total || 1} value={done} />
      {hr.savedNote ? <Banner kind="ok"><p>{hr.savedNote.submit ? '제출 파일' : '임시 저장 파일'} <strong>{hr.savedNote.fileName}</strong> 을(를) 내려받았습니다.{hr.savedNote.submit ? ' 이 파일을 담당 선생님께 전달하면 끝입니다. 고칠 것이 생기면 여기에서 고치고 다시 제출 파일을 만들면 됩니다(새 버전이 됩니다).' : ''}</p></Banner> : null}
      {!hr.online && hr.dirty && !hr.savedNote ? (
        <>
          <Banner kind="warn"><p>아직 파일로 저장하지 않은 입력이 있습니다. 창을 닫기 전에 [임시 저장]이나 [제출 파일 만들기]를 눌러 주세요.</p></Banner>
          <UnsavedSaveBar live={false} message={changes ? `저장하지 않은 입력 ${changes}건` : '저장하지 않은 입력이 있습니다'}
            secondaryLabel="임시 저장으로 이동" onSecondary={() => goToSave(false)}
            primaryLabel="제출 준비로 이동" onPrimary={() => goToSave(true)} />
        </>
      ) : !hr.online && saved && hr.savedNote ? <UnsavedSaveBar saved message={saved.submit ? '제출 파일을 만들었습니다' : '임시 저장했습니다'} /> : null}
      {removed && removed.pkg === pkg && !locked && (
        <UndoToast key={removed.at} message="관계를 지웠습니다" durationMs={5000}
          onUndo={() => actions.addHomeroomRelation(removed.relation)} onClose={() => setRemoved(null)} />
      )}

      <div class="split">
        <div class="stack-lg">
          <section class="section" aria-labelledby="s2-list">
            <div class="section-head">
              <h2 id="s2-list">우리 반 명단</h2>
              <div class="row" data-tour="s2-class-distribution" aria-label="지금까지 입력한 등급 분포">
                {GRADES_DESC.map((g) => <span key={g} class={`grade ${GRADE_META[g].cls}`} title={`${GRADE_META[g].num} ${GRADE_META[g].name} ${info.dist[g]}명`}>{GRADE_META[g].num} · {info.dist[g]}명</span>)}
                <span class="grade g-un">미검토 · {info.unreviewed.length}명</span>
              </div>
            </div>
            <div class="table-wrap" data-tour="s2-student-list">
              <table class="table">
                <caption class="sr-only">{pkg.classLabel} 학생 명단과 입력 상태</caption>
                <thead><tr><th scope="col" class="num">번호</th><th scope="col">이름</th><th scope="col">성별</th><th scope="col">등급</th><th scope="col" class="num">관계</th></tr></thead>
                <tbody>
                  {pkg.ownStudents.map((s, i) => {
                    const e = info.evalBy.get(s.studentId);
                    const selected = s.studentId === hr.selectedId;
                    return (
                      <tr key={s.studentId} class={`is-clickable${selected ? ' is-selected' : ''}`} onClick={() => actions.selectHomeroomStudent(s.studentId)}>
                        <td class="num">{s.currentNumber}</td>
                        <td>
                          <button type="button" class="rowbtn" onKeyDown={event => {
                            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                            event.preventDefault();
                            const next = i + (event.key === 'ArrowUp' ? -1 : 1);
                            selectAt(next);
                            event.currentTarget.closest('tbody').querySelectorAll('.rowbtn')[next]?.focus();
                          }} aria-current={selected ? 'true' : undefined} data-tour={s.studentId === firstUnreviewed ? 's2-first-unreviewed' : undefined}>
                            {s.name}
                          </button>
                        </td>
                        <td>{genderText(s.gender)}</td>
                        <td><GradeToken grade={e?.schoolLifeGrade ?? 0} reviewed={!!e?.reviewed} withName /></td>
                        <td class="num">{info.relCount.get(s.studentId) ?? 0}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section class="panel" tabIndex={-1} aria-labelledby="s2-finish">
            <h2 id="s2-finish">저장과 제출</h2>
            {info.unreviewed.length ? (
              <Banner kind="warn">
                <p>아직 검토하지 않은 학생이 {info.unreviewed.length}명 있습니다(검토 전 0은 확정 0이 아닙니다). 모두 검토해야 제출할 수 있습니다.</p>
                <div class="row">
                  <button type="button" class="btn" onClick={() => actions.selectHomeroomStudent(firstUnreviewed)}>첫 미검토 학생으로 가기</button>
                  <button type="button" class="btn" data-tour="s2-bulk-confirm" disabled={locked} onClick={() => setBulk(true)}>남은 {info.unreviewed.length}명을 모두 0(일반)으로 확인</button>
                </div>
              </Banner>
            ) : <Banner kind="ok"><p>모든 학생을 검토했습니다.{!hr.online && ' 제출 파일을 만들 수 있습니다.'}</p></Banner>}
            {hr.online ? <>
              <p>등급과 관계를 고치면 {hr.online.cloud ? '연습용 구글 드라이브' : '담당자 PC'}에 자동으로 저장됩니다. 검토 완료 후에도 고칠 수 있으며, 학생 배정은 그대로 유지됩니다.</p>
              <button type="button" class="btn btn--primary btn--lg" disabled={locked || submitted || hr.dirty || hr.online.sending || !!info.unreviewed.length} onClick={submitClass}>
                {submitted ? '검토 완료됨' : '검토 완료 · 담당자에게 제출'}
              </button>
            </> : <>
            <SecretField label="파일 비밀번호(담당 선생님께 받은 우리 반 비밀번호)" value={key} onInput={setKey} hint="담당 선생님이 이 비밀번호로 제출 파일을 엽니다. 받은 비밀번호를 그대로 써 주세요." narrow />
            <div class="row">
              <ActionButton loading={saving === false} done={saved?.submit === false} class="btn" disabled={key.length < 8 || !!state.busy} onClick={() => save(false)}>임시 저장(파일로 내려받기)</ActionButton>
              <ActionButton loading={saving === true} done={saved?.submit === true} class="btn btn--primary btn--lg" data-tour="s2-btn-submit" disabled={info.unreviewed.length > 0 || key.length < 8 || !!state.busy} onClick={() => save(true)}>검토 완료 — 제출 파일 만들기</ActionButton>
            </div>
            <div class="row">
              <button type="button" class="btn btn--ghost" aria-expanded={resume} onClick={() => setResume(!resume)}>전에 저장한 파일 이어서 열기</button>
            </div>
            {resume ? <OpenFile state={state} /> : null}
            </>}
          </section>
        </div>

        <aside ref={detail} class="panel split-side student-detail" aria-label="고른 학생 입력">
          <div class="row student-pager">
            <button type="button" class="btn" disabled={index <= 0} onClick={() => selectAt(index - 1)}>◀ 이전</button>
            <strong aria-live="polite">{index + 1} / {total}</strong>
            <button type="button" class="btn" disabled={index >= total - 1} onClick={() => selectAt(index + 1)}>다음 ▶</button>
          </div>
          {sel ? (
            <>
              <div class="row">
                <h2>{sel.currentNumber}번 {sel.name}</h2>
                <span class="muted">{genderText(sel.gender)}</span>
                <span class="row-end"><GradeToken grade={selEval.schoolLifeGrade} reviewed={selEval.reviewed} /></span>
              </div>
              <h3 id="s2-grade-h">학교생활 종합 등급</h3>
              <GradeSlider
                value={selEval.schoolLifeGrade} reviewed={selEval.reviewed} studentName={sel.name}
                onChange={(g) => actions.setGrade(sel.studentId, g)}
                onConfirm={() => actions.confirmGrade(sel.studentId, { advance: true })}
                onEscape={listRef} disabled={locked}
              />
              <div class="row">
                <button type="button" class="btn btn--primary" disabled={locked} onClick={() => actions.confirmGrade(sel.studentId, { advance: true })}>이 등급으로 확인 · 다음 학생</button>
                {selEval.reviewed ? <button type="button" class="btn btn--ghost" disabled={locked} onClick={() => actions.unreviewGrade(sel.studentId)}>미검토로 되돌리기</button> : null}
              </div>
              <RelationPanel hr={hr} L={L} selectedId={sel.studentId} key={sel.studentId} locked={locked}
                practice={practice}
                rememberRemoval={(relation) => {
                  setRemoved({ pkg, at: Date.now(), relation });
                  return relation.relationId;
                }} />
            </>
          ) : (
            <div class="empty">
              <strong>학생을 골라 주세요.</strong>
              <span>왼쪽 명단에서 학생을 누르면 여기에서 등급과 관계를 입력합니다.</span>
            </div>
          )}
        </aside>
      </div>

      {bulk ? (
        <ConfirmModal
          title={`남은 ${info.unreviewed.length}명을 0(일반)으로 확인할까요?`} confirmLabel="모두 0(일반)으로 확인"
          onConfirm={() => { if (!locked) actions.confirmAllUnreviewed(); setBulk(false); }} onCancel={() => setBulk(false)}
        >
          <p>아직 보지 않은 학생을 모두 "일반(0)으로 확인했다"고 표시합니다. 정말 한 명씩 살펴볼 필요가 없는지 확인해 주세요.</p>
          <p class="muted">{info.unreviewed.slice(0, 12).map(L.student).join(', ')}{info.unreviewed.length > 12 ? ` 외 ${info.unreviewed.length - 12}명` : ''}</p>
        </ConfirmModal>
      ) : null}
    </div>
  );
}
