import { DEFAULT_NET_TOLERANCE } from '../schema/schema.mjs';
import { resizeLimits } from './resizeLimits.mjs';

export const NEGATIVE_TOLERANCE = resizeLimits().negative;

// [D-031] 반 인원에 비례한 기대값과의 차이에 전체 인원을 곱해 정수로 비교한다.
// 학생 묶음별로 더해도 같은 식이므로 1단계 선형 제약에도 그대로 쓴다.
export const negativeDelta = (row, totals, n) => row.N * n - totals.N * row.size;
export const netDeficit = (row, totals, n) => totals.net * row.size - row.net * n;

export function sumBurden(row, totals, n, netTolerance = DEFAULT_NET_TOLERANCE) {
  const negativeExcess = Math.max(0, negativeDelta(row, totals, n) - NEGATIVE_TOLERANCE * n);
  const netShortfall = row.N > 0 ? Math.max(0, netDeficit(row, totals, n) - netTolerance * n) : 0;
  return { negativeExcess, netShortfall, excess: negativeExcess + netShortfall };
}
