// StudentPanel.jsx — 입력 표 오른쪽 "학생 상세" 패널: 고른 학생 한 명의 등급·교우관계·메모를 한곳에서.
// 표의 칸과 같은 자료(Firestore 필드 하나)를 고친다. 등급은 누르는 즉시 저장.
// 메모는 치는 동안 표의 메모 칸을 잠시 읽기 전용으로 두고(동시 덮어쓰기 방지), 잠깐 멈추거나 벗어나거나 다른 학생으로 옮기면 저장한다(유실 없음).
// 고치는 사이 다른 선생님이 같은 메모를 바꾸면 자동 저장을 멈추고, 교사가 [내 글로 저장]·[바뀐 내용으로] 중 하나를 고를 때까지 쓰지 않는다.
import { useEffect, useRef, useState } from 'preact/hooks';
import { friendlyError } from '../../collab/backend.mjs';
import { FIELDS, GRADE_VALUES, LIMITS, MARKS, parseCell } from '../../collab/cells.mjs';
import { ConfirmModal, GRADE_META, fmtTime } from '../components/common.jsx';
import { RelationEditor } from './RelationEditor.jsx';
import { seatText, studentLabel } from './shared.jsx';

const GRADES_LTR = [...GRADE_VALUES].sort((a, b) => a - b); // −4 … +3
const NOTE_SAVE_MS = 1500;
const fieldName = (k) => (k === 'create' ? '처음 만듦' : [...FIELDS, ...MARKS].find((f) => f.key === k)?.label ?? k);
const toMs = (t) => (t instanceof Date ? t.getTime() : t?.toMillis?.() ?? (Number.isFinite(t) ? t : null));
const isInt = (v) => Number.isInteger(v);

/** 고른 학생이 없을 때: 무엇을 하면 되는지 + 단축키. */
function EmptyPanel() {
  return (
    <div class="student-panel is-empty">
      <p class="sp-empty-title">표에서 학생을 고르세요</p>
      <p class="small muted">학생 줄을 누르거나 칸에 들어가면 그 학생의 등급·교우관계·메모를 여기에서 한 번에 고칠 수 있습니다.</p>
      <dl class="sp-keys">
        <div><dt><kbd>Enter</kbd></dt><dd>저장하고 아래 줄로</dd></div>
        <div><dt><kbd>Shift</kbd>+<kbd>Enter</kbd></dt><dd>저장하고 위 줄로</dd></div>
        <div><dt><kbd>↑</kbd> <kbd>↓</kbd></dt><dd>위아래 줄 같은 칸으로(등급·성별 칸도)</dd></div>
        <div><dt><kbd>Alt</kbd>+<kbd>↓</kbd></dt><dd>등급·성별 목록 펼치기</dd></div>
        <div><dt><kbd>Ctrl</kbd>+<kbd>Enter</kbd></dt><dd>이 패널 열기</dd></div>
        <div><dt><kbd>Esc</kbd></dt><dd>고치던 글자 취소 · 패널 닫기</dd></div>
      </dl>
    </div>
  );
}

