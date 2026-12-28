// toInstance.mjs — 공동 편집 표(학생 문서·관계 문서·방 설정)를 옛 엔진·검증기 입력(ca-instance/0.1)으로 바꾸는 얇은 층.
// - 옛 core 모듈은 고치지 않고 정의만 가져다 쓴다(가중치 DEFAULT_BALANCE, 성적 설정 academicSettingsFor, 보정 기준 resolveCriteria).
// - 표 = 계획: newClass(새 반) 칸이 지금의 편성안, baseClass(기초 반)는 기초 배정안 원본.
// - 순수 ESM(브라우저·Node 공용). Firebase·화면을 모른다. 엔진(core/engine)을 import 하지 않는다.
import { DEFAULT_BALANCE, ENGINE_SCHEMA_VERSION } from '../core/adapter/toEngineInstance.mjs';
import { academicSettingsFor } from '../core/importers/basePlan.mjs';
import { resolveCriteria } from '../core/validator/repairCheck.mjs';
import { REPAIR_CAPACITY_SLACK, DEFAULT_NET_TOLERANCE, validNetTolerance, validSoftMoveBudget } from '../core/schema/schema.mjs';
import { GROUP_SEPARATE, LIMITS, relationGroups } from './cells.mjs';

/** [개정 1] 보정 방식의 필수 정원 = 기초 인원 ± REPAIR_CAPACITY_SLACK(2) */
export { REPAIR_CAPACITY_SLACK };

export const classIdOf = (n) => `N${n}`;
export const classNoOf = (id) => Number(String(id).slice(1));

export const CLASS_COUNT_MIN = 2;
export const CLASS_COUNT_MAX = 20;
export const DEFAULT_REPAIR = Object.freeze({
  sizeTolerance: 0, genderTolerance: 0, limitAcademic: true, softMoveBudget: null, netTolerance: DEFAULT_NET_TOLERANCE, resolvePreferred: true, relieveBurden: true,
});

const ENGINE_TYPE = Object.freeze({
  must_separate: 'MUST_SEPARATE', must_together: 'MUST_TOGETHER', prefer_separate: 'PREFER_SEPARATE', prefer_together: 'PREFER_TOGETHER',
  couple: 'PREFER_SEPARATE',
});
const GENDER = Object.freeze({ 남: 'M', 여: 'F' });
const GRADES = [-4, -3, -2, -1, 0, 1, 2, 3];

const isInt = (v) => Number.isInteger(v);
const isBlank = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
const classInRange = (n, k) => isInt(n) && n >= 1 && n <= k;

/** 빈 줄 = 이름·이전 반·번호가 모두 빔(새로 추가만 하고 아직 안 적은 줄). */
export function isBlankRow(s) {
  return isBlank(s?.name) && isBlank(s?.prevClass) && isBlank(s?.number);
}

/**
 * 표를 정리한다(검사 결과만 모으고 멈추지 않는다 — 분석과 자동 편성이 함께 쓴다).
 * @returns {{ rows, blankRows:[id], missingFieldIds:[id], duplicateSeatIds:[id], prevClasses:number[] }}
 */
export function normalizeSheet(students) {
  const rows = [], blankRows = [], missingFieldIds = [];
  for (const s of students ?? []) {
    if (!s || typeof s.id !== 'string') continue;
    if (isBlankRow(s)) { blankRows.push(s.id); continue; }
    if (isBlank(s.name) || !GENDER[s.gender] || !isInt(s.prevClass) || !isInt(s.number)) missingFieldIds.push(s.id);
    rows.push(s);
  }
  const seat = new Map();
  for (const s of rows) {
    if (!isInt(s.prevClass) || !isInt(s.number)) continue;
    const key = `${s.prevClass}-${s.number}`;
    if (!seat.has(key)) seat.set(key, []);
    seat.get(key).push(s.id);
  }
  const duplicateSeatIds = [...seat.values()].filter((ids) => ids.length > 1).flat();
  const prevClasses = [...new Set(rows.map((s) => s.prevClass).filter(isInt))].sort((a, b) => a - b);
  return { rows, blankRows, missingFieldIds, duplicateSeatIds, prevClasses };
}

