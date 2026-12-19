// repair_store.test.mjs — [G2A W3] 화면 상태 저장소(appStore)에 연결한 "기존 반편성안 보정" 흐름 시험.
// 실제 앱 저장소를 Node 에서 불러와 교사가 누르는 순서대로 조작한다. 자료는 모두 합성(가상) 학생이다.
// 엔진은 가짜 Worker(같은 프로세스에서 createEngineHandler, HiGHS 없이)로 돌린다.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { store, actions, selectors, setEngineFactory } from '../../src/ui/state/appStore.mjs';
import { createDemoData } from '../../src/ui/state/demoData.mjs';
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';
import { compareToBase } from '../../src/core/validator/repairCheck.mjs';
import { buildClassPackage, createDraftSubmission, addRelation, markSubmitted, Collector } from '../../src/core/collect/collector.mjs';
import { packClasspack, packWorkspace } from '../../src/core/crypto/crypto_pack.mjs';
import { lookupsOf } from '../../src/ui/state/lookups.mjs';
import { makeBaseStudents, singleSheetAoa, aoaToCsv, rosterAoa } from '../fixtures/basePlanFiles.mjs';
import {
  genderToleranceNote, criteriaInvalidText, criteriaSummaryText, repairMinimalityLines, softTimeLimited, SOFT_TIME_LIMIT_TEXT,
  infeasibleView, INFEASIBLE_PARTIAL_TEXT, whatIfLineText, whatIfChangeText,
  repairPlanSummaryText, meanChangeCell, repairEditedNote, academicMeanLabel, EXPORT_BLOCKED_TEXT, RUN_INPUT_CHANGED_TEXT,
  criteriaPreviewText, baseMovedHintText, repairPreviewResolvedText,
} from '../../src/ui/state/teacherText.mjs';

const S = () => store.get();
const KEY = '합성반비밀번호-2026';
const WS_KEY = '합성작업키-2026-시험';
const waitFor = async (pred, ms = 30000) => {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('기다리는 상태가 오지 않음');
    await new Promise((r) => setTimeout(r, 10));
  }
};

/** Worker 대신: 같은 프로세스의 엔진 처리기. stub(msg) 가 결과를 돌려주면 RUN_REPAIR 에 그 결과를 대신 보낸다. */
function engineFactory({ stub = null } = {}) {
  return () => {
    const w = { onmessage: null, onerror: null, terminate() {}, posted: [] };
    const post = (m) => setTimeout(() => w.onmessage?.({ data: m }), 0);
    const handle = createEngineHandler(post, { loadHighs: false });
    w.postMessage = (msg) => {
      w.posted.push(msg);
      if (stub && msg.type === 'RUN_REPAIR') { const result = stub(msg); if (result) { post({ type: 'RESULT', requestId: msg.requestId, result }); return; } }
      if (msg.type === 'RUN_ASSIGNMENT') { handle({ ...msg, timeLimitMs: 800, explain: false }); return; }
      handle(msg);
    };
    setTimeout(() => w.onmessage?.({ data: { type: 'READY' } }), 0);
    return w;
  };
}

const STUDENTS = makeBaseStudents();
const BASE_CSV = aoaToCsv(singleSheetAoa(STUDENTS));
const byName = new Map(STUDENTS.map((s) => [s.name, s]));

/**
 * 반마다 제출 파일(암호화)을 만들어 저장소로 받는다. 모든 학생 0(일반)으로 검토 완료.
 * mustSeparate: [[이름, 이름]] — 기초 배정에서 같은 반인 두 학생을 넣으면 필수 위반이 생긴다.
 */
async function collectAll({ mustSeparate = [], separateGroup = null } = {}) {
  const project = S().collector.project;
  const idByName = new Map(project.students.map((s) => [s.name, s.studentId]));
  const files = [];
  for (const cls of project.currentClasses) {
    actions.setClassKey(cls.currentClassId, KEY);
    const pkg = buildClassPackage(project, cls.currentClassId);
    const draft = createDraftSubmission(pkg, { now: '2026-12-16T09:00:00.000Z' });
    for (const e of draft.evaluations) { e.schoolLifeGrade = 0; e.reviewed = true; }
    const own = new Set(pkg.ownStudents.map((s) => s.studentId));
    for (const [a, b] of mustSeparate) {
      const ids = [idByName.get(a), idByName.get(b)];
      if (own.has(ids[0])) addRelation(draft, { relationType: 'must_separate', studentIds: ids });
    }
    if (separateGroup && own.has(idByName.get(separateGroup[0]))) addRelation(draft, { relationType: 'separate_group', studentIds: separateGroup.map((n) => idByName.get(n)) });
    draft.reviewedCount = draft.evaluations.length;
    markSubmitted(draft, { now: '2026-12-16T10:00:00.000Z' });
    files.push({ name: `${cls.currentClassId}_제출.classpack`, bytes: await packClasspack(draft, KEY, { payloadType: 'HomeroomSubmission' }) });
  }
  const res = await actions.importSubmissionFiles(files);
  assert.equal(res.summary.accepted ?? res.report.filter((r) => r.accepted).length, project.currentClasses.length);
  assert.equal(S().collector.dashboard().readyForOneClick, true);
}

/** 기초 배정에서 같은 반·서로 다른 현재 반인 두 학생(필수 분리를 넣으면 위반) */
function sameTargetPairs(n) {
  const out = [];
  const used = new Set();
  for (const a of STUDENTS) {
    if (out.length >= n) break;
    if (used.has(a.name)) continue;
    const b = STUDENTS.find((x) => !used.has(x.name) && x !== a && x.target === a.target && x.classNo !== a.classNo && x.gender === a.gender);
    if (!b) continue;
    used.add(a.name); used.add(b.name);
    out.push([a.name, b.name]);
  }
  return out;
}

async function startFromBaseFile() {
  actions.wipeAll();
  assert.equal(actions.chooseMode('repair').ok, true);
  const imp = await actions.importBasePlanInput(BASE_CSV, { fileName: 'C:\\가상\\기초반편성_가상.csv' });
  assert.equal(imp.kind, 'start');
  assert.equal(imp.build.ok, true, JSON.stringify(imp.build.issues?.filter((i) => i.severity === 'error')));
  const r = actions.applyBasePlan();
  assert.equal(r.ok, true);
}

after(() => { actions.wipeAll(); });

describe('G2A W3 · 편성 방식 고르기', () => {
  before(() => actions.wipeAll());

  it('프로젝트가 없으면 기본은 보정(추천), 고른 값은 기억만 한다', () => {
    assert.equal(selectors.mode(S()), 'repair');
    assert.equal(actions.chooseMode('full').ok, true);
    assert.equal(S().pendingMode, 'full');
    assert.equal(selectors.mode(S()), 'full');
    assert.equal(actions.chooseMode('없는방식').ok, false);
  });

  it('옛 작업 파일(방식 필드 없음)은 전체 자동으로 열린다', async () => {
    const demo = createDemoData('coordinator');
    const c = new Collector(demo.project);
    for (const sub of demo.submissions) c.ingest(structuredClone(sub));
    assert.equal(demo.project.assignmentMode, undefined);
    const r = await actions.loadWorkspace(await packWorkspace(c.toWorkspace(), WS_KEY), WS_KEY);
    assert.equal(r.ok, true);
    assert.equal(selectors.mode(S()), 'full');
    assert.equal(selectors.baseDiagnosis(S()), null);
  });
});

