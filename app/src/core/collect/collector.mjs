// collector.mjs — 담당자 프로젝트 분할(학급별 배포 패키지) + 담임 입력 도우미 + 복수 제출물 자동 통합·검증·충돌 검출
// 브라우저와 Node 양쪽에서 그대로 동작하는 순수 ESM.
// Gate 0 PoC(g0-fix 해소 결정 모순 방어 포함) 이관 + [G1 추가]
//  - 제외 학생(excluded=true) 세 곳 제외: ownStudents · otherStudents · 수합기 rosterByClass(rosterCount) (05 §2.3, D12)
//  - 반별 비밀번호 일괄 열기 batchImportEncryptedSubmissions (05 §4.3 규칙 1~5)
//  - 작업 파일(ProjectWorkspace) 내보내기/복원 toWorkspace · Collector.fromWorkspace
import {
  FORMAT_VERSION, GRADE_LABELS, RELATION_TYPES, SUBMISSION_STATUS,
  validateProject, validateSubmissionShape, validatePlanShape, validateWorkspace, activeStudents,
  canonicalJSON, fingerprint, deepClone, deepFreeze, memberKey, relationKey,
} from '../schema/schema.mjs';
import { unpackClasspack } from '../crypto/crypto_pack.mjs';

/** 타 학급 학생에게 공개하는 최소 식별 정보(관계 대상 검색용). 이 4개 외에는 절대 넣지 않는다. */
export const OTHER_CLASS_FIELDS = Object.freeze(['studentId', 'currentClassId', 'currentNumber', 'name']);
/** 자기 반 학생에게 담는 항목. 성적(score)은 담임 평가에 필요 없으므로 넣지 않는다(최소화). */
export const OWN_CLASS_FIELDS = Object.freeze(['studentId', 'currentClassId', 'currentNumber', 'name', 'gender']);

const pick = (obj, fields) => Object.fromEntries(fields.map((f) => [f, obj[f]]));

// ---------------------------------------------------------------------------
// 1) 담당자: 학급별 배포 패키지 만들기
// ---------------------------------------------------------------------------

export function buildClassPackage(project, currentClassId) {
  const errs = validateProject(project);
  if (errs.length) throw new Error(`프로젝트 오류: ${errs[0].message}`);
  const cls = project.currentClasses.find((c) => c.currentClassId === currentClassId);
  if (!cls) throw new Error(`알 수 없는 학급: ${currentClassId}`);
  // [G1] 제외 학생(전출 등)은 자기 반 명단·관계 상대 검색 어디에도 넣지 않는다
  const active = activeStudents(project);
  const own = active.filter((s) => s.currentClassId === currentClassId);
  const others = active.filter((s) => s.currentClassId !== currentClassId);
  return {
    kind: 'ClassDistributionPackage',
    formatVersion: FORMAT_VERSION,
    projectId: project.projectId,
    rosterVersion: project.rosterVersion,
    rubricVersion: project.rubricVersion,
    currentClassId,
    classLabel: cls.label,
    rubric: { ...GRADE_LABELS },
    relationTypes: Object.fromEntries(Object.entries(RELATION_TYPES).map(([k, v]) => [k, v.label])),
    ownStudents: own.map((s) => pick(s, OWN_CLASS_FIELDS)),
    otherStudents: others.map((s) => pick(s, OTHER_CLASS_FIELDS)),
  };
}

export function buildAllClassPackages(project) {
  return project.currentClasses.map((c) => buildClassPackage(project, c.currentClassId));
}

// ---------------------------------------------------------------------------
// 2) 담임 화면 쪽 도우미 (배포 패키지만 가지고 동작)
// ---------------------------------------------------------------------------

/** 첫 임시 저장본: 모든 학생 0 등급 + 미검토(reviewed:false). 미검토 0 과 확인된 0 을 분리한다. */
export function createDraftSubmission(pkg, { now = new Date().toISOString() } = {}) {
  return {
    kind: 'HomeroomSubmission',
    formatVersion: FORMAT_VERSION,
    projectId: pkg.projectId,
    rosterVersion: pkg.rosterVersion,
    rubricVersion: pkg.rubricVersion,
    currentClassId: pkg.currentClassId,
    submissionVersion: 1,
    status: SUBMISSION_STATUS.IN_PROGRESS,
    savedAt: now,
    submittedAt: null,
    evaluations: pkg.ownStudents.map((s) => ({ studentId: s.studentId, currentClassId: s.currentClassId, schoolLifeGrade: 0, reviewed: false })),
    relations: [],
    reviewedCount: 0,
  };
}

/** 관계 검색: 타 학급 학생도 찾되 최소 식별 정보만 돌려준다. */
export function searchStudents(pkg, query) {
  const q = String(query).trim();
  return [...pkg.ownStudents, ...pkg.otherStudents]
    .filter((s) => s.name.includes(q) || `${s.currentClassId}-${s.currentNumber}` === q)
    .map((s) => pick(s, OTHER_CLASS_FIELDS));
}

export function addRelation(draft, { relationType, studentIds, relationReason, shareReasonWithGrade }) {
  const relation = {
    relationId: `${draft.currentClassId}-r${draft.relations.length + 1}`,
    studentIds: [...studentIds],
    relationType,
    sourceClassId: draft.currentClassId,
  };
  if (relationReason !== undefined) relation.relationReason = relationReason;
  if (relationReason && shareReasonWithGrade === true) relation.shareReasonWithGrade = true;
  draft.relations.push(relation);
  return relation;
}

/** 제출 완료 처리. 미검토 학생이 한 명이라도 있으면 거부한다. */
export function markSubmitted(draft, { now = new Date().toISOString() } = {}) {
  const unreviewed = draft.evaluations.filter((e) => !e.reviewed).map((e) => e.studentId);
  if (unreviewed.length) return { ok: false, code: 'UNREVIEWED_STUDENTS', unreviewed };
  draft.status = SUBMISSION_STATUS.SUBMITTED;
  draft.submittedAt = now;
  draft.savedAt = now;
  draft.reviewedCount = draft.evaluations.length;
  return { ok: true };
}