/** 메모(500자). 학생마다 key 를 달아 쓰므로, 학생이 바뀌거나 패널이 닫히면 치던 글을 그 학생에게 저장하고 끝난다(충돌 알림이 떠 있으면 저장하지 않음). */
function NoteEditor({ backend, student, me, who, onNoteEditing, onUnsaved }) {
  const id = student.id;
  const server = student.note ?? '';
  const [draft, setDraft] = useState(null); // null = 고치는 중 아님
  const [state, setState] = useState('idle'); // idle | saving | saved | error
  const [err, setErr] = useState('');
  const [remote, setRemote] = useState(null); // { by, text } 고치는 사이 다른 선생님이 바꾼 내용
  const [showRemote, setShowRemote] = useState(false);
  const draftRef = useRef(null);
  const remoteRef = useRef(null); // 충돌 알림이 떠 있는가(떠 있으면 어떤 경우에도 자동 저장하지 않는다)
  const baseRef = useRef(server); // 고치기 시작할 때의 서버 값
  const sentRef = useRef(null); // 마지막으로 보낸 값
  const timer = useRef(null);
  const live = useRef({ backend, onNoteEditing, onUnsaved });
  live.current = { backend, onNoteEditing, onUnsaved };
  const serverRef = useRef(server);
  serverRef.current = server;
  draftRef.current = draft;
  remoteRef.current = remote;

  const dirty = draft !== null && draft !== server;
  useEffect(() => { onNoteEditing?.(draft !== null ? id : null); }, [draft !== null]);
  // 아직 서버에 닿지 않은 메모(멈추기 전·저장 실패·충돌 대기)가 있으면 위에 알려 창 닫기·로그아웃 전에 묻게 한다
  // 저장할 때 끝 공백을 떼므로(parseCell) 그렇게 고친 값으로 견준다. 그래야 끝에 빈칸·줄바꿈이 있어도 저장 뒤 "저장 안 됨"으로 남지 않는다.
  const parsedDraft = draft !== null ? parseCell('note', draft) : null;
  const unsaved = (draft !== null && (parsedDraft.ok ? parsedDraft.value : draft) !== server) || state === 'saving' || state === 'error' || !!remote;
  useEffect(() => { onUnsaved?.(unsaved, !!remote); }, [unsaved, !!remote]);

  const clearRemote = () => { remoteRef.current = null; setRemote(null); setShowRemote(false); };
  const send = (text) => {
    if (text === null || text === undefined) return; // 보낼 내 글이 없다(빈 글로 덮어쓰지 않음)
    const p = parseCell('note', text);
    if (!p.ok) { setState('error'); setErr(p.message); return; }
    clearTimeout(timer.current);
    sentRef.current = p.value;
    setState('saving'); setErr(''); clearRemote();
    live.current.backend.updateCell(id, 'note', p.value)
      .then(() => { if (sentRef.current === p.value) setState('saved'); })
      .catch((e) => { setState('error'); setErr(friendlyError(e)); });
  };
  /** 자동 저장(멈춤·벗어남·Esc·Ctrl+Enter). 충돌 알림이 떠 있으면 아무것도 쓰지 않는다. */
  const saveNow = () => {
    clearTimeout(timer.current);
    if (remoteRef.current) return;
    const d = draftRef.current;
    if (d === null) return;
    if (d === serverRef.current) { setDraft(null); return; }
    send(d);
  };

  // 서버 값이 바뀌었을 때: 내 글과 같아졌으면 고치기 끝(충돌 알림도 함께 내림), 남이 바꿨으면 알림(자동 저장은 멈춤)
  useEffect(() => {
    if (draftRef.current === null) { baseRef.current = server; return; }
    if (server === draftRef.current) {
      clearTimeout(timer.current);
      draftRef.current = null;
      setDraft(null); clearRemote(); baseRef.current = server;
      setState((st) => (st === 'error' ? 'idle' : st)); setErr('');
      return;
    }
    if (server !== baseRef.current && server !== sentRef.current && student.updatedBy && student.updatedBy !== me) {
      clearTimeout(timer.current);
      const r = { by: student.updatedBy, text: server };
      remoteRef.current = r;
      setRemote(r);
    }
  }, [server]);

  // 패널이 바뀌거나 닫힐 때: 치던 글이 남아 있으면 그 학생에게 저장(유실 0건).
  // 단, 다른 선생님의 수정과 부딪힌 상태면 남의 메모를 덮어쓰지 않는다(직접 [내 글로 저장]을 눌러야 저장).
  useEffect(() => () => {
    clearTimeout(timer.current);
    const d = draftRef.current;
    if (!remoteRef.current && d !== null && d !== sentRef.current) {
      const p = parseCell('note', d);
      if (p.ok && p.value !== baseRef.current) live.current.backend.updateCell(id, 'note', p.value).catch(() => { /* 저장 상태 줄에 이유가 뜬다 */ });
    }
    live.current.onNoteEditing?.(null);
    live.current.onUnsaved?.(false, false);
  }, []);

  const onInput = (e) => {
    const v = e.currentTarget.value;
    if (draftRef.current === null) baseRef.current = server;
    draftRef.current = v;
    setDraft(v); setState('idle'); setErr('');
    clearTimeout(timer.current);
    if (!remoteRef.current) timer.current = setTimeout(saveNow, NOTE_SAVE_MS);
  };

  const shown = draft !== null ? draft : server;
  const len = [...shown].length;
  const noteId = `sp-note-${id}`;
  return (
    <section class="sp-section sp-note" aria-labelledby={`${noteId}-h`}>
      <div class="sp-section-head">
        <h3 id={`${noteId}-h`} class="sp-section-title"><label for={noteId}>메모</label></h3>
        <span class={`sp-count${len > LIMITS.noteMax ? ' is-over' : ''}`} aria-live="off">{len}/{LIMITS.noteMax}</span>
      </div>
      <textarea id={noteId} class="textarea sp-textarea" rows={4} value={shown} maxLength={LIMITS.noteMax}
        placeholder="담임만 보는 짧은 메모(예: 지도 시 정서적 지원 필요)"
        aria-describedby={`${noteId}-state`}
        onInput={onInput}
        onBlur={saveNow}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); saveNow(); e.currentTarget.blur(); }
          else if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); saveNow(); }
        }} />
      {remote ? (
        <div class="sp-remote" role="alert">
          <p>{who(remote.by)} 선생님이 방금 이 메모를 바꿨습니다. 내 글은 아직 저장하지 않았습니다.</p>
          <div class="row">
            <button type="button" class="btn sp-mini" aria-expanded={showRemote} onClick={() => setShowRemote(!showRemote)}>바뀐 내용 보기</button>
            <button type="button" class="btn sp-mini" disabled={draft === null} onClick={() => { if (draftRef.current !== null) send(draftRef.current); }}>내 글로 저장</button>
            <button type="button" class="btn btn--ghost sp-mini" onClick={() => { clearTimeout(timer.current); draftRef.current = null; setDraft(null); clearRemote(); setState('idle'); }}>바뀐 내용으로</button>
          </div>
          {showRemote ? <p class="sp-remote-text">{remote.text || '(빈 메모)'}</p> : null}
        </div>
      ) : null}
      <p class={`sp-save is-${state}`} id={`${noteId}-state`} role="status" aria-live="polite">
        {state === 'saving' ? '저장 중…'
          : state === 'saved' ? '저장됨'
            : state === 'error' ? (
              <>
                <span>저장 실패{err ? ` · ${err}` : ''}</span>
                <button type="button" class="btn btn--ghost sp-mini" onClick={() => send(draftRef.current ?? sentRef.current)}>다시 시도</button>
              </>
            ) : remote ? '저장 멈춤 · 위에서 어느 글을 남길지 골라 주세요'
              : dirty ? '고치는 중 · 잠시 멈추면 저장합니다' : ''}
      </p>
    </section>
  );
}

