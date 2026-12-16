// g1_fix_store.test.mjs — Gate 1 1차 검수(g1-review-astra) 결함 3건 재현·회귀 시험.
// 실제 앱 저장소(appStore)를 Node 에서 불러와, 검수 보고서와 같은 순서로 조작한다.
// 자료는 모두 내장 가상 학생(createDemoData) — 실제 학생 정보 없음.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { store, actions, setEngineFactory } from '../../src/ui/state/appStore.mjs';
import { createDemoData } from '../../src/ui/state/demoData.mjs';
import { Collector } from '../../src/core/collect/collector.mjs';
import { packWorkspace } from '../../src/core/crypto/crypto_pack.mjs';
import { runAssignment } from '../../src/core/engine/index.mjs';

const WS_KEY = '합성작업키-2026-시험';
const S = () => store.get();
const subCount = () => S().collector.toWorkspace().submissions.length;
const waitFor = async (pred, ms = 20000) => {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('기다리는 상태가 오지 않음');
    await new Promise((r) => setTimeout(r, 10));
  }
};

/** Worker 대신 같은 프로세스에서 엔진을 돌리는 가짜(HiGHS 없이 짧게) */
function fakeWorkerFactory() {
  const w = {
    onmessage: null, onerror: null,
    terminate() {},
    postMessage(msg) {
      if (msg.type !== 'RUN_ASSIGNMENT') return;
      runAssignment({ instance: msg.instance, loadHighs: false, timeLimitMs: 800, mode: 'single' })
        .then((result) => w.onmessage?.({ data: { type: 'RESULT', requestId: msg.requestId, result } }))
        .catch((e) => w.onmessage?.({ data: { type: 'ERROR', requestId: msg.requestId, error: { message: String(e?.message || e) } } }));
    },
  };
  setTimeout(() => w.onmessage?.({ data: { type: 'READY' } }), 0);
  return w;
}

/** 실제 작업 상태(체험 아님): 가상 5개 반 제출 5건이 들어 있는 작업 파일을 불러오고, 충돌을 정한 뒤 편성안 1개를 만든다. */
async function loadRealWorkWithPlan() {
  const demo = createDemoData('coordinator');
  const collector = new Collector(demo.project);
  for (const sub of demo.submissions) assert.equal(collector.ingest(structuredClone(sub)).accepted, true);
  const bytes = await packWorkspace(collector.toWorkspace(), WS_KEY);
  const r = await actions.loadWorkspace(bytes, WS_KEY);
  assert.equal(r.ok, true);
  assert.equal(store.isTutorialActive(), false);
  for (const c of S().collector.dashboard().conflicts) {
    if (c.status !== 'open') continue;
    const res = actions.resolveConflict(c.conflictKey, { keepRelationKeys: [c.relationKeys[0]], resolvedBy: '시험 담당자', note: '시험용 가상 결정' });
    assert.equal(res.ok, true);
  }
  setEngineFactory(fakeWorkerFactory);
  actions.generate({ mode: 'single', timeLimitMs: 800 });
  await waitFor(() => S().run.status !== 'running' && S().planOrder.length > 0);
}

