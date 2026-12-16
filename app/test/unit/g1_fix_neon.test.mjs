// g1_fix_neon.test.mjs — Gate 1 2차 교차 검수(g1-review-neon) 결함 5건 + 경미 권고 재현·회귀 시험.
// 실제 앱 저장소(appStore)와 계산 모듈을 Node 에서 불러와 검수 보고서와 같은 순서로 조작한다.
// 자료는 모두 내장 가상 학생(createDemoData) — 실제 학생 정보 없음.
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { store, actions } from '../../src/ui/state/appStore.mjs';
import { createDemoData } from '../../src/ui/state/demoData.mjs';
import { lookupsOf } from '../../src/ui/state/lookups.mjs';
import {
  projectErrorLines, preflightIssueText, preflightIssueLines, blockedRunText, solverConflictText, violationText, violationLines,
  GENERIC_PREFLIGHT_TEXT, GENERIC_VIOLATION_TEXT, GENERIC_PROJECT_TEXT, GENERIC_BLOCKED_TEXT, GENERIC_RUN_ERROR_TEXT,
} from '../../src/ui/state/teacherText.mjs';
import { Collector, buildClassPackage, createDraftSubmission, addRelation, markSubmitted } from '../../src/core/collect/collector.mjs';
import { packClasspack, unpackClasspack } from '../../src/core/crypto/crypto_pack.mjs';
import { validateProject, memberKey, splitMemberKey, deepClone } from '../../src/core/schema/schema.mjs';
import { toEngineInstance } from '../../src/core/adapter/toEngineInstance.mjs';
import { preflight } from '../../src/core/engine/preflight.mjs';
import { validateHard } from '../../src/core/validator/validator.mjs';
import { exportAssignment, EXPORT_COLUMN_LABELS } from '../../src/core/exporters/excel.mjs';
import { RTC_ERRORS } from '../../src/transport/webrtc.mjs';
import { BoardBroadcaster, BoardDisplay } from '../../src/transport/broadcast.mjs';
import { COACH_TRACKS, TOUR_CONTRACT_IDS } from '../../src/ui/tutorial/tourSteps.mjs';
import { coachBarDock, tourSelector } from '../../src/ui/tutorial/tourLogic.mjs';

const KEY = '합성담임키-2026-시험';
const S = () => store.get();
const src = (rel) => readFileSync(fileURLToPath(new URL(`../../src/${rel}`, import.meta.url)), 'utf8');

/** 교사 화면 문장에 나오면 안 되는 개발자 표현: 영문 낱말(2자 이상)·내부 키 구분자·JSON 문법·학급 ID·그래프 용어 */
const DEV_WORDS = /[A-Za-z]{2,}|[|{}\[\]_]|\bN\d+\b|\bC\d+\b|클리크|undefined|NaN|null/;
function assertTeacherText(text, hint = '') {
  assert.equal(typeof text, 'string');
  assert.ok(text.length > 8, `문장이 너무 짧다: ${text}`);
  assert.ok(!DEV_WORDS.test(text), `개발자 표현이 섞임${hint ? ` (${hint})` : ''}: ${text}`);
}

// ---------------------------------------------------------------------------
// 결함 1 — 담임 임시 저장·제출 파일을 만드는 동안 바꾼 입력
// ---------------------------------------------------------------------------

async function openDemoHomeroom() {
  actions.wipeAll();
  const demo = createDemoData('coordinator');
  const pkg = buildClassPackage(demo.project, 'C1');
  const bytes = await packClasspack(pkg, KEY, { payloadType: 'ClassDistributionPackage' });
  actions.chooseRole?.('homeroom');
  const r = await actions.openHomeroomFile(bytes, KEY);
  assert.equal(r.ok, true);
  assert.ok(S().homeroom);
  return S().homeroom.pkg.ownStudents.map((s) => s.studentId);
}
const gradeOf = (id) => S().homeroom.draft.evaluations.find((e) => e.studentId === id).schoolLifeGrade;
const inputOf = (d) => ({ evaluations: d.evaluations, relations: d.relations });
async function fileInput(bytes) {
  const r = await unpackClasspack(bytes, KEY);
  assert.equal(r.ok, true);
  return r.payload;
}

