// projections.mjs — 역할·화면별 데이터 최소화(허용 목록 방식) + 민감정보 누출 자동 검사기
// 모든 화면 자료는 "필요한 항목만 골라 새로 만드는" 방식이다(원본에서 지우는 방식이 아님).
// 순수 ESM: 브라우저·Node 공통.
// Gate 0 PoC 이관 + [G1 추가] participantStatsLevel('sizeGender' 기본 | 'full'), 성적 미사용(academicSettings.enabled=false) 시
// 성적 집계 완전 제외, 제외 학생 미출력, 금지 키 deviationCard·optionalRuleSlots 추가, 새 번호 동명이인 정렬 고정.
import { summarizeGrades, RELATION_TYPES, isAcademicEnabled, activeStudents, PARTICIPANT_STATS_LEVELS, DEFAULT_PARTICIPANT_STATS_LEVEL, baseAssignmentHash } from '../schema/schema.mjs';

/**
 * hostState = { project, snapshot, plan:{ planId, version, assignment:{studentId:newClassId} } }
 * - project: 담당자 원본(성적 포함), snapshot: 통합 입력 스냅샷(등급·관계 포함)
 * 호스트 화면은 hostState 를 그대로 쓰며, 네트워크로는 절대 보내지 않는다.
 */

const gradeMap = (snapshot) => new Map(snapshot.evaluations.map((e) => [e.studentId, e.schoolLifeGrade]));

export function classIdsOf(hostState) {
  return [...hostState.project.targetClassSettings.classIds];
}

/** 참여자 집계 수준: 옵션 → hostState.participantStatsLevel → 기본 'sizeGender'(더 안전한 쪽). */
export function statsLevelOf(hostState, opts = {}) {
  const level = opts.statsLevel ?? hostState?.participantStatsLevel ?? DEFAULT_PARTICIPANT_STATS_LEVEL;
  if (!PARTICIPANT_STATS_LEVELS.includes(level)) throw new Error(`알 수 없는 참여자 집계 수준: ${level}`);
  return level;
}

const membersOf = (hostState, cid) => activeStudents(hostState.project).filter((s) => hostState.plan.assignment[s.studentId] === cid);

/**
 * 새 학급별 집계 (협의 참여 교사용). 개별 학생의 등급·성적은 나오지 않고 합계·분포만 나온다.
 * - 'sizeGender'(기본): 인원·남·여만 — 교환 전후 집계 차이로 개별 등급을 역추론하는 위험 차단(05 §2.11).
 * - 'full': 7단계 분포·양/음 수·P·N(+ 성적 사용 시 scoreAvg 등).
 * - 성적 미사용(academicSettings.enabled=false)이면 scoreAvg·scoreValidCount·scoreMissing 항목 자체가 없다(null 아님).
 * - 평가가 없는 학생은 0 으로 채우지 않고 오류(MISSING_EVALUATION)로 멈춘다(D8).
 */
export function computeClassStats(hostState, onlyClassIds = null, opts = {}) {
  const { project, snapshot } = hostState;
  const level = statsLevelOf(hostState, opts);
  const academic = isAcademicEnabled(project);
  const grades = gradeMap(snapshot);
  const ids = onlyClassIds ?? classIdsOf(hostState);
  const out = {};
  for (const cid of ids) {
    const members = membersOf(hostState, cid);
    const row = {
      total: members.length,
      male: members.filter((s) => s.gender === 'M').length,
      female: members.filter((s) => s.gender === 'F').length,
    };
    if (level === 'full') {
      const missing = members.filter((s) => !grades.has(s.studentId)).map((s) => s.studentId);
      if (missing.length) { const e = new Error(`평가가 없는 학생이 있습니다: ${missing.length}명`); e.code = 'MISSING_EVALUATION'; e.studentIds = missing; throw e; }
      Object.assign(row, summarizeGrades(members.map((s) => grades.get(s.studentId))));
      if (academic) {
        const scores = members.map((s) => s.score).filter((v) => typeof v === 'number');
        row.scoreAvg = scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null;
        row.scoreValidCount = scores.length;
        row.scoreMissing = members.length - scores.length;
      }
    }
    out[cid] = row;
  }
  return out;
}

