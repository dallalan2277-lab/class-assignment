import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { school } from '../fixtures/repairScenarios.mjs';

const results = [];
for (const [n, k] of [[136, 5], [136, 6], [300, 10]]) for (const violations of [3, 5]) {
  const input = school(n, k, violations);
  const js = await runRepair({ ...input, loadHighs: false });
  const result = await runRepair(input);
  const { comparison, stages, status, minimality, timings } = result;
  const maxMean = comparison ? Math.max(...comparison.perClass.map(p => Math.abs(p.before.acadMean - p.after.acadMean))) : null;
  results.push({ n, k, violations, jsMs: Math.round(js.timings.totalMs), jsHard: js.stages.hard.movedCount,
    ms: Math.round(timings.totalMs), status, hard: stages.hard.movedCount, moved: result.movedCount,
    proven: minimality.proven, valid: Object.values(result.verification).every(Boolean),
    maxMean: maxMean == null ? null : +maxMean.toFixed(4) });
}
console.table(results);
console.log(JSON.stringify(results));
