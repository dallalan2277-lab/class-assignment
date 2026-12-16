// collect_sync_io.test.mjs — Gate 1 W2: 스키마·수합·암호화·프로젝션·입출력 단위 시험
// 실행: node --test app/test/unit/collect_sync_io.test.mjs   (합성 데이터만 사용)
// 앱 코드(src)는 외부 패키지를 쓰지 않는다. 시험은 W1 이 설치한 xlsx(SheetJS)가 있으면 실제 엑셀 읽기·쓰기도 확인하고, 없으면 그 부분만 건너뛴다.
// A~L: Gate 0 PoC 65개 시험 이관(회귀). M 이후: Gate 1 신규 시험.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = new URL('../../src/', import.meta.url);
const SRC_DIR = fileURLToPath(SRC);

import { validateProject, validateSubmissionShape, validateSnapshotShape, validatePlanShape, fingerprint, deepClone, SUBMISSION_STATUS, FORMAT_VERSION, GRADES } from '../../src/core/schema/schema.mjs';
import {
  Collector, buildAllClassPackages, buildClassPackage, createDraftSubmission, markSubmitted, reviseSubmission,
  addRelation, searchStudents, importEncryptedSubmissions, OTHER_CLASS_FIELDS,
} from '../../src/core/collect/collector.mjs';
import { packClasspack, unpackClasspack, DEFAULT_PBKDF2_ITERATIONS } from '../../src/core/crypto/crypto_pack.mjs';
import {
  publicExcelRows, teacherExcelRows, scanForLeaks, checkMustConstraints, computeClassStats,
} from '../../src/core/projections/projections.mjs';
// [G1] 새 모듈
import { validateWorkspace, isAcademicEnabled, activeStudents } from '../../src/core/schema/schema.mjs';
import { batchImportEncryptedSubmissions, guessClassFromFileName, explainImportCode } from '../../src/core/collect/collector.mjs';
import { packWorkspace, unpackWorkspace } from '../../src/core/crypto/crypto_pack.mjs';
import { statsLevelOf } from '../../src/core/projections/projections.mjs';
import { parseDelimited, readTable, detectDelimiter, decodeText, looksLikeXlsx } from '../../src/core/importers/tableParser.mjs';
import { importRoster, suggestRosterMapping, buildProjectFromRoster } from '../../src/core/importers/roster.mjs';
import { importScores, parseScoreCell } from '../../src/core/importers/scores.mjs';
import { exportAssignment, buildTeacherExportRows, buildPublicExportRows } from '../../src/core/exporters/excel.mjs';