/**
 * @param student 고른 학생(없으면 안내 화면)
 * @param relFocusTrigger 표의 관계 칸 단추를 누를 때마다 바뀜 → 관계 넣기 펼치고 찾기 칸 초점
 * @param onNoteEditing(id|null) 메모를 고치는 중인 학생(표의 메모 칸을 잠시 읽기 전용으로)
 * @param onPendingRel(bool) 학생을 골라 놓고 아직 넣지 않았는가
 * @param onNoteUnsaved(unsaved, conflict) 아직 서버에 닿지 않은 메모가 있는가 · 다른 선생님 수정과 부딪혀 저장을 멈췄는가
 * @param onClose Esc(다른 데서 쓰지 않은 Esc)·닫기
 */
export function StudentPanel({
  backend, student, rows, byId, relations, selfRels = [], me, isOwner, who, classCount, offline = false,
  relFocusTrigger = 0, onNoteEditing, onPendingRel, onNoteUnsaved, onClose, onDeleted, dupNames,
}) {
  const [gradeErr, setGradeErr] = useState('');
  const [markErr, setMarkErr] = useState('');
  const [removing, setRemoving] = useState(false);
  useEffect(() => { setGradeErr(''); setMarkErr(''); setRemoving(false); }, [student?.id]);
  if (!student) return <EmptyPanel />;

  const g = student.grade;
  const has = g !== null && g !== undefined && GRADE_META[g];
  const fixed = selfRels.find((r) => r.type === 'fixed' && isInt(r.classNo));
  const dup = dupNames?.has(String(student.name ?? '').replace(/\s+/g, ''));
  const setGrade = (v) => {
    if (v === (has ? g : null)) return;
    setGradeErr('');
    backend.updateCell(student.id, 'grade', v).catch((e) => setGradeErr(friendlyError(e)));
  };
  const setMark = (key, on) => {
    setMarkErr('');
    backend.updateCell(student.id, key, on).catch((e) => setMarkErr(friendlyError(e)));
  };
  const lastAt = toMs(student.updatedAt);

  return (
    <div class="student-panel"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || document.querySelector('.modal-backdrop')) return;
        e.preventDefault(); onClose?.();
      }}>
      <div class="sp-head">
        <p class="sp-name">{student.name || '(이름 없음)'}</p>
        <p class="sp-sub">
          이전 {seatText(student)}{student.gender ? ` · ${student.gender}` : ''}
          {dup ? <span class="sp-dup" title="같은 이름의 학생이 더 있습니다"> · 동명이인</span> : null}
        </p>
        {isInt(student.newClass) || fixed ? (
          <div class="sp-badges">
            {isInt(student.newClass) ? <span class="sp-badge">새 {student.newClass}반</span> : null}
            {fixed ? <span class="sp-badge is-fixed">새 {fixed.classNo}반 고정</span> : null}
          </div>
        ) : null}
        <div class="sp-marks" role="group" aria-label="학생 표시">
          {MARKS.map(({ key, label }) => (
            <label class="check" key={key}>
              <input type="checkbox" checked={student[key] === true} data-testid={`mark-${key}`} onChange={(e) => setMark(key, e.currentTarget.checked)} />
              <span>{label}</span>
            </label>
          ))}
        </div>
        {markErr ? <p class="field-error" role="alert">{markErr}</p> : null}
      </div>

      <section class="sp-section" aria-labelledby={`sp-grade-${student.id}`}>
        <div class="sp-section-head">
          <h3 id={`sp-grade-${student.id}`} class="sp-section-title">학교생활 등급</h3>
        </div>
        <div class="sp-grades" role="group" aria-label="학교생활 등급">
          {GRADES_LTR.map((v) => {
            const m = GRADE_META[v];
            const on = has && g === v;
            return (
              <button key={v} type="button" class={`sp-grade ${m.cls}`} aria-pressed={on} aria-label={`${m.num} ${m.name}`} title={`${m.num} ${m.name}`}
                onClick={() => setGrade(v)}>{m.num}</button>
            );
          })}
          <button type="button" class="sp-grade g-un sp-grade-unseen" aria-pressed={!has} onClick={() => setGrade(null)}>아직 안 봄</button>
        </div>
        <p class="sp-grade-desc">
          {has
            ? <><strong class={`sp-grade-name ${GRADE_META[g].cls}`}>{GRADE_META[g].sym} {GRADE_META[g].num} {GRADE_META[g].name}</strong> {GRADE_META[g].desc}</>
            : <><strong>아직 안 봄</strong> 등급을 아직 넣지 않았습니다. 확인한 '0 일반'과는 다릅니다.</>}
        </p>
        {gradeErr ? <p class="field-error" role="alert">{gradeErr}</p> : null}
      </section>

      <RelationEditor key={`rel-${student.id}`} backend={backend} student={student} rows={rows} byId={byId} relations={relations} selfRels={selfRels} me={me} isOwner={isOwner}
        classCount={classCount} who={who} relFocusTrigger={relFocusTrigger} onPendingChange={onPendingRel} />

      <NoteEditor key={`note-${student.id}`} backend={backend} student={student} me={me} who={who} onNoteEditing={onNoteEditing} onUnsaved={onNoteUnsaved} />

      <div class="sp-foot">
        {student.updatedBy ? (
          <p class="small muted">마지막 수정: {who(student.updatedBy)} · {fieldName(student.updatedField)}{lastAt ? ` · ${fmtTime(lastAt)}` : ''}</p>
        ) : null}
        {isOwner ? (
          <button type="button" class="btn btn--ghost sp-del" disabled={offline}
            aria-label={`${student.name || '이름 없는 학생'} 행 삭제`} onClick={() => setRemoving(true)}>이 학생 행 삭제</button>
        ) : null}
      </div>

      {removing ? (
        <ConfirmModal title="이 학생 행을 지울까요?" danger confirmLabel="지우기" onCancel={() => setRemoving(false)}
          onConfirm={() => { const id = student.id; setRemoving(false); backend.deleteStudent(id).catch(() => {}); onDeleted?.(id); }}>
          <p>{studentLabel(student)} 학생이 모든 선생님 화면에서 사라집니다. 이 학생이 든 관계도 함께 지워집니다.</p>
        </ConfirmModal>
      ) : null}
    </div>
  );
}