describe('g1-fix 1. 잘못된 설정이 잠시 들어와도 수합 자료·편성안이 지워지지 않는다', () => {
  before(async () => { actions.wipeAll(); await loadRealWorkWithPlan(); });

  it('남학생 범위 18~15 → 12~15 로 고쳐도 제출 5건·결정·편성안이 그대로', () => {
    const collectorBefore = S().collector;
    const plansBefore = [...S().planOrder];
    const resolvedBefore = S().collector.dashboard().conflicts.filter((c) => c.status === 'resolved').length;
    assert.equal(subCount(), 5);
    assert.ok(plansBefore.length >= 1);

    const bad = actions.setGenderRule({ mode: 'hard', perClass: { M: { min: 18, max: 15 }, F: { min: 12, max: 15 } } });
    assert.equal(bad.ok, false);
    assert.ok(S().projectErrors.length > 0, '잘못된 초안의 오류가 보인다');
    assert.equal(S().collector, collectorBefore, '수합기를 지우거나 바꾸지 않는다');
    assert.equal(subCount(), 5);
    assert.deepEqual(S().planOrder, plansBefore);
    assert.equal(S().project.targetClassSettings.genderRule.perClass.M.min, 18, '화면에는 입력한 초안이 남는다');

    // 오류가 있는 동안 자동 편성은 막힌다(마지막으로 맞았던 설정으로 몰래 돌리지 않음)
    actions.generate({ mode: 'single' });
    assert.notEqual(S().run.status, 'running');
    assert.equal(S().notice?.kind, 'error');

    const good = actions.setGenderRule({ mode: 'hard', perClass: { M: { min: 12, max: 15 }, F: { min: 12, max: 15 } } });
    assert.equal(good.ok, true);
    assert.equal(S().projectErrors.length, 0);
    assert.equal(subCount(), 5, '제출 5건 유지');
    assert.deepEqual(S().planOrder, plansBefore, '편성안 유지');
    assert.ok(S().plans[plansBefore[0]], '편성안 내용 유지');
    assert.equal(S().collector.dashboard().conflicts.filter((c) => c.status === 'resolved').length, resolvedBefore, '충돌 결정 유지');
    assert.equal(S().collector.project.targetClassSettings.genderRule.perClass.M.min, 12, '고친 설정이 수합기에 반영');
    assert.equal(S().settingsChanged, true, '이미 만든 편성안은 "설정 바뀜"으로 표시');
  });

  it('바뀐 설정으로 수합 자료를 다시 맞추지 못하면 빈 수합기로 바꾸지 않고 설정도 그대로 둔다', () => {
    const collectorBefore = S().collector;
    const projectBefore = S().project;
    const plansBefore = [...S().planOrder];
    const orig = Collector.fromWorkspace;
    Collector.fromWorkspace = () => ({ ok: false, code: 'TEST_FORCED_FAIL' });
    try {
      const r = actions.setGenderRule(null);
      assert.equal(r.ok, false);
    } finally { Collector.fromWorkspace = orig; }
    assert.equal(S().collector, collectorBefore);
    assert.equal(S().project, projectBefore);
    assert.equal(subCount(), 5);
    assert.deepEqual(S().planOrder, plansBefore);
    assert.equal(S().notice?.kind, 'error');
  });
});

describe('g1-fix 2. 반 수를 줄여도 학급 고정은 교사 승인 없이 풀리지 않는다', () => {
  before(async () => { actions.wipeAll(); await loadRealWorkWithPlan(); });

  it('마지막 반(N5) 고정 → 반 수 4 시도는 보류, 그대로 5 → 고정 1건 유지', () => {
    const sid = S().project.students.find((s) => !s.excluded).studentId;
    assert.equal(actions.addFixed(sid, 'N5').ok, true);
    assert.equal(S().project.fixedAssignments.length, 1);
    const projectBefore = S().project;

    const r = actions.setTargetClassCount(4);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'FIXED_AFFECTED');
    assert.deepEqual(r.affected.map((f) => f.studentId), [sid]);
    assert.equal(S().project, projectBefore, '보류 중에는 설정을 바꾸지 않는다');
    assert.equal(S().project.targetClassSettings.classIds.length, 5);
    assert.equal(S().project.fixedAssignments.length, 1);

    // 잘못된 결정(사라지는 반·빈 값)으로는 바꾸지 않는다
    assert.equal(actions.setTargetClassCount(4, { fixedDecisions: { [sid]: 'N5' } }).code, 'FIXED_AFFECTED');
    assert.equal(actions.setTargetClassCount(4, { fixedDecisions: {} }).code, 'FIXED_AFFECTED');

    // 취소 = 다시 5 (영향 없음)
    assert.equal(actions.setTargetClassCount(5).ok, true);
    assert.deepEqual(S().project.fixedAssignments, [{ studentId: sid, targetClassId: 'N5' }]);
    assert.equal(subCount(), 5);
  });

  it('교사가 새 반을 다시 지정하면 4로 바뀌고, 다시 5로 늘려도 그 고정이 남는다', () => {
    const sid = S().project.fixedAssignments[0].studentId;
    assert.equal(actions.setTargetClassCount(4, { fixedDecisions: { [sid]: 'N2' } }).ok, true);
    assert.equal(S().project.targetClassSettings.classIds.length, 4);
    assert.deepEqual(S().project.fixedAssignments, [{ studentId: sid, targetClassId: 'N2' }]);
    assert.equal(actions.setTargetClassCount(5).ok, true);
    assert.deepEqual(S().project.fixedAssignments, [{ studentId: sid, targetClassId: 'N2' }]);
  });

  it('교사가 "고정 풀기"를 명시적으로 고른 경우에만 해제된다', () => {
    const sid = S().project.fixedAssignments[0].studentId;
    assert.equal(actions.addFixed(sid, 'N5').ok, true);
    assert.equal(actions.setTargetClassCount(4, { fixedDecisions: { [sid]: 'release' } }).ok, true);
    assert.deepEqual(S().project.fixedAssignments, []);
    assert.equal(subCount(), 5);
  });
});

