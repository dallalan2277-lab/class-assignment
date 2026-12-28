/** 편성안 미리 보기. 표와 관계는 고치지 않고, 적용할 새 반만 계산한다. */
import { computeBundles } from '../core/editor/bundles.mjs';
import { buildMove, buildSwap, movesOf } from '../core/editor/editOps.mjs';
import { compareToBase, resolveCriteria } from '../core/validator/repairCheck.mjs';
import { analyzeSheet, sheetNames } from './analysis.mjs';
import { classIdOf, classNoOf, makeInstance, normalizeSheet, settingsFor } from './toInstance.mjs';

export function sheetSig(students, relations, rawSettings) {
  return JSON.stringify([
    students.map((s) => [s.id, s.newClass, s.baseClass, s.grade, s.gender, s.prevClass, s.number, s.score, s.name]),
    (relations ?? []).map((r) => [r.id, r.type, r.members, r.classNo, r.splitAt]).sort(([a], [b]) => a.localeCompare(b)),
    rawSettings ?? null,
  ]);
}

/** 같은 문제인지 판단할 때, 학생이 지금 있는 반이나 안내 문장의 변화는 무시한다. */
export function problemKey(problem) {
  const { code, relationId, studentIds = [], classNos = [], raw = {} } = problem;
  const classNo = classNos[0] ?? classNoOf(raw.classId);
  switch (code) {
    case 'MUST_SEPARATE_VIOLATION': return `${code}|${relationId}|${studentIds.slice().sort().join(',')}`;
    case 'MUST_TOGETHER_VIOLATION': return `${code}|${relationId}`;
    case 'FIXED_VIOLATION': return `${code}|${studentIds[0]}|${raw.fixedClassId}`;
    // 빈 반은 정원 미달이 0명까지 간 것이다. 같은 반의 정원 문제로 이어서 견준다.
    case 'EMPTY_CLASS': return `CAPACITY_VIOLATION|${classNo}`;
    case 'CAPACITY_VIOLATION':
    case 'BURDEN':
    case 'BURDEN_SUM':
    case 'BURDEN_WORST': return `${code}|${classNo}`;
    case 'GENDER_RULE_VIOLATION': return `${code}|${classNo}|${raw.gender}`;
    default: return `${code}|${relationId ?? studentIds.slice().sort().join(',')}`;
  }
}

function bundleContext({ students, relations, settings }) {
  const norm = normalizeSheet(students);
  const eff = settingsFor(norm, settings);
  const { instance, assignment } = makeInstance(norm, relations, eff);
  const bundleInfo = computeBundles(instance);
  const byStudent = new Map();
  for (const bundle of bundleInfo.bundles.values()) {
    const assigned = bundle.members.map((id) => assignment[id]).filter(Boolean);
    const classes = [...new Set(assigned.map(classNoOf))].sort((a, b) => a - b);
    const info = { ...bundle, classes, split: classes.length > 1, incomplete: assigned.length < bundle.members.length };
    for (const id of bundle.members) byStudent.set(id, info);
  }
  return { bundleInfo, byStudent, assignment, rows: norm.rows, classCount: eff.classCount };
}

export function computeSheetBundles(sheet) {
  const { bundleInfo, byStudent } = bundleContext(sheet);
  return { bundleInfo, byStudent };
}

const fail = (code, message) => ({ ok: false, code, message });

// 반이 없는 학생은 맞교환할 수 없다. 상대 학생은 도착 반을 고르는 데만 쓴다.
export function resolvePlanPair(a, b, byStudent, classCount) {
  const assigned = (s) => Number.isInteger(s.newClass) && s.newClass >= 1 && s.newClass <= classCount;
  const left = byStudent.get(a.id), right = byStudent.get(b.id);
  if (!left?.incomplete && !right?.incomplete) return { a: a.id, b: b.id };
  const toClass = (s, dest) => ({ a: s.id, target: dest.newClass, gather: byStudent.get(s.id).split });
  if (!assigned(a) && assigned(b)) return toClass(a, b);
  if (!assigned(b) && assigned(a)) return toClass(b, a);
  if (assigned(a) && assigned(b)) {
    if (left.incomplete && !right.incomplete) return toClass(a, b);
    if (right.incomplete && !left.incomplete) return toClass(b, a);
  }
  return { a: a.id, hint: '옮길 반 머리의 ‘여기로 옮기기’를 눌러 주세요.' };
}