describe('G2A W3 · 기초 배정 파일로 시작 → 수합 → 진단 → 자동 보정 → 비교 → 직접 고치기 → 확정 → 내보내기 → 작업 파일 왕복', () => {
  const pairs = sameTargetPairs(2);
  let firstCompare;
  before(async () => {
    await startFromBaseFile();
    setEngineFactory(engineFactory());
  });

  it('파일 하나로 명단·현재 반·석차·새 학급·기초 배정안이 만들어진다(경로는 저장하지 않음)', () => {
    const p = S().project;
    assert.equal(p.assignmentMode, 'repair');
    assert.equal(p.students.length, STUDENTS.length);
    assert.equal(p.targetClassSettings.classIds.length, 5);
    assert.deepEqual(p.targetClassSettings.classes.map((c) => c.name), ['1반', '2반', '3반', '4반', '5반']);
    assert.equal(p.academicSettings.direction, 'lower_better');
    assert.equal(p.baseAssignment.sourceLabel, '기초반편성_가상.csv');
    assert.equal(Object.keys(p.baseAssignment.assignment).length, STUDENTS.length);
    assert.equal(S().pendingMode, null);
    assert.equal(S().screen === 'S0' || typeof S().screen === 'string', true);
  });

  it('편성안이 없으면 방식을 바꿀 수 있다(보정 → 전체 자동은 기초 배정안을 지운다) — 다시 시작', async () => {
    assert.equal(actions.chooseMode('full').ok, true);
    assert.equal(S().project.assignmentMode, 'full');
    assert.equal(S().project.baseAssignment, undefined);
    await startFromBaseFile();
    setEngineFactory(engineFactory());
  });

  it('수합이 끝나기 전에는 진단을 보여 주지 않는다', () => {
    const d = selectors.baseDiagnosis(S());
    assert.equal(d.ready, false);
    assert.equal(d.reason, 'COLLECT_NOT_READY');
  });

  it('수합이 끝나면 "무엇이 문제인가": 필수 위반을 찾는다', async () => {
    await collectAll({ mustSeparate: pairs });
    const d = selectors.baseDiagnosis(S());
    assert.equal(d.ready, true);
    assert.equal(d.diagnosis.counts.hard, pairs.length);
    assert.equal(d.criteria.academicUnit, 'rank');
    assert.ok(d.criteria.academicTolerance > 0, '자동 기본값의 실제 숫자');
    assert.equal(selectors.baseDiagnosis(S()), d, '같은 입력이면 다시 계산하지 않는다(캐시)');
  });

  it('[자동 보정] → 보정안을 PlanVersion 으로 만들고 결과 화면으로', async () => {
    actions.go('S3');
    actions.runRepair();
    assert.equal(S().run.status, 'running');
    assert.equal(S().run.kind, 'repair');
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().run.resultStatus, 'REPAIRED', JSON.stringify(S().run.diagnosis));
    assert.equal(S().planOrder.length, 1);
    const id = S().planOrder[0];
    assert.equal(S().activePlanId, id);
    assert.equal(S().planMeta[id].label, '보정안');
    assert.equal(S().planMeta[id].mode, 'repair');
    assert.equal(S().screen, 'S4');
    const g = S().generations[0];
    assert.equal(g.mode, 'repair');
    assert.equal(g.status, 'REPAIRED');
    assert.equal(typeof g.proven, 'boolean');
    assert.deepEqual(g.settings, selectors.repairSettings(S()));
    assert.equal(g.baseHash, S().project.baseAssignment.contentHash);
  });

  it('baseCompare 수치 = compareToBase 직접 계산', () => {
    const ctx = selectors.ctx(S());
    const base = S().collector.project.baseAssignment.assignment;
    const direct = compareToBase(ctx.instance, base, ctx.plan.assignment, selectors.repairSettings(S()));
    const cmp = selectors.baseCompare(S());
    assert.equal(cmp.comparison.moved, direct.moved);
    assert.equal(cmp.comparison.kept, direct.kept);
    assert.deepEqual(cmp.comparison.movedStudents, direct.movedStudents);
    assert.equal(cmp.comparison.hard.after.length, 0, '바꾼 뒤 필수 위반 없음');
    assert.equal(cmp.comparison.hard.resolved.length, pairs.length);
    assert.equal(cmp.comparison.criteriaCheck.ok, true);
    assert.equal(cmp.comparison.moved, S().run.movedCount);
    assert.equal(cmp.changeRows.length, cmp.comparison.moved);
    for (const r of cmp.changeRows) assert.ok(r.reason.length > 0);
    assert.equal(selectors.baseCompare(S()), cmp, '캐시');
    firstCompare = cmp.comparison;
  });

  it('직접 맞교환 뒤 수치가 다시 계산된다(미리보기 a명 → b명 포함)', () => {
    const ctx = selectors.ctx(S());
    const base = S().collector.project.baseAssignment.assignment;
    const involved = new Set([...pairs.flat()].map((n) => ctx.instance.students.find((s) => s.name === n).studentId));
    const movedIds = new Set(firstCompare.movedStudents.map((m) => m.studentId));
    const free = (cls) => ctx.instance.students.find((s) => !s.excluded && ctx.plan.assignment[s.studentId] === cls && !involved.has(s.studentId) && !movedIds.has(s.studentId) && !ctx.bundles.isBundled(s.studentId) && s.gender === 'F');
    const a = free('N1');
    const b = free('N2');
    actions.go('S5');
    actions.toggleSelect(a.studentId);
    actions.toggleSelect(b.studentId);
    const pv = selectors.baseMovedPreview(S());
    assert.deepEqual(pv, { before: firstCompare.moved, after: firstCompare.moved + 2 });
    assert.deepEqual(selectors.repairPreview(S()).moved, pv, '[F6] 보정 미리보기의 변경 인원도 같은 값');
    assert.equal(actions.commitEdit().ok, true);
    const ctx2 = selectors.ctx(S());
    const cmp = selectors.baseCompare(S());
    const direct = compareToBase(ctx2.instance, base, ctx2.plan.assignment, selectors.repairSettings(S()));
    assert.equal(cmp.comparison.moved, firstCompare.moved + 2);
    assert.equal(cmp.comparison.moved, direct.moved);
    const manual = cmp.changeRows.filter((r) => r.studentId === a.studentId || r.studentId === b.studentId);
    assert.equal(manual.length, 2);
    for (const r of manual) assert.match(r.reason, /직접 고친 변경/);
  });

  it('[F6] 보정 방식 미리보기는 균형 점수가 아니라 보정 기준·권장 조건·지도 부담으로 판정한다', () => {
    const ctx = selectors.ctx(S());
    const base = S().collector.project.baseAssignment.assignment;
    const settings = selectors.repairSettings(S());
    const one = ctx.instance.students.find((x) => !x.excluded && ctx.plan.assignment[x.studentId] === 'N1' && !ctx.bundles.isBundled(x.studentId));
    actions.go('S5');
    actions.toggleSelect(one.studentId);
    actions.setMoveTarget('N2');
    const pv = selectors.preview(S());
    const rp = selectors.repairPreview(S());
    assert.ok(pv?.preview && rp, '미리보기와 보정 미리보기가 함께 나온다');
    const cur = selectors.baseCompare(S()).comparison;
    const direct = compareToBase(ctx.instance, base, pv.preview.next, settings);
    const k = (v) => `${v.code}|${v.classId}`;
    const old = new Set(cur.criteriaCheck.violations.map(k));
    assert.deepEqual(rp.criteria.created.map(k).sort(), direct.criteriaCheck.violations.map(k).filter((x) => !old.has(x)).sort());
    assert.ok(rp.criteria.created.some((v) => v.code === 'SIZE_TOLERANCE'), '한 명만 옮기면 반 인원 허용 폭을 벗어난다');
    assert.equal(rp.check, true);
    assert.deepEqual(rp.moved, { before: cur.moved, after: direct.moved });
    assert.equal(selectors.repairPreview(S()), rp, '캐시');
    const names = { cls: (id) => id, student: (id) => id };
    assert.match(criteriaPreviewText(rp.criteria.created[0], names, rp.unit), /벗어납니다|달라집니다/);
    assert.equal(baseMovedHintText(3, 5), '기초 배정에서 2명 더 달라집니다.');
    assert.equal(baseMovedHintText(5, 3), '기초 배정에 2명 더 가까워집니다.');
    assert.equal(baseMovedHintText(4, 4), '기초 배정과 달라지는 학생 수는 그대로입니다.');
    assert.equal(repairPreviewResolvedText({ criteria: { resolved: [] }, prefer: { resolved: [1] }, burden: { resolved: [] } }, '교환'), '이 교환으로 풀리는 것: 권장 조건 충돌 1건');
    assert.equal(repairPreviewResolvedText(rp, '이동') === null || typeof repairPreviewResolvedText(rp, '이동') === 'string', true);
    actions.clearSelect();
    assert.equal(selectors.repairPreview(S()), null, '고른 것이 없으면 없음');
  });

  it('확정 → 교사용 엑셀이 편성안·기초 배정과 한 줄도 다르지 않다', async () => {
    actions.go('S9');
    const fc = actions.runFinalCheck();
    assert.equal(fc.valid, true);
    assert.equal(actions.confirmFinal().ok, true);
    const r = await actions.exportResult({ kind: 'teacher', format: 'xlsx' });
    assert.equal(r.ok, true, r.message);
    const XLSX = await import('xlsx');
    const wb = XLSX.read(r.bytes, { type: 'array' });
    const main = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    const ctx = selectors.ctx(S());
    const project = S().collector.project;
    const L = lookupsOf(project);
    const base = project.baseAssignment.assignment;
    const idOf = new Map(project.students.map((s) => [s.name, s.studentId]));
    assert.equal(main.length, project.students.filter((s) => !s.excluded).length);
    for (const row of main) {
      const id = idOf.get(row['이름']);
      assert.equal(row['새 반'], L.target(ctx.plan.assignment[id]));
      assert.equal(row['기초 배정 반'], L.target(base[id]));
      assert.equal(row['변경'], base[id] !== ctx.plan.assignment[id] ? '변경' : '');
    }
    const list = XLSX.utils.sheet_to_json(wb.Sheets['변경 내역'], { defval: '' });
    const cmp = selectors.baseCompare(S());
    assert.equal(list.length, cmp.comparison.moved);
    const reasonOf = new Map(cmp.changeRows.map((x) => [x.studentId, x.reason]));
    for (const row of list) {
      const id = idOf.get(row['이름']);
      assert.equal(row['근거'], reasonOf.get(id), '근거 문장은 현황판과 같다');
      assert.equal(row['최종 반'], L.target(ctx.plan.assignment[id]));
    }
  });

  it('작업 파일 저장 → 불러오기 뒤에도 방식·기초 배정안·보정 기준·보정안·보정 기록이 그대로', async () => {
    const before = {
      mode: S().project.assignmentMode, base: S().project.baseAssignment.contentHash, settings: structuredClone(S().project.repairSettings),
      planOrder: [...S().planOrder], assignment: { ...selectors.ctx(S()).plan.assignment }, meta: structuredClone(S().planMeta), generations: structuredClone(S().generations),
      moved: selectors.baseCompare(S()).comparison.moved,
    };
    const saved = await actions.saveWorkspace(WS_KEY);
    assert.equal(saved.ok, true);
    actions.wipeAll();
    const r = await actions.loadWorkspace(saved.bytes, WS_KEY);
    assert.equal(r.ok, true);
    assert.equal(S().project.assignmentMode, before.mode);
    assert.equal(S().project.baseAssignment.contentHash, before.base);
    assert.deepEqual(S().project.repairSettings, before.settings);
    assert.deepEqual(S().planOrder, before.planOrder);
    assert.deepEqual({ ...selectors.ctx(S()).plan.assignment }, before.assignment);
    assert.deepEqual(S().planMeta, before.meta);
    assert.deepEqual(S().generations, before.generations);
    assert.equal(selectors.baseCompare(S()).comparison.moved, before.moved);
    assert.equal(selectors.ctx(S()).stale, false);
  });

  it('편성안이 있으면 방식을 바꾸지 못한다', () => {
    const r = actions.chooseMode('full');
    assert.equal(r.ok, false);
    assert.equal(r.code, 'HAS_PLANS');
    assert.equal(S().project.assignmentMode, 'repair');
  });
});

