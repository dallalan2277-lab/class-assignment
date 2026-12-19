// schema.mjs — 반편성 공통 데이터 구조와 스키마 검증기 (Gate 0 PoC 이관 + Gate 1 추가 필드)
// 브라우저와 Node 양쪽에서 그대로 동작하는 순수 ESM (node: 모듈·Buffer·process 사용 금지).
// 필드명은 docs/brief_v0.3.md §4.3.4 와 docs/gate0/05_architecture_and_ux_spec.md §2 의 이름을 그대로 따른다.
// [G1 추가] 필드는 모두 "있으면 검사"한다(없으면 PoC 와 같은 동작) — Gate 0 자료와 호환.

export const FORMAT_VERSION = 1;

/**
 * 옛 단계형 화면(?classic)의 제출 파일·집계가 받는 7단계 등급 (양·음 이중 평가 없음).
 * 공동 편집 표는 -4 ~ +3의 8단계이고 그 범위는 collab/cells.mjs 의 GRADE_VALUES 가 정한다(이름은 아래 GRADE_LABELS 를 함께 쓴다).
 */
export const GRADES = Object.freeze([-3, -2, -1, 0, 1, 2, 3]);

export const GRADE_LABELS = Object.freeze({
  3: '탁월한 긍정적 영향력',
  2: '긍정적 영향력',
  1: '학교생활 태도 우수',
  0: '일반',
  [-1]: '관심 지도 필요',
  [-2]: '지속적 지도 필요',
  [-4]: '특별 지도 필요',
  [-3]: '집중 지도 필요',
});

/** 학급별 제출 상태 (수합 현황판). */
export const SUBMISSION_STATUS = Object.freeze({
  NOT_STARTED: 'not_started',
  IN_PROGRESS: 'in_progress',
  SUBMITTED: 'submitted',
  ERROR: 'error',
});

/**
 * 관계 유형. family = 분리(separate) / 동반(together), strength = 필수(must) / 권장(prefer).
 * pair = 학생 2명, group = 2명 이상 명시적 그룹(모든 구성원이 서로 다른 반 / 같은 반).
 * A-B, B-C 분리는 A-C 분리를 뜻하지 않는다(전이 추론 없음).
 */
export const RELATION_TYPES = Object.freeze({
  must_separate: Object.freeze({ family: 'separate', strength: 'must', arity: 'pair', label: '필수 분리(절대분리)' }),
  prefer_separate: Object.freeze({ family: 'separate', strength: 'prefer', arity: 'pair', label: '분리 권장' }),
  mutual_negative: Object.freeze({ family: 'separate', strength: 'prefer', arity: 'pair', label: '상호 부정적 영향' }),
  prefer_together: Object.freeze({ family: 'together', strength: 'prefer', arity: 'pair', label: '동반 배정 권장' }),
  must_together: Object.freeze({ family: 'together', strength: 'must', arity: 'pair', label: '필수 동반' }),
  separate_group: Object.freeze({ family: 'separate', strength: 'must', arity: 'group', label: '분리 그룹(모두 다른 반)' }),
  together_group: Object.freeze({ family: 'together', strength: 'must', arity: 'group', label: '동반 그룹(모두 같은 반)' }),
});

export const GENDERS = Object.freeze(['M', 'F']);
export const MAX_RELATION_REASON_LENGTH = 100;

// ---------------------------------------------------------------------------
// 공통 도구
// ---------------------------------------------------------------------------

/** 키를 정렬한 결정적 JSON. 같은 내용이면 같은 문자열. */
export function canonicalJSON(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJSON).join(',') + ']';
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJSON(value[k])).join(',') + '}';
}

/**
 * 내용 지문(FNV-1a 64bit). 같은 내용인지 빠르게 비교하는 용도이며 보안용 해시가 아니다.
 * (보안 무결성은 crypto_pack.mjs 의 AES-GCM 인증 태그가 담당한다.)
 */
export function fingerprint(value) {
  const text = typeof value === 'string' ? value : canonicalJSON(value);
  const bytes = new TextEncoder().encode(text);
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const b of bytes) {
    h ^= BigInt(b);
    h = (h * prime) & mask;
  }
  return h.toString(16).padStart(16, '0');
}

export function deepClone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

export function deepFreeze(obj) {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}

/** 순서와 무관한 학생 쌍/그룹 키. */
export function memberKey(studentIds) {
  return [...studentIds].sort().join('+');
}

/** memberKey 로 만든 키를 다시 학생 ID 목록으로 나눈다(구분자를 한 곳에서만 정한다). */
export function splitMemberKey(key) {
  return String(key ?? '').split('+').filter(Boolean);
}

export function relationKey(relationType, studentIds) {
  return `${relationType}|${memberKey(studentIds)}`;
}

function err(code, message, path) {
  return { code, message, path };
}

const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0;
const isPosInt = (v) => Number.isInteger(v) && v >= 1;

export function isValidGrade(g) {
  return Number.isInteger(g) && GRADES.includes(g);
}

// ---------------------------------------------------------------------------
// 프로젝트(담당자 원본) — 학생 명단 + 성적 + 학급 설정
// ---------------------------------------------------------------------------

/**
 * Project = { kind:'Project', formatVersion, projectId, rosterVersion, rubricVersion,
 *   currentClasses:[{currentClassId,label}], targetClassSettings:{classIds:[], capacities?},
 *   students:[{studentId,currentClassId,currentNumber,name,gender,score|null}],
 *   fixedAssignments:[{studentId,targetClassId}],   // 학급 고정(담당자 입력)
 *   optionalRuleSlots:[] }                          // 특수교육·쌍둥이 등: 나중에 추가(강제 안 함)
 */
