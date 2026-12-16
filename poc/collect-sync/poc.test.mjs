// poc.test.mjs — Gate 0 W2 분산 입력·수합·협의회 동기화·권한·개인정보 PoC 자동 테스트
// 실행: node --test poc/collect-sync/poc.test.mjs   (외부 패키지 없음, 합성 데이터만 사용)
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateProject, validateSubmissionShape, validateSnapshotShape, validatePlanShape, fingerprint, deepClone, SUBMISSION_STATUS } from './schema.mjs';
import { makeProject, teacherFillsAll, mulberry32, shuffle } from './fixtures.mjs';
import {
  Collector, buildAllClassPackages, buildClassPackage, createDraftSubmission, markSubmitted, reviseSubmission,
  addRelation, searchStudents, importEncryptedSubmissions, OTHER_CLASS_FIELDS,
} from './collector.mjs';
import { packClasspack, unpackClasspack, DEFAULT_PBKDF2_ITERATIONS } from './crypto_pack.mjs';
import {
  participantSnapshot, boardView, publicExcelRows, teacherExcelRows, scanForLeaks, checkMustConstraints,
} from './projections.mjs';
import { HostSession, ParticipantClient, MSG, WIRE_ENVELOPE_KEYS, BoardBroadcaster, BoardDisplay, assignmentHash } from './sync_protocol.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const T = (m) => new Date(Date.UTC(2026, 11, 16, 9, m, 0)).toISOString(); // 고정 시각
const sid = (n) => `stu-${String(n).padStart(4, '0')}`; // 1번=C1, 2번=C2 ... (5개 학급 순환 배정)
const PW = 'grade1-classpack-2026';

const SENTINEL_SCORE = 73.123;
const SENTINEL_REASON = 'SENTINEL-REASON-ZX81';

/** 기본 시나리오: 136명(남 67/여 69), 현재 5개 반. 담임이 배포 패키지만 보고 입력. */
function scenario({ total = 136, male = 67, cc = 5, tc = 5, seed = 7 } = {}) {
  const project = makeProject({ total, male, currentClassCount: cc, targetClassCount: tc, seed });
  project.students[1].score = SENTINEL_SCORE; // 누출 시험용 표식 값
  const pkgs = buildAllClassPackages(project);
  const drafts = pkgs.map((pkg, i) => teacherFillsAll(createDraftSubmission(pkg, { now: T(i) }), seed * 100 + i));
  return { project, pkgs, drafts, byClass: Object.fromEntries(drafts.map((d) => [d.currentClassId, d])) };
}
function submitAll(drafts, minute = 20) {
  for (const d of drafts) assert.equal(markSubmitted(d, { now: T(minute) }).ok, true);
}

/** 엔진 대용 단순 배치(시험 전용): 필수 동반 묶음은 같이, 필수 분리는 다른 반으로, 인원은 고르게. 균형 최적화는 g0-engine 담당. */
function standInAssignment(project, snapshot) {
  const classIds = project.targetClassSettings.classIds;
  const parent = new Map(project.students.map((s) => [s.studentId, s.studentId]));
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  const active = snapshot.relations.filter((r) => r.status === 'active' && r.strength === 'must');
  for (const r of active.filter((r) => r.family === 'together')) for (const id of r.studentIds.slice(1)) parent.set(find(id), find(r.studentIds[0]));
  const blocks = new Map();
  for (const s of project.students) { const k = find(s.studentId); if (!blocks.has(k)) blocks.set(k, []); blocks.get(k).push(s.studentId); }
  const sep = active.filter((r) => r.family === 'separate');
  const asg = {};
  const count = Object.fromEntries(classIds.map((c) => [c, 0]));
  for (const block of [...blocks.values()].sort((a, b) => b.length - a.length || (a[0] < b[0] ? -1 : 1))) {
    const options = [...classIds].sort((a, b) => count[a] - count[b] || (a < b ? -1 : 1));
    const ok = options.find((c) => sep.every((r) => !(r.studentIds.some((id) => block.includes(id)) && r.studentIds.some((id) => !block.includes(id) && asg[id] === c))));
    for (const id of block) asg[id] = ok;
    count[ok] += block.length;
  }
  return asg;
}

function readyCollector(opts = {}) {
  const sc = scenario(opts);
  addRelation(sc.byClass.C1, { relationType: 'must_separate', studentIds: [sid(1), sid(3)], relationReason: SENTINEL_REASON });
  addRelation(sc.byClass.C3, { relationType: 'must_separate', studentIds: [sid(3), sid(1)] });
  addRelation(sc.byClass.C2, { relationType: 'must_together', studentIds: [sid(2), sid(4)] });
  addRelation(sc.byClass.C4, { relationType: 'prefer_together', studentIds: [sid(4), sid(9)] });
  submitAll(sc.drafts);
  const collector = new Collector(sc.project);
  for (const d of sc.drafts) assert.equal(collector.ingest(d, { receivedAt: T(30) }).accepted, true);
  const snap = collector.createSnapshot({ createdAt: T(40) });
  assert.equal(snap.ok, true);
  const plan = { kind: 'PlanVersion', planId: 'plan-A', snapshotId: snap.snapshot.snapshotId, version: 0, assignment: standInAssignment(sc.project, snap.snapshot), status: 'draft', createdAt: T(41) };
  assert.equal(checkMustConstraints(snap.snapshot, plan.assignment).ok, true);
  return { ...sc, collector, snapshot: snap.snapshot, plan, hostState: { project: sc.project, snapshot: snap.snapshot, plan } };
}

// ===========================================================================
describe('A. 공통 스키마', () => {
  it('A1 합성 프로젝트(136명, 남67/여69)와 담임 제출물이 스키마를 통과한다', () => {
    const { project, drafts } = scenario();
    assert.deepEqual(validateProject(project), []);
    assert.equal(project.students.length, 136);
    assert.equal(project.students.filter((s) => s.gender === 'M').length, 67);
    assert.equal(project.students.filter((s) => s.gender === 'F').length, 69);
    for (const d of drafts) assert.deepEqual(validateSubmissionShape(d), []);
  });
  it('A2 등급은 -3~+3 정수 하나만 허용 (4, 1.5, "+2", null 거부)', () => {
    const { drafts } = scenario();
    for (const bad of [4, -4, 1.5, '+2', null]) {
      const d = deepClone(drafts[0]);
      d.evaluations[0].schoolLifeGrade = bad;
      assert.ok(validateSubmissionShape(d).some((e) => e.code === 'INVALID_GRADE'), `값 ${bad} 은 거부되어야 함`);
    }
  });
  it('A3 양·음 이중 평가 항목이나 알 수 없는 관계 유형은 거부', () => {
    const { drafts } = scenario();
    const d = deepClone(drafts[0]);
    d.evaluations[0].positiveScore = 2;
    assert.ok(validateSubmissionShape(d).some((e) => e.code === 'UNEXPECTED_FIELD'));
    const d2 = deepClone(drafts[0]);
    d2.relations.push({ relationId: 'x', studentIds: [sid(1), sid(6)], relationType: 'sort_of_separate', sourceClassId: 'C1' });
    assert.ok(validateSubmissionShape(d2).some((e) => e.code === 'UNKNOWN_RELATION_TYPE'));
  });
});

// ===========================================================================
describe('B. 학급 격리 — 담임별 배포 패키지', () => {
  it('B1 자기 반은 전원, 타 학급은 최소 식별 정보 4개 항목만 (성적·등급·관계·성별 없음)', () => {
    const { project, pkgs } = scenario();
    for (const pkg of pkgs) {
      const own = project.students.filter((s) => s.currentClassId === pkg.currentClassId);
      assert.equal(pkg.ownStudents.length, own.length);
      assert.ok(pkg.ownStudents.every((s) => s.currentClassId === pkg.currentClassId));
      assert.equal(pkg.ownStudents.length + pkg.otherStudents.length, project.students.length);
      for (const o of pkg.otherStudents) {
        assert.deepEqual(Object.keys(o).sort(), [...OTHER_CLASS_FIELDS].sort());
        assert.notEqual(o.currentClassId, pkg.currentClassId);
      }
      const text = JSON.stringify(pkg);
      for (const k of ['"score"', '"schoolLifeGrade"', '"relations"', '"reviewed"', '"evaluations"']) assert.ok(!text.includes(k), `${pkg.currentClassId} 패키지에 ${k} 있음`);
      assert.ok(!text.includes(String(SENTINEL_SCORE)), '성적 표식 값이 패키지에 들어감');
    }
  });
  it('B2 관계 대상 검색은 타 학급 학생도 찾되 최소 정보만 돌려준다', () => {
    const { pkgs } = scenario();
    const res = searchStudents(pkgs[0], '가상학생003'); // C3 학생을 C1 담임이 검색
    assert.equal(res.length, 1);
    assert.equal(res[0].currentClassId, 'C3');
    assert.deepEqual(Object.keys(res[0]).sort(), [...OTHER_CLASS_FIELDS].sort());
  });
});

// ===========================================================================
describe('C. 미검토 0 vs 확인된 0', () => {
  it('C1 첫 임시 저장본은 모두 0 + reviewed:false 이며, 미검토가 1명이라도 있으면 제출 완료 불가', () => {
    const { pkgs } = scenario();
    const d = createDraftSubmission(pkgs[0], { now: T(1) });
    assert.ok(d.evaluations.every((e) => e.schoolLifeGrade === 0 && e.reviewed === false));
    for (const e of d.evaluations) e.reviewed = true;
    d.evaluations[5].reviewed = false; // 한 명만 미검토
    const r = markSubmitted(d);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'UNREVIEWED_STUDENTS');
    assert.deepEqual(r.unreviewed, [d.evaluations[5].studentId]);
  });
  it('C2 도우미를 우회해 submitted 로 꾸며 보내도 수합기가 거부, 확인된 0(reviewed:true)은 수락', () => {
    const { project, pkgs } = scenario();
    const c = new Collector(project);
    const d = createDraftSubmission(pkgs[0], { now: T(1) });
    d.status = 'submitted'; d.submittedAt = T(2); d.reviewedCount = d.evaluations.length; // 신고값 거짓
    assert.equal(c.ingest(d).code, 'UNREVIEWED_STUDENTS');
    for (const e of d.evaluations) e.reviewed = true; // 모두 0 이지만 교사가 확인한 0
    const res = c.ingest(d);
    assert.equal(res.code, 'ACCEPTED');
    const dash = c.dashboard().classes.find((x) => x.currentClassId === 'C1');
    assert.equal(dash.reviewedCount, dash.rosterCount);
    assert.equal(dash.status, SUBMISSION_STATUS.SUBMITTED);
  });
  it('C3 미검토가 남은 임시 저장(in_progress)은 받아 두지만 원클릭 준비 완료가 되지 않는다', () => {
    const { project, drafts } = scenario();
    submitAll(drafts.slice(1));
    const c = new Collector(project);
    drafts[0].evaluations[0].reviewed = false;
    for (const d of drafts) assert.equal(c.ingest(d).accepted, true);
    const dash = c.dashboard();
    assert.equal(dash.readyForOneClick, false);
    assert.deepEqual(dash.notSubmittedClasses, ['C1']);
    assert.equal(dash.classes[0].reviewedCount, dash.classes[0].rosterCount - 1);
  });
});

