import { useLayoutEffect, useMemo, useState } from 'preact/hooks';
import { duplicateNameSet, markLabels } from '../../collab/derived.mjs';
import { fmtGrade } from '../components/common.jsx';
import { gradeClass, gradeLabel, studentLabel } from './shared.jsx';
import '../styles/roster.css';

const symbols = {
  '문제': 'M10.3 4a2 2 0 0 1 3.4 0l8 14a1.8 1.8 0 0 1-1.6 2.7H3.9A1.8 1.8 0 0 1 2.3 18zM12 9v4.5M12 17v.1',
  '묶음': 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  '고정': 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 5v1.5',
  '동명이인': 'M12 7.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0M1.7 21v-2a4 4 0 0 1 4-4h5a4 4 0 0 1 4 4v2m1-17a4 4 0 0 1 0 7.4M22 21v-2a4 4 0 0 0-3-3.9',
  '변경': 'M3 7h17l-4-4m5 14H4l4 4',
};
export function BoardIcon({ kind }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none"
    stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d={symbols[kind]} /></svg>;
}

export function BoardLegend({ single }) {
  return <span class="roster-legend">
    {!single && ['묶음', '고정', '동명이인', '변경'].map((kind) =>
      <span key={kind}><BoardIcon kind={kind} />{kind}</span>)}
    <span>등급 — 미입력</span>
  </span>;
}

export function canMoveTo(key, { a, b }, bundles, analysis) {
  return a && !b && analysis.plan.classes[key - 1]
    && (a.newClass !== key || bundles.get(a.id)?.split || bundles.get(a.id)?.incomplete);
}

export function MoveHere({ to, move }) {
  return <button type="button" class="btn roster-move" aria-label={`여기로 옮기기 · 새 ${to}반`}
    onClick={() => move(to)}>여기로 옮기기</button>;
}

function ClassTitle({ group, analysis, preview, zoomTo, active, filtered }) {
  const { key, label, students, total } = group;
  const stat = analysis.plan.classes[key - 1];
  const after = preview?.classes[key]?.after;
  const count = filtered ? `${students.length}/${total}명`
    : after && after.size !== total ? `${total} → ${after.size}명` : `${total}명`;
  const help = [label, filtered ? `검색 ${students.length}명, 전체 ${total}명` : count,
    stat && `남 ${stat.M}명 여 ${stat.F}명`].filter(Boolean).join(' · ');
  return <button type="button" class="roster-class" data-zoom-class={key}
    aria-pressed={active} aria-label={`${label} 크게 보기`} title={help} onClick={() => zoomTo(key)}>
    <span class="lane-title">{label}</span>
    <span class="lane-count">{count}</span>
    {stat && <span class="lane-gender">남 {stat.M}　여 {stat.F}</span>}
  </button>;
}

function Marks({ flags, marks, detailed }) {
  return [...flags, ...marks].map((kind) => {
    const title = kind === '문제' ? '꼭 고칠 문제' : kind;
    return <span key={kind} class={`${marks.includes(kind) ? 'mark-chip' : 'card-flag'}${kind === '문제' ? ' is-warning' : ''}`} title={title}>
      {symbols[kind] && <BoardIcon kind={kind} />}{(detailed || !symbols[kind]) && title}
    </span>;
  });
}

function StudentLine({ student: s, index, context }) {
  const { a, b, hard, duplicates, bundles, relBy, flashes, who, pick, plain, detailed, scoreKind, scoreText } = context;
  const conflict = hard.has(s.id);
  const fixed = relBy.get(s.id)?.some((r) => r.type === 'fixed');
  const bundle = bundles.get(s.id)?.size > 1;
  const changed = s.baseClass != null && s.newClass !== s.baseClass;
  const flags = [conflict && '문제', fixed && '고정', bundle && '묶음', changed && '변경'].filter(Boolean);
  const marks = markLabels(s, duplicates);
  const picked = a?.id === s.id ? 'is-picked-a' : b?.id === s.id ? 'is-picked-b' : '';
  const flash = flashes[`${s.id}:newClass`];
  const cls = ['student-card', picked, conflict ? 'is-conflict' : changed ? 'is-moved' : '',
    flash && 'is-remote', index % 2 && 'is-even', index && index % 5 === 0 && 'is-fifth'].filter(Boolean).join(' ');
  const score = !plain && scoreText(s.score, scoreKind);
  const title = [studentLabel(s), ...marks, !plain && gradeLabel(s.grade), score && `${scoreKind === 'rank' ? '석차' : '성적'} ${score}`,
    ...flags.map((f) => f === '문제' ? '꼭 고칠 문제' : f),
    flash && `${who(flash.by)} 선생님이 수정`].filter(Boolean).join(' · ');
  const badges = <Marks flags={plain ? flags.filter((v) => v === '문제') : flags}
    marks={plain ? [] : marks} detailed={detailed && !plain} />;
  return (
    <button type="button" data-plan-id={s.id} class={cls} aria-pressed={!!picked} title={title}
      aria-label={title} onClick={() => pick(s.id)}>
      <span class="card-top roster-grid-row">
        <span class={`card-seat${marks.includes('동명이인') ? ' same-name' : ''}`}>{s.prevClass ?? '?'}-{s.number ?? '?'}</span>
        <span class="card-person">
          <span class={`card-name${/[a-z]/i.test(s.name) ? ' latin-name' : ''}`}>{s.name || '(이름 없음)'}</span>
          {(!detailed || plain) && badges}
        </span>
        {!plain && detailed && <span class="card-flags">{badges}</span>}
        {!plain && scoreKind && <span class="card-score">{score || '—'}</span>}
        {!plain && <span class={`card-grade ${gradeClass(s.grade)}`} title={gradeLabel(s.grade)}>
          <span>{s.grade == null ? '—' : fmtGrade(s.grade)}</span>
        </span>}
      </span>
    </button>
  );
}