/** 제출 후 수정: 같은 자료를 복사해 버전을 1 올리고 다시 입력 중 상태로. */
export function reviseSubmission(prev, { now = new Date().toISOString() } = {}) {
  const next = deepClone(prev);
  next.submissionVersion = prev.submissionVersion + 1;
  next.status = SUBMISSION_STATUS.IN_PROGRESS;
  next.submittedAt = null;
  next.savedAt = now;
  return next;
}

// ---------------------------------------------------------------------------
// 3) 담당자: 수합기
// ---------------------------------------------------------------------------

function* pairsOf(ids) {
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) yield [ids[i], ids[j]];
}

/**
 * 해소된 충돌 목록에서 "같은 관계를 한 결정은 남기고 다른 결정은 제외"한 경우를 찾는다.
 * 입력: [{ conflictKey, relationKeys, resolution:{ keepRelationKeys } }]
 */
function findResolutionContradictions(resolved) {
  const keptBy = new Map();
  const excludedBy = new Map();
  for (const c of resolved) {
    for (const k of c.relationKeys) {
      const m = c.resolution.keepRelationKeys.includes(k) ? keptBy : excludedBy;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(c.conflictKey);
    }
  }
  const issues = [];
  for (const [k, ex] of [...excludedBy.entries()].sort()) {
    const kp = keptBy.get(k);
    if (kp) issues.push({ code: 'INCONSISTENT_RESOLUTIONS', relationKey: k, keptBy: [...kp].sort(), excludedBy: [...ex].sort() });
  }
  return issues;
}

export class Collector {
  constructor(project) {
    const errs = validateProject(project);
    if (errs.length) throw new Error(`프로젝트 오류: ${errs.map((e) => e.message).join(' / ')}`);
    this.project = deepFreeze(deepClone(project));
    // [G1] 제외 학생은 수합 기준 명단에 없다: 그 학생 평가·관계가 든 제출은 UNKNOWN_STUDENT, 빠져도 MISSING_STUDENTS 아님
    const active = activeStudents(this.project);
    this.studentById = new Map(active.map((s) => [s.studentId, s]));
    this.classIds = this.project.currentClasses.map((c) => c.currentClassId);
    this.rosterByClass = new Map(this.classIds.map((id) => [id, active.filter((s) => s.currentClassId === id).map((s) => s.studentId)]));
    this.latest = new Map(); // classId → { submission(frozen), contentHash, receivedAt }
    this.rejections = [];     // 거부 기록 (담당자 화면 오류 목록)
    this.history = [];        // 수락 기록
    this.resolutions = new Map(); // conflictKey → 담당자 해소 결정
    this.snapshots = new Map();
    this.plans = new Map();   // planId → { plan(frozen), isStale, staleReasons }
  }

  /** 제출물 1건 받기. 실패해도 기존 상태는 바뀌지 않는다. */
  ingest(submission, { receivedAt = new Date().toISOString() } = {}) {
    const claimedClass = submission?.currentClassId ?? null;
    const reject = (code, errors = []) => {
      const rec = { receivedAt, currentClassId: claimedClass, submissionVersion: submission?.submissionVersion ?? null, code, errors };
      this.rejections.push(rec);
      return { accepted: false, code, errors, currentClassId: claimedClass };
    };

    const shapeErrors = validateSubmissionShape(submission);
    if (shapeErrors.length) return reject(shapeErrors.some((e) => e.code === 'INVALID_GRADE') ? 'INVALID_GRADE' : 'SCHEMA_INVALID', shapeErrors);
    if (submission.projectId !== this.project.projectId) return reject('PROJECT_MISMATCH');
    if (submission.rosterVersion !== this.project.rosterVersion) return reject('ROSTER_VERSION_MISMATCH');
    if (submission.rubricVersion !== this.project.rubricVersion) return reject('RUBRIC_VERSION_MISMATCH');
    if (!this.rosterByClass.has(submission.currentClassId)) return reject('UNKNOWN_CLASS');
    const cls = submission.currentClassId;
    const ownIds = new Set(this.rosterByClass.get(cls));

    // 평가: 자기 반 학생만, 빠짐·중복 없이
    const seen = new Set();
    for (const e of submission.evaluations) {
      const st = this.studentById.get(e.studentId);
      if (!st) return reject('UNKNOWN_STUDENT', [{ studentId: e.studentId }]);
      if (!ownIds.has(e.studentId) || e.currentClassId !== cls || st.currentClassId !== e.currentClassId) {
        return reject('FOREIGN_CLASS_EVALUATION', [{ studentId: e.studentId, rosterClass: st.currentClassId, submittingClass: cls }]);
      }
      if (seen.has(e.studentId)) return reject('DUPLICATE_EVALUATION', [{ studentId: e.studentId }]);
      seen.add(e.studentId);
    }
    const missing = [...ownIds].filter((id) => !seen.has(id));
    if (missing.length) return reject('MISSING_STUDENTS', missing.map((studentId) => ({ studentId })));

    // 관계: 자기 반 학생이 최소 1명 포함, 등록 학급 = 제출 학급
    const relIds = new Set();
    for (const r of submission.relations) {
      if (relIds.has(r.relationId)) return reject('DUPLICATE_RELATION_ID', [{ relationId: r.relationId }]);
      relIds.add(r.relationId);
      if (r.sourceClassId !== cls) return reject('FOREIGN_SOURCE_CLASS', [{ relationId: r.relationId }]);
      for (const id of r.studentIds) if (!this.studentById.has(id)) return reject('UNKNOWN_STUDENT', [{ relationId: r.relationId, studentId: id }]);
      if (!r.studentIds.some((id) => ownIds.has(id))) return reject('RELATION_WITHOUT_OWN_STUDENT', [{ relationId: r.relationId }]);
    }

    // 미검토 학생이 있으면 제출 완료 불가 (임시 저장 in_progress 는 허용)
    const reviewedCount = submission.evaluations.filter((e) => e.reviewed).length; // 신고값을 믿지 않고 다시 계산
    if (submission.status === SUBMISSION_STATUS.SUBMITTED && reviewedCount !== ownIds.size) {
      return reject('UNREVIEWED_STUDENTS', submission.evaluations.filter((e) => !e.reviewed).map((e) => ({ studentId: e.studentId })));
    }

    // 버전: 오래된 버전으로 최신을 덮어쓰기 금지
    const contentHash = fingerprint(submission);
    const prev = this.latest.get(cls);
    if (prev) {
      const pv = prev.submission.submissionVersion;
      if (submission.submissionVersion < pv) return reject('STALE_SUBMISSION_VERSION', [{ latest: pv, received: submission.submissionVersion }]);
      if (submission.submissionVersion === pv) {
        if (prev.contentHash === contentHash) return { accepted: true, duplicate: true, code: 'DUPLICATE_SUBMISSION', currentClassId: cls };
        return reject('VERSION_CONFLICT', [{ latest: pv, received: submission.submissionVersion }]);
      }
    }

    const stored = deepFreeze(deepClone(submission));
    this.latest.set(cls, { submission: stored, contentHash, receivedAt, reviewedCount });
    this.history.push({ receivedAt, currentClassId: cls, submissionVersion: submission.submissionVersion, contentHash });
    this._refreshStaleness();
    return { accepted: true, code: 'ACCEPTED', currentClassId: cls, submissionVersion: submission.submissionVersion };
  }