/**
 * 방 설정의 기본값을 푼다. settings 가 없거나 값이 틀리면 기본값: scoreKind 'score',
 * mode = 모든 학생에게 기초 반이 있으면 'repair'(기초 배정안 보정 — 추천 방식), 아니면 'full',
 * classCount = 보정이면 가장 큰 기초 반 번호, 아니면 이전 반 수.
 * @returns {{ classCount:number, mode:'full'|'repair', scoreKind:'score'|'rank', repair:object, configured:boolean }}
 */
export function effectiveSettings(students, settings) {
  return settingsFor(normalizeSheet(students), settings);
}

/** effectiveSettings 와 같은데 이미 정리한 표(normalizeSheet 결과)를 받는다. */
export function settingsFor(norm, settings) {
  const s = settings && typeof settings === 'object' ? settings : {};
  const { prevClasses } = norm;
  const allBase = norm.rows.length > 0 && norm.rows.every((r) => isInt(r.baseClass) && r.baseClass >= 1);
  const mode = s.mode === 'repair' || s.mode === 'full' ? s.mode : allBase ? 'repair' : 'full';
  const fallbackCount = mode === 'repair' && allBase ? Math.max(...norm.rows.map((r) => r.baseClass)) : prevClasses.length;
  const classCount = isInt(s.classCount) && s.classCount >= CLASS_COUNT_MIN && s.classCount <= CLASS_COUNT_MAX ? s.classCount : fallbackCount;
  const scoreKind = s.scoreKind === 'rank' ? 'rank' : 'score';
  const r = s.repair && typeof s.repair === 'object' ? s.repair : {};
  const repair = {
    sizeTolerance: [0, 1, 2].includes(r.sizeTolerance) ? r.sizeTolerance : DEFAULT_REPAIR.sizeTolerance,
    genderTolerance: [0, 1, 2].includes(r.genderTolerance) ? r.genderTolerance : DEFAULT_REPAIR.genderTolerance,
    limitAcademic: typeof r.limitAcademic === 'boolean' ? r.limitAcademic : DEFAULT_REPAIR.limitAcademic,
    softMoveBudget: validSoftMoveBudget(r.softMoveBudget) ? r.softMoveBudget : DEFAULT_REPAIR.softMoveBudget,
    netTolerance: validNetTolerance(r.netTolerance) ? r.netTolerance : DEFAULT_REPAIR.netTolerance,
    resolvePreferred: typeof r.resolvePreferred === 'boolean' ? r.resolvePreferred : DEFAULT_REPAIR.resolvePreferred,
    relieveBurden: typeof r.relieveBurden === 'boolean' ? r.relieveBurden : DEFAULT_REPAIR.relieveBurden,
  };
  return { classCount, mode, scoreKind, repair, configured: !!settings };
}

/**
 * 관계 문서 → 엔진 관계·학급 고정. 지워진 학생(명단에 없거나 빈 줄)을 가리키는 관계는 건너뛴다.
 * - 꼭 관계 묶음에서 한 명이 지워졌어도 남은 학생이 2명 이상이면 남은 학생끼리는 그대로 지킨다(필수 조건을 몰래 버리지 않음) → reducedRelations.
 * - 남은 학생이 모자라면 통째로 건너뜀 → danglingRelations. 모양이 틀린 관계(중복만 남음·모르는 종류·반 번호 없음) → invalidRelations.
 * - 그룹 대 그룹은 서로 다른 그룹의 학생 쌍마다 '꼭 다른 반' 하나로 푼다(relationId 는 모두 같다). 같은 그룹 안은 묶지 않는다.
 */