/**
 * 호스트 쪽 최소 필수 조건 점검(교환 차단용 안전장치). 최종 판정은 g0-engine 의 독립 검증기가 한다.
 * 필수 분리/분리 그룹: 같은 반이면 위반. 필수 동반/동반 그룹: 다른 반이면 위반. 학급 고정: 다른 반이면 위반.
 */
export function checkMustConstraints(snapshot, assignment) {
  const violations = [];
  let preferTotal = 0, preferSatisfied = 0;
  for (const r of snapshot.relations) {
    if (r.status !== 'active') continue;
    const cls = r.studentIds.map((id) => assignment[id]);
    const distinct = new Set(cls).size;
    const ok = r.family === 'separate' ? distinct === cls.length : distinct === 1;
    if (r.strength === 'must') { if (!ok) violations.push({ relationType: r.relationType, studentIds: r.studentIds }); }
    else { preferTotal += 1; if (ok) preferSatisfied += 1; }
  }
  for (const f of snapshot.fixedAssignments ?? []) {
    if (assignment[f.studentId] !== f.targetClassId) violations.push({ relationType: 'fixed_class', studentIds: [f.studentId] });
  }
  return { ok: violations.length === 0, violations, preferTotal, preferSatisfied };
}

/**
 * 참여자 화면의 필수 조건 요약. opts.summarizeConstraints(assignment) 를 주면(호스트가 독립 검증기 결과를 주입, 05 §7.4) 그것을 쓰고,
 * 없으면 PoC checkMustConstraints(관계·고정만) 로 센다.
 * 'sizeGender' 수준에서는 권장 관계 충족 수를 보내지 않는다(교환 전후 차이로 두 학생의 관계 유무를 추론할 수 있으므로).
 */
export function constraintSummaryOf(hostState, opts = {}) {
  const level = statsLevelOf(hostState, opts);
  let sum;
  if (typeof opts.summarizeConstraints === 'function') sum = opts.summarizeConstraints(hostState.plan.assignment);
  else {
    const c = checkMustConstraints(hostState.snapshot, hostState.plan.assignment);
    sum = { mustViolationCount: c.violations.length, preferSatisfiedCount: c.preferSatisfied, preferTotalCount: c.preferTotal };
  }
  return level === 'full'
    ? { mustViolationCount: sum.mustViolationCount, preferSatisfiedCount: sum.preferSatisfiedCount, preferTotalCount: sum.preferTotalCount }
    : { mustViolationCount: sum.mustViolationCount };
}

/** 참여 교사 화면용 스냅샷: 이름·성별·이전 반/번호·새 반 + 학급 집계. 개별 등급·성적·관계·사유 없음. 제외 학생 없음. */
export function participantSnapshot(hostState, opts = {}) {
  const { project, plan } = hostState;
  return {
    kind: 'ParticipantView',
    planId: plan.planId,
    planVersion: plan.version,
    classIds: classIdsOf(hostState),
    students: activeStudents(project).map((s) => ({ studentId: s.studentId, name: s.name, gender: s.gender, currentClassId: s.currentClassId, currentNumber: s.currentNumber })),
    assignment: { ...plan.assignment },
    classStats: computeClassStats(hostState, null, opts),
    constraintSummary: constraintSummaryOf(hostState, opts),
  };
}

/** 편집 1건 이후 참여자에게 보낼 변경분(바뀐 학생 배정 + 바뀐 학급 집계). */
export function participantChanges(hostState, changedStudentIds, affectedClassIds, opts = {}) {
  return {
    assignment: Object.fromEntries(changedStudentIds.map((id) => [id, hostState.plan.assignment[id]])),
    classStats: computeClassStats(hostState, [...new Set(affectedClassIds)], opts),
    constraintSummary: constraintSummaryOf(hostState, opts),
  };
}

