// schema.mjs — 반편성 수합·동기화 PoC 공통 데이터 구조와 스키마 검증기
// 브라우저와 Node 양쪽에서 그대로 동작하는 순수 ESM (node: 모듈·Buffer·process 사용 금지).
// 필드명은 docs/brief_v0.3.md §4.3.4 의 이름을 그대로 따른다.

export const FORMAT_VERSION = 1;

/** 학교생활 종합 특성: 학생당 단 하나의 7단계 정수 등급 (양·음 이중 평가 없음). */
export const GRADES = Object.freeze([-3, -2, -1, 0, 1, 2, 3]);

export const GRADE_LABELS = Object.freeze({
  3: '탁월한 긍정적 영향력',
  2: '긍정적 영향력',
  1: '학교생활 태도 우수',
  0: '일반',
  [-1]: '관심 지도 필요',
  [-2]: '지속적 지도 필요',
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
    const seatKey = `${s.currentClassId}#${s.currentNumber}`;
    if (seat.has(seatKey)) errors.push(err('DUPLICATE_SEAT', `같은 반·번호 중복: ${seatKey}`, path));
    seat.add(seatKey);
    if (!isNonEmptyString(s.name)) errors.push(err('SCHEMA_INVALID', '이름이 없습니다.', path));
    if (!GENDERS.includes(s.gender)) errors.push(err('SCHEMA_INVALID', '성별 값이 올바르지 않습니다.', path));
    if (s.score !== null && s.score !== undefined && !(typeof s.score === 'number' && Number.isFinite(s.score))) {
      errors.push(err('SCHEMA_INVALID', '성적 값이 올바르지 않습니다(누락은 null).', path));
    }
  }
  for (const [i, f] of (p.fixedAssignments ?? []).entries()) {
    if (!ids.has(f.studentId) || !tcs?.classIds?.includes(f.targetClassId)) {
      errors.push(err('SCHEMA_INVALID', '학급 고정 정보가 올바르지 않습니다.', `fixedAssignments[${i}]`));
    }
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
 *   relations:[{relationId,studentIds:[...],relationType,sourceClassId,relationReason?}],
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
  const extra = Object.keys(r).filter((k) => !['relationId', 'studentIds', 'relationType', 'sourceClassId', 'relationReason'].includes(k));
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