  ingestMany(submissions, opts) {
    return submissions.map((s) => this.ingest(s, opts));
  }

  // ----- 통합 -----

  merge() {
    const map = new Map();
    for (const cls of this.classIds) {
      const rec = this.latest.get(cls);
      if (!rec) continue;
      for (const r of rec.submission.relations) {
        const key = relationKey(r.relationType, r.studentIds);
        let n = map.get(key);
        if (!n) {
          const meta = RELATION_TYPES[r.relationType];
          n = { relationKey: key, relationType: r.relationType, family: meta.family, strength: meta.strength, studentIds: [...r.studentIds].sort(), status: 'active', sources: [] };
          map.set(key, n);
        }
        n.sources.push({ sourceClassId: r.sourceClassId, submissionVersion: rec.submission.submissionVersion, relationId: r.relationId });
      }
    }
    const relations = [...map.values()].sort((a, b) => (a.relationKey < b.relationKey ? -1 : 1));

    // 학생 쌍별로 분리/동반 요구를 모아 충돌을 찾는다 (그룹은 쌍으로 펼쳐 검사, 전이 추론 없음).
    const pairIndex = new Map();
    for (const n of relations) {
      for (const [a, b] of pairsOf(n.studentIds)) {
        const pk = memberKey([a, b]);
        if (!pairIndex.has(pk)) pairIndex.set(pk, { studentIds: [a, b].sort(), separate: new Set(), together: new Set() });
        pairIndex.get(pk)[n.family].add(n.relationKey);
      }
    }
    const conflicts = [];
    const warnings = [];
    const byKey = new Map(relations.map((r) => [r.relationKey, r]));
    for (const [pk, e] of [...pairIndex.entries()].sort()) {
      if (e.separate.size && e.together.size) {
        const involved = [...e.separate, ...e.together].sort();
        const hasMust = (keys) => [...keys].some((k) => byKey.get(k).strength === 'must');
        const res = this.resolutions.get(pk);
        const valid = res && canonicalJSON(res.basisKeys) === canonicalJSON(involved);
        conflicts.push({
          conflictKey: pk,
          kind: 'OPPOSITE_REQUIREMENTS',
          severity: hasMust(e.separate) && hasMust(e.together) ? 'hard' : 'soft',
          studentIds: e.studentIds,
          relationKeys: involved,
          sources: involved.flatMap((k) => byKey.get(k).sources.map((s) => ({ ...s, relationType: byKey.get(k).relationType }))),
          status: valid ? 'resolved' : 'open',
          resolution: valid ? res : null,
        });
      }
      for (const fam of ['separate', 'together']) {
        const types = new Set([...e[fam]].map((k) => byKey.get(k).relationType));
        if (types.size > 1) warnings.push({ code: 'STRENGTH_MISMATCH', pairKey: pk, family: fam, relationTypes: [...types].sort() });
      }
    }
    // 해소 결정끼리의 일관성 검사: 한 관계(예: 분리 그룹 A·B·C)를 어떤 결정은 "남김", 다른 결정은 "제외"로 정했다면
    // 어느 쪽도 적용하지 않고(실패 시 안전 쪽 = 관계 유지) 담당자가 다시 정할 때까지 편성을 막는다.
    const resolutionIssues = findResolutionContradictions(conflicts.filter((c) => c.status === 'resolved'));
    const contradicted = new Set(resolutionIssues.flatMap((x) => [...x.keptBy, ...x.excludedBy]));
    for (const c of conflicts) if (contradicted.has(c.conflictKey)) c.status = 'inconsistent';
    // 담당자가 명시적으로 해소했고 다른 결정과 모순이 없는 충돌만 반영 (자동 해소 없음)
    for (const c of conflicts) {
      if (c.status !== 'resolved') continue;
      for (const k of c.relationKeys) if (!c.resolution.keepRelationKeys.includes(k)) byKey.get(k).status = 'excluded_by_resolution';
    }

    const evaluations = [];
    for (const cls of this.classIds) {
      const rec = this.latest.get(cls);
      if (!rec) continue;
      for (const e of rec.submission.evaluations) evaluations.push({ ...e });
    }
    evaluations.sort((a, b) => (a.studentId < b.studentId ? -1 : 1));
    return { evaluations, relations, conflicts, warnings, resolutionIssues };
  }

