// autoAssign.mjs — 표 자료로 옛 엔진(Web Worker)을 한 번 돌려 "새 반을 이렇게 바꾸면 된다"는 미리 보기를 만든다.
// - mode 'full'   → Worker RUN_ASSIGNMENT(전체 자동, 최선 1안)
// - mode 'repair' → Worker RUN_REPAIR(기초 배정안 보정: 기초 반에서 가장 적게 옮김)
// - 표에 쓰지 않는다. 쓰기는 화면이 backend.applyNewClasses 로 한다.
// - 결과를 내기 전에 analyzeSheet(독립 검증기)로 다시 계산해 필수 위반이 하나라도 있으면 ok:false.
// - Worker 만들기·READY 대기·종료는 ui/state/cloudRepair.mjs 와 같은 방식(한 번 쓰고 끝냄).
// - 교사용 문장은 ui/state/teacherText.mjs 의 옛 문구를 쓴다. 등급·성적·메모는 문장에 넣지 않는다.
import { buildInstance, classNoOf, normalizeSheet } from './toInstance.mjs';
import { validateHard } from '../core/validator/validator.mjs';
import { compareToBase } from '../core/validator/repairCheck.mjs';
import { analyzeSheet, problemCounts, sheetNames } from './analysis.mjs';
import {
  preflightIssueLines, infeasibleView, repairMinimalityLines, whatIfLineText, SOFT_TIME_LIMIT_TEXT, softTimeLimited,
} from '../ui/state/teacherText.mjs';

/** Vite 방식 Worker(브라우저 전용). Node 시험은 workerFactory 를 주입한다. */
export const defaultWorker = () => new Worker(new URL('../worker/engine.worker.mjs', import.meta.url), { type: 'module' });

export const AUTO_TEXT = Object.freeze({
  NOT_READY: '아직 자동 편성을 할 수 없습니다. 아래 내용을 먼저 채워 주세요.',
  INFEASIBLE: '필수 조건을 모두 지키는 편성이 불가능합니다. 입력한 조건을 확인해 주세요.',
  BLOCKED_BY_CRITERIA: '현재 보정 기준으로는 편성할 수 없습니다. 허용 범위를 확인해 주세요.',
  UNKNOWN: '제한 시간 안에 편성안을 찾지 못했습니다. 불가능이 확인된 것은 아닙니다. 다시 시도해 주세요.',
  VERIFY_FAILED: '계산 결과를 다시 확인했더니 꼭 지킬 조건과 맞지 않는 곳이 있어 쓰지 않았습니다. 다시 시도해 주세요.',
  ERROR: '자동 편성 중 오류가 났습니다. 다시 시도해 주세요.',
  CANCELLED: '자동 편성을 취소했습니다.',
});

/** Worker 를 한 번 만들어 요청 하나를 보내고 결과를 받은 뒤 끝낸다. */
function runInWorker(message, { workerFactory, timeLimitMs, onProgress, signal }) {
  const requestId = `collab-${message.type}-${Date.now().toString(36)}`;
  let worker, timer, onAbort = null;
  // 끝나는 길(완료·오류·시간 초과·취소) 어디서든 타이머·Worker·취소 처리기를 모두 정리한다.
  const done = (fn) => (v) => {
    clearTimeout(timer);
    if (onAbort) { try { signal?.removeEventListener?.('abort', onAbort); } catch { /* 무시 */ } onAbort = null; }
    try { worker?.terminate(); } catch { /* 이미 끝남 */ }
    fn(v);
  };
  return new Promise((resolve, reject) => {
    const ok = done(resolve), fail = done(reject);
    if (signal?.aborted) return ok({ type: 'CANCELLED' });
    try { worker = workerFactory(); } catch (e) { return fail(e); }
    timer = setTimeout(() => ok({ type: 'TIMEOUT' }), timeLimitMs + 15000);
    onAbort = () => ok({ type: 'CANCELLED' });
    signal?.addEventListener?.('abort', onAbort, { once: true });
    worker.onerror = (e) => fail(e);
    worker.onmessageerror = (e) => fail(e);
    worker.onmessage = ({ data }) => {
      if (data?.type === 'READY') {
        try { worker.postMessage({ ...message, requestId }); } catch (e) { fail(e); }
        return;
      }
      if (data?.requestId !== requestId) return;
      if (data.type === 'PROGRESS') { try { onProgress?.({ phase: data.phase }); } catch { /* 화면 오류가 계산을 멈추지 않게 */ } return; }
      if (data.type === 'RESULT') return ok({ type: 'RESULT', result: data.result });
      if (data.type === 'CANCELLED') return ok({ type: 'CANCELLED' });
      return fail(Object.assign(new Error(data?.error?.message ?? 'worker error'), { code: data?.error?.code }));
    };
  });
}