describe('g1-fix 3. 배포 파일을 만드는 중에 가이드를 눌러도 복귀 후 배포할 수 있다', () => {
  before(async () => {
    actions.wipeAll();
    await loadRealWorkWithPlan();
    actions.setKeyMode('perClass');
    for (const c of S().project.currentClasses) actions.setClassKey(c.currentClassId, `합성키-${c.currentClassId}-2026!`);
  });
  after(() => { if (store.isTutorialActive()) actions.exitTutorialSandbox(); });

  it('처리 중에는 가이드 진입을 보류하고(알림), 작업이 끝나면 배포 파일 5개가 생긴다', async () => {
    const job = actions.buildPacks();
    assert.ok(S().busy, '진행 표시');
    assert.ok(store.tourBlockedBy(), '가이드 보류 이유가 있다');
    actions.requestTour('tutorial');
    assert.equal(store.isTutorialActive(), false, '처리 중 가이드(체험)에 들어가지 않는다');
    assert.equal(S().notice?.kind, 'warn');
    assert.equal((await job).ok, true);
    assert.equal(S().busy, null);
    assert.equal(S().packs.length, 5);
    assert.equal(store.tourBlockedBy(), null, '끝나면 가이드를 열 수 있다');
    actions.requestTour('help'); // 설명 보기는 막지 않는다(체험에 들어가지 않음)
    assert.equal(store.isTutorialActive(), false);
  });

  it('(다른 길로) 처리 중 체험에 들어갔다 나와도 진행 표시가 남지 않고 다시 만들 수 있다', async () => {
    const packsBefore = S().packs;
    const job = actions.buildPacks();
    assert.ok(S().busy);
    assert.equal(actions.enterTutorialSandbox({ track: 'coordinator' }).ok, true);
    assert.equal(actions.exitTutorialSandbox().ok, true);
    assert.equal(S().busy, null, '복귀 후 진행 표시가 남지 않는다');
    assert.equal(S().notice?.kind, 'warn', '멈춘 작업을 다시 하라고 알린다');
    assert.equal((await job).ok, false, '체험 전환으로 멈춘 작업의 결과는 버린다');
    assert.equal(S().busy, null);
    const again = await actions.buildPacks();
    assert.equal(again.ok, true, '복귀 후 다시 만들 수 있다');
    assert.equal(S().packs.length, 5);
    assert.notEqual(S().packs, packsBefore);
    assert.equal(subCount(), 5, '실제 작업 자료 유지');
  });

  it('(같은 계열) 편차 설명 카드를 불러오는 중에 체험에 들어갔다 나와도 "불러오는 중"으로 멈추지 않는다', async () => {
    const key = () => Object.keys(S().cards).find((k) => S().cards[k]?.loading);
    for (const k of Object.keys(S().cards)) delete S().cards[k]; // 이 시험만을 위해 카드 비우기(가짜 엔진은 설명 요청에 답하지 않음)
    actions.requestCard();
    await waitFor(() => !!key());
    actions.enterTutorialSandbox({ track: 'coordinator' });
    actions.exitTutorialSandbox();
    assert.equal(key(), undefined, '복귀 후 "불러오는 중" 카드가 남지 않아 다시 요청할 수 있다');
  });
});