// ===========================================================================
describe('D. 수합 현황판', () => {
  it('D1 일부 학급 미제출이면 readyForOneClick=false + 미제출 학급 목록, 스냅샷 생성 거부', () => {
    const { project, drafts } = scenario();
    submitAll(drafts.slice(0, 3)); // C1~C3 제출 완료
    const c = new Collector(project);
    for (const d of drafts.slice(0, 3)) c.ingest(d, { receivedAt: T(30) });
    c.ingest(drafts[3], { receivedAt: T(31) }); // C4 입력 중
    const dash = c.dashboard();
    assert.equal(dash.totalClasses, 5);
    assert.equal(dash.submittedCount, 3);
    assert.deepEqual(dash.classes.map((x) => x.status), ['submitted', 'submitted', 'submitted', 'in_progress', 'not_started']);
    assert.deepEqual(dash.notSubmittedClasses, ['C4', 'C5']);
    assert.equal(dash.readyForOneClick, false);
    assert.equal(dash.blockers[0].code, 'NOT_SUBMITTED');
    assert.equal(dash.classes[0].submissionVersion, 1);
    assert.equal(dash.classes[0].lastReceivedAt, T(30));
    assert.equal(dash.classes[4].reviewedCount, 0);
    const snap = c.createSnapshot();
    assert.equal(snap.ok, false);
    assert.equal(snap.code, 'NOT_READY');
  });
  it('D2 모두 제출하면 준비 완료 → 통합 입력 스냅샷(채택 버전 목록 포함) 생성', () => {
    const { collector, snapshot } = readyCollector();
    const dash = collector.dashboard();
    assert.equal(dash.readyForOneClick, true);
    assert.equal(dash.submittedCount, 5);
    assert.deepEqual(validateSnapshotShape(snapshot), []);
    assert.deepEqual(snapshot.adoptedSubmissions.map((a) => [a.currentClassId, a.submissionVersion]), [['C1', 1], ['C2', 1], ['C3', 1], ['C4', 1], ['C5', 1]]);
    assert.equal(snapshot.evaluations.length, 136);
    assert.ok(snapshot.evaluations.every((e) => e.reviewed === true));
  });
  it('D3 받은 제출이 모두 거부된 학급은 error 상태와 오류 목록을 보인다', () => {
    const { project, drafts } = scenario();
    const c = new Collector(project);
    const bad = deepClone(drafts[1]);
    bad.rosterVersion = 'roster-v0';
    c.ingest(bad, { receivedAt: T(5) });
    const cls = c.dashboard().classes.find((x) => x.currentClassId === 'C2');
    assert.equal(cls.status, 'error');
    assert.equal(cls.errors[0].code, 'ROSTER_VERSION_MISMATCH');
  });
  it('D4 관계 건수는 학급별로 센다', () => {
    const { collector } = readyCollector();
    const dash = collector.dashboard();
    assert.deepEqual(dash.classes.map((x) => x.relationCount), [1, 1, 1, 1, 0]);
    assert.equal(dash.relationCount, 3); // C1·C3 중복 관계가 하나로 합쳐짐
  });
});

// ===========================================================================
describe('E. 보안·무결성 방어', () => {
  it('E1 타 학급 학생 평가를 끼워 넣은 제출은 통째로 거부되고 기존 상태는 그대로', () => {
    const { project, drafts } = scenario();
    submitAll(drafts);
    const c = new Collector(project);
    c.ingest(drafts[2]); // C3 정상 제출
    const before = JSON.stringify(c.merge());
    const evil = reviseSubmission(drafts[0]);
    evil.status = 'submitted'; evil.submittedAt = T(50);
    evil.evaluations.push({ studentId: sid(3), currentClassId: 'C1', schoolLifeGrade: -3, reviewed: true }); // C3 학생
    assert.equal(c.ingest(evil).code, 'FOREIGN_CLASS_EVALUATION');
    const evil2 = deepClone(drafts[0]);
    evil2.evaluations.push({ studentId: sid(3), currentClassId: 'C3', schoolLifeGrade: -3, reviewed: true }); // 학급 ID 까지 위조
    assert.equal(c.ingest(evil2).code, 'FOREIGN_CLASS_EVALUATION');
    const evil3 = deepClone(drafts[0]);
    evil3.currentClassId = 'C3'; // C1 담임이 C3 행세 → C1 학생 평가가 섞여 거부
    assert.equal(c.ingest(evil3).code, 'FOREIGN_CLASS_EVALUATION');
    assert.equal(JSON.stringify(c.merge()), before);
    assert.equal(c.merge().evaluations.find((e) => e.studentId === sid(3)).schoolLifeGrade, drafts[2].evaluations[0].schoolLifeGrade);
  });
  it('E2 이전 rosterVersion·rubricVersion 기반 제출은 즉시 거부', () => {
    const { project, drafts } = scenario();
    const c = new Collector(project);
    const old = deepClone(drafts[0]); old.rosterVersion = 'roster-v0';
    assert.equal(c.ingest(old).code, 'ROSTER_VERSION_MISMATCH');
    const oldRubric = deepClone(drafts[0]); oldRubric.rubricVersion = 'rubric-old';
    assert.equal(c.ingest(oldRubric).code, 'RUBRIC_VERSION_MISMATCH');
    const other = deepClone(drafts[0]); other.projectId = 'proj-other';
    assert.equal(c.ingest(other).code, 'PROJECT_MISMATCH');
    assert.equal(c.dashboard().classes[0].status, 'error');
  });
  it('E3 오래된 submissionVersion 으로 최신 제출 덮어쓰기 거부, 같은 버전 다른 내용 거부, 같은 파일 재수신은 무해', () => {
    const { project, drafts } = scenario();
    submitAll(drafts);
    const c = new Collector(project);
    const v1 = drafts[0];
    const v2 = reviseSubmission(v1, { now: T(25) });
    v2.evaluations[0].schoolLifeGrade = 3;
    assert.equal(markSubmitted(v2, { now: T(26) }).ok, true);
    assert.equal(c.ingest(v1).code, 'ACCEPTED');
    assert.equal(c.ingest(v2).code, 'ACCEPTED');
    assert.equal(c.ingest(v1).code, 'STALE_SUBMISSION_VERSION');
    const fake = deepClone(v2); fake.evaluations[0].schoolLifeGrade = -3;
    assert.equal(c.ingest(fake).code, 'VERSION_CONFLICT');
    const dup = c.ingest(deepClone(v2));
    assert.equal(dup.accepted, true);
    assert.equal(dup.code, 'DUPLICATE_SUBMISSION');
    assert.equal(c.merge().evaluations.find((e) => e.studentId === v1.evaluations[0].studentId).schoolLifeGrade, 3);
    assert.equal(c.dashboard().classes[0].submissionVersion, 2);
    assert.equal(c.dashboard().classes[0].status, 'submitted'); // 거부 기록은 오류 목록에만 남고 최신 제출은 유지
    assert.deepEqual(c.dashboard().classes[0].errors.map((e) => e.code), ['STALE_SUBMISSION_VERSION', 'VERSION_CONFLICT']);
  });
  it('E4 관계 검증: 자기 반 학생 없는 관계·남의 반 명의·자기 자신·명단에 없는 학생·학생 누락 거부', () => {
    const { project, drafts } = scenario();
    const c = new Collector(project);
    const cases = [
      ['RELATION_WITHOUT_OWN_STUDENT', (d) => d.relations.push({ relationId: 'r', studentIds: [sid(2), sid(3)], relationType: 'must_separate', sourceClassId: 'C1' })],
      ['FOREIGN_SOURCE_CLASS', (d) => d.relations.push({ relationId: 'r', studentIds: [sid(1), sid(3)], relationType: 'must_separate', sourceClassId: 'C3' })],
      ['SCHEMA_INVALID', (d) => d.relations.push({ relationId: 'r', studentIds: [sid(1), sid(1)], relationType: 'must_separate', sourceClassId: 'C1' })],
      ['UNKNOWN_STUDENT', (d) => d.relations.push({ relationId: 'r', studentIds: [sid(1), 'stu-9999'], relationType: 'must_separate', sourceClassId: 'C1' })],
      ['MISSING_STUDENTS', (d) => d.evaluations.pop()],
      ['DUPLICATE_EVALUATION', (d) => d.evaluations.push({ ...d.evaluations[0] })],
    ];
    for (const [code, mutate] of cases) {
      const d = deepClone(drafts[0]);
      mutate(d);
      const r = c.ingest(d);
      assert.equal(r.code, code, `기대 ${code}, 실제 ${r.code}`);
      if (code === 'SCHEMA_INVALID') assert.ok(r.errors.some((e) => e.code === 'SELF_RELATION'));
    }
    assert.equal(c.latest.size, 0);
  });
  it('E5 재제출은 그 학급의 이전 기여를 통째로 대체한다(삭제한 관계는 출처에서 빠짐)', () => {
    const { project, drafts, byClass } = scenario();
    addRelation(byClass.C1, { relationType: 'must_separate', studentIds: [sid(1), sid(3)] });
    addRelation(byClass.C3, { relationType: 'must_separate', studentIds: [sid(3), sid(1)] });
    submitAll(drafts);
    const c = new Collector(project);
    for (const d of drafts) c.ingest(d);
    assert.equal(c.merge().relations[0].sources.length, 2);
    const v2 = reviseSubmission(byClass.C1, { now: T(40) });
    v2.relations = [];
    markSubmitted(v2, { now: T(41) });
    assert.equal(c.ingest(v2).code, 'ACCEPTED');
    const rel = c.merge().relations;
    assert.equal(rel.length, 1);
    assert.deepEqual(rel[0].sources.map((s) => s.sourceClassId), ['C3']);
  });
});