export function convertRelations(relations, activeIds) {
  const out = { relations: [], fixed: [], danglingRelations: [], reducedRelations: [], invalidRelations: [] };
  for (const r of relations ?? []) {
    if (!r || typeof r.id !== 'string') continue;
    const raw = Array.isArray(r.members) ? r.members.filter((m) => typeof m === 'string') : [];
    const uniq = [...new Set(raw)];
    const members = uniq.filter((m) => activeIds.has(m));
    const lost = members.length !== uniq.length;
    if (r.type === 'fixed') {
      if (uniq.length !== 1 || !isInt(r.classNo) || r.classNo < 1 || r.classNo > LIMITS.classMax) { out.invalidRelations.push(r.id); continue; }
      if (lost) { out.danglingRelations.push(r.id); continue; }
      out.fixed.push({ studentId: members[0], classId: classIdOf(r.classNo), relationId: r.id });
      continue;
    }
    if (r.type === GROUP_SEPARATE) {
      // 학생이 겹치면 나누는 자리를 믿을 수 없다. 추측하지 않고 모양이 틀린 관계로 알린다.
      const groups = uniq.length === r.members?.length ? relationGroups(r) : null;
      if (!groups) { out.invalidRelations.push(r.id); continue; }
      const [left, right] = groups.map((g) => g.filter((m) => activeIds.has(m)));
      if (!left.length || !right.length) { out.danglingRelations.push(r.id); continue; }
      if (lost) out.reducedRelations.push(r.id);
      for (const a of left) for (const b of right) {
        out.relations.push({ relationId: r.id, type: 'MUST_SEPARATE', members: [a, b], groupKind: 'pair', relationType: r.type });
      }
      continue;
    }
    const type = ENGINE_TYPE[r.type];
    if (!type || uniq.length < 2) { out.invalidRelations.push(r.id); continue; }
    if (members.length < 2) { out.danglingRelations.push(r.id); continue; }
    if (lost) out.reducedRelations.push(r.id);
    const pairOnly = type.startsWith('PREFER_');
    if (pairOnly && members.length !== 2) { out.invalidRelations.push(r.id); continue; }
    out.relations.push({ relationId: r.id, type, members, groupKind: members.length > 2 ? 'clique' : 'pair', relationType: r.type });
  }
  return out;
}

// 정원 규칙만 공유한다. 기초 인원 집계와 보정 적용 여부는 검증기가 독립적으로 판단한다.
export function capacity(n, k, baseSize) {
  if (baseSize != null) return { minSize: Math.max(1, baseSize - REPAIR_CAPACITY_SLACK), maxSize: baseSize + REPAIR_CAPACITY_SLACK };
  return { minSize: Math.max(1, Math.floor(n / k)), maxSize: Math.ceil(n / k) };
}

// 공유 설정의 중요도를 계산용 가중치에 반영한다. 기본 가중치는 바꾸지 않는다.
const EMPHASIS = {
  academic: { weights: ['acadDev', 'acadTop', 'acadMid', 'acadLow', 'acadMissing'], factors: { off: 0, weak: 0.2, normal: 1, strong: 3 } },
  burden: { weights: ['neg', 'N', 'g-4', 'g-3', 'g-2', 'g-1'], factors: { weak: 0.25, normal: 1, strong: 2 } },
  mixing: { weights: ['from'], factors: { weak: 0.25, normal: 1, strong: 4 } },
};

function balanceWeights(emphasis, active) {
  const weights = { ...DEFAULT_BALANCE.weights, female: 3, net: 1 };
  for (const [group, rule] of Object.entries(EMPHASIS)) {
    const level = emphasis[group];
    if (!Object.hasOwn(rule.factors, level)) continue;
    for (const key of rule.weights) {
      // -4가 없는 표는 새 항목을 조정하지 않고 기존과 같은 지표만 최적화한다.
      if (key === 'g-4' && !active.some(s => s.grade === -4)) continue;
      weights[key] *= rule.factors[level];
    }
  }
  return weights;
}

/**
 * 엔진 입력을 만든다(검사 없이 — 분석과 buildInstance 가 함께 쓰는 내부 함수). 이름·성별이 빈 학생도 넣는다(성별은 '').
 * 안 본 등급(null)은 0으로 넣고 gradeReviewed:false 로 둔다 — 자동 편성 전에는 inputBlockers 가 UNREVIEWED_GRADES 로 막는다.
 */