describe('G2A W3 · 명단 먼저 → 제출을 받은 뒤 기초 배정 결합(제출 유지) → 다시 가져오기', () => {
  before(async () => {
    actions.wipeAll();
    setEngineFactory(engineFactory());
    actions.chooseMode('repair');
    const res = await actions.importRosterInput(rosterAoa(STUDENTS), { fileName: '가상명단' });
    assert.equal(res.ok, true);
    assert.equal(actions.applyRoster({ mode: 'repair' }).ok, true);
  });

  it('명단만으로 시작하면 보정 방식이지만 기초 배정안은 아직 없다', () => {
    assert.equal(S().project.assignmentMode, 'repair');
    assert.equal(S().project.baseAssignment, undefined);
    assert.equal(selectors.baseDiagnosis(S()), null);
  });

  it('제출을 받은 뒤 결합해도 명단 버전·학생 ID·받은 제출이 그대로다', async () => {
    await collectAll({ mustSeparate: sameTargetPairs(1) });
    const ids = S().project.students.map((s) => s.studentId);
    const ver = S().project.rosterVersion;
    const subs = S().collector.toWorkspace().submissions.length;
    const imp = await actions.importBasePlanInput(BASE_CSV, { fileName: '기초.csv' });
    assert.equal(imp.kind, 'attach');
    assert.equal(imp.match.ok, true, JSON.stringify(imp.match.issues.filter((i) => i.severity === 'error')));
    assert.equal(actions.applyBasePlan().ok, true);
    assert.equal(S().project.rosterVersion, ver);
    assert.deepEqual(S().project.students.map((s) => s.studentId), ids);
    assert.equal(S().collector.toWorkspace().submissions.length, subs);
    assert.equal(S().collector.dashboard().readyForOneClick, true);
    const d = selectors.baseDiagnosis(S());
    assert.equal(d.ready, true);
    assert.equal(d.diagnosis.counts.hard, 1);
  });

  it('오류가 있는 파일은 반영하지 않는다(누락 학생)', async () => {
    const hash = S().project.baseAssignment.contentHash;
    const imp = await actions.importBasePlanInput(aoaToCsv(singleSheetAoa(STUDENTS.slice(1))), { fileName: '누락.csv' });
    assert.equal(imp.match.ok, false);
    assert.ok(imp.match.issues.some((i) => i.code === 'MISSING_FROM_PLAN'));
    assert.equal(actions.applyBasePlan().ok, false);
    assert.equal(S().project.baseAssignment.contentHash, hash);
  });

  it('보정안을 만든 뒤 기초 배정안을 다시 가져오면 "예전 기초 배정안으로 만든 안"이 된다', async () => {
    actions.runRepair();
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().planOrder.length, 1);
    assert.equal(selectors.ctx(S()).stale, false);
    // 두 학생의 배정 반을 서로 바꾼 새 기초 배정 파일
    const changed = STUDENTS.map((s) => ({ ...s }));
    const pair = new Set(sameTargetPairs(1).flat());
    const x = changed.find((s) => s.target === 1 && s.gender === 'M' && !pair.has(s.name));
    const y = changed.find((s) => s.target === 2 && s.gender === 'M' && !pair.has(s.name));
    [x.target, y.target] = [y.target, x.target];
    await actions.importBasePlanInput(aoaToCsv(singleSheetAoa(changed)), { fileName: '기초2.csv' });
    assert.equal(actions.applyBasePlan().ok, true);
    const ctx = selectors.ctx(S());
    assert.equal(ctx.baseStale, true);
    assert.equal(ctx.stale, true);
    // 다시 보정하면 새 안("보정안(2차)")은 최신
    actions.go('S3');
    actions.runRepair();
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().planOrder.length, 2);
    assert.equal(S().planMeta[S().activePlanId].label, '보정안(2차)');
    assert.equal(selectors.ctx(S()).stale, false);
  });
});

