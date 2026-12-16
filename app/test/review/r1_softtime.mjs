// R1 검수 4절 5·9: 기본 시간 제한(10초)에서 HiGHS 동률 단계가 시간을 다 써 2단계가 굶는지 확인.
// 실행: node test/review/r1_softtime.mjs
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { rng } from './r1_lib.mjs';
import { pathToFileURL } from 'node:url';
const mod = await import(pathToFileURL('test/review/r1_hard_data.mjs'));
for (const [n, k, v, seed] of [[300, 10, 15, 2], [300, 10, 10, 2], [300, 10, 15, 1], [136, 6, 15, 1]]) {
  const data = mod.school(n, k, v, seed * 100 + n + k + v);
  for (const timeLimitMs of [10000, undefined]) {
    const r = await runRepair({ ...data, ...(timeLimitMs ? { timeLimitMs } : {}) });
    const p = r.comparison?.prefer, b = r.comparison?.burden;
    console.log(JSON.stringify({ n, k, v, seed, timeLimitMs: timeLimitMs ?? 'default', status: r.status, ms: Math.round(r.timings.totalMs), highsMs: Math.round(r.timings.highsMs),
      softMs: Math.round(r.timings.softMs), hard: r.stages.hard.movedCount, soft: r.stages.soft, remainingPrefer: p?.after.length, remainingBurden: b?.after.length }));
  }
  const fast = await runRepair({ ...data, timeLimitMs: 10000, loadHighs: false });
  console.log('  JS-only 10s:', fast.status, Math.round(fast.timings.totalMs) + 'ms', fast.diagnosis?.code ?? '');
}