export function makeInstance(norm, relations, eff, emphasis = {}) {
  const k = eff.classCount;
  const active = norm.rows;
  const activeIds = new Set(active.map((s) => s.id));
  const anyScore = active.some((s) => typeof s.score === 'number' && Number.isFinite(s.score));
  const as = academicSettingsFor(anyScore ? eff.scoreKind : null);
  const subject = as.subjects[0];
  const academic = as.enabled
    ? { enabled: true, subjects: as.subjects.slice(), direction: as.direction, aggregate: as.aggregate, minSubjects: as.minSubjects }
    : { enabled: false };
  const students = active.map((s) => ({
    studentId: s.id,
    currentClassId: `C${isInt(s.prevClass) ? s.prevClass : 0}`,
    currentNumber: isInt(s.number) ? s.number : null,
    name: String(s.name ?? ''),
    gender: GENDER[s.gender] ?? '',
    schoolLifeGrade: GRADES.includes(s.grade) ? s.grade : 0,
    gradeReviewed: GRADES.includes(s.grade),
    scores: academic.enabled && typeof s.score === 'number' && Number.isFinite(s.score) ? { [subject]: s.score } : {},
    excluded: false,
  }));
  const conv = convertRelations(relations, activeIds);

  const baseCount = new Map();
  for (const { baseClass } of active) baseCount.set(baseClass, (baseCount.get(baseClass) ?? 0) + 1);
  const repair = eff.mode === 'repair';
  const allBase = repair && active.length > 0 && active.every(s => isInt(s.baseClass) && s.baseClass > 0);
  const mismatch = allBase && (baseCount.size !== k || [...baseCount.keys()].some(n => n > k));
  const classes = Array.from({ length: k }, (_, i) => ({
    classId: classIdOf(i + 1), name: `${i + 1}반`,
    ...capacity(active.length, k, repair && !mismatch ? baseCount.get(i + 1) ?? 0 : null),
  }));
  const baseAssignment = repair ? Object.fromEntries(active.filter(s => isInt(s.baseClass) && s.baseClass > 0)
    .map(s => [s.id, classIdOf(s.baseClass)])) : null;
  let resize = null;
  if (mismatch && k > 0) {
    const { minSize, maxSize } = classes[0];
    // 범위 밖과 상한 초과 학생을 먼저 옮긴다. 이들로 하한을 못 채우면 부족한 만큼 더 옮긴다.
    const counts = classes.map((_, i) => baseCount.get(i + 1) ?? 0);
    const excess = active.length - counts.reduce((sum, n) => sum + Math.min(n, maxSize), 0);
    const shortage = counts.reduce((sum, n) => sum + Math.max(0, minSize - n), 0);
    resize = { baseCount: baseCount.size, minSize, maxSize, minimumMoves: active.length < k ? null : Math.max(excess, shortage) };
  }
  const assignment = {};
  for (const s of active) if (classInRange(s.newClass, k)) assignment[s.id] = classIdOf(s.newClass);

  const instance = {
    schemaVersion: ENGINE_SCHEMA_VERSION,
    classes,
    currentClasses: [...new Set(students.map((s) => s.currentClassId))].sort(),
    genderRule: null,
    academic,
    students,
    relations: conv.relations.map(({ relationType, ...r }) => r),
    fixed: conv.fixed.map(({ relationId, ...f }) => f),
    balance: { ...DEFAULT_BALANCE, weights: resize || !repair ? balanceWeights(emphasis, active) : { ...DEFAULT_BALANCE.weights } },
    source: { kind: 'collab-sheet' },
  };
  // 첫 안은 기존 가중치로 계산한다. 전체 편성에서만 여러 안과 맞교환 결과를 비교한다.
  if (!repair) instance.fullBalance = { net: ['weak', 'strong'].includes(emphasis.net) ? emphasis.net : 'normal' };
  // 보정은 성적 '안 봄'이어도 별도 반 평균 제한을 검사할 수 있게 원래 성적을 남긴다.
  if (repair && !resize) instance.repairBalance = { ...emphasis };
  if (resize) instance.resize = { baseAssignment, current: assignment, emphasis };
  if ((resize || !repair) && emphasis.academic === 'off') {
    instance.academic = { enabled: false };
    for (const student of students) student.scores = {};
  }
  return { instance, assignment, baseAssignment, conv, resize };
}

/**
 * 자동 편성을 막는 입력 문제 목록(분석의 canRun 과 buildInstance 가 같은 기준을 쓴다).
 * @returns {{ code, message, studentIds }[]}  앞에 있을수록 먼저 고칠 것
 */
