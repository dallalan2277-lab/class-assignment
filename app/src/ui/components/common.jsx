// common.jsx — 여러 화면이 함께 쓰는 작은 부품(등급 표시·배너·파일 고르기·비밀번호 칸·확인 창)
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { GRADE_LABELS } from '../../core/schema/schema.mjs';

export const GRADES_DESC = [3, 2, 1, 0, -1, -2, -3, -4]; // 공동 편집 표
export const CLASSIC_GRADES_DESC = GRADES_DESC.filter(g => g >= -3);
export const CLASSIC_GRADES_ASC = [...CLASSIC_GRADES_DESC].reverse();
export const GRADES_ASC = [-4, -3, -2, -1, 0, 1, 2, 3];  // 막대: 왼쪽이 −4

/** 8단계 등급 표시 규칙(05 §5.3): 색 + 기호 + 숫자 + 글자를 항상 함께 쓴다. */
export const GRADE_META = Object.freeze({
  3: { cls: 'g-p3', sym: '▲▲▲', num: '+3', name: GRADE_LABELS[3], desc: '학급 분위기를 앞장서 이끌고, 주변 친구들에게 꾸준히 좋은 영향을 줍니다.' },
  2: { cls: 'g-p2', sym: '▲▲', num: '+2', name: GRADE_LABELS[2], desc: '수업과 학급 일에 적극적이고, 친구들에게 좋은 영향을 줍니다.' },
  1: { cls: 'g-p1', sym: '▲', num: '+1', name: GRADE_LABELS[1], desc: '맡은 일을 성실히 하고 규칙을 잘 지킵니다.' },
  0: { cls: 'g-0', sym: '●', num: '0', name: GRADE_LABELS[0], desc: '특별히 드러나는 점 없이 무난하게 생활합니다.' },
  [-1]: { cls: 'g-m1', sym: '▼', num: '−1', name: GRADE_LABELS[-1], desc: '가끔 지도가 필요합니다. 관심을 두고 지켜보면 좋습니다.' },
  [-2]: { cls: 'g-m2', sym: '▼▼', num: '−2', name: GRADE_LABELS[-2], desc: '수업·생활에서 지도가 자주 필요하고, 주변에 영향을 줄 때가 있습니다.' },
  [-4]: { cls: 'g-m4', sym: '▼▼▼▼', num: '−4', name: GRADE_LABELS[-4], desc: '문제 행동이 매우 심해 학급 전체에 큰 피해를 줍니다. 꼭 필요한 경우에만 고릅니다.' },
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

export function Dropzone({ onFiles, children, tour, disabled = false }) {
  const [over, setOver] = useState(false);
  const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
  return (
    <div
      aria-disabled={disabled || undefined} class={`dropzone${over ? ' is-over' : ''}`} data-tour={tour}
      onDragEnter={(e) => { stop(e); setOver(!disabled); }}
      onDragOver={(e) => { stop(e); setOver(!disabled); }}
      onDragLeave={(e) => { stop(e); if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); }}
      onDrop={(e) => { stop(e); setOver(false); const files = [...(e.dataTransfer?.files ?? [])]; if (files.length && !disabled) onFiles(files); }}
    >
      <svg class="drop-border" aria-hidden="true" width="100%" height="100%">
        <rect x="1" y="1" rx="15" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="7 5" />
      </svg>
      <Icon name="upload" size={24} />
      <div class="drop-content stack">{children}</div>
      {over && <strong class="drop-feedback" role="status"><Icon name="upload" />여기에 파일을 놓으세요</strong>}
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
  const enough = !error && value?.length >= minLength;
  return (
    <div class="field">
      <label for={id}>{label}</label>
      <div class="row" style={{ flexWrap: 'nowrap' }}>
        <input
          id={id} class={`input${narrow ? ' input--mid' : ''}`} type={show ? 'text' : 'password'} value={value} placeholder={placeholder}
          autocomplete="off" spellcheck={false} aria-describedby={error || short || hint ? id + '-hint' : undefined} aria-invalid={error || short ? 'true' : undefined}
          onInput={(e) => onInput(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) onEnter(); }}
        />
        <button type="button" class="btn" aria-pressed={show} onClick={() => setShow(!show)}>{show ? '가리기' : '보기'}</button>
      </div>
      {minLength > 1 && <div class={`length-meter${enough ? ' is-met' : ''}`} aria-hidden="true">
        {Array.from({ length: minLength }, (_, i) => <span key={i} class={i < (value?.length || 0) ? 'is-filled' : ''} />)}
        {enough && <Icon name="check" size={16} />}
      </div>}
      {error ? <p id={id + '-hint'} class="field-error">{error}</p> : short ? <p id={id + '-hint'} class="field-error">{minLength}자 이상이어야 합니다(지금 {value.length}자).</p> : hint ? <p id={id + '-hint'} class="field-hint">{hint}</p> : null}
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

/** 등급 8칸 작은 누적 막대(미리보기 전후 비교용). 음 | 0 | 양 사이에 옅은 경계 2개. */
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

// 공통 선 아이콘. 의미는 옆의 글자로도 전달한다.
const paths = {
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6m0-10v.5',
  check: 'M5 12l4 4L19 6',
  close: 'M6 6l12 12M6 18L18 6',
  copy: 'M9 5h-3a2 2 0 0 0-2 2v13h14V7a2 2 0 0 0-2-2h-1M9 3h6v5H9z',
  upload: 'M12 16V3m-6 6 6-6 6 6M4 15v5h16v-5',
  down: 'M5 9l7 7 7-7',
  ok: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l3 3 7-7',
  blocked: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M5 5l14 14',
  worse: 'M12 3 1.5 21h21zM12 10v4m0 3v.3',
  idle: 'M7 19a5 5 0 0 1-1-9.9A7 7 0 0 1 19.6 10a4.6 4.6 0 0 1-1.1 9H7z',
  syncing: 'M4 10a8 8 0 0 1 14-3l2 2m0-5v5h-5M20 14a8 8 0 0 1-14 3l-2-2m0 5v-5h5',
  offline: 'M3 3l18 18M6 9a5 5 0 0 0 1 10h8M9 5a7 7 0 0 1 10.6 5 4.6 4.6 0 0 1 1 8',
};
export function Icon({ name, size = 20, class: cls = '' }) {
  return (
    <svg class={`ui-icon ${cls}`} width={size} height={size} aria-hidden="true" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d={name === 'synced' || name === 'syncing' ? paths.idle : paths[name]} />
      {name === 'synced' && <path d="M9 13l2 2 5-5" />}
      {name === 'syncing' && <g transform="translate(6.5 7) scale(.48)"><path class="sync-rotor" d={paths.syncing} /></g>}
    </svg>
  );
}

function SlidingChoice({ tabs, options, value, onChange, class: cls = '', ...props }) {
  const root = useRef(null);
  const active = options.findIndex(o => o.value === value);
  const first = options.findIndex(o => !o.disabled);
  const kind = tabs ? 'tab' : 'seg';
  useLayoutEffect(() => {
    const group = root.current;
    const pill = group.firstElementChild;
    const buttons = group.querySelectorAll(':scope > button');
    const target = buttons[active];
    pill.hidden = !target;
    if (!target) return;
    const measure = () => {
      pill.style.width = target.offsetWidth + 'px';
      pill.style.height = target.offsetHeight + 'px';
      pill.style.transform = `translate(${target.offsetLeft}px, ${target.offsetTop}px)`;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(group);
    buttons.forEach(b => observer.observe(b));
    return () => observer.disconnect();
  }, [active, options.length, value]);
  const navigate = e => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    const buttons = [...root.current.querySelectorAll(':scope > button:enabled')];
    const index = buttons.indexOf(e.target);
    if (index < 0) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1
      : (index + (e.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next].focus();
    if (next !== index) buttons[next].click();
  };
  return (
    <div {...props} ref={root} class={`${tabs ? 'tabs' : 'seg'} sliding ${cls}`} role={tabs ? 'tablist' : 'group'} onKeyDown={navigate}>
      <span aria-hidden="true" class={`${kind}-pill`} />
      {options.map(({ value: key, label, ...button }, i) => (
        <button key={key} type="button" class={tabs ? 'tab' : 'seg-btn'} {...button}
          role={tabs ? 'tab' : undefined} aria-selected={tabs ? active === i : undefined}
          aria-pressed={tabs ? undefined : active === i}
          tabIndex={tabs && i !== (active < 0 || options[active].disabled ? first : active) ? -1 : 0}
          onClick={() => onChange(key)}>{label}</button>
      ))}
    </div>
  );
}
export const SlidingSeg = props => <SlidingChoice {...props} tabs={false} />;
export const SlidingTabs = props => <SlidingChoice {...props} tabs />;

// 자릿수 기준으로 정렬한다. 이전 숫자는 가상 요소에만 그려 실제 텍스트는 항상 최신 값이다.
export function RollingNumber({ value }) {
  const label = String(value);
  const prev = useRef(label);
  const before = prev.current;
  useLayoutEffect(() => { prev.current = label; }, [label]);
  const point = s => s.includes('.') ? s.indexOf('.') : s.length;
  return (
    <span class="rolling" role="img" aria-label={label}>
      {[...label].map((digit, i) => {
        const place = i - point(label);
        const old = before[place + point(before)];
        const changed = /\d/.test(digit) && old !== digit && before !== label;
        return <span key={place} class="digit-window" aria-hidden="true">
          <span key={digit} class={changed ? (Number(value) < Number(before) ? 'roll-down' : 'roll-up') : ''}
            data-old={changed ? old : undefined}>{digit}</span>
        </span>;
      })}
    </span>
  );
}

const cloudTones = { synced: 'ok', syncing: 'info', offline: 'warn', idle: 'neutral' };
export function SyncCloudBadge({ status = 'idle', label, time, class: cls = '', ...props }) {
  return <span {...props} class={`badge cloud-badge badge--${cloudTones[status]} ${cls}`}>
    <Icon name={status} size={22} /><span>{label}</span>{time ? <span>{time}</span> : null}
  </span>;
}

export function ActionButton({ loading, done, disabled, children, class: cls = 'btn', ...props }) {
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    setChecked(!!done && !loading);
    if (done && !loading) {
      const timer = setTimeout(() => setChecked(false), 1600);
      return () => clearTimeout(timer);
    }
  }, [done, loading]);
  return <button type="button" {...props} class={`${cls}${loading ? ' is-loading' : ''}`} disabled={disabled || loading} aria-busy={!!loading}>
    {checked && !loading && <Icon name="check" class="done-check" />}{children}
  </button>;
}

export function UnsavedSaveBar({ message, primaryLabel, onPrimary, secondaryLabel, onSecondary, saved = false, live = true, children }) {
  return <div class={`save-float no-print${saved ? ' is-saved' : ''}`} role={live ? undefined : 'region'} aria-label={live ? undefined : '저장 바로가기'}>
    <strong role={live ? 'status' : undefined}>{saved && <Icon name="check" />}{message}</strong>
    {!saved && (children ?? <>
      {secondaryLabel && <button type="button" class="btn" onClick={onSecondary}>{secondaryLabel}</button>}
      {primaryLabel && <button type="button" class="btn btn--primary" onClick={onPrimary}>{primaryLabel}</button>}
    </>)}
  </div>;
}

export function UndoToast({ message, durationMs = 5000, onUndo, onClose }) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const paused = hover || focus;
  const close = useRef(onClose);
  close.current = onClose;
  const remaining = useRef(durationMs);
  useEffect(() => {
    if (paused) return;
    const start = performance.now();
    const timer = setTimeout(() => close.current?.(), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (performance.now() - start));
    };
  }, [paused]);
  return (
    <div class="undo-toast no-print" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onFocusIn={() => setFocus(true)} onFocusOut={e => setFocus(e.currentTarget.contains(e.relatedTarget))}>
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
        <circle cx="12" cy="12" r="10" opacity=".24" />
        <circle cx="12" cy="12" r="10" pathLength="100" stroke-dasharray="100" transform="rotate(-90 12 12)"
          class="undo-ring" style={{ animationDuration: durationMs + 'ms', animationPlayState: paused ? 'paused' : 'running' }} />
      </svg>
      <span role="status">{message}</span>
      <button type="button" class="btn" onClick={() => { onUndo(); onClose?.(); }}>되돌리기</button>
      <button type="button" class="btn btn--ghost" aria-label="닫기" onClick={() => onClose?.()}><Icon name="close" /></button>
    </div>
  );
}
