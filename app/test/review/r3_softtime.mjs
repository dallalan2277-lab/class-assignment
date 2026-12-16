// R3: 시간 배분 정직성 — 1단계 뒤 2단계를 못 돌았거나 다 못 돌았으면 stages.soft.skipped 에 TIME_LIMIT 이 남는가,
// tieBreakProven 이 거짓이 아닌가(같은 자료를 30초로 푼 결과와 대조), UNKNOWN 이 증명을 달고 나오지 않는가.
// 실행: node test/review/r3_softtime.mjs
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { createdOf, driftOf } from './r3_lib.mjs';
import { school } from './r3_hard_data.mjs';

const problems = [];
for (const [n, k, v, seed] of [[300, 10, 15, 2], [300, 10, 10, 2], [300, 10, 15, 1], [136, 6, 15, 1]]) {
  const data = school(n, k, v, seed * 100 + n + k + v);
  const ref = await runRepair({ ...data, timeLimitMs: 30000 });
  const refKey = [ref.stages.hard.movedCount];
  for (const t of [300, 800, 1500, 3000, 6000, 10000]) {
    const r = await runRepair({ ...data, timeLimitMs: t });
    const p = r.comparison?.prefer, b = r.comparison?.burden;
    const remaining = (p?.after.length ?? 0) + (b?.after.length ?? 0);
    const timeSkip = r.stages.soft.skipped.some(s => s?.code === 'TIME_LIMIT');
    const line = { n, k, v, seed, t, status: r.status, hard: r.stages.hard.movedCount, proven: r.minimality.proven, tie: r.minimality.tieBreakProven,
      soft: r.stages.soft.movedCount, skipped: r.stages.soft.skipped, remaining, ms: Math.round(r.timings.totalMs), softMs: Math.round(r.timings.softMs) };
    console.log(JSON.stringify(line));
    const tag = `n${n}k${k}v${v}s${seed} ${t}ms`;
    if (r.status === 'UNKNOWN' && r.minimality.proven) problems.push(tag + ' UNKNOWN with proof');
    if (r.minimality.proven && ref.minimality.proven && r.stages.hard.movedCount !== refKey[0]) problems.push(tag + ' proven moved differs from 30s');
    // 2단계가 한 번도 옮기지 못했고 켜 둔 문제가 남았는데, 남은 시간이 거의 없었다면 TIME_LIMIT 이 있어야 한다
    if (r.assignment && r.stages.soft.movedCount === 0 && remaining > 0 && r.timings.totalMs >= t * 0.98 && !timeSkip) problems.push(tag + ' soft starved without TIME_LIMIT');
    // 동률 증명 대조: 같은 1단계 이동 수에서 30초 결과보다 나쁜 1단계 해를 tieBreakProven 이라 하지 않는가
    if (r.minimality.tieBreakProven && ref.minimality.tieBreakProven && r.stages.hard.movedCount === ref.stages.hard.movedCount) {
      // 1단계 해는 공개되지 않으므로 같은 시간 제한에서 2단계를 끄고 다시 풀어 비교한다
      const h1 = await runRepair({ ...data, timeLimitMs: t, criteria: { softMoveBudget: 0 } });
      const h2 = await runRepair({ ...data, timeLimitMs: 30000, criteria: { softMoveBudget: 0 } });
      if (h1.minimality.tieBreakProven && h2.minimality.tieBreakProven && h1.assignment && h2.assignment) {
        const c1 = createdOf(data.instance, data.baseAssignment, h1.assignment), c2 = createdOf(data.instance, data.baseAssignment, h2.assignment);
        const d1 = driftOf(data.instance, data.baseAssignment, h1.assignment), d2 = driftOf(data.instance, data.baseAssignment, h2.assignment);
        if (c1 !== c2 || Math.abs(d1 - d2) > 1e-6) problems.push(`${tag} 동률 증명 둘 다인데 (새 문제, 변화량) ${c1},${d1.toFixed(3)} vs 30s ${c2},${d2.toFixed(3)}`);
      }
    }
  }
  const fast = await runRepair({ ...data, timeLimitMs: 10000, loadHighs: false });
  console.log('  JS 단독 10s:', fast.status, 'hard', fast.stages.hard.movedCount, Math.round(fast.timings.totalMs) + 'ms', fast.diagnosis?.code ?? '');
}
console.log('problems', problems.length);
for (const p of problems) console.log('  ' + p);