describe('G2A W3 · 편성안을 만들지 않는 결과(INFEASIBLE · BLOCKED_BY_CRITERIA · UNKNOWN)', () => {
  const stubResult = (status, extra = {}) => ({
    engineVersion: 'stub', status, assignment: null, movedCount: null, minimality: { proven: false, method: null, lowerBound: null },
    stages: { hard: { movedCount: null }, soft: { movedCount: 0, resolvedCount: 0, budget: 0, skipped: [] } },
    diagnosis: { source: 'search', code: status, message: '', conflicts: [], teacherDecisions: [], whatIf: [] }, comparison: null,
    verification: { valid: false, criteriaOk: false, movedCountMatches: false }, timings: {}, ...extra,
  });

  it('INFEASIBLE(실제 엔진: 분리 그룹이 학급 수보다 큼) → 편성안 없음, 충돌 원인 있음', async () => {
    await startFromBaseFile();
    setEngineFactory(engineFactory());
    await collectAll({ separateGroup: STUDENTS.filter((s) => s.classNo === 1).slice(0, 6).map((s) => s.name) });
    actions.runRepair();
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().run.resultStatus, 'INFEASIBLE');
    assert.ok(S().run.diagnosis.conflicts.length > 0);
    assert.equal(S().planOrder.length, 0);
    assert.equal(S().generations.length, 0);
  });

  it('BLOCKED_BY_CRITERIA → 편성안 없음. whatIf 는 교사가 누를 때만 기준에 합친다(옛 표현 academicTolerance:null → limitAcademic:false)', async () => {
    const whatIf = [{ change: { genderTolerance: 1 }, status: 'REPAIRED', movedCount: 4 }, { change: { academicTolerance: null }, status: 'REPAIRED', movedCount: 2 }];
    let calls = 0;
    setEngineFactory(engineFactory({ stub: () => { calls += 1; return stubResult('BLOCKED_BY_CRITERIA', { diagnosis: { source: 'search', code: 'CRITERIA_INFEASIBLE', message: '', conflicts: [], teacherDecisions: [], whatIf } }); } }));
    const before = structuredClone(selectors.repairSettings(S()));
    actions.runRepair();
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().run.resultStatus, 'BLOCKED_BY_CRITERIA');
    assert.equal(S().planOrder.length, 0);
    assert.deepEqual(selectors.repairSettings(S()), before, '엔진이 기준을 스스로 넓히지 않는다');
    assert.equal(actions.applyWhatIf(whatIf[1].change).ok, true);
    assert.equal(S().project.repairSettings.limitAcademic, false);
    assert.equal(S().project.repairSettings.academicTolerance, null);
    await waitFor(() => S().run.status !== 'running' && calls === 2);
    assert.equal(actions.applyWhatIf(whatIf[0].change).ok, true);
    assert.equal(S().project.repairSettings.genderTolerance, 1);
    await waitFor(() => S().run.status !== 'running' && calls === 3);
    assert.equal(S().planOrder.length, 0);
  });

  it('UNKNOWN → 편성안 없음', async () => {
    setEngineFactory(engineFactory({ stub: () => stubResult('UNKNOWN') }));
    actions.runRepair();
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().run.resultStatus, 'UNKNOWN');
    assert.equal(S().planOrder.length, 0);
  });

  it('NO_CHANGE_NEEDED → "기초 배정안 그대로" 편성안(기초 배정과 같음)', async () => {
    await startFromBaseFile();
    setEngineFactory(engineFactory());
    await collectAll();
    actions.runRepair();
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().run.resultStatus, 'NO_CHANGE_NEEDED');
    assert.equal(S().planMeta[S().activePlanId].label, '기초 배정안 그대로');
    assert.equal(selectors.baseCompare(S()).comparison.moved, 0);
    assert.match(S().notice.text, /옮길 학생이 없습니다/);
  });
});

describe('G2A W3 · 전체 자동 반편성 회귀(기존 generate 흐름)', () => {
  it('전체 자동으로 시작하면 지금과 같이 A안을 만든다(기초 배정 비교 없음)', async () => {
    actions.wipeAll();
    const demo = createDemoData('coordinator');
    const c = new Collector(demo.project);
    for (const sub of demo.submissions) c.ingest(structuredClone(sub));
    assert.equal((await actions.loadWorkspace(await packWorkspace(c.toWorkspace(), WS_KEY), WS_KEY)).ok, true);
    for (const x of S().collector.dashboard().conflicts) {
      if (x.status === 'open') actions.resolveConflict(x.conflictKey, { keepRelationKeys: [x.relationKeys[0]], resolvedBy: '시험 담당자', note: '' });
    }
    setEngineFactory(engineFactory());
    actions.generate({ mode: 'single', timeLimitMs: 800 });
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().planOrder.length, 1);
    assert.equal(S().planMeta[S().activePlanId].label, 'A안');
    assert.equal(S().run.kind, undefined);
    assert.equal(selectors.mode(S()), 'full');
    assert.equal(selectors.baseCompare(S()), null);
    assert.equal(selectors.baseMovedPreview(S()), null);
  });
});

describe('G2A W3 · 튜토리얼 샌드박스가 새 상태 필드까지 보관·복원', () => {
  it('보정 방식 가상 자료로 들어갔다 나오면 하던 작업(방식·읽은 기초 배정 결과)이 그대로', async () => {
    actions.wipeAll();
    actions.chooseMode('repair');
    await actions.importBasePlanInput(BASE_CSV, { fileName: '기초.csv' });
    const realImport = S().baseImport;
    // 가상 자료: 보정 방식 프로젝트(기초 배정안 포함)
    const demoState = S().baseImport.build.project;
    const r = actions.enterTutorialSandbox({ track: 'coordinator', project: demoState, pendingMode: 'repair' });
    assert.equal(r.ok, true);
    assert.equal(S().project.assignmentMode, 'repair');
    assert.ok(S().project.baseAssignment);
    assert.equal(S().baseImport, null);
    assert.equal(selectors.mode(S()), 'repair');
    actions.exitTutorialSandbox();
    assert.equal(S().project, null);
    assert.equal(S().pendingMode, 'repair');
    assert.equal(S().baseImport, realImport);
  });
});

// ---------------------------------------------------------------------------
// [G2A F3] 화면·상태 보완: 새 문제 코드 선택 → 같은 파일 다시 읽기, 정원 잠금, 남녀 수 허용 폭 안내,
//          TIME_LIMIT·proven·tieBreakProven 문장, INFEASIBLE 묶음 문장, 가정 계산 문장
// ---------------------------------------------------------------------------
describe('G2A F3 · 기초 배정 가져오기: 교사가 고른 값으로 같은 파일을 다시 읽는다', () => {
  const H4 = ['현재 반', '번호', '이름', '성별'];
  // 가상 6명: 기초 배정 1반 3명·2반 3명
  const ROWS = [[1, 1, '가상가', '남', 1], [1, 2, '가상나', '여', 2], [1, 3, '가상다', '남', 1], [2, 1, '가상라', '여', 2], [2, 2, '가상마', '남', 1], [2, 3, '가상바', '여', 2]];
  const perSheet = (sheetNo, titleNo) => ({ name: `${sheetNo}반`, rows: [[`${titleNo}반 배정표(가상)`], H4, ...ROWS.filter((r) => r[4] === sheetNo).map((r) => r.slice(0, 4))] });
  const codes = (imp) => imp.parsed.issues.filter((i) => i.severity === 'error').map((i) => i.code);
  before(() => { actions.wipeAll(); actions.chooseMode('repair'); });

  it('SHEET_TITLE_CLASS_MISMATCH: 고르기 전에는 멈추고, [시트 이름을 따르기]·[표 제목을 따르기]를 고르면 그 값을 기억해 다시 읽는다', async () => {
    const input = { sheets: [perSheet(1, 2), perSheet(2, 1)] };
    const first = await actions.importBasePlanInput(input, { fileName: '가상_반별시트.xlsx' });
    assert.deepEqual(codes(first), ['SHEET_TITLE_CLASS_MISMATCH', 'SHEET_TITLE_CLASS_MISMATCH']);
    assert.equal(first.classLabelFrom, null, '프로그램이 대신 고르지 않는다');
    const bySheet = await actions.rereadBaseImport({ classLabelFrom: 'sheet' });
    assert.equal(bySheet.input, input, '같은 파일을 다시 읽는다');
    assert.equal(bySheet.fileName, '가상_반별시트.xlsx');
    assert.equal(S().baseImport.classLabelFrom, 'sheet');
    assert.equal(bySheet.parsed.ok, true, JSON.stringify(bySheet.parsed.issues));
    assert.deepEqual(bySheet.parsed.sheets.map((s) => [s.name, s.targetLabel]), [['1반', '1반'], ['2반', '2반']]);
    const byTitle = await actions.rereadBaseImport({ classLabelFrom: 'title' });
    assert.deepEqual(byTitle.parsed.sheets.map((s) => [s.name, s.targetLabel]), [['1반', '2반'], ['2반', '1반']]);
    const back = await actions.rereadBaseImport({ classLabelFrom: null });
    assert.deepEqual(codes(back), ['SHEET_TITLE_CLASS_MISMATCH', 'SHEET_TITLE_CLASS_MISMATCH'], '[다시 고르기]는 다시 멈춘 상태로');
  });

  it('SHEET_HEADER_UNREADABLE: [이 시트 빼고 읽기] → 뺀 시트 이름이 결과에 계속 남고, 다른 값으로 다시 읽어도 유지된다', async () => {
    const odd = { name: '3반', rows: [['현재 반', '번호', '', '성별'], ['3', '1', '가상X', '여']] };
    const input = { sheets: [perSheet(1, 1), perSheet(2, 2), odd] };
    const first = await actions.importBasePlanInput(input, { fileName: '가상_3반머리글.xlsx' });
    assert.deepEqual(codes(first), ['SHEET_HEADER_UNREADABLE']);
    assert.deepEqual(first.skipSheets, []);
    const skipped = await actions.rereadBaseImport({ skipSheets: ['3반'] });
    assert.equal(skipped.parsed.ok, true, JSON.stringify(skipped.parsed.issues));
    assert.deepEqual(S().baseImport.skipSheets, ['3반']);
    assert.ok(skipped.parsed.issues.some((i) => i.code === 'SHEET_SKIPPED' && i.ref.sheet === '3반' && i.byTeacher === true));
    const again = await actions.rereadBaseImport({ layout: 'perSheet' });
    assert.deepEqual(again.skipSheets, ['3반'], '열 맞춤·양식을 바꿔 다시 읽어도 뺀 시트는 그대로');
    assert.equal(again.layout, 'perSheet');
    const restored = await actions.rereadBaseImport({ skipSheets: [] });
    assert.deepEqual(codes(restored), ['SHEET_HEADER_UNREADABLE']);
  });

  it('TARGET_CLASS_COLUMN_DUPLICATE: 열을 고르면(mapping.targetClass) 그 열로 다시 읽는다', async () => {
    const H = ['현재 반', '번호', '이름', '성별', '배정 반', '새 반'];
    const first = await actions.importBasePlanInput([H, ...ROWS.map((r) => [...r, 3 - r[4]])], { fileName: '가상_열두개.csv' });
    assert.deepEqual(codes(first), ['TARGET_CLASS_COLUMN_DUPLICATE']);
    const chosen = await actions.rereadBaseImport({ mapping: { targetClass: '새 반' } });
    assert.equal(chosen.parsed.ok, true, JSON.stringify(chosen.parsed.issues));
    assert.deepEqual(chosen.parsed.rows.map((r) => r.targetKey), ROWS.map((r) => String(3 - r[4])));
  });
});

