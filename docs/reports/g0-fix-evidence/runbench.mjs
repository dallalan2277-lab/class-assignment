// 전체 벤치마크를 다시 돌리되, 문서가 인용하는 저장 결과 파일(benchmark_results.json/md)을 덮어쓰지 않도록 쓰기 경로만 스크래치패드로 돌린다.
import fs from 'node:fs';
const orig = fs.writeFileSync;
fs.writeFileSync = (p, d, ...r) => {
  const s = String(p);
  if (/benchmark_results\.(json|md)$/.test(s)) { const out = 'C:/Users/USER/AppData/Local/Temp/claude/b055d0fb8c628441/1bd6cf83-ba9c-45ea-b6e5-4a38da07a556/scratchpad/rerun_' + s.split(/[\\/]/).pop(); return orig(out, d, ...r); }
  return orig(p, d, ...r);
};
const t0 = Date.now();
process.on('exit', (c) => console.log('BENCH_EXIT', c, 'wall_s', ((Date.now() - t0) / 1000).toFixed(1)));
await import('file:///C:/Users/USER/projects/class-assignment/poc/engine/benchmark.mjs');
