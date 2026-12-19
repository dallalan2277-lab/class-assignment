// MetricsTable.jsx — 새 반별 지표 표. 양(+)·음(−)을 따로 보여 준다(둘을 뺀 순합은 화면에 내지 않는다).
// 성적을 쓰지 않는 편성이면 성적 열을 숨기고 안내 한 줄만 보여 준다.
import { fmtGrade, fmt1 } from './common.jsx';
import { academicMeanLabel, sumBurdenText } from '../state/teacherText.mjs';

const range = (list, pick) => {
  const vals = list.map(pick).filter((v) => typeof v === 'number' && Number.isFinite(v));
  return vals.length ? Math.max(...vals) - Math.min(...vals) : null;
};

/** 검증기 경고를 쉬운 문장으로(원문 대신 코드로 다시 쓴다). */
export function warningText(w, className) {
  if (w.code === 'BURDEN_SUM') return sumBurdenText(w, className(w.classId));
  // 검증기는 기대값보다 많은 쪽과 적은 쪽을 모두 경고한다. 적은 쪽을 '몰려 있다'고 쓰지 않는다.
  const few = Number.isFinite(w.count) && Number.isFinite(w.expected) && w.count < w.expected;
  if (w.code === 'EXTREME_CONCENTRATION') return few
    ? `${className(w.classId)}에 ${fmtGrade(w.grade)} 학생이 ${w.count}명뿐입니다(고르게 나누면 반마다 약 ${fmt1(w.expected)}명).`
    : `${className(w.classId)}에 ${fmtGrade(w.grade)} 학생이 ${w.count}명 몰려 있습니다(고르게 나누면 반마다 약 ${fmt1(w.expected)}명).`;
  if (w.code === 'POS_NEG_COUNT_IMBALANCE') return `${className(w.classId)}의 ${w.key === 'pos' ? '양(+)' : '음(−)'} 등급 학생이 ${w.count}명으로 ${few ? '고르게 나눈 것보다 적습니다' : '다른 반과 차이가 큽니다'}(고르게 나누면 약 ${fmt1(w.expected)}명).`;
  if (w.code === 'NET_SUM_MASKS_IMBALANCE') return '합계만 보면 비슷해 보여도, 양(+)·음(−) 학생 수가 한쪽으로 쏠린 반이 있습니다. 위 표의 학생 수 열을 함께 봐 주세요.';
  return w.text ?? '균형을 한 번 더 확인해 주세요.';
}