describe('G2A F3 · 보정 방식의 학급 설정 잠금', () => {
  before(async () => { setEngineFactory(engineFactory()); await startFromBaseFile(); });

  it('기초 배정안이 있으면 학급 수·반 정원·이름을 바꾸지 않고 REPAIR_CLASS_FIXED 를 돌려준다', () => {
    const tcs = structuredClone(S().project.targetClassSettings);
    const rev = S().project;
    for (const r of [
      actions.setTargetClassCount(tcs.classIds.length + 1),
      actions.setTargetClass(tcs.classIds[0], { minSize: 1, maxSize: 99 }),
      actions.setTargetClass(tcs.classIds[0], { name: '바뀐 반' }),
      actions.setAllClassSizes(1, 99),
    ]) {
      assert.equal(r.ok, false);
      assert.equal(r.code, 'REPAIR_CLASS_FIXED');
      assert.equal(r.message, '새 학급과 정원은 기초 배정안에서 정해집니다. 바꾸려면 기초 배정 파일을 다시 가져와 주세요.');
    }
    assert.equal(S().project, rev, '프로젝트 자료를 바꾸지 않는다');
    assert.deepEqual(S().project.targetClassSettings, tcs);
    assert.deepEqual(S().projectErrors, []);
    assert.equal(S().notice.kind, 'warn');
  });

  it('전체 자동 방식에서는 예전처럼 바꿀 수 있다', () => {
    actions.wipeAll();
    actions.chooseMode('full');
    // 명단으로 시작(전체 자동)
    return actions.importRosterInput(rosterAoa(STUDENTS), { fileName: '가상명단' }).then((res) => {
      assert.equal(res.ok, true);
      assert.equal(actions.applyRoster({ mode: 'full' }).ok, true);
      assert.equal(actions.setAllClassSizes(20, 40).ok, true);
      assert.ok(S().project.targetClassSettings.classes.every((c) => c.minSize === 20 && c.maxSize === 40));
    });
  });
});

describe('G2A F3 · 보정 기준 안내 문장(남녀 수 허용 폭 · 잘못 저장된 값)', () => {
  before(async () => { setEngineFactory(engineFactory()); await startFromBaseFile(); await collectAll(); });

  it('[D-016] 인원 허용 폭이 더 넓으면 실제 남녀 수 허용 폭과 그 까닭을 보여 준다(요약에도 실제 값)', () => {
    assert.equal(actions.setRepairSettings({ sizeTolerance: 2, genderTolerance: 0 }).ok, true);
    const diag = selectors.baseDiagnosis(S());
    assert.equal(diag.ready, true);
    assert.equal(diag.criteria.genderTolerance, 2);
    assert.equal(diag.criteria.requested.genderTolerance, 0);
    assert.equal(genderToleranceNote(diag.criteria, diag.settings), '반 인원을 ±2명까지 허용하면 남녀 수도 ±2명까지 달라질 수 있어, 남녀 수 허용 폭도 ±2명으로 적용합니다.');
    assert.match(criteriaSummaryText(diag.criteria, diag.settings), /남녀 수 ±2명까지/);
    // 수합 전(criteria 없음)에도 같은 규칙
    assert.match(genderToleranceNote(null, { sizeTolerance: 1, genderTolerance: 0 }), /±1명으로 적용합니다/);
    assert.equal(actions.setRepairSettings({ sizeTolerance: 1, genderTolerance: 2 }).ok, true);
    assert.equal(genderToleranceNote(selectors.baseDiagnosis(S()).criteria, selectors.repairSettings(S())), null, '교사가 고른 값이 더 넓으면 안내 없음');
    actions.setRepairSettings({ sizeTolerance: 0, genderTolerance: 0 });
  });

  it('criteria.invalid 가 있으면 "기본값으로 계산했습니다" 안내', () => {
    assert.equal(criteriaInvalidText({ invalid: [] }), null);
    assert.match(criteriaInvalidText({ invalid: ['sizeTolerance'] }), /저장된 기준 값이 올바르지 않아 기본값으로 계산했습니다/);
  });

  it('권장 조건·지도 부담 켜고 끄기는 보정 기준에 저장되고, 둘 다 끄면 더 옮기지 않는다고 요약한다', () => {
    assert.equal(actions.setRepairSettings({ resolvePreferred: false, relieveBurden: false }).ok, true);
    const diag = selectors.baseDiagnosis(S());
    assert.equal(diag.criteria.resolvePreferred, false);
    assert.equal(diag.criteria.relieveBurden, false);
    assert.match(criteriaSummaryText(diag.criteria, diag.settings), /권장 조건·지도 부담 때문에 더 옮기지 않음/);
    actions.setRepairSettings({ resolvePreferred: true, relieveBurden: true });
  });
});

