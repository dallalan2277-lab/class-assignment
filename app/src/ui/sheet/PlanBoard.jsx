import { Fragment } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { planComparator } from '../../collab/cells.mjs';
import { decideCellKey } from './gridKeys.mjs';
import { problemCounts } from '../../collab/analysis.mjs';
import { duplicateNameSet, filterInputStudents, markLabels } from '../../collab/derived.mjs';
import { fmt1, fmtGrade, GRADES_ASC, GradeToken, SlidingSeg } from '../components/common.jsx';
import { academicMeanLabel } from '../state/teacherText.mjs';
import { classOptions, gradeClass, gradeLabel, seatText, studentLabel, useStableGroups, useTyping } from './shared.jsx';

export function PlanKpis({ analysis, onShow }) {
  const { plan, total } = analysis;
  const c = problemCounts(analysis);
  const complete = total > 0 && plan.assigned === total;
  const ok = complete && !c.hard;
  const cards = [
    ['hard', '꼭 고칠 문제', c.hard, '건', c.hard ? 'is-bad' : ok ? 'is-ok' : '',
      c.hard ? '해결 필요' : ok ? <span data-testid="plan-ok">문제 없음</span> : '배정 중'],
    ['prefer', '되도록 지킬 조건', c.prefer, '건', c.prefer ? 'is-warn' : '', c.prefer ? '검토 필요' : ''],
    ['burden', '지도 부담 쏠림', complete ? c.burden : '—', complete ? '개 반' : '', c.burden ? 'is-warn' : '', complete ? '' : '배정 후 확인'],
  ];
  if (plan.compare) cards.push(['moved', '기초 배정 변경', plan.compare.moved, '명']);
  if (!complete || !plan.compare) cards.push(['assigned', '새 반 배정', `${plan.assigned}/${total}`, '명']);
  return (
    <section class="plan-kpis" aria-label="새 반 요약" data-testid="plan-summary"
      data-hard={c.hard} data-prefer={c.prefer} data-burden={c.burden} data-assigned={plan.assigned} data-moved={plan.compare?.moved ?? ''}>
      {cards.map(([key, label, value, unit, tone, note]) => (
        <button type="button" key={key} class={`plan-kpi ${tone ?? ''}`} onClick={() => onShow(key)}>
          <span><span class="plan-kpi-label">{label}</span><br /><span class="plan-kpi-value">{value}<small>{unit}</small></span></span>
          {note && <span class="plan-kpi-note">{note}</span>}
        </button>
      ))}
    </section>
  );
}

const NEG = [-4, -3, -2, -1], POS = [1, 2, 3];
const count = (x, grades) => grades.reduce((n, g) => n + x.gradeCounts[g], 0);
function Distribution({ stat, max }) {
  const label = GRADES_ASC.map((g) => `${fmtGrade(g)} 등급 ${stat.gradeCounts[g]}명`).join(', ');
  const segments = (grades) => grades.map((g) => <span key={g} class={`div-seg ${gradeClass(g)}`} style={{ width: `${100 * stat.gradeCounts[g] / max}%` }} />);
  return (
    <div class="div-bar" role="img" aria-label={`새 ${stat.classNo}반 등급 분포, ${label}`} title={label}>
      <span class="div-neg">{segments(NEG)}</span><span class="div-axis" /><span class="div-pos">{segments(POS)}</span>
    </div>
  );
}

const BANDS = [['상', 'is-top'], ['중', 'is-mid'], ['하', 'is-low']];
function AcademicBar({ stat, max }) {
  const label = BANDS.map(([name], i) => `${name} ${stat.bands[i]}명`).join(', ');
  return (
    <div class="acad-bar" role="img" aria-label={`새 ${stat.classNo}반 학업 분포, ${label}`} title={label}>
      {BANDS.map(([, cls], i) => <span key={cls} class={`acad-seg ${cls}`} style={{ width: `${100 * stat.bands[i] / max}%` }} />)}
    </div>
  );
}