// ===========================================================================
describe('F. 관계 정규화와 충돌', () => {
  it('F1 같은 방향 중복 관계(1반·3반이 모두 A-B 필수 분리)는 하나의 제약으로 합치고 양쪽 출처 보존', () => {
    const { collector } = readyCollector();
    const rels = collector.merge().relations.filter((r) => r.relationType === 'must_separate');
    assert.equal(rels.length, 1);
    assert.deepEqual(rels[0].studentIds, [sid(1), sid(3)]);
    assert.deepEqual(rels[0].sources.map((s) => s.sourceClassId).sort(), ['C1', 'C3']);
  });
  it('F2 반대 요구(1반 필수 분리 vs 3반 필수 동반)는 자동 해소 없이 conflicts[] 로 올리고 준비 완료 차단', () => {
    const { project, drafts, byClass } = scenario();
    addRelation(byClass.C1, { relationType: 'must_separate', studentIds: [sid(6), sid(8)] });
    addRelation(byClass.C3, { relationType: 'must_together', studentIds: [sid(8), sid(6)] });
    submitAll(drafts);
    const c = new Collector(project);
    for (const d of drafts) c.ingest(d);
    let dash = c.dashboard();
    assert.equal(dash.conflicts.length, 1);
    const conflict = dash.conflicts[0];
    assert.equal(conflict.status, 'open');
    assert.equal(conflict.severity, 'hard');
    assert.deepEqual(conflict.sources.map((s) => `${s.sourceClassId}:${s.relationType}`).sort(), ['C1:must_separate', 'C3:must_together']);
    assert.equal(dash.readyForOneClick, false);
    assert.equal(dash.blockers[0].code, 'OPEN_CONFLICTS');
    assert.equal(c.merge().relations.every((r) => r.status === 'active'), true); // 어느 쪽도 자동 삭제되지 않음
    assert.equal(c.createSnapshot().code, 'NOT_READY');
    // 담당자 명시적 해소
    assert.equal(c.resolveConflict(conflict.conflictKey, { keepRelationKeys: conflict.relationKeys, resolvedBy: '담당자' }).code, 'RESOLUTION_STILL_CONFLICTS');
    assert.equal(c.resolveConflict(conflict.conflictKey, { keepRelationKeys: [] }).code, 'RESOLVER_REQUIRED');
    const keep = conflict.relationKeys.find((k) => k.startsWith('must_separate'));
    assert.equal(c.resolveConflict(conflict.conflictKey, { keepRelationKeys: [keep], resolvedBy: '반편성 담당', note: '학교 결정에 따라 분리 유지', resolvedAt: T(45) }).ok, true);
    dash = c.dashboard();
    assert.equal(dash.readyForOneClick, true);
    const snap = c.createSnapshot({ createdAt: T(46) }).snapshot;
    assert.equal(snap.relations.find((r) => r.relationType === 'must_together').status, 'excluded_by_resolution');
    assert.equal(snap.conflictResolutions[0].resolvedBy, '반편성 담당');
    // 관련 관계가 새로 바뀌면 이전 해소 결정은 무효 → 다시 차단
    const v2 = reviseSubmission(byClass.C5, { now: T(47) });
    v2.relations.push({ relationId: 'C5-r9', studentIds: [sid(6), sid(8)], relationType: 'prefer_together', sourceClassId: 'C5' });
    assert.equal(c.ingest(v2).code, 'RELATION_WITHOUT_OWN_STUDENT'); // C5 는 두 학생 모두 남의 반 → 거부
    const v3 = reviseSubmission(byClass.C1, { now: T(48) });
    v3.relations.push({ relationId: 'C1-r9', studentIds: [sid(6), sid(8)], relationType: 'prefer_together', sourceClassId: 'C1' });
    markSubmitted(v3, { now: T(49) });
    assert.equal(c.ingest(v3).code, 'ACCEPTED');
    assert.equal(c.dashboard().conflicts[0].status, 'open');
    assert.equal(c.dashboard().readyForOneClick, false);
  });
  it('F3 같은 방향·다른 강도(필수 분리 + 분리 권장)는 둘 다 보존하고 차단하지 않는 경고만', () => {
    const { project, drafts, byClass } = scenario();
    addRelation(byClass.C1, { relationType: 'must_separate', studentIds: [sid(1), sid(3)] });
    addRelation(byClass.C3, { relationType: 'prefer_separate', studentIds: [sid(3), sid(1)] });
    submitAll(drafts);
    const c = new Collector(project);
    for (const d of drafts) c.ingest(d);
    const dash = c.dashboard();
    assert.equal(dash.readyForOneClick, true);
    assert.equal(dash.conflicts.length, 0);
    assert.deepEqual(dash.warnings.map((w) => w.code), ['STRENGTH_MISMATCH']);
    assert.equal(c.merge().relations.length, 2);
  });
  it('F4 A-B, B-C 분리는 A-C 분리를 만들지 않는다(전이 추론 없음)', () => {
    const { project, drafts, byClass } = scenario();
    addRelation(byClass.C1, { relationType: 'must_separate', studentIds: [sid(1), sid(2)] });
    addRelation(byClass.C2, { relationType: 'must_separate', studentIds: [sid(2), sid(3)] });
    submitAll(drafts);
    const c = new Collector(project);
    for (const d of drafts) c.ingest(d);
    const keys = c.merge().relations.map((r) => r.studentIds.join('+'));
    assert.deepEqual(keys.sort(), [`${sid(1)}+${sid(2)}`, `${sid(2)}+${sid(3)}`]);
  });
  it('F5 분리 그룹과 동반 쌍이 겹치면 충돌로 잡는다', () => {
    const { project, drafts, byClass } = scenario();
    addRelation(byClass.C1, { relationType: 'separate_group', studentIds: [sid(1), sid(2), sid(3)] });
    addRelation(byClass.C2, { relationType: 'must_together', studentIds: [sid(2), sid(3)] });
    submitAll(drafts);
    const c = new Collector(project);
    for (const d of drafts) c.ingest(d);
    const dash = c.dashboard();
    assert.equal(dash.conflicts.length, 1);
    assert.deepEqual(dash.conflicts[0].studentIds, [sid(2), sid(3)]);
    assert.equal(dash.readyForOneClick, false);
  });

  // 검수 결함 1 회귀 시험: 분리 그룹 A·B·C + 동반 A·B + 동반 A·C → 충돌 2건(A·B, A·C)
  function groupScenario() {
    const sc = scenario();
    addRelation(sc.byClass.C1, { relationType: 'separate_group', studentIds: [sid(1), sid(2), sid(3)] });
    addRelation(sc.byClass.C2, { relationType: 'must_together', studentIds: [sid(1), sid(2)] });
    addRelation(sc.byClass.C3, { relationType: 'must_together', studentIds: [sid(1), sid(3)] });
    submitAll(sc.drafts);
    const c = new Collector(sc.project);
    for (const d of sc.drafts) assert.equal(c.ingest(d).accepted, true);
    const conflicts = c.merge().conflicts;
    const AB = conflicts.find((x) => x.conflictKey === `${sid(1)}+${sid(2)}`);
    const AC = conflicts.find((x) => x.conflictKey === `${sid(1)}+${sid(3)}`);
    const groupKey = AB.relationKeys.find((k) => k.startsWith('separate_group'));
    const togAB = AB.relationKeys.find((k) => k.startsWith('must_together'));
    const togAC = AC.relationKeys.find((k) => k.startsWith('must_together'));
    return { ...sc, c, AB, AC, groupKey, togAB, togAC };
  }
  const statusOf = (c, key) => c.merge().relations.find((r) => r.relationKey === key).status;

  it('F6 [결함1] 한 분리 그룹을 한 결정은 남기고 다른 결정은 빼면 두 번째 결정을 거부하고 편성·스냅샷을 막는다', () => {
    const { c, AB, AC, groupKey, togAB, togAC } = groupScenario();
    assert.equal(c.merge().conflicts.length, 2);
    // A·B: 분리 그룹 유지(동반 A·B 제외)
    assert.equal(c.resolveConflict(AB.conflictKey, { keepRelationKeys: [groupKey], resolvedBy: '담당자' }).ok, true);
    // A·C: 동반 유지 = 분리 그룹 통째 제외 → 앞 결정과 모순 → 저장 안 함
    const r = c.resolveConflict(AC.conflictKey, { keepRelationKeys: [togAC], resolvedBy: '담당자' });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'RESOLUTION_CONTRADICTS_PRIOR');
    assert.deepEqual(r.contradictions.map((x) => [x.relationKey, x.keptBy, x.excludedBy]), [[groupKey, [AB.conflictKey], [AC.conflictKey]]]);
    // 영향 표시: 그룹을 빼면 이 충돌과 상관없는 A·B, B·C 분리도 함께 사라짐을 알려 준다
    assert.deepEqual(r.impact.excludedRelations[0].pairsOutsideConflict, [[sid(1), sid(2)], [sid(2), sid(3)]]);
    const dash = c.dashboard();
    assert.equal(dash.readyForOneClick, false);
    assert.equal(c.createSnapshot().code, 'NOT_READY');
    assert.equal(statusOf(c, groupKey), 'active'); // 필수 분리 그룹은 그대로 남아 있음
    assert.equal(statusOf(c, togAB), 'excluded_by_resolution');
    // 일관된 길 1: 모두 분리 유지 → 편성 가능, 스냅샷의 분리 그룹 유지
    assert.equal(c.resolveConflict(AC.conflictKey, { keepRelationKeys: [groupKey], resolvedBy: '담당자' }).ok, true);
    assert.equal(c.dashboard().readyForOneClick, true);
    const snap = c.createSnapshot().snapshot;
    assert.equal(snap.relations.find((x) => x.relationKey === groupKey).status, 'active');
    assert.deepEqual(snap.relations.filter((x) => x.relationType === 'must_together').map((x) => x.status), ['excluded_by_resolution', 'excluded_by_resolution']);
    // 일관된 길 2로 바꾸기: 두 결정 모두 그룹 유지 상태에서 하나만 바꾸면 모순 → 거부, 철회 후 차례로 바꾸면 성공
    assert.equal(c.resolveConflict(AB.conflictKey, { keepRelationKeys: [togAB], resolvedBy: '담당자' }).code, 'RESOLUTION_CONTRADICTS_PRIOR');
    assert.equal(c.withdrawResolution(AC.conflictKey).ok, true);
    assert.equal(c.dashboard().readyForOneClick, false); // 철회한 충돌은 다시 open
    assert.equal(c.resolveConflict(AB.conflictKey, { keepRelationKeys: [togAB], resolvedBy: '담당자' }).ok, true);
    assert.equal(c.resolveConflict(AC.conflictKey, { keepRelationKeys: [togAC], resolvedBy: '담당자' }).ok, true);
    assert.equal(c.dashboard().readyForOneClick, true);
    assert.equal(statusOf(c, groupKey), 'excluded_by_resolution');
    assert.equal(statusOf(c, togAB), 'active');
    assert.equal(statusOf(c, togAC), 'active');
    assert.equal(c.withdrawResolution('없는-충돌').code, 'NO_RESOLUTION');
  });
  it('F7 [결함1] 반대 순서(먼저 그룹 제외, 나중에 그룹 유지)도 거부, 미리보기는 저장하지 않고 영향만 보여 준다', () => {
    const { c, AB, AC, groupKey, togAC } = groupScenario();
    const pv = c.previewResolution(AC.conflictKey, { keepRelationKeys: [togAC] });
    assert.equal(pv.ok, true);
    assert.deepEqual(pv.contradictions, []);
    assert.equal(pv.impact.excludedRelations[0].relationKey, groupKey);
    assert.equal(c.merge().conflicts.every((x) => x.status === 'open'), true); // 미리보기는 저장 안 함
    assert.equal(c.resolveConflict(AC.conflictKey, { keepRelationKeys: [togAC], resolvedBy: '담당자' }).ok, true);
    const r = c.resolveConflict(AB.conflictKey, { keepRelationKeys: [groupKey], resolvedBy: '담당자' });
    assert.equal(r.code, 'RESOLUTION_CONTRADICTS_PRIOR');
    assert.equal(c.dashboard().readyForOneClick, false);
    assert.equal(c.createSnapshot().code, 'NOT_READY');
  });
  it('F8 [결함1] 제출 변경으로 무효였던 옛 결정이 되살아나 모순이 생기면 inconsistent 로 표시하고 편성·스냅샷 차단(관계는 유지)', () => {
    const { c, byClass, AB, AC, groupKey, togAC } = groupScenario();
    assert.equal(c.resolveConflict(AB.conflictKey, { keepRelationKeys: [groupKey], resolvedBy: '담당자' }).ok, true);
    // 1반이 A·B 동반 권장을 더해 다시 제출 → A·B 충돌의 근거가 바뀌어 옛 결정 무효(open)
    const v2 = reviseSubmission(byClass.C1, { now: T(60) });
    v2.relations.push({ relationId: 'C1-r9', studentIds: [sid(1), sid(2)], relationType: 'prefer_together', sourceClassId: 'C1' });
    assert.equal(markSubmitted(v2, { now: T(61) }).ok, true);
    assert.equal(c.ingest(v2).code, 'ACCEPTED');
    assert.equal(c.merge().conflicts.find((x) => x.conflictKey === AB.conflictKey).status, 'open');
    // 그 사이 A·C 는 그룹 제외로 해소(A·B 결정이 무효라 모순 아님)
    assert.equal(c.resolveConflict(AC.conflictKey, { keepRelationKeys: [togAC], resolvedBy: '담당자' }).ok, true);
    // 1반이 권장을 다시 지움 → A·B 의 옛 결정(그룹 유지)이 다시 유효 → A·C 결정(그룹 제외)과 모순
    const v3 = reviseSubmission(v2, { now: T(62) });
    v3.relations = v3.relations.filter((x) => x.relationId !== 'C1-r9');
    assert.equal(markSubmitted(v3, { now: T(63) }).ok, true);
    assert.equal(c.ingest(v3).code, 'ACCEPTED');
    const m = c.merge();
    assert.deepEqual(m.conflicts.map((x) => x.status), ['inconsistent', 'inconsistent']);
    assert.deepEqual(m.resolutionIssues.map((x) => x.relationKey), [groupKey]);
    assert.equal(statusOf(c, groupKey), 'active'); // 실패 시 안전 쪽: 필수 분리 그룹을 빼지 않음
    const dash = c.dashboard();
    assert.equal(dash.readyForOneClick, false);
    assert.ok(dash.blockers.some((b) => b.code === 'INCONSISTENT_RESOLUTIONS'));
    assert.equal(c.createSnapshot().code, 'NOT_READY');
    // 담당자가 한쪽을 다시 정하면 풀림
    assert.equal(c.resolveConflict(AC.conflictKey, { keepRelationKeys: [groupKey], resolvedBy: '담당자' }).ok, true);
    assert.equal(c.dashboard().readyForOneClick, true);
  });
});