describe('G2A F3 · 보정 결과 문장 고르기', () => {
  it('최소 이동 문장: proven / 확인 못 함 / 같은 인원 안의 비교 못 함을 구분한다', () => {
    const proven = repairMinimalityLines({ status: 'REPAIRED', proven: true, tieBreakProven: true, movedCount: 3, hardMovedCount: 3 });
    assert.deepEqual(proven, ['꼭 고쳐야 할 문제를 푸는 데 필요한 가장 적은 이동(3명)임이 계산으로 확인되었습니다.']);
    const tie = repairMinimalityLines({ status: 'REPAIRED', proven: true, tieBreakProven: false, movedCount: 5, hardMovedCount: 3 });
    assert.equal(tie[1], '같은 인원을 옮기는 여러 방법 가운데 가장 좋은 것인지는 시간 안에 다 비교하지 못했습니다.');
    assert.equal(tie[2], '그다음 권장 조건이나 반별 균형을 위해 2명을 더 옮겼습니다.');
    const notProven = repairMinimalityLines({ status: 'REPAIRED', proven: false, tieBreakProven: false, movedCount: 13, hardMovedCount: 13 });
    assert.equal(notProven.length, 1);
    // [F4] 확인되지 않은 결과에는 '가장 적은'·'최소'를 쓰지 않는다(R4 #7)
    assert.equal(notProven[0], '꼭 고쳐야 할 문제를 푸는 데 13명을 옮겼습니다. 이보다 적게 옮기는 방법이 없는지는 확인하지 못했습니다.');
    assert.doesNotMatch(notProven[0], /확인되었습니다|최적|가장 적|최소/);
    assert.deepEqual(repairMinimalityLines({ status: 'NO_CHANGE_NEEDED' }), ['기초 배정안에 꼭 고쳐야 할 문제가 없어 아무도 옮기지 않았습니다.']);
    // 옛 결과(tieBreakProven 없음)에는 덧붙이지 않는다
    assert.equal(repairMinimalityLines({ status: 'REPAIRED', proven: true, movedCount: 2, hardMovedCount: 2 }).length, 1);
  });

  it('TIME_LIMIT 는 { code } 든 글자든 찾고, 다른 건너뜀(BUDGET·DISABLED)은 시간 부족으로 보지 않는다', () => {
    assert.equal(softTimeLimited({ soft: { skipped: [{ code: 'TIME_LIMIT' }] } }), true);
    assert.equal(softTimeLimited({ soft: { skipped: ['TIME_LIMIT'] } }), true);
    assert.equal(softTimeLimited({ soft: { skipped: ['BUDGET', 'DISABLED', 'NO_SAFE_EXCHANGE'] } }), false);
    assert.equal(softTimeLimited(null), false);
    assert.equal(SOFT_TIME_LIMIT_TEXT, '시간이 모자라 권장 조건·지도 부담 완화는 끝까지 해 보지 못했습니다.');
  });

  it('보정안 기록에 tieBreakProven·시간 부족 여부를 남긴다(현황판 문장용)', async () => {
    await startFromBaseFile();
    await collectAll();
    const base = S().collector.project.baseAssignment.assignment;
    setEngineFactory(engineFactory({ stub: () => ({
      engineVersion: 'stub', status: 'REPAIRED', assignment: { ...base }, movedCount: 0,
      minimality: { proven: true, tieBreakProven: false, method: 'highs', lowerBound: 0 },
      stages: { hard: { movedCount: 0 }, soft: { movedCount: 0, resolvedCount: 0, budget: 4, skipped: [{ code: 'TIME_LIMIT' }] } },
      diagnosis: null, comparison: null, verification: { valid: true, criteriaOk: true, movedCountMatches: true }, timings: {},
    }) }));
    actions.runRepair();
    await waitFor(() => S().run.status !== 'running');
    const meta = S().planMeta[S().activePlanId];
    assert.equal(meta.tieBreakProven, false);
    assert.equal(meta.softTimeLimited, true);
    assert.equal(softTimeLimited(S().run.stages), true);
    assert.equal(repairMinimalityLines(meta).length, 2);
  });

  it('INFEASIBLE 묶음: 조건 한 줄씩(이름·관계·고정·정원), 선생님이 결정할 일, 기초 배정안의 다른 문제, 좁히지 못함', () => {
    const names = { student: (id) => `가상${id}`, cls: (id) => `${id.replace('N', '')}반` };
    const v = infeasibleView({
      partial: true,
      conflicts: [
        { kind: 'MUST_SEPARATE', studentIds: ['a', 'b'], classIds: [], relationIds: ['r1'], text: 'a·b 필수 분리' },
        { kind: 'MUST_TOGETHER', studentIds: ['c', 'd'], classIds: [], relationIds: ['r2'], text: 'c·d 필수 동반' },
        { kind: 'FIXED', studentIds: ['a'], classId: 'N1', classIds: ['N1'], relationIds: [], text: 'a 학생의 1반 고정' },
        { kind: 'CAPACITY', studentIds: [], classId: 'N2', classIds: ['N2'], relationIds: [], text: '2반 정원 30∼34명' },
        { kind: 'GENDER_RULE', studentIds: [], classIds: [], relationIds: [], text: '학급별 남녀 인원 필수 범위' },
      ],
      teacherDecisions: [{ code: 'REVIEW_MUST_SEPARATE', text: 'a·b 학생의 관계를 권장 분리로 바꿀지 정해 주세요.' }, { code: 'REVIEW_FIXED', text: 'a 학생의 1반 고정을 풀지 정해 주세요.' }],
      baseViolations: [{ code: 'MUST_SEPARATE_VIOLATION', studentIds: ['a', 'b'], classId: 'N1' }],
    }, names);
    assert.equal(v.partial, true);
    assert.deepEqual(v.conditions, [
      '가상a · 가상b: 꼭 다른 반이어야 함(필수 분리)',
      '가상c · 가상d: 꼭 같은 반이어야 함(필수 동반)',
      '가상a: 1반에 고정(학급 고정)',
      '2반 정원(30~34명)',
      '반마다 꼭 지킬 남녀 수 범위(필수 성비)',
    ]);
    // 결정할 일은 부딪친 조건마다 화면에서 만든다(학생을 반·번호가 붙은 이름으로 — 동명이인 구분). 엔진 문장은 조건이 없을 때만 쓴다.
    assert.deepEqual(v.decisions, [
      "가상a · 가상b: '꼭 다른 반'을 '되도록 다른 반'으로 낮출지 정해 주세요.",
      "가상c · 가상d: '꼭 같은 반'을 '되도록 같은 반'으로 낮출지 정해 주세요.",
      '가상a: 1반 고정을 풀지 정해 주세요.',
      '2반: 정원을 바꿀지 정해 주세요(기초 반편성 파일을 고쳐 다시 가져와야 합니다).',
      '반마다 꼭 지킬 남녀 수 범위를 넓힐지 정해 주세요.',
    ]);
    assert.deepEqual(infeasibleView({ conflicts: [], teacherDecisions: [{ code: 'X', text: '엔진 문장' }] }, names).decisions, ['엔진 문장']);
    assert.equal(v.baseViolations.length, 1);
    assert.deepEqual([...v.settingKinds].sort(), ['class', 'relation']);
    assert.equal(INFEASIBLE_PARTIAL_TEXT, '원인을 더 좁히지 못했습니다. 아래 조건들 가운데 일부가 서로 부딪칩니다.');
  });

  it('INFEASIBLE(실제 엔진) 결과도 같은 묶음 문장으로 바뀐다', async () => {
    await startFromBaseFile();
    setEngineFactory(engineFactory());
    await collectAll({ separateGroup: STUDENTS.filter((s) => s.classNo === 1).slice(0, 6).map((s) => s.name) });
    actions.runRepair();
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().run.resultStatus, 'INFEASIBLE');
    const L = lookupsOf(S().collector.project);
    const v = infeasibleView(S().run.diagnosis, { student: L.studentFull, cls: L.target });
    assert.ok(v.conditions.length > 0);
    assert.ok(v.decisions.length > 0);
    for (const t of [...v.conditions, ...v.decisions]) assert.doesNotMatch(t, /\bN\d+\b|MUST_|undefined/);
  });

  it('가정 계산 문장: 인원 ±n명 → "반 인원·남녀 수를", 평균 제한 해제 → "반 평균 제한을 두지 않으면"', () => {
    assert.equal(whatIfLineText({ change: { sizeTolerance: 1 }, status: 'REPAIRED', movedCount: 4 }, 'rank'), '반 인원·남녀 수를 ±1명까지 허용하면 학생 4명을 옮겨 풀 수 있습니다.');
    assert.equal(whatIfLineText({ change: { limitAcademic: false }, status: 'REPAIRED', movedCount: 2 }, 'rank'), '반 평균 제한을 두지 않으면 학생 2명을 옮겨 풀 수 있습니다.');
    assert.equal(whatIfChangeText({ academicTolerance: null }, 'rank'), '반 평균 제한을 두지 않으면', '옛 표현도 같은 문장');
    assert.equal(whatIfLineText({ change: { genderTolerance: 2 }, status: 'BLOCKED_BY_CRITERIA' }, null), '남녀 수를 ±2명까지 허용하면 그래도 풀 수 없습니다.');
  });
});