function ScoreCell({ value, total = false }) {
  const signed = value > 0 ? `+${value}` : String(value);
  return <td class={`num ${value < 0 ? 'score-neg' : value > 0 ? 'score-pos' : ''}`}>{total ? <strong>{signed}</strong> : signed}</td>;
}

export function ClassBalanceTable({ analysis, anyScore, onGo }) {
  const { plan, settings } = analysis;
  const [expanded, setExpanded] = useState(null);
  const open = expanded ?? settings.classCount <= 6;
  const anyUn = plan.classes.some((x) => x.unreviewed);
  const burden = new Set(plan.problems.burden.flatMap((p) => p.classNos));
  const max = Math.max(1, ...plan.classes.flatMap((x) => [count(x, NEG), count(x, POS)]));
  const bands = anyScore && plan.classes.length > 0 && plan.classes.every((x) => x.bands);
  const bandMax = bands ? Math.max(1, ...plan.classes.map((x) => x.bands[0] + x.bands[1] + x.bands[2])) : 1;
  const bandHelp = `학년 전체를 ${settings.scoreKind === 'rank' ? '석차' : '성적'}순으로 3등분한 상·중·하 인원입니다. 자동 편성이 반마다 맞추는 기준과 같습니다.`;
  return (
    <section class="plan-balance" aria-label="반별 현황">
      <div class="plan-balance-head">
        <h3>반별 균형</h3>
        {plan.unassignedIds.length > 0 && <span class="small" data-testid="unassigned-line">아직 새 반이 없는 학생 {plan.unassignedIds.length}명</span>}
        {plan.outOfRangeIds.length > 0 && <span class="small field-error">새 학급 수({settings.classCount}개) 밖에 {plan.outOfRangeIds.length}명이 있습니다. 새 반이나 학급 수를 고쳐 주세요.</span>}
        <button type="button" class="btn btn--ghost" style={{ minHeight: '28px', paddingBlock: 0, fontSize: 'var(--fs-sm)' }}
          aria-expanded={open} aria-controls="balance-rows" onClick={() => setExpanded(!open)}>{open ? '접기' : '펼치기'}</button>
      </div>
      <div id="balance-rows" hidden={!open} style={{ overflow: 'auto', maxHeight: 'clamp(60px, 100dvh - 540px, 16rem)' }}>
        <table class="balance-table" data-testid="class-stats">
          <thead style={{ position: 'sticky', top: 0 }}><tr>
            <th scope="col">새 반</th><th scope="col">인원</th><th scope="col">남/여</th>
            {GRADES_ASC.map((g) => <th key={g} scope="col">{fmtGrade(g)}</th>)}
            <th scope="col" style={{ textAlign: 'center' }}>음(−) ◀ 0 ▶ 양(+) · 인원</th>
            <th scope="col">음의 합계</th><th scope="col">양의 합계</th><th scope="col">총합 점수</th>
            {anyUn && <th scope="col">아직 안 봄</th>}
            {bands && <th scope="col" title={bandHelp}>상/중/하</th>}
            {bands && <th scope="col" class="acad-head" title={bandHelp}>
              <span class="acad-key">학업{BANDS.map(([name, cls]) => <span key={cls}><i class={`acad-seg ${cls}`} aria-hidden="true" />{name}</span>)}</span>
            </th>}
            {anyScore && <th scope="col">{academicMeanLabel(settings.scoreKind)}</th>}
          </tr></thead>
          <tbody>{plan.classes.map((x) => (
            <tr key={x.classNo} data-class-no={x.classNo} data-size={x.size} data-neg={x.negSum} data-pos={x.posSum} data-total={x.totalScore} style={{ cursor: 'pointer' }}
              onClick={() => onGo({ classNos: [x.classNo] })}>
              <th scope="row">
                <button type="button" style={{ background: 'none', border: 0, padding: 0, color: 'var(--accent)', font: 'inherit', cursor: 'pointer' }}>새 {x.classNo}반</button>
                {burden.has(x.classNo) && <span class="small plan-note"> 쏠림</span>}
              </th>
              <td>{x.size}</td><td>{x.M}/{x.F}</td>
              {GRADES_ASC.map((g) => <td key={g}>{x.gradeCounts[g]}</td>)}
              <td class="is-bar"><Distribution stat={x} max={max} /></td>
              <ScoreCell value={x.negSum} /><ScoreCell value={x.posSum} /><ScoreCell value={x.totalScore} total />
              {anyUn && <td>{x.unreviewed}</td>}
              {bands && <td data-bands={x.bands.join('/')}>{x.bands.join('/')}</td>}
              {bands && <td class="is-acad"><AcademicBar stat={x} max={bandMax} /></td>}
              {anyScore && <td>{fmt1(x.scoreMean)}</td>}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}

const classText = (n) => n == null ? '미배정' : `새 ${n}반`;
function scoreText(value, kind) {
  if (!kind || !Number.isFinite(value)) return '';
  const number = Number.isInteger(value) ? String(value) : fmt1(value);
  return kind === 'rank' ? `${number}등` : number;
}

function groupRows(items, k, includeEmpty, order, scoreKind) {
  const groups = new Map();
  if (includeEmpty) for (let i = 1; i <= k; i++) groups.set(i, []);
  for (const s of items) {
    const key = s.newClass ?? 'none';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const compare = planComparator(order, scoreKind);
  for (const students of groups.values()) students.sort(compare);
  return [...groups].sort(([a], [b]) => (a === 'none' ? -1 : b === 'none' ? 1 : a - b))
    .map(([key, students]) => ({ key, students, label: key === 'none' ? '미배정' : key > k ? `새 ${key}반(범위 밖)` : classText(key) }));
}

export function PlanMain({ mode, changeView, planCls, setPlanCls, query, setQuery, rows, analysis, selection, clear, openPreview, order, setOrder, showScore, reviewTools, focused, toggleFocus, ...props }) {
  const scoreKind = showScore ? analysis.settings.scoreKind : null;
  const options = classOptions(analysis.input.classes);
  const cls = options.some((o) => o.value === planCls) ? planCls : 'all';
  const { items } = useMemo(() => filterInputStudents(rows, { range: cls, query }), [rows, cls, query]);
  const { a, b, target } = selection;
  const label = (s) => `${s.name || seatText(s)} · ${classText(s.newClass)}`;
  const hint = selection.hint || (props.bundles.get(a?.id)?.incomplete
    ? '배정된 학생이나 반 머리의 ‘여기로 옮기기’를 눌러 반을 고르세요.'
    : '다른 반 학생을 눌러 맞교환하거나 옮길 반을 고르세요.');
  const k = analysis.settings.classCount;
  return (
    <section class="plan-main" aria-label="새 반별 학생">
      <div class="plan-main-head">
        <div class="row">
          <h3>새 반별 학생</h3>
          <SlidingSeg aria-label="보기 방식" value={mode} onChange={changeView}
            options={[{ value: 'board', label: '보드' }, { value: 'table', label: '표' }]} />
          {toggleFocus && <button type="button" class="btn plan-focus" aria-pressed={focused} onClick={toggleFocus}>
            {focused ? '집중 해제' : '명단 집중'}
          </button>}
        </div>
        {reviewTools}
        <div class="row plan-filters">
          <input class="input" type="search" aria-label="학생 검색" placeholder="이름 또는 2-15" value={query}
            style={{ width: '10rem' }} onInput={(e) => setQuery(e.currentTarget.value)} />
          <select class="input" aria-label="이전 반으로 거르기" style={{ width: 'auto' }} value={String(cls)}
            onChange={(e) => setPlanCls(options[e.currentTarget.selectedIndex].value)}>
            {options.map((o) => <option key={o.value} value={String(o.value)}>{o.value === 'all' ? '이전 반 전체' : o.label}</option>)}
          </select>
          <select class="input" aria-label="정렬" style={{ width: 'auto' }} value={order} onChange={(e) => setOrder(e.currentTarget.value)}>
            <option value="seat">이전 반·번호순</option>
            <option value="gradeHigh">등급 높은 순</option>
            <option value="gradeLow">등급 낮은 순</option>
            {scoreKind && <option value="score">{scoreKind === 'rank' ? '석차 앞선 순' : '성적 높은 순'}</option>}
          </select>
        </div>
      </div>
      {mode === 'board'
        ? <ClassBoard {...props} order={order} scoreKind={scoreKind} rows={rows} analysis={analysis} items={items} selection={selection} />
        : <PlanTable {...props} order={order} scoreKind={scoreKind} k={k} rows={rows} list={items} hasBase={rows.some((s) => Number.isInteger(s.baseClass))} />}
      <div class="plan-main-foot">
        <span role="status">
          {items.length !== rows.length && <strong>검색 결과 {items.length}명 · </strong>}
          {a ? <>{label(a)}{b ? ` ↔ ${label(b)}` : target ? ` → ${classText(target)}` : ` 선택됨 · ${hint}`}</>
            : mode === 'board' ? '학생을 선택하면 이동이나 맞교환 결과를 미리 볼 수 있습니다.' : '새 반을 고르면 모든 선생님 화면에 바로 반영됩니다.'}
        </span>
        {a && <div class="row">
          {openPreview && <button type="button" class="btn" onClick={openPreview}>미리 보기</button>}
          <button type="button" class="btn" onClick={clear}>선택 해제</button>
        </div>}
      </div>
    </section>
  );
}

export function ClassBoard({ rows, items, analysis, bundles, relBy, selection, pick, move, preview, flashes, who, order, scoreKind, compare }) {
  const { a, b } = selection;
  const k = analysis.settings.classCount;
  const groups = useMemo(() => groupRows(rows, k, true, order, scoreKind), [rows, k, order, scoreKind]);
  const matches = new Set(items.map((s) => s.id));
  const hard = new Set(analysis.plan.problems.hard.flatMap((p) => p.studentIds));
  const duplicates = duplicateNameSet(rows);
  return (
    <div class="class-board" style={compare ? { '--lane-rows': Math.max(1, ...groups.map((g) => g.students.length)) } : undefined}>
      {groups.map(({ key, label, students }) => {
        const stat = analysis.plan.classes[key - 1];
        const after = preview?.classes[key]?.after;
        const canMove = a && !b && stat && (a.newClass !== key || bundles.get(a.id)?.split || bundles.get(a.id)?.incomplete);
        return (
          <section class="class-lane" key={key} data-class-no={key} aria-label={label}>
            <div class="lane-head" data-class-no={key} style={{ flexWrap: 'wrap', gap: '3px', paddingInline: 'var(--sp-2)' }}>
              <span class="lane-title">{label}</span>
              {(!compare || !canMove) && <span class="lane-count">{students.length}{after && after.size !== students.length && ` → ${after.size}`}명
                {stat && ` · 남${stat.M} 여${stat.F}`}</span>}
              {canMove && <button type="button" class="btn" aria-label={`여기로 옮기기 · 새 ${key}반`}
                style={{ width: compare ? 'auto' : '100%', minHeight: '28px', fontSize: 'var(--fs-sm)' }} onClick={() => move(key)}>여기로 옮기기</button>}
            </div>
            <div class="lane-body">
              {students.map((s) => {
                const conflict = hard.has(s.id);
                const fixed = relBy.get(s.id)?.some((r) => r.type === 'fixed');
                const bundle = bundles.get(s.id)?.size > 1;
                const changed = s.baseClass != null && s.newClass !== s.baseClass;
                const flags = [conflict && '!', fixed && '고정', bundle && '묶음', changed && '변경'].filter(Boolean);
                const picked = a?.id === s.id ? 'is-picked-a' : b?.id === s.id ? 'is-picked-b' : '';
                const flash = flashes[`${s.id}:newClass`];
                const cls = ['student-card', picked, conflict ? 'is-conflict' : changed ? 'is-moved' : '',
                  !matches.has(s.id) && 'is-dim', flash && 'is-remote'].filter(Boolean).join(' ');
                const marks = markLabels(s, duplicates);
                const sameName = marks.includes('동명이인');
                const score = scoreText(s.score, scoreKind);
                const scoreEl = score && <span class="card-score">{score}</span>;
                const flagEls = flags.map((flag) => <span class="card-flag" key={flag}>{flag}</span>);
                const inlineMark = compare && flags.length === 1;
                const title = [studentLabel(s), ...marks, gradeLabel(s.grade), score && `${scoreKind === 'rank' ? '석차' : '성적'} ${score}`,
                  ...flags.map((f) => f === '!' ? '꼭 고칠 문제' : f),
                  flash && `${who(flash.by)} 선생님이 수정`].filter(Boolean).join(' · ');
                return (
                  <button type="button" key={s.id} data-plan-id={s.id} class={cls} aria-pressed={!!picked} title={title}
                    aria-label={title} onClick={() => pick(s.id)} style={{ scrollMarginTop: '4rem', flexDirection: 'column',
                      justifyContent: 'center', gap: '2px',
                      background: flash && !picked ? 'var(--warn-bg)' : undefined }}>
                    <span class="card-top">
                      <span class="card-seat" style={{ fontWeight: sameName ? 700 : undefined }}>{s.prevClass ?? '?'}-{s.number ?? '?'}</span>
                      <span class="card-name" title={studentLabel(s)}>{s.name || '(이름 없음)'}</span>
                      {inlineMark && flagEls}
                      {compare && scoreEl}
                      <span class={`card-grade ${gradeClass(s.grade)}`} title={gradeLabel(s.grade)}>{s.grade == null ? '—' : fmtGrade(s.grade)}</span>
                    </span>
                    {((!compare && score) || (!inlineMark && flags.length > 0) || marks.length > 0) && <span class="card-flags">
                      {!compare && scoreEl}
                      {!inlineMark && flagEls}
                      {marks.map((mark) => <span class="mark-chip" key={mark}>{mark}</span>)}
                    </span>}
                  </button>
                );
              })}
              {!students.length && <span class="lane-more">배정된 학생 없음</span>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export function PlanTable({ rows, list, k, hasBase, relBy, flashes, who, changeCell, warnings, undo, offline, busy, targetClass, order, scoreKind }) {
  const [frozen, onTyping] = useTyping();
  const groups = useStableGroups(list, (items) => groupRows(items, k, false, order, scoreKind), frozen, [k, order, scoreKind]);
  const cols = 7 + (hasBase ? 1 : 0) + (scoreKind ? 1 : 0);
  const duplicates = duplicateNameSet(rows);
  return (
    <div class="sheet-wrap">
      <table class="sheet plan-sheet" data-testid="plan-students">
        <colgroup>
          <col class="col-name" /><col class="col-gender" /><col class="col-seat" /><col class="col-grade-view" />
          {scoreKind && <col class="col-score" />}
          {hasBase ? <col class="col-base" /> : null}<col class="col-newClass" /><col class="col-changed" /><col class="col-relcount" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">이름</th><th scope="col">성별</th><th scope="col">이전 반·번호</th><th scope="col">등급</th>
            {scoreKind && <th scope="col" class="num">{scoreKind === 'rank' ? '석차' : '성적'}</th>}
            {hasBase ? <th scope="col" class="num">기초 반</th> : null}
            <th scope="col">새 반</th><th scope="col">변경</th><th scope="col" class="num">관계</th>
          </tr>
        </thead>
        {targetClass && !groups.some((g) => g.key === targetClass) && (
          <tbody><tr class="sheet-group" data-class-no={targetClass}>
            <th colSpan={cols} scope="rowgroup" data-group={targetClass} style={{ background: 'var(--warn-bg)' }}>새 {targetClass}반 · 0명</th>
          </tr></tbody>
        )}
        {groups.map((g) => (
          <tbody key={g.tkey}>
            <tr class="sheet-group" data-class-no={g.key}>
              <th style={{ background: targetClass === g.key ? 'var(--warn-bg)' : undefined }} colSpan={cols} scope="rowgroup" data-group={g.key}>{g.label}<span class="muted small"> · {g.students.length}명</span></th>
            </tr>
            {g.students.map((s) => {
              const changed = Number.isInteger(s.baseClass) && s.newClass !== s.baseClass;
              const nRel = relBy.get(s.id)?.length ?? 0;
              return (
                <Fragment key={s.id}>
                  <tr data-plan-id={s.id}>
                    <td class="plan-cell">{s.name || '(이름 없음)'}{markLabels(s, duplicates).map((mark) => <span class="mark-chip" key={mark}>{mark}</span>)}</td>
                    <td class="plan-cell">{s.gender || '—'}</td>
                    <td class="plan-cell">이전 {seatText(s)}</td>
                    <td class="plan-cell">{Number.isInteger(s.grade) ? <GradeToken grade={s.grade} /> : <span class="grade g-un">아직 안 봄</span>}</td>
                    {scoreKind && <td class="plan-cell num">{scoreText(s.score, scoreKind) || '—'}</td>}
                    {hasBase ? <td class="plan-cell num">{Number.isInteger(s.baseClass) ? `${s.baseClass}반` : '—'}</td> : null}
                    <NewClassCell change={changeCell} student={s} k={k} flash={flashes[`${s.id}:newClass`]} who={who} onTyping={onTyping} />
                    <td class="plan-cell">{changed ? <span class="badge badge--info">변경</span> : ''}</td>
                    <td class="plan-cell num">{nRel ? `${nRel}건` : '—'}</td>
                  </tr>
                  {warnings[s.id] && <tr><td colSpan={cols}>
                    <div class="row small" role="alert" style={{ padding: '6px 10px', background: 'var(--warn-bg)' }}>
                      <span class="plan-note">{warnings[s.id].message}</span>
                      {warnings[s.id].entry && <button type="button" class="btn" disabled={busy || offline}
                        onClick={() => undo(warnings[s.id].entry)}>되돌리기</button>}
                      {offline && <span>다시 연결한 뒤 되돌릴 수 있습니다.</span>}
                    </div>
                  </td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        ))}
      </table>
      {!list.length ? <p class="sheet-gate muted">조건에 맞는 학생이 없습니다.</p> : null}
    </div>
  );
}

function navigateNewClass(e) {
  // gridKeys에서 등급과 성별은 같은 선택 목록 동작을 쓴다.
  const { action } = decideCellKey({ kind: 'grade', key: e.key, keyCode: e.keyCode, isComposing: e.isComposing,
    shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey });
  if (action !== 'move_down' && action !== 'move_up') return;
  e.preventDefault();
  const cell = e.currentTarget;
  const cells = [...cell.closest('table').querySelectorAll('select[data-col="newClass"]')];
  cells[cells.indexOf(cell) + (action === 'move_down' ? 1 : -1)]?.focus();
}

function NewClassCell({ change, student, k, flash, who, onTyping }) {
  const id = `${student.id}:newClass`;
  const v = student.newClass;
  const max = Math.max(k || 0, Number.isInteger(v) ? v : 0);
  useEffect(() => () => onTyping(id, false), []);
  const lastBy = student.updatedBy && student.updatedField === 'newClass' ? `마지막 수정: ${who(student.updatedBy)}` : undefined;
  const cls = ['cell', 'cell-newClass', flash ? 'is-remote' : ''].filter(Boolean).join(' ');
  return (
    <td class={cls} title={lastBy}>
      <select class="sheet-select" value={Number.isInteger(v) ? String(v) : ''} data-cell={id} data-col="newClass"
        onKeyDown={navigateNewClass}
        aria-label={`${student.name || '학생'} 새 반`} onFocus={() => onTyping(id, true)} onBlur={() => onTyping(id, false)}
        onChange={(e) => {
          const raw = e.currentTarget.value;
          const n = raw === '' ? null : Number(raw);
          if (n === v) return;
          change(student, n);
        }}>
        <option value="">—</option>
        {Array.from({ length: max }, (_, i) => <option key={i + 1} value={String(i + 1)}>{`새 ${i + 1}반`}</option>)}
      </select>
      {flash ? <span class="cell-by" data-testid="cell-by">{who(flash.by)}</span> : null}
    </td>
  );
}