  /**
   * 해소 결정 미리보기(저장하지 않음). 화면은 확정 전에 이 결과를 보여 준다.
   * - impact: 이 결정으로 제외되는 관계와, 그 관계가 묶고 있던 모든 학생 쌍.
   *   특히 pairsOutsideConflict 는 "이 충돌과 상관없는데 함께 풀리는 쌍"(예: 분리 그룹 A·B·C 를 빼면 B·C 분리도 사라짐).
   * - contradictions: 이미 저장된 다른 결정과 같은 관계를 반대로 정한 경우(남김 ↔ 제외).
   */
  previewResolution(conflictKey, { keepRelationKeys = [] } = {}) {
    const c = this.merge().conflicts.find((x) => x.conflictKey === conflictKey);
    if (!c) return { ok: false, code: 'UNKNOWN_CONFLICT' };
    if (!keepRelationKeys.every((k) => c.relationKeys.includes(k))) return { ok: false, code: 'INVALID_RESOLUTION' };
    const fams = new Set(keepRelationKeys.map((k) => RELATION_TYPES[k.split('|')[0]].family));
    if (fams.size > 1) return { ok: false, code: 'RESOLUTION_STILL_CONFLICTS' };
    const keep = [...keepRelationKeys].sort();
    const byKey = new Map(this.merge().relations.map((r) => [r.relationKey, r]));
    const excludedRelations = c.relationKeys.filter((k) => !keep.includes(k)).map((k) => {
      const r = byKey.get(k);
      const pairs = [...pairsOf(r.studentIds)].map(([a, b]) => [a, b].sort());
      return {
        relationKey: k, relationType: r.relationType, studentIds: [...r.studentIds],
        droppedPairs: pairs,
        pairsOutsideConflict: pairs.filter((pr) => memberKey(pr) !== conflictKey),
      };
    });
    // 이 결정을 넣었을 때 다른 "유효한" 결정과 모순이 생기는지 (같은 충돌의 이전 결정은 대체되므로 제외)
    const others = this.merge().conflicts.filter((x) => x.conflictKey !== conflictKey && x.resolution && x.status !== 'open');
    const candidate = { conflictKey, relationKeys: c.relationKeys, resolution: { keepRelationKeys: keep } };
    const contradictions = findResolutionContradictions([...others, candidate])
      .filter((x) => x.keptBy.includes(conflictKey) || x.excludedBy.includes(conflictKey));
    return { ok: true, conflictKey, keepRelationKeys: keep, basisKeys: c.relationKeys, impact: { excludedRelations }, contradictions };
  }

  /**
   * 담당자의 명시적 충돌 해소. keepRelationKeys 에 남길 관계만 적는다(빈 배열 = 모두 제외).
   * 이미 내린 다른 결정과 같은 관계를 반대로 정하면 저장하지 않고 RESOLUTION_CONTRADICTS_PRIOR 로 거부한다
   * (예: A·B 충돌에서 "분리 그룹 A·B·C 남김" 뒤에 A·C 충돌에서 "분리 그룹 제외"). 앞 결정을 바꾸려면
   * 그 충돌을 다시 해소하거나 withdrawResolution 으로 철회한 뒤 정한다.
   */
  resolveConflict(conflictKey, { keepRelationKeys = [], resolvedBy, note = '', resolvedAt = new Date().toISOString() }) {
    if (!resolvedBy) return { ok: false, code: 'RESOLVER_REQUIRED' };
    const pv = this.previewResolution(conflictKey, { keepRelationKeys });
    if (!pv.ok) return pv;
    if (pv.contradictions.length) return { ok: false, code: 'RESOLUTION_CONTRADICTS_PRIOR', contradictions: pv.contradictions, impact: pv.impact };
    this.resolutions.set(conflictKey, { basisKeys: pv.basisKeys, keepRelationKeys: pv.keepRelationKeys, resolvedBy, note, resolvedAt });
    this._refreshStaleness();
    return { ok: true, impact: pv.impact };
  }

  /** 해소 결정 철회: 그 충돌은 다시 open(편성 차단)으로 돌아간다. 결정을 바꾸는 순서가 막힐 때 쓴다. */
  withdrawResolution(conflictKey) {
    if (!this.resolutions.has(conflictKey)) return { ok: false, code: 'NO_RESOLUTION' };
    this.resolutions.delete(conflictKey);
    this._refreshStaleness();
    return { ok: true };
  }

  // ----- 현황판 -----

  dashboard() {
    const merged = this.merge();
    const classes = this.project.currentClasses.map((c) => {
      const id = c.currentClassId;
      const rec = this.latest.get(id);
      const errors = this.rejections.filter((r) => r.currentClassId === id).map((r) => ({ code: r.code, submissionVersion: r.submissionVersion, receivedAt: r.receivedAt }));
      let status = SUBMISSION_STATUS.NOT_STARTED;
      if (rec) status = rec.submission.status;
      else if (errors.length) status = SUBMISSION_STATUS.ERROR; // 받은 것이 모두 거부됨
      return {
        currentClassId: id,
        label: c.label,
        rosterCount: this.rosterByClass.get(id).length,
        reviewedCount: rec ? rec.reviewedCount : 0,
        relationCount: rec ? rec.submission.relations.length : 0,
        status,
        submissionVersion: rec ? rec.submission.submissionVersion : null,
        savedAt: rec ? rec.submission.savedAt : null,
        submittedAt: rec ? rec.submission.submittedAt : null,
        lastReceivedAt: rec ? rec.receivedAt : null,
        errors,
      };
    });
    const notSubmittedClasses = classes.filter((c) => c.status !== SUBMISSION_STATUS.SUBMITTED).map((c) => c.currentClassId);
    const openConflicts = merged.conflicts.filter((c) => c.status === 'open');
    const blockers = [];
    if (notSubmittedClasses.length) blockers.push({ code: 'NOT_SUBMITTED', message: `${notSubmittedClasses.join('·')} 학급의 제출 완료가 필요합니다.`, classes: notSubmittedClasses });
    if (openConflicts.length) blockers.push({ code: 'OPEN_CONFLICTS', message: `관계 충돌 ${openConflicts.length}건을 담당자가 해소해야 합니다.`, conflictKeys: openConflicts.map((c) => c.conflictKey) });
    if (merged.resolutionIssues.length) {
      blockers.push({
        code: 'INCONSISTENT_RESOLUTIONS',
        message: `충돌 해소 결정 ${merged.resolutionIssues.length}건이 서로 맞지 않습니다(같은 관계를 한 결정은 남기고 다른 결정은 제외). 담당자가 다시 정해야 합니다.`,
        issues: merged.resolutionIssues,
      });
    }
    return {
      totalClasses: classes.length,
      submittedCount: classes.length - notSubmittedClasses.length,
      classes,
      notSubmittedClasses,
      conflicts: merged.conflicts,
      warnings: merged.warnings,
      resolutionIssues: merged.resolutionIssues,
      relationCount: merged.relations.length,
      readyForOneClick: blockers.length === 0,
      blockers,
    };
  }

