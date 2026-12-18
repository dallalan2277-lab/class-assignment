// 어댑터: Project + MergedInputSnapshot → 엔진·검증기 표준 입력 ca-instance/0.1 (05 §2.8)
// - 엔진·검증기는 이 변환 결과만 받는다. 역변환은 없다(엔진 결과 assignment = PlanVersion.assignment 모양).
// - 필수 조건을 몰래 빼거나 채우지 않는다: 평가 누락 → MISSING_EVALUATION, 미검토 → NOT_READY,
//   켜진 추가 규칙(optionalRuleSlots.enabled=true) → OPTIONAL_RULE_NOT_SUPPORTED 로 멈춘다.
// - core/schema·collector(W2 담당)를 import 하지 않는다. 그래서 관계 유형 표·결정적 직렬화·FNV-1a 지문을 여기서 따로 둔다
//   (schema.mjs 의 canonicalJSON/fingerprint 와 같은 정의 — 통합 단계에서 하나로 합칠 수 있음).
// - 브라우저·Node 공용 순수 ESM.

export const ENGINE_SCHEMA_VERSION = 'ca-instance/0.1';

// 05 §3.4 기본 가중치 [교사 확인 전 임시값]
export const DEFAULT_BALANCE = Object.freeze({
  weights: Object.freeze({
    male: 3, pos: 4, neg: 4, P: 2, N: 2,
    'g+3': 3, 'g-3': 3, 'g-4': 6, 'g+2': 2, 'g-2': 2, 'g+1': 1, 'g-1': 1,
    acadDev: 2, acadTop: 1, acadMid: 1, acadLow: 1, acadMissing: 2, from: 0.5,
  }),
  lambdaSum: 0.25, preferSeparatePenalty: 3, preferTogetherPenalty: 3, bands: 3,
});

// 05 §2.8 관계 유형 변환표 (수합 7종 → 엔진 4종)
export const RELATION_TYPE_MAP = Object.freeze({
  must_separate: { type: 'MUST_SEPARATE', groupKind: 'pair' },
  separate_group: { type: 'MUST_SEPARATE', groupKind: 'clique' },
  must_together: { type: 'MUST_TOGETHER', groupKind: 'pair' },
  together_group: { type: 'MUST_TOGETHER', groupKind: 'clique' },
  prefer_separate: { type: 'PREFER_SEPARATE', groupKind: 'pair' },
  mutual_negative: { type: 'PREFER_SEPARATE', groupKind: 'pair' },
  prefer_together: { type: 'PREFER_TOGETHER', groupKind: 'pair' },
});

// ---------- 결정적 직렬화 + FNV-1a 64비트 (보안 해시 아님: "같은 내용인가" 비교용) ----------
export function canonicalJSON(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return `[${v.map(canonicalJSON).join(',')}]`;
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJSON(v[k])}`).join(',')}}`;
}
export function fingerprint(value) {
  const str = typeof value === 'string' ? value : canonicalJSON(value);
  let h = 0xcbf29ce484222325n;
  const P = 0x100000001b3n, M = 0xffffffffffffffffn;
  const bytes = new TextEncoder().encode(str);
  for (const b of bytes) { h ^= BigInt(b); h = (h * P) & M; }
  return h.toString(16).padStart(16, '0');
}

/**
 * @returns {{ ok:true, instance, instanceHash, balanceSettingsHash, dropped:{relations:[],fixed:[]} }
 *         | { ok:false, code:'NOT_READY'|'MISSING_EVALUATION'|'OPTIONAL_RULE_NOT_SUPPORTED'|'SCHEMA_INVALID'|'UNKNOWN_RELATION_TYPE'|'PROJECT_MISMATCH'|'ROSTER_VERSION_MISMATCH', message, studentIds?, issues?, instance? }}
 */
