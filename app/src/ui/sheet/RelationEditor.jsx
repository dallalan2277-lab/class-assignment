// RelationEditor.jsx — 오른쪽 상세 패널의 "교우관계" 칸(세로 배치).
// 이미 있는 관계 목록·지우기(만든 사람·담당자) / 새 관계 넣기(종류 → 상대 찾기 → 메모) / 새 반 고정.
// 관계는 양쪽 학생 모두에 보인다. 모양 검사는 cells.relationProblem(보안 규칙과 같은 기준).
// Esc: 찾기 칸에 글자가 있으면 글자만 지우고, 아니면 위(상세 패널)로 넘겨 패널을 닫게 한다.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { friendlyError } from '../../collab/backend.mjs';
import { RELATION_LABELS, RELATION_LIMITS, relationProblem, compareStudents } from '../../collab/cells.mjs';
import { SlidingSeg } from '../components/common.jsx';
import { studentLabel } from './shared.jsx';

const KINDS = ['must_separate', 'must_together', 'prefer_separate', 'prefer_together'];
const SEP = new Set(['must_separate', 'prefer_separate']);
const TOG = new Set(['must_together', 'prefer_together']);
const MAX_SHOWN = 8;
const compact = (v) => String(v ?? '').replace(/\s+/g, '');

/** 이름 일부, 또는 "2-15"·"2반 15번"처럼 이전 반-번호. "2-"·"2반"은 그 반 학생 전부(앞 8명). */
export function findCandidates(q, rows, exclude) {
  const t = String(q ?? '').trim();
  if (!t) return [];
  const seat = /^(\d{1,2})\s*(?:-|반|\s)\s*(\d{1,2})\s*번?$/.exec(t);
  const cls = /^(\d{1,2})\s*(?:-|반)?$/.exec(t);
  let list;
  if (seat) list = rows.filter((s) => s.prevClass === Number(seat[1]) && s.number === Number(seat[2]));
  else if (cls) list = rows.filter((s) => s.prevClass === Number(cls[1]));
  else list = rows.filter((s) => String(s.name ?? '').includes(t));
  return list.filter((s) => !exclude.has(s.id)).sort(compareStudents);
}

/** 이미 있는 관계와 겹치거나 서로 반대되면 그 이유 문장, 괜찮으면 null. */
function conflictOf(type, selfId, picked, selfRels, nameOf) {
  for (const p of picked) {
    for (const r of selfRels) {
      if (r.type === 'fixed' || !r.members?.includes(p)) continue;
      const pair = `${nameOf(selfId)}과(와) ${nameOf(p)}`;
      if (r.type === type) return `${pair} 사이에는 이미 '${RELATION_LABELS[type]}' 관계가 있습니다.`;
      if ((SEP.has(type) && TOG.has(r.type)) || (TOG.has(type) && SEP.has(r.type))) {
        return `${pair} 사이에는 이미 '${RELATION_LABELS[r.type]}' 관계가 있어 '${RELATION_LABELS[type]}'을(를) 함께 넣을 수 없습니다. 먼저 기존 관계를 지워 주세요.`;
      }
    }
  }
  return null;
}

/**
 * @param relFocusTrigger 바뀔 때마다(표의 관계 칸 단추를 누를 때) 새 관계 넣기를 펼치고 찾기 칸에 초점
 * @param onPendingChange(bool) 상대 학생을 골라 놓고 아직 넣지 않았는가(다른 학생으로 옮기기 전 확인용)
 */