  // ----- 통합 입력 스냅샷 -----

  _inputBasis() {
    return this.classIds.filter((id) => this.latest.has(id)).map((id) => ({
      currentClassId: id,
      submissionVersion: this.latest.get(id).submission.submissionVersion,
      contentHash: this.latest.get(id).contentHash,
      submittedAt: this.latest.get(id).submission.submittedAt,
    }));
  }

  createSnapshot({ createdAt = new Date().toISOString() } = {}) {
    const dash = this.dashboard();
    if (!dash.readyForOneClick) return { ok: false, code: 'NOT_READY', blockers: dash.blockers };
    const merged = this.merge();
    const body = {
      kind: 'MergedInputSnapshot',
      formatVersion: FORMAT_VERSION,
      projectId: this.project.projectId,
      rosterVersion: this.project.rosterVersion,
      rubricVersion: this.project.rubricVersion,
      adoptedSubmissions: this._inputBasis(),
      evaluations: merged.evaluations,
      relations: merged.relations,
      conflictResolutions: merged.conflicts.map((c) => ({ conflictKey: c.conflictKey, ...c.resolution })),
      warnings: merged.warnings,
      fixedAssignments: deepClone(this.project.fixedAssignments ?? []),
    };
    const contentHash = fingerprint(body);
    const snapshot = deepFreeze({ ...body, snapshotId: `snap-${contentHash}`, createdAt, contentHash });
    this.snapshots.set(snapshot.snapshotId, snapshot);
    return { ok: true, snapshot };
  }

  // ----- 편성안 최신성 -----

  registerPlan(plan) {
    const errs = validatePlanShape(plan);
    if (errs.length) return { ok: false, code: 'SCHEMA_INVALID', errors: errs };
    if (!this.snapshots.has(plan.snapshotId)) return { ok: false, code: 'UNKNOWN_SNAPSHOT' };
    this.plans.set(plan.planId, { plan: deepFreeze(deepClone(plan)), isStale: false, staleReasons: [] });
    this._refreshStaleness();
    return { ok: true };
  }

  getPlanStatus(planId) {
    const rec = this.plans.get(planId);
    return rec ? { plan: rec.plan, isStale: rec.isStale, staleReasons: [...rec.staleReasons] } : null;
  }

  _refreshStaleness() {
    const current = new Map(this._inputBasis().map((b) => [b.currentClassId, b]));
    for (const rec of this.plans.values()) {
      const snap = this.snapshots.get(rec.plan.snapshotId);
      const reasons = [];
      for (const a of snap.adoptedSubmissions) {
        const cur = current.get(a.currentClassId);
        if (!cur || cur.contentHash !== a.contentHash) {
          reasons.push({ code: 'NEWER_SUBMISSION', currentClassId: a.currentClassId, snapshotVersion: a.submissionVersion, latestVersion: cur?.submissionVersion ?? null });
        }
      }
      const snapRes = canonicalJSON(snap.conflictResolutions);
      const nowRes = canonicalJSON(this.merge().conflicts.map((c) => ({ conflictKey: c.conflictKey, ...c.resolution })));
      if (snapRes !== nowRes) reasons.push({ code: 'CONFLICT_RESOLUTION_CHANGED' });
      // 편성안 본문(rec.plan)은 절대 바꾸지 않는다. 최신성 표시만 갱신한다.
      rec.isStale = reasons.length > 0;
      rec.staleReasons = reasons;
    }
  }

  // ----- [G1] 작업 파일(ProjectWorkspace) -----

  /**
   * 담당자 작업 파일 내용을 만든다(암호화는 crypto_pack.packWorkspace). 비밀번호·토큰은 이 객체에 애초에 없다.
   * extras: { plans?:[PlanVersion](등록되지 않은 것 포함 가능), generations?:[], changeLog?:[] }
   * 저장 대상: 프로젝트, 학급별 최신 제출물(+받은 시각), 충돌 해소 결정, 스냅샷, 편성안. 거부 기록(rejections)은 저장하지 않는다.
   */
  toWorkspace({ savedAt = new Date().toISOString(), workspaceId = `ws-${this.project.projectId}`, generations = [], changeLog = [] } = {}) {
    const latest = this.classIds.filter((id) => this.latest.has(id)).map((id) => this.latest.get(id));
    return {
      kind: 'ProjectWorkspace',
      formatVersion: FORMAT_VERSION,
      workspaceId,
      savedAt,
      project: deepClone(this.project),
      submissions: latest.map((r) => deepClone(r.submission)),
      receipts: latest.map((r) => ({ currentClassId: r.submission.currentClassId, receivedAt: r.receivedAt })),
      resolutions: [...this.resolutions.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([conflictKey, r]) => ({ conflictKey, ...deepClone(r) })),
      snapshots: [...this.snapshots.values()].map(deepClone),
      plans: [...this.plans.values()].map((r) => deepClone(r.plan)),
      generations: deepClone(generations),
      changeLog: deepClone(changeLog),
    };
  }

