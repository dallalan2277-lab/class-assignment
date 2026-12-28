// RelationEditor.jsx — 오른쪽 상세 패널의 "교우관계" 칸(세로 배치).
// 이미 있는 관계 목록·지우기(만든 사람·담당자) / 새 관계 넣기(종류 → 상대 찾기 → 메모) / 새 반 고정.
// 그룹 대 그룹은 이 학생 그룹과 상대 그룹을 따로 고른다(같은 찾기 칸을 두 번 쓴다).
// 관계는 양쪽 학생 모두에 보인다. 모양 검사는 cells.relationProblem(보안 규칙과 같은 기준).
// Esc: 찾기 칸에 글자가 있으면 글자만 지우고, 아니면 위(상세 패널)로 넘겨 패널을 닫게 한다.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { friendlyError } from '../../collab/backend.mjs';
import {
  GROUP_SEPARATE, RELATION_LABELS, RELATION_LIMITS, compareStudents, nameKey, relationConflict, relationMates, relationProblem,
} from '../../collab/cells.mjs';
import { SlidingSeg } from '../components/common.jsx';
import { studentLabel } from './shared.jsx';

const KINDS = ['must_separate', 'must_together', 'prefer_separate', 'prefer_together', 'couple', GROUP_SEPARATE];
const MAX_SHOWN = 8;
/** 종류마다 고를 수 있는 상대 학생 수(이 학생은 빼고) */
const maxOthers = (type) => (type === GROUP_SEPARATE ? RELATION_LIMITS.groupMax : type.startsWith('must_') ? RELATION_LIMITS.mustMax - 1 : 1);

/** 이름 일부(띄어쓰기·대소문자 무시), 또는 "2-15"·"2반 15번"처럼 이전 반-번호. "2-"·"2반"은 그 반 학생 전부(앞 8명). */
export function findCandidates(q, rows, exclude) {
  const t = String(q ?? '').trim();
  if (!t) return [];
  const seat = /^(\d{1,2})\s*(?:-|반|\s)\s*(\d{1,2})\s*번?$/.exec(t);
  const cls = /^(\d{1,2})\s*(?:-|반)?$/.exec(t);
  let list;
  if (seat) list = rows.filter((s) => s.prevClass === Number(seat[1]) && s.number === Number(seat[2]));
  else if (cls) list = rows.filter((s) => s.prevClass === Number(cls[1]));
  else list = rows.filter((s) => nameKey(s.name).includes(nameKey(t)));
  return list.filter((s) => !exclude.has(s.id)).sort(compareStudents);
}

/**
 * 학생 고르기 칸: 고른 학생 목록 + 이름·이전 반-번호로 찾기.
 * ↑↓ 옮기기 · Enter 고르기 · Esc 글자 지우기 · 빈 칸에서 Backspace 맨 뒤 학생 빼기.
 * @param self 늘 들어 있어 뺄 수 없는 학생(그룹 대 그룹의 '이 학생 그룹')
 * @param max 고를 수 있는 학생 수. 1이면 새로 고른 학생으로 바꾸고, 여러 명이면 다 찼을 때 찾기 칸을 잠근다
 * @param onEnter 찾기 칸이 빈 채 Enter
 * @param onFull 마지막 한 명을 골라 찾기 칸이 잠길 때(잠긴 칸에서는 초점이 사라지므로 다음 자리로 옮긴다)
 */
