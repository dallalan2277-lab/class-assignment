// projections.mjs — 역할·화면별 데이터 최소화(허용 목록 방식) + 민감정보 누출 자동 검사기
// 모든 화면 자료는 "필요한 항목만 골라 새로 만드는" 방식이다(원본에서 지우는 방식이 아님).
// 순수 ESM: 브라우저·Node 공통.
import { summarizeGrades, RELATION_TYPES } from './schema.mjs';

/**
 * hostState = { project, snapshot, plan:{ planId, version, assignment:{studentId:newClassId} } }
 * - project: 담당자 원본(성적 포함), snapshot: 통합 입력 스냅샷(등급·관계 포함)
 * 호스트 화면은 hostState 를 그대로 쓰며, 네트워크로는 절대 보내지 않는다.
 */

const gradeMap = (snapshot) => new Map(snapshot.evaluations.map((e) => [e.studentId, e.schoolLifeGrade]));

export function classIdsOf(hostState) {
  return [...hostState.project.targetClassSettings.classIds];
}

/** 새 학급별 집계 (협의 참여 교사용). 개별 학생의 등급·성적은 나오지 않고 합계·분포만 나온다. */
export function computeClassStats(hostState, onlyClassIds = null) {
  const { project, snapshot, plan } = hostState;
  const grades = gradeMap(snapshot);
  const ids = onlyClassIds ?? classIdsOf(hostState);
  const out = {};
  for (const cid of ids) {
    const members = project.students.filter((s) => plan.assignment[s.studentId] === cid);
    const scores = members.map((s) => s.score).filter((v) => typeof v === 'number');
    out[cid] = {
      total: members.length,
      male: members.filter((s) => s.gender === 'M').length,
      female: members.filter((s) => s.gender === 'F').length,
      ...summarizeGrades(members.map((s) => grades.get(s.studentId) ?? 0)),
      scoreAvg: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null,
      scoreValidCount: scores.length,
      scoreMissing: members.length - scores.length,
    };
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

/** 참여 교사 화면용 스냅샷: 이름·성별·이전 반/번호·새 반 + 학급 집계. 개별 등급·성적·관계·사유 없음. */
export function participantSnapshot(hostState) {
  const { project, snapshot, plan } = hostState;
  const c = checkMustConstraints(snapshot, plan.assignment);
  return {
    kind: 'ParticipantView',
    planId: plan.planId,
    planVersion: plan.version,
    classIds: classIdsOf(hostState),
    students: project.students.map((s) => ({ studentId: s.studentId, name: s.name, gender: s.gender, currentClassId: s.currentClassId, currentNumber: s.currentNumber })),
    assignment: { ...plan.assignment },
    classStats: computeClassStats(hostState),
    constraintSummary: { mustViolationCount: c.violations.length, preferSatisfiedCount: c.preferSatisfied, preferTotalCount: c.preferTotal },
  };
}

/** 교환 1건 이후 참여자에게 보낼 변경분(바뀐 학생 배정 + 바뀐 두 학급 집계). */
export function participantChanges(hostState, changedStudentIds, affectedClassIds) {
  const c = checkMustConstraints(hostState.snapshot, hostState.plan.assignment);
  return {
    assignment: Object.fromEntries(changedStudentIds.map((id) => [id, hostState.plan.assignment[id]])),
    classStats: computeClassStats(hostState, affectedClassIds),
    constraintSummary: { mustViolationCount: c.violations.length, preferSatisfiedCount: c.preferSatisfied, preferTotalCount: c.preferTotal },
  };
}

/**
 * 전자칠판(공개 화면). 기본 level='aggregate': 학급별 인원·성비만.
 * level='names'(교사 승인 시): 학급별 이름 목록까지. 어떤 경우에도 등급·성적·관계·등급 분포 없음.
 */
export function boardView(hostState, { level = 'aggregate', lastChange = null } = {}) {
  const { project, plan } = hostState;
  const classes = classIdsOf(hostState).map((cid) => {
    const members = project.students.filter((s) => plan.assignment[s.studentId] === cid);
    const row = { classId: cid, total: members.length, male: members.filter((s) => s.gender === 'M').length, female: members.filter((s) => s.gender === 'F').length };
    if (level === 'names') row.students = members.map((s) => ({ name: s.name })).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    return row;
  });
  const view = { kind: 'BoardView', level, planVersion: plan.version, classes };
  if (lastChange) view.lastChange = { changedClassIds: [...lastChange.changedClassIds] };
  return view;
}

function numbered(hostState) {
  const { project, plan } = hostState;
  const rows = [];
  for (const cid of classIdsOf(hostState)) {
    const members = project.students.filter((s) => plan.assignment[s.studentId] === cid).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    members.forEach((s, i) => rows.push({ s, newClassId: cid, newNumber: i + 1 })); // 번호 규칙은 학교 설정(현재: 이름순 임시)
  }
  return rows;
}

/** 게시용 엑셀: 새 반·새 번호·이름만. */
export function publicExcelRows(hostState) {
  return numbered(hostState).map(({ s, newClassId, newNumber }) => ({ newClassId, newNumber, name: s.name }));
}

export const TEACHER_EXCEL_SENSITIVE_OPTIONS = Object.freeze(['schoolLifeGrade', 'score']);

/** 교사용 엑셀: 기본은 민감정보 없음. 학교가 승인한 항목만 approvedSensitiveFields 로 추가. */
export function teacherExcelRows(hostState, { approvedSensitiveFields = [] } = {}) {
  for (const f of approvedSensitiveFields) if (!TEACHER_EXCEL_SENSITIVE_OPTIONS.includes(f)) throw new Error(`승인 목록에 없는 항목: ${f}`);
  const grades = gradeMap(hostState.snapshot);
  return numbered(hostState).map(({ s, newClassId, newNumber }) => {
    const row = { newClassId, newNumber, name: s.name, gender: s.gender, currentClassId: s.currentClassId, currentNumber: s.currentNumber };
    if (approvedSensitiveFields.includes('schoolLifeGrade')) row.schoolLifeGrade = grades.get(s.studentId);
    if (approvedSensitiveFields.includes('score')) row.score = s.score;
    return row;
  });
}

// ---------------------------------------------------------------------------
// 누출 검사기
// ---------------------------------------------------------------------------

/** 어떤 공개 화면에도 나오면 안 되는 개별 민감 항목 이름. */
export const SENSITIVE_KEYS = Object.freeze([
  'score', 'scores', 'schoolLifeGrade', 'grade', 'reviewed', 'evaluations',
  'relations', 'relation', 'relationType', 'relationReason', 'reason', 'relationKey', 'sources', 'conflicts',
]);
/** 학급 단위라도 공개 화면(전자칠판·게시용)에는 내지 않는 등급·성적 집계 항목. */
export const AGGREGATE_SENSITIVE_KEYS = Object.freeze(['gradeCounts', 'positiveCount', 'negativeCount', 'P', 'N', 'scoreAvg', 'scoreValidCount', 'scoreMissing', 'constraintSummary']);

const STUDENT_KEYS = ['studentId', 'name', 'gender', 'currentClassId', 'currentNumber'];
const STATS_KEYS = ['total', 'male', 'female', 'gradeCounts', 'positiveCount', 'negativeCount', 'P', 'N', 'scoreAvg', 'scoreValidCount', 'scoreMissing'];

export const LEAK_PROFILES = Object.freeze({
  participant: {
    allowedKeys: ['kind', 'planId', 'planVersion', 'classIds', 'students', 'assignment', 'classStats', 'constraintSummary', 'mustViolationCount', 'preferSatisfiedCount', 'preferTotalCount', ...STUDENT_KEYS, ...STATS_KEYS],
    dynamicContainers: ['assignment', 'classStats', 'gradeCounts'],
    forbiddenKeys: SENSITIVE_KEYS,
  },
  board: {
    allowedKeys: ['kind', 'level', 'planVersion', 'classes', 'classId', 'total', 'male', 'female', 'students', 'name', 'lastChange', 'changedClassIds'],
    dynamicContainers: [],
    forbiddenKeys: [...SENSITIVE_KEYS, ...AGGREGATE_SENSITIVE_KEYS],
  },
  publicExcel: {
    allowedKeys: ['newClassId', 'newNumber', 'name'],
    dynamicContainers: [],
    forbiddenKeys: [...SENSITIVE_KEYS, ...AGGREGATE_SENSITIVE_KEYS, 'gender', 'currentClassId', 'currentNumber', 'studentId'],
  },
  teacherExcel: {
    allowedKeys: ['newClassId', 'newNumber', 'name', 'gender', 'currentClassId', 'currentNumber'],
    dynamicContainers: [],
    forbiddenKeys: [...SENSITIVE_KEYS, ...AGGREGATE_SENSITIVE_KEYS],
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