export function validateProject(p) {
  const errors = [];
  if (!p || typeof p !== 'object') return [err('SCHEMA_INVALID', '프로젝트 자료가 비어 있습니다.', '')];
  if (p.kind !== 'Project') errors.push(err('SCHEMA_INVALID', 'kind 가 Project 가 아닙니다.', 'kind'));
  if (p.formatVersion !== FORMAT_VERSION) errors.push(err('UNSUPPORTED_FORMAT', '지원하지 않는 형식 버전입니다.', 'formatVersion'));
  for (const f of ['projectId', 'rosterVersion', 'rubricVersion']) {
    if (!isNonEmptyString(p[f])) errors.push(err('SCHEMA_INVALID', `${f} 가 없습니다.`, f));
  }
  if (!Array.isArray(p.currentClasses) || p.currentClasses.length === 0) {
    errors.push(err('SCHEMA_INVALID', '현재 학급 목록이 없습니다.', 'currentClasses'));
    return errors;
  }
  const classIds = new Set();
  for (const [i, c] of p.currentClasses.entries()) {
    if (!isNonEmptyString(c?.currentClassId)) errors.push(err('SCHEMA_INVALID', '학급 ID 가 없습니다.', `currentClasses[${i}]`));
    else if (classIds.has(c.currentClassId)) errors.push(err('DUPLICATE_CLASS', `학급 ID 중복: ${c.currentClassId}`, `currentClasses[${i}]`));
    else classIds.add(c.currentClassId);
  }
  const tcs = p.targetClassSettings;
  if (!tcs || !Array.isArray(tcs.classIds) || tcs.classIds.length < 2) {
    errors.push(err('SCHEMA_INVALID', '새 학급 설정(targetClassSettings.classIds)이 없습니다.', 'targetClassSettings'));
  }
  if (!Array.isArray(p.students) || p.students.length === 0) {
    errors.push(err('SCHEMA_INVALID', '학생 명단이 없습니다.', 'students'));
    return errors;
  }
  const ids = new Set();
  const seat = new Set();
  for (const [i, s] of p.students.entries()) {
    const path = `students[${i}]`;
    if (!isNonEmptyString(s?.studentId)) { errors.push(err('SCHEMA_INVALID', '학생 ID 가 없습니다.', path)); continue; }
    if (ids.has(s.studentId)) errors.push(err('DUPLICATE_STUDENT_ID', `학생 ID 중복: ${s.studentId}`, path));
    ids.add(s.studentId);
    if (!classIds.has(s.currentClassId)) errors.push(err('UNKNOWN_CLASS', `알 수 없는 현재 학급: ${s.currentClassId}`, path));
    if (!isPosInt(s.currentNumber)) errors.push(err('SCHEMA_INVALID', '번호가 올바르지 않습니다.', path));
    if (s.excluded !== undefined && typeof s.excluded !== 'boolean') errors.push(err('SCHEMA_INVALID', 'excluded 는 true/false 여야 합니다.', path));
    // 제외 학생(전출 등)은 좌석 중복 검사에서 뺀다(전입생이 같은 번호를 받을 수 있음)
    if (s.excluded !== true) {
      const seatKey = `${s.currentClassId}#${s.currentNumber}`;
      if (seat.has(seatKey)) errors.push(err('DUPLICATE_SEAT', `같은 반·번호 중복: ${seatKey}`, path));
      seat.add(seatKey);
    }
    if (s.scores !== undefined) errors.push(...validateScores(s.scores, path));
    if (!isNonEmptyString(s.name)) errors.push(err('SCHEMA_INVALID', '이름이 없습니다.', path));
    if (!GENDERS.includes(s.gender)) errors.push(err('SCHEMA_INVALID', '성별 값이 올바르지 않습니다.', path));
    if (s.score !== null && s.score !== undefined && !(typeof s.score === 'number' && Number.isFinite(s.score))) {
      errors.push(err('SCHEMA_INVALID', '성적 값이 올바르지 않습니다(누락은 null).', path));
    }
  }
  const excludedIds = new Set(p.students.filter((s) => s?.excluded === true).map((s) => s.studentId));
  // [G2A F2-G] 모양이 틀린 자료에서도 예외를 던지지 않고 오류 목록을 돌려준다
  const targetIdList = Array.isArray(tcs?.classIds) ? tcs.classIds : [];
  if (p.fixedAssignments !== undefined && !Array.isArray(p.fixedAssignments)) errors.push(err('SCHEMA_INVALID', '학급 고정 목록(fixedAssignments)은 배열이어야 합니다.', 'fixedAssignments'));
  for (const [i, f] of (Array.isArray(p.fixedAssignments) ? p.fixedAssignments : []).entries()) {
    if (!ids.has(f?.studentId) || !targetIdList.includes(f?.targetClassId)) {
      errors.push(err('SCHEMA_INVALID', '학급 고정 정보가 올바르지 않습니다.', `fixedAssignments[${i}]`));
    } else if (excludedIds.has(f.studentId)) {
      errors.push(err('EXCLUDED_FIXED', '제외 학생(전출 등)은 학급 고정을 할 수 없습니다.', `fixedAssignments[${i}]`));
    }
  }
  errors.push(...validateG1ProjectFields(p));
  errors.push(...validateRepairFields(p));
  return errors;
}

// ---------------------------------------------------------------------------
// [G1 추가] 프로젝트 확장 필드 (05 §2.2, §2.13)
// ---------------------------------------------------------------------------

