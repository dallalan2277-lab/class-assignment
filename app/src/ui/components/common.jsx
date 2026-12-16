// common.jsx — 여러 화면이 함께 쓰는 작은 부품(등급 표시·배너·파일 고르기·비밀번호 칸·확인 창)
import { useEffect, useRef, useState } from 'preact/hooks';
import { GRADE_LABELS } from '../../core/schema/schema.mjs';

export const GRADES_DESC = [3, 2, 1, 0, -1, -2, -3]; // 슬라이더: 위가 +3
export const GRADES_ASC = [-3, -2, -1, 0, 1, 2, 3];  // 막대: 왼쪽이 −3

/** 7단계 등급 표시 규칙(05 §5.3): 색 + 기호 + 숫자 + 글자를 항상 함께 쓴다. */
export const GRADE_META = Object.freeze({
  3: { cls: 'g-p3', sym: '▲▲▲', num: '+3', name: GRADE_LABELS[3], desc: '학급 분위기를 앞장서 이끌고, 주변 친구들에게 꾸준히 좋은 영향을 줍니다.' },
  2: { cls: 'g-p2', sym: '▲▲', num: '+2', name: GRADE_LABELS[2], desc: '수업과 학급 일에 적극적이고, 친구들에게 좋은 영향을 줍니다.' },
  1: { cls: 'g-p1', sym: '▲', num: '+1', name: GRADE_LABELS[1], desc: '맡은 일을 성실히 하고 규칙을 잘 지킵니다.' },
  0: { cls: 'g-0', sym: '●', num: '0', name: GRADE_LABELS[0], desc: '특별히 드러나는 점 없이 무난하게 생활합니다.' },
  [-1]: { cls: 'g-m1', sym: '▼', num: '−1', name: GRADE_LABELS[-1], desc: '가끔 지도가 필요합니다. 관심을 두고 지켜보면 좋습니다.' },
  [-2]: { cls: 'g-m2', sym: '▼▼', num: '−2', name: GRADE_LABELS[-2], desc: '수업·생활에서 지도가 자주 필요하고, 주변에 영향을 줄 때가 있습니다.' },
  [-3]: { cls: 'g-m3', sym: '▼▼▼', num: '−3', name: GRADE_LABELS[-3], desc: '지도가 매우 자주 필요하고, 학급 운영에 큰 영향을 줍니다.' },
});

export const fmtGrade = (g) => GRADE_META[g]?.num ?? String(g);
export const gradeText = (g) => `${fmtGrade(g)} ${GRADE_META[g]?.name ?? ''}`.trim();

/** 등급 칩. 미검토는 채우지 않고 점선 테두리 + "미검토" 글자(0등급 회색과 구분). */
export function GradeToken({ grade, reviewed = true, withName = false, bare = false }) {
  if (!reviewed) return <span class="grade g-un" title="아직 검토하지 않았습니다(확정된 0이 아닙니다)">미검토</span>;
  const m = GRADE_META[grade] ?? GRADE_META[0];
  return (
    <span class={`grade ${m.cls}`} title={bare ? undefined : `${m.num} ${m.name}`}>
      <span class="grade-sym" aria-hidden="true">{m.sym}</span>
      <span>{m.num}</span>
      {/* bare: 바로 옆에 등급 이름이 글자로 있는 자리(슬라이더 줄)에서는 숨은 이름을 넣지 않는다 — 화면 낭독기가 두 번 읽지 않게 */}
      {withName ? <span>{m.name}</span> : bare ? null : <span class="sr-only">{m.name}</span>}
    </span>
  );
}

export function Banner({ kind = 'info', title, children, role }) {
  return (
    <div class={`banner banner--${kind}`} role={role ?? (kind === 'error' ? 'alert' : 'status')}>
      {title ? <p class="banner-title">{title}</p> : null}
      {children}
    </div>
  );
}

/** 파일 고르기 버튼(끌어다 놓기는 Dropzone). 고른 파일은 서버로 보내지 않고 이 창에서만 읽는다. */
export function FileButton({ label, accept, multiple = false, onFiles, primary = false, disabled = false, tour }) {
  const onChange = (e) => {
    const files = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = '';
    if (files.length) onFiles(files);
  };
  return (
    <label class={`btn file-btn${primary ? ' btn--primary' : ''}`} data-tour={tour} aria-disabled={disabled}>
      {label}
      <input type="file" accept={accept} multiple={multiple} onChange={onChange} disabled={disabled} />
    </label>
  );
}