// ===========================================================================
describe('G. 편성 후 새 제출 → isStale', () => {
  it('G1 편성안 본문은 그대로, isStale=true 와 이유만 표시', () => {
    const { collector, plan, byClass } = readyCollector();
    assert.deepEqual(validatePlanShape(plan), []);
    assert.equal(collector.registerPlan(plan).ok, true);
    const confirmed = { ...deepClone(plan), planId: 'plan-final', status: 'confirmed' };
    assert.equal(collector.registerPlan(confirmed).ok, true);
    const before = deepClone(collector.getPlanStatus('plan-A').plan);
    const beforeFinal = deepClone(collector.getPlanStatus('plan-final').plan);
    assert.equal(collector.getPlanStatus('plan-A').isStale, false);
    const v2 = reviseSubmission(byClass.C2, { now: T(60) });
    v2.evaluations[0].schoolLifeGrade = v2.evaluations[0].schoolLifeGrade === 3 ? 2 : 3;
    markSubmitted(v2, { now: T(61) });
    assert.equal(collector.ingest(v2).code, 'ACCEPTED');
    const st = collector.getPlanStatus('plan-A');
    assert.equal(st.isStale, true);
    assert.deepEqual(st.staleReasons, [{ code: 'NEWER_SUBMISSION', currentClassId: 'C2', snapshotVersion: 1, latestVersion: 2 }]);
    assert.deepEqual(st.plan, before);
    assert.deepEqual(collector.getPlanStatus('plan-final').plan, beforeFinal);
    assert.equal(collector.getPlanStatus('plan-final').isStale, true);
    assert.ok(Object.isFrozen(st.plan.assignment));
    assert.throws(() => { 'use strict'; st.plan.assignment[sid(1)] = 'N9'; });
  });
  it('G2 등록되지 않은 스냅샷으로 만든 편성안은 받지 않는다', () => {
    const { collector, plan } = readyCollector();
    assert.equal(collector.registerPlan({ ...plan, snapshotId: 'snap-unknown' }).code, 'UNKNOWN_SNAPSHOT');
  });
});