function StudentPicker({ id, label, listLabel, testid, describedBy, inputRef, rows, exclude, nameOf, isDup, self, picked, setPicked, max, q, setQ, onPick, onEnter, onFull }) {
  const [active, setActive] = useState(0);
  const boxRef = useRef(null);
  const multi = max > 1;
  const all = useMemo(() => findCandidates(q, rows, exclude), [q, rows, exclude]);
  const cands = all.slice(0, MAX_SHOWN);
  const listOpen = q.trim() !== '';
  const dupPicked = picked.filter(isDup);

  // 고른 학생이 늘거나 목록이 펼쳐져도 찾기 칸과 목록이 패널 아래로 숨지 않게 따라간다
  useEffect(() => {
    if (document.activeElement === inputRef.current) boxRef.current?.scrollIntoView({ block: 'nearest' });
  }, [picked.length, cands.length, listOpen]);

  const pick = (s) => {
    if (!s) return;
    setPicked((p) => (multi ? (p.length >= max ? p : [...p, s.id]) : [s.id]));
    setQ(''); setActive(0); onPick();
    if (multi && picked.length + 1 >= max) onFull(); else inputRef.current?.focus();
  };
  const unpick = (sid) => setPicked((p) => p.filter((x) => x !== sid));
  const onSearchKey = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, Math.max(cands.length - 1, 0))); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (listOpen) pick(cands[active] ?? cands[0]); else onEnter(); }
    else if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ(''); setActive(0); }
    else if (e.key === 'Backspace' && !q && picked.length) setPicked((p) => p.slice(0, -1));
  };

  return (
    <div class="field">
      <label for={`${id}-q`}>{label}</label>
      {self || picked.length ? (
        <ul class="rel-picked" aria-label={listLabel}>
          {self ? <li class="name-chip row is-self"><span>{nameOf(self)}</span><span class="muted">이 학생</span></li> : null}
          {picked.map((sid) => (
            <li key={sid} class="name-chip row">
              <span>{nameOf(sid)}</span>
              <button type="button" class="btn btn--ghost rel-unpick" onClick={() => unpick(sid)} aria-label={`${nameOf(sid)} 빼기`}>빼기</button>
            </li>
          ))}
        </ul>
      ) : null}
      <div class="rel-search" ref={boxRef}>
        <input id={`${id}-q`} ref={inputRef} class="input" value={q} autocomplete="off" placeholder="이름 일부 또는 2-15(이전 반-번호)"
          role="combobox" aria-expanded={listOpen} aria-controls={`${id}-list`} aria-autocomplete="list" aria-describedby={describedBy}
          aria-activedescendant={listOpen && cands[active] ? `${id}-opt-${cands[active].id}` : undefined}
          disabled={multi && picked.length >= max}
          onInput={(e) => { setQ(e.currentTarget.value); setActive(0); }} onKeyDown={onSearchKey} data-testid={testid} />
        {listOpen ? (
          <ul class="rel-cands" id={`${id}-list`} role="listbox" aria-label="찾은 학생">
            {cands.length ? cands.map((s, i) => (
              <li key={s.id} id={`${id}-opt-${s.id}`} role="option" aria-selected={i === active} class={i === active ? 'is-active' : undefined}
                onMouseDown={(e) => e.preventDefault()} onClick={() => pick(s)}>{studentLabel(s)}</li>
            )) : <li class="muted" role="option" aria-disabled="true" aria-selected="false">찾는 학생이 없습니다.</li>}
            {all.length > cands.length ? <li class="small muted" aria-hidden="true">… {all.length - cands.length}명 더(더 자세히 적어 주세요)</li> : null}
          </ul>
        ) : null}
      </div>
      {dupPicked.length ? (
        <p class="small rel-dup" role="status">같은 이름의 학생이 더 있습니다. 이전 반·번호({dupPicked.map(nameOf).join(', ')})가 맞는지 확인해 주세요.</p>
      ) : null}
    </div>
  );
}

/**
 * @param relations 전체 관계(그룹 대 그룹은 이 학생이 들지 않은 관계와도 부딪칠 수 있다) · selfRels 이 학생이 든 관계
 * @param relFocusTrigger 바뀔 때마다(표의 관계 칸 단추를 누를 때) 새 관계 넣기를 펼치고 찾기 칸에 초점
 * @param onPendingChange(bool) 학생을 골라 놓고 아직 넣지 않았는가(다른 학생으로 옮기기 전 확인용)
 */