export function buildPlanOperation({ students, relations, settings, mode, sourceIds, targetIds, targetClassNo }) {
  if (!['move', 'swap', 'assign', 'gather'].includes(mode)) return fail('INVALID_MODE', '옮기는 방법을 다시 골라 주세요.');
  if (!sourceIds?.length || (mode === 'swap' && !targetIds?.length)) return fail('EMPTY_SELECTION', '옮길 학생을 골라 주세요.');
  const { bundleInfo, byStudent, assignment, rows, classCount } = bundleContext({ students, relations, settings });
  const ids = mode === 'swap' ? [...sourceIds, ...targetIds] : sourceIds;
  let selected = new Set(ids.map((id) => byStudent.get(id)));
  if (selected.has(undefined)) return fail('UNKNOWN_STUDENT', '표에 없는 학생이 있습니다. 다시 골라 주세요.');
  if (mode === 'swap' && [...selected].some((bundle) => bundle.incomplete)) {
    if (ids.length !== 2) return fail('NEED_TARGET', '미배정 학생이 있는 묶음은 옮길 반을 직접 골라 주세요.');
    const pair = resolvePlanPair(rows.find((s) => s.id === ids[0]), rows.find((s) => s.id === ids[1]), byStudent, classCount);
    if (pair.hint) return fail('NEED_TARGET', pair.hint);
    sourceIds = [pair.a];
    selected = new Set([byStudent.get(pair.a)]);
    targetClassNo = pair.target;
    mode = pair.gather ? 'gather' : 'assign';
  }
  if (mode === 'move' && selected.size === 1 && byStudent.get(sourceIds[0]).incomplete) {
    mode = byStudent.get(sourceIds[0]).split ? 'gather' : 'assign';
  }

  const names = sheetNames(rows);
  const notices = [];
  for (const bundle of selected) {
    if (bundle.split && (mode === 'move' || mode === 'swap')) {
      return {
        ...fail('SPLIT_BUNDLE', '꼭 같은 반 묶음이 여러 반에 나뉘어 있습니다. 먼저 같은 반으로 모아 주세요.'),
        splitClasses: bundle.classes,
      };
    }
    if (bundle.size > 1) {
      const label = bundle.members.map((id) => names.student(id)).join('·');
      notices.push(`${label} 학생은 꼭 같은 반 묶음이라 함께 움직입니다.`);
    }
  }
  if (mode !== 'swap' && !(Number.isInteger(targetClassNo) && targetClassNo >= 1 && targetClassNo <= classCount)) {
    return fail('INVALID_CLASS', '새 반 범위 안에서 옮길 반을 골라 주세요.');
  }

  let moves;
  if (mode === 'move' || mode === 'swap') {
    const result = mode === 'swap'
      ? buildSwap(assignment, bundleInfo, sourceIds, targetIds)
      : buildMove(assignment, bundleInfo, sourceIds, classIdOf(targetClassNo));
    if (!result.ok) return fail(result.code, result.message);
    moves = movesOf(result.op).map(({ studentId, fromClassId, toClassId }) => ({
      studentId, from: classNoOf(fromClassId), to: classNoOf(toClassId),
    }));
  } else {
    for (const bundle of selected) {
      if (mode === 'gather' && !bundle.split) return fail('NOT_SPLIT', '여러 반으로 나뉜 묶음을 골라 주세요.');
      if (mode === 'assign' && bundle.members.every((id) => assignment[id])) {
        return fail('ALREADY_ASSIGNED', '이미 배정된 학생은 이동을 이용해 주세요.');
      }
    }
    // 범위 밖의 반도 저장 직전 대조와 되돌리기에 필요하므로 원래 값을 보존한다.
    const original = new Map(rows.map((s) => [s.id, s.newClass ?? null]));
    moves = bundleInfo.expand(sourceIds).filter((id) => original.get(id) !== targetClassNo)
      .map((studentId) => ({ studentId, from: original.get(studentId), to: targetClassNo }));
  }
  return { ok: true, kind: mode, moves, notices };
}

const isCapacity = (problem) => problem.code === 'CAPACITY_VIOLATION' || problem.code === 'EMPTY_CLASS';

function excess(problem) {
  if (!isCapacity(problem) && problem.code !== 'GENDER_RULE_VIOLATION') return 0;
  const { min, max, count } = problem.raw;
  return Math.max(0, min - count, count - max);
}

function compareProblems(before, after, kind, justCompleted) {
  const previous = new Map(before.map((p) => [problemKey(p), p]));
  const currentKeys = new Set(after.map(problemKey));
  const resolved = before.filter((p) => !currentKeys.has(problemKey(p)));
  const introduced = [], worsened = [], remaining = [], revealed = [];
  for (const problem of after) {
    const old = previous.get(problemKey(problem));
    if (old) {
      if (excess(problem) > excess(old)) worsened.push(problem);
      else remaining.push(problem);
    } else if (justCompleted && (kind === 'burden' ||
      (isCapacity(problem) && problem.raw.count < problem.raw.min))) {
      // 전원 배정 전에는 판정하지 않았던 항목이다. 정원 초과는 이전에도 판정했다.
      revealed.push(problem);
    } else introduced.push(problem);
  }
  const diff = { introduced, resolved, remaining, beforeCount: before.length, afterCount: after.length };
  if (kind === 'hard') diff.worsened = worsened;
  if (kind !== 'prefer') diff.revealed = revealed;
  return diff;
}