export const ACADEMIC_DIRECTIONS = Object.freeze(['higher_better', 'lower_better']);
export const ACADEMIC_AGGREGATES = Object.freeze(['mean_of_available']);
/** 성적 설정 기본값. minSubjects=3 은 [교사 확인] 임시값. */
export const DEFAULT_ACADEMIC_SETTINGS = Object.freeze({ enabled: true, subjects: Object.freeze([]), direction: 'higher_better', aggregate: 'mean_of_available', minSubjects: 3 });
export const NUMBERING_RULES = Object.freeze(['name_ko']);
/** 학급 집계 수준. 기본은 더 안전한 'sizeGender'(인원·성비만) — 05 §2.11, 06 질문 3. */
export const CLASS_STATS_LEVELS = Object.freeze(['sizeGender', 'full']);
export const DEFAULT_CLASS_STATS_LEVEL = 'sizeGender';
export const OPTIONAL_RULE_TYPES = Object.freeze(['special_education_spread', 'twins', 'homonym_separate', 'emotional_support', 'sibling', 'origin_school_spread']);

/** 성적을 이번 편성에 쓰는가. academicSettings 가 없으면(PoC 자료) 쓴다고 본다. */
export function isAcademicEnabled(project) {
  return project?.academicSettings?.enabled !== false;
}

/** 배정 대상 학생(제외 학생 빼고). */
export function activeStudents(project) {
  return (project?.students ?? []).filter((s) => s.excluded !== true);
}

function validateScores(scores, path) {
  if (!scores || typeof scores !== 'object' || Array.isArray(scores)) return [err('SCHEMA_INVALID', '과목별 성적(scores)은 {과목: 숫자|null} 이어야 합니다.', path)];
  const out = [];
  for (const [k, v] of Object.entries(scores)) {
    if (!isNonEmptyString(k)) out.push(err('SCHEMA_INVALID', '과목 이름이 비어 있습니다.', path));
    if (v !== null && !(typeof v === 'number' && Number.isFinite(v))) out.push(err('SCHEMA_INVALID', `과목 ${k} 성적이 올바르지 않습니다(누락은 null, 0점으로 바꾸지 않음).`, path));
  }
  return out;
}

const isNonNegInt = (v) => Number.isInteger(v) && v >= 0;