/** 시험 전용: W1 이 vendor 로 설치한 SheetJS(실제 엑셀 읽기·쓰기 확인). 앱 코드는 이것을 직접 불러오지 않고 주입받는다. */
async function loadXlsx() {
  try {
    const m = await import('xlsx');
    return m.utils ? m : m.default;
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// 합성(가상) 자료 생성기 — poc/collect-sync/fixtures.mjs 를 그대로 옮김(이 시험 전용, 실제 학생 정보 없음)
// ---------------------------------------------------------------------------
// fixtures.mjs — 이 PoC 전용 합성(가상) 학년 데이터 생성기. 실제 학생 정보는 절대 쓰지 않는다.
// 이름은 모두 "가상학생###" 형태이며 시드가 같으면 항상 같은 결과가 나온다.

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rand) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * 합성 프로젝트. 기본값은 교사 확정 초기 기준(136명, 남 67/여 69)이며 하드코딩하지 않고 인자로 바꿀 수 있다.
 */
function makeProject({
  total = 136,
  male = 67,
  currentClassCount = 5,
  targetClassCount = 5,
  seed = 20261216,
  missingScoreCount = 3,
  rosterVersion = 'roster-v1',
  rubricVersion = 'rubric-7step-v1',
} = {}) {
  const rand = mulberry32(seed);
  const currentClasses = Array.from({ length: currentClassCount }, (_, i) => ({ currentClassId: `C${i + 1}`, label: `현재 ${i + 1}반` }));
  const genders = shuffle([...Array(male).fill('M'), ...Array(total - male).fill('F')], rand);
  const students = [];
  const perClassCounter = new Map();
  for (let i = 0; i < total; i++) {
    const cls = currentClasses[i % currentClassCount].currentClassId;
    const n = (perClassCounter.get(cls) ?? 0) + 1;
    perClassCounter.set(cls, n);
    students.push({
      studentId: `stu-${String(i + 1).padStart(4, '0')}`,
      currentClassId: cls,
      currentNumber: n,
      name: `가상학생${String(i + 1).padStart(3, '0')}`,
      gender: genders[i],
      score: Math.round((45 + rand() * 55) * 10) / 10,
    });
  }
  for (const s of shuffle(students, rand).slice(0, missingScoreCount)) s.score = null; // 성적 누락(전입 등)
  return {
    kind: 'Project',
    formatVersion: FORMAT_VERSION,
    projectId: `proj-synthetic-${seed}`,
    rosterVersion,
    rubricVersion,
    currentClasses,
    targetClassSettings: { classIds: Array.from({ length: targetClassCount }, (_, i) => `N${i + 1}`) },
    students,
    fixedAssignments: [],
    optionalRuleSlots: [], // 특수교육·쌍둥이·동명이인 등: 나중에 추가(현재 강제 안 함)
  };
}

/** 담임이 배포 패키지만 보고 입력한 것처럼 모든 학생에게 등급을 주고 검토 완료로 표시. */
function teacherFillsAll(draft, seed) {
  const rand = mulberry32(seed);
  const weights = [0.04, 0.08, 0.14, 0.44, 0.15, 0.1, 0.05];
  for (const e of draft.evaluations) {
    let r = rand(), idx = 0;
    while (r > weights[idx] && idx < weights.length - 1) { r -= weights[idx]; idx++; }
    e.schoolLifeGrade = GRADES[idx];
    e.reviewed = true;
  }
  return draft;
}

const HERE = dirname(fileURLToPath(import.meta.url));
/** 이 워커(g1-core-collect-io)가 만든 브라우저용 모듈 전체 — K1·M 시험이 순수 ESM 여부를 검사한다. */
const W2_OWNED_FILES = [
  'core/schema/schema.mjs', 'core/collect/collector.mjs', 'core/crypto/crypto_pack.mjs',
  'core/projections/projections.mjs', 'core/importers/tableParser.mjs', 'core/importers/roster.mjs', 'core/importers/scores.mjs',
  'core/exporters/excel.mjs',
].filter((rel) => existsSync(join(SRC_DIR, rel)));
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
  return { ...sc, collector, snapshot: snap.snapshot, plan, hostState: { project: sc.project, snapshot: snap.snapshot, plan, statsLevel: 'full' } }; // [G1] PoC 시험은 'full' 집계 기준(기본값은 'sizeGender')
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

describe('J. 역할별 데이터 최소화와 누출 검사', () => {
  let base;
  before(() => { base = readyCollector(); });
  const sentinels = [SENTINEL_REASON, SENTINEL_SCORE];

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
  it('J5 검사기 자체 검증(음성 대조): 민감 항목·처음 보는 항목·표식 값을 실제로 잡아낸다', () => {
    const leaked = deepClone(publicExcelRows(base.hostState));
    leaked[0].schoolLifeGrade = -3;
    leaked[1].nickname = 'x';
    leaked[2].note = `${SENTINEL_REASON}`;
    const res = scanForLeaks(leaked, 'publicExcel', { sentinels });
    const codes = res.violations.map((x) => x.code).sort();
    assert.equal(res.ok, false);
    assert.deepEqual(codes, ['FORBIDDEN_KEY', 'SENTINEL_FOUND', 'UNEXPECTED_KEY', 'UNEXPECTED_KEY']);
    const t = teacherExcelRows(base.hostState);
    t[0].score = SENTINEL_SCORE;
    assert.equal(scanForLeaks(t, 'teacherExcel', { sentinels }).ok, false);
    const agg = teacherExcelRows(base.hostState);
    agg[0].gradeCounts = { '-3': 1 };
    assert.equal(scanForLeaks(agg, 'teacherExcel').violations[0].code, 'FORBIDDEN_KEY');
  });
});

// ===========================================================================
describe('K. 브라우저 호환(설치 없이 바로 실행)', () => {
  it('K1 이 워커 담당 모듈(core 수합·입출력)은 node: 모듈·require·Buffer·process 를 쓰지 않고 상대 경로 import 만 쓴다', () => {
    const files = W2_OWNED_FILES;
    assert.equal(files.length, 8, `검사 대상 파일 수: ${files.length}`);
    for (const rel of files) {
      const raw = readFileSync(join(SRC_DIR, rel), 'utf8');
      const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
      assert.ok(!/['"]node:/.test(code), `${rel}: node: import`);
      assert.ok(!/\brequire\s*\(/.test(code), `${rel}: require`);
      assert.ok(!/\bBuffer\b/.test(code), `${rel}: Buffer`);
      assert.ok(!/\bprocess\./.test(code), `${rel}: process`);
      assert.ok(!/\bimport\s*\(/.test(code), `${rel}: 동적 import(외부 모듈 지연 로딩 금지 — XLSX 등은 호출 측이 주입)`);
      for (const m of code.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) assert.ok(m[1].startsWith('./') || m[1].startsWith('../'), `${rel}: 외부 import ${m[1]}`);
    }
  });
  it('K2 app/src/core/* 와 app/src/transport/* 의 모든 파일(다른 워커 파일 포함)에 Node 전용 API(node:·require·Buffer·process)가 0건', () => {
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : /\.(m?js)$/.test(e.name) ? [join(dir, e.name)] : []));
    const files = [...walk(join(SRC_DIR, 'core')), ...walk(join(SRC_DIR, 'transport'))];
    assert.ok(files.length >= W2_OWNED_FILES.length, `파일 수 ${files.length}`);
    for (const f of files) {
      const raw = readFileSync(f, 'utf8');
      const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
      for (const [re, what] of [[/['"]node:/, 'node: import'], [/\brequire\s*\(/, 'require'], [/\bBuffer\b/, 'Buffer'], [/\bprocess\./, 'process']]) assert.ok(!re.test(code), `${f}: ${what}`);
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
    it(`L ${cfg.label}: 배포 → 담임 입력·암호화 제출 → 일괄 수합 → 스냅샷 → 편성 → 출력`, async () => {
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
      assert.equal(checkMustConstraints(snap, hostState.plan.assignment).ok, true);
      const pub = publicExcelRows(hostState);
      assert.equal(pub.length, cfg.total);
      assert.equal(scanForLeaks(pub, 'publicExcel').ok, true);
      assert.equal(c.getPlanStatus('p1').isStale, false);
      assert.equal(fingerprint(c.getPlanStatus('p1').plan.assignment), fingerprint(plan.assignment)); // 내보내기가 원본 편성안을 몰래 바꾸지 않음
    });
  }
});

// ===========================================================================
// Gate 1 신규 시험 (M 이후)
// ===========================================================================
const LOW_ITER = 1000; // 새 시험은 낮은 반복 횟수(속도). 600,000 기본값은 H 시험이 확인한다.

/** 제외 학생 2명이 있는 작은 합성 프로젝트(40명, 현재 5반 → 새 4반). sid(6)=C1, sid(7)=C2 가 전출 예정. */
function excludedScenario() {
  const project = makeProject({ total: 40, male: 20, currentClassCount: 5, targetClassCount: 4, seed: 61 });
  for (const n of [6, 7]) project.students[n - 1].excluded = true;
  const pkgs = buildAllClassPackages(project);
  const drafts = pkgs.map((pkg, i) => teacherFillsAll(createDraftSubmission(pkg, { now: T(i) }), 600 + i));
  submitAll(drafts);
  const collector = new Collector(project);
  for (const d of drafts) assert.equal(collector.ingest(d, { receivedAt: T(30) }).accepted, true);
  const snap = collector.createSnapshot({ createdAt: T(40) });
  assert.equal(snap.ok, true);
  const assignment = standInAssignment({ ...project, students: activeStudents(project) }, snap.snapshot);
  const plan = { kind: 'PlanVersion', planId: 'plan-X', snapshotId: snap.snapshot.snapshotId, version: 0, assignment, status: 'draft', createdAt: T(41) };
  return { project, pkgs, drafts, collector, snapshot: snap.snapshot, plan, hostState: { project, snapshot: snap.snapshot, plan } };
}

describe('M. [G1] 제외 학생(전출 등)은 세 곳 모두에서 빠진다', () => {
  it('M1 자기 반 명단(ownStudents)·관계 검색(otherStudents)·학급 명단 수(rosterCount)에서 제외', () => {
    const { pkgs, collector, project } = excludedScenario();
    const c1 = pkgs.find((p) => p.currentClassId === 'C1');
    const c2 = pkgs.find((p) => p.currentClassId === 'C2');
    assert.ok(!c1.ownStudents.some((s) => s.studentId === sid(6)));
    assert.ok(!c2.ownStudents.some((s) => s.studentId === sid(7)));
    for (const p of pkgs) assert.ok(!p.otherStudents.some((s) => [sid(6), sid(7)].includes(s.studentId)), `${p.currentClassId} 관계 검색`);
    assert.deepEqual(searchStudents(c2, '가상학생006'), []);
    const dash = collector.dashboard();
    const all = (cid) => project.students.filter((s) => s.currentClassId === cid).length;
    assert.equal(dash.classes.find((c) => c.currentClassId === 'C1').rosterCount, all('C1') - 1);
    assert.equal(dash.classes.find((c) => c.currentClassId === 'C2').rosterCount, all('C2') - 1);
    assert.equal(dash.readyForOneClick, true, '제외 학생 평가가 없어도 MISSING_STUDENTS 없이 준비 완료');
  });
  it('M2 제외 학생 평가를 끼워 넣은 제출은 UNKNOWN_STUDENT 로 거부, 스키마는 좌석 중복·학급 고정을 제외 학생 기준으로 검사', () => {
    const { project, pkgs } = excludedScenario();
    const d = teacherFillsAll(createDraftSubmission(pkgs[0], { now: T(1) }), 1);
    d.evaluations.push({ ...d.evaluations[0], studentId: sid(6) });
    assert.equal(markSubmitted(d, { now: T(2) }).ok, true);
    const c = new Collector(project);
    const r = c.ingest(d, { receivedAt: T(3) });
    assert.equal(r.accepted, false);
    assert.equal(r.code, 'UNKNOWN_STUDENT');
    const p2 = deepClone(project);
    const ex = p2.students[5];
    const same = p2.students.find((s) => s.currentClassId === ex.currentClassId && s.studentId !== ex.studentId && !s.excluded);
    ex.currentNumber = same.currentNumber; // 전출생 번호를 전입생이 물려받는 경우
    assert.deepEqual(validateProject(p2), []);
    p2.fixedAssignments = [{ studentId: ex.studentId, targetClassId: 'N1' }];
    assert.ok(validateProject(p2).some((e) => e.code === 'EXCLUDED_FIXED'));
    p2.fixedAssignments = [];
    ex.excluded = 'yes';
    assert.ok(validateProject(p2).some((e) => e.message.includes('excluded')));
  });
  it('M3 학급 집계·게시용/교사용 내보내기에도 제외 학생이 없다', () => {
    const { hostState, project } = excludedScenario();
    const active = activeStudents(project).length;
    assert.equal(active, 38);
    assert.equal(Object.values(computeClassStats(hostState)).reduce((a, c) => a + c.total, 0), active);
    assert.equal(publicExcelRows(hostState).length, active);
    const csv = exportAssignment(hostState, { kind: 'teacher' });
    assert.equal(csv.ok, true);
    assert.equal(csv.rowCount, active);
    assert.ok(!new TextDecoder().decode(csv.bytes).includes('가상학생006'));
  });
});

describe('N. [G1] 학급 집계 수준과 성적 미사용', () => {
  let base;
  before(() => { base = readyCollector(); });
  it('N1 기본 수준(sizeGender)은 인원·성비만, full 은 7단계 분포·P·N·성적 집계까지', () => {
    const hs = { ...base.hostState };
    delete hs.statsLevel;
    assert.equal(statsLevelOf(hs), 'sizeGender');
    assert.throws(() => statsLevelOf(hs, { statsLevel: 'everything' }));
    for (const st of Object.values(computeClassStats(hs))) assert.deepEqual(Object.keys(st).sort(), ['female', 'male', 'total']);
    const full = computeClassStats(base.hostState);
    const sum = Object.values(full).reduce((a, s) => a + Object.values(s.gradeCounts).reduce((x, y) => x + y, 0), 0);
    assert.equal(sum, 136); // 7단계 누적 막대 합 = 전체 인원
    for (const st of Object.values(full)) for (const k of ['gradeCounts', 'P', 'N', 'positiveCount', 'negativeCount', 'scoreAvg', 'scoreValidCount']) assert.ok(k in st, k);
  });
  it('N2 성적 미사용(academicSettings.enabled=false): 성적 집계 항목이 아예 없고, 교사용 성적 열은 거부', () => {
    const hs = deepClone(base.hostState);
    hs.project.academicSettings = { enabled: false };
    assert.deepEqual(validateProject(hs.project), []);
    assert.equal(isAcademicEnabled(hs.project), false);
    const v = computeClassStats(hs);
    for (const st of Object.values(v)) {
      assert.ok('gradeCounts' in st);
      for (const k of ['scoreAvg', 'scoreValidCount', 'scoreMissing']) assert.ok(!(k in st), `${k} 가 없어야 함`);
    }
    assert.ok(!JSON.stringify(v).includes('score'));
    assert.throws(() => teacherExcelRows(hs, { approvedSensitiveFields: ['score'] }), (e) => e.code === 'ACADEMIC_DISABLED');
    const r = exportAssignment(hs, { kind: 'teacher', approvedSensitiveFields: ['score'] });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'ACADEMIC_DISABLED');
    assert.ok(!('bytes' in r));
  });
});

// ---------------------------------------------------------------------------
// P. 반별 비밀번호 일괄 가져오기
// ---------------------------------------------------------------------------
const CLASS_PW = Object.freeze({ C1: 'pw-class-one-2026', C2: 'pw-class-two-2026', C3: 'pw-class-three-2026', C4: 'pw-class-four-2026', C5: 'pw-class-five-2026' });
async function batchScenario() {
  const project = makeProject({ total: 40, male: 20, currentClassCount: 5, targetClassCount: 4, seed: 77 });
  const drafts = buildAllClassPackages(project).map((pkg, i) => teacherFillsAll(createDraftSubmission(pkg, { now: T(i) }), 700 + i));
  submitAll(drafts);
  const byClass = Object.fromEntries(drafts.map((d) => [d.currentClassId, d]));
  const pack = (d, pw) => packClasspack(d, pw, { iterations: LOW_ITER, createdAt: T(20) });
  return { project, drafts, byClass, pack };
}
const allPasswordsIn = (text) => Object.values(CLASS_PW).concat(['pw-typo-four-2026', 'pw-grade-common-2026']).filter((pw) => text.includes(pw));


/** 복호화 함수를 감싸 파일별 시도 횟수를 센다(비밀번호 글자는 기록하지 않음). */
function countingDecrypt() {
  const calls = new Map();
  const fn = async (bytes, pw) => { calls.set(bytes, (calls.get(bytes) ?? 0) + 1); return unpackClasspack(bytes, pw); };
  return { fn, count: (bytes) => calls.get(bytes) ?? 0 };
}
/** 브라우저 저장소(localStorage·sessionStorage·indexedDB) 접근을 세는 가짜를 잠시 끼운다. */
function spyStorages() {
  const names = ['localStorage', 'sessionStorage', 'indexedDB'];
  const saved = names.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]);
  let touches = 0;
  for (const n of names) {
    const target = {};
    Object.defineProperty(globalThis, n, { configurable: true, get: () => { touches += 1; return new Proxy(target, { get: () => { touches += 1; return () => null; } }); } });
  }
  return {
    get touches() { return touches; },
    restore() { for (const [n, d] of saved) { if (d) Object.defineProperty(globalThis, n, d); else delete globalThis[n]; } },
  };
}

describe('P. [G1] 반별 비밀번호 일괄 가져오기 (05 §4.3 규칙 1~5)', () => {
  it('P1 반별 비밀번호 5개로 파일 5개를 한 번에: 이름이 바뀐 파일도 내용 기준, 파일 이름 반 비밀번호를 먼저 시도, 놓는 순서와 무관', async () => {
    const { project, drafts, pack } = await batchScenario();
    const files = [];
    for (const d of drafts) {
      const name = d.currentClassId === 'C3' ? '1학년5반_제출_최종.classpack' : `${d.currentClassId}_v1.classpack`; // C3 파일에 5반 이름을 잘못 붙임
      files.push({ name, bytes: await pack(d, CLASS_PW[d.currentClassId]) });
    }
    const runOnce = async (list) => {
      const c = new Collector(project);
      const spy = countingDecrypt();
      const res = await batchImportEncryptedSubmissions({ files: list, classPasswords: new Map(Object.entries(CLASS_PW)), collector: c, receivedAt: T(30), decryptFn: spy.fn });
      return { c, res, spy };
    };
    const { c, res, spy } = await runOnce(files);
    assert.equal(res.summary.accepted, 5, JSON.stringify(res.report));
    assert.deepEqual(res.needsPassword, []);
    assert.equal(res.summary.mode, 'perClass');
    const renamed = res.report.find((x) => x.file.startsWith('1학년5반'));
    assert.equal(renamed.currentClassId, 'C3');
    assert.equal(renamed.nameClassId, 'C5');
    assert.equal(renamed.openedWith, 'class:C3');
    assert.ok(renamed.notices.some((n) => n.code === 'NAME_CLASS_MISMATCH'));
    for (const f of files) assert.equal(spy.count(f.bytes), f === files[2] ? 4 : 1, f.name); // 이름이 맞으면 1번에, 틀린 파일은 C5→C1→C2→C3
    assert.equal(res.summary.decryptAttempts, 8);
    assert.equal(c.dashboard().readyForOneClick, true);
    const h1 = c.createSnapshot({ createdAt: T(40) }).snapshot.contentHash;
    const rev = await runOnce([...files].reverse());
    assert.equal(rev.c.createSnapshot({ createdAt: T(40) }).snapshot.contentHash, h1);
    assert.deepEqual(rev.res.report.map((x) => [x.file, x.code]), res.report.map((x) => [x.file, x.code]));
    // 비밀번호 글자는 보고서·작업 파일 어디에도 없다
    assert.deepEqual(allPasswordsIn(JSON.stringify(res)), []);
    assert.deepEqual(allPasswordsIn(JSON.stringify(c.toWorkspace({ savedAt: T(50) }))), []);
    assert.equal(guessClassFromFileName('C1_v1.classpack', makeProject({ total: 60, male: 30, currentClassCount: 12, seed: 1 }).currentClasses), 'C1', 'C1 이 C10·C11 과 헷갈리지 않음');
  });
  it('P2 손상 파일은 비밀번호를 더 시도하지 않고 바로 보고(TAMPERED_OR_CORRUPTED), 파일 형식 오류도 재시도 없음', async () => {
    const { project, byClass, pack } = await batchScenario();
    const good = await pack(byClass.C1, CLASS_PW.C1);
    const broken = Uint8Array.from(await pack(byClass.C2, CLASS_PW.C2));
    broken[broken.length - 1] ^= 0xff;
    const junk = new TextEncoder().encode('이것은 classpack 파일이 아닙니다');
    const spy = countingDecrypt();
    const res = await batchImportEncryptedSubmissions({
      files: [{ name: 'C1.classpack', bytes: good }, { name: 'C2.classpack', bytes: broken }, { name: '메모.classpack', bytes: junk }],
      classPasswords: CLASS_PW, collector: new Collector(project), decryptFn: spy.fn,
    });
    const r2 = res.report.find((x) => x.file === 'C2.classpack');
    assert.equal(r2.code, 'TAMPERED_OR_CORRUPTED');
    assert.equal(r2.retryable, false);
    assert.equal(spy.count(broken), 1);
    const rj = res.report.find((x) => x.file === '메모.classpack');
    assert.equal(rj.accepted, false);
    assert.notEqual(rj.code, 'NEEDS_PASSWORD');
    assert.equal(spy.count(junk), 1);
    assert.deepEqual(res.needsPassword, []);
    assert.equal(res.summary.accepted, 1);
    assert.ok(typeof explainImportCode('TAMPERED_OR_CORRUPTED') === 'string' && explainImportCode('TAMPERED_OR_CORRUPTED').length > 0);
  });
  it('P3 등록 비밀번호로 안 열리는 파일만 개별 입력 요청 → 입력값으로 다시 열면 받되 "등록되지 않은 비밀번호" 안내', async () => {
    const { project, drafts, byClass, pack } = await batchScenario();
    const files = [];
    for (const d of drafts) files.push({ name: `${d.currentClassId}.classpack`, bytes: await pack(d, d.currentClassId === 'C4' ? 'pw-typo-four-2026' : CLASS_PW[d.currentClassId]) });
    const c = new Collector(project);
    const first = await batchImportEncryptedSubmissions({ files, classPasswords: CLASS_PW, collector: c });
    assert.deepEqual(first.needsPassword, ['C4.classpack']);
    assert.equal(first.summary.accepted, 4);
    assert.equal(first.report.find((x) => x.file === 'C4.classpack').retryable, true);
    const second = await batchImportEncryptedSubmissions({ files: files.filter((f) => first.needsPassword.includes(f.name)), classPasswords: CLASS_PW, filePasswords: { 'C4.classpack': 'pw-typo-four-2026' }, collector: c });
    const r4 = second.report[0];
    assert.equal(r4.accepted, true);
    assert.equal(r4.openedWith, 'file');
    assert.ok(r4.notices.some((n) => n.code === 'UNREGISTERED_PASSWORD'));
    assert.equal(c.dashboard().readyForOneClick, true);
    assert.deepEqual(allPasswordsIn(JSON.stringify([first, second])), []);
    assert.equal(byClass.C4.currentClassId, 'C4');
  });
  it('P4 다른 반 비밀번호로 열린 제출은 경고와 함께 받지 않는다(두 반이 같은 비밀번호를 쓰기로 했으면 허용)', async () => {
    const { project, byClass, pack } = await batchScenario();
    const wrongKey = await pack(byClass.C2, CLASS_PW.C1); // 2반 담임이 1반 비밀번호로 잠금
    const c = new Collector(project);
    const res = await batchImportEncryptedSubmissions({ files: [{ name: 'C2_v1.classpack', bytes: wrongKey }], classPasswords: CLASS_PW, collector: c });
    const r = res.report[0];
    assert.equal(r.code, 'OPENED_WITH_OTHER_CLASS_PASSWORD');
    assert.equal(r.accepted, false);
    assert.equal(r.warning, true);
    assert.equal(r.openedWith, 'class:C1');
    assert.equal(c.dashboard().classes.find((x) => x.currentClassId === 'C2').status, 'not_started');
    // 담당자가 직접 입력한 값이 다른 반 비밀번호와 같아도 거부
    const viaFile = await batchImportEncryptedSubmissions({ files: [{ name: 'C2_v1.classpack', bytes: wrongKey }], classPasswords: CLASS_PW, filePasswords: { 'C2_v1.classpack': CLASS_PW.C1 }, collector: c });
    assert.equal(viaFile.report[0].code, 'OPENED_WITH_OTHER_CLASS_PASSWORD');
    // 1반·2반이 같은 비밀번호로 약속한 경우는 허용
    const shared = { ...CLASS_PW, C2: CLASS_PW.C1 };
    const ok = await batchImportEncryptedSubmissions({ files: [{ name: 'C2_v1.classpack', bytes: wrongKey }], classPasswords: shared, collector: c });
    assert.equal(ok.report[0].accepted, true, JSON.stringify(ok.report[0]));
  });
  it('P5 학년 공통 비밀번호 방식: 공통 비밀번호 하나로 파일마다 한 번씩만 시도', async () => {
    const { project, drafts, pack } = await batchScenario();
    const files = [];
    for (const d of drafts) files.push({ name: `제출_${d.currentClassId}.classpack`, bytes: await pack(d, 'pw-grade-common-2026') });
    const c = new Collector(project);
    const res = await batchImportEncryptedSubmissions({ files, commonPassword: 'pw-grade-common-2026', classPasswords: CLASS_PW, collector: c });
    assert.equal(res.summary.mode, 'common');
    assert.equal(res.summary.accepted, 5);
    assert.equal(res.summary.decryptAttempts, 5);
    assert.ok(res.report.every((x) => x.openedWith === 'common'));
  });
  it('P6 일괄 가져오기·작업 파일 저장 중 브라우저 저장소(localStorage·sessionStorage·indexedDB) 접근 0회', async () => {
    const { project, drafts, pack } = await batchScenario();
    const files = [];
    for (const d of drafts) files.push({ name: `${d.currentClassId}.classpack`, bytes: await pack(d, CLASS_PW[d.currentClassId]) });
    const spy = spyStorages();
    try {
      const c = new Collector(project);
      const res = await batchImportEncryptedSubmissions({ files, classPasswords: new Map(Object.entries(CLASS_PW)), collector: c });
      assert.equal(res.summary.accepted, 5);
      const ws = c.toWorkspace({ savedAt: T(50) });
      const bytes = await packWorkspace(ws, 'pw-workspace-owner-2026', { iterations: LOW_ITER, createdAt: T(50) });
      assert.equal((await unpackWorkspace(bytes, 'pw-workspace-owner-2026')).ok, true);
      assert.equal(spy.touches, 0);
    } finally { spy.restore(); }
  });
});

describe('Q. [G1] 담당자 작업 파일(ProjectWorkspace) 암호화 저장·복원', () => {
  it('Q1 저장 → 암호화 → 복원: 대시보드·스냅샷 지문·편성안 상태·변경 기록이 그대로', async () => {
    const rc = readyCollector();
    assert.equal(rc.collector.registerPlan(rc.plan).ok, true);
    const pick = Object.keys(rc.plan.assignment).filter((id) => !rc.snapshot.relations.some((x) => x.studentIds.includes(id)));
    const [x, y] = rc.project.targetClassSettings.classIds;
    const mover = pick.find((id) => rc.plan.assignment[id] === x);
    const changeLog = [{ planId: rc.plan.planId, fromVersion: 0, toVersion: 1, at: T(55), actor: 'host', op: { command: 'MOVE', studentIds: [mover], toClassIds: [y], fromClassIds: [x] }, validation: { valid: true } }];
    const ws = rc.collector.toWorkspace({ savedAt: T(60), changeLog, generations: [{ generationId: 'g1', createdAt: T(45) }] });
    assert.deepEqual(validateWorkspace(ws), []);
    const bytes = await packWorkspace(ws, 'pw-workspace-owner-2026', { iterations: LOW_ITER, createdAt: T(60) });
    assert.equal((await unpackWorkspace(bytes, 'wrong-password-x')).code, 'WRONG_PASSWORD');
    const opened = await unpackWorkspace(bytes, 'pw-workspace-owner-2026');
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const back = Collector.fromWorkspace(opened.workspace);
    assert.equal(back.ok, true, JSON.stringify(back.errors));
    assert.deepEqual(back.collector.dashboard(), rc.collector.dashboard());
    assert.equal(back.collector.createSnapshot({ createdAt: T(40) }).snapshot.contentHash, rc.snapshot.contentHash);
    assert.equal(back.collector.getPlanStatus('plan-A').isStale, false);
    assert.deepEqual(back.changeLog, changeLog);
    assert.ok(!('rejections' in ws));
  });
  it('Q2 비밀번호 같은 항목이 섞이면 저장 거부, 스냅샷 변조·다른 종류 파일은 복원 거부', async () => {
    const rc = readyCollector();
    const ws = rc.collector.toWorkspace({ savedAt: T(60) });
    await assert.rejects(packWorkspace({ ...ws, classPasswords: { C1: 'x' } }, 'pw-workspace-owner-2026', { iterations: LOW_ITER }), (e) => e.code === 'SECRET_FIELD_FORBIDDEN');
    const nested = deepClone(ws);
    nested.project.meta = { 비밀번호: 'x' };
    await assert.rejects(packWorkspace(nested, 'pw-workspace-owner-2026', { iterations: LOW_ITER }), (e) => e.code === 'SECRET_FIELD_FORBIDDEN');
    const tampered = deepClone(ws);
    tampered.snapshots[0].relations = tampered.snapshots[0].relations.slice(1);
    assert.equal(Collector.fromWorkspace(tampered).code, 'WORKSPACE_SNAPSHOT_TAMPERED');
    const sub = await packClasspack(rc.drafts[0], 'pw-workspace-owner-2026', { iterations: LOW_ITER });
    assert.equal((await unpackWorkspace(sub, 'pw-workspace-owner-2026')).code, 'WRONG_PAYLOAD_TYPE');
  });
});

describe('R. [G1] 누출 검사: 편차 설명 카드·추가 규칙 대상은 어떤 공개 화면에도 없다', () => {
  it('R1 deviationCard·optionalRuleSlots 가 끼어들면 게시용·교사용 검사 모두 차단', () => {
    const rc = readyCollector();
    const card = { deviationCard: { reason: '필수 분리 때문', studentIds: [sid(1)] } };
    const t = teacherExcelRows(rc.hostState);
    t[0].optionalRuleSlots = [];
    assert.ok(scanForLeaks(t, 'teacherExcel').violations.some((v) => v.key === 'optionalRuleSlots'));
    for (const kind of ['public', 'teacher']) {
      const r = exportAssignment(rc.hostState, { kind, rowsOverride: (rows) => rows.map((x, i) => (i === 0 ? { ...x, ...card } : x)) });
      assert.equal(r.ok, false);
      assert.equal(r.code, 'LEAK_BLOCKED');
      assert.ok(!('bytes' in r));
    }
  });
});

// ---------------------------------------------------------------------------
// S~T. 명단·성적 가져오기 (합성 표)
// ---------------------------------------------------------------------------
const ROSTER_CSV = '﻿2026학년도 1학년 명단(가상 자료)\r\n'
  + '학년,반,번호,성명,성별,비고,제외\r\n'
  + '1,1반,1,가상하나,남,"메모, 쉼표 포함",\r\n'
  + '1,1반,2,가상둘,여,"줄\r\n바꿈 메모",\r\n'
  + '1,2반,1,가상하나,F,,\r\n'
  + '1,2반,2,가상셋,M,,O\r\n'
  + '1,2반,2,가상넷,여,,\r\n';

describe('S. [G1] 명단 가져오기 (CSV·붙여넣기·엑셀)', () => {
  it('S1 머리글 자동 맞춤·제목 줄 건너뛰기·따옴표 칸·칸 안 줄바꿈·BOM, 동명이인 경고, 제외 학생은 좌석 중복에서 빠짐', () => {
    const r = importRoster(new TextEncoder().encode(ROSTER_CSV));
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.equal(r.headerRowIndex, 1);
    assert.deepEqual(Object.keys(r.mapping).sort(), ['classNo', 'excluded', 'gender', 'grade', 'name', 'number']);
    assert.deepEqual(r.students.map((s) => [s.studentId, s.currentClassId, s.currentNumber, s.name, s.gender, s.excluded === true]), [
      ['stu-0001', 'C1', 1, '가상하나', 'M', false], ['stu-0002', 'C1', 2, '가상둘', 'F', false], ['stu-0003', 'C2', 1, '가상하나', 'F', false],
      ['stu-0004', 'C2', 2, '가상셋', 'M', true], ['stu-0005', 'C2', 2, '가상넷', 'F', false],
    ]);
    assert.ok(r.students.every((s) => s.score === null));
    assert.deepEqual(r.currentClasses, [{ currentClassId: 'C1', label: '1학년 1반' }, { currentClassId: 'C2', label: '1학년 2반' }]);
    const hom = r.issues.find((i) => i.code === 'HOMONYM');
    assert.deepEqual(hom.rowNumbers, [3, 5]);
    assert.equal(hom.level, 'warning');
    assert.ok(!r.issues.some((i) => i.code === 'DUPLICATE_SEAT'));
    assert.deepEqual([r.summary.students, r.summary.active, r.summary.excluded, r.summary.male, r.summary.female], [5, 4, 1, 1, 3]);
    const built = buildProjectFromRoster(r, { projectId: 'proj-roster-test', targetClassIds: ['N1', 'N2'] });
    assert.deepEqual(built.errors, []);
  });
  it('S2 붙여넣기(탭) 오류 점검: 같은 반·번호, 빈 칸, 성별 값, 번호 값 — 오류가 있으면 ok=false', () => {
    const paste = ['이름\t성별\t반\t번호', '가상가\t남\t1\t1', '가상나\t?\t1\t2', '가상다\t여\t1\t1', '\t여\t1\t4', '가상라\t남\t1\t0', '가상마\t여\t일반\t5'].join('\n');
    const r = importRoster(paste);
    assert.equal(r.ok, false);
    const codes = r.issues.map((i) => i.code);
    for (const c of ['DUPLICATE_SEAT', 'INVALID_GENDER', 'MISSING_FIELD', 'INVALID_NUMBER', 'INVALID_CLASS']) assert.ok(codes.includes(c), c);
    assert.deepEqual(r.issues.find((i) => i.code === 'DUPLICATE_SEAT').rowNumbers, [2, 4]);
    assert.deepEqual(r.issues.find((i) => i.code === 'MISSING_FIELD').fields, ['name']);
  });
  it('S3 머리글을 못 알아보면 수동 맞춤을 요구하고, 수동 맞춤(열 이름·열 번호)으로 가져온다. 이미 쓰는 ID 는 피한다', () => {
    const text = 'A열,B열,C열,D열\n1,가상갑,남,1\n2,가상을,여,1\n';
    const auto = importRoster(text);
    assert.equal(auto.ok, false);
    assert.equal(auto.issues[0].code, 'MAPPING_INCOMPLETE');
    assert.deepEqual(auto.issues[0].fields, ['name', 'gender', 'classNo', 'number']);
    assert.equal(importRoster(text, { mapping: { name: 'B열', gender: 'B열', classNo: 0, number: 'D열' } }).issues[0].code, 'MAPPING_INVALID');
    const r = importRoster(text, { headerRowIndex: 0, mapping: { name: 'B열', gender: 'C열', classNo: 0, number: 'D열' }, reservedIds: ['stu-0001'] });
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.deepEqual(r.students.map((s) => s.studentId), ['stu-0002', 'stu-0003']);
    assert.deepEqual(suggestRosterMapping(['성 명', '남/여', '현재 반', '출석번호', '학번']).mapping, { name: 0, gender: 1, classNo: 2, number: 3, studentNo: 4 });
  });
  it('S4 표 읽기 기본기: 따옴표 두 번, CRLF·CR, 닫히지 않은 따옴표, UTF-8/EUC-KR, 빈 줄이 있어도 원본 행 번호, 엑셀 파일은 SheetJS 주입 시에만', async (t) => {
    assert.deepEqual(parseDelimited('a,"b ""q"" c",d\r\n1,2,3\r4,5,6\n\n').rows, [['a', 'b "q" c', 'd'], ['1', '2', '3'], ['4', '5', '6']]);
    assert.equal(parseDelimited('a,"b\n').code, 'UNTERMINATED_QUOTE');
    assert.equal(parseDelimited('﻿\n \n').code, 'EMPTY_TABLE');
    assert.equal(detectDelimiter('a;b;c\n1;2;3'), ';');
    assert.deepEqual(decodeText(Uint8Array.from([0xc0, 0xcc, 0xb8, 0xa7])), { ok: true, text: '이름', encoding: 'euc-kr' });
    const fakeXlsx = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0, 0]);
    assert.equal(readTable(fakeXlsx).code, 'XLSX_ADAPTER_REQUIRED');
    const gap = importRoster('이름,성별,반,번호\n\n가상가,남,1,1\r\n,,,\r\n가상나,여,1,1\n');
    assert.deepEqual(gap.issues.find((i) => i.code === 'DUPLICATE_SEAT').rowNumbers, [3, 5], '빈 줄을 건너뛰어도 교사가 보는 행 번호는 원본 그대로');
    const XLSX = await loadXlsx();
    if (!XLSX) { t.diagnostic('xlsx 패키지가 없어 실제 엑셀 확인은 건너뜀'); return; }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['명단(가상)'], ['반', '번호', '이름', '성별'], [1, 1, '가상가', '남'], [1, 2, '가상나', '여']]), '명단');
    const bytes = new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
    assert.equal(looksLikeXlsx(bytes), true);
    const tbl = readTable(bytes, { XLSX });
    assert.equal(tbl.ok, true);
    assert.deepEqual(tbl.rows[2], ['1', '1', '가상가', '남']);
    assert.deepEqual(tbl.rowNumbers.slice(0, 3), [1, 2, 3]);
    const r = importRoster(bytes, { XLSX });
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.deepEqual(r.students.map((s) => s.name), ['가상가', '가상나']);
    const wb2 = XLSX.utils.book_new();
    const ws2 = XLSX.utils.aoa_to_sheet([['반', '번호', '이름', '성별'], [], [1, 1, '가상가', '남'], [1, 1, '가상나', '여']], { origin: 'A3' }); // 3행부터 시작, 중간 빈 행
    XLSX.utils.book_append_sheet(wb2, ws2, '명단');
    const r2 = importRoster(new Uint8Array(XLSX.write(wb2, { bookType: 'xlsx', type: 'array' })), { XLSX });
    assert.deepEqual(r2.issues.find((i) => i.code === 'DUPLICATE_SEAT').rowNumbers, [5, 6], '엑셀 행 번호 그대로');
  });
});

const SCORE_ROSTER = importRoster([
  ['반', '번호', '이름', '성별', '제외'],
  ['1', '1', '가상A', '남', ''], ['1', '2', '가상B', '여', ''], ['1', '3', '가상C', '남', ''], ['1', '4', '가상D', '여', ''],
  ['2', '1', '가상E', '남', ''], ['2', '2', '가상F', '여', ''], ['2', '3', '가상A', '남', ''], ['2', '4', '가상G', '여', 'O'],
]);
const sidOf = (cls, no) => SCORE_ROSTER.students.find((s) => s.currentClassId === cls && s.currentNumber === no).studentId;

describe('T. [G1] 성적표 따로 가져오기 (순서 달라도 반·번호·이름으로 맞춤, 누락은 0점 아님)', () => {
  it('T1 순서가 뒤섞인 성적표: 결시·빈 칸은 null, 유효 과목 수 미달은 성적 없음, 못 찾은 줄·이름 불일치·중복 줄 점검', () => {
    assert.equal(SCORE_ROSTER.ok, true);
    const table = [
      ['반', '번호', '이름', '국어', '수학', '영어', '과학', '총점'],
      ['2반', '2', '가상F', '80', '90', '70', '60', '300'],
      ['1반', '1', '가상A', '100', '결시', '80', '90', ''],
      ['1', '3', '가상C', '50', '-', '', '70', ''],
      ['2반', '3', '가상A', '70', '70', '70', '70', ''],
      ['1반', '2', '가상X', '90', '90', '90', '90', ''],
      ['9반', '1', '가상Z', '90', '90', '90', '90', ''],
      ['2반', '4', '가상G', '90', '90', '90', '90', ''],
      ['2반', '2', '가상F', '10', '10', '10', '10', ''],
      ['1반', '4', '가상D', 'abc', '80', '80', '80', ''],
    ];
    const r = importScores(table, { students: SCORE_ROSTER.students, currentClasses: SCORE_ROSTER.currentClasses });
    assert.deepEqual(r.subjectCandidates, ['국어', '수학', '영어', '과학']);
    assert.deepEqual(r.academicSettings, { enabled: true, subjects: ['국어', '수학', '영어', '과학'], direction: 'higher_better', aggregate: 'mean_of_available', minSubjects: 3 });
    const by = Object.fromEntries(r.students.map((s) => [s.studentId, s]));
    assert.equal(by[sidOf('C2', 2)].score, 75);
    assert.equal(by[sidOf('C1', 1)].score, 90);
    assert.equal(by[sidOf('C1', 1)].scores['수학'], null);
    assert.equal(by[sidOf('C1', 3)].score, null);
    assert.deepEqual(by[sidOf('C1', 3)].scores, { 국어: 50, 수학: null, 영어: null, 과학: 70 });
    assert.equal(by[sidOf('C2', 3)].score, 70);
    assert.equal(by[sidOf('C1', 4)].score, 80);
    assert.equal(by[sidOf('C1', 2)].score, null, '이름이 다른 줄은 반영하지 않음');
    assert.equal(by[sidOf('C2', 1)].score, null);
    assert.equal(by[sidOf('C2', 4)].score, null, '제외 학생');
    assert.ok(!('scores' in by[sidOf('C2', 4)]));
    for (const s of r.students) for (const v of Object.values(s.scores ?? {})) assert.notEqual(v, 0, '누락 값을 0점으로 바꾸지 않음');
    const codes = (c) => r.issues.filter((i) => i.code === c);
    assert.deepEqual(codes('SEAT_NAME_MISMATCH').map((i) => i.rowNumber), [6]);
    assert.deepEqual(codes('UNMATCHED_ROW').map((i) => i.rowNumber), [7]);
    assert.deepEqual(codes('EXCLUDED_STUDENT_ROW').map((i) => i.rowNumber), [8]);
    assert.deepEqual(codes('DUPLICATE_ROW')[0].rowNumbers, [2, 9]);
    assert.deepEqual(codes('INVALID_SCORE').map((i) => [i.rowNumber, i.subject]), [[10, '국어']]);
    assert.deepEqual(codes('BELOW_MIN_SUBJECTS').map((i) => i.studentId), [sidOf('C1', 3)]);
    assert.deepEqual(codes('STUDENT_WITHOUT_SCORES').map((i) => i.studentId).sort(), [sidOf('C1', 2), sidOf('C2', 1)].sort());
    assert.equal(r.ok, false);
    assert.deepEqual([r.summary.matched, r.summary.validScore, r.summary.missingScore], [5, 4, 3]);
    const project = { ...buildProjectFromRoster(SCORE_ROSTER, { projectId: 'proj-score-test', targetClassIds: ['N1', 'N2'] }).project, students: r.students, academicSettings: r.academicSettings };
    assert.deepEqual(validateProject(project), []);
  });
  it('T2 이름만 있는 성적표는 이름이 한 명일 때만 맞추고, 석차(낮을수록 좋음)는 1 이상만, 과목·유효 과목 수 설정 오류', () => {
    const nameOnly = importScores([['이름', '국어'], ['가상A', '80'], ['가상F', '70']], { students: SCORE_ROSTER.students });
    assert.ok(nameOnly.issues.some((i) => i.code === 'AMBIGUOUS_NAME' && i.rowNumber === 2));
    assert.equal(nameOnly.students.find((s) => s.studentId === sidOf('C2', 2)).score, 70);
    assert.equal(nameOnly.academicSettings.minSubjects, 1);
    const rank = importScores([['반', '번호', '이름', '석차'], ['1', '1', '가상A', '3'], ['1', '2', '가상B', '0']], { students: SCORE_ROSTER.students, subjects: ['석차'], direction: 'lower_better' });
    assert.equal(rank.academicSettings.direction, 'lower_better');
    assert.equal(rank.students.find((s) => s.studentId === sidOf('C1', 1)).score, 3);
    assert.ok(rank.issues.some((i) => i.code === 'INVALID_RANK' && i.rowNumber === 3));
    assert.equal(importScores([['반', '번호', '국어']], { students: SCORE_ROSTER.students, subjects: ['사회'] }).issues[0].code, 'MISSING_SUBJECT');
    assert.equal(importScores([['반', '번호', '국어']], { students: SCORE_ROSTER.students, minSubjects: 2 }).issues[0].code, 'INVALID_MIN_SUBJECTS');
    assert.equal(importScores([['국어', '수학'], ['1', '2']], { students: SCORE_ROSTER.students }).issues[0].code, 'MAPPING_INCOMPLETE');
    assert.equal(importScores([['반', '번호', '국어']], { students: SCORE_ROSTER.students, direction: 'sideways' }).issues[0].code, 'INVALID_DIRECTION');
    assert.deepEqual(['85', '85.5점', ' 결시 ', '-', 'x'].map((v) => parseScoreCell(v).kind), ['value', 'value', 'missing', 'missing', 'invalid']);
  });
});

describe('U. [G1] 내보내기 (내보내기 직전 누출 검사 필수)', () => {
  let base;
  before(() => { base = readyCollector(); });
  const parse = (r) => parseDelimited(new TextDecoder().decode(r.bytes)).rows;
  it('U1 게시용 CSV: UTF-8 BOM·CRLF, 새 반·새 번호·이름 열만, 성적 표식 값 없음', () => {
    const r = exportAssignment(base.hostState, { kind: 'public', sentinels: [SENTINEL_SCORE, SENTINEL_REASON] });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual([...r.bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.ok(new TextDecoder().decode(r.bytes).includes('\r\n'));
    assert.equal(r.fileName, '반편성_게시용.csv');
    const rows = parse(r);
    assert.deepEqual(rows[0], ['새 반', '새 번호', '이름']);
    assert.equal(rows.length, 137);
    assert.equal(r.rowCount, 136);
    assert.deepEqual(buildPublicExportRows(base.hostState), publicExcelRows(base.hostState));
  });
  it('U2 교사용 CSV: 기본은 등급·성적 없음, 학교 승인 항목만 추가, 엑셀 수식 주입 방지', () => {
    const plain = exportAssignment(base.hostState, { kind: 'teacher' });
    assert.deepEqual(parse(plain)[0], ['새 반', '새 번호', '이름', '성별', '이전 반', '이전 번호']);
    assert.equal(parse(plain)[1][3].match(/^[남여]$/) !== null, true);
    assert.ok(!new TextDecoder().decode(plain.bytes).includes(String(SENTINEL_SCORE)));
    const withGrade = exportAssignment(base.hostState, { kind: 'teacher', approvedSensitiveFields: ['schoolLifeGrade'] });
    assert.equal(withGrade.ok, true);
    assert.deepEqual(parse(withGrade)[0].slice(-1), ['학교생활 종합 등급']);
    assert.deepEqual(buildTeacherExportRows(base.hostState, { approvedSensitiveFields: ['schoolLifeGrade'] }), teacherExcelRows(base.hostState, { approvedSensitiveFields: ['schoolLifeGrade'] }));
    const hs = deepClone(base.hostState);
    hs.project.students[0].name = '=HYPERLINK("http://x")';
    const inj = exportAssignment(hs, { kind: 'teacher' });
    assert.ok(new TextDecoder().decode(inj.bytes).includes('"\'=HYPERLINK(""http://x"")"'));
  });
  it('U3 누출 차단: 게시용에 민감 항목 요청·끼워 넣기·표식 값 → 파일 바이트를 만들지 않는다', () => {
    const asked = exportAssignment(base.hostState, { kind: 'public', approvedSensitiveFields: ['score'] });
    assert.equal(asked.code, 'LEAK_BLOCKED');
    const injected = exportAssignment(base.hostState, { kind: 'public', rowsOverride: (rows) => rows.map((x) => ({ ...x, score: 1 })) });
    assert.equal(injected.code, 'LEAK_BLOCKED');
    assert.ok(injected.violations.some((v) => v.code === 'FORBIDDEN_KEY' && v.key === 'score'));
    const someName = publicExcelRows(base.hostState)[0].name;
    const sentinel = exportAssignment(base.hostState, { kind: 'public', sentinels: [someName] });
    assert.equal(sentinel.code, 'LEAK_BLOCKED');
    const gender = exportAssignment(base.hostState, { kind: 'public', rowsOverride: (rows) => rows.map((x) => ({ ...x, gender: 'M' })) });
    assert.equal(gender.code, 'LEAK_BLOCKED');
    for (const r of [asked, injected, sentinel, gender]) { assert.equal(r.ok, false); assert.ok(!('bytes' in r)); }
    assert.equal(exportAssignment(base.hostState, { kind: 'teacher', approvedSensitiveFields: ['relations'] }).ok, false);
  });
  it('U4 엑셀(.xlsx): SheetJS 를 넘겨야 만들고(가짜·실제 모두), 실제 파일은 다시 읽어 같은 표', async (t) => {
    assert.equal(exportAssignment(base.hostState, { kind: 'public', format: 'xlsx' }).code, 'XLSX_ADAPTER_REQUIRED');
    const calls = [];
    const stub = {
      utils: { aoa_to_sheet: (aoa) => { calls.push(['aoa', aoa]); return { aoa }; }, book_new: () => ({ sheets: [] }), book_append_sheet: (wb, ws, name) => { calls.push(['sheet', name]); wb.sheets.push(ws); } },
      write: (wb, opts) => { calls.push(['write', opts]); return new ArrayBuffer(4); },
    };
    const s = exportAssignment(base.hostState, { kind: 'public', format: 'xlsx', XLSX: stub });
    assert.equal(s.ok, true);
    assert.ok(s.bytes instanceof Uint8Array);
    assert.equal(s.fileName, '반편성_게시용.xlsx');
    assert.deepEqual(calls[0][1][0], ['새 반', '새 번호', '이름']);
    assert.deepEqual(calls.find((c) => c[0] === 'write')[1], { bookType: 'xlsx', type: 'array' });
    const blocked = exportAssignment(base.hostState, { kind: 'public', format: 'xlsx', XLSX: stub, rowsOverride: (rows) => rows.map((x) => ({ ...x, schoolLifeGrade: 1 })) });
    assert.equal(blocked.code, 'LEAK_BLOCKED');
    assert.equal(calls.filter((c) => c[0] === 'write').length, 1, '차단되면 엑셀 쓰기 함수를 부르지도 않는다');
    const XLSX = await loadXlsx();
    if (!XLSX) { t.diagnostic('xlsx 패키지가 없어 실제 엑셀 확인은 건너뜀'); return; }
    const real = exportAssignment(base.hostState, { kind: 'teacher', format: 'xlsx', XLSX });
    assert.equal(real.ok, true);
    const back = readTable(real.bytes, { XLSX });
    assert.deepEqual(back.rows[0], ['새 반', '새 번호', '이름', '성별', '이전 반', '이전 번호']);
    assert.equal(back.rows.length, 137);
  });
});