function repairNotices(students, relations, settings) {
  const { instance, baseAssignment, assignment, resize } = makeInstance(normalizeSheet(students), relations, settings);
  // 학급 수가 바뀌는 재편성에서는 기초 반 인원이 기준이 아니다(보정 기준 안내를 내지 않는다).
  if (resize) return [];
  const criteria = resolveCriteria(instance, settings.repair);
  const { criteriaCheck } = compareToBase(instance, baseAssignment, assignment, criteria);
  const labels = {
    SIZE_TOLERANCE: '전체 인원', MALE_TOLERANCE: '남학생 수', FEMALE_TOLERANCE: '여학생 수',
    ACADEMIC_TOLERANCE: settings.scoreKind === 'rank' ? '평균 성적 순위' : '평균 성적',
  };
  const byClass = new Map();
  for (const { classId, code } of criteriaCheck.violations) {
    if (!byClass.has(classId)) byClass.set(classId, []);
    byClass.get(classId).push(labels[code]);
  }
  return [...byClass].map(([id, fields]) =>
    `새 ${classNoOf(id)}반은 기초 배정과 비교해 ${fields.join('·')} 변화가 보정 기준을 넘습니다.`);
}

const complete = (analysis) => analysis.total > 0 && analysis.plan.assigned === analysis.total;

function verdictFor(hard, prefer, burden) {
  if (hard.introduced.length || hard.worsened.length) return 'BLOCKED';
  if (hard.resolved.length) return 'RESOLVES';
  if (prefer.introduced.length || burden.introduced.length) return 'SOFT_WORSE';
  return 'OK';
}

export function previewMoves({ students, relations, settings, moves, before }) {
  const current = before ?? analyzeSheet({ students, relations, settings });
  const changes = new Map(moves.map((m) => [m.studentId, m.to ?? null]));
  const next = students.map((s) => changes.has(s.id) ? { ...s, newClass: changes.get(s.id) } : s);
  const afterAnalysis = analyzeSheet({ students: next, relations, settings });
  const justCompleted = !complete(current) && complete(afterAnalysis);
  const a = current.plan, b = afterAnalysis.plan;
  const diff = (kind) => compareProblems(a.problems[kind], b.problems[kind], kind, justCompleted);
  const hard = diff('hard'), prefer = diff('prefer');
  const details = plan => plan.problems.burden.flatMap(p => p.items ?? [p]);
  const burden = compareProblems(details(a), details(b), 'burden', justCompleted);
  burden.beforeCount = a.problems.burden.length;
  burden.afterCount = b.problems.burden.length;
  const verdict = verdictFor(hard, prefer, burden);
  const classes = {};
  const touched = new Set(moves.flatMap(({ from, to }) => [from, to]));
  for (const stat of a.classes) {
    if (touched.has(stat.classNo)) classes[stat.classNo] = { before: stat, after: b.classes[stat.classNo - 1] };
  }
  const baseMoved = a.compare && b.compare ? { before: a.compare.moved, after: b.compare.moved } : null;
  const criteriaNotices = baseMoved ? repairNotices(next, relations, afterAnalysis.settings) : [];
  return {
    ok: verdict !== 'BLOCKED', verdict, hard, prefer, burden, classes, baseMoved, criteriaNotices,
    moves, sig: sheetSig(students, relations, settings), afterAnalysis,
  };
}

export function previewUndo({ students, relations, settings, undoMoves, hardKeysBefore, before }) {
  const preview = previewMoves({ students, relations, settings, moves: undoMoves, before });
  const { hard } = preview;
  if (hard.worsened.length) return { ...preview, ok: false, verdict: 'BLOCKED', allowedWithWarn: false };
  const original = new Set(hardKeysBefore);
  const allowedWithWarn = hard.introduced.length > 0
    && hard.introduced.every((p) => original.has(problemKey(p)));
  if (!allowedWithWarn) return { ...preview, allowedWithWarn };
  const verdict = verdictFor({ ...hard, introduced: [] }, preview.prefer, preview.burden);
  return {
    ...preview, allowedWithWarn, ok: true, verdict,
    message: `되돌리면 원래 있던 필수 문제 ${hard.introduced.length}건이 다시 생깁니다. 그래도 되돌릴까요?`,
  };
}
