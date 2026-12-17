// Cell.jsx — 입력 표의 칸 하나(지금 동작 그대로 옮김).
// 글자 칸은 Enter(아래)·Tab(오른쪽)·벗어남에서 저장, Esc 취소. 성별·등급은 고르는 즉시 저장.
import { useEffect, useRef, useState } from 'preact/hooks';
import { friendlyError } from '../../collab/backend.mjs';
import { GRADE_VALUES, parseCell, formatCell } from '../../collab/cells.mjs';
import { gradeClass, gradeLabel } from './shared.jsx';

export function Cell({ backend, student, field, label, flash, who, onTyping }) {
  const key = field.key;
  const value = student[key];
  const id = `${student.id}:${key}`;
  const name = label ?? field.label;
  const [draft, setDraft] = useState(null); // null = 입력 중 아님
  const [error, setError] = useState('');
  const editing = useRef(false);
  const setEditing = (on) => { if (editing.current !== on) { editing.current = on; onTyping?.(id, on); } };
  useEffect(() => () => { if (editing.current) onTyping?.(id, false); }, []);
  const errId = `err-${student.id}-${key}`;
  const lastBy = student.updatedBy && student.updatedField === key ? `마지막 수정: ${who(student.updatedBy)}` : undefined;
  const cls = ['cell', `cell-${key}`, flash ? 'is-remote' : '', error ? 'is-error' : ''].filter(Boolean).join(' ');
  const tag = flash ? <span class="cell-by" data-testid="cell-by">{who(flash.by)}</span> : null;

  const save = (v) => {
    if (v === value) return;
    backend.updateCell(student.id, key, v).catch((e) => setError(friendlyError(e)));
  };

  if (field.kind === 'gender' || field.kind === 'grade') {
    const opts = field.kind === 'gender'
      ? [['', '—'], ['남', '남'], ['여', '여']]
      : [['', '아직 안 봄'], ...GRADE_VALUES.map((g) => [String(g), gradeLabel(g)])];
    const cur = value === null || value === undefined ? '' : String(value);
    return (
      <td class={cls} title={lastBy}>
        <select class={`sheet-select${field.kind === 'grade' ? ` sheet-grade ${gradeClass(value)}` : ''}`} value={cur}
          aria-label={`${student.name || '학생'} ${name}`} data-cell={id} data-col={key}
          onChange={(e) => {
            const p = parseCell(key, e.currentTarget.value);
            if (!p.ok) { setError(p.message); return; }
            setError(''); save(p.value);
          }}>
          {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {tag}
        {error ? <p class="cell-error" id={errId} role="alert">{error}</p> : null}
      </td>
    );
  }

  const shown = draft !== null ? draft : formatCell(key, value);
  /** 저장 시도. 잘못된 값이면 저장하지 않고 false. */
  const commit = (raw) => {
    if (!editing.current) return true;
    const p = parseCell(key, raw);
    if (!p.ok) { setError(p.message); return false; }
    setEditing(false);
    setError(''); setDraft(null);
    save(p.value);
    return true;
  };
  const cancel = () => { setEditing(false); setError(''); setDraft(null); };
  const moveDown = (el) => {
    const all = [...document.querySelectorAll(`[data-col="${key}"]`)];
    const next = all[all.indexOf(el) + 1];
    if (next) next.focus(); else el.blur();
  };

  return (
    <td class={cls} title={lastBy}>
      <input class="sheet-input" value={shown} data-cell={id} data-col={key}
        inputMode={field.kind === 'text' ? undefined : 'decimal'}
        aria-label={`${student.name || '학생'} ${name}`} aria-invalid={error ? 'true' : undefined} aria-describedby={error ? errId : undefined}
        onInput={(e) => { setEditing(true); setDraft(e.currentTarget.value); if (error) setError(''); }}
        onBlur={(e) => { commit(e.currentTarget.value); }}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return; // 한글 조합 중에는 건드리지 않는다
          if (e.key === 'Enter') { e.preventDefault(); if (commit(e.currentTarget.value)) moveDown(e.currentTarget); }
          else if (e.key === 'Tab') { if (!commit(e.currentTarget.value)) e.preventDefault(); }
          else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        }} />
      {tag}
      {error ? <p class="cell-error" id={errId} role="alert">{error}</p> : null}
    </td>
  );
}