export function RelationEditor({ backend, student, rows, byId, selfRels, me, isOwner, classCount, who, relFocusTrigger = 0, onPendingChange }) {
  const self = student.id;
  const nameOf = (id) => (byId.get(id) ? studentLabel(byId.get(id)) : '(지워진 학생)');
  const [type, setType] = useState('must_separate');
  const [picked, setPicked] = useState([]);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState(null); // { kind:'error'|'ok', text }
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(relFocusTrigger > 0);
  const searchRef = useRef(null);
  const ids = `rel-${self}`;

  // 관계 칸 단추로 들어오면: 넣기 판을 펼치고 찾기 칸에 초점
  useEffect(() => {
    if (!relFocusTrigger) return undefined;
    setFormOpen(true);
    const t = setTimeout(() => searchRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [relFocusTrigger]);
  useEffect(() => { onPendingChange?.(picked.length > 0); }, [picked.length > 0]);
  useEffect(() => () => onPendingChange?.(false), []);

  const nameCount = useMemo(() => {
    const m = new Map();
    for (const s of rows) { const k = compact(s.name); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
    return m;
  }, [rows]);

  const multi = type.startsWith('must_');
  const maxOthers = multi ? RELATION_LIMITS.mustMax - 1 : 1;
  const exclude = useMemo(() => new Set([self, ...picked]), [self, picked]);
  const all = useMemo(() => findCandidates(q, rows, exclude), [q, rows, exclude]);
  const cands = all.slice(0, MAX_SHOWN);
  const listOpen = q.trim() !== '';
  const others = selfRels.filter((r) => r.type !== 'fixed');
  const fixedRel = selfRels.find((r) => r.type === 'fixed') ?? null;
  const canEditFixed = !fixedRel || isOwner || fixedRel.createdBy === me;
  const fixedMax = Math.max(classCount || 0, fixedRel?.classNo ?? 0, 2);
  const dupPicked = picked.filter((id) => (nameCount.get(compact(byId.get(id)?.name)) ?? 0) > 1);

  const changeType = (t) => { setType(t); setMsg(null); if (!t.startsWith('must_')) setPicked((p) => p.slice(0, 1)); };
  const pick = (s) => {
    if (!s) return;
    setPicked((p) => (multi ? (p.length >= maxOthers ? p : [...p, s.id]) : [s.id]));
    setQ(''); setActive(0); setMsg(null);
    searchRef.current?.focus();
  };
  const unpick = (id) => setPicked((p) => p.filter((x) => x !== id));

  const add = async () => {
    const rel = { type, members: [self, ...picked], note: note.trim() };
    const problem = !picked.length ? '상대 학생을 골라 주세요.' : relationProblem(rel) ?? conflictOf(type, self, picked, selfRels, nameOf);
    if (problem) { setMsg({ kind: 'error', text: problem }); return; }
    setBusy(true); setMsg(null);
    try {
      await backend.addRelation(rel);
      setPicked([]); setNote(''); setQ('');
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

  const onSearchKey = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, Math.max(cands.length - 1, 0))); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (listOpen) pick(cands[active] ?? cands[0]); else if (picked.length) add(); }
    else if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ(''); setActive(0); }
    else if (e.key === 'Backspace' && !q && picked.length) setPicked((p) => p.slice(0, -1));
  };

  return (
    <section class="sp-section rel-panel" id={ids} data-rel-for={self} aria-labelledby={`${ids}-h`}>
      <div class="sp-section-head">
        <h3 id={`${ids}-h`} class="sp-section-title">교우관계 <span class="sp-count">{others.length}건</span></h3>
        <button type="button" class="btn btn--ghost sp-head-btn" aria-expanded={formOpen} aria-controls={`${ids}-form`}
          onClick={() => { const next = !formOpen; setFormOpen(next); if (next) setTimeout(() => searchRef.current?.focus(), 0); }}>
          {formOpen ? '넣기 접기' : '관계 추가'}
        </button>
      </div>

      {others.length ? (
        <ul class="rel-list">
          {others.map((r) => {
            const mates = r.members.filter((m) => m !== self).map(nameOf).join(', ');
            const mine = isOwner || r.createdBy === me;
            return (
              <li key={r.id} class={`rel-item t-${r.type}`} data-rel-id={r.id}>
                <span class="rel-item-main"><strong class="rel-type">{RELATION_LABELS[r.type] ?? r.type}</strong> · {mates}{r.note ? <span class="muted"> · {r.note}</span> : null}</span>
                <span class="rel-item-foot">
                  <span class="small muted">넣은 선생님: {who(r.createdBy)}</span>
                  {mine ? <button type="button" class="btn btn--ghost rel-del" onClick={() => remove(r)} aria-label={`${RELATION_LABELS[r.type]} 관계(${mates}) 지우기`}>지우기</button> : null}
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
          <div class="field">
            <label for={`${ids}-q`}>{multi ? `상대 학생(여러 명, 모두 ${RELATION_LIMITS.mustMax}명까지)` : '상대 학생(한 명)'}</label>
            {picked.length ? (
              <ul class="rel-picked" aria-label="고른 학생">
                {picked.map((id) => (
                  <li key={id} class="name-chip row">
                    <span>{nameOf(id)}</span>
                    <button type="button" class="btn btn--ghost rel-unpick" onClick={() => unpick(id)} aria-label={`${nameOf(id)} 빼기`}>빼기</button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div class="rel-search">
              <input id={`${ids}-q`} ref={searchRef} class="input" value={q} autocomplete="off" placeholder="이름 일부 또는 2-15(이전 반-번호)"
                role="combobox" aria-expanded={listOpen} aria-controls={`${ids}-list`} aria-autocomplete="list"
                aria-activedescendant={listOpen && cands[active] ? `${ids}-opt-${cands[active].id}` : undefined}
                disabled={multi ? picked.length >= maxOthers : false}
                onInput={(e) => { setQ(e.currentTarget.value); setActive(0); }} onKeyDown={onSearchKey} data-testid="rel-search" />
              {listOpen ? (
                <ul class="rel-cands" id={`${ids}-list`} role="listbox" aria-label="찾은 학생">
                  {cands.length ? cands.map((s, i) => (
                    <li key={s.id} id={`${ids}-opt-${s.id}`} role="option" aria-selected={i === active} class={i === active ? 'is-active' : undefined}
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
          <div class="field">
            <label for={`${ids}-note`}>관계 메모(선택, {RELATION_LIMITS.noteMax}자까지)</label>
            <input id={`${ids}-note`} class="input" value={note} maxLength={RELATION_LIMITS.noteMax}
              onInput={(e) => setNote(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); add(); } }} />
          </div>
          <div class="rel-actions">
            <button type="button" class="btn btn--primary" disabled={busy || !picked.length} onClick={add} data-testid="rel-add">넣기</button>
            {picked.length ? <button type="button" class="btn btn--ghost" onClick={() => { setPicked([]); setQ(''); setMsg(null); }}>고른 학생 비우기</button> : null}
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