  /**
   * 작업 파일에서 수합기를 다시 만든다. 제출물은 수합기 검사를 처음부터 다시 통과해야 하고,
   * 스냅샷은 내용 지문을 다시 계산해 맞아야 하며, 편성안은 registerPlan 검사를 다시 거친다(손상·변조 방어).
   * @returns {{ ok:true, collector, generations, changeLog } | { ok:false, code, errors }}
   */
  static fromWorkspace(ws) {
    const errors = validateWorkspace(ws);
    if (errors.length) return { ok: false, code: 'WORKSPACE_INVALID', errors };
    const c = new Collector(ws.project);
    const receivedAt = new Map((ws.receipts ?? []).map((r) => [r.currentClassId, r.receivedAt]));
    const subs = [...ws.submissions].sort((a, b) => (a.currentClassId === b.currentClassId ? a.submissionVersion - b.submissionVersion : a.currentClassId < b.currentClassId ? -1 : 1));
    for (const s of subs) {
      const r = c.ingest(s, { receivedAt: receivedAt.get(s.currentClassId) ?? ws.savedAt });
      if (!r.accepted) return { ok: false, code: 'WORKSPACE_SUBMISSION_REJECTED', errors: [{ code: r.code, currentClassId: s.currentClassId }] };
    }
    for (const r of ws.resolutions) {
      const { conflictKey, ...rest } = r;
      c.resolutions.set(conflictKey, deepClone(rest));
    }
    for (const snap of ws.snapshots) {
      const { snapshotId, createdAt, contentHash, ...body } = snap;
      if (fingerprint(body) !== contentHash || snapshotId !== `snap-${contentHash}`) return { ok: false, code: 'WORKSPACE_SNAPSHOT_TAMPERED', errors: [{ snapshotId }] };
      c.snapshots.set(snapshotId, deepFreeze(deepClone(snap)));
    }
    for (const plan of ws.plans) {
      const r = c.registerPlan(plan);
      if (!r.ok) return { ok: false, code: 'WORKSPACE_PLAN_INVALID', errors: [{ planId: plan?.planId, code: r.code }] };
    }
    c._refreshStaleness();
    return { ok: true, collector: c, generations: deepClone(ws.generations), changeLog: deepClone(ws.changeLog) };
  }
}

// ---------------------------------------------------------------------------
// 4) 암호화 제출 파일 여러 개를 한 번에 가져오기 (끌어다 놓기)
// ---------------------------------------------------------------------------

/**
 * files: [{ name, bytes:Uint8Array }]. password: 문자열 또는 (fileName)=>문자열.
 * 파일을 놓은 순서와 상관없이 같은 결과가 나오도록 (학급, 제출 버전) 순으로 정렬해 받는다.
 * 담당자는 파일을 열어 복사·붙여넣기 하지 않는다: 복호화 → 검증 → 통합이 자동으로 이어진다.
 */
export async function importEncryptedSubmissions(collector, files, password, { receivedAt } = {}) {
  const report = [];
  const decoded = [];
  for (const f of files) {
    const pw = typeof password === 'function' ? password(f.name) : password;
    const r = await unpackClasspack(f.bytes, pw);
    if (!r.ok) { report.push({ file: f.name, stage: 'decrypt', code: r.code }); continue; }
    if (r.header.payloadType !== 'HomeroomSubmission') { report.push({ file: f.name, stage: 'decrypt', code: 'WRONG_PAYLOAD_TYPE' }); continue; }
    decoded.push({ file: f.name, submission: r.payload });
  }
  decoded.sort((a, b) =>
    a.submission.currentClassId === b.submission.currentClassId
      ? a.submission.submissionVersion - b.submission.submissionVersion || (a.file < b.file ? -1 : 1)
      : a.submission.currentClassId < b.submission.currentClassId ? -1 : 1);
  for (const d of decoded) {
    const res = collector.ingest(d.submission, { receivedAt });
    report.push({ file: d.file, stage: 'ingest', code: res.code, accepted: res.accepted, currentClassId: res.currentClassId });
  }
  report.sort((a, b) => (a.file < b.file ? -1 : 1));
  return report;
}

// ---------------------------------------------------------------------------
// 5) [G1] 반별 비밀번호 일괄 열기 (05 §4.3 규칙 1~5)
// ---------------------------------------------------------------------------

/** 거부·안내 코드 → 담당자 화면용 쉬운 문장. */
export const IMPORT_MESSAGES = Object.freeze({
  ACCEPTED: '받았습니다.',
  KEPT_ONLINE: '기존 공동 입력을 유지하고 파일은 반영하지 않았습니다.',
  DUPLICATE_SUBMISSION: '이미 받은 파일과 같은 내용입니다(다시 받아도 문제 없음).',
  NEEDS_PASSWORD: '이 파일의 비밀번호를 입력해 주세요(어느 반 파일인지 아직 모릅니다).',
  WRONG_PASSWORD: '비밀번호가 맞지 않습니다.',
  TAMPERED_OR_CORRUPTED: '파일 내용이 바뀌었거나 손상되었습니다. 담임께 다시 받아 주세요.',
  NOT_CLASSPACK: '반편성 제출 파일(.classpack)이 아닙니다.',
  UNSUPPORTED_FORMAT: '이 프로그램이 모르는 파일 형식 버전입니다.',
  CORRUPT_HEADER: '파일이 잘렸거나 손상되었습니다. 담임께 다시 받아 주세요.',
  PAYLOAD_INVALID: '파일 안의 자료를 읽을 수 없습니다. 담임께 다시 받아 주세요.',
  DECRYPT_ERROR: '파일을 여는 중 오류가 났습니다. 다시 시도해 주세요.',
  WRONG_PAYLOAD_TYPE: '담임 제출 파일이 아닙니다(배포 파일이나 작업 파일입니다).',
  OPENED_WITH_OTHER_CLASS_PASSWORD: '다른 반 비밀번호로 열린 제출이라 받지 않았습니다. 반별 비밀번호 약속과 다르니 담임께 확인해 주세요.',
  NAME_CLASS_MISMATCH: '파일 이름과 내용의 반이 다릅니다. 내용 기준으로 처리합니다.',
  UNREGISTERED_PASSWORD: '등록된 반별 비밀번호가 아닌 비밀번호로 열렸습니다. 담임께 비밀번호를 확인해 주세요.',
  ROSTER_VERSION_MISMATCH: '옛 명단으로 만든 파일입니다. 담임께 새 배포 파일로 다시 입력해 달라고 요청하세요.',
  RUBRIC_VERSION_MISMATCH: '옛 평가 기준으로 만든 파일입니다. 담임께 새 배포 파일로 다시 입력해 달라고 요청하세요.',
  PROJECT_MISMATCH: '다른 반편성 작업의 파일입니다.',
  STALE_SUBMISSION_VERSION: '이미 받은 것보다 오래된 버전의 파일입니다(최신 파일을 그대로 둡니다).',
  VERSION_CONFLICT: '같은 버전 번호인데 내용이 다른 파일입니다. 담임께 최신 파일을 다시 내보내 달라고 요청하세요.',
  UNREVIEWED_STUDENTS: '아직 검토하지 않은 학생이 있는데 제출 완료로 표시된 파일입니다.',
  UNKNOWN_STUDENT: '명단에 없는 학생(또는 제외 학생)이 들어 있습니다.',
  FOREIGN_CLASS_EVALUATION: '다른 반 학생의 평가가 들어 있어 받지 않았습니다.',
  MISSING_STUDENTS: '자기 반 학생 일부의 평가가 빠져 있습니다.',
});