/**
 * 전자칠판(공개 화면). 기본 level='aggregate': 학급별 인원·성비만.
 * level='names'(교사 승인 시): 학급별 이름 목록까지. 어떤 경우에도 등급·성적·관계·등급 분포 없음.
 */
export function boardView(hostState, { level = 'aggregate', lastChange = null } = {}) {
  const { plan } = hostState;
  const classes = classIdsOf(hostState).map((cid) => {
    const members = membersOf(hostState, cid);
    const row = { classId: cid, total: members.length, male: members.filter((s) => s.gender === 'M').length, female: members.filter((s) => s.gender === 'F').length };
    if (level === 'names') row.students = members.map((s) => ({ name: s.name })).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    return row;
  });
  const view = { kind: 'BoardView', level, planVersion: plan.version, classes };
  if (lastChange) view.lastChange = { changedClassIds: [...lastChange.changedClassIds] };
  return view;
}

/** 새 번호 정렬 비교(numberingRule 'name_ko'): 가나다 이름순, 동명이인은 기존 반·번호·ID 순으로 고정(실행마다 같은 번호). */
export function compareForNumbering(a, b) {
  return a.name.localeCompare(b.name, 'ko')
    || (a.currentClassId < b.currentClassId ? -1 : a.currentClassId > b.currentClassId ? 1 : 0)
    || (a.currentNumber - b.currentNumber)
    || (a.studentId < b.studentId ? -1 : a.studentId > b.studentId ? 1 : 0);
}

function numbered(hostState) {
  const rule = hostState.project.numberingRule ?? 'name_ko';
  if (rule !== 'name_ko') throw new Error(`지원하지 않는 새 번호 규칙: ${rule}`);
  const rows = [];
  for (const cid of classIdsOf(hostState)) {
    const members = membersOf(hostState, cid).sort(compareForNumbering);
    members.forEach((s, i) => rows.push({ s, newClassId: cid, newNumber: i + 1 })); // 번호 규칙은 학교 설정(현재: 이름순 임시 [교사 확인])
  }
  return rows;
}

/** 게시용 엑셀: 새 반·새 번호·이름만. */
export function publicExcelRows(hostState) {
  return numbered(hostState).map(({ s, newClassId, newNumber }) => ({ newClassId, newNumber, name: s.name }));
}

export const TEACHER_EXCEL_SENSITIVE_OPTIONS = Object.freeze(['schoolLifeGrade', 'score']);

/**
 * [G2A] 기초 배정안(바뀌지 않는 원본)이 있으면 돌려준다(없으면 null). 내용 지문이 맞지 않으면 내보내지 않도록 던진다.
 */
export function baseAssignmentOf(hostState) {
  const ba = hostState?.project?.baseAssignment;
  if (!ba) return null;
  if (!ba.assignment || ba.contentHash !== baseAssignmentHash(ba.assignment)) {
    const e = new Error('기초 배정안 원본이 바뀌었습니다(내용 지문이 맞지 않음). 기초 반편성 엑셀을 다시 가져와 주세요.'); e.code = 'BASE_ASSIGNMENT_TAMPERED'; throw e;
  }
  return ba;
}

/** 교사용 엑셀: 기본은 민감정보 없음. 학교가 승인한 항목만 approvedSensitiveFields 로 추가.
 *  [G2A] 기초 배정안이 있을 때만 baseClassId(기초 배정 반)·changed(기초 배정과 다르면 true) 열을 더한다. */
export function teacherExcelRows(hostState, { approvedSensitiveFields = [] } = {}) {
  for (const f of approvedSensitiveFields) if (!TEACHER_EXCEL_SENSITIVE_OPTIONS.includes(f)) throw new Error(`승인 목록에 없는 항목: ${f}`);
  if (approvedSensitiveFields.includes('score') && !isAcademicEnabled(hostState.project)) {
    const e = new Error('성적을 쓰지 않는 편성이라 성적 열을 넣을 수 없습니다.'); e.code = 'ACADEMIC_DISABLED'; throw e;
  }
  const grades = gradeMap(hostState.snapshot);
  const base = baseAssignmentOf(hostState);
  return numbered(hostState).map(({ s, newClassId, newNumber }) => {
    const row = { newClassId, newNumber, name: s.name, gender: s.gender, currentClassId: s.currentClassId, currentNumber: s.currentNumber };
    if (base) {
      row.baseClassId = base.assignment[s.studentId] ?? null;
      row.changed = row.baseClassId !== newClassId;
    }
    if (approvedSensitiveFields.includes('schoolLifeGrade')) row.schoolLifeGrade = grades.get(s.studentId);
    if (approvedSensitiveFields.includes('score')) row.score = s.score;
    return row;
  });
}

