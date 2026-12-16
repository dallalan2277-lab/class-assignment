// 편차 설명 카드 문장 틀 (05 §4.4.1) — 문장은 "틀 + evidence 값"으로만 만든다(자유 문장·언어 모델 사용 금지).
// 넣는 것: 학생 이름, 반 이름, 관계 종류, 인원·범위 숫자. 넣지 않는 것: 개별 등급, 성적, 관계 사유.

export const ITEM_META = {
  size: { label: '인원', unit: '명' },
  M: { label: '남학생 수', unit: '명' },
  F: { label: '여학생 수', unit: '명' },
  pos: { label: '양 학생 수', unit: '명' },
  neg: { label: '음 학생 수', unit: '명' },
  P: { label: '양의 합계 P', unit: '' },
  N: { label: '음의 강도 N', unit: '' },
  'g+3': { label: '+3 학생 수', unit: '명' },
  'g-3': { label: '−3 학생 수', unit: '명' },
  acadMean: { label: '성적 평균', unit: '점' },
  acadMissing: { label: '성적 누락', unit: '명' },
};

export const CODE_LABEL = {
  MUST_SEPARATE_VIOLATION: '필수 분리', MUST_TOGETHER_VIOLATION: '필수 동반', FIXED_VIOLATION: '학급 고정',
  CAPACITY_VIOLATION: '정원', GENDER_RULE_VIOLATION: '필수 성비',
};
export const CATEGORY_LABEL = { division: '피할 수 없음', hard: '필수 조건', tradeoff: '맞바꿈', improvable: '개선 가능', unverified: '확인되지 않음' };
export const FOOTNOTE = '1명(또는 묶음 1개) 이동·1:1(묶음) 교환을 모두 시험한 결과입니다. 전체 재배치 증명은 아닙니다.';

const num = (v) => (Number.isInteger(v) ? String(v) : String(+v.toFixed(2)));
const amt = (v, unit) => `${num(v)}${unit}`;

function exampleText(ex) {
  switch (ex.code) {
    case 'MUST_SEPARATE_VIOLATION': return `예: ${ex.studentName}(${ex.fromClassName}→${ex.toClassName})은 ${ex.toClassName}의 ${ex.otherName}과 필수 분리입니다.`;
    case 'FIXED_VIOLATION': return `예: ${ex.studentName}은 ${ex.fixedClassName} 고정 학생입니다.`;
    case 'CAPACITY_VIOLATION': return `예: ${ex.className} 인원이 ${ex.count}명이 되어 허용 범위(${ex.min}~${ex.max}명)를 벗어납니다.`;
    case 'GENDER_RULE_VIOLATION': return `예: ${ex.className} ${ex.gender === 'M' ? '남' : '여'}학생이 ${ex.count}명이 되어 필수 성비 범위(${ex.min}~${ex.max}명)를 벗어납니다.`;
    case 'MUST_TOGETHER_VIOLATION': return `예: ${ex.studentNames.join('·')}은 필수 동반 묶음인데 서로 다른 반이 됩니다.`;
    default: return '';
  }
}

/** evidence → 한 줄 문장 (같은 evidence 면 늘 같은 문장) */
export function renderLine(e) {
  const head = `${e.label} 차이 ${amt(e.range, e.unit)}`;
  switch (e.category) {
    case 'division':
      if (e.equalShares) return `${head}: ${e.T}${e.unit} ÷ ${e.k}개 반 = ${e.quotient}${e.unit}, 나머지 ${e.remainder}${e.unit} → 반마다 ${e.quotient}~${e.quotient + 1}${e.unit}이 될 수밖에 없습니다.`;
      return `${head}: 반마다 정원이 달라 정원 비례로 나누면 생기는 최소 차이(${amt(e.floor, e.unit)}) 안입니다.`;
    case 'hard': {
      const parts = Object.entries(e.blockedByCode).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${CODE_LABEL[c] || c} ${n}`).join(' · ');
      const floorTxt = e.floor != null ? `(나눗셈만으로는 ${amt(e.floor, e.unit)})` : '';
      const ex = e.examples?.length ? ` ${exampleText(e.examples[0])}` : '';
      return `${head}${floorTxt}: 차이를 줄이는 이동·교환 ${e.triedCount}가지를 모두 시험했고 모두 필수 조건에 걸립니다 — ${parts}.${ex}`;
    }
    case 'tradeoff': {
      const w = e.bestFeasible.worsened?.[0];
      const worst = w ? `(가장 나은 것도 ${w.label} 차이 ${amt(w.before, w.unit)}→${amt(w.after, w.unit)})` : '';
      const tol = e.withinTolerance ? '검증기 기준 허용 범위 안입니다.' : '허용 범위 밖 ⚠ — 다른 항목과 맞바꾼 결과입니다.';
      return `${head}: 줄이는 이동·교환 ${e.feasibleCount}가지는 필수 조건은 지키지만, 모두 전체 균형을 더 나쁘게 합니다${worst}. ${tol}`;
    }
    case 'improvable':
      return `${head}: 차이를 줄이면서 전체 균형도 나빠지지 않는 이동·교환이 ${e.improvingCount}가지 있습니다. [미리보기에서 보기]`;
    case 'unverified':
    default: {
      const why = e.reason === 'BUDGET' ? '시간 안에 다 확인하지 못함' : '1명·묶음 1개 단위 이동·교환으로는 줄일 수 없음';
      return `${head}: 이 차이의 원인은 확인되지 않았습니다(${why}). 원인을 추측해 적지 않습니다.`;
    }
  }
}

export function renderSummary(summary) {
  const b = summary.byCategory;
  return `차이 ${summary.total}건: ${Object.keys(CATEGORY_LABEL).map((k) => `${CATEGORY_LABEL[k]} ${b[k] || 0}`).join(' · ')}`;
}
