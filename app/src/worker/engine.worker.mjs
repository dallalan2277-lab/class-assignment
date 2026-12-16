// 엔진 Web Worker (05 §3.7, §8) — 화면을 멈추지 않고 원클릭 편성·편차 설명 카드를 계산한다.
//
// 메시지 프로토콜 (화면 → Worker)
//   { type:'RUN_REPAIR', requestId, instance, baseAssignment, criteria, timeLimitMs?, seed? }
//   { type:'RUN_ASSIGNMENT', requestId, instance, mode?:'single'|'multi', candidateCount?, timeLimitMs?, extraTimeLimitMs?, seed?, diversityD?, explain?:boolean, explainBudgetMs? }
//   { type:'EXPLAIN_DEVIATIONS', requestId, instance, assignment, budgetMs?, planId?, version? }
//   { type:'VALIDATE', requestId, instance, assignment }
//   { type:'CANCEL', requestId }
//   { type:'PING', requestId }
// 메시지 프로토콜 (Worker → 화면)
//   { type:'PROGRESS', requestId, phase, ... }        phase = preflight | first_draft(첫 초안 즉시) | candidate | highs_loading | highs_done | validated | explaining
//   { type:'RESULT', requestId, result }               runAssignment 결과 (+ result.deviationCard: A안 편차 설명 카드, explain !== false 일 때)
//   { type:'DEVIATION_CARD', requestId, planId, version, card }
//   { type:'VALIDATION', requestId, result }
//   { type:'CANCELLED', requestId } / { type:'ERROR', requestId, error } / { type:'PONG', requestId }
//
// 취소에 관하여: JS 담금질은 동기 계산이라 실행 중에는 Worker 가 CANCEL 메시지를 받을 수 없다.
//   - CANCEL 은 "단계 사이"(후보 사이·HiGHS 시작 전·카드 계산 전)에서만 효력이 있다(협조적 취소).
//   - 즉시 멈춰야 하면 화면 쪽에서 worker.terminate() 후 새 Worker 를 만든다(권장: 화면의 [취소] 버튼).
// highs.wasm: Vite 가 '?url' 로 정적 애셋(dist/assets/highs-*.wasm)으로 복사하고, 그 URL 을 locateFile 로 넘긴다.
//   외부 CDN 요청은 없다. HiGHS 는 담금질이 UNKNOWN 일 때만 동적 import 로 내려받는다.
import { runAssignment } from '../core/engine/index.mjs';
import { runRepair } from '../core/engine/repair/index.mjs';
import { explainDeviations } from '../core/explain/deviationCard.mjs';
import { validate } from '../core/validator/validator.mjs';

/** 화면·시험 공용 처리기. post(msg) 로 응답을 내보낸다. env.highsWasmUrl 이 있으면 HiGHS locateFile 로 쓴다. */
export function createEngineHandler(post, env = {}) {
  const cancelled = new Set();
  const running = new Set();
  let earlyCancel; // 기존 전체 자동 편성은 시작 직전의 취소도 받는다.
  const loadHighs = env.loadHighs ?? (env.highsWasmUrl ? { locateFile: (f) => (f.endsWith('.wasm') ? env.highsWasmUrl : f) } : true);
  const strip = (cand) => cand; // 결과는 호스트(담당자) 화면 전용 — 참여자·전자칠판 전송은 core/projections 를 거친다.

  return async function handle(msg) {
    const { type, requestId } = msg || {};
    const run = type === 'RUN_REPAIR' || type === 'RUN_ASSIGNMENT';
    if (run) {
      running.add(requestId);
      if (type === 'RUN_ASSIGNMENT' && earlyCancel?.requestId === requestId) cancelled.add(requestId);
      earlyCancel = undefined;
    }
    try {
      if (type === 'PING') return post({ type: 'PONG', requestId });
      if (type === 'CANCEL') {
        if (running.has(requestId)) cancelled.add(requestId);
        else earlyCancel = { requestId };
        return;
      }
      if (type === 'VALIDATE') {
        const v = validate(msg.instance, msg.assignment);
        return post({ type: 'VALIDATION', requestId, result: { valid: v.valid, violations: v.violations, score: v.score, warnings: v.balance.warnings, summary: v.balance.summary, ms: v.ms } });
      }
      if (type === 'EXPLAIN_DEVIATIONS') {
        const card = explainDeviations(msg.instance, msg.assignment, { budgetMs: msg.budgetMs ?? 3000 });
        return post({ type: 'DEVIATION_CARD', requestId, planId: msg.planId ?? null, version: msg.version ?? null, card });
      }
      if (type === 'RUN_REPAIR') {
        const result = await runRepair({
          instance: msg.instance, baseAssignment: msg.baseAssignment, criteria: msg.criteria,
          timeLimitMs: msg.timeLimitMs, seed: msg.seed,
          loadHighs: msg.loadHighs === false ? false : loadHighs,
          shouldCancel: () => cancelled.has(requestId),
          onProgress: ev => post({ type: 'PROGRESS', requestId, ...ev }),
        });
        if (cancelled.has(requestId)) return post({ type: 'CANCELLED', requestId });
        return post({ type: 'RESULT', requestId, result });
      }
      if (type === 'RUN_ASSIGNMENT') {
        const isCancelled = () => cancelled.has(requestId);
        const result = await runAssignment({
          instance: msg.instance, mode: msg.mode || 'single', candidateCount: msg.candidateCount,
          timeLimitMs: msg.timeLimitMs ?? 5000, extraTimeLimitMs: msg.extraTimeLimitMs ?? 2000, seed: msg.seed ?? 1, diversityD: msg.diversityD ?? 3,
          loadHighs: msg.loadHighs === false ? false : loadHighs, highsTimeLimitMs: msg.highsTimeLimitMs ?? 10000,
          shouldCancel: isCancelled,
          onProgress: (ev) => post({ type: 'PROGRESS', requestId, ...ev }),
        });
        if (isCancelled()) { cancelled.delete(requestId); return post({ type: 'CANCELLED', requestId, partial: result }); }
        if (msg.explain !== false && result.candidates.length) {
          post({ type: 'PROGRESS', requestId, phase: 'explaining' });
          const t0 = performance.now();
          result.deviationCard = explainDeviations(msg.instance, result.candidates[0].assignment, { budgetMs: msg.explainBudgetMs ?? 3000 });
          result.timings.explainMs = performance.now() - t0;
        }
        result.candidates = result.candidates.map(strip);
        return post({ type: 'RESULT', requestId, result });
      }
      return post({ type: 'ERROR', requestId, error: { code: 'UNKNOWN_MESSAGE', message: `알 수 없는 요청 ${type}` } });
    } catch (e) {
      return post({ type: 'ERROR', requestId, error: { code: 'INTERNAL', message: String(e?.message || e) } });
    } finally {
      if (run) {
        running.delete(requestId);
        cancelled.delete(requestId);
      }
    }
  };
}

// 브라우저 Worker 안에서만 연결(Node 시험에서 import 할 때는 아무것도 하지 않음)
const isWorkerScope = typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope; // eslint-disable-line no-undef
if (isWorkerScope) {
  (async () => {
    let highsWasmUrl;
    try { highsWasmUrl = (await import('highs/runtime?url')).default; } catch { highsWasmUrl = undefined; }
    const handle = createEngineHandler((m) => self.postMessage(m), { highsWasmUrl });
    self.onmessage = (ev) => { handle(ev.data); };
    self.postMessage({ type: 'READY' });
  })();
}