// ===========================================================================
describe('H. 암호화 파일 패키지 (.classpack, PBKDF2-SHA256 600,000회 + AES-256-GCM)', () => {
  let sc, files;
  before(async () => {
    sc = scenario();
    addRelation(sc.byClass.C1, { relationType: 'must_separate', studentIds: [sid(1), sid(3)] });
    addRelation(sc.byClass.C3, { relationType: 'must_separate', studentIds: [sid(3), sid(1)] });
    submitAll(sc.drafts);
    files = [];
    for (const d of sc.drafts) files.push({ name: `${d.currentClassId}_v1.classpack`, bytes: await packClasspack(d, PW, { createdAt: T(20) }) });
  });

  it('H1 암호화 → 복호화 왕복 일치, 머리글·암호문에 학생 이름 평문 없음, 파일마다 salt/IV 다름', async () => {
    const r = await unpackClasspack(files[0].bytes, PW);
    assert.equal(r.ok, true);
    assert.deepEqual(r.payload, sc.drafts[0]);
    assert.equal(r.header.iter, DEFAULT_PBKDF2_ITERATIONS);
    const latin = new TextDecoder('latin1').decode(files[0].bytes);
    const utf = new TextDecoder('utf-8', { fatal: false }).decode(files[0].bytes);
    // 짧은 문자열은 암호문에 우연히 나올 수 있어 긴 표식만 검사
    for (const t of ['가상학생', 'stu-0001', 'schoolLifeGrade', 'currentClassId']) assert.ok(!utf.includes(t) && !latin.includes(t), `평문 노출: ${t}`);
    const again = await packClasspack(sc.drafts[0], PW, { createdAt: T(20) });
    assert.notDeepEqual(again, files[0].bytes);
    assert.notEqual((await unpackClasspack(again, PW)).header.iv, r.header.iv);
  });
  it('H2 잘못된 비밀번호는 WRONG_PASSWORD 로 거부', async () => {
    const r = await unpackClasspack(files[0].bytes, 'wrong-password-123');
    assert.equal(r.ok, false);
    assert.equal(r.code, 'WRONG_PASSWORD');
  });
  it('H3 변조·손상 감지: 본문 1바이트, 머리글 조작, 잘림, 다른 파일, 빈 파일', async () => {
    const b = files[0].bytes;
    const flip = (i) => { const x = new Uint8Array(b); x[i] ^= 0x01; return x; };
    assert.equal((await unpackClasspack(flip(b.length - 40), PW)).code, 'TAMPERED_OR_CORRUPTED'); // 암호문
    assert.equal((await unpackClasspack(flip(b.length - 1), PW)).code, 'TAMPERED_OR_CORRUPTED');  // 인증 태그
    // 머리글의 createdAt 한 글자 바꾸기 → AAD 불일치
    const hdrText = new TextDecoder().decode(b.subarray(12, 12 + ((b[10] << 8) | b[11])));
    const idx = 12 + hdrText.indexOf('2026');
    const hx = new Uint8Array(b); hx[idx] = '3'.charCodeAt(0);
    assert.equal((await unpackClasspack(hx, PW)).code, 'TAMPERED_OR_CORRUPTED');
    // 반복 횟수 내리기 공격 → 키가 달라져 거부
    const lowered = new TextEncoder().encode(hdrText.replace('"iter":600000', '"iter":600001'));
    const lw = new Uint8Array(b.length); lw.set(b.subarray(0, 12)); lw.set(lowered, 12); lw.set(b.subarray(12 + lowered.length), 12 + lowered.length);
    assert.equal((await unpackClasspack(lw, PW)).ok, false);
    assert.equal((await unpackClasspack(b.subarray(0, b.length - 20), PW)).code, 'TAMPERED_OR_CORRUPTED');
    assert.equal((await unpackClasspack(b.subarray(0, 30), PW)).code, 'CORRUPT_HEADER');
    assert.equal((await unpackClasspack(new TextEncoder().encode('PK\u0003\u0004 엑셀 파일 같은 것'), PW)).code, 'NOT_CLASSPACK');
    assert.equal((await unpackClasspack(new Uint8Array(0), PW)).code, 'NOT_CLASSPACK');
    const v = new Uint8Array(b); v[9] = 2;
    assert.equal((await unpackClasspack(v, PW)).code, 'UNSUPPORTED_FORMAT');
  });
  it('H4 약한 비밀번호는 암호화 단계에서 거부', async () => {
    await assert.rejects(packClasspack(sc.drafts[0], 'short'), (e) => e.code === 'WEAK_PASSWORD');
  });
  it('H5 여러 파일을 한꺼번에 끌어다 놓기: 실제 파일로 저장 후 폴더째 읽어 무수작업 자동 통합 (놓는 순서와 무관)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'classpack-poc-'));
    try {
      // 담임들이 서로 다른 시간에 낸 파일들 + C2 재제출(v2) + 문제 파일 3개
      for (const f of files) writeFileSync(join(dir, f.name), f.bytes);
      const v2 = reviseSubmission(sc.byClass.C2, { now: T(70) });
      v2.evaluations[1].schoolLifeGrade = -2;
      markSubmitted(v2, { now: T(71) });
      writeFileSync(join(dir, 'C2_v2.classpack'), await packClasspack(v2, PW, { createdAt: T(71) }));
      writeFileSync(join(dir, 'C4_wrongpw.classpack'), await packClasspack(sc.byClass.C4, 'another-password!', { createdAt: T(72) }));
      const broken = await packClasspack(sc.byClass.C5, PW, { createdAt: T(73) }); broken[broken.length - 5] ^= 0xff;
      writeFileSync(join(dir, 'C5_broken.classpack'), broken);
      const oldRoster = deepClone(sc.byClass.C1); oldRoster.rosterVersion = 'roster-v0';
      writeFileSync(join(dir, 'C1_oldroster.classpack'), await packClasspack(oldRoster, PW, { createdAt: T(74) }));
      const dropped = readdirSync(dir).map((name) => ({ name, bytes: new Uint8Array(readFileSync(join(dir, name))) }));
      assert.equal(dropped.length, 9);

      const results = [];
      for (const seed of [1, 2, 3]) {
        const c = new Collector(sc.project);
        const report = await importEncryptedSubmissions(c, shuffle(dropped, mulberry32(seed)), PW, { receivedAt: T(80) });
        const snap = c.createSnapshot({ createdAt: T(81) });
        results.push({ report, dash: c.dashboard(), snap });
      }
      const [r0] = results;
      const codes = Object.fromEntries(r0.report.map((x) => [x.file, x.code]));
      assert.deepEqual(codes, {
        'C1_oldroster.classpack': 'ROSTER_VERSION_MISMATCH',
        'C1_v1.classpack': 'ACCEPTED',
        'C2_v1.classpack': 'ACCEPTED',
        'C2_v2.classpack': 'ACCEPTED',
        'C3_v1.classpack': 'ACCEPTED',
        'C4_v1.classpack': 'ACCEPTED',
        'C4_wrongpw.classpack': 'WRONG_PASSWORD',
        'C5_broken.classpack': 'TAMPERED_OR_CORRUPTED',
        'C5_v1.classpack': 'ACCEPTED',
      });
      assert.equal(r0.dash.readyForOneClick, true);
      assert.equal(r0.dash.classes.find((x) => x.currentClassId === 'C2').submissionVersion, 2);
      assert.equal(r0.snap.ok, true);
      for (const r of results.slice(1)) {
        assert.deepEqual(r.report, r0.report);
        assert.equal(r.snap.snapshot.contentHash, r0.snap.snapshot.contentHash);
        assert.deepEqual(r.dash, r0.dash);
      }
      assert.equal(r0.snap.snapshot.relations.length, 1);
      assert.equal(r0.snap.snapshot.relations[0].sources.length, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('H6 담당자 → 담임 배포 패키지도 같은 형식으로 암호화해 전달 가능', async () => {
    const pkgBytes = await packClasspack(sc.pkgs[2], PW, { createdAt: T(10) });
    const r = await unpackClasspack(pkgBytes, PW);
    assert.equal(r.header.payloadType, 'ClassDistributionPackage');
    assert.deepEqual(r.payload, sc.pkgs[2]);
  });
});

// ===========================================================================
// 협의회 동기화 시험 장치: 호스트 → 참여자 메시지는 받은편지함에 쌓아 두고 시험이 전달 순서를 정한다.
function rig(hostState, { clients = 2, persist = false, logWindow = 50 } = {}) {
  let clock = 1_000_000;
  const now = () => clock;
  const inbox = new Map();
  const wire = [];
  const host = new HostSession({ hostState, now, logWindow, send: (to, raw) => { wire.push({ to, raw }); if (!inbox.has(to)) inbox.set(to, []); inbox.get(to).push(raw); } });
  const storages = {};
  const purged = {};
  const mk = (id) => {
    const store = new Map();
    storages[id] = store;
    return new ParticipantClient({
      clientId: id, now, persist,
      storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
      send: (raw) => host.receive(id, raw),
      onPurge: () => { purged[id] = true; },
    });
  };
  const cs = Object.fromEntries(Array.from({ length: clients }, (_, i) => [`T${i + 1}`, mk(`T${i + 1}`)]));
  const take = (id) => { const a = inbox.get(id) ?? []; inbox.set(id, []); return a; };
  const deliver = (id) => { let n = 0; while ((inbox.get(id) ?? []).length) { for (const raw of take(id)) { if (cs[id].connected) cs[id].receive(raw); n++; } } return n; };
  const deliverAll = () => { let moved; do { moved = 0; for (const id of Object.keys(cs)) moved += deliver(id); } while (moved); };
  const joinAndApprove = (id) => { cs[id].join(host.sessionId, host.joinCode, `${id} 선생님`); deliver(id); host.approve(id); deliver(id); };
  return { host, cs, inbox, wire, take, deliver, deliverAll, joinAndApprove, storages, purged, advance: (ms) => { clock += ms; }, mk };
}
function differentClassPair(host, rand) {
  const ids = Object.keys(host.state.plan.assignment);
  for (;;) {
    const a = ids[Math.floor(rand() * ids.length)], b = ids[Math.floor(rand() * ids.length)];
    if (host.state.plan.assignment[a] !== host.state.plan.assignment[b]) return [a, b];
  }
}
/** 필수 조건을 지키는 교환이 나올 때까지 시도(무작위 교환이 필수 조건에 걸리면 호스트가 거부하므로). */
function doSwap(host, rand) {
  for (let i = 0; i < 1000; i++) { const r = host.applySwap(...differentClassPair(host, rand)); if (r.ok) return r; }
  throw new Error('유효한 교환을 찾지 못함');
}
function assertConverged(host, client) {
  const expect = participantSnapshot(host.state);
  assert.equal(client.version, host.version);
  assert.deepEqual(client.view.assignment, expect.assignment);
  assert.deepEqual(client.view.classStats, expect.classStats);
  assert.deepEqual(client.view.constraintSummary, expect.constraintSummary);
  assert.deepEqual(client.view.assignment, host.state.plan.assignment);
}

describe('I. 협의회 동기화·권한', () => {
  let base;
  before(() => { base = readyCollector(); });

  it('I1 승인 전 대기 중인 참여자는 학생 자료를 0건 받는다', () => {
    const r = rig(base.hostState);
    r.cs.T1.join(r.host.sessionId, r.host.joinCode, '김교사');
    const msgs = r.take('T1').map((x) => JSON.parse(x));
    assert.deepEqual(msgs.map((m) => m.type), [MSG.JOIN_PENDING]);
    assert.deepEqual(Object.keys(msgs[0]).sort(), ['sessionId', 'type']);
    r.cs.T1.receive(JSON.stringify(msgs[0]));
    assert.equal(r.cs.T1.status, 'pending');
    assert.equal(r.cs.T1.view, null);
    // 대기 중 스냅샷 요청·위조 토큰 → 거부
    r.host.receive('T1', JSON.stringify({ sessionId: r.host.sessionId, type: MSG.RESYNC_REQUEST, token: 'guess', haveVersion: -1 }));
    assert.deepEqual(r.take('T1').map((x) => JSON.parse(x).code), ['UNAUTHORIZED']);
    // 다른 참여자의 swap 이 일어나도 대기자에게는 아무 것도 안 감
    r.joinAndApprove('T2');
    doSwap(r.host, mulberry32(1));
    assert.equal(r.take('T1').length, 0);
    assert.ok(r.host.pendingClients().some((p) => p.clientId === 'T1' && p.displayName === '김교사'));
  });
  it('I2 참여 코드 오류·만료·세션 ID 오류는 거부, 실패 5회면 코드 자동 교체', () => {
    const r = rig(base.hostState);
    const code = r.host.joinCode;
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
    assert.ok(r.host.sessionId.length >= 22); // 128비트
    r.cs.T1.join('wrong-session-id', code);
    assert.equal(JSON.parse(r.take('T1')[0]).code, 'UNKNOWN_SESSION');
    for (let i = 0; i < 5; i++) { r.cs.T1.join(r.host.sessionId, 'AAAAAA'); }
    assert.deepEqual(r.take('T1').map((x) => JSON.parse(x).code), Array(5).fill('WRONG_CODE'));
    assert.notEqual(r.host.joinCode, code, '5회 실패 후 코드가 바뀌어야 함');
    r.cs.T2.join(r.host.sessionId, code); // 옛 코드
    assert.equal(JSON.parse(r.take('T2')[0]).code, 'WRONG_CODE');
    r.advance(10 * 60 * 1000 + 1);
    r.cs.T2.join(r.host.sessionId, r.host.joinCode);
    assert.equal(JSON.parse(r.take('T2')[0]).code, 'CODE_EXPIRED');
    assert.equal(r.host.approvedClients().length, 0);
  });
  it('I3 호스트 승인 → 초기 스냅샷 수신, 호스트 참여자 화면 자료와 100% 일치, 거절 시 자료 없음', () => {
    const r = rig(base.hostState, { clients: 3 });
    r.joinAndApprove('T1');
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.status, 'synced');
    r.cs.T3.join(r.host.sessionId, r.host.joinCode);
    r.deliver('T3');
    r.host.deny('T3');
    r.deliver('T3');
    assert.equal(r.cs.T3.status, 'rejected');
    assert.equal(r.cs.T3.view, null);
  });
  it('I4 참여자가 SWAP 명령을 직접 전송(클라이언트 API 우회)하면 호스트가 FORBIDDEN_READ_ONLY 로 거부', () => {
    const r = rig(base.hostState);
    r.joinAndApprove('T1');
    const before = deepClone(r.host.state.plan);
    assert.equal(r.cs.T1.requestSwap(sid(1), sid(2)).code, 'FORBIDDEN_READ_ONLY'); // 화면 단 차단
    const [a, b] = differentClassPair(r.host, mulberry32(2));
    r.host.receive('T1', JSON.stringify({ sessionId: r.host.sessionId, type: MSG.COMMAND, token: r.cs.T1.token, command: 'SWAP', studentIds: [a, b] }));
    const reply = r.take('T1').map((x) => JSON.parse(x));
    assert.equal(reply[0].type, MSG.COMMAND_REJECTED);
    assert.equal(reply[0].code, 'FORBIDDEN_READ_ONLY');
    assert.deepEqual(r.host.state.plan, before);
    // 토큰을 훔쳐 다른 연결에서 쓰면 UNAUTHORIZED
    r.host.receive('EVIL', JSON.stringify({ sessionId: r.host.sessionId, type: MSG.COMMAND, token: r.cs.T1.token, command: 'SWAP', studentIds: [a, b] }));
    assert.equal(JSON.parse(r.take('EVIL')[0]).code, 'UNAUTHORIZED');
    assert.deepEqual(r.host.state.plan, before);
    assert.ok(r.host.audit.some((e) => e.event === 'COMMAND_REJECTED' && e.code === 'FORBIDDEN_READ_ONLY'));
  });
  it('I5 호스트 맞교환 → 모든 참여자 화면 일치, 필수 조건 위반 교환은 확정 차단', () => {
    const r = rig(base.hostState, { clients: 3 });
    for (const id of ['T1', 'T2', 'T3']) r.joinAndApprove(id);
    const rand = mulberry32(5);
    for (let i = 0; i < 10; i++) doSwap(r.host, rand);
    r.deliverAll();
    for (const c of Object.values(r.cs)) assertConverged(r.host, c);
    // 필수 분리 stu-0001 / stu-0003 을 같은 반으로 만드는 교환
    const asg = r.host.state.plan.assignment;
    const mate = Object.keys(asg).find((id) => asg[id] === asg[sid(3)] && id !== sid(3) && ![sid(1), sid(2), sid(4)].includes(id));
    const v = r.host.version;
    const res = r.host.applySwap(sid(1), mate);
    assert.equal(res.ok, false);
    assert.equal(res.code, 'MUST_CONSTRAINT_VIOLATION');
    assert.equal(r.host.version, v);
    assert.equal(r.take('T1').length, 0);
  });
  it('I6 순서 뒤바뀜: v3 가 v2 보다 먼저 와도 보관했다가 v2 도착 시 차례로 적용(재동기화 없이)', () => {
    const r = rig(base.hostState);
    r.joinAndApprove('T1');
    const rand = mulberry32(6);
    doSwap(r.host, rand); // v1
    r.deliver('T1');
    doSwap(r.host, rand); // v2
    doSwap(r.host, rand); // v3
    const [m2, m3] = r.take('T1');
    r.cs.T1.receive(m3);
    assert.equal(r.cs.T1.version, 1);
    assert.equal(r.cs.T1.buffer.size, 1);
    r.cs.T1.receive(m2);
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.stats.resyncRequests, 0);
    assert.equal(r.cs.T1.buffer.size, 0);
  });
  it('I7 누락: v2 유실 후 v3 도착 → 기다림 시간 초과 시 자동 스냅샷 재동기화, 마지막 변경 유실은 하트비트로 발견', () => {
    const r = rig(base.hostState);
    r.joinAndApprove('T1');
    const rand = mulberry32(7);
    doSwap(r.host, rand); // v1
    r.deliver('T1');
    doSwap(r.host, rand); // v2 (유실)
    doSwap(r.host, rand); // v3
    const [, m3] = r.take('T1');
    r.cs.T1.receive(m3);
    r.cs.T1.tick();
    assert.equal(r.cs.T1.stats.resyncRequests, 0, '시간 초과 전에는 기다림');
    r.advance(1500);
    r.cs.T1.tick();
    assert.equal(r.cs.T1.stats.resyncRequests, 1);
    r.deliver('T1');
    assertConverged(r.host, r.cs.T1);
    // 꼬리 유실: v4 유실, 이후 아무 변경 없음 → 하트비트가 알려 줌
    doSwap(r.host, rand);
    r.take('T1');
    r.host.heartbeat();
    r.deliver('T1');
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.stats.resyncRequests, 2);
  });
  it('I8 중복 수신과 오래된 스냅샷은 무시', () => {
    const r = rig(base.hostState);
    r.joinAndApprove('T1');
    const rand = mulberry32(8);
    doSwap(r.host, rand);
    const [m1] = r.take('T1');
    r.cs.T1.receive(m1); r.cs.T1.receive(m1); r.cs.T1.receive(m1);
    assert.equal(r.cs.T1.stats.duplicates, 2);
    const staleSnap = JSON.stringify({ sessionId: r.host.sessionId, type: MSG.SNAPSHOT, version: 0, stateHash: 'x', view: participantSnapshot(base.hostState) });
    r.cs.T1.receive(staleSnap);
    assert.equal(r.cs.T1.stats.staleSnapshotsIgnored, 1);
    assertConverged(r.host, r.cs.T1);
  });
  it('I9 늦은 접속: 교환 7회 후 들어온 교사도 최신 버전 스냅샷으로 시작', () => {
    const r = rig(base.hostState);
    r.joinAndApprove('T1');
    const rand = mulberry32(9);
    for (let i = 0; i < 7; i++) doSwap(r.host, rand);
    r.joinAndApprove('T2');
    r.deliverAll();
    assert.equal(r.cs.T2.version, 7);
    assertConverged(r.host, r.cs.T1);
    assertConverged(r.host, r.cs.T2);
  });
  it('I10 일시 끊김 후 재접속: 짧은 끊김은 빠진 변경분 묶음, 긴 끊김은 전체 스냅샷으로 복구', () => {
    const r = rig(base.hostState, { logWindow: 5 });
    r.joinAndApprove('T1');
    const rand = mulberry32(10);
    r.cs.T1.disconnect();
    assert.equal(r.cs.T1.display().isLive, false);
    for (let i = 0; i < 3; i++) doSwap(r.host, rand);
    r.deliver('T1'); // 끊겨서 못 받음
    assert.equal(r.cs.T1.version, 0);
    assert.equal(r.cs.T1.display().lastSyncAt !== null, true); // 마지막 동기화 시각 표시
    r.cs.T1.reconnect();
    assert.equal(r.cs.T1.display().isLive, false, '재접속 응답을 확인하기 전에는 실시간 아님');
    assert.equal(r.cs.T1.status, 'resyncing');
    const batch = r.inbox.get('T1').map((x) => JSON.parse(x).type);
    assert.deepEqual(batch, [MSG.DELTA_BATCH]);
    r.deliver('T1');
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.display().isLive, true);
    r.cs.T1.disconnect();
    for (let i = 0; i < 12; i++) doSwap(r.host, rand); // 보관 범위(5) 초과
    r.deliver('T1');
    r.cs.T1.reconnect();
    assert.equal(r.cs.T1.display().isLive, false);
    assert.deepEqual(r.inbox.get('T1').map((x) => JSON.parse(x).type), [MSG.SNAPSHOT]);
    r.deliver('T1');
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.display().isLive, true);
  });
  it('I11 혼돈 시험: 참여자 4명, 교환 60회, 무작위 유실 20%·중복 10%·순서 뒤섞기 → 최종 버전·상태 100% 일치', () => {
    const r = rig(base.hostState, { clients: 4, logWindow: 20 });
    for (const id of Object.keys(r.cs)) r.joinAndApprove(id);
    const rand = mulberry32(11);
    let swaps = 0;
    for (let step = 0; step < 60; step++) {
      if (doSwap(r.host, rand).ok) swaps++;
      if (step % 7 === 0) r.host.heartbeat();
      for (const id of Object.keys(r.cs)) {
        let msgs = r.take(id).filter(() => rand() >= 0.2);
        msgs = msgs.flatMap((m) => (rand() < 0.1 ? [m, m] : [m]));
        for (const m of shuffle(msgs, rand)) r.cs[id].receive(m);
      }
      r.advance(400);
      for (const c of Object.values(r.cs)) c.tick();
    }
    // 네트워크 안정화 후
    for (let k = 0; k < 5; k++) { r.host.heartbeat(); r.deliverAll(); r.advance(2000); for (const c of Object.values(r.cs)) c.tick(); r.deliverAll(); }
    assert.ok(swaps > 40);
    for (const c of Object.values(r.cs)) { assertConverged(r.host, c); assert.equal(c.display().isLive, true); }
    const totalResync = Object.values(r.cs).reduce((a, c) => a + c.stats.resyncRequests, 0);
    assert.ok(totalResync > 0, '유실이 있었으므로 재동기화가 일어나야 함');
  });
  it('I12 호스트 세션 종료 → 참여자 메모리·임시 저장 정리 콜백, 이후 재접속·재참여 모두 차단', () => {
    const r = rig(base.hostState, { clients: 2, persist: true });
    r.joinAndApprove('T1'); r.joinAndApprove('T2');
    doSwap(r.host, mulberry32(12));
    r.deliverAll();
    assert.ok(r.storages.T1.size > 0, '종료 전에는 임시 저장에 화면 자료가 있음');
    const oldToken = r.cs.T1.token;
    const code = r.host.joinCode;
    r.host.end();
    r.deliverAll();
    for (const id of ['T1', 'T2']) {
      assert.equal(r.purged[id], true);
      assert.equal(r.cs[id].status, 'ended');
      assert.equal(r.cs[id].view, null);
      assert.equal(r.cs[id].token, null);
      assert.equal(r.cs[id].buffer.size, 0);
      assert.equal(r.storages[id].size, 0);
      assert.equal(r.cs[id].display().view, null);
    }
    // 옛 토큰으로 재동기화, 옛 코드로 재참여 → 모두 SESSION_ENDED, 호스트는 더 이상 자료를 보내지 않음
    r.host.receive('T1', JSON.stringify({ sessionId: r.host.sessionId, type: MSG.RESYNC_REQUEST, token: oldToken, haveVersion: 0 }));
    r.host.receive('T9', JSON.stringify({ sessionId: r.host.sessionId, type: MSG.JOIN_REQUEST, joinCode: code }));
    assert.deepEqual(r.take('T1').map((x) => JSON.parse(x).type), [MSG.SESSION_ENDED]);
    assert.deepEqual(r.take('T9').map((x) => JSON.parse(x).type), [MSG.SESSION_ENDED]);
    assert.equal(r.host.applySwap(sid(1), sid(2)).code, 'SESSION_ENDED');
    assert.equal(r.host.joinCode, null);
    // 종료 뒤 늦게 도착한 변경분은 참여자가 버린다
    r.cs.T2.receive(JSON.stringify({ sessionId: r.host.sessionId, type: MSG.SNAPSHOT, version: 99, view: participantSnapshot(base.hostState) }));
    assert.equal(r.cs.T2.view, null);
    assert.equal(r.cs.T2.stats.ignoredAfterEnd, 1);
  });
  it('I13 참여자에게 실제로 나간 모든 메시지(전송선 기록)에 개별 등급·성적·관계·사유가 0건', () => {
    const r = rig(base.hostState, { clients: 3, logWindow: 3 });
    for (const id of Object.keys(r.cs)) r.joinAndApprove(id);
    const rand = mulberry32(13);
    for (let i = 0; i < 10; i++) doSwap(r.host, rand);
    r.deliverAll();
    r.cs.T1.disconnect(); for (let i = 0; i < 6; i++) doSwap(r.host, rand); r.deliver('T1'); r.cs.T1.reconnect(); r.deliverAll(); // 긴 끊김 → SNAPSHOT
    r.cs.T2.disconnect(); doSwap(r.host, rand); r.deliver('T2'); r.cs.T2.reconnect(); r.deliverAll(); // 짧은 끊김 → DELTA_BATCH
    r.host.heartbeat(); r.host.end();
    r.deliverAll();
    const types = new Set();
    for (const { raw } of r.wire) {
      const m = JSON.parse(raw);
      types.add(m.type);
      const res = scanForLeaks(m, 'participant', { extraAllowedKeys: WIRE_ENVELOPE_KEYS, sentinels: [SENTINEL_REASON, SENTINEL_SCORE] });
      assert.equal(res.ok, true, `${m.type}: ${JSON.stringify(res.violations.slice(0, 3))}`);
    }
    for (const t of [MSG.JOIN_PENDING, MSG.WELCOME, MSG.DELTA, MSG.DELTA_BATCH, MSG.SNAPSHOT, MSG.HEARTBEAT, MSG.SESSION_ENDED]) assert.ok(types.has(t), `${t} 메시지가 검사에 포함되어야 함`);
  });
  it('I14 [결함2] 승인 뒤 늦게·중복으로 온 WELCOME·JOIN_PENDING·JOIN_REJECTED 는 버전·상태·토큰을 되돌리지 못한다', () => {
    const r = rig(base.hostState);
    r.joinAndApprove('T1');
    const rawOf = (type) => r.wire.find((w) => w.to === 'T1' && JSON.parse(w.raw).type === type).raw;
    const oldWelcome = rawOf(MSG.WELCOME); // v0 시점의 진짜 WELCOME
    const oldPending = rawOf(MSG.JOIN_PENDING);
    const rand = mulberry32(14);
    doSwap(r.host, rand); doSwap(r.host, rand);
    r.deliver('T1');
    assertConverged(r.host, r.cs.T1); // v2
    const token = r.cs.T1.token;
    r.cs.T1.receive(oldWelcome);
    r.cs.T1.receive(oldPending);
    r.cs.T1.receive(JSON.stringify({ sessionId: r.host.sessionId, type: MSG.JOIN_REJECTED, code: 'ALREADY_JOINED' }));
    assert.equal(r.cs.T1.version, 2);
    assert.equal(r.cs.T1.status, 'synced');
    assert.equal(r.cs.T1.token, token);
    assert.equal(r.cs.T1.stats.ignoredControl, 3);
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.display().isLive, true);
    // 실제 호스트의 ALREADY_JOINED 응답(이미 승인된 연결이 참여 요청을 다시 보냄)도 상태를 바꾸지 못한다
    r.host.receive('T1', JSON.stringify({ sessionId: r.host.sessionId, type: MSG.JOIN_REQUEST, joinCode: r.host.joinCode }));
    r.deliver('T1');
    assert.equal(r.cs.T1.status, 'synced');
    assert.equal(r.cs.T1.lastError, 'ALREADY_JOINED');
    // 승인 전(대기 중) 참여자에게 온 SNAPSHOT 은 토큰이 없으므로 무시
    r.cs.T2.join(r.host.sessionId, r.host.joinCode);
    r.deliver('T2');
    r.cs.T2.receive(JSON.stringify({ sessionId: r.host.sessionId, type: MSG.SNAPSHOT, version: r.host.version, stateHash: r.host.stateHash, view: participantSnapshot(r.host.state) }));
    assert.equal(r.cs.T2.view, null);
    assert.equal(r.cs.T2.status, 'pending');
  });
  it('I15 [결함2·3] 검수 재현 순서(합성 메시지 직접 전달): 재접속 대기·지문 불일치·늦은 WELCOME·늦은 JOIN_PENDING', () => {
    const sent = [];
    const a = new ParticipantClient({ clientId: 'test', send: (raw) => sent.push(JSON.parse(raw)) });
    a.join('s', 'test');
    const snap = (version, asg = {}) => ({ sessionId: 's', version, view: { assignment: asg }, stateHash: assignmentHash(version, asg) });
    a.receive({ ...snap(1), type: MSG.WELCOME, token: 'fake' });
    assert.equal(a.display().isLive, true);
    a.disconnect(); a.reconnect();
    assert.equal(a.display().isLive, false, '재접속 응답 전');
    a.receive({ ...snap(2), type: MSG.SNAPSHOT, stateHash: 'bad' });
    assert.deepEqual([a.display().isLive, a.version, a.stats.hashMismatches], [false, 1, 1]);
    assert.equal(sent.at(-1).haveVersion, -1, '지문 불일치 → 전체 스냅샷 요청');
    a.receive({ ...snap(1), type: MSG.WELCOME, token: 'fake2' });
    assert.equal(a.version, 1);
    assert.equal(a.token, 'fake');
    a.receive({ type: MSG.JOIN_PENDING, sessionId: 's' });
    assert.equal(a.status, 'resyncing');
    // 변형: 정상 v2 를 받은 뒤 늦은 v1 WELCOME 이 와도 v2 유지
    // (2차 수정) 요청 번호가 없는 스냅샷은 자료만 반영하고 최신 확인 근거로 쓰지 않는다 → 지금 요청의 번호를 단 응답이어야 실시간
    a.receive({ ...snap(2, { x: 'N1' }), type: MSG.SNAPSHOT });
    assert.deepEqual([a.version, a.status, a.display().isLive], [2, 'resyncing', false]);
    a.receive({ ...snap(2, { x: 'N1' }), type: MSG.SNAPSHOT, reqId: sent.at(-1).reqId });
    assert.deepEqual([a.version, a.status, a.display().isLive], [2, 'synced', true]);
    a.receive({ ...snap(1), type: MSG.WELCOME, token: 'fake3' });
    a.receive({ type: MSG.JOIN_PENDING, sessionId: 's' });
    assert.deepEqual([a.version, a.status, a.token, a.view.assignment], [2, 'synced', 'fake', { x: 'N1' }]);
  });
  it('I16 [결함3] 재접속 응답이 유실되면 실시간 표시를 보류한 채 시간 초과 후 다시 요청하고, 응답이 확인되면 실시간', () => {
    const r = rig(base.hostState, { persist: true });
    r.joinAndApprove('T1');
    const rand = mulberry32(16);
    r.cs.T1.disconnect();
    doSwap(r.host, rand);
    r.deliver('T1'); // 끊겨서 못 받음
    const stored = r.storages.T1.get('classAssign.meeting');
    r.cs.T1.reconnect();
    r.take('T1'); // 재접속 응답 유실
    assert.equal(r.cs.T1.display().isLive, false);
    r.cs.T1.tick();
    assert.equal(r.cs.T1.stats.resyncRequests, 1, '시간 초과 전에는 기다림');
    r.advance(1500);
    r.cs.T1.tick();
    assert.equal(r.cs.T1.stats.resyncRequests, 2);
    assert.equal(r.cs.T1.display().isLive, false);
    assert.equal(r.storages.T1.get('classAssign.meeting'), stored, '검증 전에는 임시 저장도 그대로');
    r.deliver('T1');
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.display().isLive, true);
    assert.equal(JSON.parse(r.storages.T1.get('classAssign.meeting')).version, r.host.version);
    // 끊김 동안 변경이 없었으면 HEARTBEAT 응답(같은 버전·같은 지문)으로 확인
    r.cs.T1.disconnect(); r.cs.T1.reconnect();
    assert.equal(r.cs.T1.display().isLive, false);
    assert.deepEqual(r.inbox.get('T1').map((x) => JSON.parse(x).type), [MSG.HEARTBEAT]);
    r.deliver('T1');
    assert.equal(r.cs.T1.display().isLive, true);
  });
  it('I17 [결함3] 상태 지문이 틀린 SNAPSHOT·DELTA·HEARTBEAT 는 화면·저장에 반영하지 않고 전체 재동기화로 복구, 계속 틀리면 자동 재요청을 멈춘다', () => {
    const r = rig(base.hostState, { persist: true });
    r.joinAndApprove('T1');
    const rand = mulberry32(17);
    doSwap(r.host, rand);
    r.deliver('T1'); // v1
    const keyS = 'classAssign.meeting';
    const before = { version: r.cs.T1.version, view: deepClone(r.cs.T1.view), stored: r.storages.T1.get(keyS) };
    // (1) 변조된 변경분: 내용은 바꾸고 지문은 그대로
    doSwap(r.host, rand);
    const [d2] = r.take('T1');
    const bad = JSON.parse(d2);
    const [sa] = Object.keys(bad.changes.assignment);
    bad.changes.assignment[sa] = Object.values(r.host.state.plan.assignment).find((cl) => cl !== bad.changes.assignment[sa]);
    r.cs.T1.receive(JSON.stringify(bad));
    assert.equal(r.cs.T1.version, before.version);
    assert.deepEqual(r.cs.T1.view, before.view);
    assert.equal(r.storages.T1.get(keyS), before.stored);
    assert.equal(r.cs.T1.display().isLive, false);
    assert.equal(r.cs.T1.stats.hashMismatches, 1);
    assert.deepEqual(r.inbox.get('T1').map((x) => JSON.parse(x).type), [MSG.SNAPSHOT], '버전 번호를 믿지 않고 전체 스냅샷 요청');
    r.deliver('T1');
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.display().isLive, true);
    // (2) 같은 버전인데 지문이 다른 하트비트 → 실시간 해제 → 전체 스냅샷으로 확인
    r.cs.T1.receive(JSON.stringify({ sessionId: r.host.sessionId, type: MSG.HEARTBEAT, version: r.host.version, stateHash: 'bad' }));
    assert.equal(r.cs.T1.display().isLive, false);
    r.deliver('T1');
    assert.equal(r.cs.T1.display().isLive, true);
    // (3) 계속 틀린 스냅샷만 오는 경우: 3번까지만 즉시 재요청(무한 왕복 방지), 이후 tick 의 느린 재시도
    const sent = [];
    const p = new ParticipantClient({ clientId: 'p', send: (raw) => sent.push(JSON.parse(raw)), now: () => 0 });
    p.join('s', 'x');
    p.receive({ sessionId: 's', type: MSG.WELCOME, token: 't', version: 1, view: { assignment: {} }, stateHash: assignmentHash(1, {}) });
    for (let i = 0; i < 6; i++) p.receive({ sessionId: 's', type: MSG.SNAPSHOT, version: 2, view: { assignment: { a: 'X' } }, stateHash: 'bad' });
    assert.equal(p.stats.hashMismatches, 6);
    assert.equal(p.stats.resyncRequests, 3);
    assert.deepEqual([p.version, p.display().isLive, p.lastError], [1, false, 'STATE_HASH_MISMATCH']);
    // 첫 WELCOME 의 지문이 틀리면 화면 자료를 올리지 않는다
    const q = new ParticipantClient({ clientId: 'q', send: () => {} });
    q.join('s', 'x');
    q.receive({ sessionId: 's', type: MSG.WELCOME, token: 't', version: 1, view: { assignment: { a: 'X' } }, stateHash: 'bad' });
    assert.deepEqual([q.view, q.status, q.display().isLive], [null, 'resyncing', false]);
  });
  it('I18 [결함3] 빈 DELTA_BATCH·이미 받은 변경분만 든 오래된 묶음으로는 재동기화 확인(실시간)이 되지 않는다', () => {
    const r = rig(base.hostState);
    r.joinAndApprove('T1');
    const rand = mulberry32(18);
    doSwap(r.host, rand); doSwap(r.host, rand);
    r.deliver('T1'); // v2
    const oldDeltas = r.wire.filter((w) => w.to === 'T1' && JSON.parse(w.raw).type === MSG.DELTA).map((w) => JSON.parse(w.raw));
    r.cs.T1.disconnect(); r.cs.T1.reconnect();
    r.take('T1'); // 진짜 응답은 유실
    r.cs.T1.receive(JSON.stringify({ sessionId: r.host.sessionId, type: MSG.DELTA_BATCH, deltas: [] }));
    assert.equal(r.cs.T1.display().isLive, false, '빈 묶음');
    r.cs.T1.receive(JSON.stringify({ sessionId: r.host.sessionId, type: MSG.DELTA_BATCH, deltas: oldDeltas.slice(0, 1) }));
    assert.equal(r.cs.T1.display().isLive, false, '이미 받은 v1 만 든 묶음');
    r.cs.T1.receive(JSON.stringify({ sessionId: r.host.sessionId, type: MSG.DELTA_BATCH, deltas: [{ ...oldDeltas[1], stateHash: 'bad' }] }));
    assert.equal(r.cs.T1.display().isLive, false, '마지막 변경분 지문이 다른 묶음');
    assert.equal(r.cs.T1.status, 'resyncing');
    r.advance(1500); r.cs.T1.tick(); r.deliver('T1'); // 다시 요청 → 같은 버전·같은 지문 HEARTBEAT
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.display().isLive, true);
    // 위조된 큰 버전 하트비트로 생긴 "뒤처짐"은 검증된 스냅샷을 받으면 풀린다
    r.cs.T1.receive(JSON.stringify({ sessionId: r.host.sessionId, type: MSG.HEARTBEAT, version: 9999, stateHash: 'x' }));
    assert.equal(r.cs.T1.display().isLive, false);
    r.host.receive('T1', JSON.stringify({ sessionId: r.host.sessionId, type: MSG.RESYNC_REQUEST, token: r.cs.T1.token, haveVersion: -1 }));
    r.deliverAll();
    assert.equal(r.cs.T1.display().isLive, true);
  });
  // ---- 2차 교차 검수(Neon) 결함 1·2 회귀 시험: 늦은·중복 메시지로 '실시간'이 잘못 켜지지 않는다 ----
  it('I19 [Neon 결함1] v3 하트비트로 더 새 버전을 안 뒤 늦은 v2 SNAPSHOT 이 와도 알려진 버전을 낮추지 않고, 실시간 아님 + tick 재요청', () => {
    const r = rig(base.hostState);
    r.joinAndApprove('T1');
    const rand = mulberry32(19);
    doSwap(r.host, rand); doSwap(r.host, rand);
    r.deliver('T1'); // v2, 실시간
    assertConverged(r.host, r.cs.T1);
    // 전체 재동기화 요청 → 호스트의 v2 SNAPSHOT 응답이 네트워크에서 늦어진다고 가정(잡아 둠)
    r.cs.T1.requestResync({ full: true });
    const [lateSnap] = r.take('T1');
    assert.equal(JSON.parse(lateSnap).type, MSG.SNAPSHOT);
    assert.equal(JSON.parse(lateSnap).version, 2);
    // 호스트가 v3 로 진행. DELTA 는 유실, HEARTBEAT(v3) 만 도착
    doSwap(r.host, rand);
    r.take('T1');
    r.host.heartbeat();
    const hb = r.take('T1');
    r.cs.T1.receive(hb[0]);
    assert.deepEqual([r.cs.T1.knownHostVersion, r.cs.T1.version, r.cs.T1.display().isLive], [3, 2, false]);
    const afterHb = r.take('T1'); // 하트비트가 일으킨 재요청의 응답(이것도 늦어진다고 가정해 버림)
    assert.ok(afterHb.length >= 1);
    // 늦은 v2 SNAPSHOT 도착 — 검수 재현: 수정 전에는 'late v2 2 2 true 0'
    r.cs.T1.receive(lateSnap);
    const reqBefore = r.cs.T1.stats.resyncRequests;
    assert.equal(r.cs.T1.version, 2);
    assert.equal(r.cs.T1.knownHostVersion, 3, '알려진 상위 버전을 보존');
    assert.equal(r.cs.T1.display().isLive, false, '구버전 v2 를 실시간으로 표시하지 않음');
    assert.equal(r.cs.T1.status, 'resyncing');
    r.advance(3000); r.cs.T1.tick();
    assert.ok(r.cs.T1.stats.resyncRequests > reqBefore, '3초 뒤 tick 이 재동기화를 다시 요청');
    r.deliver('T1');
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.display().isLive, true);
  });
  it('I20 [Neon 결함2] 재접속(v2 요청) 직후 이미 적용한 같은 버전 v2 DELTA_BATCH 가 중복 도착해도 실시간으로 확인하지 않는다', () => {
    const r = rig(base.hostState);
    r.joinAndApprove('T1');
    const rand = mulberry32(20);
    doSwap(r.host, rand); doSwap(r.host, rand);
    r.deliver('T1'); // v2
    const v2 = r.wire.filter((w) => w.to === 'T1' && JSON.parse(w.raw).type === MSG.DELTA).map((w) => JSON.parse(w.raw)).find((d) => d.version === 2);
    r.cs.T1.disconnect(); r.cs.T1.reconnect(); // haveVersion=2 요청
    const reqId = r.cs.T1.pendingResync?.reqId;
    r.take('T1'); // 진짜 응답 유실
    // 검수 재현 1: 요청 번호 없는 중복 묶음 — 수정 전에는 'duplicate 2 1 true'
    r.cs.T1.receive(JSON.stringify({ sessionId: r.host.sessionId, type: MSG.DELTA_BATCH, deltas: [v2] }));
    assert.deepEqual([r.cs.T1.version, r.cs.T1.stats.duplicates, r.cs.T1.display().isLive], [2, 1, false]);
    assert.equal(r.cs.T1.pendingResync.haveVersion, 2, '재접속 요청 당시 버전 기록');
    // 검수 재현 2: 지금 요청 번호를 달고 와도 요청 당시 버전(2)보다 진전이 없으면 정상 응답이 아니다
    r.cs.T1.receive(JSON.stringify({ sessionId: r.host.sessionId, type: MSG.DELTA_BATCH, deltas: [v2], reqId }));
    assert.equal(r.cs.T1.display().isLive, false, '같은 버전 정상 지문 중복 묶음');
    assert.equal(r.cs.T1.status, 'resyncing');
    // 그사이 호스트가 v3 로 진행했어도, 다시 요청하면 진짜 응답으로 따라잡는다
    doSwap(r.host, rand); r.take('T1');
    const reqBefore = r.cs.T1.stats.resyncRequests;
    r.advance(1500); r.cs.T1.tick();
    assert.ok(r.cs.T1.stats.resyncRequests > reqBefore);
    r.deliver('T1');
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.display().isLive, true);
  });
  it('I21 [Neon 결함1·2 같은 유형] 늦은·중복 HEARTBEAT·SNAPSHOT·옛 요청의 응답으로도 실시간이 켜지지 않는다', () => {
    const r = rig(base.hostState);
    r.joinAndApprove('T1');
    const rand = mulberry32(21);
    doSwap(r.host, rand); doSwap(r.host, rand);
    r.deliver('T1'); // v2
    r.host.heartbeat();
    const oldHb = r.take('T1')[0]; // v2 방송 하트비트(요청 번호 없음)
    r.cs.T1.requestResync({ full: true });
    const oldResp = r.take('T1')[0]; // v2 SNAPSHOT, 옛 요청 번호
    // (1) 재접속 직후 끊기기 전의 방송 하트비트(같은 버전·같은 지문)가 늦게 도착 → 확인 근거 아님
    r.cs.T1.disconnect(); r.cs.T1.reconnect(); r.take('T1');
    r.cs.T1.receive(oldHb);
    assert.equal(r.cs.T1.display().isLive, false, '늦은 방송 하트비트');
    // (2) 끊기기 전 요청의 응답(옛 요청 번호)이 늦게 도착 → 자료는 같아도 확인 근거 아님
    r.cs.T1.receive(oldResp);
    assert.equal(r.cs.T1.display().isLive, false, '옛 요청의 늦은 응답');
    assert.ok(r.cs.T1.stats.unconfirmedResponses >= 2);
    // (3) 알려진 버전 3 이 있을 때 같은 지문의 v2 방송 하트비트가 늦게 와도 synced 로 올리지 않고 tick 재요청이 살아 있다
    //     (수정 전에는 status 가 synced 로 바뀌어 isLive 는 거짓이어도 tick 재요청이 멈췄다)
    doSwap(r.host, rand); r.take('T1');
    r.host.heartbeat();
    r.cs.T1.receive(r.take('T1')[0]); // v3 하트비트 → 재요청
    r.take('T1'); // 그 응답은 유실
    r.cs.T1.receive(oldHb);
    assert.deepEqual([r.cs.T1.status, r.cs.T1.display().isLive, r.cs.T1.knownHostVersion], ['resyncing', false, 3]);
    const reqBefore = r.cs.T1.stats.resyncRequests;
    r.advance(1500); r.cs.T1.tick();
    assert.ok(r.cs.T1.stats.resyncRequests > reqBefore);
    r.deliver('T1');
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.display().isLive, true);
  });
  it('I22 [요청 번호] 위조된 큰 버전 하트비트는 그 뒤에 보낸 요청의 응답으로만 바로잡고, 요청 뒤에 알게 된 진짜 새 버전은 지우지 않는다', () => {
    const r = rig(base.hostState);
    r.joinAndApprove('T1');
    const rand = mulberry32(22);
    doSwap(r.host, rand);
    r.deliver('T1'); // v1
    // 위조 하트비트 9999 → 자동 재요청(요청 번호 n, haveVersion 1)
    r.cs.T1.receive(JSON.stringify({ sessionId: r.host.sessionId, type: MSG.HEARTBEAT, version: 9999, stateHash: 'x' }));
    assert.equal(r.cs.T1.display().isLive, false);
    const resp = r.take('T1'); // 요청 n 의 응답(HEARTBEAT v1, reqId n)이 늦어진다고 가정해 잡아 둠
    assert.deepEqual(resp.map((x) => [JSON.parse(x).type, JSON.parse(x).reqId]), [[MSG.HEARTBEAT, r.cs.T1.pendingResync.reqId]]);
    // 요청 번호 없는 스냅샷(다른 경로로 온 자료)은 위조 버전을 지우지 못한다
    r.host.receive('T1', JSON.stringify({ sessionId: r.host.sessionId, type: MSG.RESYNC_REQUEST, token: r.cs.T1.token, haveVersion: -1 }));
    r.deliver('T1');
    assert.deepEqual([r.cs.T1.knownHostVersion, r.cs.T1.display().isLive], [9999, false]);
    // 요청 n 을 보낸 뒤 호스트가 v2·v3 로 진행: v2 변경분은 유실, v3 변경분만 도착(보관) → 요청 뒤에 안 버전 3
    doSwap(r.host, rand); r.take('T1');
    doSwap(r.host, rand);
    r.deliver('T1');
    assert.equal(r.cs.T1.buffer.size, 1);
    // 늦게 온 요청 n 의 응답(호스트 v1): 요청 전에 알던 9999 는 위조로 보고 잊되, 요청 뒤에 안 3 은 남긴다(경합 방지)
    for (const raw of resp) r.cs.T1.receive(raw);
    assert.equal(r.cs.T1.knownHostVersion, 3);
    assert.equal(r.cs.T1.display().isLive, false, 'v1 화면은 v3 보다 뒤처짐');
    r.advance(1500); r.cs.T1.tick(); r.deliver('T1');
    assertConverged(r.host, r.cs.T1);
    assert.equal(r.cs.T1.display().isLive, true);
  });
});