function validateG1ProjectFields(p) {
  const errors = [];
  const a = p.academicSettings;
  if (a !== undefined) {
    if (!a || typeof a !== 'object') errors.push(err('SCHEMA_INVALID', 'academicSettings 가 올바르지 않습니다.', 'academicSettings'));
    else {
      if (typeof a.enabled !== 'boolean') errors.push(err('SCHEMA_INVALID', 'academicSettings.enabled 는 true/false 여야 합니다.', 'academicSettings.enabled'));
      if (a.enabled !== false) {
        if (!Array.isArray(a.subjects) || !a.subjects.every(isNonEmptyString) || new Set(a.subjects).size !== a.subjects.length) {
          errors.push(err('SCHEMA_INVALID', '과목 목록(subjects)이 올바르지 않습니다(빈 이름·중복 불가).', 'academicSettings.subjects'));
        }
        if (!ACADEMIC_DIRECTIONS.includes(a.direction)) errors.push(err('SCHEMA_INVALID', '성적 방향은 higher_better(원점수) 또는 lower_better(석차)입니다.', 'academicSettings.direction'));
        if (!ACADEMIC_AGGREGATES.includes(a.aggregate)) errors.push(err('SCHEMA_INVALID', '성적 집계 방식은 mean_of_available 만 지원합니다.', 'academicSettings.aggregate'));
        if (!isPosInt(a.minSubjects)) errors.push(err('SCHEMA_INVALID', '유효 과목 수(minSubjects)는 1 이상의 정수여야 합니다.', 'academicSettings.minSubjects'));
        else if (Array.isArray(a.subjects) && a.subjects.length && a.minSubjects > a.subjects.length) {
          errors.push(err('SCHEMA_INVALID', '유효 과목 수가 고른 과목 수보다 많습니다.', 'academicSettings.minSubjects'));
        }
      }
    }
  }
  const tcs = p.targetClassSettings;
  if (tcs?.classes !== undefined) {
    if (!Array.isArray(tcs.classes)) errors.push(err('SCHEMA_INVALID', 'targetClassSettings.classes 는 배열이어야 합니다.', 'targetClassSettings.classes'));
    else {
      const ids = tcs.classes.map((c) => c?.classId);
      if (canonicalJSON(ids) !== canonicalJSON(tcs.classIds ?? [])) errors.push(err('SCHEMA_INVALID', 'classes[].classId 는 classIds 와 같은 순서·같은 값이어야 합니다.', 'targetClassSettings.classes'));
      for (const [i, c] of tcs.classes.entries()) {
        const path = `targetClassSettings.classes[${i}]`;
        if (!isNonEmptyString(c?.classId)) errors.push(err('SCHEMA_INVALID', '새 학급 ID 가 없습니다.', path));
        if (c?.name !== undefined && typeof c.name !== 'string') errors.push(err('SCHEMA_INVALID', '새 학급 이름이 올바르지 않습니다.', path));
        if (!isNonNegInt(c?.minSize) || !isNonNegInt(c?.maxSize) || c.minSize > c.maxSize) errors.push(err('SCHEMA_INVALID', '학급 최소/최대 인원이 올바르지 않습니다(0 이상 정수, 최소 ≤ 최대).', path));
      }
    }
  }
  if (tcs && tcs.genderRule !== undefined && tcs.genderRule !== null) {
    const g = tcs.genderRule;
    const okRange = (r) => r && isNonNegInt(r.min) && isNonNegInt(r.max) && r.min <= r.max;
    if (g?.mode !== 'hard' || !g.perClass || !okRange(g.perClass.M) || !okRange(g.perClass.F)) {
      errors.push(err('SCHEMA_INVALID', '꼭 지킬 남녀 수 범위가 올바르지 않습니다(남학생·여학생 모두 0 이상의 숫자이고, 최소가 최대보다 크지 않아야 합니다).', 'targetClassSettings.genderRule'));
    }
  }
  if (p.balanceSettings !== undefined) {
    const b = p.balanceSettings;
    if (!b || typeof b !== 'object' || Array.isArray(b)) errors.push(err('SCHEMA_INVALID', 'balanceSettings 가 올바르지 않습니다.', 'balanceSettings'));
    else if (b.weights !== undefined && (!b.weights || typeof b.weights !== 'object' || !Object.values(b.weights).every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0))) {
      errors.push(err('SCHEMA_INVALID', '균형 가중치(weights)는 0 이상의 숫자여야 합니다.', 'balanceSettings.weights'));
    }
  }
  if (p.numberingRule !== undefined && !NUMBERING_RULES.includes(p.numberingRule)) errors.push(err('SCHEMA_INVALID', `새 번호 규칙은 ${NUMBERING_RULES.join(', ')} 중 하나입니다.`, 'numberingRule'));
  if (p.optionalRuleSlots !== undefined) {
    if (!Array.isArray(p.optionalRuleSlots)) errors.push(err('SCHEMA_INVALID', 'optionalRuleSlots 는 배열이어야 합니다.', 'optionalRuleSlots'));
    else {
      for (const [i, r] of p.optionalRuleSlots.entries()) {
        const path = `optionalRuleSlots[${i}]`;
        if (!isNonEmptyString(r?.ruleId) || !OPTIONAL_RULE_TYPES.includes(r?.ruleType) || typeof r?.enabled !== 'boolean'
          || !['prefer', 'must'].includes(r?.strength) || !Array.isArray(r?.studentIds)) {
          errors.push(err('SCHEMA_INVALID', '추가 규칙 자리 형식이 올바르지 않습니다.', path));
        }
      }
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// [G2A 추가] 편성 방식 · 기초 배정안(바뀌지 않는 원본) · 보정 기준 (docs/gate2a/00_design_dual_mode.md §3)
// 모두 "있으면 검사" — 없는 옛 자료는 'full'(전체 자동 반편성)로 지금과 똑같이 동작한다.
// ---------------------------------------------------------------------------

/** 'repair' = 기존 반편성안 보정(기초 배정안을 두고 최소 이동), 'full' = 전체 자동 반편성(기존 기능). */
export const ASSIGNMENT_MODES = Object.freeze(['repair', 'full']);
/** 반별 인원·남녀 수가 기초 배정에서 달라져도 되는 폭(명)으로 고를 수 있는 값. */
export const REPAIR_TOLERANCE_VALUES = Object.freeze([0, 1, 2]);
/**
 * [개정 1] 보정 방식의 필수 정원 여유(명). 새 학급 최소·최대 인원 = 기초 인원 ∓ 이 값(0 미만은 0)으로 고정한다.
 * 자동 보정이 지키는 인원 기준은 repairSettings.sizeTolerance(기본 0)이고, 이 값은 그 선택지의 최댓값과 같다.
 */
export const REPAIR_CAPACITY_SLACK = 2;
const REPAIR_SETTING_KEYS = Object.freeze(['sizeTolerance', 'genderTolerance', 'limitAcademic', 'academicTolerance', 'softMoveBudget', 'netTolerance', 'resolvePreferred', 'relieveBurden']);
export const DEFAULT_NET_TOLERANCE = 5;
export const validNetTolerance = v => Number.isInteger(v) && v >= 1 && v <= 15;
export const validSoftMoveBudget = v => isNonNegInt(v) && v <= 50;
export const autoMoveBudget = n => 2 * Math.ceil(n / 50);

/** 편성 방식. 값이 없으면(옛 자료) 'full'. */
export function assignmentModeOf(project) {
  return project?.assignmentMode ?? 'full';
}

/** 보정 기준 기본값(새 객체). null 은 "자동 기본값"(보정 계산 때 풀어 쓴다). */
export function defaultRepairSettings() {
  // 반 평균 제한 해제는 limitAcademic:false 로만 표현한다(academicTolerance:null 은 언제나 '자동 기본값'). [개정 1]
  return { sizeTolerance: 0, genderTolerance: 0, limitAcademic: true, academicTolerance: null, softMoveBudget: null, netTolerance: DEFAULT_NET_TOLERANCE, resolvePreferred: true, relieveBurden: true };
}

/** 기초 배정안 학생 배정표의 내용 지문(키 정렬 결정적 JSON 의 FNV-1a). */
export function baseAssignmentHash(assignment) {
  return fingerprint(assignment ?? {});
}

/** 파일 이름만 남긴다(경로·폴더 이름은 저장하지 않는다). */
export function fileNameOnly(label) {
  const t = String(label ?? '').trim();
  const parts = t.split(/[\\/]/);
  return parts[parts.length - 1];
}

function validateRepairFields(p) {
  const errors = [];
  if (p.assignmentMode !== undefined && !ASSIGNMENT_MODES.includes(p.assignmentMode)) {
    errors.push(err('SCHEMA_INVALID', `편성 방식은 ${ASSIGNMENT_MODES.join(', ')} 중 하나입니다.`, 'assignmentMode'));
  }
  const rs = p.repairSettings;
  if (rs !== undefined) {
    if (!rs || typeof rs !== 'object' || Array.isArray(rs)) errors.push(err('SCHEMA_INVALID', '보정 기준(repairSettings)이 올바르지 않습니다.', 'repairSettings'));
    else {
      const extra = Object.keys(rs).filter((k) => !REPAIR_SETTING_KEYS.includes(k));
      if (extra.length) errors.push(err('UNEXPECTED_FIELD', `보정 기준에 허용되지 않은 항목: ${extra.join(', ')}`, 'repairSettings'));
      for (const k of ['sizeTolerance', 'genderTolerance']) {
        if (rs[k] !== undefined && !REPAIR_TOLERANCE_VALUES.includes(rs[k])) errors.push(err('SCHEMA_INVALID', `${k} 는 0, 1, 2 중 하나여야 합니다.`, `repairSettings.${k}`));
      }
      if (rs.academicTolerance !== undefined && rs.academicTolerance !== null && !(typeof rs.academicTolerance === 'number' && Number.isFinite(rs.academicTolerance) && rs.academicTolerance >= 0)) {
        errors.push(err('SCHEMA_INVALID', '반 평균 허용 폭은 0 이상의 숫자이거나 비워 두어야 합니다(자동).', 'repairSettings.academicTolerance'));
      }
      // 옛 프로젝트 파일은 상한 없이 저장됐으므로 읽을 때는 0 이상의 정수만 본다(공동 편집 저장은 규칙에서 50까지).
      if (rs.softMoveBudget != null && !isNonNegInt(rs.softMoveBudget)) {
        errors.push(err('SCHEMA_INVALID', '추가 이동 한도는 0 이상의 정수이거나 비워 두어야 합니다(자동).', 'repairSettings.softMoveBudget'));
      }
      if (rs.netTolerance != null && !validNetTolerance(rs.netTolerance)) {
        errors.push(err('SCHEMA_INVALID', '종합점수 쏠림 판단 기준은 1~15 사이의 정수여야 합니다.', 'repairSettings.netTolerance'));
      }
      for (const k of ['limitAcademic', 'resolvePreferred', 'relieveBurden']) {
        if (rs[k] !== undefined && typeof rs[k] !== 'boolean') errors.push(err('SCHEMA_INVALID', `${k} 는 true/false 여야 합니다.`, `repairSettings.${k}`));
      }
    }
  }
  const ba = p.baseAssignment;
  const baErrors = ba !== undefined && ba !== null ? validateBaseAssignment(ba, p) : [];
  errors.push(...baErrors);
  // 원본 자체가 올바를 때만 인원을 세어 정원을 대조한다(변조·누락이면 그 오류만 알린다)
  if (p.assignmentMode === 'repair' && ba && !baErrors.length) errors.push(...validateRepairCapacity(ba, p));
  return errors;
}

/**
 * [G2A F2-H] ISO 8601 날짜·시각 글(예: 2026-12-16T09:00:00.000Z, 2026-12-16T18:00:00+09:00)이면서 실제로 있는 날짜·시각인가.
 * 날짜만('2026-12-16')·'어제'·'2026-02-30T00:00Z' 는 아니다.
 */
export function isIsoDateTime(v) {
  if (typeof v !== 'string') return false;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-](\d{2}):(\d{2}))$/);
  if (!m) return false;
  const [, y, mo, d, h, mi, s = '0', , oh = '0', om = '0'] = m;
  const Y = Number(y), M = Number(mo), D = Number(d);
  if (M < 1 || M > 12 || D < 1 || D > new Date(Date.UTC(Y, M, 0)).getUTCDate()) return false;
  if (Number(h) > 23 || Number(mi) > 59 || Number(s) > 59 || Number(oh) > 23 || Number(om) > 59) return false;
  return Number.isFinite(Date.parse(v));
}