/**
 * @param {{ students, relations, settings }} sheet
 * @param {{ timeLimitMs?, onProgress?, workerFactory?, signal?, seed? }} opts
 * @returns 설계 3.3 의 모양
 */
export async function runAuto(sheet, { timeLimitMs = 10000, onProgress = null, workerFactory = defaultWorker, signal = null, seed = 1 } = {}) {
  const { students = [], relations = [], settings = null } = sheet ?? {};
  const before = analyzeSheet({ students, relations, settings });
  if (!before.canRun.ok) return { ok: false, status: 'NOT_READY', message: AUTO_TEXT.NOT_READY, blockers: before.canRun.blockers };
  const built = buildInstance({ students, relations, settings });
  if (!built.ok) return { ok: false, status: 'NOT_READY', message: AUTO_TEXT.NOT_READY, blockers: [{ code: built.code, text: built.message, studentIds: built.studentIds ?? [] }] };

  const mode = built.settings.mode;
  const names = sheetNames(normalizeSheet(students).rows);
  const message = mode === 'repair'
    ? { type: 'RUN_REPAIR', instance: built.instance, baseAssignment: built.baseAssignment, criteria: built.settings.repair, timeLimitMs, seed }
    : { type: 'RUN_ASSIGNMENT', instance: built.instance, mode: 'single', timeLimitMs, seed, explain: false };

  let reply;
  try {
    reply = await runInWorker(message, { workerFactory, timeLimitMs, onProgress, signal });
  } catch {
    return { ok: false, status: 'ERROR', message: AUTO_TEXT.ERROR };
  }
  if (reply.type === 'CANCELLED') return { ok: false, status: 'CANCELLED', message: AUTO_TEXT.CANCELLED };
  if (reply.type === 'TIMEOUT') return { ok: false, status: 'UNKNOWN', message: AUTO_TEXT.UNKNOWN };
  const result = reply.result ?? {};

  // ── 엔진 결과 → 학생별 새 반 번호 ──
  let engineAssignment = null, minimalityProven = null, extraLines = [];
  if (mode === 'repair') {
    if (result.status === 'REPAIRED' || result.status === 'NO_CHANGE_NEEDED') {
      engineAssignment = result.assignment;
      minimalityProven = result.minimality?.proven === true;
      extraLines = repairMinimalityLines({
        status: result.status, proven: result.minimality?.proven, tieBreakProven: result.minimality?.tieBreakProven,
        movedCount: result.movedCount, hardMovedCount: result.stages?.hard?.movedCount,
      });
      if (softTimeLimited(result.stages)) extraLines.push(SOFT_TIME_LIMIT_TEXT);
    } else {
      return failure(result.status, result.diagnosis, 'repair');
    }
  } else {
    const cand = result.candidates?.[0];
    if (!cand) return failure(result.status, result.diagnosis, 'full');
    engineAssignment = cand.assignment;
  }

  // ── 받은 결과를 그대로(바꿔 읽기 전에) 독립 검증: 학생 목록·반 이름이 정확히 맞고 필수 조건을 모두 지켜야 한다 ──
  const ids = normalizeSheet(students).rows.map((s) => s.id);
  const raw = engineAssignment && typeof engineAssignment === 'object' ? engineAssignment : {};
  const validClassIds = new Set(built.instance.classes.map((c) => c.classId));
  const rawKeys = Object.keys(raw);
  const exact = rawKeys.length === ids.length && ids.every((id) => validClassIds.has(raw[id]));
  if (!exact) return { ok: false, status: 'VERIFY_FAILED', message: AUTO_TEXT.VERIFY_FAILED, diagnosis: { lines: [] } };
  const rawCheck = validateHard(built.instance, raw);
  // 보정: 교사가 정한 보정 기준(인원·남녀·성적 허용 폭)도 기초 배정안과 다시 견줘 확인한다.
  if (mode === 'repair') {
    const cmp = compareToBase(built.instance, built.baseAssignment, raw, built.settings.repair);
    if (rawCheck.valid && cmp.criteriaCheck?.ok !== true) return { ok: false, status: 'VERIFY_FAILED', message: AUTO_TEXT.VERIFY_FAILED, diagnosis: { lines: [] } };
  }
  const assignment = {};
  for (const id of ids) assignment[id] = classNoOf(raw[id]);

  // ── 독립 검증기로 다시 계산 ──
  const nextStudents = students.map((s) => (Object.hasOwn(assignment, s.id) ? { ...s, newClass: assignment[s.id] } : s));
  const after = analyzeSheet({ students: nextStudents, relations, settings });
  if (!rawCheck.valid || after.plan.problems.hard.length || after.plan.assigned !== after.total) {
    return { ok: false, status: 'VERIFY_FAILED', message: AUTO_TEXT.VERIFY_FAILED, diagnosis: { lines: after.plan.problems.hard.map((p) => p.text) } };
  }

  const changes = students
    .filter((s) => Object.hasOwn(assignment, s.id) && s.newClass !== assignment[s.id])
    .map((s) => ({ studentId: s.id, from: Number.isInteger(s.newClass) ? s.newClass : null, to: assignment[s.id] }));
  const b = problemCounts(before), a = problemCounts(after);
  const summary = {
    movedCount: changes.length,
    hardBefore: b.hard, hardAfter: a.hard, preferBefore: b.prefer, preferAfter: a.prefer, burdenBefore: b.burden, burdenAfter: a.burden,
    minimalityProven,
    ...(after.plan.compare ? { baseMovedCount: after.plan.compare.moved } : {}),
  };
  // "지금 표 대비 바뀌는 학생"과 "기초 배정 대비 옮긴 학생"은 기준이 다르다. 둘을 한 문장에 섞지 않는다.
  const baseMoved = summary.baseMovedCount;
  let head = changes.length
    ? `지금 표에서 새 반이 바뀌는 학생은 ${changes.length}명입니다.`
    : '지금 새 반 그대로 쓸 수 있습니다. 바뀌는 학생이 없습니다.';
  if (mode === 'repair' && Number.isInteger(baseMoved)) {
    head += baseMoved === 0
      ? (changes.length ? ' 모두 기초 반으로 돌아가는 학생이며, 기초 배정안 대비 옮기는 학생은 0명입니다.' : '')
      : ` 기초 배정안 대비 옮기는 학생은 ${baseMoved}명입니다.`;
    if (result.status === 'NO_CHANGE_NEEDED') extraLines = []; // "아무도 옮기지 않았습니다"가 위 문장과 엇갈리지 않게
  }
  const tail = [];
  if (a.prefer) tail.push(`되도록 지킬 조건 가운데 ${a.prefer}건은 남아 있습니다.`);
  return {
    ok: true,
    status: mode === 'repair' ? result.status : result.status === 'OPTIMAL' ? 'OPTIMAL' : 'FEASIBLE',
    changes, assignment, summary,
    message: [head, ...extraLines, ...tail].join(' '),
  };

  function failure(status, diagnosis, kind) {
    const st = ['INFEASIBLE', 'BLOCKED_BY_CRITERIA', 'UNKNOWN', 'NOT_READY'].includes(status) ? status : 'UNKNOWN';
    let lines = [];
    if (kind === 'full' && diagnosis?.source === 'preflight') lines = preflightIssueLines(diagnosis.issues ?? [], names);
    else if (kind === 'repair' && diagnosis) {
      const view = infeasibleView(diagnosis, names);
      if (st === 'BLOCKED_BY_CRITERIA') {
        // 무엇이 문제인지 + "허용 폭을 넓히면 풀리는가"(가정 계산일 뿐 — 기준을 스스로 넓혀 적용하지 않는다)
        const unit = built.criteria?.academicUnit ?? null;
        lines = [...view.conditions, ...(diagnosis.whatIf ?? []).map((w) => whatIfLineText(w, unit, built.settings.repair))];
      } else if (st === 'UNKNOWN') lines = view.decisions;
      else lines = [...view.conditions, ...view.decisions];
    }
    const msg = st === 'NOT_READY' ? (lines[0] ?? AUTO_TEXT.NOT_READY) : AUTO_TEXT[st];
    return { ok: false, status: st, message: msg, diagnosis: { lines, ...(diagnosis?.whatIf?.length ? { whatIf: diagnosis.whatIf } : {}) } };
  }
}