// ===========================================================================
describe('J. 역할별 데이터 최소화와 누출 검사', () => {
  let base;
  before(() => { base = readyCollector(); });
  const sentinels = [SENTINEL_REASON, SENTINEL_SCORE];

  it('J1 전자칠판 화면(기본: 집계만 / 승인 시: 이름 목록)에 점수·등급·관계·사유·등급 분포 0건', () => {
    for (const level of ['aggregate', 'names']) {
      const v = boardView(base.hostState, { level, lastChange: { changedClassIds: ['N1', 'N2'] } });
      const res = scanForLeaks(v, 'board', { sentinels });
      assert.equal(res.ok, true, JSON.stringify(res.violations));
      assert.equal(v.classes.reduce((a, c) => a + c.total, 0), 136);
      assert.equal(level === 'aggregate', v.classes.every((c) => c.students === undefined));
    }
  });
  it('J2 게시용 엑셀은 새 반·새 번호·이름만', () => {
    const rows = publicExcelRows(base.hostState);
    assert.equal(rows.length, 136);
    for (const row of rows) assert.deepEqual(Object.keys(row).sort(), ['name', 'newClassId', 'newNumber']);
    assert.equal(scanForLeaks(rows, 'publicExcel', { sentinels }).ok, true);
  });
  it('J3 교사용 엑셀: 기본은 민감정보 없음, 학교가 승인한 항목만 추가', () => {
    const rows = teacherExcelRows(base.hostState);
    assert.equal(scanForLeaks(rows, 'teacherExcel', { sentinels }).ok, true);
    const approved = teacherExcelRows(base.hostState, { approvedSensitiveFields: ['schoolLifeGrade'] });
    assert.ok(approved.every((r) => Number.isInteger(r.schoolLifeGrade) && r.score === undefined));
    assert.equal(scanForLeaks(approved, 'teacherExcel', { allowKeys: ['schoolLifeGrade'] }).ok, true);
    assert.throws(() => teacherExcelRows(base.hostState, { approvedSensitiveFields: ['relationReason'] }));
  });
  it('J4 참여 교사 화면: 집계(7단계 분포·P·N 등)는 있으나 개별 등급·성적·관계는 없음', () => {
    const v = participantSnapshot(base.hostState);
    assert.equal(scanForLeaks(v, 'participant', { sentinels }).ok, true);
    const sum = Object.values(v.classStats).reduce((a, s) => a + Object.values(s.gradeCounts).reduce((x, y) => x + y, 0), 0);
    assert.equal(sum, 136); // 7단계 누적 막대 합 = 전체 인원
    for (const s of Object.values(v.classStats)) assert.ok('P' in s && 'N' in s && 'positiveCount' in s && 'negativeCount' in s); // P-N 하나로 줄이지 않음
  });
  it('J5 검사기 자체 검증(음성 대조): 민감 항목·처음 보는 항목·표식 값을 실제로 잡아낸다', () => {
    const v = boardView(base.hostState, { level: 'names' });
    const leaked = deepClone(v);
    leaked.classes[0].students[0].schoolLifeGrade = -3;
    leaked.classes[1].nickname = 'x';
    leaked.classes[2].note = `${SENTINEL_REASON}`;
    const res = scanForLeaks(leaked, 'board', { sentinels });
    const codes = res.violations.map((x) => x.code).sort();
    assert.equal(res.ok, false);
    assert.deepEqual(codes, ['FORBIDDEN_KEY', 'SENTINEL_FOUND', 'UNEXPECTED_KEY', 'UNEXPECTED_KEY']);
    const p = participantSnapshot(base.hostState);
    p.students[0].score = SENTINEL_SCORE;
    assert.equal(scanForLeaks(p, 'participant', { sentinels }).ok, false);
    const agg = boardView(base.hostState);
    agg.classes[0].gradeCounts = { '-3': 1 };
    assert.equal(scanForLeaks(agg, 'board').violations[0].code, 'FORBIDDEN_KEY');
  });
  it('J6 같은 PC 전자칠판 모드: 실제 BroadcastChannel 로 공개 화면 전송·늦게 연 창 동기화·종료 시 정리', async () => {
    const name = `board-${Math.random()}`;
    const tx = new BoardBroadcaster({ channelName: name, level: 'names' });
    const received = [];
    const waitFor = (pred) => new Promise((res, rej) => {
      const t0 = Date.now();
      const iv = setInterval(() => { if (pred()) { clearInterval(iv); res(); } else if (Date.now() - t0 > 3000) { clearInterval(iv); rej(new Error('BroadcastChannel 시간 초과')); } }, 5);
    });
    let ended = false;
    const rx = new BoardDisplay({ channelName: name, onUpdate: (v) => received.push(v), onEnd: () => { ended = true; } });
    try {
      const hs = deepClone(base.hostState);
      tx.publish(hs);
      await waitFor(() => received.length >= 1);
      const ids = Object.keys(hs.plan.assignment);
      const a = ids[0], b = ids.find((id) => hs.plan.assignment[id] !== hs.plan.assignment[a]);
      [hs.plan.assignment[a], hs.plan.assignment[b]] = [hs.plan.assignment[b], hs.plan.assignment[a]];
      hs.plan.version = 1;
      tx.publish(hs, { changedClassIds: [hs.plan.assignment[a], hs.plan.assignment[b]] });
      await waitFor(() => rx.view?.planVersion === 1);
      const late = new BoardDisplay({ channelName: name }); // 늦게 연 전자칠판 창
      try {
        await waitFor(() => late.view?.planVersion === 1);
      } finally { late.close(); }
      for (const v of received) assert.equal(scanForLeaks(v, 'board', { sentinels }).ok, true);
      tx.end();
      await waitFor(() => ended);
      assert.equal(rx.view, null);
    } finally {
      tx.close(); rx.close();
    }
  });
});