export function RelationEditor({ backend, student, rows, byId, relations, selfRels, me, isOwner, classCount, who, relFocusTrigger = 0, onPendingChange }) {
  const self = student.id;
  const nameOf = (id) => (byId.get(id) ? studentLabel(byId.get(id)) : '(지워진 학생)');
  const [type, setType] = useState('must_separate');
  const [picked, setPicked] = useState([]); // 상대 학생(그룹 대 그룹이면 상대 그룹)
  const [q, setQ] = useState('');
  const [mates, setMates] = useState([]); // 그룹 대 그룹에서 이 학생과 같은 그룹
  const [mateQ, setMateQ] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState(null); // { kind:'error'|'ok', text }
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(relFocusTrigger > 0);
  const searchRef = useRef(null);
  const mateRef = useRef(null);
  const addRef = useRef(null);
  const ids = `rel-${self}`;
  const isGroup = type === GROUP_SEPARATE;
  const max = maxOthers(type);
  // 종류를 바꿔도 고른 학생을 버리지 않고, 지금 종류에서 쓰는 만큼만 보이고 넣는다(종류를 잘못 눌렀다 돌아와도 그대로)
  const facing = picked.slice(0, max);
  const ours = isGroup ? mates : [];
  const pending = facing.length + ours.length > 0;
  /** 넣기 판의 첫 칸에 초점. 다 골라 잠긴 칸은 건너뛴다. */
  const focusForm = () => (isGroup ? [mateRef, searchRef, addRef] : [searchRef, addRef])
    .find((r) => r.current && !r.current.disabled)?.current.focus();

  // 관계 칸 단추로 들어오면: 넣기 판을 펼치고 찾기 칸에 초점
  useEffect(() => {
    if (!relFocusTrigger) return undefined;
    setFormOpen(true);
    const t = setTimeout(focusForm, 0);
    return () => clearTimeout(t);
  }, [relFocusTrigger]);
  useEffect(() => { onPendingChange?.(pending); }, [pending]);
  useEffect(() => () => onPendingChange?.(false), []);

  const nameCount = useMemo(() => {
    const m = new Map();
    for (const s of rows) { const k = nameKey(s.name); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
    return m;
  }, [rows]);

  const isDup = (id) => (nameCount.get(nameKey(byId.get(id)?.name)) ?? 0) > 1;
  const exclude = useMemo(() => new Set([self, ...ours, ...facing]), [self, mates, picked, type]);
  const others = selfRels.filter((r) => r.type !== 'fixed');
  const fixedRel = selfRels.find((r) => r.type === 'fixed') ?? null;
  const canEditFixed = !fixedRel || isOwner || fixedRel.createdBy === me;
  const fixedMax = Math.max(classCount || 0, fixedRel?.classNo ?? 0, 2);

  const clear = () => { setPicked([]); setQ(''); setMates([]); setMateQ(''); };
  const changeType = (t) => { setType(t); setMsg(null); if (t !== GROUP_SEPARATE) setMateQ(''); };
  const editFacing = (f) => setPicked((p) => f(p.slice(0, max))); // 고치면 보이지 않던 학생은 버린다
  const picker = { rows, exclude, nameOf, isDup, onPick: () => setMsg(null) };
  /** 이 학생 그룹을 다 골랐으면 상대 그룹 칸으로(상대 그룹도 다 찼으면 넣기 단추로) */
  const toFacing = () => (facing.length >= max ? addRef : searchRef).current?.focus();

  const add = async () => {
    const rel = { type, members: [self, ...ours, ...facing], note: note.trim(), ...(isGroup ? { splitAt: 1 + ours.length } : {}) };
    const problem = !facing.length ? (isGroup ? '상대 그룹의 학생을 골라 주세요.' : '상대 학생을 골라 주세요.')
      : relationProblem(rel) ?? relationConflict(rel, relations, nameOf);
    if (problem) { setMsg({ kind: 'error', text: problem }); return; }
    setBusy(true); setMsg(null);
    try {
      await backend.addRelation(rel);
      clear(); setNote('');
      setMsg({ kind: 'ok', text: `'${RELATION_LABELS[type]}' 관계를 넣었습니다. 관계에 든 학생 모두에 보입니다.` });
    } catch (e) { setMsg({ kind: 'error', text: friendlyError(e) }); } finally { setBusy(false); }
  };
  const remove = async (r) => {
    setMsg(null);
    try { await backend.deleteRelation(r.id); setMsg({ kind: 'ok', text: `'${RELATION_LABELS[r.type]}' 관계를 지웠습니다.` }); }
    catch (e) { setMsg({ kind: 'error', text: friendlyError(e) }); }
  };
  const setFixed = async (v) => {
    const n = v === '' ? null : Number(v);
    setMsg(null);
    try {
      if (fixedRel && n == null) await backend.deleteRelation(fixedRel.id);
      else if (fixedRel) await backend.replaceRelation(fixedRel.id, { type: 'fixed', members: [self], classNo: n, note: fixedRel.note ?? '' });
      else if (n != null) await backend.addRelation({ type: 'fixed', members: [self], classNo: n, note: '' });
      setMsg({ kind: 'ok', text: n == null ? '새 반 고정을 풀었습니다.' : `새 ${n}반에 고정했습니다.` });
    } catch (e) { setMsg({ kind: 'error', text: friendlyError(e) }); }
  };

  return (
    <section class="sp-section rel-panel" id={ids} data-rel-for={self} aria-labelledby={`${ids}-h`}>
      <div class="sp-section-head">
        <h3 id={`${ids}-h`} class="sp-section-title">교우관계 <span class="sp-count">{others.length}건</span></h3>
        <button type="button" class="btn btn--ghost sp-head-btn" aria-expanded={formOpen} aria-controls={`${ids}-form`}
          onClick={() => { const next = !formOpen; setFormOpen(next); if (next) setTimeout(focusForm, 0); }}>
          {formOpen ? '넣기 접기' : '관계 추가'}
        </button>
      </div>

      {others.length ? (
        <ul class="rel-list">
          {others.map((r) => {
            const mine = isOwner || r.createdBy === me;
            const against = relationMates(r, self);
            const facingText = against.map(nameOf).join(', ');
            const sameText = r.members.filter((m) => m !== self && !against.includes(m)).map(nameOf).join(', '); // 그룹 대 그룹에서만 있다
            const group = r.type === GROUP_SEPARATE;
            return (
              <li key={r.id} class={`rel-item t-${r.type}`} data-rel-id={r.id}>
                {group ? (
                  <span class="rel-item-main">
                    <strong class="rel-type">{RELATION_LABELS[r.type]}</strong>
                    <span class="rel-side"><span class="muted">상대 그룹:</span> {facingText}</span>
                    {sameText ? <span class="rel-side"><span class="muted">같은 그룹:</span> {sameText}</span> : null}
                    {r.note ? <span class="rel-side muted">{r.note}</span> : null}
                  </span>
                ) : <span class="rel-item-main"><strong class="rel-type">{RELATION_LABELS[r.type] ?? r.type}</strong> · {facingText}{r.note ? <span class="muted"> · {r.note}</span> : null}</span>}
                <span class="rel-item-foot">
                  <span class="small muted">넣은 선생님: {who(r.createdBy)}</span>
                  {mine ? <button type="button" class="btn btn--ghost rel-del" onClick={() => remove(r)} aria-label={`${RELATION_LABELS[r.type]} 관계(${group ? '상대 그룹 ' : ''}${facingText}${sameText ? `, 같은 그룹 ${sameText}` : ''}) 지우기`}>지우기</button> : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : <p class="small muted sp-empty-line">아직 넣은 관계가 없습니다.</p>}

      {formOpen ? (
        <div class="rel-new" id={`${ids}-form`} role="group" aria-label="새 관계 넣기">
          <SlidingSeg class="rel-kinds" aria-label="관계 종류" value={type} onChange={changeType}
            options={KINDS.map((k) => ({ value: k, label: RELATION_LABELS[k] }))} />
          {isGroup ? (
            <>
              <p class="field-hint" id={`${ids}-hint`}>두 그룹의 학생은 서로 다른 반이 됩니다. 같은 그룹 학생끼리는 같은 반이어도, 갈라져도 괜찮습니다.</p>
              <StudentPicker {...picker} id={`${ids}-mate`} testid="rel-mate-search" inputRef={mateRef} describedBy={`${ids}-hint`}
                label={`이 학생 그룹(이 학생 포함 ${RELATION_LIMITS.groupMax}명까지)`} listLabel="이 학생 그룹"
                self={self} picked={mates} setPicked={setMates} max={RELATION_LIMITS.groupMax - 1} q={mateQ} setQ={setMateQ}
                onEnter={toFacing} onFull={toFacing} />
            </>
          ) : null}
          <StudentPicker {...picker} key="facing" id={ids} testid="rel-search" inputRef={searchRef} describedBy={isGroup ? `${ids}-hint` : undefined}
            label={isGroup ? `상대 그룹(${RELATION_LIMITS.groupMax}명까지)` : max > 1 ? `상대 학생(여러 명, 모두 ${RELATION_LIMITS.mustMax}명까지)` : '상대 학생(한 명)'}
            listLabel={isGroup ? '상대 그룹' : '고른 학생'} picked={facing} setPicked={editFacing} max={max} q={q} setQ={setQ}
            onEnter={() => { if (facing.length) add(); }} onFull={() => addRef.current?.focus()} />
          <div class="field">
            <label for={`${ids}-note`}>관계 메모(선택, {RELATION_LIMITS.noteMax}자까지)</label>
            <input id={`${ids}-note`} class="input" value={note} maxLength={RELATION_LIMITS.noteMax}
              onInput={(e) => setNote(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); add(); } }} />
          </div>
          <div class="rel-actions">
            <button type="button" ref={addRef} class="btn btn--primary" disabled={busy || !facing.length} onClick={add} data-testid="rel-add">넣기</button>
            {pending ? <button type="button" class="btn btn--ghost" onClick={() => { clear(); setMsg(null); }}>고른 학생 비우기</button> : null}
          </div>
        </div>
      ) : null}

      {msg ? <p class={msg.kind === 'error' ? 'field-error rel-msg' : 'small rel-msg rel-msg--ok'} role={msg.kind === 'error' ? 'alert' : 'status'}>{msg.text}</p> : null}

      <div class="rel-fixed-box">
        <label class="rel-fixed">
          <span>이 학생은 새</span>
          <select class="select rel-fixed-select" value={fixedRel?.classNo != null ? String(fixedRel.classNo) : ''} disabled={!canEditFixed}
            aria-label={`${studentLabel(student)} 새 반 고정`} onChange={(e) => setFixed(e.currentTarget.value)}>
            <option value="">고정 안 함</option>
            {Array.from({ length: fixedMax }, (_, i) => <option key={i + 1} value={String(i + 1)}>{i + 1}</option>)}
          </select>
          <span>반에 고정</span>
        </label>
        {!canEditFixed ? <p class="small muted">이 고정은 {who(fixedRel.createdBy)} 선생님이 넣었습니다. 넣은 선생님이나 담당자만 바꿀 수 있습니다.</p> : null}
      </div>
    </section>
  );
}