/**
 * [G2A F2-I] 보정 방식 필수 정원 검사: 반마다 minSize = max(0, 기초 인원 − REPAIR_CAPACITY_SLACK), maxSize = 기초 인원 + REPAIR_CAPACITY_SLACK.
 * repairSettings.sizeTolerance(자동 보정이 지키는 폭)와는 따로다. 전체 자동 방식·옛 자료(assignmentMode 없음)는 검사하지 않는다.
 */
function validateRepairCapacity(ba, p) {
  const a = ba.assignment;
  if (!a || typeof a !== 'object' || Array.isArray(a)) return []; // 배정표 모양 오류는 validateBaseAssignment 가 알린다
  const classes = p.targetClassSettings?.classes;
  if (!Array.isArray(classes)) {
    return [err('BASE_CAPACITY_MISMATCH', '보정 방식에는 반별 정원(기초 인원 ±2명)이 있어야 합니다. 기초 반편성 엑셀을 다시 가져와 주세요.', 'targetClassSettings.classes')];
  }
  const counts = new Map();
  for (const cid of Object.values(a)) counts.set(cid, (counts.get(cid) ?? 0) + 1);
  const errors = [];
  for (const [i, c] of classes.entries()) {
    const n = counts.get(c?.classId) ?? 0;
    const lo = Math.max(0, n - REPAIR_CAPACITY_SLACK), hi = n + REPAIR_CAPACITY_SLACK;
    if (c?.minSize !== lo || c?.maxSize !== hi) {
      errors.push(err('BASE_CAPACITY_MISMATCH', `보정 방식의 반 정원은 기초 배정 인원 ±${REPAIR_CAPACITY_SLACK}명으로 고정입니다(${c?.name || c?.classId}: 기초 ${n}명 → ${lo}~${hi}명).`, `targetClassSettings.classes[${i}]`));
    }
  }
  return errors;
}

/**
 * 기초 배정안 검사: 모양, 학생(배정 대상 전원·제외 학생 없음·모르는 학생 없음), 학급(targetClassSettings.classIds 안), 내용 지문.
 * @returns {Array<{code,message,path}>}
 */