/** unit: 'rank'(석차) | 'score' | null — 석차를 쓰면 열 이름을 '평균 석차'로 쓴다. */
export function MetricsTable({ report, hard, className, tour, compact = false, unit = null }) {
  const rows = report.perClass;
  const acad = report.academic?.enabled === true;
  const warn = new Set();
  for (const w of report.warnings) {
    if (w.code === 'EXTREME_CONCENTRATION') warn.add(`${w.classId}|g${w.grade}`);
    if (w.code === 'POS_NEG_COUNT_IMBALANCE') warn.add(`${w.classId}|${w.key}`);
  }
  const cell = (cid, key, value) => <td class={`num${warn.has(`${cid}|${key}`) ? ' cell-warn' : ''}`}>{value}{warn.has(`${cid}|${key}`) ? <span class="sr-only"> (쏠림 경고)</span> : null}</td>;
  const soft = report.soft;
  const violations = hard?.violations?.length ?? 0;

  return (
    <div class="stack" data-tour={tour}>
      {!compact && <ComparisonRail rows={rows} className={className} acad={acad} unit={unit} />}
      <div class="table-wrap">
        <table class="table">
          <caption class="sr-only">새 반별 인원·성비·학교생활 등급{acad ? '·성적' : ''} 지표</caption>
          <thead>
            <tr>
              <th scope="col">새 반</th>
              <th scope="col" class="num">인원</th>
              <th scope="col" class="num">남</th>
              <th scope="col" class="num">여</th>
              <th scope="col" class="num" title="+1 ~ +3 등급 학생 수">양(+) 학생 수</th>
              <th scope="col" class="num" title="−1 ~ −3 등급 학생 수">음(−) 학생 수</th>
              <th scope="col" class="num" title="양(+) 등급 숫자를 모두 더한 값">양의 합계</th>
              <th scope="col" class="num" title="음(−) 등급 숫자의 크기를 모두 더한 값">음의 강도 합계</th>
              <th scope="col" class="num">+3</th>
              <th scope="col" class="num">−3</th>
              {acad ? <>
                <th scope="col" class="num" title={unit === 'rank' ? '석차가 있는 학생만으로 낸 평균' : '성적이 있는 학생만으로 낸 평균'}>{academicMeanLabel(unit)}({unit === 'rank' ? '석차' : '성적'} 있는 학생)</th>
                <th scope="col" class="num">상</th>
                <th scope="col" class="num">중</th>
                <th scope="col" class="num">하</th>
                <th scope="col" class="num" title="성적이 없는 학생(0점으로 치지 않음)">성적 없음</th>
              </> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.classId}>
                <th scope="row">{className(p.classId)}</th>
                <td class="num">{p.size}</td>
                <td class="num">{p.M}</td>
                <td class="num">{p.F}</td>
                {cell(p.classId, 'pos', p.pos)}
                {cell(p.classId, 'neg', p.neg)}
                <td class="num">{p.P}</td>
                <td class="num">{p.N}</td>
                {cell(p.classId, 'g3', p.grade[3] ?? 0)}
                {cell(p.classId, 'g-3', p.grade[-3] ?? 0)}
                {acad ? <>
                  <td class="num">{fmt1(p.acadMean)} <span class="muted small">({p.acadValid}명)</span></td>
                  <td class="num">{p.bands?.[0] ?? '—'}</td>
                  <td class="num">{p.bands?.[1] ?? '—'}</td>
                  <td class="num">{p.bands?.[2] ?? '—'}</td>
                  <td class="num">{p.acadMissing ?? 0}</td>
                </> : null}
              </tr>
            ))}
          </tbody>
          {compact ? null : (
            <tfoot>
              <tr>
                <th scope="row" title="가장 많은 반과 가장 적은 반의 차이">반 사이 차이</th>
                <td class="num">{range(rows, (p) => p.size)}</td>
                <td class="num">{range(rows, (p) => p.M)}</td>
                <td class="num">{range(rows, (p) => p.F)}</td>
                <td class="num">{range(rows, (p) => p.pos)}</td>
                <td class="num">{range(rows, (p) => p.neg)}</td>
                <td class="num">{range(rows, (p) => p.P)}</td>
                <td class="num">{range(rows, (p) => p.N)}</td>
                <td class="num">{range(rows, (p) => p.grade[3] ?? 0)}</td>
                <td class="num">{range(rows, (p) => p.grade[-3] ?? 0)}</td>
                {acad ? <>
                  <td class="num">{fmt1(range(rows, (p) => p.acadMean))}</td>
                  <td class="num">{range(rows, (p) => p.bands?.[0])}</td>
                  <td class="num">{range(rows, (p) => p.bands?.[1])}</td>
                  <td class="num">{range(rows, (p) => p.bands?.[2])}</td>
                  <td class="num">{range(rows, (p) => p.acadMissing ?? 0)}</td>
                </> : null}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {acad ? null : <p class="small muted">성적을 쓰지 않는 편성입니다. 성적 열은 숨겼습니다.</p>}
      <p class="row" data-tour={tour ? 's4-hard-summary' : undefined}>
        {violations === 0
          ? <span class="badge badge--ok">필수 조건 모두 지킴 ✔</span>
          : <span class="badge badge--err">필수 조건 위반 {violations}건 ✖</span>}
        <span class="badge">분리 권장 {soft.preferSeparate.satisfied}/{soft.preferSeparate.total}건 지킴</span>
        <span class="badge">동반 권장 {soft.preferTogether.satisfied}/{soft.preferTogether.total}건 지킴</span>
      </p>
      {report.warnings.length && !compact ? (
        <div class="banner banner--warn" role="status">
          <p class="banner-title">쏠림 경고 {report.warnings.length}건 — 표에서 노란 칸으로 표시했습니다.</p>
          <ul>{report.warnings.map((w, i) => <li key={i}>{warningText(w, className)}</li>)}</ul>
        </div>
      ) : null}
    </div>
  );
}

// 지표마다 최솟값과 최댓값을 양 끝에 놓는다. 같은 값은 한 점에 묶어 모든 반을 읽을 수 있게 한다.
export function ComparisonRail({ rows, className, acad, unit, title = '학급 간 균형 비교' }) {
  const metrics = [['size', '인원'], ['M', '남'], ['F', '여'], ['pos', '양(+) 학생 수'],
    ['neg', '음(−) 학생 수'], ['P', '양의 합계'], ['N', '음의 강도 합계']];
  if (acad) metrics.push(['acadMean', academicMeanLabel(unit)]);
  return (
    <details class="balance-rails">
      <summary>{title}</summary>
      <p class="small muted">항목마다 가장 작은 값은 왼쪽, 가장 큰 값은 오른쪽입니다. 모두 같으면 가운데에 모입니다. 점에 마우스를 올리거나 키보드로 이동해 반별 값을 보세요.</p>
      {metrics.map(([key, label]) => {
        const groups = new Map();
        const format = v => key === 'acadMean' ? fmt1(v) : v;
        for (const r of rows) {
          if (!Number.isFinite(r[key])) continue;
          const displayed = Number(format(r[key]));
          if (!groups.has(displayed)) groups.set(displayed, []);
          groups.get(displayed).push(className(r.classId));
        }
        if (!groups.size) return null;
        const min = Math.min(...groups.keys()), max = Math.max(...groups.keys());
        return (
          <div class="balance-line" key={key}>
            <strong>{label}</strong><span class="num">{format(min)}</span>
            <div class="balance-track">
              {[...groups].sort(([a], [b]) => a - b).map(([v, names]) => {
                const pos = max === min ? 50 : (v - min) * 100 / (max - min);
                const text = `${names.join(' · ')}  ${label} ${format(v)}`;
                return <span key={v} class="balance-mark" tabIndex={0} role="img" aria-label={text}
                  style={{ left: pos + '%', '--align': -pos + '%' }}>
                  <span class="balance-tip" aria-hidden="true">{text}</span>
                </span>;
              })}
            </div>
            <span>{format(max)}</span>
          </div>
        );
      })}
    </details>
  );
}
