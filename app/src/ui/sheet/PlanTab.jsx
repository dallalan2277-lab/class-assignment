// PlanTab.jsx — 둘째 탭 "새 반 보기". 위에서 아래로:
// 요약 한 줄 → (담당자) 편성 판 → 문제 목록(누르면 그 학생 줄로) → 반별 현황 표 → 새 반별 학생 표(새 반 바로 고치기).
// 숫자·문제는 모두 지금 표에서 다시 계산한 값(analysis)이다. 저장하지 않는다.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { friendlyError } from '../../collab/backend.mjs';
import { sortStudents } from '../../collab/cells.mjs';
import { problemCounts } from '../../collab/analysis.mjs';
import { GradeToken, Icon, MiniGradeBar, SlidingSeg, GRADES_ASC, fmt1 } from '../components/common.jsx';
import { academicMeanLabel } from '../state/teacherText.mjs';
import { PlanOwner } from './PlanOwner.jsx';
import { classOptions, inClass, jumpToRows, relationsByStudent, seatText, useStableGroups, useTyping } from './shared.jsx';

const KINDS = [['hard', '꼭 고칠 문제'], ['prefer', '되도록 지킬 조건'], ['burden', '지도 부담 쏠림']];

export function PlanTab(props) {
  const { backend, students, relations, analysis, rawSettings, isOwner, who, flashes, view, setView, goInput, openImport, offline, jump, clearJump, auto, setAuto } = props;
  const plan = analysis.plan;
  const c = problemCounts(analysis);
  const k = analysis.settings.classCount;
  const [pending, setPending] = useState(null); // 문제 문장을 눌렀을 때 갈 곳

  const go = (target) => {
    const ids = target.studentIds ?? [];
    if (ids.length && view.cls !== 'all') {
      const shown = new Set(students.filter(inClass(view.cls)).map((s) => s.id));
      if (ids.some((id) => !shown.has(id))) setView({ ...view, cls: 'all' });
    }
    setPending({ ...target, n: Date.now() });
  };
  useEffect(() => {
    if (!pending) return undefined;
    const t = setTimeout(() => {
      const sels = pending.studentIds?.length ? pending.studentIds.map((id) => `[data-plan-id="${id}"]`)
        : (pending.classNos ?? []).map((n) => `[data-class-no="${n}"]`);
      jumpToRows(sels);
      setPending(null);
    }, 30);
    return () => clearTimeout(t);
  }, [pending]);
  // 다른 탭에서 넘어온 "그 학생 줄로 가기"
  useEffect(() => {
    if (jump?.tab !== 'plan') return;
    go({ studentIds: jump.ids }); clearJump();
  }, [jump]);

  if (!analysis.total) {
    return (
      <div class="stack" data-tab="plan">
        <section class="sheet-empty stack" data-screen="plan-empty">
          <h2>아직 학생이 없습니다</h2>
          <p class="muted">{isOwner ? '입력 표에서 명단을 먼저 넣어 주세요.' : '담당 선생님이 명단을 넣으면 여기에 바로 나타납니다.'}</p>
          <div class="row">
            <button type="button" class="btn" onClick={() => goInput({})}>입력 표로 가기</button>
            {isOwner ? <button type="button" class="btn btn--primary" onClick={openImport}>명단 가져오기</button> : null}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div class="stack" data-tab="plan">
      <section class="plan-summary" aria-label="새 반 요약" data-testid="plan-summary"
        data-hard={c.hard} data-prefer={c.prefer} data-burden={c.burden} data-assigned={plan.assigned} data-moved={plan.compare?.moved ?? ''}>
        <p>
          <span>새 반 배정 <strong>{plan.assigned}/{analysis.total}명</strong></span>
          <span> · 꼭 고칠 문제 <strong>{c.hard}건</strong></span>
          <span> · 되도록 조건 <strong>{c.prefer}건</strong></span>
          <span> · 지도 부담 쏠림 <strong>{c.burden}건</strong></span>
          {plan.compare ? <span> · 기초 배정에서 <strong>{plan.compare.moved}명</strong> 변경</span> : null}
        </p>
        {plan.unassignedIds.length ? <p>아직 새 반이 없는 학생 {plan.unassignedIds.length}명이 있습니다.</p> : null}
        {plan.outOfRangeIds.length ? <p>새 반이 학급 수 범위를 벗어난 학생 {plan.outOfRangeIds.length}명이 있습니다.</p> : null}
        {plan.assigned === analysis.total && c.hard === 0 ? <p class="plan-ok" data-testid="plan-ok"><Icon name="ok" size={18} />꼭 고칠 문제가 없습니다</p> : null}
      </section>

      {isOwner ? (
        <PlanOwner backend={backend} students={students} relations={relations} analysis={analysis} rawSettings={rawSettings}
          offline={offline} goInput={goInput} openImport={openImport} auto={auto} setAuto={setAuto} />
      ) : (
        <p class="small muted" data-testid="plan-homeroom-note">자동 편성·표에 반영·엑셀 내려받기는 담당 선생님이 합니다. 아래 표의 새 반 칸은 누구나 고칠 수 있고, 고치면 모든 선생님 화면에 바로 보입니다.</p>
      )}

      {plan.assigned === 0 ? (
        <p class="sheet-empty muted" data-screen="plan-unassigned">{isOwner ? '아직 새 반이 정해진 학생이 없습니다. 위에서 설정을 확인하고 자동 편성을 눌러 주세요.' : '아직 새 반이 정해진 학생이 없습니다. 담당 선생님이 편성하면 여기에 나타납니다.'}</p>
      ) : (
        <>
          <Problems problems={plan.problems} skipped={analysis.skipped.texts} onGo={go} />
          <ClassStats analysis={analysis} k={k} />
        </>
      )}
      <PlanStudents backend={backend} students={students} relations={relations} analysis={analysis} who={who} flashes={flashes} view={view} setView={setView} />
    </div>
  );
}

function Problems({ problems, skipped, onGo }) {
  const kinds = KINDS.filter(([key]) => problems[key].length);
  if (!kinds.length && !skipped.length) return null;
  return (
    <section class="plan-problems" aria-label="문제 목록" data-testid="plan-problems">
      {kinds.map(([key, label]) => (
        <div key={key} class="plan-problem-group" data-kind={key}>
          <h3 class="sheet-sub-head">{label} <span class="muted">{problems[key].length}건</span></h3>
          <ul>
            {problems[key].map((p, i) => (
              <li key={`${p.code}-${p.relationId ?? i}`}>
                <button type="button" class="plan-problem" data-code={p.code} onClick={() => onGo(p)}>{p.text}</button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {skipped.map((t, i) => <p key={i} class="small muted">{t}</p>)}
    </section>
  );
}

function ScoreCell({ value, total = false }) {
  const signed = value > 0 ? `+${value}` : String(value);
  return <td class={`num ${value < 0 ? 'score-neg' : value > 0 ? 'score-pos' : ''}`}>{total ? <strong>{signed}</strong> : signed}</td>;
}

function ClassStats({ analysis, k }) {
  const plan = analysis.plan;
  const rank = analysis.settings.scoreKind === 'rank';
  const anyUn = plan.classes.some((x) => x.unreviewed);
  const anyScore = plan.classes.some((x) => x.scoreMean != null);
  return (
    <section class="stack" aria-label="반별 현황">
      <h2 class="sheet-sub-head">반별 현황</h2>
      <div class="table-wrap">
        <table class="table plan-stats" data-testid="class-stats">
          <thead>
            <tr>
              <th scope="col">새 반</th><th scope="col" class="num">인원</th><th scope="col" class="num">남</th><th scope="col" class="num">여</th>
              {GRADES_ASC.map((g) => <th key={g} scope="col" class="num"><GradeToken grade={g} /></th>)}
              {anyUn ? <th scope="col" class="num">아직 안 봄</th> : null}
              <th scope="col">등급 분포</th>
              <th scope="col" class="num">음의 합계</th><th scope="col" class="num">양의 합계</th><th scope="col" class="num">총합 점수</th>
              {anyScore ? <th scope="col" class="num">{academicMeanLabel(rank ? 'rank' : 'score')}</th> : null}
            </tr>
          </thead>
          <tbody>
            {plan.classes.map((x) => (
              <tr key={x.classNo} data-class-no={x.classNo} data-size={x.size} data-neg={x.negSum} data-pos={x.posSum} data-total={x.totalScore}>
                <th scope="row">새 {x.classNo}반</th>
                <td class="num">{x.size}</td><td class="num">{x.M}</td><td class="num">{x.F}</td>
                {GRADES_ASC.map((g) => <td key={g} class="num">{x.gradeCounts[String(g)]}</td>)}
                {anyUn ? <td class="num">{x.unreviewed}</td> : null}
                <td><MiniGradeBar grade={Object.fromEntries(GRADES_ASC.map((g) => [g, x.gradeCounts[String(g)]]))} label={`새 ${x.classNo}반 등급 분포`} /></td>
                <ScoreCell value={x.negSum} /><ScoreCell value={x.posSum} /><ScoreCell value={x.totalScore} total />
                {anyScore ? <td class="num">{fmt1(x.scoreMean)}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {plan.unassignedIds.length ? <p class="small" data-testid="unassigned-line">아직 새 반이 없는 학생 {plan.unassignedIds.length}명 — 아래 표 맨 위에 있습니다.</p> : null}
      {plan.outOfRangeIds.length ? <p class="small field-error">새 학급 수({k}개)보다 큰 새 반에 있는 학생이 {plan.outOfRangeIds.length}명 있습니다. 새 반을 고치거나 새 학급 수를 늘려 주세요.</p> : null}
    </section>
  );
}

function PlanStudents({ backend, students, relations, analysis, who, flashes, view, setView }) {
  const [frozen, onTyping] = useTyping();
  const k = analysis.settings.classCount;
  const relBy = useMemo(() => relationsByStudent(relations), [relations]);
  const rows = useMemo(() => { const blank = new Set(analysis.blankRows); return students.filter((s) => !blank.has(s.id)); }, [students, analysis]);
  const opts = classOptions(analysis.input.classes);
  const cls = opts.some((o) => o.value === view.cls) ? view.cls : 'all';
  const list = useMemo(() => rows.filter(inClass(cls)), [rows, cls]);
  const hasBase = rows.some((s) => Number.isInteger(s.baseClass));
  const build = (items) => {
    const m = new Map();
    for (const s of sortStudents(items)) {
      const key = Number.isInteger(s.newClass) ? s.newClass : 'none';
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(s);
    }
    return [...m.keys()].sort((a, b) => (a === 'none' ? -1 : b === 'none' ? 1 : a - b)).map((key) => ({
      key, students: m.get(key),
      label: key === 'none' ? '아직 새 반이 없는 학생' : key > k ? `새 ${key}반(새 학급 수 밖)` : `새 ${key}반`,
    }));
  };
  const groups = useStableGroups(list, build, frozen, [k]);
  const cols = 7 + (hasBase ? 1 : 0);

  return (
    <section class="stack" aria-label="새 반별 학생">
      <div class="row plan-students-head">
        <h2 class="sheet-sub-head">새 반별 학생</h2>
        {opts.length > 2 ? <SlidingSeg class="sheet-classes" aria-label="이전 반으로 거르기" value={cls} onChange={(v) => setView({ ...view, cls: v })} options={opts} /> : null}
      </div>
      <div class="sheet-wrap">
        <table class="sheet plan-sheet" data-testid="plan-students">
          <colgroup>
            <col class="col-name" /><col class="col-gender" /><col class="col-seat" /><col class="col-grade-view" />
            {hasBase ? <col class="col-base" /> : null}<col class="col-newClass" /><col class="col-changed" /><col class="col-relcount" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">이름</th><th scope="col">성별</th><th scope="col">이전 반·번호</th><th scope="col">등급</th>
              {hasBase ? <th scope="col" class="num">기초 반</th> : null}
              <th scope="col">새 반</th><th scope="col">변경</th><th scope="col" class="num">관계</th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.tkey}>
              <tr class="sheet-group">
                <th colSpan={cols} scope="rowgroup" data-group={g.key}>{g.label}<span class="muted small"> · {g.students.length}명</span></th>
              </tr>
              {g.students.map((s) => {
                const changed = Number.isInteger(s.baseClass) && s.newClass !== s.baseClass;
                const nRel = relBy.get(s.id)?.length ?? 0;
                return (
                  <tr key={s.id} data-plan-id={s.id}>
                    <td class="plan-cell">{s.name || '(이름 없음)'}</td>
                    <td class="plan-cell">{s.gender || '—'}</td>
                    <td class="plan-cell">이전 {seatText(s)}</td>
                    <td class="plan-cell">{Number.isInteger(s.grade) ? <GradeToken grade={s.grade} /> : <span class="grade g-un">아직 안 봄</span>}</td>
                    {hasBase ? <td class="plan-cell num">{Number.isInteger(s.baseClass) ? `${s.baseClass}반` : '—'}</td> : null}
                    <NewClassCell backend={backend} student={s} k={k} flash={flashes[`${s.id}:newClass`]} who={who} onTyping={onTyping} />
                    <td class="plan-cell">{changed ? <span class="badge badge--info">변경</span> : ''}</td>
                    <td class="plan-cell num">{nRel ? `${nRel}건` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
        {!groups.length ? <p class="sheet-gate muted">이 반에는 학생이 없습니다.</p> : null}
      </div>
    </section>
  );
}

/** 새 반 칸: 고르면 바로 저장(updateCell). 다른 선생님이 고치면 입력 표와 같은 방식으로 잠깐 강조. */
function NewClassCell({ backend, student, k, flash, who, onTyping }) {
  const [error, setError] = useState('');
  const id = `${student.id}:newClass`;
  const v = student.newClass;
  const max = Math.max(k || 0, Number.isInteger(v) ? v : 0);
  useEffect(() => () => onTyping(id, false), []);
  const lastBy = student.updatedBy && student.updatedField === 'newClass' ? `마지막 수정: ${who(student.updatedBy)}` : undefined;
  const cls = ['cell', 'cell-newClass', flash ? 'is-remote' : '', error ? 'is-error' : ''].filter(Boolean).join(' ');
  return (
    <td class={cls} title={lastBy}>
      <select class="sheet-select" value={Number.isInteger(v) ? String(v) : ''} data-cell={id} data-col="newClass"
        aria-label={`${student.name || '학생'} 새 반`} onFocus={() => onTyping(id, true)} onBlur={() => onTyping(id, false)}
        onChange={(e) => {
          const raw = e.currentTarget.value;
          const n = raw === '' ? null : Number(raw);
          if (n === v) return;
          setError('');
          backend.updateCell(student.id, 'newClass', n).catch((x) => setError(friendlyError(x)));
        }}>
        <option value="">—</option>
        {Array.from({ length: max }, (_, i) => <option key={i + 1} value={String(i + 1)}>{`새 ${i + 1}반`}</option>)}
      </select>
      {flash ? <span class="cell-by" data-testid="cell-by">{who(flash.by)}</span> : null}
      {error ? <p class="cell-error" role="alert">{error}</p> : null}
    </td>
  );
}
