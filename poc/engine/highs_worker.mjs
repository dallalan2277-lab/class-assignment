// 워커 스레드용 진입점: 메인 화면(스레드)을 막지 않고 HiGHS를 돌리는지 확인하는 PoC.
// Node: worker_threads / 브라우저: new Worker(new URL('./highs_worker.mjs', import.meta.url), { type: 'module' }) 와 같은 구조.
// 브라우저에서는 parentPort 대신 self.onmessage / self.postMessage 를 쓰고, getHighs({ locateFile }) 로 highs.wasm 위치를 지정한다.
import { parentPort } from 'node:worker_threads';
import { solveHighs } from './solver_highs.mjs';

parentPort.on('message', async (msg) => {
  try {
    const t0 = performance.now();
    const r = await solveHighs(msg.instance, msg.options);
    parentPort.postMessage({ ok: true, ms: performance.now() - t0, status: r.status, candidates: r.candidates.map((c) => ({ objective: c.objective, assignment: c.assignment })), timings: r.timings });
  } catch (e) {
    parentPort.postMessage({ ok: false, error: String(e?.stack || e) });
  }
});