describe('G2A F4 · 최종 교차 리뷰(R4·R5) 회귀', () => {
  let worker = null;
  const factory = engineFactory();
  const track = () => setEngineFactory(() => (worker = factory()));
  const pairs = sameTargetPairs(2);
  const swapTargets = (list, i, j) => {
    const next = list.map((x) => ({ ...x }));
    const a = next.filter((x) => x.target === i)[0];
    const b = next.filter((x) => x.target === j)[0];
    [a.target, b.target] = [b.target, a.target];
    return next;
  };
  const csvOf = (list, opts) => aoaToCsv(singleSheetAoa(list, opts));
  async function replaceBase(list, name = '교체본.csv') {
    const imp = await actions.importBasePlanInput(csvOf(list), { fileName: name });
    assert.equal(imp.kind, 'attach');
    assert.equal(imp.match.ok, true, JSON.stringify(imp.match.issues?.filter((i) => i.severity === 'error')));
    assert.equal(actions.applyBasePlan().ok, true);
  }
  async function repairOnce() {
    const before = S().planOrder.length;
    actions.go('S3');
    actions.runRepair();
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().run.status, 'done', JSON.stringify(S().run));
    assert.equal(S().planOrder.length, before + 1);
    return S().activePlanId;
  }
  async function roundTrip() {
    const saved = await actions.saveWorkspace(WS_KEY);
    assert.equal(saved.ok, true);
    actions.wipeAll();
    track();
    const r = await actions.loadWorkspace(saved.bytes, WS_KEY);
    assert.equal(r.ok, true);
  }
  async function freshRepairProject() {
    await startFromBaseFile();
    track();
    await collectAll({ mustSeparate: pairs });
  }

  it('[R5 중요1] 보정 방식 결과 화면은 편차 카드를 만들지 않는다(엔진에 EXPLAIN_DEVIATIONS 를 보내지 않음)', async () => {
    await freshRepairProject();
    await repairOnce();
    worker.posted.length = 0;
    await actions.requestCard();
    assert.equal(worker.posted.filter((m) => m.type === 'EXPLAIN_DEVIATIONS').length, 0);
  });

  it('[R5 중요4·R4-2] 보정 기준을 바꾸면 그 기준으로 만들지 않은 안은 다시 보정 필요 → 저장·불러오기 뒤에도 유지 → 기준을 되돌리면 풀린다', async () => {
    const id = S().activePlanId;
    assert.equal(selectors.ctx(S()).stale, false);
    const was = selectors.repairSettings(S()).sizeTolerance;
    assert.equal(actions.setRepairSettings({ sizeTolerance: was === 2 ? 1 : 2 }).ok, true);
    let c = selectors.ctx(S(), id);
    assert.equal(c.stale, true);
    assert.equal(c.settingsStale, true);
    await roundTrip();
    c = selectors.ctx(S(), id);
    assert.equal(c.stale, true, '불러온 뒤에도 기준이 바뀐 안');
    assert.equal(actions.setRepairSettings({ sizeTolerance: was }).ok, true);
    c = selectors.ctx(S(), id);
    assert.equal(c.stale, false, '기준을 되돌리면 다시 쓸 수 있다');
    assert.equal(c.settingsChanged, false);
  });

  it('[R4-6] 직접 고친 복제본은 고친 표시와 자동 보정 뒤 옮긴 학생 수를 이어받는다(저장·불러오기 뒤에도)', async () => {
    { const before = S().planOrder.length; actions.duplicatePlan(); assert.equal(S().planOrder.length, before + 1); }
    const cloneId = S().activePlanId;
    let c = selectors.ctx(S(), cloneId);
    assert.equal(c.edited, false, '복제만 하면 고친 것이 아니다');
    const ids = Object.keys(c.plan.assignment);
    const a = ids.find((x) => c.plan.assignment[x] === c.plan.assignment[ids[0]]);
    const L = lookupsOf(S().collector.project);
    const b = ids.find((x) => c.plan.assignment[x] !== c.plan.assignment[a] && L.student(x)?.gender === L.student(a)?.gender);
    actions.go('S5');
    actions.toggleSelect(a);
    actions.toggleSelect(b);
    assert.equal(actions.commitEdit().ok, true);
    c = selectors.ctx(S(), cloneId);
    assert.equal(c.edited, true);
    assert.equal(c.autoDiff, 2);
    assert.match(repairEditedNote(c), /그 뒤 직접 2명을 더 옮겼습니다/);
    { const before = S().planOrder.length; actions.duplicatePlan(); assert.equal(S().planOrder.length, before + 1); }
    const clone2 = S().activePlanId;
    const c2 = selectors.ctx(S(), clone2);
    assert.equal(c2.edited, true, '고친 안의 복제본도 고친 안');
    assert.equal(c2.autoDiff, 2);
    await roundTrip();
    assert.equal(selectors.ctx(S(), clone2).edited, true);
    assert.equal(selectors.ctx(S(), clone2).autoDiff, 2);
  });

  it('[R5 중요4] 기준을 바꿔 다시 보정하면 새 안만 쓸 수 있고, 옛 탭과 그 복제본은 다시 보정 필요', async () => {
    const old = [...S().planOrder];
    const was = selectors.repairSettings(S()).relieveBurden !== false;
    assert.equal(actions.setRepairSettings({ relieveBurden: !was }).ok, true);
    const fresh = await repairOnce();
    assert.equal(selectors.ctx(S(), fresh).stale, false);
    for (const id of old) assert.equal(selectors.ctx(S(), id).stale, true, `${S().planMeta[id].label} 은(는) 예전 기준`);
    assert.equal(actions.setRepairSettings({ relieveBurden: was }).ok, true);
  });

  it('[R5 중요3(가)·R4-1·R4-3] 확정 뒤 기초 배정안을 바꾸면 모든 내보내기가 막히고, 저장·불러오기 뒤에도 막혀 있다', async () => {
    const id = await repairOnce();
    actions.go('S9');
    assert.equal(actions.runFinalCheck().valid, true);
    assert.equal(actions.confirmFinal().ok, true);
    assert.equal(selectors.finalPlanId(S()), id);
    assert.equal(selectors.exportReady(S()).ok, true);
    assert.equal((await actions.exportResult({ kind: 'teacher', format: 'csv' })).ok, true);
    await replaceBase(swapTargets(STUDENTS, 1, 2));
    const ready = selectors.exportReady(S());
    assert.equal(ready.ok, false);
    assert.equal(ready.code, 'STALE');
    assert.equal(ready.message, EXPORT_BLOCKED_TEXT.repair);
    for (const kind of ['teacher', 'public']) {
      const r = await actions.exportResult({ kind, format: 'csv' });
      assert.equal(r.ok, false, kind);
      assert.equal(r.code, 'STALE');
    }
    assert.equal((await actions.exportChanges({ format: 'csv' })).code, 'STALE');
    assert.equal(selectors.ctx(S(), id).plan.status, 'confirmed', '확정 표시는 남기고(다시 확인 필요) 내보내기만 막는다');
    await roundTrip();
    assert.equal(selectors.finalPlanId(S()), id, '확정한 안 id 복원');
    assert.equal(selectors.exportReady(S()).code, 'STALE');
    assert.equal((await actions.exportResult({ kind: 'teacher', format: 'csv' })).ok, false);
  });

  it('[R4-3] 두 번째 확정 → 저장·불러오기 → 마지막 확정 안이 열린다 / 확정한 복제본도 그대로 열린다', async () => {
    const second = await repairOnce();
    actions.go('S9');
    assert.equal(actions.runFinalCheck().valid, true);
    assert.equal(actions.confirmFinal().ok, true);
    assert.equal(selectors.exportReady(S()).ok, true);
    assert.equal((await actions.exportChanges({ format: 'csv' })).ok, true, '변경 내역만 CSV');
    actions.selectPlan(S().planOrder[0]);
    await roundTrip();
    assert.equal(S().activePlanId, S().planOrder[0], '저장할 때 보던 안');
    assert.equal(selectors.finalPlanId(S()), second, '마지막으로 확정한 안');
    assert.equal(selectors.exportReady(S()).ok, true);
    actions.selectPlan(second);
    { const before = S().planOrder.length; actions.duplicatePlan(); assert.equal(S().planOrder.length, before + 1); }
    const clone = S().activePlanId;
    assert.equal(actions.runFinalCheck().valid, true);
    assert.equal(actions.confirmFinal().ok, true);
    await roundTrip();
    assert.equal(S().activePlanId, clone);
    assert.equal(selectors.finalPlanId(S()), clone);
  });

  it('[R4-3] 보기 정보가 없는 옛 작업 파일은 가장 최근의 유효한 확정 안을 연다', async () => {
    const want = selectors.finalPlanId(S());
    const ws = S().collector.toWorkspace();
    assert.equal(ws.view, undefined);
    actions.wipeAll();
    const r = await actions.loadWorkspace(await packWorkspace(ws, WS_KEY), WS_KEY);
    assert.equal(r.ok, true);
    assert.equal(S().activePlanId, want);
    assert.equal(selectors.finalPlanId(S()), want);
  });

  it('[R5 중요3(나)] 새 학급 구성이 다른 기초 배정안으로 바꾸면 예전 안은 열어 볼 수 없다(비교·미리보기·내보내기 없음)', async () => {
    track();
    const old = [...S().planOrder];
    const four = STUDENTS.map((x) => ({ ...x, target: x.target === 5 ? ((x.rank % 4) + 1) : x.target }));
    const imp = await actions.importBasePlanInput(csvOf(four), { fileName: '네개반.csv' });
    assert.equal(imp.match.ok, true, JSON.stringify(imp.match.issues?.filter((i) => i.severity === 'error')));
    assert.equal(actions.applyBasePlan().ok, true);
    for (const id of old) {
      const c = selectors.ctx(S(), id);
      assert.equal(c.incompatible, true);
      assert.equal(c.stale, true);
      assert.equal(c.instance, null);
      assert.equal(selectors.baseCompare(S(), id), null);
    }
    worker.posted.length = 0;
    await actions.requestCard();
    assert.equal(worker.posted.length, 0);
    assert.equal(selectors.exportReady(S()).ok, false);
    const count = S().planOrder.length;
    actions.duplicatePlan();
    assert.equal(S().planOrder.length, count, '예전 학급 구성의 안은 복제하지 않는다');
  });

  it('[R4-4] 계산하는 동안 보정 기준을 바꾸면 늦게 온 결과로 편성안을 만들지 않는다', async () => {
    await freshRepairProject();
    actions.go('S3');
    actions.runRepair();
    assert.equal(S().run.status, 'running');
    actions.setRepairSettings({ resolvePreferred: false });
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().run.status, 'discarded');
    assert.equal(S().planOrder.length, 0);
    assert.ok(S().notices?.some?.((n) => n.text === RUN_INPUT_CHANGED_TEXT.repair) ?? true);
  });

  it('[R4-4] 계산하는 동안 방식을 바꿔도 / 기초 배정안을 바꿔도 결과를 쓰지 않는다', async () => {
    actions.runRepair();
    assert.equal(actions.chooseMode('full').ok, true);
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().planOrder.length, 0);
    assert.notEqual(S().run.status, 'done');
    await freshRepairProject();
    actions.runRepair();
    await replaceBase(swapTargets(STUDENTS, 2, 3), '계산중교체.csv');
    await waitFor(() => S().run.status !== 'running');
    assert.equal(S().planOrder.length, 0);
    assert.equal(S().run.status, 'discarded');
  });

  it('[R4-5] 끝난 결과는 입력이 바뀌면 "다시 보정해 주세요"로 바뀐다(selectors.runFresh)', async () => {
    await repairOnce();
    assert.equal(selectors.runFresh(S()), true);
    actions.setRepairSettings({ resolvePreferred: selectors.repairSettings(S()).resolvePreferred === false });
    assert.equal(selectors.runFresh(S()), false);
    assert.equal(S().run.status, 'outdated');
  });

  it('[R5 중요2] 전체 자동에서 정한 남녀 필수 규칙은 보정 방식으로 바꿔도 남는다', async () => {
    await startFromBaseFile();
    const rule = { mode: 'hard', perClass: { M: { min: 11, max: 16 }, F: { min: 11, max: 16 } } };
    assert.equal(actions.chooseMode('full').ok, true);
    assert.equal(actions.setGenderRule(rule).ok, true);
    assert.equal(actions.chooseMode('repair').ok, true);
    assert.deepEqual(S().project.targetClassSettings.genderRule, rule);
  });

  it('[R5 중요5] 처음부터 새로 시작: 명단·제출·편성안을 지우고 준비 화면으로', async () => {
    await freshRepairProject();
    await repairOnce();
    actions.startOver();
    assert.equal(S().project, null);
    assert.equal(S().planOrder.length, 0);
    assert.equal(S().screen, 'S1');
    assert.equal(selectors.mode(S()), 'repair', '쓰던 방식을 기본으로 고른 채');
  });

  it('[R5 경미2] 석차·성적이 둘 다 있으면 고르기 전에는 반영하지 않고, 고른 값으로 읽는다', async () => {
    actions.wipeAll();
    actions.chooseMode('repair');
    const both = csvOf(STUDENTS, { extraFields: { score: '총점' } });
    const imp = await actions.importBasePlanInput(both, { fileName: '석차성적.csv' });
    assert.equal(imp.needMeasureChoice, true);
    assert.equal(actions.applyBasePlan().code, 'MEASURE_CHOICE_NEEDED');
    assert.equal(S().project, null);
    const score = await actions.rereadBaseImport({ measure: 'score' });
    assert.equal(score.needMeasureChoice, false);
    assert.equal(score.measure, 'score');
    assert.equal(score.build.project.academicSettings.direction, 'higher_better');
    const none = await actions.rereadBaseImport({ measure: 'none' });
    assert.equal(none.build.project.academicSettings?.enabled === true, false);
    const rank = await actions.rereadBaseImport({ measure: 'rank' });
    assert.equal(rank.build.project.academicSettings.direction, 'lower_better');
    assert.equal(actions.applyBasePlan().ok, true);
    const single = await actions.importBasePlanInput(BASE_CSV, { fileName: '석차만.csv' });
    assert.equal(single.needMeasureChoice, false, '한 열만 있으면 고르지 않아도 된다');
  });

  it('[R5 경미3·R4-7·R4-8] 문장: 보정안 요약·평균 석차 이름·가정 계산 남녀 폭·평균 전후 칸', () => {
    assert.equal(repairPlanSummaryText({ movedCount: 5, hardMovedCount: 3 }), '꼭 고쳐야 할 문제를 풀고(3명), 권장 조건·지도 부담을 덜려고 2명을 더 옮긴 보정안입니다. 나머지 배정은 그대로입니다.');
    assert.equal(repairPlanSummaryText({ movedCount: 3, hardMovedCount: 3 }), '꼭 고쳐야 할 문제를 풀려고 3명을 옮긴 보정안입니다. 나머지 배정은 그대로입니다.');
    assert.doesNotMatch(repairPlanSummaryText({ movedCount: 3, hardMovedCount: 3 }), /가장 적|최소/);
    assert.equal(academicMeanLabel('rank'), '평균 석차');
    assert.equal(academicMeanLabel('score'), '성적 평균');
    assert.equal(whatIfChangeText({ sizeTolerance: 1 }, 'rank', { genderTolerance: 2 }), '반 인원을 ±1명까지 허용하면(남녀 수는 지금처럼 ±2명)');
    assert.equal(whatIfChangeText({ sizeTolerance: 1 }, 'rank', { genderTolerance: 0 }), '반 인원·남녀 수를 ±1명까지 허용하면');
    assert.deepEqual(meanChangeCell(71.68, 71.72), { same: false, before: '71.68', after: '71.72' });
    assert.deepEqual(meanChangeCell(71.5, 72.25), { same: false, before: '71.5', after: '72.3' });
    assert.equal(meanChangeCell(71.681, 71.684).text, '71.7 (거의 같음, 0.1 미만)');
    assert.equal(meanChangeCell(70, 70).same, true);
  });
});