export function validateBaseAssignment(ba, project) {
  const errors = [];
  const P = 'baseAssignment';
  if (!ba || typeof ba !== 'object' || Array.isArray(ba)) return [err('SCHEMA_INVALID', '기초 배정안이 올바르지 않습니다.', P)];
  if (ba.kind !== 'BaseAssignment') errors.push(err('SCHEMA_INVALID', 'kind 가 BaseAssignment 가 아닙니다.', `${P}.kind`));
  if (ba.formatVersion !== 1) errors.push(err('UNSUPPORTED_FORMAT', '지원하지 않는 기초 배정안 형식 버전입니다.', `${P}.formatVersion`));
  if (!isNonEmptyString(ba.importedAt)) errors.push(err('SCHEMA_INVALID', '기초 배정안을 가져온 시각이 없습니다.', `${P}.importedAt`));
  else if (!isIsoDateTime(ba.importedAt)) errors.push(err('SCHEMA_INVALID', '기초 배정안을 가져온 시각이 올바르지 않습니다(예: 2026-12-16T09:00:00.000Z).', `${P}.importedAt`));
  if (typeof ba.sourceLabel !== 'string' || /[\\/]/.test(ba.sourceLabel)) errors.push(err('SCHEMA_INVALID', '기초 배정안 출처는 파일 이름만 적습니다(폴더 경로 금지).', `${P}.sourceLabel`));
  const extra = Object.keys(ba).filter((k) => !['kind', 'formatVersion', 'importedAt', 'sourceLabel', 'assignment', 'contentHash'].includes(k));
  if (extra.length) errors.push(err('UNEXPECTED_FIELD', `기초 배정안에 허용되지 않은 항목: ${extra.join(', ')}`, P));
  const a = ba.assignment;
  if (!a || typeof a !== 'object' || Array.isArray(a)) { errors.push(err('SCHEMA_INVALID', '기초 배정안의 배정표가 없습니다.', `${P}.assignment`)); return errors; }
  if (!isNonEmptyString(ba.contentHash) || ba.contentHash !== baseAssignmentHash(a)) {
    errors.push(err('BASE_ASSIGNMENT_TAMPERED', '기초 배정안 원본이 바뀌었습니다(내용 지문이 맞지 않음). 기초 반편성 엑셀을 다시 가져와 주세요.', `${P}.contentHash`));
  }
  const students = Array.isArray(project?.students) ? project.students : [];
  const byId = new Map(students.map((s) => [s?.studentId, s]));
  const tcIds = project?.targetClassSettings?.classIds;
  const classIds = new Set(Array.isArray(tcIds) ? tcIds : []);
  for (const [sid, cid] of Object.entries(a)) {
    const s = byId.get(sid);
    if (!s) errors.push(err('BASE_ASSIGNMENT_UNKNOWN_STUDENT', '기초 배정안에 명단에 없는 학생이 있습니다.', `${P}.assignment.${sid}`));
    else if (s.excluded === true) errors.push(err('BASE_ASSIGNMENT_EXCLUDED_STUDENT', '배정에서 빠지는 학생(전출 등)이 기초 배정안에 들어 있습니다.', `${P}.assignment.${sid}`));
    if (!isNonEmptyString(cid) || !classIds.has(cid)) errors.push(err('BASE_ASSIGNMENT_UNKNOWN_CLASS', '기초 배정안에 새 학급 설정에 없는 반이 있습니다.', `${P}.assignment.${sid}`));
  }
  for (const s of students) {
    if (s?.excluded !== true && isNonEmptyString(s?.studentId) && !Object.prototype.hasOwnProperty.call(a, s.studentId)) {
      errors.push(err('BASE_ASSIGNMENT_MISSING_STUDENT', '기초 배정안에 빠진 학생이 있습니다.', `${P}.assignment.${s.studentId}`));
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// [G1 추가] 담당자 작업 파일 ProjectWorkspace (05 §2.10) — .classpack 으로 암호화해 저장
// ---------------------------------------------------------------------------

/** 작업 파일 어디에도 들어가면 안 되는 비밀값 항목 이름(비밀번호는 메모리 전용 — 05 §4.1 ⑥). */
const SECRET_KEY_PATTERN = /pass(word|wd)?|비밀번호|secret|passphrase/i;

/** 값 안 어디든 비밀값처럼 보이는 항목 이름이 있으면 경로 목록을 돌려준다. */
export function findSecretLikeKeys(value) {
  const found = [];
  const walk = (v, path) => {
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`)); return; }
    if (!v || typeof v !== 'object') return;
    for (const [k, child] of Object.entries(v)) {
      const p2 = path ? `${path}.${k}` : k;
      if (SECRET_KEY_PATTERN.test(k)) found.push(p2);
      walk(child, p2);
    }
  };
  walk(value, '');
  return found;
}

/**
 * ProjectWorkspace = { kind:'ProjectWorkspace', formatVersion, workspaceId, savedAt,
 *   project, submissions:[HomeroomSubmission], resolutions:[{conflictKey,basisKeys,keepRelationKeys,resolvedBy,note,resolvedAt}],
 *   snapshots:[MergedInputSnapshot], plans:[PlanVersion], generations:[PlanGeneration], changeLog:[ChangeLogEntry] }
 * 반별 비밀번호·토큰 같은 비밀값은 절대 넣지 않는다(있으면 SECRET_FIELD_FORBIDDEN 으로 거부).
 */
export function validateWorkspace(ws) {
  const errors = [];
  if (!ws || typeof ws !== 'object') return [err('SCHEMA_INVALID', '작업 파일 자료가 비어 있습니다.', '')];
  if (ws.kind !== 'ProjectWorkspace') errors.push(err('SCHEMA_INVALID', 'kind 가 ProjectWorkspace 가 아닙니다.', 'kind'));
  if (ws.formatVersion !== FORMAT_VERSION) errors.push(err('UNSUPPORTED_FORMAT', '지원하지 않는 형식 버전입니다.', 'formatVersion'));
  if (!isNonEmptyString(ws.savedAt)) errors.push(err('SCHEMA_INVALID', 'savedAt 이 없습니다.', 'savedAt'));
  for (const p of findSecretLikeKeys(ws)) errors.push(err('SECRET_FIELD_FORBIDDEN', '작업 파일에는 비밀번호 같은 비밀값을 저장하지 않습니다.', p));
  errors.push(...validateProject(ws.project).map((e) => ({ ...e, path: `project.${e.path}` })));
  for (const f of ['submissions', 'resolutions', 'snapshots', 'plans', 'generations', 'changeLog']) {
    if (!Array.isArray(ws[f])) errors.push(err('SCHEMA_INVALID', `${f} 배열이 없습니다.`, f));
  }
  if (Array.isArray(ws.submissions)) ws.submissions.forEach((s, i) => errors.push(...validateSubmissionShape(s).map((e) => ({ ...e, path: `submissions[${i}].${e.path}` }))));
  if (Array.isArray(ws.snapshots)) ws.snapshots.forEach((s, i) => errors.push(...validateSnapshotShape(s).map((e) => ({ ...e, path: `snapshots[${i}].${e.path}` }))));
  if (Array.isArray(ws.plans)) ws.plans.forEach((pl, i) => errors.push(...validatePlanShape(pl).map((e) => ({ ...e, path: `plans[${i}].${e.path}` }))));
  if (Array.isArray(ws.resolutions)) {
    ws.resolutions.forEach((r, i) => {
      if (!isNonEmptyString(r?.conflictKey) || !Array.isArray(r?.basisKeys) || !Array.isArray(r?.keepRelationKeys) || !isNonEmptyString(r?.resolvedBy)) {
        errors.push(err('SCHEMA_INVALID', '충돌 해소 기록 형식이 올바르지 않습니다.', `resolutions[${i}]`));
      }
    });
  }
  return errors;
}

// ---------------------------------------------------------------------------
// 담임 제출물 (HomeroomSubmission)
// ---------------------------------------------------------------------------

/**
 * HomeroomSubmission = { kind:'HomeroomSubmission', formatVersion, projectId, rosterVersion, rubricVersion,
 *   currentClassId, submissionVersion (1부터 단조 증가), status:'in_progress'|'submitted',
 *   savedAt, submittedAt|null,
 *   evaluations:[{studentId,currentClassId,schoolLifeGrade,reviewed}],
 *   relations:[{relationId,studentIds:[...],relationType,sourceClassId,relationReason?,shareReasonWithGrade?}],
 *   reviewedCount (참고용 — 수합기가 다시 계산하며 이 값을 믿지 않음) }
 * 구조만 검사한다. 명단·버전·학급 소속 대조는 collector.mjs 가 한다.
 */
export function validateSubmissionShape(s) {
  const errors = [];
  if (!s || typeof s !== 'object') return [err('SCHEMA_INVALID', '제출 자료가 비어 있습니다.', '')];
  if (s.kind !== 'HomeroomSubmission') errors.push(err('SCHEMA_INVALID', 'kind 가 HomeroomSubmission 이 아닙니다.', 'kind'));
  if (s.formatVersion !== FORMAT_VERSION) errors.push(err('UNSUPPORTED_FORMAT', '지원하지 않는 형식 버전입니다.', 'formatVersion'));
  for (const f of ['projectId', 'rosterVersion', 'rubricVersion', 'currentClassId', 'savedAt']) {
    if (!isNonEmptyString(s[f])) errors.push(err('SCHEMA_INVALID', `${f} 가 없습니다.`, f));
  }
  if (!isPosInt(s.submissionVersion)) errors.push(err('SCHEMA_INVALID', 'submissionVersion 은 1 이상의 정수여야 합니다.', 'submissionVersion'));
  if (s.status !== SUBMISSION_STATUS.IN_PROGRESS && s.status !== SUBMISSION_STATUS.SUBMITTED) {
    errors.push(err('SCHEMA_INVALID', '제출 상태는 in_progress 또는 submitted 여야 합니다.', 'status'));
  }
  if (s.status === SUBMISSION_STATUS.SUBMITTED && !isNonEmptyString(s.submittedAt)) {
    errors.push(err('SCHEMA_INVALID', '제출 완료 시각이 없습니다.', 'submittedAt'));
  }
  if (!Array.isArray(s.evaluations)) errors.push(err('SCHEMA_INVALID', 'evaluations 배열이 없습니다.', 'evaluations'));
  else {
    for (const [i, e] of s.evaluations.entries()) {
      const path = `evaluations[${i}]`;
      if (!isNonEmptyString(e?.studentId)) errors.push(err('SCHEMA_INVALID', '평가의 학생 ID 가 없습니다.', path));
      if (!isNonEmptyString(e?.currentClassId)) errors.push(err('SCHEMA_INVALID', '평가의 학급 ID 가 없습니다.', path));
      if (!isValidGrade(e?.schoolLifeGrade)) errors.push(err('INVALID_GRADE', '종합 등급은 -3~+3 정수 하나여야 합니다.', path));
      if (typeof e?.reviewed !== 'boolean') errors.push(err('SCHEMA_INVALID', 'reviewed 는 true/false 여야 합니다.', path));
      const extra = Object.keys(e ?? {}).filter((k) => !['studentId', 'currentClassId', 'schoolLifeGrade', 'reviewed'].includes(k));
      if (extra.length) errors.push(err('UNEXPECTED_FIELD', `평가에 허용되지 않은 항목: ${extra.join(', ')}`, path));
    }
  }
  if (!Array.isArray(s.relations)) errors.push(err('SCHEMA_INVALID', 'relations 배열이 없습니다.', 'relations'));
  else {
    for (const [i, r] of s.relations.entries()) errors.push(...validateRelationShape(r, `relations[${i}]`));
  }
  return errors;
}

export function validateRelationShape(r, path = 'relation') {
  const errors = [];
  if (!isNonEmptyString(r?.relationId)) errors.push(err('SCHEMA_INVALID', '관계 ID 가 없습니다.', path));
  const meta = RELATION_TYPES[r?.relationType];
  if (!meta) { errors.push(err('UNKNOWN_RELATION_TYPE', `알 수 없는 관계 유형: ${r?.relationType}`, path)); return errors; }
  if (!Array.isArray(r.studentIds) || !r.studentIds.every(isNonEmptyString)) {
    errors.push(err('SCHEMA_INVALID', '관계 학생 목록이 올바르지 않습니다.', path));
    return errors;
  }
  if (new Set(r.studentIds).size !== r.studentIds.length) errors.push(err('SELF_RELATION', '같은 학생이 관계에 두 번 들어 있습니다(자기 자신과의 관계).', path));
  if (meta.arity === 'pair' && r.studentIds.length !== 2) errors.push(err('SCHEMA_INVALID', '이 관계 유형은 학생 2명이어야 합니다.', path));
  if (meta.arity === 'group' && r.studentIds.length < 2) errors.push(err('SCHEMA_INVALID', '그룹은 2명 이상이어야 합니다.', path));
  if (!isNonEmptyString(r.sourceClassId)) errors.push(err('SCHEMA_INVALID', '등록 학급(sourceClassId)이 없습니다.', path));
  if (r.relationReason !== undefined && (typeof r.relationReason !== 'string' || r.relationReason.length > MAX_RELATION_REASON_LENGTH)) {
    errors.push(err('SCHEMA_INVALID', `관계 메모는 ${MAX_RELATION_REASON_LENGTH}자 이하 글자만 허용합니다(상세 사건 서술 금지).`, path));
  }
  if (r.shareReasonWithGrade !== undefined && (r.shareReasonWithGrade !== true || !r.relationReason)) {
    errors.push(err('SCHEMA_INVALID', '공동 입력 현황판에 공유할 메모를 확인해 주세요.', path));
  }
  const extra = Object.keys(r).filter((k) => !['relationId', 'studentIds', 'relationType', 'sourceClassId', 'relationReason', 'shareReasonWithGrade'].includes(k));
  if (extra.length) errors.push(err('UNEXPECTED_FIELD', `관계에 허용되지 않은 항목: ${extra.join(', ')}`, path));
  return errors;
}

// ---------------------------------------------------------------------------
// 통합 입력 스냅샷 / 편성안 버전
// ---------------------------------------------------------------------------

/**
 * MergedInputSnapshot = { kind:'MergedInputSnapshot', formatVersion, snapshotId, projectId, rosterVersion, rubricVersion,
 *   createdAt, adoptedSubmissions:[{currentClassId,submissionVersion,contentHash,submittedAt}],
 *   evaluations:[...], relations:[NormalizedRelation], conflictResolutions:[...], fixedAssignments:[], contentHash }
 * NormalizedRelation = { relationKey, relationType, family, strength, studentIds(정렬), status:'active'|'excluded_by_resolution',
 *   sources:[{sourceClassId,submissionVersion,relationId}] }
 */
export function validateSnapshotShape(s) {
  const errors = [];
  if (s?.kind !== 'MergedInputSnapshot') errors.push(err('SCHEMA_INVALID', 'kind 가 MergedInputSnapshot 이 아닙니다.', 'kind'));
  for (const f of ['snapshotId', 'projectId', 'rosterVersion', 'rubricVersion', 'createdAt', 'contentHash']) {
    if (!isNonEmptyString(s?.[f])) errors.push(err('SCHEMA_INVALID', `${f} 가 없습니다.`, f));
  }
  if (!Array.isArray(s?.adoptedSubmissions) || !Array.isArray(s?.evaluations) || !Array.isArray(s?.relations)) {
    errors.push(err('SCHEMA_INVALID', '스냅샷 배열 항목이 없습니다.', ''));
  } else {
    for (const r of s.relations) {
      if (!Array.isArray(r.sources) || r.sources.length === 0) errors.push(err('SCHEMA_INVALID', '정규화 관계에 출처(sources)가 없습니다.', r.relationKey));
    }
  }
  return errors;
}

/**
 * PlanVersion = { kind:'PlanVersion', planId, snapshotId, version (단조 증가), assignment:{studentId:newClassId},
 *   status:'draft'|'confirmed', createdAt }
 * isStale 은 편성안 본문이 아니라 수합기가 별도로 표시한다(편성안 자동 변경 금지).
 */
export function validatePlanShape(p) {
  const errors = [];
  if (p?.kind !== 'PlanVersion') errors.push(err('SCHEMA_INVALID', 'kind 가 PlanVersion 이 아닙니다.', 'kind'));
  if (!isNonEmptyString(p?.planId) || !isNonEmptyString(p?.snapshotId)) errors.push(err('SCHEMA_INVALID', 'planId/snapshotId 가 없습니다.', ''));
  if (!Number.isInteger(p?.version) || p.version < 0) errors.push(err('SCHEMA_INVALID', 'version 이 올바르지 않습니다.', 'version'));
  if (!p?.assignment || typeof p.assignment !== 'object') errors.push(err('SCHEMA_INVALID', '배정표가 없습니다.', 'assignment'));
  if (!['draft', 'confirmed'].includes(p?.status)) errors.push(err('SCHEMA_INVALID', '편성안 상태가 올바르지 않습니다.', 'status'));
  return errors;
}

/** 7단계 집계 (양·음 학생 수, P, N, 등급별 인원). P-N 순합 한 값으로 줄이지 않는다. */
export function summarizeGrades(grades) {
  const gradeCounts = Object.fromEntries(GRADES.map((g) => [String(g), 0]));
  let positiveCount = 0, negativeCount = 0, P = 0, N = 0;
  for (const g of grades) {
    gradeCounts[String(g)] += 1;
    if (g > 0) { positiveCount += 1; P += g; }
    if (g < 0) { negativeCount += 1; N += -g; }
  }
  return { gradeCounts, positiveCount, negativeCount, P, N };
}
