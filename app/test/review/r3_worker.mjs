// R3 재검수(R1 사본, 새 정의) 4절 7: Worker RUN_REPAIR 취소 처리 — 결과 뒤에 도착한 CANCEL 이 남아 같은 requestId 의 다음 요청을 취소하는지.
// 실행: node test/review/r3_worker.mjs
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';
import { generate } from './r3_lib.mjs';
const msgs = [], handle = createEngineHandler(m => msgs.push(m));
const data = generate(7);
await handle({ type: 'RUN_REPAIR', requestId: 'r1', ...data });
await handle({ type: 'CANCEL', requestId: 'r1' }); // 늦게 도착한 취소
await handle({ type: 'RUN_REPAIR', requestId: 'r1', ...data });
console.log(msgs.filter(m => m.type !== 'PROGRESS').map(m => m.type).join(','));