// ===========================================================================
describe('K. 브라우저 호환(설치 없이 바로 실행)', () => {
  it('K1 라이브러리 모듈은 node: 모듈·require·Buffer·process 를 쓰지 않고 상대 경로 import 만 쓴다', () => {
    for (const f of ['schema.mjs', 'collector.mjs', 'crypto_pack.mjs', 'sync_protocol.mjs', 'projections.mjs', 'fixtures.mjs']) {
      const code = readFileSync(join(HERE, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
      assert.ok(!/['"]node:/.test(code), `${f}: node: import`);
      assert.ok(!/\brequire\s*\(/.test(code), `${f}: require`);
      assert.ok(!/\bBuffer\b/.test(code), `${f}: Buffer`);
      assert.ok(!/\bprocess\./.test(code), `${f}: process`);
      for (const m of code.matchAll(/from\s+['"]([^'"]+)['"]/g)) assert.ok(m[1].startsWith('./'), `${f}: 외부 import ${m[1]}`);
    }
  });
});

// ===========================================================================
describe('L. 처음부터 끝까지 (E2E, 합성 데이터)', () => {
  for (const cfg of [
    { label: '136명·현재 5반→새 5반', total: 136, male: 67, cc: 5, tc: 5 },
    { label: '136명·현재 5반→새 6반', total: 136, male: 67, cc: 5, tc: 6 },
    { label: '300명·현재 10반→새 10반 (스트레스)', total: 300, male: 152, cc: 10, tc: 10 },
  ]) {
    it(`L ${cfg.label}: 배포 → 담임 입력·암호화 제출 → 일괄 수합 → 스냅샷 → 편성 → 협의회 교환 → 출력 → 종료`, async () => {
      const project = makeProject({ total: cfg.total, male: cfg.male, currentClassCount: cfg.cc, targetClassCount: cfg.tc, seed: cfg.total + cfg.tc });
      const files = [];
      for (const [i, pkg] of buildAllClassPackages(project).entries()) {
        // 각 담임은 자기 패키지만 받는다
        const received = (await unpackClasspack(await packClasspack(pkg, PW), PW)).payload;
        const d = teacherFillsAll(createDraftSubmission(received, { now: T(i) }), i + 1);
        const own = received.ownStudents[0].studentId;
        const other = received.otherStudents[i % received.otherStudents.length].studentId;
        addRelation(d, { relationType: i % 2 ? 'must_separate' : 'prefer_together', studentIds: [own, other] });
        if (i === 0) {
          // 1차: 일부 학급 미제출 상태 확인을 위해 C1 만 늦게 낸다
          files.push({ name: `${d.currentClassId}_draft.classpack`, bytes: await packClasspack(d, PW) });
        }
        const final = i === 0 ? reviseSubmission(d, { now: T(29) }) : d; // 임시 저장 파일을 이미 내보냈으면 버전을 올려 다시 제출
        assert.equal(markSubmitted(final, { now: T(30 + i) }).ok, true);
        files.push({ name: `${d.currentClassId}_v${final.submissionVersion}.classpack`, bytes: await packClasspack(final, PW) });
      }
      const c = new Collector(project);
      const firstWave = files.filter((f) => f.name === 'C1_draft.classpack' || f.name === 'C2_v1.classpack');
      await importEncryptedSubmissions(c, firstWave, PW);
      assert.equal(c.dashboard().readyForOneClick, false);
      const rest = files.filter((f) => !firstWave.includes(f));
      const report = await importEncryptedSubmissions(c, rest, PW);
      assert.ok(report.every((x) => x.accepted), JSON.stringify(report.filter((x) => !x.accepted)));
      const dash = c.dashboard();
      assert.equal(dash.readyForOneClick, true, JSON.stringify(dash.blockers));
      const snap = c.createSnapshot().snapshot;
      const plan = { kind: 'PlanVersion', planId: 'p1', snapshotId: snap.snapshotId, version: 0, assignment: standInAssignment(project, snap), status: 'draft', createdAt: T(90) };
      assert.equal(c.registerPlan(plan).ok, true);
      const hostState = { project, snapshot: snap, plan };
      const r = rig(hostState, { clients: 3 });
      for (const id of Object.keys(r.cs)) r.joinAndApprove(id);
      const rand = mulberry32(cfg.total);
      let ok = 0;
      for (let i = 0; i < 20; i++) if (doSwap(r.host, rand).ok) ok++;
      r.deliverAll();
      assert.ok(ok >= 15);
      for (const cl of Object.values(r.cs)) assertConverged(r.host, cl);
      assert.equal(checkMustConstraints(snap, r.host.state.plan.assignment).ok, true);
      const pub = publicExcelRows(r.host.state);
      assert.equal(pub.length, cfg.total);
      assert.equal(scanForLeaks(pub, 'publicExcel').ok, true);
      r.host.end();
      r.deliverAll();
      assert.ok(Object.values(r.cs).every((cl) => cl.view === null && cl.status === 'ended'));
      assert.equal(c.getPlanStatus('p1').isStale, false);
      assert.equal(fingerprint(c.getPlanStatus('p1').plan.assignment), fingerprint(plan.assignment)); // 협의회 교환이 원본 편성안을 몰래 바꾸지 않음
    });
  }
});
