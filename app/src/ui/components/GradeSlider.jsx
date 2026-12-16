// GradeSlider.jsx — 학교생활 종합 등급 세로 슬라이더(위 +3 … 아래 −3, 7칸 스냅).
// 오른쪽에 7단계 이름과 설명을 항상 같이 보여 준다. 학생당 등급은 하나뿐이다(양·음을 따로 매기지 않는다).
// 조작: 끌기 · 줄 누르기 · ↑/↓ · Home(+3)/End(−3) · 0 · Enter(확인하고 다음 학생) · Esc(명단으로)
import { useRef, useState } from 'preact/hooks';
import { GRADES_DESC, GRADE_META, GradeToken, gradeText } from './common.jsx';

export function GradeSlider({ value = 0, reviewed = false, onChange, onConfirm, onEscape, disabled = false, studentName = '', tour = 's2-grade-slider' }) {
  const railRef = useRef(null);
  const dragging = useRef(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const pick = (g) => {
    if (disabled) return;
    if (g !== value || !reviewed) onChange?.(g);
  };
  const gradeAt = (clientY) => {
    const r = railRef.current.getBoundingClientRect();
    const i = Math.max(0, Math.min(6, Math.floor(((clientY - r.top) / Math.max(1, r.height)) * 7)));
    return GRADES_DESC[i];
  };
  const onPointerDown = (e) => {
    if (disabled || (e.button !== undefined && e.button !== 0)) return;
    dragging.current = true;
    try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* 일부 브라우저 */ }
    e.currentTarget.focus({ preventScroll: true });
    pick(gradeAt(e.clientY));
  };
  const onPointerMove = (e) => { if (dragging.current) pick(gradeAt(e.clientY)); };
  const endDrag = () => { dragging.current = false; };
  const onKeyDown = (e) => {
    if (disabled) return;
    let handled = true;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') pick(Math.min(3, value + 1));
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') pick(Math.max(-3, value - 1));
    else if (e.key === 'Home') pick(3);
    else if (e.key === 'End') pick(-3);
    else if (e.key === '0') pick(0);
    else if (e.key === 'Enter') onConfirm?.();
    else if (e.key === 'Escape') onEscape?.();
    else handled = false;
    if (handled) e.preventDefault();
  };

  return (
    <div class="gs">
      <div
        ref={railRef} class="gs-rail" data-tour={tour}
        role="slider" tabIndex={disabled ? -1 : 0} aria-orientation="vertical"
        aria-valuemin={-3} aria-valuemax={3} aria-valuenow={value}
        aria-valuetext={reviewed ? gradeText(value) : '미검토 (아직 정하지 않음)'}
        aria-label={`${studentName ? `${studentName} ` : ''}학교생활 종합 등급`} aria-disabled={disabled}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} onKeyDown={onKeyDown}
      >
        {GRADES_DESC.map((g) => {
          const m = GRADE_META[g];
          const current = g === value;
          return (
            <div key={g} class={`gs-row${current ? ' is-current' : ''}${current && !reviewed ? ' is-unreviewed' : ''}${g === 0 ? ' gs-zero' : ''}`}>
              <span class="gs-stop"><span class="gs-dot" /></span>
              <GradeToken grade={g} bare />
              <span class="gs-text">
                <span class="gs-name">{m.name}</span>
                <span class="gs-desc">{m.desc}</span>
              </span>
            </div>
          );
        })}
      </div>

      <div class="gs-state" aria-live="polite">
        {reviewed
          ? <><span class="muted">지금 등급</span><GradeToken grade={value} withName /></>
          : <><GradeToken reviewed={false} /><span>아직 정하지 않았습니다. 그대로 0(일반)이면 <kbd>Enter</kbd> 또는 [이 등급으로 확인]을 눌러 주세요.</span></>}
      </div>

      <div class="stack">
        <p class="small muted">
          학교생활 전체를 보고 <strong>한 단계만</strong> 고릅니다. 좋은 점과 걱정되는 점을 따로 매기지 않습니다.
          <button type="button" class="btn btn--ghost" aria-expanded={guideOpen} onClick={() => setGuideOpen(!guideOpen)} style={{ minHeight: '32px', padding: '0 8px' }}>
            {guideOpen ? '안내 접기' : '안내 전체 보기'}
          </button>
        </p>
        {guideOpen ? (
          <div class="help small">
            <ul>
              <li>성적이 아니라 학교생활(수업 태도, 친구 관계, 학급에 주는 영향)을 종합해서 봅니다.</li>
              <li>위로 갈수록 학급에 좋은 영향, 아래로 갈수록 지도가 많이 필요한 학생입니다. 대부분의 학생은 0(일반)입니다.</li>
              <li>처음에는 모두 <strong>미검토</strong>입니다. 0으로 둘 학생도 한 번은 확인해야 제출할 수 있습니다(검토 전 0은 확정 0이 아닙니다).</li>
              <li>키보드: ↑/↓ 한 단계, Home은 +3, End는 −3, 0은 일반, Enter는 확인하고 다음 학생, Esc는 명단으로.</li>
              <li>이 등급은 반을 고르게 나누는 데만 쓰이고, 학생·학부모에게 공개하는 자료에는 나오지 않습니다.</li>
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