describe('neon-fix 1. 파일을 만드는 동안 바꾼 입력이 덮어써지거나 "저장됨"으로 둔갑하지 않는다', () => {
  it('임시 저장: 암호화 중에는 입력이 잠기고, 끝나면 파일 내용 = 화면 내용, 그 뒤 입력은 다시 된다', async () => {
    const ids = await openDemoHomeroom();
    const [a, b] = ids;
    actions.setGrade(a, -3);
    assert.equal(gradeOf(a), -3);
    assert.equal(S().homeroom.dirty, true);

    const p = actions.exportHomeroom(KEY, { submit: false });
    assert.ok(S().busy, '암호화 중 표시가 켜진다');
    // 검수 재현: 암호화 도중 +3 으로 바꾸기 → 받지 않는다(화면도 잠겨 있다)
    actions.setGrade(a, 3);
    actions.confirmGrade(b, { advance: true });
    actions.unreviewGrade(a);
    assert.equal(actions.confirmAllUnreviewed(), 0);
    assert.equal(actions.addHomeroomRelation({ relationType: 'must_separate', studentIds: [a, b] }).code, 'BUSY');
    assert.equal(gradeOf(a), -3, '암호화 중에는 값이 바뀌지 않는다');
    assert.equal((await actions.exportHomeroom(KEY, { submit: false })).code, 'BUSY', '겹쳐 저장하지 않는다');
    // 학생 고르기 같은 화면 이동은 막지 않고, 끝난 뒤에도 그대로 둔다
    actions.selectHomeroomStudent(b);

    const r = await p;
    assert.equal(r.ok, true);
    assert.equal(S().busy, null);
    assert.equal(S().homeroom.dirty, false);
    assert.equal(S().homeroom.selectedId, b, '저장 도중 고른 학생이 저장 시작 전 학생으로 되돌아가지 않는다');
    assert.equal(gradeOf(a), -3);
    const saved = await fileInput(r.bytes);
    assert.deepEqual(inputOf(saved), inputOf(S().homeroom.draft), 'dirty=false 이면 파일의 등급·관계 = 화면의 등급·관계');
    assert.equal(saved.evaluations.find((e) => e.studentId === a).schoolLifeGrade, -3);

    // 끝난 뒤에는 다시 입력할 수 있고, 미저장 표시가 켜진다
    actions.setGrade(a, 3);
    assert.equal(gradeOf(a), 3);
    assert.equal(S().homeroom.dirty, true);
    assert.equal(S().homeroom.savedNote, null);
  });

  it('제출: 암호화 중 입력은 잠기고, 끝나면 제출 파일 내용 = 화면 내용', async () => {
    const ids = await openDemoHomeroom();
    const [a, b] = ids;
    actions.setGrade(a, -3);
    actions.confirmAllUnreviewed();
    actions.addHomeroomRelation({ relationType: 'must_separate', studentIds: [a, b] });
    const relId = S().homeroom.draft.relations[0].relationId;

    const p = actions.exportHomeroom(KEY, { submit: true });
    assert.ok(S().busy);
    actions.setGrade(a, 3);
    actions.removeHomeroomRelation(relId);
    assert.equal(gradeOf(a), -3);
    assert.equal(S().homeroom.draft.relations.length, 1);

    const r = await p;
    assert.equal(r.ok, true);
    const saved = await fileInput(r.bytes);
    assert.equal(saved.status, 'submitted');
    assert.equal(S().homeroom.draft.status, 'submitted');
    assert.equal(S().homeroom.dirty, false);
    assert.equal(saved.submissionVersion, S().homeroom.draft.submissionVersion);
    assert.deepEqual(inputOf(saved), inputOf(S().homeroom.draft));

    // 제출 뒤 고치면 새 버전의 입력 중 자료가 되고 미저장으로 표시된다
    actions.setGrade(a, 3);
    assert.equal(S().homeroom.draft.submissionVersion, saved.submissionVersion + 1);
    assert.equal(S().homeroom.dirty, true);
  });

  it('잠금을 지나친 변경이 있어도(안전망) 바뀐 입력을 덮어쓰지 않고 미저장으로 남긴다 — 임시 저장', async () => {
    const [a] = await openDemoHomeroom();
    actions.setGrade(a, -3);
    const p = actions.exportHomeroom(KEY, { submit: false });
    // 화면 잠금을 거치지 않고 입력이 바뀐 상황을 직접 만든다
    S().homeroom.draft.evaluations.find((e) => e.studentId === a).schoolLifeGrade = 3;
    const r = await p;
    assert.equal(r.ok, true);
    assert.equal(r.unchanged, false);
    assert.equal(gradeOf(a), 3, '저장 시작 전 값(-3)으로 되돌리지 않는다');
    assert.equal(S().homeroom.dirty, true, '미저장 표시를 지우지 않는다');
    assert.equal(S().homeroom.savedNote, null);
    assert.equal(S().notice.kind, 'warn');
    assert.equal((await fileInput(r.bytes)).evaluations.find((e) => e.studentId === a).schoolLifeGrade, -3, '파일에는 저장을 시작할 때의 값이 들어 있다');
  });

  it('잠금을 지나친 변경이 있어도(안전망) 제출 파일과 같은 번호·다른 내용의 입력이 남지 않는다 — 제출', async () => {
    const [a] = await openDemoHomeroom();
    actions.setGrade(a, -3);
    actions.confirmAllUnreviewed();
    const v = S().homeroom.draft.submissionVersion;
    const p = actions.exportHomeroom(KEY, { submit: true });
    S().homeroom.draft.evaluations.find((e) => e.studentId === a).schoolLifeGrade = 3;
    const r = await p;
    const saved = await fileInput(r.bytes);
    assert.equal(saved.status, 'submitted');
    assert.equal(saved.submissionVersion, v);
    assert.equal(gradeOf(a), 3);
    assert.equal(S().homeroom.dirty, true);
    assert.notEqual(S().homeroom.draft.status, 'submitted');
    assert.equal(S().homeroom.draft.submissionVersion, v + 1, '남은 입력은 다음 버전으로 올린다');
  });

  it('저장 도중 화면을 닫으면 끝난 뒤 닫은 자료가 되살아나지 않는다', async () => {
    await openDemoHomeroom();
    const p = actions.exportHomeroom(KEY, { submit: false });
    actions.closeHomeroom();
    const r = await p;
    assert.equal(r.ok, true);
    assert.equal(S().homeroom, null);
    assert.equal(S().busy, null);
  });

  it('담임 화면이 암호화 중 입력을 잠근다(소스 확인)', () => {
    const s2 = src('ui/screens/S2Homeroom.jsx');
    assert.match(s2, /const locked = !!state\.busy;/);
    assert.match(s2, /onEscape=\{listRef\} disabled=\{locked\}/, '등급 슬라이더 잠금');
    assert.match(s2, /disabled=\{locked\} onClick=\{\(\) => actions\.confirmGrade/, '[이 등급으로 확인] 잠금');
    assert.match(s2, /disabled=\{locked\} onClick=\{\(\) => actions\.unreviewGrade/, '[미검토로 되돌리기] 잠금');
    assert.match(s2, /disabled=\{!enough \|\| locked\} onClick=\{add\}/, '[관계 등록] 잠금');
    assert.match(s2, /disabled=\{locked\} onClick=\{\(\) => actions\.removeHomeroomRelation/, '관계 [지우기] 잠금');
    assert.match(s2, /data-tour="s2-bulk-confirm" disabled=\{locked\}/, '일괄 확인 잠금');
  });
});

// ---------------------------------------------------------------------------
// 결함 2 — 교사 화면 오류 문장에 개발자 표현
// ---------------------------------------------------------------------------

function demoInstance(mutateProject = null, mutateSnapshot = null, mutateInstance = null) {
  const demo = createDemoData('coordinator');
  const project = deepClone(demo.project);
  mutateProject?.(project);
  const collector = new Collector(demo.project);
  for (const sub of demo.submissions) collector.ingest(structuredClone(sub));
  for (const c of collector.dashboard().conflicts) if (c.status === 'open') collector.resolveConflict(c.conflictKey, { keepRelationKeys: [c.relationKeys[0]], resolvedBy: '시험 담당자', note: '시험' });
  const snap = collector.createSnapshot();
  assert.equal(snap.ok, true);
  const snapshot = deepClone(snap.snapshot);
  mutateSnapshot?.(snapshot, project);
  const r = toEngineInstance(project, snapshot);
  assert.equal(r.ok, true, r.message);
  mutateInstance?.(r.instance);
  const L = lookupsOf(project);
  return { project, instance: r.instance, names: { student: L.studentFull, cls: L.target }, L };
}
const rel = (type, ids) => ({ relationKey: `${type}|${memberKey(ids)}`, relationType: type, family: type.includes('together') ? 'together' : 'separate', strength: type.startsWith('prefer') || type === 'mutual_negative' ? 'prefer' : 'must', studentIds: [...ids].sort(), status: 'active', sources: [{ sourceClassId: 'C1', submissionVersion: 1, relationId: 'C1-r99' }] });
const idsOf = (project, cid) => project.students.filter((s) => s.currentClassId === cid).map((s) => s.studentId);

describe('neon-fix 2. 오류 문장은 쉬운 한국어와 학생·반 이름으로만 나온다', () => {
  it('S1 검수 재현: 남학생 최소 8 · 최대 5 → JSON 문법 없이 무엇을 고칠지 알려 준다', () => {
    const { project } = demoInstance();
    project.targetClassSettings.genderRule = { mode: 'hard', perClass: { M: { min: 8, max: 5 }, F: { min: 10, max: 15 } } };
    const errors = validateProject(project);
    assert.ok(errors.length > 0);
    for (const e of errors) assertTeacherText(e.message, 'validateProject 원문');
    const lines = projectErrorLines(errors, project, { student: lookupsOf(project).studentFull });
    assert.deepEqual(lines, ['남녀 수 범위: 남학생 최소 인원(8명)이 최대 인원(5명)보다 많습니다. 최소가 최대보다 크지 않게 고쳐 주세요.']);
    for (const t of lines) assertTeacherText(t);
  });

  it('S1: 설정 오류 종류를 모두 넣어도 개발자 표현이 나오지 않는다', () => {
    const { project } = demoInstance();
    const names = { student: lookupsOf(project).studentFull };
    const broken = [
      (p) => { p.targetClassSettings.genderRule = { mode: 'hard', perClass: { M: { min: -1, max: 5 }, F: { min: 3, max: 1 } } }; },
      (p) => { p.targetClassSettings.genderRule = { mode: 'soft' }; },
      (p) => { p.targetClassSettings.classes[1].minSize = 40; },
      (p) => { p.targetClassSettings.classes[0].maxSize = -2; },
      (p) => { p.targetClassSettings.classIds = ['N1']; },
      (p) => { p.fixedAssignments = [{ studentId: p.students[0].studentId, targetClassId: 'N99' }]; },
      (p) => { p.fixedAssignments = [{ studentId: 'stu-없는학생', targetClassId: 'N1' }]; },
      (p) => { p.students[3].excluded = true; p.fixedAssignments = [{ studentId: p.students[3].studentId, targetClassId: 'N1' }]; },
      (p) => { p.academicSettings = { enabled: true, subjects: ['국어'], direction: 'higher_better', aggregate: 'mean_of_available', minSubjects: 4 }; },
      (p) => { p.academicSettings = { enabled: true, subjects: ['국어', '국어'], direction: 'sideways', aggregate: 'median', minSubjects: 0 }; },
      (p) => { p.students[1].studentId = p.students[0].studentId; },
      (p) => { p.students[1].currentNumber = p.students[0].currentNumber; p.students[1].currentClassId = p.students[0].currentClassId; },
      (p) => { p.students[2].currentClassId = 'C77'; p.students[2].gender = 'X'; p.students[2].name = ''; },
      (p) => { p.balanceSettings = { weights: { male: -1 } }; },
      (p) => { p.numberingRule = 'random'; p.optionalRuleSlots = [{ ruleId: '' }]; p.formatVersion = 999; p.kind = 'Other'; },
      (p) => { p.currentClasses.push({ currentClassId: 'C1', label: '겹친 반' }); },
    ];
    let checked = 0;
    for (const [i, mutate] of broken.entries()) {
      const p = deepClone(project);
      mutate(p);
      const errors = validateProject(p);
      assert.ok(errors.length > 0, `${i}번 변형은 오류가 나야 한다`);
      const lines = projectErrorLines(errors, p, names, 99);
      assert.ok(lines.length > 0);
      for (const t of lines) { assertTeacherText(t, `${i}번 변형`); checked += 1; }
    }
    assert.ok(checked >= broken.length);
    assert.deepEqual(projectErrorLines([{ code: 'SOMETHING_NEW', message: 'raw { json }', path: 'weird.path' }], project, names), [GENERIC_PROJECT_TEXT]);
    assertTeacherText(GENERIC_PROJECT_TEXT);
  });

  it('S3 검수 재현: 필수 분리인 두 학생을 같은 반에 고정 → 내부 키·학급 ID 없이 두 학생 이름과 반 이름이 나온다', () => {
    let pair;
    const { instance, names, L } = demoInstance(
      (p) => { const c1 = idsOf(p, 'C1'), c2 = idsOf(p, 'C2'); pair = [c1[0], c2[0]]; p.fixedAssignments = pair.map((studentId) => ({ studentId, targetClassId: 'N1' })); },
      (snap, p) => { snap.relations.push(rel('must_separate', pair)); snap.fixedAssignments = p.fixedAssignments.map((f) => ({ ...f })); },
    );
    const pf = preflight(instance);
    assert.equal(pf.status, 'INFEASIBLE');
    const issue = pf.issues.find((i) => i.code === 'FIXED_CONFLICT');
    assert.ok(issue);
    assert.match(issue.message, /must_separate\|/, '계산 쪽 원문에는 내부 키가 들어 있다(그래서 화면에 그대로 쓰면 안 된다)');
    const text = preflightIssueText(issue, names);
    assertTeacherText(text);
    for (const id of pair) assert.ok(text.includes(L.studentFull(id)), `학생 이름 포함: ${text}`);
    assert.ok(text.includes(L.target('N1')) && text.includes('필수 분리'));
  });

  it('S3: 사전 점검이 내는 모든 종류의 불가능 사유가 쉬운 문장으로 바뀐다', () => {
    const cases = {
      UNREVIEWED_GRADES: [null, null, (inst) => { inst.students[0].gradeReviewed = false; }],
      TOGETHER_SEPARATE_CONFLICT: [null, (snap, p) => { const [a, b] = idsOf(p, 'C1'); snap.relations.push(rel('must_together', [a, b]), rel('must_separate', [a, b])); }],
      FIXED_CONFLICT: [(p) => { const [a, b] = idsOf(p, 'C1'); p.fixedAssignments = [{ studentId: a, targetClassId: 'N1' }, { studentId: b, targetClassId: 'N2' }]; },
        (snap, p) => { const [a, b] = idsOf(p, 'C1'); snap.relations.push(rel('must_together', [a, b])); snap.fixedAssignments = p.fixedAssignments.map((f) => ({ ...f })); }],
      FIXED_OVER_CAPACITY: [(p) => { p.targetClassSettings.classes[0].maxSize = 2; p.targetClassSettings.classes[0].minSize = 0; p.fixedAssignments = idsOf(p, 'C1').slice(0, 3).map((studentId) => ({ studentId, targetClassId: 'N1' })); },
        (snap, p) => { snap.fixedAssignments = p.fixedAssignments.map((f) => ({ ...f })); }],
      GROUP_TOO_LARGE: [(p) => { for (const c of p.targetClassSettings.classes) { c.maxSize = 28; c.minSize = 20; } },
        (snap, p) => { snap.relations.push(rel('together_group', p.students.filter((s) => !s.excluded).slice(0, 30).map((s) => s.studentId))); }],
      SEPARATION_GROUP_EXCEEDS_CLASSES: [null, (snap, p) => { snap.relations.push(rel('separate_group', idsOf(p, 'C1').slice(0, 6))); }],
      GENDER_RULE_MISMATCH: [(p) => { p.targetClassSettings.genderRule = { mode: 'hard', perClass: { M: { min: 0, max: 3 }, F: { min: 0, max: 40 } } }; }, null],
      CAPACITY_MISMATCH: [(p) => { for (const c of p.targetClassSettings.classes) { c.minSize = 1; c.maxSize = 5; } }, null],
    };
    const seen = new Set();
    for (const [code, [mp, ms, mi]] of Object.entries(cases)) {
      const { instance, names } = demoInstance(mp, ms, mi);
      const pf = preflight(instance);
      const issues = pf.issues.filter((i) => i.code === code);
      assert.ok(issues.length > 0, `${code} 가 실제로 나와야 한다(나온 것: ${pf.issues.map((i) => i.code).join(',')})`);
      for (const i of pf.issues) { assertTeacherText(preflightIssueText(i, names), i.code); seen.add(i.code); }
      assert.notEqual(preflightIssueText(issues[0], names), GENERIC_PREFLIGHT_TEXT, `${code} 는 구체적인 문장이어야 한다`);
    }
    // 쌍 관계가 얽혀 반 수보다 많은 "서로 다른 반"이 필요한 경우(검수 보고서의 '클리크' 문장)
    const { instance, names } = demoInstance(null, (snap, p) => { const g = idsOf(p, 'C2').slice(0, 6); for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) snap.relations.push(rel('must_separate', [g[i], g[j]])); });
    const chained = preflight(instance).issues.find((i) => i.code === 'SEPARATION_GROUP_EXCEEDS_CLASSES');
    assert.ok(chained && /클리크/.test(chained.message));
    assertTeacherText(preflightIssueText(chained, names));
    assert.ok(preflightIssueText(chained, names).includes('반이 6개 필요한데 새 학급은 5개뿐'));

    // 손으로 만든 나머지 종류와 모르는 종류
    const N = { student: (id) => `1반 1번 ${id}`, cls: (id) => `${String(id).replace(/\D/g, '')}반` };
    const manual = [
      { code: 'INVALID_GRADE', studentIds: ['가'] }, { code: 'INVALID_REFERENCE', reason: 'RELATION_STUDENT', relationId: 'must_separate|a+b', studentIds: ['x'], memberIds: ['가'] },
      { code: 'INVALID_REFERENCE', reason: 'FIXED_CLASS', studentIds: ['가'] }, { code: 'INVALID_REFERENCE', reason: 'FIXED_STUDENT', studentIds: ['x'] },
      { code: 'SELF_RELATION', relationId: 'must_separate|a+a', studentIds: ['가'] }, { code: 'FIXED_CONFLICT', reason: 'DOUBLE_FIXED', studentIds: ['가'], classIds: ['N1', 'N2'] },
      { code: 'CAPACITY_MISMATCH', reason: 'MIN_OVER_MAX', classId: 'N3', min: 30, max: 20 }, { code: 'FIXED_CONFLICT' }, { code: 'CAPACITY_MISMATCH' }, { code: 'FIXED_OVER_CAPACITY' }, { code: 'GENDER_RULE_MISMATCH' },
      { code: 'TOGETHER_SEPARATE_CONFLICT', studentIds: ['가', '나'] }, { code: 'SEPARATION_GROUP_EXCEEDS_CLASSES', studentIds: ['가', '나'] },
      { code: 'BRAND_NEW_CODE', message: 'N1 must_separate|x+y {json}' }, {},
    ];
    for (const i of manual) assertTeacherText(preflightIssueText(i, N), i.code);
    assert.equal(preflightIssueText({ code: 'BRAND_NEW_CODE', message: 'N1 must_separate|x+y' }, N), GENERIC_PREFLIGHT_TEXT, '모르는 종류는 원문을 내지 않고 쉬운 안내로 대신한다');
    assert.equal(preflightIssueLines([{ code: 'X' }, { code: 'Y' }], N).length, 1, '같은 문장은 한 번만');
    for (const code of ['UNREVIEWED_GRADES', 'TOGETHER_SEPARATE_CONFLICT', 'FIXED_CONFLICT', 'FIXED_OVER_CAPACITY', 'GROUP_TOO_LARGE', 'SEPARATION_GROUP_EXCEEDS_CLASSES', 'GENDER_RULE_MISMATCH', 'CAPACITY_MISMATCH']) assert.ok(seen.has(code), code);
  });

  it('S3: 시작하지 못한 이유·계산으로 확인한 충돌·계산 오류 문장', () => {
    for (const code of ['OPTIONAL_RULE_NOT_SUPPORTED', 'PROJECT_MISMATCH', 'ROSTER_VERSION_MISMATCH', 'UNKNOWN_RELATION_TYPE', 'SCHEMA_INVALID', 'COLLECT_NOT_READY', 'ANYTHING_ELSE']) {
      assertTeacherText(blockedRunText({ code, message: '새 학급 설정(targetClassSettings.classes)이 2개 이상 필요합니다. Gate 1' }), code);
    }
    assert.equal(blockedRunText({ code: 'ANYTHING_ELSE', message: 'raw' }), GENERIC_BLOCKED_TEXT);
    assertTeacherText(GENERIC_RUN_ERROR_TEXT);
    const N = { student: (id) => `2반 3번 ${id}`, cls: () => '1반' };
    const lines = [
      solverConflictText({ kind: 'relation', id: 'must_separate|a+b', type: 'MUST_SEPARATE', members: ['가', '나'] }, N),
      solverConflictText({ kind: 'relation', id: 'x', type: 'MUST_TOGETHER', members: ['가', '나'] }, N),
      solverConflictText({ kind: 'fixed', id: 'FIX:가', studentId: '가', classId: 'N1' }, N),
      solverConflictText({ kind: 'genderRule', id: 'GENDER_RULE' }, N),
      solverConflictText({ kind: 'somethingNew' }, N),
    ];
    for (const t of lines) assertTeacherText(t);
    assert.ok(lines[2].includes('2반 3번 가') && lines[2].includes('1반'));
  });

  it('S9: 독립 검증기의 모든 위반 종류가 학생·반 이름 문장으로 나온다(검수 재현: 편성안과 어긋나는 고정)', () => {
    const { instance, names, L, project } = demoInstance();
    const active = project.students.filter((s) => !s.excluded);
    const classIds = instance.classes.map((c) => c.classId);
    const assignment = Object.fromEntries(active.map((s, i) => [s.studentId, classIds[i % classIds.length]]));
    // 편성안과 어긋나는 고정 + 필수 분리 같은 반 + 필수 동반 다른 반 + 정원·성비 위반을 한 번에 만든다
    const [a, b, c, d] = active.map((s) => s.studentId);
    const inst = deepClone(instance);
    inst.relations = [
      { relationId: `must_separate|${memberKey([a, active[5].studentId])}`, type: 'MUST_SEPARATE', members: [a, active[5].studentId], groupKind: 'pair' },
      { relationId: `must_together|${memberKey([b, c])}`, type: 'MUST_TOGETHER', members: [b, c], groupKind: 'pair' },
    ];
    inst.fixed = [{ studentId: d, classId: classIds[0] }];
    inst.classes[0].maxSize = 5; inst.classes[0].minSize = 0;
    inst.genderRule = { mode: 'hard', perClass: { M: { min: 0, max: 2 }, F: { min: 0, max: 40 } } };
    const hard = validateHard(inst, assignment);
    const codes = new Set(hard.violations.map((v) => v.code));
    for (const code of ['MUST_SEPARATE_VIOLATION', 'MUST_TOGETHER_VIOLATION', 'FIXED_VIOLATION', 'CAPACITY_VIOLATION', 'GENDER_RULE_VIOLATION']) assert.ok(codes.has(code), code);
    assert.ok(hard.violations.some((v) => /must_separate\|/.test(v.message)), '검증기 원문에는 내부 키가 들어 있다');
    const lines = violationLines(hard.violations, names);
    assert.ok(lines.length >= 5);
    for (const t of lines) assertTeacherText(t);
    const fixedLine = violationText(hard.violations.find((v) => v.code === 'FIXED_VIOLATION'), names);
    assert.ok(fixedLine.includes(L.studentFull(d)) && fixedLine.includes(L.target(classIds[0])) && fixedLine.includes('고정'), fixedLine);

    // 배정표 자체가 어긋난 경우와 모르는 종류
    const broken = { ...assignment, [a]: 'N99', '없는학생': classIds[0] };
    delete broken[b];
    const hard2 = validateHard(instance, [...Object.entries(broken).map(([studentId, classId]) => ({ studentId, classId })), { studentId: c, classId: classIds[1] }]);
    for (const code of ['UNKNOWN_CLASS', 'UNKNOWN_STUDENT', 'MISSING_ASSIGNMENT', 'DUPLICATE_ASSIGNMENT']) assert.ok(hard2.violations.some((v) => v.code === code), code);
    for (const v of hard2.violations) assertTeacherText(violationText(v, names), v.code);
    assertTeacherText(violationText({ code: 'EXCLUDED_ASSIGNED', studentIds: [a] }, names));
    assert.equal(violationText({ code: 'NEW_CODE', message: 'N1 raw|key' }, names), GENERIC_VIOLATION_TEXT);
  });

  it('화면 파일이 계산 쪽 원문(message·code)을 그대로 그리지 않는다(소스 확인)', () => {
    const banner = src('ui/components/StatusBanner.jsx');
    assert.ok(!/\.message/.test(banner), 'StatusBanner 는 message 를 쓰지 않는다');
    assert.ok(!/withNames/.test(banner));
    assert.match(banner, /preflightIssueLines\(/);
    const s9 = src('ui/screens/S9Finalize.jsx');
    assert.ok(!/v\.message/.test(s9), 'S9 위반 목록은 message 를 쓰지 않는다');
    assert.match(s9, /violationLines\(fc\.violations, names\)/);
    const s1 = src('ui/screens/S1Setup.jsx');
    assert.ok(!/e\.message \?\? e\.code/.test(s1), 'S1 설정 오류는 message·code 를 쓰지 않는다');
    assert.match(s1, /projectErrorLines\(state\.projectErrors, project/);
    assert.match(s1, /최소 인원\(\{rule\.perClass\[g\]\.min\}명\)이 최대 인원/, '남녀 수 칸 바로 아래에서도 알려 준다');
  });

  it('다른 기기 연결 안내에 기술 이름이 나오지 않는다', () => {
    for (const [code, text] of Object.entries(RTC_ERRORS)) assert.ok(!/WebRTC|ICE|SDP/i.test(text), `${code}: ${text}`);
    // 전자칠판 창 연결·파일 암호화를 못 쓰는 브라우저 안내, 명단 읽기 안내에도 기술 이름을 쓰지 않는다
    for (const Cls of [BoardBroadcaster, BoardDisplay]) {
      assert.throws(() => new Cls({ channelName: 'x', BroadcastChannelImpl: null }), (e) => {
        assert.equal(e.code, 'BROADCAST_UNSUPPORTED');
        assert.ok(e.message.includes('전자칠판') && !/[A-Za-z]{2,}/.test(e.message), e.message);
        return true;
      });
    }
    assert.ok(!/WebCrypto 를|localhost/.test(src('core/crypto/crypto_pack.mjs')));
    assert.ok(!/내부 학생 ID/.test(src('core/importers/roster.mjs')));
  });
});

// ---------------------------------------------------------------------------
// 결함 3 — 세기가 다른 같은 방향 관계의 학생 이름
// ---------------------------------------------------------------------------

describe('neon-fix 3. 겹쳐 들어온 관계(세기 다름)에서 두 학생 이름이 정상으로 나온다', () => {
  it('검수 재현: 1반은 필수 분리, 2반은 분리 권장 → pairKey 를 나눠 두 학생의 반·번호·이름을 찾는다', () => {
    const demo = createDemoData('coordinator');
    const project = demo.project;
    const a = idsOf(project, 'C1')[0], b = idsOf(project, 'C2')[0];
    const collector = new Collector(project);
    const submit = (cid, type) => {
      const draft = createDraftSubmission(buildClassPackage(project, cid));
      for (const e of draft.evaluations) e.reviewed = true;
      if (type) addRelation(draft, { relationType: type, studentIds: [a, b] });
      assert.equal(markSubmitted(draft).ok, true);
      assert.equal(collector.ingest(draft).accepted, true);
    };
    submit('C1', 'must_separate'); submit('C2', 'prefer_separate');
    const mism = collector.merge().warnings.filter((w) => w.code === 'STRENGTH_MISMATCH');
    assert.equal(mism.length, 1);
    const L = lookupsOf(project);
    // 고치기 전 화면 코드(split('|'))로는 이름을 찾지 못했다
    assert.deepEqual(String(mism[0].pairKey).split('|').map(L.studentFull), ['(명단에 없는 학생)']);
    const names = splitMemberKey(mism[0].pairKey).map(L.studentFull);
    assert.equal(names.length, 2);
    assert.deepEqual([...names].sort(), [L.studentFull(a), L.studentFull(b)].sort());
    for (const n of names) assert.ok(!n.includes('명단에 없는'), n);
  });

  it('splitMemberKey 는 memberKey 의 반대다 · S3 화면은 그 함수를 쓴다', () => {
    assert.deepEqual(splitMemberKey(memberKey(['stu-0011', 'stu-0001'])), ['stu-0001', 'stu-0011']);
    assert.deepEqual(splitMemberKey(memberKey(['c', 'a', 'b'])), ['a', 'b', 'c']);
    assert.deepEqual(splitMemberKey(''), []);
    assert.deepEqual(splitMemberKey(null), []);
    const s3 = src('ui/screens/S3Collect.jsx');
    assert.match(s3, /splitMemberKey\(pk\)\.map\(L\.studentFull\)/);
    assert.ok(!/split\('\|'\)/.test(s3));
  });
});

// ---------------------------------------------------------------------------
// 결함 4 — S9 게시용/교사용 열 안내 = 실제 파일 열
// ---------------------------------------------------------------------------

describe('neon-fix 4. 확정·출력 화면의 열 안내가 실제 내려받는 파일과 같다', () => {
  it('화면 안내 문장에 적힌 열 = 실제 CSV 머리글', () => {
    const { project, instance } = demoInstance();
    const demo = createDemoData('coordinator');
    const collector = new Collector(demo.project);
    for (const sub of demo.submissions) collector.ingest(structuredClone(sub));
    for (const c of collector.dashboard().conflicts) if (c.status === 'open') collector.resolveConflict(c.conflictKey, { keepRelationKeys: [c.relationKeys[0]], resolvedBy: '시험 담당자', note: '시험' });
    const snapshot = collector.createSnapshot().snapshot;
    const ids = instance.classes.map((c) => c.classId);
    const assignment = Object.fromEntries(project.students.filter((s) => !s.excluded).map((s, i) => [s.studentId, ids[i % ids.length]]));
    const hostState = { project, snapshot, plan: { planId: 'p', version: 0, assignment } };
    const header = (kind) => {
      const r = exportAssignment(hostState, { kind, format: 'csv' });
      assert.equal(r.ok, true, r.message);
      const first = new TextDecoder().decode(r.bytes).replace(/^﻿/, '').split(/\r?\n/)[0];
      assert.equal(first, r.columns.join(','));
      return r.columns;
    };
    const pub = header('public'), teacher = header('teacher');
    assert.deepEqual(pub, ['새 반', '새 번호', '이름']);
    assert.deepEqual(teacher, ['새 반', '새 번호', '이름', '성별', '이전 반', '이전 번호']);

    const s9 = src('ui/screens/S9Finalize.jsx');
    const noteOf = (kind) => new RegExp(`data-export-columns="${kind}">([^<]+)<`).exec(s9)?.[1] ?? '';
    const pubNote = noteOf('public'), teacherNote = noteOf('teacher');
    assert.ok(pubNote.startsWith(`${pub.join('·')}만 들어갑니다.`), pubNote);
    // 게시용 파일에 없는 열은 "들어가지 않습니다" 쪽에만 적혀 있어야 한다
    const [inPart, outPart] = pubNote.split('들어갑니다.');
    for (const label of Object.values(EXPORT_COLUMN_LABELS)) {
      if (pub.includes(label)) assert.ok(inPart.includes(label), label);
      else assert.ok(!inPart.includes(label), `게시용에 없는 열(${label})이 들어간다고 적혀 있다`);
    }
    for (const label of ['성별', '이전 반', '이전 번호', '등급', '성적']) assert.ok(outPart.includes(label), label);
    assert.ok(teacherNote.startsWith(`기본으로 ${teacher.join('·')}가 들어갑니다.`), teacherNote);
    assert.ok(!/게시용과 같은 열/.test(s9), '교사용 기본이 게시용과 같다는 틀린 안내가 없어야 한다');
  });
});

// ---------------------------------------------------------------------------
// 결함 5 + 경미 권고 — 가이드
// ---------------------------------------------------------------------------

describe('neon-fix 5. 담임 가이드 5단계에서 찾은 학생을 누를 수 있다 · 코치 바가 긴 패널을 가리지 않는다', () => {
  it('s2-relation-search 표식이 검색 칸·찾은 학생 목록·[관계 등록] 버튼을 함께 감싼다', () => {
    assert.ok(TOUR_CONTRACT_IDS.includes('s2-relation-search'));
    const step = COACH_TRACKS.homeroom.steps.find((s) => s.id === 'home-05-relation');
    assert.deepEqual(step.spot, [tourSelector('s2-relation-search')]);
    assert.ok(step.body.join(' ').includes('가상학생059'));
    const s2 = src('ui/screens/S2Homeroom.jsx');
    assert.equal(s2.split('data-tour="s2-relation-search"').length, 2, '표식은 한 곳에만');
    assert.ok(!/<input[^>]*data-tour="s2-relation-search"/.test(s2), '검색 칸 한 칸에만 붙이면 아래 목록이 어두운 막에 가린다');
    const open = s2.indexOf('<div class="stack" data-tour="s2-relation-search">');
    assert.ok(open > 0);
    // 감싼 div 의 닫는 자리 찾기(같은 깊이의 </div>)
    let depth = 0, close = -1;
    const re = /<div\b|<\/div>/g;
    re.lastIndex = open;
    for (let m = re.exec(s2); m; m = re.exec(s2)) {
      depth += m[0] === '</div>' ? -1 : 1;
      if (depth === 0) { close = m.index; break; }
    }
    const inside = s2.slice(open, close);
    for (const needle of ['id="s2-rel-q"', 'aria-label="찾은 학생"', '고른 학생', '>관계 등록</button>']) assert.ok(inside.includes(needle), `${needle} 이(가) 표식 안에 있어야 한다`);
  });

  it('코치 바 자리: 아래 → 위 → 대상 옆(겹치지 않는 폭)', () => {
    const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
    const base = { barHeight: 273, viewportWidth: 1280, viewportHeight: 720, topReserved: 56 };
    assert.deepEqual(coachBarDock({ hole: null, ...base }), { side: 'bottom', sideWidth: null });
    assert.deepEqual(coachBarDock({ hole: rect(100, 100, 300, 100), ...base }), { side: 'bottom', sideWidth: null });
    assert.deepEqual(coachBarDock({ hole: rect(100, 600, 300, 60), ...base }), { side: 'top', sideWidth: null });
    // 검수 재현(1280×720): 오른쪽 긴 패널(슬라이더 594px, 미리보기 패널) → 왼쪽에 두고 패널과 겹치지 않는다
    const right = coachBarDock({ hole: rect(830, 90, 430, 594), ...base });
    assert.equal(right.side, 'left');
    assert.ok(16 + right.sideWidth <= 830 - 12, '바의 오른쪽 끝이 대상 왼쪽 끝을 넘지 않는다');
    assert.ok(right.sideWidth >= 340);
    const left = coachBarDock({ hole: rect(20, 90, 430, 594), ...base });
    assert.equal(left.side, 'right');
    assert.ok(1280 - 16 - left.sideWidth >= 450 + 12);
    // 화면을 거의 다 차지하면 옆에도 자리가 없다 → 아래(접기 버튼으로 줄일 수 있음)
    assert.deepEqual(coachBarDock({ hole: rect(10, 60, 1260, 650), ...base }), { side: 'bottom', sideWidth: null });
    assert.equal(coachBarDock({ hole: rect(400, 90, 800, 600), ...base, viewportWidth: 1280 }).side, 'left');
    const overlay = src('ui/tutorial/TourOverlay.jsx');
    assert.match(overlay, /설명 접기/);
    assert.match(overlay, /coachBarDock\(/);
    const css = src('ui/tutorial/tutorial.css');
    assert.match(css, /\.tcoach\.is-left/);
  });

  it('담당자 가이드 10단계: 꺼져 보이는 [전자칠판 창 열기] 버튼의 이유를 알려 준다', () => {
    const step = COACH_TRACKS.coordinator.steps.find((s) => s.id === 'coord-10-finish');
    assert.ok(step.body.join(' ').includes('[협의회 열기]'));
  });

  it('슬라이더 줄의 등급 이름을 화면 낭독기가 두 번 읽지 않는다 · 새 성적표를 읽을 때 앞 과목 선택을 버린다', () => {
    assert.match(src('ui/components/GradeSlider.jsx'), /<GradeToken grade=\{g\} bare \/>/);
    assert.match(src('ui/components/common.jsx'), /bare \? null : <span class="sr-only">/);
    assert.match(src('ui/screens/S1Setup.jsx'), /setSubjects\(null\); return actions\.importScoresInput\(input, \{ fileName, subjects: null, direction \}\)/);
  });
});

describe('Neon 2라운드 신규 결함 1 — previewOp 권장 관계 경고의 relationKey(|) 파싱 회귀', async () => {
  const { toEngineInstance } = await import('../../src/core/adapter/toEngineInstance.mjs');
  const { previewOp } = await import('../../src/core/editor/preview.mjs');
  const { Collector } = await import('../../src/core/collect/collector.mjs');

  it('toEngineInstance 의 relationKey(prefer_together|id1+id2 등)를 거쳐도 두 학생 이름과 동반/분리 유형이 정확히 표시된다', () => {
    const students = [
      { studentId: 'demo-0001', currentClassId: 'C1', currentNumber: 1, name: '김하늘', gender: 'M', score: 80, scores: { 국어: 80, 수학: 80, 영어: 80 } },
      { studentId: 'demo-0002', currentClassId: 'C1', currentNumber: 2, name: '이바다', gender: 'F', score: 80, scores: { 국어: 80, 수학: 80, 영어: 80 } },
      { studentId: 'demo-0003', currentClassId: 'C1', currentNumber: 3, name: '박솔', gender: 'M', score: 80, scores: { 국어: 80, 수학: 80, 영어: 80 } },
      { studentId: 'demo-0004', currentClassId: 'C1', currentNumber: 4, name: '최노을', gender: 'F', score: 80, scores: { 국어: 80, 수학: 80, 영어: 80 } },
    ];
    const project = {
      kind: 'Project', formatVersion: 1,
      projectId: 'p-r2', rosterVersion: 'r1', rubricVersion: 'v1',
      currentClasses: [{ currentClassId: 'C1', label: '1반' }],
      targetClassSettings: {
        classIds: ['N1', 'N2'],
        classes: [
          { classId: 'N1', name: '새 1반', minSize: 1, maxSize: 3 },
          { classId: 'N2', name: '새 2반', minSize: 1, maxSize: 3 },
        ],
      },
      academicSettings: { enabled: true, subjects: ['국어', '수학', '영어'], direction: 'higher_better', aggregate: 'mean_of_available', minSubjects: 3 },
      students,
      fixedAssignments: [],
      optionalRuleSlots: [],
    };
    const col = new Collector(project);
    const sub = {
      kind: 'HomeroomSubmission', formatVersion: 1, projectId: 'p-r2', rosterVersion: 'r1', rubricVersion: 'v1',
      currentClassId: 'C1', submissionVersion: 1, status: 'submitted', savedAt: '2026-12-16T00:00:00Z', submittedAt: '2026-12-16T00:00:00Z',
      evaluations: students.map((s) => ({ studentId: s.studentId, currentClassId: 'C1', schoolLifeGrade: 0, reviewed: true })),
      relations: [
        { relationId: 'r-tog', studentIds: ['demo-0001', 'demo-0002'], relationType: 'prefer_together', sourceClassId: 'C1' },
        { relationId: 'r-sep', studentIds: ['demo-0001', 'demo-0003'], relationType: 'prefer_separate', sourceClassId: 'C1' },
        { relationId: 'r-neg', studentIds: ['demo-0002', 'demo-0004'], relationType: 'mutual_negative', sourceClassId: 'C1' },
      ],
      reviewedCount: 4,
    };
    assert.equal(col.ingest(sub).accepted, true);
    const snap = col.createSnapshot().snapshot;
    const res = toEngineInstance(project, snap);
    assert.equal(res.ok, true);
    const inst = res.instance;
    // 초기 배정: N1=[1,2], N2=[3,4] -> 권장 동반(1,2) 충족, 권장 분리(1,3) 충족, 상호 부정(2,4) 충족
    const asg = { 'demo-0001': 'N1', 'demo-0002': 'N1', 'demo-0003': 'N2', 'demo-0004': 'N2' };
    // 1번(N1) ↔ 4번(N2) 교환 -> N1=[4,2](상호 부정 2-4 깨짐), N2=[3,1](권장 동반 1-2 깨짐 + 권장 분리 1-3 깨짐)
    const pv = previewOp(inst, asg, {
      command: 'SWAP',
      sideA: { fromClassId: 'N1', studentIds: ['demo-0001'] },
      sideB: { fromClassId: 'N2', studentIds: ['demo-0004'] },
      toClassIdForA: 'N2',
      toClassIdForB: 'N1',
    });
    const tog = pv.warnings.find((w) => w.code === 'PREFER_TOGETHER_BROKEN');
    const seps = pv.warnings.filter((w) => w.code === 'PREFER_SEPARATE_BROKEN');
    assert.ok(tog, 'PREFER_TOGETHER_BROKEN 경고가 나와야 함');
    assert.deepEqual(tog.studentIds, ['demo-0001', 'demo-0002']);
    assert.equal(tog.text, '김하늘·이바다의 동반 배정 권장이 깨집니다.');
    assert.equal(seps.length, 2, 'prefer_separate 및 mutual_negative 2건 모두 감지');
    const texts = seps.map((w) => w.text);
    assert.ok(texts.includes('김하늘·박솔의 분리 권장이 깨집니다.'), texts.join(' / '));
    assert.ok(texts.includes('이바다·최노을의 분리 권장이 깨집니다.'), texts.join(' / '));
    for (const w of [tog, ...seps]) {
      assert.ok(!w.text.includes('demo-'), `내부 ID 노출 금지: ${w.text}`);
      assert.ok(!w.text.includes('|') && !w.text.includes('+'), `구분자 노출 금지: ${w.text}`);
    }
  });
});
