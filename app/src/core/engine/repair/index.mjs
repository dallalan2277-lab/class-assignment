import { preflight } from '../preflight.mjs';
import { getHighs } from '../solver_highs.mjs';
import { toStudentAssignment } from '../model.mjs';
import { compareToBase, diagnoseBase, isBaseComplete, resolveCriteria } from '../../validator/repairCheck.mjs';
import { repairModel, limitsOf, candidate, better } from './model.mjs';
import { search, soften } from './search.mjs';
import { narrowConflict } from './diagnosis.mjs';
import { optimize } from './highs.mjs';

export const REPAIR_ENGINE_VERSION = 'g2a-repair-1';

function conflict(instance, issue) {
  const { code, relationId, classId, reason } = issue;
  const classIds = issue.classIds ?? (classId ? [...new Set([classId, issue.fixedClassId].filter(Boolean))] : instance.classes.map(c => c.classId));
  const studentIds = issue.studentIds ?? (code === 'FIXED_OVER_CAPACITY' ?
    instance.fixed.filter(f => classIds.includes(f.classId)).map(f => f.studentId) : []);
  const ids = new Set(studentIds);
  const relationIds = instance.relations.filter(r => (relationId && r.relationId === relationId) ||
    (r.type.startsWith('MUST_') && r.members.filter(id => ids.has(id)).length > 1)).map(r => r.relationId);
  const text = {
    SEPARATION_GROUP_EXCEEDS_CLASSES: '서로 다른 반이어야 하는 묶음이 학급 수보다 많습니다.',
    FIXED_CONFLICT: reason === 'SEPARATE_SAME_CLASS' ? '필수 분리 학생이 같은 반에 고정되어 있습니다.' : '고정한 반이 서로 맞지 않습니다.',
    FIXED_OVER_CAPACITY: '고정한 학생 수가 정원을 넘습니다.',
    TOGETHER_SEPARATE_CONFLICT: '필수 동반 묶음 안에 필수 분리 관계가 있습니다.',
    GROUP_TOO_LARGE: '필수 동반 묶음이 학급 정원보다 큽니다.',
    CAPACITY_MISMATCH: '학생 수와 학급 정원이 맞지 않습니다.',
    GENDER_RULE_MISMATCH: '남녀 인원과 필수 성비가 맞지 않습니다.',
    UNREVIEWED_GRADES: '담임 검토가 끝나지 않았습니다.',
    MUST_SEPARATE_VIOLATION: '필수 분리 학생이 같은 반입니다.',
    MUST_TOGETHER_VIOLATION: '필수 동반 학생이 다른 반입니다.',
    FIXED_VIOLATION: '고정한 반과 기초 배정이 다릅니다.',
    CAPACITY_VIOLATION: '기초 배정 인원이 정원 범위를 벗어납니다.',
    GENDER_RULE_VIOLATION: '기초 배정이 필수 성비와 맞지 않습니다.',
    missing: '기초 배정에서 빠진 학생입니다.',
    unknown: '배정 대상이 아닌 학생입니다.',
    badClass: '기초 배정에 없는 학급 번호가 들어 있습니다.',
  }[code] ?? '관련 학생과 학급 설정을 확인해 주세요.';
  return { kind: code, studentIds, relationIds, classIds, text };
}