export function toEngineInstance(project, snapshot) {
  const fail = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });
  if (!project || project.kind !== 'Project') return fail('SCHEMA_INVALID', 'Project 자료가 아닙니다.');
  if (!snapshot || snapshot.kind !== 'MergedInputSnapshot') return fail('SCHEMA_INVALID', '통합 입력 스냅샷이 아닙니다.');
  if (snapshot.projectId !== project.projectId) return fail('PROJECT_MISMATCH', '스냅샷이 다른 프로젝트의 것입니다.');
  if (snapshot.rosterVersion !== project.rosterVersion) return fail('ROSTER_VERSION_MISMATCH', '스냅샷의 명단 버전이 현재 명단과 다릅니다.');
  const classes = project.targetClassSettings?.classes;
  if (!Array.isArray(classes) || classes.length < 2) return fail('SCHEMA_INVALID', '새 학급 설정(targetClassSettings.classes)이 2개 이상 필요합니다.');
  for (const c of classes) {
    if (!c.classId || !Number.isInteger(c.minSize) || !Number.isInteger(c.maxSize)) return fail('SCHEMA_INVALID', `새 학급 ${c.classId ?? '?'} 의 정원(minSize/maxSize)이 올바르지 않습니다.`);
  }
  const onRules = (project.optionalRuleSlots || []).filter((r) => r && r.enabled === true);
  if (onRules.length) return fail('OPTIONAL_RULE_NOT_SUPPORTED', '켜진 추가 배정 규칙이 있습니다. Gate 1 에서는 추가 규칙을 적용하지 않으므로 끄고 다시 실행해 주세요.', { ruleIds: onRules.map((r) => r.ruleId) });

  const evalById = new Map((snapshot.evaluations || []).map((e) => [e.studentId, e]));
  const excluded = new Set(project.students.filter((s) => s.excluded === true).map((s) => s.studentId));
  const missing = [];
  const unreviewed = [];
  const students = project.students.map((s) => {
    const isEx = excluded.has(s.studentId);
    const ev = evalById.get(s.studentId);
    if (!isEx && !ev) missing.push(s.studentId);
    if (!isEx && ev && ev.reviewed !== true) unreviewed.push(s.studentId);
    return {
      studentId: s.studentId, currentClassId: s.currentClassId, currentNumber: s.currentNumber, name: s.name, gender: s.gender,
      schoolLifeGrade: ev ? ev.schoolLifeGrade : null, // 평가 없는 학생을 0으로 채우지 않는다
      gradeReviewed: ev ? ev.reviewed === true : false,
      scores: s.scores ? { ...s.scores } : {},
      excluded: isEx,
    };
  });
  if (missing.length) return fail('MISSING_EVALUATION', `종합 등급 평가가 없는 학생 ${missing.length}명이 있습니다.`, { studentIds: missing });

  const relations = [];
  const dropped = { relations: [], fixed: [] };
  for (const r of snapshot.relations || []) {
    if (r.status !== 'active') continue; // excluded_by_resolution 등은 빼고 active 만
    const t = RELATION_TYPE_MAP[r.relationType];
    if (!t) return fail('UNKNOWN_RELATION_TYPE', `알 수 없는 관계 유형 ${r.relationType}`);
    const members = r.studentIds.filter((id) => !excluded.has(id));
    if (members.length !== r.studentIds.length) {
      dropped.relations.push({ relationKey: r.relationKey, removedStudentIds: r.studentIds.filter((id) => excluded.has(id)) });
      if (members.length < 2) continue; // 제외 학생과의 관계는 의미 없음
    }
    relations.push({ relationId: r.relationKey, type: t.type, members, groupKind: t.groupKind, sourceClassId: r.sources?.[0]?.sourceClassId ?? null, relationType: r.relationType });
  }
  const fixed = [];
  for (const f of snapshot.fixedAssignments || project.fixedAssignments || []) {
    if (excluded.has(f.studentId)) { dropped.fixed.push(f.studentId); continue; }
    fixed.push({ studentId: f.studentId, classId: f.targetClassId });
  }
  const as = project.academicSettings;
  const academic = as && as.enabled === false
    ? { enabled: false }
    : { enabled: true, subjects: (as?.subjects || []).slice(), direction: as?.direction || 'higher_better', aggregate: as?.aggregate || 'mean_of_available', minSubjects: as?.minSubjects ?? 3 };
  const bs = project.balanceSettings || DEFAULT_BALANCE;
  const balance = {
    weights: { ...DEFAULT_BALANCE.weights, ...(bs.weights || {}) },
    lambdaSum: bs.lambdaSum ?? DEFAULT_BALANCE.lambdaSum,
    preferSeparatePenalty: bs.preferSeparatePenalty ?? DEFAULT_BALANCE.preferSeparatePenalty,
    preferTogetherPenalty: bs.preferTogetherPenalty ?? DEFAULT_BALANCE.preferTogetherPenalty,
    bands: bs.bands ?? DEFAULT_BALANCE.bands,
  };
  const instance = {
    schemaVersion: ENGINE_SCHEMA_VERSION,
    classes: classes.map((c) => ({ classId: c.classId, name: c.name ?? c.classId, minSize: c.minSize, maxSize: c.maxSize })),
    currentClasses: project.currentClasses.map((c) => c.currentClassId),
    genderRule: project.targetClassSettings.genderRule ?? null,
    academic, students, relations, fixed, balance,
    source: { projectId: project.projectId, rosterVersion: project.rosterVersion, snapshotId: snapshot.snapshotId },
  };
  if (unreviewed.length) {
    return fail('NOT_READY', `종합 등급을 아직 확인하지 않은 학생 ${unreviewed.length}명이 있습니다(미검토 0은 확인된 0이 아닙니다).`, { reason: 'UNREVIEWED_GRADES', studentIds: unreviewed, instance });
  }
  // instanceHash 는 출처 정보(source)를 빼고 계산 → 같은 입력이면 같은 지문
  const { source, ...hashable } = instance;
  return { ok: true, instance, instanceHash: fingerprint(hashable), balanceSettingsHash: fingerprint(balance), dropped };
}