export function inputBlockers(norm, relations, eff) {
  const out = [];
  const k = eff.classCount;
  if (!norm.rows.length) return [{ code: 'NO_STUDENTS', message: '아직 학생 명단이 없습니다. 명단을 먼저 넣어 주세요.', studentIds: [] }];
  if (norm.missingFieldIds.length) {
    out.push({ code: 'MISSING_FIELDS', message: `이름·성별·이전 반·번호 가운데 빈 칸이 있는 학생이 ${norm.missingFieldIds.length}명 있습니다.`, studentIds: norm.missingFieldIds.slice() });
  }
  if (norm.duplicateSeatIds.length) {
    out.push({ code: 'DUPLICATE_SEAT', message: `이전 반·번호가 같은 학생이 둘 이상 있습니다(${norm.duplicateSeatIds.length}명). 번호를 확인해 주세요.`, studentIds: norm.duplicateSeatIds.slice() });
  }
  if (!isInt(k) || k < CLASS_COUNT_MIN || k > CLASS_COUNT_MAX) {
    out.push({ code: 'CLASS_COUNT', message: `새 학급 수는 ${CLASS_COUNT_MIN}~${CLASS_COUNT_MAX}개여야 합니다. 편성 설정에서 새 학급 수를 정해 주세요.`, studentIds: [] });
  } else {
    const ids = new Set(norm.rows.map((s) => s.id));
    const overFixed = (relations ?? []).filter((r) => r?.type === 'fixed' && isInt(r.classNo) && r.classNo > k
      && Array.isArray(r.members) && r.members.some((m) => ids.has(m)));
    if (overFixed.length) {
      out.push({ code: 'CLASS_COUNT', infeasible: true, message: `새 반 고정에 새 학급 수(${k}개)보다 큰 반 번호가 있습니다. 고정을 고치거나 새 학급 수를 늘려 주세요.`, studentIds: [...new Set(overFixed.flatMap((r) => r.members.filter((m) => ids.has(m))))] });
    }
    if (eff.mode === 'repair') {
      const noBase = norm.rows.filter((s) => !isInt(s.baseClass) || s.baseClass < 1).map((s) => s.id);
      if (noBase.length) out.push({ code: 'BASE_INCOMPLETE', message: `기초 반이 비어 있는 학생이 ${noBase.length}명 있습니다. 기초 배정안을 다시 가져오거나 전체 자동 방식을 골라 주세요.`, studentIds: noBase });
    }
  }
  const unreviewed = norm.rows.filter((s) => !GRADES.includes(s.grade)).map((s) => s.id);
  if (unreviewed.length) {
    out.push({ code: 'UNREVIEWED_GRADES', message: `학교생활 등급을 아직 안 본 학생이 ${unreviewed.length}명 있습니다(빈칸은 '0'과 다릅니다).`, studentIds: unreviewed });
  }
  return out;
}

/**
 * 표 → 엔진 입력.
 * @returns {{ ok:true, instance, assignment, baseAssignment, criteria, settings, skipped:{ blankRows, danglingRelations, reducedRelations, invalidRelations } }
 *         | { ok:false, code, message, studentIds? }}
 */
export function buildInstance({ students, relations, settings } = {}, { allowUnreviewed = false, emphasis } = {}) {
  const norm = normalizeSheet(students);
  const eff = settingsFor(norm, settings);
  const blockers = inputBlockers(norm, relations, eff).filter((b) => !(allowUnreviewed && b.code === 'UNREVIEWED_GRADES'));
  if (blockers.length) {
    const b = blockers[0];
    return { ok: false, code: b.code, message: b.message, ...(b.studentIds.length ? { studentIds: b.studentIds } : {}) };
  }
  const { instance, assignment, baseAssignment, conv, resize } = makeInstance(norm, relations, eff, emphasis);
  const criteria = eff.mode === 'repair' && !resize ? resolveCriteria(instance, eff.repair) : null;
  return {
    ok: true, instance, assignment, baseAssignment, criteria, resize, settings: eff,
    skipped: { blankRows: norm.blankRows, danglingRelations: conv.danglingRelations, reducedRelations: conv.reducedRelations, invalidRelations: conv.invalidRelations },
  };
}