export async function runRepair({ instance, baseAssignment, criteria: settings, timeLimitMs = 10000,
  loadHighs = true, onProgress = null, shouldCancel = null, seed = 1 }) {
  const start = performance.now(), end = start + timeLimitMs;
  const timings = { searchMs: 0, highsMs: 0, softMs: 0 };
  const criteria = resolveCriteria(instance, settings);
  const minimality = { proven: false, tieBreakProven: false, method: null, lowerBound: 0 };
  const stages = { hard: { movedCount: null }, soft: { movedCount: 0, resolvedCount: 0, budget: criteria.softMoveBudget, skipped: [] } };
  const verification = { valid: false, criteriaOk: false, movedCountMatches: false };
  const emit = phase => { try { onProgress?.({ phase }); } catch { /* 진행 표시 오류는 계산에 영향 없음 */ } };
  // Worker가 다음 동기 계산을 시작하기 전에 대기 중인 취소 메시지를 받는다.
  const checkpoint = () => shouldCancel && new Promise(resolve => setTimeout(resolve, 0));
  function finish(status, extra) {
    timings.totalMs = performance.now() - start;
    return { engineVersion: REPAIR_ENGINE_VERSION, status, assignment: null, movedCount: null, minimality,
      stages, diagnosis: null, comparison: null, verification, timings, ...extra };
  }
  function fail(status, source, code, message, issues = [], whatIf = []) {
    const choice = {
      BLOCKED_BY_CRITERIA: ['REVIEW_CRITERIA', '가정 계산 결과를 보고 허용 폭을 바꿀지 정해 주세요.'],
      NOT_READY: ['CHECK_INPUT', '기초 배정과 담임 입력을 확인해 주세요.'],
      UNKNOWN: ['RETRY', '시간을 늘려 다시 계산하거나 조건을 확인해 주세요.'],
    }[status];
    return finish(status, { diagnosis: { source, code, message, conflicts: issues.map(i => conflict(instance, i)),
      teacherDecisions: [{ code: choice[0], text: choice[1] }], whatIf } });
  }
  const unknown = () => shouldCancel?.()
    ? fail('UNKNOWN', 'search', 'CANCELLED', '계산을 취소했습니다.')
    : fail('UNKNOWN', 'search', 'NO_PROOF', '제한 시간 안에 답을 찾지 못했습니다. 불가능이 확인된 것은 아닙니다.');

  emit('diagnose');
  const check = isBaseComplete(instance, baseAssignment);
  if (!check.ok) {
    const missing = ['missing', 'unknown', 'badClass'].filter(k => check[k].length)
      .map(k => ({ code: k, studentIds: check[k], classIds: [] }));
    return fail('NOT_READY', 'base', 'INCOMPLETE_BASE', '기초 배정에서 빠진 학생이나 잘못된 학생·학급이 있습니다.', missing);
  }
  async function infeasible(source, code, message, before) {
    const details = await narrowConflict(instance, baseAssignment, before, {
      end, loadHighs: timings.highsFailed ? false : loadHighs, shouldCancel, seed,
    });
    if (shouldCancel?.()) return unknown();
    return finish('INFEASIBLE', { diagnosis: { source, code, message, ...details,
      baseViolations: before.hard.violations, whatIf: [] } });
  }
  const pf = preflight(instance);
  if (pf.status !== 'OK') {
    const notReady = pf.status === 'NOT_READY' || pf.issues.some(i => ['INVALID_GRADE', 'INVALID_REFERENCE', 'SELF_RELATION'].includes(i.code));
    const issue = pf.issues.find(i => i.severity === 'error') ?? pf.issues[0];
    const message = conflict(instance, issue).text;
    if (notReady) return fail('NOT_READY', 'preflight', issue.code, message, pf.issues);
    return infeasible('preflight', issue.code, message, diagnoseBase(instance, baseAssignment, criteria));
  }
  const before = diagnoseBase(instance, baseAssignment, criteria);
  const m = repairModel(instance, baseAssignment, before, criteria);
  let highs;
  async function find(limits, deadline, probe = false) {
    const t = performance.now();
    const useHighs = loadHighs && !timings.highsFailed;
    const jsEnd = !useHighs || m.units.length <= 14 ? deadline : Math.min(deadline, t + (probe ? 120 : 750));
    const js = search(m, limits, jsEnd);
    timings.searchMs += performance.now() - t;
    let best = js.best, method = js.complete ? 'exhaustive' : null;
    if (!probe && best) timings.firstFeasibleMs = performance.now() - start;
    if (shouldCancel) await checkpoint();
    let tieBreakProven = js.complete;
    if (useHighs && !(probe && js.complete) && performance.now() < deadline && !shouldCancel?.()) {
      const begin = performance.now();
      if (!highs) emit('highs_loading');
      try {
        highs ??= await getHighs(loadHighs === true ? undefined : loadHighs);
        if (!shouldCancel?.()) {
          const result = optimize(highs, m, limits, best, deadline, seed, shouldCancel, probe);
          if (result.best) best = result.best;
          if (result.failed) timings.highsFailed = true;
          if (result.tieBreakProven) tieBreakProven = true;
          if (result.proven || result.impossible) method = 'highs';
        }
      } catch {
        timings.highsFailed = true; // 로딩 또는 풀이 실패는 불가능 증거가 아니다.
      }
      timings.highsMs += performance.now() - begin;
      emit('highs_done');
    }
    if (useHighs && timings.highsFailed && !method && !shouldCancel?.() && performance.now() < deadline) {
      const retryStart = performance.now();
      const retry = search(m, limits, deadline);
      timings.searchMs += performance.now() - retryStart;
      if (retry.best && better(retry.best, best)) best = retry.best;
      if (retry.complete) { method = 'exhaustive'; tieBreakProven = true; }
      if (!probe && best) timings.firstFeasibleMs ??= performance.now() - start;
    }
    return { best, method, tieBreakProven };
  }

  const limits = limitsOf(m, criteria);
  let hard = { best: candidate(m, m.original), method: 'exhaustive', tieBreakProven: true };
  if (before.counts.hard) {
    emit('search');
    if (shouldCancel?.() || performance.now() >= end) return unknown();
    hard = await find(limits, end);
  }
  if (shouldCancel?.()) return unknown();
  if (!hard.best) {
    if (!hard.method || performance.now() >= end) return unknown();
    const plain = await find(limitsOf(m, null), end, true);
    if (shouldCancel?.()) return unknown();
    if (!plain.best) {
      if (!plain.method) return unknown();
      return infeasible(plain.method, 'HARD_INFEASIBLE', '필수 조건을 모두 지키는 배정이 없습니다.', before);
    }
    const changes = [];
    for (const k of ['sizeTolerance', 'genderTolerance']) if (criteria[k] < 2) changes.push({ [k]: criteria[k] + 1 });
    if (criteria.limitAcademic) {
      const wider = criteria.academicTolerance === 0 ? criteria.defaults.academicTolerance : criteria.academicTolerance * 2;
      if (Number.isFinite(wider) && wider > criteria.academicTolerance) changes.push({ academicTolerance: wider });
      changes.push({ limitAcademic: false });
    }
    const whatIf = [];
    for (const change of changes) {
      if (shouldCancel?.()) return unknown();
      const now = performance.now();
      const trialCriteria = resolveCriteria(instance, { ...criteria, ...change });
      const deadline = now + (end - now) / (changes.length - whatIf.length);
      const trial = now < end ? await find(limitsOf(m, trialCriteria), deadline, true) : {};
      whatIf.push({ change, status: trial.best ? 'REPAIRED' : trial.method ? 'BLOCKED_BY_CRITERIA' : 'UNKNOWN',
        movedCount: trial.best?.moved ?? null });
    }
    return fail('BLOCKED_BY_CRITERIA', hard.method, 'CRITERIA_INFEASIBLE',
      '필수 조건은 지킬 수 있지만 현재 허용 폭 안에서는 불가능합니다.', before.hard.violations, whatIf);
  }
  minimality.proven = !!hard.method;
  minimality.tieBreakProven = hard.tieBreakProven;
  minimality.method = hard.method;
  minimality.lowerBound = hard.method ? hard.best.moved : 1;
  stages.hard.movedCount = hard.best.moved;
  if (criteria.softMoveBudget && (criteria.resolvePreferred || criteria.relieveBurden)) {
    emit('soft');
    if (shouldCancel) await checkpoint();
  }
  if (shouldCancel?.()) return unknown();
  const softStart = performance.now();
  const { current, stage } = soften(m, limits, hard.best, criteria, end, shouldCancel);
  stages.soft = stage;
  timings.softMs = performance.now() - softStart;
  if (shouldCancel?.()) return unknown();
  const assignment = toStudentAssignment(m, current.x);
  const comparison = compareToBase(instance, baseAssignment, assignment, criteria);
  verification.valid = !comparison.hard.after.length;
  verification.criteriaOk = comparison.criteriaCheck.ok;
  verification.movedCountMatches = comparison.moved === current.moved;
  if (!Object.values(verification).every(Boolean)) return fail('UNKNOWN', 'validator', 'VERIFICATION_FAILED', '보정안을 다시 확인한 결과가 일치하지 않습니다.');
  emit('validated');
  return finish(current.moved ? 'REPAIRED' : 'NO_CHANGE_NEEDED', { assignment, movedCount: current.moved, comparison });
}
