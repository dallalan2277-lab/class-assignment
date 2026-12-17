import { checkCloudPlan, prepareCloudRepair } from '../../core/collect/checkCloudPlan.mjs';

const createWorker = () => new Worker(new URL('../../worker/engine.worker.mjs', import.meta.url), { type: 'module' });
const messages = {
  UNKNOWN: '제한 시간 안에 보정안을 찾지 못했습니다. 다시 시도해 주세요.',
  INFEASIBLE: '필수 조건을 모두 지키는 편성이 불가능합니다. 입력한 조건을 확인해 주세요.',
  BLOCKED_BY_CRITERIA: '현재 보정 기준으로는 편성할 수 없습니다. 허용 범위를 확인해 주세요.',
  NOT_READY: '기초 배정안과 담임 입력을 확인해 주세요.',
};

// 전용 Worker 한 개로 한 번만 계산한다. 엔진이 READY를 보내야 요청을 받을 수 있다.
export async function repairCloudWorkspace(workspace, { workerFactory = createWorker, timeLimitMs = 10000 } = {}) {
  const input = prepareCloudRepair(workspace);
  if (!input.ok) return input;
  const { instance, baseAssignment, criteria } = input;
  const requestId = 'cloud-repair';
  let worker, timer;
  try {
    worker = workerFactory();
    const result = await new Promise((resolve, reject) => {
      timer = setTimeout(() => resolve({ status: 'UNKNOWN' }), timeLimitMs + 15000);
      worker.onerror = worker.onmessageerror = reject;
      worker.onmessage = ({ data }) => {
        if (data?.type === 'READY') {
          try {
            worker.postMessage({ type: 'RUN_REPAIR', requestId, instance, baseAssignment, criteria, timeLimitMs });
          } catch (error) { reject(error); }
        } else if (data?.requestId === requestId && data.type !== 'PROGRESS') {
          if (data.type === 'RESULT') resolve(data.result);
          else reject();
        }
      };
    });
    if (result.status === 'REPAIRED' || result.status === 'NO_CHANGE_NEEDED') {
      return checkCloudPlan(workspace, result.assignment);
    }
    return { ok: false, message: messages[result.status] ?? '보정안을 만들지 못했습니다.' };
  } catch {
    return { ok: false, message: '자동 보정 중 오류가 났습니다. 다시 시도해 주세요.' };
  } finally {
    clearTimeout(timer);
    worker?.terminate();
  }
}