function Columns({ plain, detailed, scoreKind }) {
  return <div class="roster-cols roster-grid-row" aria-hidden="true">
    <span title="이전 반·번호">{detailed ? '이전 반·번호' : '이전'}</span><span>이름</span>
    {!plain && detailed && <span>학생 표시</span>}
    {!plain && scoreKind && <span class="roster-score-label">{scoreKind === 'rank' ? '석차' : '성적'}</span>}
    {!plain && <span class="roster-grade-label">등급</span>}
  </div>;
}

// 학생을 선택하거나 배정하는 동작과 별개로 키보드 초점만 옮긴다.
function navigateRoster(e) {
  if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !e.target.matches('.student-card')) return;
  const lane = e.target.closest('.class-lane');
  const list = [...lane.querySelectorAll('.student-card')];
  const i = list.indexOf(e.target);
  let next;
  switch (e.key) {
    case 'ArrowDown': next = list[i + 1]; break;
    case 'ArrowUp': next = list[i - 1]; break;
    case 'Home': next = list[0]; break;
    case 'End': next = list.at(-1); break;
    case 'ArrowRight': case 'ArrowLeft': {
      const dir = e.key === 'ArrowRight' ? 'nextElementSibling' : 'previousElementSibling';
      for (let other = lane[dir]; other && !next; other = other[dir]) {
        const cards = other.querySelectorAll('.student-card');
        next = cards[Math.min(i, cards.length - 1)];
      }
      break;
    }
    default: return;
  }
  e.preventDefault();
  next?.focus({ preventScroll: true });
  next?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export function ClassBoard({
  rows, analysis, bundles, relBy, selection, pick, move, preview, flashes, who,
  groups, current, zoomTo, boardRef, plain, size, filtered, scoreText, scoreKind,
}) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = boardRef.current;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [boardRef]);
  const single = !!current;
  const detailed = single && width >= 540;
  const split = single && width >= 960 && current.students.length > 1;
  const half = split ? Math.ceil(current.students.length / 2) : 0;
  const hard = useMemo(() => new Set(analysis.plan.problems.hard.flatMap((p) => p.studentIds)), [analysis]);
  const duplicates = useMemo(() => duplicateNameSet(rows), [rows]);
  const context = { ...selection, hard, duplicates, bundles, relBy, flashes, who, pick, plain, detailed, scoreKind, scoreText };
  const titleProps = { analysis, preview, zoomTo, filtered };
  const lanes = !single ? groups : split ? [
    { ...current, students: current.students.slice(0, half) },
    { ...current, students: current.students.slice(half) },
  ] : [current];
  const lines = Math.max(1, ...lanes.map((g) => g.students.length));
  const boardClass = ['class-board', single && 'is-zoom', detailed && 'is-detail',
    plain && 'names-only', !scoreKind && 'no-score', filtered && 'is-filtered'].filter(Boolean).join(' ');
  const navigateClasses = (e) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    zoomTo(groups[(groups.indexOf(current) + step + groups.length) % groups.length].key);
  };
  return (
    <>
      {single && <nav class="roster-tabs" aria-label="크게 볼 반" onKeyDown={navigateClasses}>
        {groups.map((g) => <ClassTitle key={g.key} group={g} active={current.key === g.key} {...titleProps} />)}
      </nav>}
      <div class={boardClass} ref={boardRef} onKeyDown={navigateRoster} style={{ '--name-size': `${size / 16}rem` }}>
        <div class="roster-grid" style={{ '--lanes': lanes.length, '--lines': lines }}>
          {lanes.map((group, i) => {
            const { key, label, students } = group;
            const canMove = !single && canMoveTo(key, selection, bundles, analysis);
            return (
              <section class="class-lane" key={`${key}-${i}`} data-class-no={key}
                aria-label={split ? `${label} ${i ? '뒷부분' : '앞부분'}` : label}>
                <div class="lane-head" data-class-no={key}>
                  {!single && <ClassTitle group={group} {...titleProps} />}
                  {canMove && <MoveHere to={key} move={move} />}
                  <Columns {...{ plain, detailed, scoreKind }} />
                </div>
                <div class="lane-body">
                  {students.map((s, index) => <StudentLine key={s.id} student={s} context={context} index={index} />)}
                  {!students.length && <span class="lane-more">{filtered ? '해당 학생 없음' : '배정된 학생 없음'}</span>}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}
