// RepairDashboard.jsx — [G2A] 보정 결과 현황판(S4 맨 위, 보정 방식).
// 언제나 compareToBase(기초 배정안, 지금 편성안)를 다시 계산한 값으로 그린다(직접 고친 뒤에도 그대로 맞음).
// 세 질문에 답한다: 무엇이 문제였는가 / 누구를 교환해 해결했는가 / 교환한 뒤 다른 문제는 없는가
// 근거는 검증기 reasons 에서만 만들고, 등급·석차 값은 문장에 넣지 않는다(표의 반 평균은 숫자로만 보여 준다).
import { violationLines, preferBrokenText, studentReasonTexts, counterpartText, EXCHANGE_KIND_TEXT, criteriaViolationText, academicWord, repairMinimalityLines, SOFT_TIME_LIMIT_TEXT, repairEditedNote, meanChangeCell, burdenCriteriaText } from '../state/teacherText.mjs';
import { actions } from '../state/appStore.mjs';
import { ComparisonRail, warningText } from './MetricsTable.jsx';
import { CLASSIC_GRADES_ASC as GRADES_ASC, fmtGrade, RollingNumber } from './common.jsx';

const pct = (r) => `${(Math.round(r * 1000) / 10).toFixed(1)}%`;

function KeepBar({ kept, moved }) {
  const total = kept + moved || 1;
  return (
    <div class="keep-bar" aria-hidden="true">
      <span class="keep-bar-kept" style={{ flexGrow: kept / total }} />
      {moved ? <span class="keep-bar-moved" style={{ flexGrow: moved / total }} /> : null}
    </div>
  );
}

/**
 * 이동 인원 문장(확인 여부 셋을 구분: teacherText.repairMinimalityLines).
 * [F4] 직접 고친 안(또는 그 복제본)이면 지금 안의 설명처럼 쓰지 않는다: 제목을 '처음 자동 보정 때의 설명'으로 따로 달고,
 *      증명 문장은 '자동 보정 직후 기준'임을 밝히며, 그 뒤 직접 옮긴 학생 수(지금 비교표 기준)를 붙인다.
 */
function MinimalityBlock({ meta, ctx }) {
  if (!meta || meta.mode !== 'repair') return null;
  const lines = repairMinimalityLines(meta);
  if (!lines.length) return null;
  if (!ctx.edited) return <p>{lines.join(' ')}</p>;
  return (
    <div class="subblock" data-testid="repair-auto-explain">
      <h3>처음 자동 보정 때의 설명</h3>
      <p>자동 보정 직후 기준: {lines.join(' ')}</p>
      <p class="strong">{repairEditedNote(ctx)}</p>
    </div>
  );
}