/**
 * [G2A] '변경 내역' 줄: 기초 배정과 최종 반이 다른 학생만(교사용 줄 순서 = 최종 반·새 번호 순).
 * 반·번호·이름·기초 배정 반·최종 반은 편성안과 원본에서 다시 계산하고, 근거 문장만 호출하는 쪽이 넘긴다
 * (changeRows: [{studentId, reason}] 또는 {studentId: reason}; 없으면 빈 칸).
 */
export function changeListRows(hostState, { changeRows = null } = {}) {
  const base = baseAssignmentOf(hostState);
  if (!base) { const e = new Error('기초 배정안이 없어 변경 내역을 만들 수 없습니다.'); e.code = 'NO_BASE_ASSIGNMENT'; throw e; }
  const reasons = new Map();
  if (Array.isArray(changeRows)) for (const r of changeRows) { if (r?.studentId) reasons.set(r.studentId, r.reason ?? ''); }
  else if (changeRows && typeof changeRows === 'object') for (const [id, v] of Object.entries(changeRows)) reasons.set(id, typeof v === 'string' ? v : (v?.reason ?? ''));
  const out = [];
  for (const { s, newClassId } of numbered(hostState)) {
    const baseClassId = base.assignment[s.studentId] ?? null;
    if (baseClassId === newClassId) continue;
    out.push({ currentClassId: s.currentClassId, currentNumber: s.currentNumber, name: s.name, baseClassId, newClassId, reason: String(reasons.get(s.studentId) ?? '') });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 누출 검사기
// ---------------------------------------------------------------------------

/** 어떤 공개 화면에도 나오면 안 되는 개별 민감 항목 이름. */
export const SENSITIVE_KEYS = Object.freeze([
  'score', 'scores', 'schoolLifeGrade', 'grade', 'reviewed', 'evaluations',
  'relations', 'relation', 'relationType', 'relationReason', 'reason', 'relationKey', 'sources', 'conflicts',
  // [G1 추가] 호스트 전용 편차 설명 카드(학생 이름+필수 관계 포함 가능), 추가 규칙 대상(특수교육 등 민감)
  'deviationCard', 'optionalRuleSlots',
]);
/** 학급 단위라도 공개 화면(전자칠판·게시용)에는 내지 않는 등급·성적 집계 항목. */
export const AGGREGATE_SENSITIVE_KEYS = Object.freeze(['gradeCounts', 'positiveCount', 'negativeCount', 'P', 'N', 'scoreAvg', 'scoreValidCount', 'scoreMissing', 'constraintSummary']);

/** [G2A] 기초 배정안과 그 비교 열: 교사용 내보내기(teacherExcel·teacherChangeList) 말고는 어디에도 나오면 안 된다. */
export const BASE_PLAN_KEYS = Object.freeze(['baseAssignment', 'baseClassId', 'changed', 'repairSettings', 'contentHash']);

const STUDENT_KEYS = ['studentId', 'name', 'gender', 'currentClassId', 'currentNumber'];
const STATS_KEYS = ['total', 'male', 'female', 'gradeCounts', 'positiveCount', 'negativeCount', 'P', 'N', 'scoreAvg', 'scoreValidCount', 'scoreMissing'];

export const LEAK_PROFILES = Object.freeze({
  participant: {
    allowedKeys: ['kind', 'planId', 'planVersion', 'classIds', 'students', 'assignment', 'classStats', 'constraintSummary', 'mustViolationCount', 'preferSatisfiedCount', 'preferTotalCount', ...STUDENT_KEYS, ...STATS_KEYS],
    dynamicContainers: ['assignment', 'classStats', 'gradeCounts'],
    forbiddenKeys: [...SENSITIVE_KEYS, ...BASE_PLAN_KEYS],
  },
  board: {
    allowedKeys: ['kind', 'level', 'planVersion', 'classes', 'classId', 'total', 'male', 'female', 'students', 'name', 'lastChange', 'changedClassIds'],
    dynamicContainers: [],
    forbiddenKeys: [...SENSITIVE_KEYS, ...AGGREGATE_SENSITIVE_KEYS, ...BASE_PLAN_KEYS],
  },
  publicExcel: {
    allowedKeys: ['newClassId', 'newNumber', 'name'],
    dynamicContainers: [],
    forbiddenKeys: [...SENSITIVE_KEYS, ...AGGREGATE_SENSITIVE_KEYS, ...BASE_PLAN_KEYS, 'gender', 'currentClassId', 'currentNumber', 'studentId'],
  },
  teacherExcel: {
    allowedKeys: ['newClassId', 'newNumber', 'name', 'gender', 'currentClassId', 'currentNumber', 'baseClassId', 'changed'],
    dynamicContainers: [],
    forbiddenKeys: [...SENSITIVE_KEYS, ...AGGREGATE_SENSITIVE_KEYS, 'baseAssignment', 'repairSettings', 'contentHash'],
  },
  // [G2A] '변경 내역'(교사용 둘째 시트·별도 CSV). 근거 문장(reason)은 호출하는 쪽이 검증기 결과로 만든 글이다.
  teacherChangeList: {
    allowedKeys: ['currentClassId', 'currentNumber', 'name', 'baseClassId', 'newClassId', 'reason'],
    dynamicContainers: [],
    forbiddenKeys: [...SENSITIVE_KEYS.filter((k) => k !== 'reason'), ...AGGREGATE_SENSITIVE_KEYS, 'baseAssignment', 'repairSettings', 'contentHash', 'studentId'],
  },
});

/**
 * 누출 검사. 1) 금지 항목 이름이 어디에든 있으면 FORBIDDEN_KEY
 * 2) 허용 목록에 없는 항목 이름이면 UNEXPECTED_KEY (새 항목이 몰래 추가되는 것 방지)
 * 3) sentinels(시험용 표식 값)가 직렬화 결과에 보이면 SENTINEL_FOUND
 */
export function scanForLeaks(data, profileName, { extraAllowedKeys = [], allowKeys = [], sentinels = [] } = {}) {
  const profile = LEAK_PROFILES[profileName];
  if (!profile) throw new Error(`알 수 없는 검사 기준: ${profileName}`);
  const allowed = new Set([...profile.allowedKeys, ...extraAllowedKeys, ...allowKeys]);
  const forbidden = new Set(profile.forbiddenKeys.filter((k) => !allowKeys.includes(k)));
  const dyn = new Set(profile.dynamicContainers);
  const violations = [];
  const walk = (v, path, dynamicChildren) => {
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`, false)); return; }
    if (!v || typeof v !== 'object') return;
    for (const [k, child] of Object.entries(v)) {
      const p = path ? `${path}.${k}` : k;
      if (forbidden.has(k)) violations.push({ code: 'FORBIDDEN_KEY', path: p, key: k });
      else if (!dynamicChildren && !allowed.has(k)) violations.push({ code: 'UNEXPECTED_KEY', path: p, key: k });
      walk(child, p, dyn.has(k));
    }
  };
  walk(data, '', false);
  if (sentinels.length) {
    const text = JSON.stringify(data);
    for (const s of sentinels) if (text.includes(String(s))) violations.push({ code: 'SENTINEL_FOUND', sentinel: String(s) });
  }
  return { ok: violations.length === 0, violations };
}

export const RELATION_TYPE_NAMES = Object.freeze(Object.keys(RELATION_TYPES));
