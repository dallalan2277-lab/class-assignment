// autoAssign.mjs — 표 자료로 옛 엔진(Web Worker)을 한 번 돌려 "새 반을 이렇게 바꾸면 된다"는 미리 보기를 만든다.
// - mode 'full'   → Worker RUN_ASSIGNMENT(전체 자동, 최선 1안)
// - mode 'repair' → Worker RUN_REPAIR(기초 배정안 보정: 기초 반에서 가장 적게 옮김)
// - 표에 쓰지 않는다. 쓰기는 화면이 backend.applyNewClasses 로 한다.
// - 결과를 내기 전에 analyzeSheet(독립 검증기)로 다시 계산해 필수 위반이 하나라도 있으면 ok:false.
// - Worker 만들기·READY 대기·종료는 ui/state/cloudRepair.mjs 와 같은 방식(한 번 쓰고 끝냄).
// - 교사용 문장은 ui/state/teacherText.mjs 의 옛 문구를 쓴다. 등급·성적·메모는 문장에 넣지 않는다.
import { buildInstance, classNoOf, normalizeSheet } from './toInstance.mjs';
import { GROUP_SEPARATE, relationGroups } from './cells.mjs';
import { verifyPlan } from './verifyPlan.mjs';
import { compareToBase } from '../core/validator/repairCheck.mjs';
import { analyzeSheet, problemCounts, sheetNames } from './analysis.mjs';
import {
  preflightIssueLines, infeasibleView, repairMinimalityLines, whatIfLineText, SOFT_TIME_LIMIT_TEXT, softTimeLimited, burdenBudgetText,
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
 * 그룹 대 그룹 관계는 계산할 때 학생 쌍으로 풀린다. 원인을 알릴 때는 쌍마다 한 줄씩이 아니라 관계 하나로 묶는다.
 * - 부딪친 조건: 두 그룹의 학생을 모두 보인다. 지워진 학생은 뺀다(activeIds = 지금 명단).
 * - 지금 어긋난 쌍(보정 기준에 막혔을 때): 어긋난 학생만 모은다. 보통 관계도 함께 걸린 쌍은 원래 줄도 남긴다.
 */
function mergeGroupConflicts(diagnosis, relations, activeIds) {
  const groupsOf = new Map(relations.filter((r) => r?.type === GROUP_SEPARATE)
    .map((r) => [r.id, relationGroups(r)?.map((g) => g.filter((id) => activeIds.has(id)))]));
  const all = diagnosis.conflicts ?? [];
  const isClash = (c) => c.kind === 'MUST_SEPARATE_VIOLATION';
  const merged = new Set();
  const conflicts = [];
  for (const c of all) {
    const ids = isClash(c) ? c.relationIds ?? [] : [c.relationId];
    const grouped = ids.filter((id) => groupsOf.get(id));
    if (!grouped.length || grouped.length < ids.length) conflicts.push(c);
    for (const id of grouped.filter((x) => !merged.has(x))) {
      merged.add(id);
      const clashing = isClash(c) ? new Set(all.filter((x) => isClash(x) && x.relationIds?.includes(id)).flatMap((x) => x.studentIds)) : null;
      const groups = groupsOf.get(id).map((g) => (clashing ? g.filter((s) => clashing.has(s)) : g));
      conflicts.push({ ...c, kind: clashing ? 'SEPARATE_GROUPS_VIOLATION' : 'SEPARATE_GROUPS', studentIds: groups.flat(), groups });
    }
  }
  return { ...diagnosis, conflicts };
}

/**
 * @param {{ students, relations, settings }} sheet
 * @param {{ timeLimitMs?, onProgress?, workerFactory?, signal?, seed?, resizeLevel?, emphasis? }} opts
 * @returns 설계 3.3 의 모양
 */
export async function runAuto(sheet, { timeLimitMs = 10000, onProgress = null, workerFactory = defaultWorker, signal = null, seed = 1, resizeLevel = 'compromise', emphasis = sheet?.settings?.emphasis ?? {} } = {}) {
  const { students = [], relations = [], settings = null } = sheet ?? {};
  const before = analyzeSheet({ students, relations, settings });
  const impossible = before.canRun.blockers.filter(b => b.infeasible).map(b => b.text);
  if (before.total > 0 && before.total < before.settings.classCount) {
    impossible.push(`학생 ${before.total}명으로 ${before.settings.classCount}개 반을 모두 채울 수 없습니다. 새 학급 수를 줄여 주세요.`);
  }
  if (impossible.length) return { ok: false, status: 'INFEASIBLE', message: AUTO_TEXT.INFEASIBLE, diagnosis: { lines: impossible } };
  if (!before.canRun.ok) return { ok: false, status: 'NOT_READY', message: AUTO_TEXT.NOT_READY, blockers: before.canRun.blockers };
  const built = buildInstance({ students, relations, settings }, { emphasis });
  if (!built.ok) return { ok: false, status: 'NOT_READY', message: AUTO_TEXT.NOT_READY, blockers: [{ code: built.code, text: built.message, studentIds: built.studentIds ?? [] }] };

  const { resize } = built;
  if (resize) {
    if (!['minimum', 'balance'].includes(resizeLevel)) resizeLevel = 'compromise';
    built.instance.resize.level = resizeLevel;
  }
  const mode = resize ? 'resize' : built.settings.mode;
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
  let engineAssignment = null, minimalityProven = null, extraLines = [], reducedClasses = 0;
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
    if (!cand && resize && result.assignment) return invalid(['학급 수를 바꾼 편성 결과가 올바르지 않습니다.']);
    if (!cand) return failure(result.status, result.diagnosis, 'full');
    engineAssignment = cand.assignment;
  }

  // ── 받은 결과를 그대로(바꿔 읽기 전에) 독립 검증: 학생 목록·반 이름이 정확히 맞고 필수 조건을 모두 지켜야 한다 ──
  const ids = normalizeSheet(students).rows.map((s) => s.id);
  const raw = engineAssignment && typeof engineAssignment === 'object' ? engineAssignment : {};
  function invalid(lines) {
    return { ok: false, status: 'VERIFY_FAILED', message: AUTO_TEXT.VERIFY_FAILED, diagnosis: { lines } };
  }
  if (Array.isArray(raw)) return invalid(['학생별 배정 결과가 올바른 형식이 아닙니다.']);
  const checked = verifyPlan({ students, relations, settings }, { engineAssignment: raw, emphasis, resizeLevel: resize ? resizeLevel : null });
  if (!checked.valid) return invalid(checked.hard.map(p => p.text));
  if (mode === 'repair') {
    const cmp = compareToBase(built.instance, built.baseAssignment, raw, built.settings.repair);
    if (cmp.criteriaCheck?.ok !== true) return invalid(['기초 배정안 보정 기준을 벗어났습니다.']);
    reducedClasses = cmp.burden.reduced.length;
  }
  const assignment = {};
  for (const id of ids) assignment[id] = classNoOf(raw[id]);

  // ── 독립 검증기로 다시 계산 ──
  const nextStudents = students.map((s) => (Object.hasOwn(assignment, s.id) ? { ...s, newClass: assignment[s.id] } : s));
  const after = analyzeSheet({ students: nextStudents, relations, settings });
  if (after.plan.problems.hard.length || after.plan.assigned !== after.total) {
    return { ok: false, status: 'VERIFY_FAILED', message: AUTO_TEXT.VERIFY_FAILED, diagnosis: { lines: after.plan.problems.hard.map((p) => p.text) } };
  }

  const changes = students
    .filter((s) => Object.hasOwn(assignment, s.id) && s.newClass !== assignment[s.id])
    .map((s) => ({ studentId: s.id, from: Number.isInteger(s.newClass) ? s.newClass : null, to: assignment[s.id] }));
  const b = problemCounts(before), a = problemCounts(after);
  if (resize) {
    const moved = after.plan.compare.moved;
    minimalityProven = moved === resize.minimumMoves ||
      (resizeLevel !== 'balance' && result.minimality?.proven === true && result.minimality.moved === moved);
    extraLines.push(minimalityProven
      ? '이 단계에서 가장 적게 옮기는 방법임을 확인했습니다.'
      : '더 적게 옮기는 방법이 있을 수 있습니다.');
    // 정원만 따진 최소보다 많이 옮길 때는 그 까닭을 함께 알린다(증명된 경우에만 단정한다).
    if (minimalityProven && Number.isInteger(resize.minimumMoves) && moved > resize.minimumMoves) {
      extraLines.push(`${resizeLevel === 'compromise' ? '절충 기준과 꼭 지킬 관계·고정된 반' : '꼭 지킬 관계와 고정된 반'} 때문에 정원만 따질 때보다 ${moved - resize.minimumMoves}명 더 옮깁니다.`);
    }
  }
  const summary = {
    movedCount: changes.length,
    hardBefore: b.hard, hardAfter: a.hard, preferBefore: b.prefer, preferAfter: a.prefer, burdenBefore: b.burden, burdenAfter: a.burden,
    minimalityProven,
    ...(resize ? {
      resizeLevel, minimumMoves: resize.minimumMoves,
      extraMoves: minimalityProven ? Math.max(0, after.plan.compare.moved - resize.minimumMoves) : 0,
    } : {}),
    ...(mode !== 'repair' ? { ranges: classRanges(after.plan.classes, nextStudents) } : {}),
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
  if (resize) head += ` 기초 배정에서 ${baseMoved}명이 옮겨집니다. 정원 때문에 적어도 ${resize.minimumMoves}명이 옮겨야 합니다.`;
  const tail = [];
  if (reducedClasses) {
    summary.burdenReductionNote = `기초 배정과 비교해 ${reducedClasses}개 반의 합계 부담이 줄었지만 아직 허용 폭을 넘습니다.`;
    tail.push(summary.burdenReductionNote);
  }
  const budgetNote = mode === 'repair' && burdenBudgetText(result.stages, built.settings.repair, a.burden);
  if (budgetNote) { summary.burdenBudgetNote = budgetNote; tail.push(budgetNote); }
  if (a.prefer) tail.push(`되도록 지킬 조건 가운데 ${a.prefer}건은 남아 있습니다.`);
  return {
    ok: true,
    status: mode === 'repair' ? result.status : result.status === 'OPTIMAL' ? 'OPTIMAL' : 'FEASIBLE',
    changes, assignment, summary,
    message: [head, ...extraLines, ...tail].join(' '),
  };

  function failure(status, diagnosis, kind) {
    if (resize && status === 'BLOCKED_BY_CRITERIA') {
      const names = { M: '남학생 수', F: '여학생 수', negative: '음의 합계', positive: '양의 합계',
        net: '총합 점수', low: '-3 등급 인원', worst: '-4 등급 인원', high: '+3 등급 인원', mean: '평균 성적(석차)' };
      const fields = (diagnosis?.fields ?? []).map(f => names[f]).filter(Boolean);
      const strong = diagnosis?.fields?.some(f => (f === 'mean' && emphasis.academic === 'strong') ||
        (['negative', 'low', 'worst'].includes(f) && emphasis.burden === 'strong'));
      const hint = strong ? '이 항목을 ‘보통’으로 낮추거나 다른 단계를 골라 보세요.' : '‘가장 적게 옮기기’ 또는 ‘균형 먼저’를 골라 보세요.';
      return { ok: false, status, message: '절충 기준을 모두 지킬 수 없습니다. ' + hint,
        diagnosis: { lines: [diagnosis?.narrowed === false
          ? `필수 조건과 함께 맞추기 어려운 지표가 ${fields.join('·')} 가운데 있습니다. 시간 안에 더 좁히지 못했습니다.`
          : `필수 조건과 함께 맞추기 어려운 지표는 ${fields.join('·')}입니다.`] } };
    }
    const st = ['INFEASIBLE', 'BLOCKED_BY_CRITERIA', 'UNKNOWN', 'NOT_READY'].includes(status) ? status : 'UNKNOWN';
    let lines = [];
    if (kind === 'full' && diagnosis?.source === 'preflight') lines = preflightIssueLines(diagnosis.issues ?? [], names);
    else if (kind === 'repair' && diagnosis) {
      const view = infeasibleView(mergeGroupConflicts(diagnosis, relations, new Set(normalizeSheet(students).rows.map((s) => s.id))), names);
      if (st === 'BLOCKED_BY_CRITERIA') {
        // 무엇이 문제인지 + "허용 폭을 넓히면 풀리는가"(가정 계산일 뿐 — 기준을 스스로 넓혀 적용하지 않는다)
        const unit = built.criteria?.academicUnit ?? null;
        lines = [...view.conditions, ...(diagnosis.whatIf ?? []).map((w) => whatIfLineText(w, unit, built.settings.repair))];
      } else if (st === 'UNKNOWN') lines = view.decisions;
      else lines = [...view.conditions, ...view.decisions];
    }
    // 절충 기준이 좁으면 '불가능'을 증명하는 데도 시간이 모자랄 수 있다. 불가능이라 단정하지 않고 다음에 해 볼 일만 알린다.
    if (resize && st === 'UNKNOWN' && resizeLevel === 'compromise') {
      lines.push(Object.values(emphasis).includes('strong')
        ? '절충 기준이 좁으면 계산이 오래 걸립니다. ‘강하게’로 둔 항목을 ‘보통’으로 낮추거나 다른 단계를 골라 보세요.'
        : '절충 기준에 맞는 방법을 찾는 데 시간이 모자랐습니다. ‘가장 적게 옮기기’ 또는 ‘균형 먼저’를 골라 보세요.');
    }
    if (st === 'INFEASIBLE' && !lines.length) lines.push('필수 관계와 반별 정원을 함께 지킬 수 없습니다. 고정된 반과 꼭 함께 가거나 떨어져야 하는 학생을 확인해 주세요.');
    const msg = st === 'NOT_READY' ? (lines[0] ?? AUTO_TEXT.NOT_READY) : AUTO_TEXT[st];
    return { ok: false, status: st, message: msg, diagnosis: { lines, ...(diagnosis?.whatIf?.length ? { whatIf: diagnosis.whatIf } : {}) } };
  }
}

function classRanges(classes, students) {
  // 같은 이전 반에서 한 명도 오지 않은 새 반도 0명으로 센다.
  const counts = new Map();
  for (const s of normalizeSheet(students).rows) {
    if (!Number.isInteger(s.prevClass)) continue;
    if (!counts.has(s.prevClass)) counts.set(s.prevClass, Array(classes.length).fill(0));
    counts.get(s.prevClass)[s.newClass - 1]++;
  }
  const mixing = Math.max(0, ...Array.from(counts.values(), row => Math.max(...row) - Math.min(...row)));
  const ranges = Object.fromEntries(['size', 'M', 'F', 'negSum', 'posSum', 'totalScore', 'scoreMean'].map(key => {
    const values = classes.map(c => c[key]).filter(Number.isFinite);
    return [key, values.length === classes.length ? Math.max(...values) - Math.min(...values) : null];
  }));
  return { ...ranges, mixing };
}