function ProblemTable({ cmp }) {
  const rows = [
    ['꼭 고쳐야 할 문제(필수 조건 위반)', cmp.hard],
    ['권장 조건 충돌', cmp.prefer],
    ['지도 부담 쏠림', cmp.burden],
  ];
  return (
    <div class="table-wrap">
      <table class="table">
        <caption class="sr-only">기초 배정안의 문제와 지금 남은 문제</caption>
        <thead><tr><th scope="col">문제 종류</th><th scope="col" class="num">기초 배정안</th><th scope="col" class="num">해결</th><th scope="col" class="num">남음</th><th scope="col" class="num">새로 생김</th></tr></thead>
        <tbody>
          {rows.map(([name, d]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td class="num">{d.before.length}건</td>
              <td class="num">{d.resolved.length}건</td>
              <td class={`num${d.remaining.length ? ' cell-warn' : ''}`}>{d.remaining.length}건</td>
              <td class={`num${d.created.length ? ' cell-warn' : ''}`}>{d.created.length}건</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Exchanges({ cmp, L, names, unit, base, plan }) {
  if (!cmp.exchanges.length) return <p class="muted">기초 배정과 반이 달라진 학생이 없습니다.</p>;
  return (
    <ul class="stack" style={{ listStyle: 'none', padding: 0 }}>
      {cmp.exchanges.map((ex, i) => (
        <li key={ex.studentIds.join(',')} class="subblock">
          <p class="row">
            <strong>{i + 1}. {EXCHANGE_KIND_TEXT[ex.kind] ?? '이동'}</strong>
            <span class="muted">{ex.classIds.map(L.target).join(' · ')} · {ex.studentIds.length}명</span>
          </p>
          <ul class="stack" style={{ listStyle: 'none', padding: 0, gap: '6px' }}>
            {ex.studentIds.map((id) => {
              const counterpart = ex.reasons.length > 0 && ex.roles?.[id] === 'counterpart';
              return (
                <li key={id} class="dev-line">
                  <span>
                    <strong>{L.studentFull(id)}</strong> — 기초 {L.target(base[id])} → 지금 {L.target(plan.assignment[id])}
                    {counterpart ? <span class="badge" style={{ marginLeft: '8px' }}>함께 바꾼 학생</span> : null}
                    <br />
                    <span class="small">{counterpart ? counterpartText(unit) : studentReasonTexts(ex, id, names, unit).join(' ')}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ul>
  );
}

function Verify({ cmp, names, L, unit }) {
  const hardAfter = cmp.hard.after;
  const created = cmp.hard.created.length + cmp.prefer.created.length + cmp.burden.created.length;
  const remainingPrefer = cmp.prefer.after.map((b) => preferBrokenText(b, names));
  const remainingBurden = cmp.burden.after.map((w) => warningText(w, L.target));
  const crit = cmp.criteriaCheck;
  return (
    <div class="stack">
      <p class="row">
        <span class={`badge ${hardAfter.length ? 'badge--err' : 'badge--ok'}`}>{hardAfter.length ? `필수 조건 위반 ${hardAfter.length}건 ✖` : '필수 조건 위반 0건 ✔'}</span>
        <span class={`badge ${created ? 'badge--warn' : 'badge--ok'}`}>{created ? `새로 생긴 문제 ${created}건` : '새로 생긴 문제 0건 ✔'}</span>
        <span class={`badge ${crit.ok ? 'badge--ok' : 'badge--warn'}`}>{crit.ok ? '보정 기준 안 ✔' : `보정 기준을 벗어난 곳 ${crit.violations.length}건`}</span>
      </p>
      {hardAfter.length ? <ul class="viol-list">{violationLines(hardAfter, names).map((t, i) => <li key={i}>{t}</li>)}</ul> : null}
      {!crit.ok ? <ul>{crit.violations.map((v, i) => <li key={i}>{criteriaViolationText(v, names, unit)}</li>)}</ul> : null}
      {remainingPrefer.length || remainingBurden.length ? (
        <div class="stack">
          <p class="strong">아직 남아 있는 권장 조건 충돌·지도 부담 쏠림 {remainingPrefer.length + remainingBurden.length}건(꼭 지킬 조건은 아닙니다)</p>
          <ul>{[...remainingPrefer, ...remainingBurden].slice(0, 12).map((t, i) => <li key={i}>{t}</li>)}</ul>
        </div>
      ) : <p class="small muted">남아 있는 권장 조건 충돌이나 지도 부담 쏠림이 없습니다.</p>}
    </div>
  );
}

/** 기초 → 지금 칸. 달라졌으면 글자("12 → 13")와 표시를 함께 쓴다(색만으로 구분하지 않음). */
function Cell({ a, b, f = (x) => x }) {
  const same = a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9);
  return same
    ? <td class="num">{f(a)}</td>
    : <td class="num cell-changed">{f(a)} → {f(b)}<span class="sr-only"> (달라짐)</span></td>;
}
/** [F4] 반 평균 칸: 반올림하면 같은 숫자로 보이면 자릿수를 늘리고, 그래도 같으면 '거의 같음(0.1 미만)' */
function MeanCell({ a, b }) {
  const m = meanChangeCell(a, b);
  if (m.same) return <td class="num">{m.text}</td>;
  if (m.tiny) return <td class="num cell-changed">{m.text}<span class="sr-only"> (아주 조금 달라짐)</span></td>;
  return <td class="num cell-changed">{m.before} → {m.after}<span class="sr-only"> (달라짐)</span></td>;
}

function ClassTable({ cmp, L, unit }) {
  const word = academicWord(unit);
  return (
    <div class="table-wrap">
      <table class="table">
        <caption class="sr-only">새 반별 기초 배정과 지금의 인원·남녀·평균·등급 분포</caption>
        <thead>
          <tr>
            <th scope="col">새 반</th><th scope="col" class="num">인원</th><th scope="col" class="num">남</th><th scope="col" class="num">여</th>
            {word ? <th scope="col" class="num">평균 {word}</th> : null}
            {GRADES_ASC.map((g) => <th scope="col" class="num" key={g}>{fmtGrade(g)}</th>)}
          </tr>
        </thead>
        <tbody>
          {cmp.perClass.map((p) => (
            <tr key={p.classId}>
              <th scope="row">{L.target(p.classId)}</th>
              <Cell a={p.before.size} b={p.after.size} />
              <Cell a={p.before.M} b={p.after.M} />
              <Cell a={p.before.F} b={p.after.F} />
              {word ? <MeanCell a={p.before.acadMean} b={p.after.acadMean} /> : null}
              {GRADES_ASC.map((g) => <Cell key={g} a={p.before.grade?.[g] ?? 0} b={p.after.grade?.[g] ?? 0} />)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StudentTable({ cmp, L, base, plan, changeRows }) {
  const reason = new Map(changeRows.map((r) => [r.studentId, r.reason]));
  const s = (id) => L.byId.get(id);
  return (
    <details class="panel panel--muted" open={cmp.moved <= 20}>
      <summary><strong>학생별 변경 표 ({cmp.moved}명)</strong></summary>
      <div class="table-wrap">
        <table class="table">
          <caption class="sr-only">기초 배정과 반이 달라진 학생</caption>
          <thead><tr><th scope="col">이름</th><th scope="col">이전 반·번호</th><th scope="col">기초 배정 반</th><th scope="col">지금 반</th><th scope="col">근거</th></tr></thead>
          <tbody>
            {cmp.movedStudents.map((m) => (
              <tr key={m.studentId}>
                <th scope="row">{s(m.studentId)?.name ?? L.student(m.studentId)}</th>
                <td>{s(m.studentId) ? `${L.current(s(m.studentId).currentClassId)} ${s(m.studentId).currentNumber}번` : ''}</td>
                <td>{L.target(base[m.studentId])}</td>
                <td>{L.target(plan.assignment[m.studentId])}</td>
                <td class="small" style={{ whiteSpace: 'normal', minWidth: '16rem' }}>{reason.get(m.studentId) ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/**
 * @param {object} p { compare: selectors.baseCompare 결과, ctx: selectors.ctx 결과, L: lookupsOf(project) }
 */
export function RepairDashboard({ compare, ctx, L }) {
  const cmp = compare.comparison;
  const base = compare.base.assignment;
  const unit = compare.criteria?.academicUnit ?? null;
  const names = { student: L.studentFull, cls: L.target };
  const edited = !!ctx.edited;
  return (
    <>
      <section class="panel" aria-labelledby="s4-repair-sum" data-tour="s4-repair-summary">
        <h2 id="s4-repair-sum">기초 배정안과 비교</h2>
        <dl class="repair-kpis">
          {[
            ['전체 학생', cmp.total, '명'], ['기초 배정 유지', cmp.kept, '명'],
            ['변경 학생', cmp.moved, '명'], ['유지율', pct(cmp.keptRatio).slice(0, -1), '%'],
          ].map(([label, value, unit]) => (
            <div key={label}><dt>{label}</dt><dd><RollingNumber value={value} />{unit}</dd></div>
          ))}
        </dl>
        <p>전체 <strong>{cmp.total}명</strong> 중 <strong>{cmp.kept}명</strong>은 기초 배정 그대로, <strong>{cmp.moved}명</strong>을 바꿨습니다(유지 {pct(cmp.keptRatio)}).</p>
        <KeepBar kept={cmp.kept} moved={cmp.moved} />
        <p class="small muted">막대: 진한 부분 = 기초 배정 그대로({cmp.kept}명), 옅은 부분 = 바꾼 학생({cmp.moved}명).{edited ? ' 자동 보정 뒤 직접 고친 결과까지 포함한 숫자입니다.' : ''}</p>
        <MinimalityBlock meta={ctx.meta} ctx={ctx} />
        {!edited && ctx.meta?.burdenBudgetNote ? <p class="banner banner--warn" role="status">{ctx.meta.burdenBudgetNote}</p> : null}
        {ctx.meta?.mode === 'repair' && ctx.meta.softTimeLimited ? (
          <div class="banner banner--warn" role="status">
            <p class="banner-title">{SOFT_TIME_LIMIT_TEXT}</p>
            <div class="row"><button type="button" class="btn" onClick={() => { actions.go('S3'); actions.runRepair({ timeLimitMs: 30000 }); }}>시간을 더 주고 다시 보정(30초)</button></div>
          </div>
        ) : null}
        <h3>무엇이 문제였는가</h3>
        <p class="small muted">{burdenCriteriaText(compare.criteria)}</p>
        <ProblemTable cmp={cmp} />
        <ComparisonRail title="기초 배정의 학급 간 균형 비교" rows={cmp.perClass.map(p => p.before)}
          className={L.target} acad={!!unit} unit={unit} />
      </section>

      <section class="panel" aria-labelledby="s4-repair-who" data-tour="s4-repair-exchanges">
        <h2 id="s4-repair-who">누구를 교환해 해결했는가</h2>
        <p class="small muted">함께 옮겨야 풀리는 학생끼리 묶어 보여 줍니다. '함께 바꾼 학생'은 문제 학생을 옮길 때 인원·남녀 수{academicWord(unit) ? `·${academicWord(unit)}` : ''} 균형을 맞추려고 맞바꾼 상대입니다.</p>
        <Exchanges cmp={cmp} L={L} names={names} unit={unit} base={base} plan={ctx.plan} />
      </section>

      <section class="panel" aria-labelledby="s4-repair-verify" data-tour="s4-repair-verify">
        <h2 id="s4-repair-verify">교환한 뒤 다른 문제는 없는가</h2>
        <p class="small muted">편성 계산과 따로 만든 검증기가 지금 이 안을 처음부터 다시 검사한 결과입니다.</p>
        <Verify cmp={cmp} names={names} L={L} unit={unit} />
      </section>

      <section class="section" aria-labelledby="s4-repair-classes" data-tour="s4-repair-class-table">
        <div class="section-head">
          <h2 id="s4-repair-classes">반별 전후 비교</h2>
          <span class="muted">칸에 '기초 → 지금'이 적힌 곳이 달라진 곳입니다.</span>
        </div>
        <ClassTable cmp={cmp} L={L} unit={unit} />
        {cmp.moved ? <StudentTable cmp={cmp} L={L} base={base} plan={ctx.plan} changeRows={compare.changeRows} /> : null}
      </section>
    </>
  );
}
