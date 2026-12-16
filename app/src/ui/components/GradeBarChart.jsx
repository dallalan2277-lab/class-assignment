// GradeBarChart.jsx — 학급별 7단계 누적 가로 막대(왼쪽 −3 → 오른쪽 +3, 막대 전체 = 그 반 인원).
// 음 | 0 | 양 사이에 옅은 경계선 2개. 좁은 구간은 숫자를 막대 아래에 따로 적고, 구간을 누르면 아래에 자세히 보여 준다.
import { useState } from 'preact/hooks';
import { GRADES_ASC, GRADE_META, GradeToken, fmtGrade } from './common.jsx';

const INSIDE_MIN_PCT = 8; // 이보다 좁으면 숫자를 막대 밖에 적는다

/**
 * @param {{classId:string,label:string,size:number,grade:Object<number,number>}[]} rows
 * @param {(classId:string, grade:number)=>string[]} [namesOf] 그 구간 학생 이름(담당자 화면에서만 넘긴다)
 */
export function GradeBarChart({ rows, namesOf, tour, caption = '학급별 학교생활 등급 분포' }) {
  const [mode, setMode] = useState('count');
  const [picked, setPicked] = useState(null);
  const pickedRow = picked ? rows.find((r) => r.classId === picked.classId) : null;
  const show = (n, size) => (mode === 'count' ? `${n}` : `${Math.round((n / Math.max(1, size)) * 100)}%`);

  return (
    <div class="gbar" data-tour={tour}>
      <div class="row">
        <div class="gbar-legend" aria-label="등급 표시 설명">
          {GRADES_ASC.map((g) => <GradeToken key={g} grade={g} withName />)}
        </div>
        <div class="seg row-end" role="group" aria-label="막대 안 숫자 표시">
          <button type="button" class="seg-btn" aria-pressed={mode === 'count'} onClick={() => setMode('count')}>인원수</button>
          <button type="button" class="seg-btn" aria-pressed={mode === 'ratio'} onClick={() => setMode('ratio')}>비율</button>
        </div>
      </div>

      <div class="gbar-rows" role="list" aria-label={caption}>
        {rows.map((r) => {
          const outside = [];
          const segs = [];
          for (const g of GRADES_ASC) {
            if (g === 0 || g === 1) segs.push(<span key={`gap${g}`} class="gbar-gap" aria-hidden="true" />);
            const n = r.grade?.[g] ?? 0;
            if (!n) continue;
            const pct = (n / Math.max(1, r.size)) * 100;
            const m = GRADE_META[g];
            const isPicked = picked && picked.classId === r.classId && picked.grade === g;
            const tip = `${r.label} · ${m.num} ${m.name} · ${n}명(${Math.round(pct)}%)`;
            if (pct < INSIDE_MIN_PCT) outside.push({ g, n });
            segs.push(
              <button
                key={g} type="button" class={`gbar-seg ${m.cls}${isPicked ? ' is-picked' : ''}`} style={{ flex: `${n} 1 0` }}
                title={tip} aria-label={tip} aria-pressed={!!isPicked}
                onClick={() => setPicked(isPicked ? null : { classId: r.classId, grade: g })}
              >
                {pct >= INSIDE_MIN_PCT ? <span aria-hidden="true">{m.sym.length > 1 && pct < 14 ? '' : `${m.sym} `}{show(n, r.size)}</span> : null}
              </button>,
            );
          }
          return (
            <div class="gbar-row" role="listitem" key={r.classId}>
              <span class="gbar-label">{r.label}</span>
              <div class="gbar-track">{segs}</div>
              <span class="gbar-total">{r.size}명</span>
              {outside.length ? (
                <div class="gbar-out" aria-hidden="true">
                  <span class="muted">좁은 구간:</span>
                  {outside.map((o) => <span key={o.g}>{fmtGrade(o.g)} {show(o.n, r.size)}{mode === 'count' ? '명' : ''}</span>)}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <p class="small muted">막대 하나의 전체 길이가 그 반 인원입니다. 왼쪽이 −3, 오른쪽이 +3이고, 옅은 세로 틈 두 개가 음(−) · 0 · 양(+)의 경계입니다. 구간을 누르면 아래에 자세히 보입니다.</p>

      <div class="gbar-detail" aria-live="polite">
        {pickedRow ? (
          <>
            <p class="row">
              <strong>{pickedRow.label}</strong>
              <GradeToken grade={picked.grade} withName />
              <span>{pickedRow.grade?.[picked.grade] ?? 0}명 · 반 인원 {pickedRow.size}명 가운데 {Math.round(((pickedRow.grade?.[picked.grade] ?? 0) / Math.max(1, pickedRow.size)) * 100)}%</span>
            </p>
            {namesOf ? <ul class="name-list">{namesOf(picked.classId, picked.grade).map((name, i) => <li class="name-chip" key={i}>{name}</li>)}</ul> : null}
          </>
        ) : <p class="small muted">구간을 누르면 그 반·그 등급의 인원과 학생을 여기에 보여 줍니다.</p>}
      </div>
    </div>
  );
}