export function explainImportCode(code) {
  return IMPORT_MESSAGES[code] ?? '받지 않았습니다. 파일을 다시 확인해 주세요.';
}

const NON_RETRY_DECRYPT_CODES = new Set(['TAMPERED_OR_CORRUPTED', 'NOT_CLASSPACK', 'UNSUPPORTED_FORMAT', 'CORRUPT_HEADER', 'PAYLOAD_INVALID', 'DECRYPT_ERROR']);

const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const classNumbersIn = (text) => [...String(text).normalize('NFC').matchAll(/(\d+)\s*반/g)].map((m) => Number(m[1]));

/**
 * 파일 이름에서 반을 추측한다(힌트일 뿐 판정 근거가 아님 — 05 §4.1 ⑥).
 * ① 학급 ID(C3 등)가 단어로 들어 있거나 ② "3반" 숫자가 학급 이름(label)의 "3반"과 같으면 그 반. 후보가 정확히 하나일 때만.
 */
export function guessClassFromFileName(fileName, currentClasses) {
  const name = String(fileName ?? '').normalize('NFC');
  const byId = currentClasses.filter((c) => new RegExp(`(^|[^A-Za-z0-9])${escapeRe(c.currentClassId)}([^A-Za-z0-9]|$)`).test(name));
  if (byId.length === 1) return byId[0].currentClassId;
  const nums = classNumbersIn(name);
  if (nums.length !== 1) return null;
  const byLabel = currentClasses.filter((c) => classNumbersIn(c.label ?? '').includes(nums[0]));
  return byLabel.length === 1 ? byLabel[0].currentClassId : null;
}

function toPasswordEntries(classPasswords, classIds) {
  if (!classPasswords) return [];
  const get = classPasswords instanceof Map ? (k) => classPasswords.get(k) : (k) => classPasswords[k];
  return classIds.map((id) => [id, get(id)]).filter(([, pw]) => typeof pw === 'string' && pw.length > 0);
}

/**
 * 여러 암호화 제출 파일을 한 번에 연다(05 §4.3).
 *  1. 파일 이름으로 반을 추측해 그 반 비밀번호를 먼저 시도한다(힌트일 뿐).
 *  2. 실패하면 메모리의 반별 비밀번호를 차례로 시도한다. 비밀번호 표는 이 함수 밖으로 나가지 않고 어디에도 저장하지 않는다
 *     (보고서에는 "어느 반 비밀번호로 열렸는지"만 남고 비밀번호 글자는 남지 않는다).
 *  3. 그래도 안 열린 파일만 needsPassword 목록으로 돌려준다 → 화면은 파일마다 입력칸을 보여 주고, 입력값을 filePasswords 로 다시 부른다.
 *  4. 열린 파일은 내용의 currentClassId 로 반을 정한다. 이름과 다르면 NAME_CLASS_MISMATCH 안내 후 내용 기준.
 *     연 비밀번호가 내용 반의 등록 비밀번호와 "값이" 다르면 OPENED_WITH_OTHER_CLASS_PASSWORD 로 받지 않는다(두 반이 같은 비밀번호면 허용).
 *  5. 학년 공통 비밀번호(commonPassword)면 그것 하나로 연다(2~4 생략).
 *  - TAMPERED_OR_CORRUPTED(비밀번호는 맞지만 손상·변조)와 파일 형식 오류는 재시도 없이 바로 보고한다.
 *
 * @param {object} o
 * @param {{name:string, bytes:Uint8Array}[]} o.files
 * @param {Map|object} [o.classPasswords]  { 학급ID: 비밀번호 } (메모리 전용)
 * @param {string} [o.commonPassword]
 * @param {object} [o.filePasswords]       { 파일이름: 비밀번호 } (needsPassword 파일에 담당자가 따로 입력한 값)
 * @param {Collector} o.collector
 * @param {(bytes, password)=>Promise} [o.decryptFn]  기본 unpackClasspack (시험에서 바꿔 끼움)
 * @returns {Promise<{ report:object[], needsPassword:string[], summary:object }>}
 */
