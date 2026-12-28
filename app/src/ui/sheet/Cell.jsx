// Cell.jsx — 입력 표의 칸 하나.
// 글자·숫자 칸: Enter(저장 후 아래)·Shift+Enter(저장 후 위)·Tab(오른쪽)·벗어남에서 저장, Esc 취소, 고치기 전에는 ↑/↓ 로 위아래 줄.
// 성별·등급(고르는 칸): 고르는 즉시 저장. ↑/↓ 는 값을 바꾸지 않고 위아래 줄 같은 칸으로(Alt+↓·Space 는 목록 열기).
// Ctrl+Enter: 오른쪽 상세 패널 열기. 한글 조합 중에는 어떤 키도 건드리지 않는다(gridKeys.decideCellKey).
import { useEffect, useRef, useState } from 'preact/hooks';
import { friendlyError } from '../../collab/backend.mjs';
import { GRADE_VALUES, parseCell, formatCell } from '../../collab/cells.mjs';
import { GRADE_META } from '../components/common.jsx';
import { decideCellKey } from './gridKeys.mjs';
import { gradeClass, gradeLabel } from './shared.jsx';

/** 같은 표 안의 같은 열에서 위(-1)·아래(+1) 칸으로 초점. 없으면 false. */
function moveIn(el, key, dir) {
  const scope = el.closest('table') ?? document;
  const all = [...scope.querySelectorAll(`[data-col="${key}"]`)];
  const next = all[all.indexOf(el) + dir];
  if (!next) return false;
  next.focus();
  next.select?.();
  return true;
}

/** 등급 칸 안의 연한 알약 배지(기호·숫자·등급명). 미검토는 점선 테두리 + "아직 안 봄". 화면 낭독기는 select 를 읽는다. */
export function GradePill({ grade }) {
  if (grade === null || grade === undefined || !GRADE_META[grade]) {
    return <span class="grade-pill g-un" aria-hidden="true"><span class="grade-pill-name">아직 안 봄</span></span>;
  }
  const m = GRADE_META[grade];
  return (
    <span class={`grade-pill ${m.cls}`} aria-hidden="true">
      <span class="grade-pill-sym">{m.sym}</span>
      <span class="grade-pill-num">{m.num}</span>
      <span class="grade-pill-name">{m.name}</span>
    </span>
  );
}

export function Cell({ backend, student, field, label, flash, who, onTyping, onOpenDetail, readOnlyNote = false, extra = null, class: extraCls = '' }) {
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
  const locked = key === 'note' && readOnlyNote;
  const cut = key === 'name' && value?.length > 10 ? value : ''; // 칸보다 긴 이름은 마우스를 올리면 다 보인다
  const cls = ['cell', `cell-${key}`, flash ? 'is-remote' : '', error ? 'is-error' : '', locked ? 'is-locked' : '', extraCls].filter(Boolean).join(' ');
  const tag = flash ? <span class="cell-by" data-testid="cell-by">{who(flash.by)}</span> : null;

  const save = (v) => {
    if (v === value) return;
    backend.updateCell(student.id, key, v).catch((e) => setError(friendlyError(e)));
  };

  if (field.kind === 'gender' || field.kind === 'grade') {
    const isGrade = field.kind === 'grade';
    const opts = isGrade
      ? [['', '아직 안 봄'], ...GRADE_VALUES.map((g) => [String(g), gradeLabel(g)])]
      : [['', '—'], ['남', '남'], ['여', '여']];
    const cur = value === null || value === undefined ? '' : String(value);
    return (
      <td class={`${cls}${isGrade ? ' cell-pill' : ''}`} title={lastBy}>
        {isGrade ? <GradePill grade={value} /> : null}
        <select class={`sheet-select${isGrade ? ` sheet-grade-select ${gradeClass(value)}` : ''}`} value={cur}
          aria-label={`${student.name || '학생'} ${name}`} data-cell={id} data-col={key}
          onKeyDown={(e) => {
            const d = decideCellKey({ key: e.key, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey,
              isComposing: e.isComposing, keyCode: e.keyCode, kind: field.kind, isDirty: false });
            if (d.action === 'move_down' || d.action === 'move_up') { e.preventDefault(); moveIn(e.currentTarget, key, d.action === 'move_down' ? 1 : -1); }
            else if (d.action === 'open_detail') { e.preventDefault(); onOpenDetail?.(student.id); }
          }}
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

  const shown = locked ? formatCell(key, value) : draft !== null ? draft : formatCell(key, value);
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

  return (
    <td class={cls} title={locked ? '오른쪽 상세 패널에서 이 메모를 고치는 중입니다' : [cut, lastBy].filter(Boolean).join(' · ') || undefined}>
      <input class="sheet-input" value={shown} data-cell={id} data-col={key} readOnly={locked || undefined}
        inputMode={field.kind === 'text' ? undefined : 'decimal'}
        aria-label={`${student.name || '학생'} ${name}${locked ? ' (상세 패널에서 고치는 중)' : ''}`}
        aria-invalid={error ? 'true' : undefined} aria-describedby={error ? errId : undefined}
        onInput={(e) => { if (locked) return; setEditing(true); setDraft(e.currentTarget.value); if (error) setError(''); }}
        onBlur={(e) => { commit(e.currentTarget.value); }}
        onKeyDown={(e) => {
          const d = decideCellKey({ key: e.key, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey,
            isComposing: e.isComposing, keyCode: e.keyCode, kind: field.kind, isDirty: editing.current });
          const el = e.currentTarget;
          switch (d.action) {
            case 'commit_down':
            case 'commit_up':
              e.preventDefault();
              if (commit(el.value) && !moveIn(el, key, d.action === 'commit_down' ? 1 : -1)) el.blur();
              return;
            case 'move_down':
            case 'move_up':
              e.preventDefault();
              moveIn(el, key, d.action === 'move_down' ? 1 : -1);
              return;
            case 'cancel':
              e.preventDefault();
              cancel();
              return;
            case 'open_detail':
              e.preventDefault();
              if (commit(el.value)) onOpenDetail?.(student.id);
              return;
            default:
              if (e.key === 'Tab' && !e.isComposing && e.keyCode !== 229 && !commit(el.value)) e.preventDefault();
          }
        }} />
      {extra}
      {tag}
      {error ? <p class="cell-error" id={errId} role="alert">{error}</p> : null}
    </td>
  );
}
