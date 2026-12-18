// 엔진과 독립 검사가 공유하는 허용 폭. 실제 경계와 반별 값은 각자 계산한다.
const ACADEMIC = { off: null, weak: 0.20, normal: 0.10, strong: 0.05 };
const BURDEN = {
  weak: { negative: 6, low: 2, worst: 1 },
  normal: { negative: 3, low: 1, worst: 0 },
  strong: { negative: 2, low: 0, worst: 0 },
};

export function resizeLimits({ academic, burden } = {}) {
  return {
    gender: 1, points: 3, extreme: 1,
    academic: Object.hasOwn(ACADEMIC, academic) ? ACADEMIC[academic] : ACADEMIC.normal,
    ...BURDEN[Object.hasOwn(BURDEN, burden) ? burden : 'normal'],
  };
}