export async function batchImportEncryptedSubmissions({
  files, classPasswords = null, commonPassword = null, filePasswords = null, collector,
  decryptFn = unpackClasspack, receivedAt, guessClassFn = guessClassFromFileName, confirmReplacement, onReplacement,
} = {}) {
  if (!collector || typeof collector.ingest !== 'function') throw new Error('collector 가 필요합니다.');
  const classes = collector.project.currentClasses;
  const classIds = classes.map((c) => c.currentClassId);
  const entries = toPasswordEntries(classPasswords, classIds);
  const registered = new Map(entries);
  const common = typeof commonPassword === 'string' && commonPassword.length > 0 ? commonPassword : null;
  const perFile = filePasswords instanceof Map ? Object.fromEntries(filePasswords) : (filePasswords ?? {});

  const report = [];
  const needsPassword = [];
  const decoded = [];
  let decryptAttempts = 0;

  for (const f of files ?? []) {
    const nameClassId = guessClassFn(f.name, classes);
    const attempts = [];
    const seenPw = new Set();
    const push = (pw, source, classId = null) => {
      if (typeof pw !== 'string' || !pw.length || seenPw.has(pw)) return;
      seenPw.add(pw);
      attempts.push({ pw, source, classId });
    };
    if (typeof perFile[f.name] === 'string' && perFile[f.name].length) push(perFile[f.name], 'file');
    else if (common) push(common, 'common');
    else {
      if (nameClassId && registered.has(nameClassId)) push(registered.get(nameClassId), 'class', nameClassId); // 규칙 1
      for (const [id, pw] of entries) push(pw, 'class', id); // 규칙 2
    }

    let opened = null;
    let stopCode = null;
    for (const a of attempts) {
      decryptAttempts += 1;
      let r;
      try { r = await decryptFn(f.bytes, a.pw); } catch { r = { ok: false, code: 'DECRYPT_ERROR' }; }
      if (r?.ok) { opened = { r, a }; break; }
      if (r?.code !== 'WRONG_PASSWORD') { stopCode = NON_RETRY_DECRYPT_CODES.has(r?.code) ? r.code : (r?.code ?? 'DECRYPT_ERROR'); break; } // 재시도 없음
    }
    const base = { file: f.name, nameClassId, notices: [] };
    if (stopCode) { report.push({ ...base, stage: 'decrypt', code: stopCode, accepted: false, retryable: false, message: explainImportCode(stopCode) }); continue; }
    if (!opened) {
      needsPassword.push(f.name);
      report.push({ ...base, stage: 'password', code: 'NEEDS_PASSWORD', accepted: false, retryable: true, triedCount: attempts.length, message: explainImportCode('NEEDS_PASSWORD') });
      continue;
    }
    const { r, a } = opened;
    const openedWith = a.source === 'class' ? `class:${a.classId}` : a.source;
    if (r.header?.payloadType !== 'HomeroomSubmission') {
      report.push({ ...base, stage: 'decrypt', code: 'WRONG_PAYLOAD_TYPE', accepted: false, openedWith, message: explainImportCode('WRONG_PAYLOAD_TYPE') });
      continue;
    }
    const contentClassId = r.payload?.currentClassId ?? null;
    if (nameClassId && contentClassId && nameClassId !== contentClassId) {
      base.notices.push({ code: 'NAME_CLASS_MISMATCH', nameClassId, contentClassId, message: `파일 이름은 ${labelOf(classes, nameClassId)}인데 내용은 ${labelOf(classes, contentClassId)} 제출입니다. 내용 기준으로 처리합니다.` });
    }
    // 규칙 4: 반별 비밀번호 약속 확인 (공통 비밀번호 방식이면 생략)
    if (a.source !== 'common' && registered.size) {
      const own = registered.get(contentClassId);
      if (own !== a.pw) {
        const belongsToOther = entries.some(([id, pw]) => id !== contentClassId && pw === a.pw);
        if (a.source === 'class' || belongsToOther) {
          report.push({ ...base, stage: 'decrypt', code: 'OPENED_WITH_OTHER_CLASS_PASSWORD', accepted: false, currentClassId: contentClassId, openedWith, warning: true, message: explainImportCode('OPENED_WITH_OTHER_CLASS_PASSWORD') });
          continue;
        }
        base.notices.push({ code: 'UNREGISTERED_PASSWORD', message: explainImportCode('UNREGISTERED_PASSWORD') });
      }
    }
    decoded.push({ base, openedWith, submission: r.payload });
  }

  // 놓은 순서와 상관없이 같은 결과: (학급, 제출 버전, 파일 이름) 순으로 받는다
  decoded.sort((x, y) =>
    x.submission.currentClassId === y.submission.currentClassId
      ? x.submission.submissionVersion - y.submission.submissionVersion || (x.base.file < y.base.file ? -1 : 1)
      : x.submission.currentClassId < y.submission.currentClassId ? -1 : 1);
  for (const d of decoded) {
    const id = d.submission.currentClassId;
    const prev = collector.latest?.get(id);
    // 공동 입력의 자동 저장 횟수와 파일 제출 버전은 서로 다르다.
    // 명단·학급·검토 상태까지 검증한 제출 파일만 담당자 동의 후 새 버전으로 받는다.
    let replacing = false;
    if (prev && confirmReplacement && d.submission.status === SUBMISSION_STATUS.SUBMITTED &&
        fingerprint(d.submission) !== prev.contentHash && new Collector(collector.project).ingest(d.submission).accepted) {
      const decision = confirmReplacement(id, prev.submission, d.submission, d.base.file);
      if (decision === false) {
        report.push({ ...d.base, stage:'ingest', code:'KEPT_ONLINE', accepted:false, currentClassId:id, message:explainImportCode('KEPT_ONLINE') });
        continue;
      }
      if (decision === true) {
        replacing = true;
        d.submission = { ...d.submission, submissionVersion:Math.max(prev.submission.submissionVersion + 1, d.submission.submissionVersion) };
      }
    }
    const res = collector.ingest(d.submission, { receivedAt });
    if (replacing && res.accepted) onReplacement?.(prev.submission,d.submission);
    report.push({ ...d.base, stage: 'ingest', code: res.code, accepted: res.accepted, currentClassId: res.currentClassId, submissionVersion: d.submission.submissionVersion, openedWith: d.openedWith, message: explainImportCode(res.code) });
  }
  report.sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : 0));
  needsPassword.sort();
  return {
    report,
    needsPassword,
    summary: {
      files: (files ?? []).length,
      accepted: report.filter((x) => x.accepted).length,
      rejected: report.filter((x) => !x.accepted && x.code !== 'NEEDS_PASSWORD').length,
      needsPassword: needsPassword.length,
      decryptAttempts,
      mode: common ? 'common' : 'perClass',
    },
  };
}

function labelOf(classes, id) {
  return classes.find((c) => c.currentClassId === id)?.label ?? id;
}