export function Dropzone({ onFiles, children, tour }) {
  const [over, setOver] = useState(false);
  const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
  return (
    <div
      class={`dropzone${over ? ' is-over' : ''}`} data-tour={tour}
      onDragEnter={(e) => { stop(e); setOver(true); }}
      onDragOver={(e) => { stop(e); setOver(true); }}
      onDragLeave={(e) => { stop(e); setOver(false); }}
      onDrop={(e) => { stop(e); setOver(false); const files = [...(e.dataTransfer?.files ?? [])]; if (files.length) onFiles(files); }}
    >
      {children}
    </div>
  );
}

let fieldSeq = 0;
export function useId(prefix = 'f') {
  const ref = useRef(null);
  if (!ref.current) ref.current = `${prefix}-${++fieldSeq}`;
  return ref.current;
}

/** 비밀번호 칸(보이기/가리기). 값은 화면 상태에만 두고 어디에도 저장하지 않는다. */
export function SecretField({ label, value, onInput, hint, error, minLength = 8, placeholder, onEnter, narrow = false }) {
  const id = useId('key');
  const [show, setShow] = useState(false);
  const short = value && value.length < minLength;
  return (
    <div class="field">
      <label for={id}>{label}</label>
      <div class="row" style={{ flexWrap: 'nowrap' }}>
        <input
          id={id} class={`input${narrow ? ' input--mid' : ''}`} type={show ? 'text' : 'password'} value={value} placeholder={placeholder}
          autocomplete="off" spellcheck={false} aria-invalid={error || short ? 'true' : undefined}
          onInput={(e) => onInput(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) onEnter(); }}
        />
        <button type="button" class="btn" aria-pressed={show} onClick={() => setShow(!show)}>{show ? '가리기' : '보기'}</button>
      </div>
      {error ? <p class="field-error">{error}</p> : short ? <p class="field-error">{minLength}자 이상이어야 합니다(지금 {value.length}자).</p> : hint ? <p class="field-hint">{hint}</p> : null}
    </div>
  );
}

/** 되돌릴 수 없는 동작에만 쓰는 확인 창. */
export function ConfirmModal({ title, children, confirmLabel = '확인', cancelLabel = '취소', danger = false, onConfirm, onCancel, disabled = false }) {
  const cancelRef = useRef(null);
  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div class="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div class="modal" role="alertdialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <div class="stack">{children}</div>
        <div class="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" class="btn" ref={cancelRef} onClick={onCancel}>{cancelLabel}</button>
          <button type="button" class={`btn ${danger ? 'btn--danger' : 'btn--primary'}`} onClick={onConfirm} disabled={disabled}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

export const fmtTime = (t) => {
  if (!t) return '—';
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
export const fmtDateTime = (t) => {
  if (!t) return '—';
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getMonth() + 1}/${d.getDate()} ${fmtTime(t)}`;
};
export const genderText = (g) => (g === 'M' ? '남' : g === 'F' ? '여' : '—');
export const fmt1 = (v) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(1) : '—');

/** 등급 7칸 작은 누적 막대(미리보기 전후 비교용). 음 | 0 | 양 사이에 옅은 경계 2개. */
export function MiniGradeBar({ grade, label }) {
  const total = GRADES_ASC.reduce((n, g) => n + (grade?.[g] ?? 0), 0) || 1;
  const parts = [];
  for (const g of GRADES_ASC) {
    if (g === 0 || g === 1) parts.push(<span key={`gap${g}`} class="gbar-gap" style={{ flex: '0 0 2px' }} />);
    const n = grade?.[g] ?? 0;
    if (n) parts.push(<span key={g} class={GRADE_META[g].cls} style={{ flex: `${n} 1 0` }} />);
  }
  const text = GRADES_ASC.map((g) => `${fmtGrade(g)} ${grade?.[g] ?? 0}명`).join(', ');
  return <span class="mini-bar" role="img" aria-label={`${label ?? '등급 분포'}: ${text} (모두 ${total}명)`} title={text}>{parts}</span>;
}
