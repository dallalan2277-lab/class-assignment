// tutorial.test.mjs — Gate 1 W4: 스포트라이트 튜토리얼(D-007) 단위 시험
// 실행: node --test app/test/unit/tutorial.test.mjs   (가상 자료만 사용, 실제 학생 정보 0건)
// - 화면 컴포넌트(TourOverlay.jsx)는 Node 가 직접 읽을 수 없으므로, 여기서는
//   자료(tourSteps) · 가상 샌드박스(tourSandbox) · 계산(tourLogic)을 직접 불러 시험하고
//   .jsx / .css 는 글 내용(필수 문구·금지 사항)을 검사한다. 실제 브라우저 동작 확인은 보고서에 따로 적는다.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  COACH_TRACKS, SCREEN_HELP_TOURS, SCREEN_HELP_TITLES, SCREEN_CODES, TOUR_CONTRACT_IDS, TOUR_REPAIR_CONTRACT_IDS, TOUR_OPTIONAL_IDS,
  COACH_REQUIREMENTS, COACH_ACTION_TYPES, COACH_RIBBON_TEXT, COACH_RIBBON_EXIT, SOLID_NUDGE, OUTSIDE_NUDGE, collectTourIds,
  FREE_EXPLORE_BUTTON, FREE_BAR_TEXT, FREE_BAR_FOLLOW, FREE_BAR_END, FREE_TRACK_LABELS, FREE_RESUME_NOTE, FREE_RESTART_NOTE,
} from '../../src/ui/tutorial/tourSteps.mjs';
import {
  createTutorialSandbox, TUTORIAL_TRACKS, SANDBOX_KIND, SANDBOX_TOTALS, isTutorialStudentId, isTutorialStudentName,
} from '../../src/ui/tutorial/tourSandbox.mjs';
import {
  SPOT_COLOR, WELCOME_STORAGE_KEY, tourSelector, isVisibleRect, unionRect, clampRect, holeClipPath, sameRect, placeTip,
  coachBarSide, flattenTrack, progressOf, firstBeatOfStep, matchesAction, textMatches, hasSeenWelcome, markWelcomeSeen,
  practiceFits, resumePoint,
} from '../../src/ui/tutorial/tourLogic.mjs';

import { validateProject, FORMAT_VERSION, defaultRepairSettings, baseAssignmentHash, REPAIR_CAPACITY_SLACK } from '../../src/core/schema/schema.mjs';
import { makeBaseAssignment } from '../../src/core/importers/basePlan.mjs';
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { diagnoseBase, resolveCriteria } from '../../src/core/validator/repairCheck.mjs';
import { createDemoData } from '../../src/ui/state/demoData.mjs';
import { store, actions, selectors, setEngineFactory } from '../../src/ui/state/appStore.mjs';
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';
import { Collector, OTHER_CLASS_FIELDS } from '../../src/core/collect/collector.mjs';
import { toEngineInstance } from '../../src/core/adapter/toEngineInstance.mjs';
import { runAssignment } from '../../src/core/engine/index.mjs';
import { computeBundles } from '../../src/core/editor/bundles.mjs';
import { buildSwap } from '../../src/core/editor/editOps.mjs';
import { previewOp } from '../../src/core/editor/preview.mjs';

const TUTORIAL_DIR = fileURLToPath(new URL('../../src/ui/tutorial/', import.meta.url));
const readSrc = (name) => readFileSync(join(TUTORIAL_DIR, name), 'utf8');
const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
const allBeats = (track) => flattenTrack(COACH_TRACKS[track]);
const SELECTOR_RE = /^\[data-tour="[a-z0-9-]+"\]$/;

// ---------------------------------------------------------------------------
describe('A. 가상 샌드박스 — 담당자 트랙', () => {
  const sb = createTutorialSandbox('coordinator');

  it('A1. 가상 학생 136명(남 67·여 69), 현재 5개 반 → 새 5개 반', () => {
    assert.equal(sb.kind, SANDBOX_KIND);
    assert.equal(sb.track, 'coordinator');
    assert.equal(sb.synthetic, true);
    assert.equal(sb.formatVersion, FORMAT_VERSION);
    assert.deepEqual({ ...SANDBOX_TOTALS }, { students: 136, male: 67, female: 69, currentClasses: 5, targetClasses: 5 });
    const { students, currentClasses } = sb.project;
    const targetClasses = sb.project.targetClassSettings.classes;
    assert.equal(students.length, 136);
    assert.equal(students.filter((s) => s.gender === 'M').length, 67);
    assert.equal(students.filter((s) => s.gender === 'F').length, 69);
    assert.equal(currentClasses.length, 5);
    assert.equal(targetClasses.length, 5);
    assert.ok(targetClasses.reduce((n, c) => n + c.maxSize, 0) >= 136, '정원 합계가 학생 수보다 작으면 안 된다');
    assert.ok(targetClasses.reduce((n, c) => n + c.minSize, 0) <= 136);
    assert.equal(sb.project.assignmentMode, 'full', '담당자(전체 자동) 가이드 자료는 전체 자동 방식임을 분명히 한다');
    assert.equal('baseAssignment' in sb.project, false);
  });

  it('A2. 모든 학생이 가상 이름·가상 ID 이고 중복이 없다(실제 학생 정보 0건)', () => {
    const ids = new Set();
    const names = new Set();
    for (const s of sb.project.students) {
      assert.match(s.studentId, /^TUT-S\d{3}$/);
      assert.match(s.name, /^가상학생\d{3}$/);
      assert.ok(isTutorialStudentId(s.studentId) && isTutorialStudentName(s.name));
      ids.add(s.studentId);
      names.add(s.name);
    }
    assert.equal(ids.size, 136);
    assert.equal(names.size, 136);
    assert.equal(isTutorialStudentId('S001'), false);
    assert.equal(isTutorialStudentName('김철수'), false);
    // 연락처·주소·생년월일 같은 항목 자체가 없다
    const forbidden = /phone|tel|address|addr|birth|email|parent|guardian|연락처|주소|생년월일/i;
    for (const key of Object.keys(sb.project.students[0])) assert.doesNotMatch(key, forbidden);
  });

  it('A3. 공통 스키마 검사를 통과한다(validateProject 오류 0건)', () => {
    assert.deepEqual(validateProject(sb.project), []);
  });

  it('A4. 부를 때마다 똑같은 자료가 나온다(난수·현재 시각을 쓰지 않음)', () => {
    assert.equal(JSON.stringify(createTutorialSandbox('coordinator')), JSON.stringify(sb));
    assert.equal(JSON.stringify(createTutorialSandbox('homeroom')), JSON.stringify(createTutorialSandbox('homeroom')));
    const a = createTutorialSandbox('coordinator');
    a.project.students[0].name = '바뀜';
    assert.equal(createTutorialSandbox('coordinator').project.students[0].name, sb.project.students[0].name, '한 번 받은 자료를 고쳐도 다음 자료에 영향이 없어야 한다');
  });

  it('A5. 모르는 트랙은 거절하고, 인자를 비우면 담당자(전체 자동) 트랙', () => {
    assert.deepEqual([...TUTORIAL_TRACKS], ['repair', 'coordinator', 'homeroom']);
    assert.throws(() => createTutorialSandbox('admin'));
    assert.equal(createTutorialSandbox().track, 'coordinator');
  });

  it('A6. appStore.enterTutorialSandbox 가 읽는 이름(project·submissions·screen)을 갖췄다', () => {
    assert.equal(sb.screen, 'S1');
    assert.equal(sb.startScreen, 'S1');
    assert.equal(sb.submissions.length, 5);
    assert.ok(sb.project && Array.isArray(sb.project.students));
  });

  it('A7. 힌트가 가리키는 학생이 명단에 실제로 있다(듀엣 2쌍 · 5명 분리 그룹 · 충돌 1건)', () => {
    const byId = new Map(sb.project.students.map((s) => [s.studentId, s]));
    assert.equal(sb.hints.duets.length, 2);
    for (const d of sb.hints.duets) {
      assert.equal(d.studentIds.length, 2);
      for (const id of d.studentIds) assert.ok(byId.has(id));
    }
    assert.equal(sb.hints.separateGroup.studentIds.length, 5);
    const group = new Set(sb.hints.separateGroup.studentIds);
    for (const d of sb.hints.duets) {
      assert.equal(d.studentIds.filter((id) => group.has(id)).length, 1, '듀엣마다 한 명만 분리 그룹에 들어 있어야 한다');
    }
    assert.equal(sb.hints.conflict.studentIds.length, 2);
    assert.deepEqual(sb.hints.conflict.students.map((s) => s.name), ['가상학생012', '가상학생059']);
  });
});

// ---------------------------------------------------------------------------
describe('B. 가상 샌드박스 — 담당자 흐름을 실제 코어 모듈로 끝까지', () => {
  const sb = createTutorialSandbox('coordinator');
  const collector = new Collector(sb.project);
  let instance;
  let assignment;
  let bundles;

  before(async () => {
    const results = collector.ingestMany(sb.submissions);
    assert.deepEqual(results.map((r) => r.accepted), [true, true, true, true, true]);
  });

  it('B1. 5개 반 제출 완료 + 열린 관계 충돌 1건 → 원클릭 버튼은 아직 꺼져 있다', () => {
    const d = collector.dashboard();
    assert.equal(d.readyForOneClick, false);
    assert.deepEqual(d.blockers.map((b) => b.code), ['OPEN_CONFLICTS']);
    assert.equal(d.conflicts.length, 1);
    assert.equal(d.conflicts[0].conflictKey, sb.hints.conflict.conflictKey);
  });

  it('B2. 충돌을 정하면(가이드 ⑤) 원클릭 버튼이 켜진다', () => {
    const r = collector.resolveConflict(sb.hints.conflict.conflictKey, sb.hints.conflict.suggestedResolution);
    assert.equal(r.ok, true);
    const d = collector.dashboard();
    assert.equal(d.readyForOneClick, true);
    assert.deepEqual(d.blockers, []);
  });

  it('B3. 자동 반편성(가이드 ⑥)이 필수 조건을 지키는 편성을 만든다', async () => {
    const snap = collector.createSnapshot({ createdAt: '2026-12-16T09:00:00.000Z' });
    assert.equal(snap.ok, true);
    const ei = toEngineInstance(sb.project, snap.snapshot);
    assert.equal(ei.ok, true);
    instance = ei.instance;
    const res = await runAssignment({ instance, loadHighs: false, timeLimitMs: 1500 });
    assert.ok(['OPTIMAL', 'FEASIBLE'].includes(res.status), `엔진 상태: ${res.status}`);
    assignment = res.candidates[0].assignment;
    assert.equal(Object.keys(assignment).length, 136);
    // 듀엣은 같은 반, 분리 그룹 5명은 모두 다른 반
    for (const d of sb.hints.duets) assert.equal(assignment[d.studentIds[0]], assignment[d.studentIds[1]]);
    assert.equal(new Set(sb.hints.separateGroup.studentIds.map((id) => assignment[id])).size, 5);
    bundles = computeBundles(instance);
  });

  it('B4. 듀엣 ↔ 듀엣 맞교환(가이드 ⑨)은 필수 조건을 통과한다', () => {
    const [d1, d2] = sb.hints.duets;
    assert.notEqual(assignment[d1.studentIds[0]], assignment[d2.studentIds[0]], '두 듀엣은 서로 다른 새 반에 있어야 연습이 된다');
    const sw = buildSwap(assignment, bundles, [d1.studentIds[0]], [d2.studentIds[0]]);
    const pv = previewOp(instance, assignment, sw.op);
    assert.notEqual(pv.verdict, 'BLOCKED');
    assert.deepEqual(pv.blocking, []);
  });

  it('B5. 일부러 위반 시도: 듀엣 ↔ 묶음 아닌 학생 교환은 어느 학생을 골라도 필수 분리로 막힌다', () => {
    const [d1] = sb.hints.duets;
    const group = new Set(sb.hints.separateGroup.studentIds);
    let tried = 0;
    for (const s of instance.students) {
      if (assignment[s.studentId] === assignment[d1.studentIds[0]] || bundles.isBundled(s.studentId) || group.has(s.studentId)) continue;
      const sw = buildSwap(assignment, bundles, [d1.studentIds[0]], [s.studentId]);
      const pv = previewOp(instance, assignment, sw.op);
      tried += 1;
      assert.equal(pv.verdict, 'BLOCKED', `${s.studentId} 와의 교환이 막히지 않았다`);
      assert.ok(pv.blocking.some((b) => b.code === 'MUST_SEPARATE_VIOLATION'), `${s.studentId}: 필수 분리 사유가 없다`);
      for (const b of pv.blocking) assert.ok(typeof b.text === 'string' && b.text.length > 0);
    }
    assert.ok(tried >= 90, `시험한 상대 학생 수가 너무 적다(${tried})`);
  });
});

// ---------------------------------------------------------------------------
describe('C. 가상 샌드박스 — 담임 트랙', () => {
  const sb = createTutorialSandbox('homeroom');

  it('C1. 현재 1반 28명 + 다른 반 108명, 26명 검토·2명 미검토', () => {
    assert.equal(sb.track, 'homeroom');
    assert.equal(sb.synthetic, true);
    assert.equal(sb.classPackage.ownStudents.length, 28);
    assert.equal(sb.classPackage.otherStudents.length, 108);
    const ev = sb.draftSubmission.evaluations;
    assert.equal(ev.length, 28);
    assert.equal(ev.filter((e) => e.reviewed).length, 26);
    const unreviewed = ev.filter((e) => !e.reviewed);
    assert.deepEqual(unreviewed.map((e) => e.studentId), sb.hints.unreviewedStudentIds);
    assert.equal(sb.hints.firstUnreviewedStudentId, unreviewed[0].studentId);
    for (const e of unreviewed) assert.equal(e.schoolLifeGrade, 0, '미검토 학생은 0 그대로여야 한다');
    for (const e of ev) assert.ok(Number.isInteger(e.schoolLifeGrade) && e.schoolLifeGrade >= -3 && e.schoolLifeGrade <= 3);
  });

  it('C2. 다른 반 학생은 4항목(ID·반·번호·이름)만 — 성별·성적·등급이 담임 자료에 없다', () => {
    for (const s of sb.classPackage.otherStudents) {
      assert.deepEqual(Object.keys(s).sort(), [...OTHER_CLASS_FIELDS].sort());
      assert.match(s.name, /^가상학생\d{3}$/);
    }
    assert.equal('project' in sb, false, '담임 샌드박스에는 프로젝트 원본을 넣지 않는다');
    const ex = sb.hints.relationSearchExample;
    assert.equal(ex.name, '가상학생059');
    assert.ok(sb.classPackage.otherStudents.some((s) => s.studentId === ex.studentId));
  });

  it('C3. appStore.enterTutorialSandbox 가 읽는 이름(pkg·draft·screen)이 같은 자료를 가리킨다', () => {
    assert.equal(sb.pkg, sb.classPackage);
    assert.equal(sb.draft, sb.draftSubmission);
    assert.equal(sb.screen, 'S2');
  });
});

// ---------------------------------------------------------------------------
describe('D. ▶ 가이드 단계 정의(COACH_TRACKS)', () => {
  it('D1. 보정 12단계(추천·첫 번째) · 전체 자동 10단계 · 담임 6단계, 단계 ID 는 겹치지 않는다', () => {
    assert.deepEqual(Object.keys(COACH_TRACKS), ['repair', 'coordinator', 'homeroom']);
    assert.deepEqual(Object.keys(COACH_TRACKS), [...TUTORIAL_TRACKS]);
    assert.equal(COACH_TRACKS.repair.steps.length, 12);
    assert.equal(COACH_TRACKS.repair.recommended, true);
    assert.ok(!COACH_TRACKS.coordinator.recommended && !COACH_TRACKS.homeroom.recommended);
    assert.equal(COACH_TRACKS.coordinator.steps.length, 10);
    assert.equal(COACH_TRACKS.homeroom.steps.length, 6);
    assert.equal(COACH_TRACKS.repair.startScreen, 'S1');
    assert.equal(COACH_TRACKS.coordinator.startScreen, 'S1');
    assert.equal(COACH_TRACKS.homeroom.startScreen, 'S2');
    assert.match(COACH_TRACKS.coordinator.title, /전체 자동/);
    assert.match(COACH_TRACKS.repair.title, /보정/);
    const ids = Object.values(COACH_TRACKS).flatMap((t) => t.steps).map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const t of Object.values(COACH_TRACKS)) {
      assert.ok(t.title && t.summary);
      assert.equal(new Set(t.steps.map((s) => s.label)).size, t.steps.length, '목차 이름이 겹치면 안 된다');
    }
  });

  it('D2. 모든 장면에 제목·쉬운 설명·화면 코드가 있고, 대상은 data-tour 선택자다', () => {
    for (const track of TUTORIAL_TRACKS) {
      for (const b of allBeats(track)) {
        assert.ok(typeof b.title === 'string' && b.title.length >= 4, b.beatId);
        assert.ok(Array.isArray(b.body) && b.body.length >= 1 && b.body.every((p) => typeof p === 'string' && p.length > 0), b.beatId);
        assert.ok(SCREEN_CODES.includes(b.screen), `${b.beatId}: 화면 코드 ${b.screen}`);
        assert.ok(b.spot === null || (Array.isArray(b.spot) && b.spot.length > 0 && b.spot.every((s) => SELECTOR_RE.test(s))), b.beatId);
        for (const key of b.requires || []) assert.ok(COACH_REQUIREMENTS.includes(key), `${b.beatId}: ${key}`);
      }
    }
  });

  it('D3. 설명 단계(solid)와 실습 단계(action)가 섞이지 않는다', () => {
    for (const track of TUTORIAL_TRACKS) {
      for (const b of allBeats(track)) {
        if (b.solid) assert.equal(b.action, undefined, `${b.beatId}: 설명 단계에는 실습 판정이 없어야 한다`);
        if (b.action) {
          assert.ok(COACH_ACTION_TYPES.includes(b.action.type), b.beatId);
          assert.ok(b.spot, `${b.beatId}: 실습 단계에는 대상이 있어야 한다`);
          assert.ok(b.title.startsWith('👆'), `${b.beatId}: 실습 단계 제목은 👆 로 시작`);
          assert.match(b.praise, /^(맞아요|좋아요)! .+ ✓$/, `${b.beatId}: 칭찬 문구`);
          assert.equal(b.pulse, true, `${b.beatId}: 실습 단계는 테두리가 깜빡여야 한다`);
          if (b.action.type === 'observe') assert.ok(b.action.includes.length > 0);
        }
        if (b.free) assert.ok(b.action, `${b.beatId}: 막을 걷는 단계는 실습 단계여야 한다`);
      }
    }
  });

  it('D4. 세 트랙 모두 직접 해 보는 실습이 들어 있다(보정 3개 이상 · 전체 자동 5개 이상 · 담임 3개)', () => {
    assert.ok(allBeats('repair').filter((b) => b.action).length >= 3);
    assert.ok(allBeats('coordinator').filter((b) => b.action).length >= 5);
    assert.equal(allBeats('homeroom').filter((b) => b.action).length, 3);
    const adjust = allBeats('homeroom').find((b) => b.action?.type === 'adjust');
    assert.deepEqual(adjust.spot, [tourSelector('s2-grade-slider')]);
  });

  it('D5. "일부러 위반 시도해 보기" 장면이 있고, 그 전에 성공하는 교환을 먼저 해 본다', () => {
    const beats = allBeats('coordinator');
    const okIdx = beats.findIndex((b) => b.action?.type === 'observe' && b.action.includes.includes('교환 가능'));
    const blockedIdx = beats.findIndex((b) => b.action?.type === 'observe' && b.action.includes.includes('교환 불가'));
    assert.ok(okIdx > 0 && blockedIdx === okIdx + 1);
    const blocked = beats[blockedIdx];
    assert.match(blocked.title, /일부러/);
    assert.deepEqual(blocked.spot, [tourSelector('s5-preview-panel')]);
    assert.equal(blocked.stay, true, '결과를 읽을 시간이 필요하므로 자동으로 넘어가지 않는다');
    assert.equal(blocked.stepNo, 9);
    // 성공 판정 문구가 실패 판정 문구에 걸리지 않아야 한다(반대도)
    assert.equal(textMatches(beats[okIdx].action, '교환 불가 ✖'), false);
    assert.equal(textMatches(blocked.action, '교환 가능 ✔'), false);
    assert.equal(textMatches(blocked.action, '가능하지만 균형 악화 ⚠'), false);
  });

  it('D6. 담당자 트랙은 S1 → S3 → S4 → S5 → S9 순서로 화면을 거친다', () => {
    const order = [];
    for (const b of allBeats('coordinator')) if (order[order.length - 1] !== b.screen) order.push(b.screen);
    assert.deepEqual(order, ['S1', 'S3', 'S4', 'S5', 'S9']);
    assert.ok(allBeats('homeroom').every((b) => b.screen === 'S2'));
    const repairOrder = [];
    for (const b of allBeats('repair')) if (repairOrder[repairOrder.length - 1] !== b.screen) repairOrder.push(b.screen);
    assert.deepEqual(repairOrder, ['S1', 'S3', 'S4', 'S5', 'S9']);
  });

  it('D7. 각 트랙은 시작 안내로 열고 마침 장면(되짚기)으로 닫는다', () => {
    for (const track of TUTORIAL_TRACKS) {
      const beats = allBeats(track);
      assert.equal(beats[0].spot, null);
      assert.ok(beats[0].flow.length >= 4);
      const last = beats[beats.length - 1];
      assert.equal(last.finish, true);
      assert.ok(last.recap.length >= 4);
      assert.equal(beats.filter((b) => b.finish).length, 1);
    }
  });

  it('D8. 가이드 문구에 나오는 학생 이름은 샌드박스의 가상 학생뿐이다', () => {
    const known = new Set(['coordinator', 'repair'].flatMap((t) => createTutorialSandbox(t).project.students.map((s) => s.name)));
    const text = JSON.stringify(COACH_TRACKS) + JSON.stringify(SCREEN_HELP_TOURS);
    const mentioned = text.match(/가상학생\d+/g) || [];
    assert.ok(mentioned.length >= 2);
    for (const name of mentioned) assert.ok(known.has(name), name);
  });

  it('D9. 고정 문구: 위쪽 띠 · 설명 단계 알림', () => {
    assert.equal(COACH_RIBBON_TEXT, '가상 학생 136명으로 가이드 체험 중입니다 — 기존 작업 자료는 안전하게 보관됩니다');
    assert.equal(COACH_RIBBON_EXIT, '종료하고 돌아가기');
    assert.equal(SOLID_NUDGE, '이 단계는 설명이에요. 아래 [다음 ▸]을 눌러 주세요.');
    assert.ok(OUTSIDE_NUDGE.length > 0);
  });

  it('D10. 보정 트랙: 명세 3-1의 순서대로 화면 요소를 짚는다', () => {
    const spots = allBeats('repair').map((b) => (b.spot || []).map((x) => x.replace(/^\[data-tour="|"\]$/g, '')).join('+') || null);
    assert.deepEqual(spots, [
      null, 's1-mode-chooser', 's1-import-baseplan+s1-class-settings', 's3-collect-table', 's3-base-diagnosis', 's3-repair-criteria', 's3-btn-repair',
      's4-repair-summary', 's4-repair-exchanges', 's4-repair-verify', 's4-repair-class-table', 's5-student-card-duet', 's5-preview-panel', 's9-export-panel', null,
    ]);
  });

  it('D11. 보정 트랙 준비: [자동 보정] 실습이 planReady 를 채우고, 결과 화면부터는 planReady 가 필요하다', () => {
    const beats = allBeats('repair');
    const run = beats.find((b) => b.stepId === 'repair-07-run');
    assert.deepEqual(run.action, { type: 'click' });
    assert.deepEqual(run.provides, ['planReady']);
    for (const b of beats) {
      if (['S4', 'S5', 'S9'].includes(b.screen) && !b.finish) assert.deepEqual(b.requires, ['planReady'], b.beatId);
      if (['S1', 'S3'].includes(b.screen)) assert.equal(b.requires, undefined, b.beatId);
    }
    assert.ok(run.missingText && beats.find((b) => b.stepId === 'repair-08-summary').graceMs >= 5000);
  });

  it('D12. 보정 트랙 문구 규칙: 쉬운 말 · "최적"·"가장 좋은 배정" 단정 금지 · 화면 문장 가리키기 · 교육적 판단은 선생님', () => {
    const text = JSON.stringify(COACH_TRACKS.repair) + JSON.stringify(SCREEN_HELP_TOURS);
    assert.doesNotMatch(text, /최적|가장 좋은 배정|가장 좋은 편성|알고리즘|정수\s*계획|휴리스틱|솔버|HiGHS|사전식|목적\s*함수|가중치|탐색/);
    const repairText = JSON.stringify(COACH_TRACKS.repair);
    assert.match(repairText, /최대한 그대로/);
    assert.match(repairText, /화면의 문장을 그대로 확인/);
    assert.match(repairText, /교육적으로 알맞은지는 선생님이 판단/);
    assert.match(repairText, /스스로 넓히지 않/);
    assert.match(repairText, /필수 조건은 어떤 경우에도 풀지 않/);
    // 방식 카드 이름은 화면(ModeChooser)에 적힌 그대로 가리킨다
    assert.match(repairText, /기존 반편성안 보정 \(추천\)/);
    assert.match(repairText, /\\"전체 자동 반편성\\"/);
    // 담임 트랙: 두 방식 모두 담임 입력은 같다는 한 문장
    assert.match(JSON.stringify(COACH_TRACKS.homeroom.steps[0].body), /어느 편성 방식.*담임 입력은 똑같아요/);
  });
});

// ---------------------------------------------------------------------------
describe('E. ? 설명 보기 정의(SCREEN_HELP_TOURS)', () => {
  it('E1. 화면 8개(S0~S6, S9) 정확히', () => {
    assert.deepEqual(Object.keys(SCREEN_HELP_TOURS).sort(), ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S9']);
    assert.deepEqual(Object.keys(SCREEN_HELP_TITLES).sort(), Object.keys(SCREEN_HELP_TOURS).sort());
  });

  it('E2. 화면마다 3개 이상, 첫 항목은 화면 소개, 제목·설명이 모두 있다', () => {
    for (const [screen, steps] of Object.entries(SCREEN_HELP_TOURS)) {
      assert.ok(steps.length >= 3, `${screen}: ${steps.length}개`);
      assert.equal(steps[0].targets, null, `${screen}: 첫 항목은 화면 가운데 소개`);
      assert.equal(new Set(steps.map((s) => s.id)).size, steps.length, `${screen}: 항목 ID 중복`);
      for (const s of steps) {
        assert.ok(typeof s.title === 'string' && s.title.length > 0, `${screen}/${s.id}`);
        assert.ok(typeof s.body === 'string' && s.body.length >= 10, `${screen}/${s.id}`);
        assert.ok(s.targets === null || (Array.isArray(s.targets) && s.targets.length > 0 && s.targets.every((t) => SELECTOR_RE.test(t))), `${screen}/${s.id}`);
      }
    }
  });

  it('E2b. 보정 방식 설명: S1 두 방식 카드(두 방식 모두에서) · S3·S4 보정 요소 · S5·S9 보정 문장', () => {
    const ids = (screen) => SCREEN_HELP_TOURS[screen].flatMap((s) => s.targets || []);
    for (const id of ['s1-mode-chooser', 's1-mode-repair', 's1-mode-full', 's1-import-baseplan']) assert.ok(ids('S1').includes(tourSelector(id)), id);
    for (const id of ['s3-base-diagnosis', 's3-repair-criteria', 's3-btn-repair', 's3-btn-oneclick']) assert.ok(ids('S3').includes(tourSelector(id)), id);
    for (const id of ['s4-repair-summary', 's4-repair-exchanges', 's4-repair-verify', 's4-repair-class-table', 's4-grade-chart']) assert.ok(ids('S4').includes(tourSelector(id)), id);
    assert.match(JSON.stringify(SCREEN_HELP_TOURS.S5), /기초 ○반/);
    assert.match(JSON.stringify(SCREEN_HELP_TOURS.S9), /변경 내역/);
    assert.ok(ids('S0').includes(tourSelector('btn-start-repair-tour')));
  });

  it('E3. 여러 요소를 한 덩어리로 묶는 항목이 있다(선택자 배열)', () => {
    const multi = Object.values(SCREEN_HELP_TOURS).flat().filter((s) => s.targets && s.targets.length > 1);
    assert.ok(multi.length >= 1);
  });
});

// ---------------------------------------------------------------------------
describe('F. data-tour 계약(W3 명세 §4)', () => {
  it('F1. 계약 ID 19개 + 보정 계약 ID 12개가 모두 쓰이고, 그 밖의 ID 는 선택 목록에 적혀 있다', () => {
    assert.equal(TOUR_CONTRACT_IDS.length, 19);
    assert.equal(new Set(TOUR_CONTRACT_IDS).size, 19);
    assert.equal(TOUR_REPAIR_CONTRACT_IDS.length, 12);
    assert.equal(new Set(TOUR_REPAIR_CONTRACT_IDS).size, 12);
    assert.deepEqual([...TOUR_REPAIR_CONTRACT_IDS].sort(), [
      'btn-start-repair-tour', 's1-import-baseplan', 's1-mode-chooser', 's1-mode-full', 's1-mode-repair', 's3-base-diagnosis',
      's3-btn-repair', 's3-repair-criteria', 's4-repair-class-table', 's4-repair-exchanges', 's4-repair-summary', 's4-repair-verify',
    ]);
    const used = collectTourIds();
    for (const id of [...TOUR_CONTRACT_IDS, ...TOUR_REPAIR_CONTRACT_IDS]) assert.ok(used.includes(id), `계약 ID 미사용: ${id}`);
    const known = new Set([...TOUR_CONTRACT_IDS, ...TOUR_REPAIR_CONTRACT_IDS, ...TOUR_OPTIONAL_IDS]);
    for (const id of used) assert.ok(known.has(id), `목록에 없는 data-tour: ${id}`);
    for (const id of TOUR_REPAIR_CONTRACT_IDS) assert.ok(!TOUR_CONTRACT_IDS.includes(id), `두 계약 목록 중복: ${id}`);
    for (const id of TOUR_OPTIONAL_IDS) assert.ok(!TOUR_CONTRACT_IDS.includes(id) && !TOUR_REPAIR_CONTRACT_IDS.includes(id), `계약·선택 목록 중복: ${id}`);
    for (const id of TOUR_OPTIONAL_IDS) assert.ok(used.includes(id), `쓰지 않는 선택 ID: ${id}`);
  });

  it('F2. ▶ 가이드(코치)는 계약 ID 만 짚는다 — 선택 ID 는 계약 ID 옆의 보조 대상으로만(없으면 자동 건너뜀)', () => {
    const contract = new Set([...TOUR_CONTRACT_IDS, ...TOUR_REPAIR_CONTRACT_IDS].map(tourSelector));
    const optional = new Set(TOUR_OPTIONAL_IDS.map(tourSelector));
    const extras = [];
    for (const track of TUTORIAL_TRACKS) {
      for (const b of allBeats(track)) {
        const all = [...(b.spot || []), ...(b.action?.target || [])];
        if (all.length) assert.ok(contract.has(all[0]), `${b.beatId}: 첫 대상은 계약 ID 여야 한다 (${all[0]})`);
        for (const s of all) {
          assert.ok(contract.has(s) || optional.has(s), `${b.beatId}: ${s}`);
          if (!contract.has(s)) extras.push(`${b.beatId}:${s}`);
        }
      }
      if (track !== 'repair') for (const b of allBeats(track)) for (const s of b.spot || []) assert.ok(TOUR_CONTRACT_IDS.map(tourSelector).includes(s), `${b.beatId}: ${s}`);
    }
    // 보조 대상은 기초 배정안이 이미 있어 가져오기 칸이 접혀 있을 때 짚는 학급 표 하나뿐
    assert.deepEqual(extras, ['repair-03-baseplan:[data-tour="s1-class-settings"]']);
  });
});

// ---------------------------------------------------------------------------
describe('G. 화면 계산(tourLogic)', () => {
  it('G1. 구멍 뚫린 막: clip-path polygon(evenodd, 바깥 사각형 + 안쪽 사각형)', () => {
    assert.equal(
      holeClipPath(rect(100, 50, 200, 80)),
      'polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, 100px 50px, 100px 130px, 300px 130px, 300px 50px, 100px 50px)',
    );
    assert.equal(holeClipPath(null), 'none');
    assert.equal(holeClipPath(rect(10, 10, 0, 20)), 'none');
    assert.equal(SPOT_COLOR.toUpperCase(), '#FFD23F');
  });

  it('G2. 여러 요소를 한 사각형으로 묶고, 안 보이는 요소(크기 0)는 뺀다', () => {
    const u = unionRect([rect(10, 10, 100, 20), rect(300, 40, 50, 60), rect(900, 900, 0, 0)], 6);
    assert.deepEqual(u, { left: 4, top: 4, right: 356, bottom: 106, width: 352, height: 102 });
    assert.equal(unionRect([rect(0, 0, 0, 0)]), null);
    assert.equal(unionRect([]), null);
    assert.equal(isVisibleRect(rect(0, 0, 1, 30)), false);
    assert.equal(isVisibleRect(rect(0, 0, 30, 30)), true);
    assert.equal(isVisibleRect(null), false);
  });

  it('G3. 화면 밖으로 나간 부분은 잘라 낸다', () => {
    const c = clampRect(rect(-20, -10, 2000, 300), 1280, 720);
    assert.deepEqual([c.left, c.top, c.right, c.bottom], [4, 4, 1276, 290]);
    assert.equal(clampRect(null, 1280, 720), null);
    assert.equal(sameRect(rect(1, 2, 3, 4), rect(1.2, 2, 3, 4)), true);
    assert.equal(sameRect(rect(1, 2, 3, 4), rect(5, 2, 3, 4)), false);
    assert.equal(sameRect(null, null), true);
    assert.equal(sameRect(null, rect(1, 2, 3, 4)), false);
  });

  it('G4. 말풍선: 아래 자리가 있으면 아래, 없으면 위, 대상이 없으면 가운데 — 어느 경우도 화면 안', () => {
    const vp = { tipWidth: 360, tipHeight: 180, viewportWidth: 1280, viewportHeight: 720 };
    const below = placeTip({ target: rect(100, 100, 200, 40), ...vp });
    assert.equal(below.side, 'below');
    assert.equal(below.top, 154);
    const above = placeTip({ target: rect(100, 600, 200, 80), ...vp });
    assert.equal(above.side, 'above');
    assert.equal(above.top, 600 - 14 - 180);
    const center = placeTip({ target: null, ...vp });
    assert.deepEqual(center, { side: 'center', left: 460, top: 270 });
    // 가장자리: 왼쪽 끝·오른쪽 끝 대상이어도 말풍선이 화면 밖으로 나가지 않는다
    for (const target of [rect(0, 100, 20, 20), rect(1260, 100, 20, 20), rect(0, 0, 1280, 720), rect(600, 300, 10, 10)]) {
      const p = placeTip({ target, ...vp });
      assert.ok(p.left >= 12 && p.left + 360 <= 1280 - 12, JSON.stringify(p));
      assert.ok(p.top >= 12 && p.top + 180 <= 720 - 12, JSON.stringify(p));
    }
  });

  it('G5. 코치 바가 대상을 가리면 위로 옮긴다', () => {
    const base = { barHeight: 220, viewportHeight: 720, topReserved: 56 };
    assert.equal(coachBarSide({ hole: rect(100, 100, 300, 100), ...base }), 'bottom');
    assert.equal(coachBarSide({ hole: rect(100, 560, 300, 100), ...base }), 'top');
    assert.equal(coachBarSide({ hole: rect(0, 60, 1280, 650), ...base }), 'bottom', '위에도 자리가 없으면 아래에 둔다');
    assert.equal(coachBarSide({ hole: null, ...base }), 'bottom');
  });

  it('G6. 단계 펼치기와 진행률', () => {
    const beats = allBeats('coordinator');
    assert.equal(beats.length, 13, '10단계 + ⑨의 이어지는 장면 2개 + ⑩의 이어지는 장면 1개');
    assert.equal(allBeats('homeroom').length, 7);
    assert.equal(allBeats('repair').length, 15, '12단계 + ⑩·⑪·⑫의 이어지는 장면 1개씩');
    assert.deepEqual(progressOf(allBeats('repair'), 0), { stepNo: 1, stepCount: 12, percent: 7 });
    assert.equal(new Set(beats.map((b) => b.beatId)).size, beats.length);
    assert.deepEqual(progressOf(beats, 0), { stepNo: 1, stepCount: 10, percent: 8 });
    assert.deepEqual(progressOf(beats, beats.length - 1), { stepNo: 10, stepCount: 10, percent: 100 });
    assert.deepEqual(progressOf([], 0), { stepNo: 0, stepCount: 0, percent: 0 });
    let prev = 0;
    beats.forEach((b, i) => {
      const p = progressOf(beats, i).percent;
      assert.ok(p > prev);
      prev = p;
    });
    assert.equal(beats[firstBeatOfStep(beats, 8)].stepId, 'coord-09-duet');
    assert.equal(beats[firstBeatOfStep(beats, 9)].beatId, 'coord-10-finish');
    assert.equal(firstBeatOfStep(beats, 99), 0);
    const ninth = beats.filter((b) => b.stepNo === 9);
    assert.deepEqual(ninth.map((b) => [b.partIndex, b.partCount, b.screen]), [[0, 3, 'S5'], [1, 3, 'S5'], [2, 3, 'S5']]);
  });

  it('G7. 실습 판정: 누르기 · 값 바꾸기 · 화면 글 확인', () => {
    const click = { type: 'click' };
    assert.equal(matchesAction(click, { type: 'click' }), true);
    assert.equal(matchesAction(click, { type: 'pointerdown' }), false);
    assert.equal(matchesAction(click, { type: 'keydown', key: 'Enter' }), false, '키보드 Enter 는 브라우저가 click 으로 바꿔 준다');
    const adjust = { type: 'adjust' };
    for (const key of ['ArrowUp', 'ArrowDown', 'Home', 'End', '0', '3']) assert.equal(matchesAction(adjust, { type: 'keydown', key }), true, key);
    assert.equal(matchesAction(adjust, { type: 'keydown', key: 'Tab' }), false);
    assert.equal(matchesAction(adjust, { type: 'keydown', key: 'Escape' }), false);
    assert.equal(matchesAction(adjust, { type: 'input' }), true);
    assert.equal(matchesAction(adjust, { type: 'pointerup', startedInside: true }), true);
    assert.equal(matchesAction(adjust, { type: 'pointerup', startedInside: false }), false);
    assert.equal(matchesAction({ type: 'observe', includes: ['x'] }, { type: 'click' }), false);
    assert.equal(matchesAction({ type: 'enabled' }, { type: 'click' }), false);
    assert.equal(matchesAction(null, { type: 'click' }), false);
    assert.equal(matchesAction(click, null), false);
    const observe = { type: 'observe', includes: ['교환 가능', '가능하지만'] };
    assert.equal(textMatches(observe, '결과: 교환 가능 ✔'), true);
    assert.equal(textMatches(observe, '가능하지만 균형 악화 ⚠'), true);
    assert.equal(textMatches(observe, '상대를 골라 주세요'), false);
    assert.equal(textMatches(observe, undefined), false);
    assert.equal(textMatches(click, '교환 가능'), false);
  });
});

// ---------------------------------------------------------------------------
describe('H. 환영 카드 기억 — 불리언 1개(ca_seen_welcome=1)만', () => {
  const fakeStorage = () => {
    const data = new Map();
    return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)) };
  };

  it('H1. 기본은 이번 창(sessionStorage)에만 남긴다', () => {
    const session = fakeStorage();
    const local = fakeStorage();
    assert.equal(WELCOME_STORAGE_KEY, 'ca_seen_welcome');
    assert.equal(hasSeenWelcome({ session, local }), false);
    assert.deepEqual(markWelcomeSeen({ session, local }), { session: true, local: false });
    assert.deepEqual([...session.data.entries()], [['ca_seen_welcome', '1']]);
    assert.equal(local.data.size, 0);
    assert.equal(hasSeenWelcome({ session, local }), true);
  });

  it('H2. "다음부터 보지 않기"를 고른 때만 이 PC(localStorage)에 남기고, 그때도 값은 1 하나뿐', () => {
    const session = fakeStorage();
    const local = fakeStorage();
    markWelcomeSeen({ session, local, persist: true });
    assert.deepEqual([...local.data.entries()], [['ca_seen_welcome', '1']]);
    assert.deepEqual([...session.data.entries()], [['ca_seen_welcome', '1']]);
    assert.equal(hasSeenWelcome({ session: fakeStorage(), local }), true, '새 창에서도 기억');
  });

  it('H3. 저장소를 쓸 수 없는 브라우저에서도 오류 없이 동작한다', () => {
    const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    assert.equal(hasSeenWelcome({ session: broken, local: broken }), false);
    assert.deepEqual(markWelcomeSeen({ session: broken, local: broken, persist: true }), { session: false, local: false });
    assert.equal(hasSeenWelcome(), false);
    assert.deepEqual(markWelcomeSeen(), { session: false, local: false });
    assert.equal(hasSeenWelcome({ session: { getItem: () => '0' } }), false);
  });
});

// ---------------------------------------------------------------------------
describe('I. 소스 검사 — 브라우저 전용·외부 요청 0건·저장 금지 사항', () => {
  const files = readdirSync(TUTORIAL_DIR).sort();
  const sources = Object.fromEntries(files.map((f) => [f, readSrc(f)]));
  const code = (name) => sources[name].replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1'); // 주석 제거

  it('I1. 필수 파일이 모두 있다', () => {
    for (const f of ['TourOverlay.jsx', 'index.mjs', 'tourSandbox.mjs', 'tourSteps.mjs', 'tutorial.css']) assert.ok(files.includes(f), f);
    for (const f of files) assert.match(f, /\.(mjs|jsx|css)$/, `예상하지 못한 파일: ${f}`);
  });

  it('I2. node: 모듈·process·Buffer·require 를 쓰지 않는다(브라우저 전용 순수 ESM)', () => {
    for (const f of files.filter((n) => !n.endsWith('.css'))) {
      const c = code(f);
      assert.doesNotMatch(c, /from\s+['"]node:|import\(\s*['"]node:/, f);
      assert.doesNotMatch(c, /\bprocess\.|\bBuffer\b|\brequire\(|__dirname|__filename/, f);
    }
  });

  it('I3. 외부 주소·웹폰트·바깥 그림 파일을 부르지 않는다(실행 중 외부 요청 0건)', () => {
    for (const f of files) {
      assert.doesNotMatch(sources[f], /https?:\/\//i, `${f}: 외부 주소`);
      assert.doesNotMatch(sources[f], /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/, `${f}: 네트워크 호출`);
    }
    assert.doesNotMatch(sources['tutorial.css'], /@import|url\(|@font-face/i);
  });

  it('I4. 브라우저 저장소에 쓰는 곳은 tourLogic 한 곳, 키는 ca_seen_welcome 하나', () => {
    for (const f of files.filter((n) => !n.endsWith('.css'))) {
      const c = code(f);
      if (f !== 'tourLogic.mjs') assert.doesNotMatch(c, /\.setItem\(|\.getItem\(|\.removeItem\(/, `${f}: 저장소 직접 접근`);
      assert.doesNotMatch(c, /indexedDB|document\.cookie|caches\./, f);
    }
    const logic = code('tourLogic.mjs');
    const calls = logic.match(/\.(setItem|getItem)\(([^)]*)\)/g) || [];
    assert.ok(calls.length >= 2);
    for (const call of calls) assert.match(call, /\(WELCOME_STORAGE_KEY(, '1')?\)$/, call);
  });

  it('I5. 샌드박스는 난수·현재 시각을 쓰지 않고, 화면 파일은 상태·컴포넌트 폴더를 import 하지 않는다', () => {
    assert.doesNotMatch(code('tourSandbox.mjs'), /Math\.random|Date\.now|new Date\(\)/);
    const imports = [...code('TourOverlay.jsx').matchAll(/from\s+'([^']+)'|import\s+'([^']+)'/g)].map((m) => m[1] || m[2]);
    assert.deepEqual(imports.sort(), ['./tourLogic.mjs', './tourSandbox.mjs', './tourSteps.mjs', './tutorial.css', 'preact/compat', 'preact/hooks']);
    for (const f of ['tourSteps.mjs', 'tourLogic.mjs']) {
      const own = [...code(f).matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
      assert.ok(own.every((p) => p.startsWith('./')), `${f}: ${own}`);
    }
    const sandboxImports = [...code('tourSandbox.mjs').matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    assert.ok(sandboxImports.every((p) => p.startsWith('../../core/')), `tourSandbox: ${sandboxImports}`);
  });

  it('I6. index.mjs 가 약속한 이름을 모두 내보낸다', () => {
    const idx = sources['index.mjs'];
    for (const name of ['TourOverlay', 'HelpSpotlight', 'WelcomeModal', 'COACH_TRACKS', 'SCREEN_HELP_TOURS', 'createTutorialSandbox']) {
      assert.match(idx, new RegExp(`\\b${name}\\b`), name);
    }
    const jsx = sources['TourOverlay.jsx'];
    for (const name of ['CoachOverlay', 'HelpSpotlight', 'WelcomeModal', 'TourOverlay']) {
      assert.match(jsx, new RegExp(`export function ${name}\\(`), name);
    }
  });

  it('I7. 화면 파일에 필수 조작과 문구가 들어 있다', () => {
    const jsx = sources['TourOverlay.jsx'];
    for (const text of ['건너뛰기', '◂ 이전', '다음 ▸', '◀ 이전', '다음 ▶', '바로 시작하기', '🌱 처음이에요 — 가이드와 함께 시작', '목차']) {
      assert.ok(jsx.includes(text), text);
    }
    assert.match(jsx, /scrollIntoView\(\{[^}]*block: 'center'/);
    assert.match(jsx, /behavior: prefersReducedMotion\(\) \? 'auto' : 'smooth'/);
    assert.match(jsx, /requestAnimationFrame/);
    assert.match(jsx, /cancelAnimationFrame/);
    for (const key of ['Escape', 'ArrowRight', 'ArrowLeft']) assert.ok(jsx.includes(`'${key}'`), key);
    assert.match(jsx, /holeClipPath\(hole\)/);
    assert.match(jsx, /role="progressbar"/);
    assert.match(jsx, /aria-modal="true"/);
    // 설명 보기는 작업 자료를 바꾸는 콜백을 받지 않는다
    const help = jsx.slice(jsx.indexOf('export function HelpSpotlight('), jsx.indexOf('export function WelcomeModal('));
    assert.doesNotMatch(help, /onEnterSandbox|onExitSandbox|onNavigate|onEnsure|createTutorialSandbox/);
    assert.equal((jsx.match(/removeEventListener/g) || []).length, (jsx.match(/addEventListener/g) || []).length, '붙인 이벤트는 모두 떼어야 한다');
  });
});

// ---------------------------------------------------------------------------
describe('J. 스타일(tutorial.css) — 명세 고정 값 · 움직임 줄이기 · 명도 대비', () => {
  const css = readSrc('tutorial.css');
  // `--tour-x: #hex` 또는 `--tour-x: var(--앱토큰, #hex)` 를 읽는다. vars = 토큰이 없을 때 쓰는 값.
  const decl = [...css.matchAll(/(--tour-[a-z-]+):\s*(?:var\((--[a-z0-9-]+),\s*)?(#[0-9a-f]{6})\b/gi)];
  const vars = Object.fromEntries(decl.map((m) => [m[1], m[3].toLowerCase()]));
  const tokenOf = Object.fromEntries(decl.filter((m) => m[2]).map((m) => [m[1], m[2]]));
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  const AA_PAIRS = [
    ['--tour-ink', '--tour-surface'], ['--tour-muted', '--tour-surface'], ['--tour-ink', '--tour-tint'], ['--tour-muted', '--tour-tint'],
    ['--tour-ink', '--tour-track'], ['--tour-ink', '--tour-press'],
    ['--tour-surface', '--tour-accent'], ['--tour-surface', '--tour-accent-strong'], ['--tour-surface', '--tour-night'],
    ['--tour-night', '--tour-spot'], ['--tour-praise-ink', '--tour-praise-bg'], ['--tour-nudge-ink', '--tour-nudge-bg'],
    ['--tour-accent', '--tour-tint'],
  ];

  it('J1. 노란 스포트라이트 #FFD23F · 9999px 어두운 그림자 · 필수 클래스', () => {
    assert.equal(vars['--tour-spot'], '#ffd23f');
    assert.match(css, /--tour-dim:\s*rgba\(18, 12, 48, 0\.62\)/);
    assert.match(css, /\.tspot\s*\{[^}]*box-shadow:\s*0 0 0 9999px rgba\(18, 12, 48, 0\.62\)/);
    assert.match(css, /\.tspot\s*\{[^}]*border:\s*3px solid var\(--tour-spot\)/);
    for (const cls of ['.tdim', '.tring', '.tring.pulse', '.tshield', '.tcoach', '.tribbon', '.tour', '.tspot', '.tip', '.twelcome']) {
      assert.ok(css.includes(`${cls} {`) || css.includes(`${cls},`), cls);
    }
    assert.match(css, /\.tring\s*\{[^}]*pointer-events:\s*none/);
    assert.match(css, /\.tspot\s*\{[^}]*pointer-events:\s*none/);
  });

  it('J2. 움직임 줄이기 설정에서 깜빡임·전환을 끈다', () => {
    const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    assert.ok(block.length > 50);
    assert.match(block, /\.tring\.pulse\s*\{[^}]*animation:\s*none/);
    assert.match(block, /transition:\s*none/);
  });

  it('J3. 글자·바탕 색 대비가 WCAG AA(4.5:1) 이상이다', () => {
    for (const [fg, bg] of AA_PAIRS) {
      assert.ok(vars[fg] && vars[bg], `${fg} / ${bg} 값을 찾지 못함`);
      const ratio = contrast(vars[fg], vars[bg]);
      assert.ok(ratio >= 4.5, `${fg} on ${bg}: ${ratio.toFixed(2)}:1`);
    }
    // 버튼 테두리처럼 글자가 아닌 조작 요소는 3:1 이상
    assert.ok(contrast(vars['--tour-control-line'], vars['--tour-surface']) >= 3);
  });

  it('J3b. 앱 공통 토큰(styles/tokens.css)이 있으면 그 값으로도 대비가 4.5:1 이상이다', (t) => {
    const tokensPath = fileURLToPath(new URL('../../src/ui/styles/tokens.css', import.meta.url));
    if (!existsSync(tokensPath)) return t.skip('tokens.css 가 아직 없음');
    const tokens = Object.fromEntries([...readFileSync(tokensPath, 'utf8').matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2].toLowerCase()]));
    const live = (name) => tokens[tokenOf[name]] ?? vars[name];
    assert.ok(Object.keys(tokenOf).length >= 8);
    for (const [fg, bg] of AA_PAIRS) {
      const ratio = contrast(live(fg), live(bg));
      assert.ok(ratio >= 4.5, `${fg} on ${bg}: ${ratio.toFixed(2)}:1 (${live(fg)} / ${live(bg)})`);
    }
  });

  it('J4. 누르는 곳은 충분히 크고(44px), 본문 글자는 16px 이상이다', () => {
    assert.match(css, /\.tbtn\s*\{[^}]*min-height:\s*44px/);
    assert.match(css, /font-size:\s*16px/);
    const sizes = [...css.matchAll(/font-size:\s*(\d+)px/g)].map((m) => Number(m[1]));
    assert.ok(Math.min(...sizes) >= 14, `가장 작은 글자 ${Math.min(...sizes)}px`);
    assert.match(css, /:focus-visible/);
  });
});

// ---------------------------------------------------------------------------
describe('R. 가상 샌드박스 — 기존 반편성안 보정 트랙(G2A)', () => {
  const sb = createTutorialSandbox('repair');
  const base = sb.project.baseAssignment;
  let instance;
  const repairResults = {};

  before(async () => {
    const collector = new Collector(sb.project);
    assert.deepEqual(collector.ingestMany(sb.submissions).map((r) => r.accepted), [true, true, true, true, true]);
    const snap = collector.createSnapshot({ createdAt: '2026-12-16T09:00:00.000Z' });
    assert.equal(snap.ok, true);
    const ei = toEngineInstance(sb.project, snap.snapshot);
    assert.equal(ei.ok, true);
    instance = ei.instance;
    for (const loadHighs of [false, true]) {
      repairResults[loadHighs] = await runRepair({ instance, baseAssignment: base.assignment, criteria: sb.project.repairSettings, loadHighs, timeLimitMs: 10000 });
    }
  });

  it('R1. 가상 학생 136명(남 67·여 69) · 가상 이름·ID만 · 보정 방식 프로젝트', () => {
    assert.equal(sb.kind, SANDBOX_KIND);
    assert.equal(sb.track, 'repair');
    assert.equal(sb.synthetic, true);
    assert.equal(sb.screen, 'S1');
    assert.equal(sb.submissions.length, 5);
    const { students } = sb.project;
    assert.equal(students.length, 136);
    assert.equal(students.filter((s) => s.gender === 'M').length, 67);
    for (const s of students) {
      assert.ok(isTutorialStudentId(s.studentId) && isTutorialStudentName(s.name), s.name);
      assert.deepEqual(Object.keys(s.scores), ['석차']);
    }
    assert.equal(sb.project.assignmentMode, 'repair');
    assert.deepEqual(sb.project.academicSettings, { enabled: true, subjects: ['석차'], direction: 'lower_better', aggregate: 'mean_of_available', minSubjects: 1 });
    assert.deepEqual(sb.project.repairSettings, defaultRepairSettings());
  });

  it('R2. 가상 석차는 1~136등이 한 번씩, 기초 배정은 석차 순으로 5개 반에 고르게', () => {
    const ranks = sb.project.students.map((s) => s.scores['석차']).sort((a, b) => a - b);
    assert.deepEqual(ranks, Array.from({ length: 136 }, (_, i) => i + 1));
    const rankOf = new Map(sb.project.students.map((s) => [s.studentId, s.scores['석차']]));
    const byClass = new Map();
    for (const [id, cid] of Object.entries(base.assignment)) byClass.set(cid, [...(byClass.get(cid) ?? []), rankOf.get(id)]);
    assert.deepEqual([...byClass.keys()].sort(), ['N1', 'N2', 'N3', 'N4', 'N5']);
    const sizes = [...byClass.values()].map((l) => l.length);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `반 인원 ${sizes}`);
    const means = [...byClass.values()].map((l) => l.reduce((a, b) => a + b, 0) / l.length);
    assert.ok(Math.max(...means) - Math.min(...means) <= 3, `반 평균 석차 ${means}`);
  });

  it('R3. 기초 배정안은 core 정식 함수로 만들고 validateProject 를 통과한다(정원 = 기초 인원 ± 2)', () => {
    assert.deepEqual(validateProject(sb.project), []);
    assert.equal(base.kind, 'BaseAssignment');
    assert.equal(base.contentHash, baseAssignmentHash(base.assignment));
    assert.equal(JSON.stringify(makeBaseAssignment(base.assignment, { sourceLabel: base.sourceLabel, importedAt: base.importedAt })), JSON.stringify(base));
    assert.equal(Object.keys(base.assignment).length, 136);
    for (const c of sb.project.targetClassSettings.classes) {
      const n = Object.values(base.assignment).filter((x) => x === c.classId).length;
      assert.equal(c.minSize, n - REPAIR_CAPACITY_SLACK);
      assert.equal(c.maxSize, n + REPAIR_CAPACITY_SLACK);
      assert.match(c.name, /^\d반$/);
    }
    assert.doesNotMatch(base.sourceLabel, /[\\/]/, '파일 이름만(경로 없음)');
  });

  it('R4. 부를 때마다 같은 자료(시드 고정)이고, 받은 자료를 고쳐도 다음 자료에 영향이 없다', () => {
    assert.equal(JSON.stringify(createTutorialSandbox('repair')), JSON.stringify(sb));
    const demo = createDemoData('repair');
    assert.equal(demo.track, 'repair');
    assert.equal(demo.role, 'coordinator');
    assert.equal(JSON.stringify(demo.project), JSON.stringify(sb.project), 'demoData 의 보정 체험 자료 = 가이드 샌드박스 자료');
  });

  it('R5. 담임 입력으로 드러나는 문제는 조금만: 필수 분리 2쌍 · 갈라진 필수 동반 1쌍 · 되도록 떨어뜨리기 1쌍, 열린 충돌 0건', () => {
    const p = sb.hints.problems;
    assert.equal(p.mustSeparate.length, 2);
    assert.equal(p.mustTogether.length, 1);
    assert.equal(p.preferSeparate.length, 1);
    for (const pair of [...p.mustSeparate, ...p.preferSeparate]) assert.equal(base.assignment[pair.studentIds[0]], base.assignment[pair.studentIds[1]]);
    for (const pair of p.mustTogether) assert.notEqual(base.assignment[pair.studentIds[0]], base.assignment[pair.studentIds[1]]);
    const criteria = resolveCriteria(instance, sb.project.repairSettings);
    const d = diagnoseBase(instance, base.assignment, criteria);
    assert.equal(d.counts.hard, 3, '필수 위반 3건(필수 분리 2 + 필수 동반 1)');
    assert.equal(d.counts.prefer, 1);
    // [D-031] 기존 음 등급 인원 쏠림 두 건에 합계 부담 두 건이 추가된다.
    assert.equal(d.burden.filter(w => w.code === 'BURDEN_SUM').length, 2);
    assert.equal(d.counts.burden, 4);
    const c = new Collector(sb.project);
    c.ingestMany(sb.submissions);
    assert.equal(c.dashboard().conflicts.length, 0);
    assert.deepEqual(c.dashboard().blockers, []);
  });

  it('R6. 자동 보정 결과: REPAIRED · 필수 이동 5명과 추가 한도 6명 이내 · 필수 위반 0 · 독립 검증 통과', () => {
    const r = repairResults[false];
    assert.equal(r.status, 'REPAIRED');
    assert.equal(r.stages.hard.movedCount, 5);
    assert.equal(r.stages.soft.budget, 6); // 136명은 50명 단위 올림 × 2명
    assert.ok(r.stages.soft.movedCount <= r.stages.soft.budget);
    assert.ok(r.movedCount >= 2 && r.movedCount <= 11, `이동 ${r.movedCount}명`);
    assert.deepEqual(r.verification, { valid: true, criteriaOk: true, movedCountMatches: true });
    assert.deepEqual(r.comparison.hard.after, []);
    assert.equal(r.comparison.hard.resolved.length, 3);
    assert.equal(r.comparison.moved, r.movedCount);
    assert.ok(r.comparison.exchanges.length >= 1);
    for (const ex of r.comparison.exchanges) assert.ok(ex.reasons.length >= 1, '교환 묶음마다 근거가 있다');
    const p = sb.hints.problems;
    for (const pair of p.mustSeparate) assert.notEqual(r.assignment[pair.studentIds[0]], r.assignment[pair.studentIds[1]]);
    for (const pair of p.mustTogether) assert.equal(r.assignment[pair.studentIds[0]], r.assignment[pair.studentIds[1]]);
  });

  it('R7. HiGHS 없이(loadHighs:false)와 함께(loadHighs:true) 같은 상태·같은 이동 수', () => {
    const [a, b] = [repairResults[false], repairResults[true]];
    assert.equal(b.status, a.status);
    assert.equal(b.movedCount, a.movedCount);
    assert.deepEqual(b.verification, a.verification);
  });
});

// ---------------------------------------------------------------------------
describe('S. 저장소 연결 — 보정 트랙 체험 들어가기·나오기(appStore)', () => {
  before(() => { actions.wipeAll(); store.setTourHandler(null); });
  after(() => { if (store.isTutorialActive()) actions.exitTutorialSandbox(); store.setTourHandler(null); actions.wipeAll(); });

  it('S1. requestTour(\'repair\') → 보정 방식 가상 자료, 수합 완료 · 기초 배정 진단 준비, 끝내면 원래 상태', () => {
    const before = store.get();
    actions.requestTour('repair');
    const s = store.get();
    assert.equal(store.isTutorialActive(), true);
    assert.equal(s.tutorial.track, 'repair');
    assert.equal(s.role, 'coordinator');
    assert.equal(s.screen, 'S1');
    assert.equal(selectors.mode(s), 'repair');
    assert.equal(s.project.students.length, 136);
    assert.deepEqual(s.projectErrors, []);
    assert.equal(s.collector.dashboard().readyForOneClick, true);
    const diag = selectors.baseDiagnosis(s);
    assert.equal(diag.ready, true);
    assert.equal(diag.diagnosis.counts.hard, 3);
    actions.exitTutorialSandbox();
    assert.equal(store.isTutorialActive(), false);
    assert.equal(store.get().project, before.project);
  });

  it('S2. 전체 자동 트랙 자료는 전체 자동 방식임이 분명하다(방식 선택 화면이 생겨도 기존 단계 대상이 보임)', () => {
    actions.requestTour('coordinator');
    assert.equal(store.get().tutorial.track, 'coordinator');
    assert.equal(selectors.mode(store.get()), 'full');
    actions.exitTutorialSandbox();
  });

  it('S3. [▶ 가이드]는 지금 방식에 맞는 트랙을 고른다(없으면 추천인 보정, 담임이면 담임)', () => {
    const seen = [];
    store.setTourHandler((req) => { seen.push(req); return true; });
    actions.goHome();
    actions.requestTour('tutorial');
    assert.equal(seen.at(-1).track, 'repair', '프로젝트도 고른 방식도 없으면 추천인 보정');
    actions.chooseMode('full');
    actions.requestTour('tutorial');
    assert.equal(seen.at(-1).track, 'coordinator', '전체 자동을 골랐으면 전체 자동 트랙');
    actions.setRole('homeroom');
    actions.requestTour('tutorial');
    assert.equal(seen.at(-1).track, 'homeroom');
    for (const k of ['repair', 'coordinator', 'homeroom']) {
      actions.requestTour(k);
      assert.equal(seen.at(-1).track, k);
    }
    actions.requestTour('help');
    assert.equal(seen.at(-1).track, null);
    store.setTourHandler(null);
    actions.chooseMode('repair');
    actions.goHome();
  });
});

// ---------------------------------------------------------------------------
describe('F. 연습 자료로 자유롭게 살펴보기(가이드 없이) — G2A F6', () => {
  const S = () => store.get();
  const waitFor = async (pred, ms = 30000) => {
    const t0 = Date.now();
    while (!pred()) {
      if (Date.now() - t0 > ms) throw new Error('기다리는 상태가 오지 않음');
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  // Worker 대신 같은 프로세스의 엔진 처리기(HiGHS 없이)
  const fakeEngine = () => {
    const w = { onmessage: null, onerror: null, terminate() {} };
    const post = (m) => setTimeout(() => w.onmessage?.({ data: m }), 0);
    const handle = createEngineHandler(post, { loadHighs: false });
    w.postMessage = (msg) => handle(msg.type === 'RUN_ASSIGNMENT' ? { ...msg, timeLimitMs: 800, explain: false } : msg);
    setTimeout(() => w.onmessage?.({ data: { type: 'READY' } }), 0);
    return w;
  };
  /** 선생님 원래 자료(합성): 담당자 · 전체 자동 방식을 고른 상태 · 준비 화면 */
  const makeReal = () => {
    if (store.isTutorialActive()) actions.exitTutorialSandbox();
    actions.wipeAll();
    actions.setRole('coordinator');
    actions.chooseMode('full');
    actions.go('S1');
    return S();
  };
  const sameAsReal = (real) => {
    const s = S();
    assert.equal(store.isTutorialActive(), false);
    assert.equal(s.tutorial, real.tutorial);
    assert.equal(s.project, real.project);
    assert.equal(s.collector, real.collector);
    assert.equal(s.plans, real.plans);
    assert.equal(s.role, real.role);
    assert.equal(s.screen, real.screen);
    assert.equal(s.pendingMode, real.pendingMode);
  };
  const repairBeats = allBeats('repair');
  const idxOf = (beats, id) => beats.findIndex((b) => b.beatId === id);

  before(() => { setEngineFactory(fakeEngine); store.setTourHandler(null); });
  after(() => { if (store.isTutorialActive()) actions.exitTutorialSandbox(); store.setTourHandler(null); actions.wipeAll(); });

  it('F1. 세 연습 모두 자유롭게 살펴보기로 들어갈 수 있고, 연습 자료가 화면을 열 만큼 채워져 있다', () => {
    const real = makeReal();
    // 보정 연습: 기초 배정안 + 담임 제출 5개 반 → [자동 보정]을 바로 누를 수 있다
    actions.requestTour('repair', { view: 'free' });
    assert.equal(S().tutorial.view, 'free');
    assert.equal(S().tutorial.track, 'repair');
    assert.equal(S().role, 'coordinator');
    assert.equal(selectors.mode(S()), 'repair');
    assert.ok(S().collector.project.baseAssignment);
    assert.equal(S().collector.dashboard().readyForOneClick, true);
    actions.exitTutorialSandbox();
    sameAsReal(real);
    // 전체 자동 연습: 명단·제출이 들어 있다(충돌은 선생님이 직접 정해 볼 수 있다)
    actions.requestTour('coordinator', { view: 'free' });
    assert.deepEqual([S().tutorial.track, S().tutorial.view, S().role, selectors.mode(S())], ['coordinator', 'free', 'coordinator', 'full']);
    assert.equal(S().collector.dashboard().notSubmittedClasses.length, 0);
    actions.exitTutorialSandbox();
    sameAsReal(real);
    // 담임 입력 연습: 우리 반 명단이 열린 담임 화면
    actions.requestTour('homeroom', { view: 'free' });
    assert.deepEqual([S().tutorial.track, S().tutorial.view, S().role, S().screen], ['homeroom', 'free', 'homeroom', 'S2']);
    assert.ok(S().homeroom.pkg.ownStudents.length > 0);
    actions.exitTutorialSandbox();
    sameAsReal(real);
    // 가이드로 들어가면 view 는 coach, 다른 요청은 view 없음
    const seen = [];
    store.setTourHandler((req) => { seen.push(req); return true; });
    actions.requestTour('repair');
    actions.requestTour('homeroom', { view: 'free' });
    actions.requestTour('help', { view: 'free' });
    store.setTourHandler(null);
    assert.deepEqual(seen.map((r) => [r.track, r.view]), [['repair', 'coach'], ['homeroom', 'free'], [null, null]]);
  });

  it('F2. 가이드 도중 자유롭게 살펴보기로 바꿔도 연습 자료(직접 만든 보정안 포함)가 그대로 이어지고, 다시 가이드로 돌아와도 그대로', async () => {
    const real = makeReal();
    actions.requestTour('repair');
    assert.equal(S().tutorial.view, 'coach');
    actions.go('S3');
    actions.runRepair();
    await waitFor(() => S().run.status !== 'running' && S().planOrder.length > 0);
    const made = { collector: S().collector, plans: S().plans, planOrder: S().planOrder, screen: S().screen };
    assert.equal(actions.setTutorialView('free').ok, true);
    assert.equal(S().tutorial.view, 'free');
    assert.equal(S().tutorial.track, 'repair');
    assert.equal(S().collector, made.collector);
    assert.equal(S().plans, made.plans);
    assert.equal(S().screen, made.screen, '보던 화면 그대로');
    actions.go('S5'); // 자유롭게 메뉴 이동
    actions.setTutorialView('coach');
    assert.equal(S().tutorial.view, 'coach');
    assert.equal(S().plans, made.plans);
    assert.equal(store.isTutorialActive(), true);
    actions.exitTutorialSandbox();
    sameAsReal(real);
    assert.equal(actions.setTutorialView('free').ok, false, '연습 밖에서는 아무것도 바꾸지 않는다');
    assert.equal(S().tutorial, real.tutorial);
  });

  it('F3. [가이드 따라가기]: 멈춘 장면이 지금 연습 자료와 맞으면 그 장면부터, 아니면 처음부터(연습 자료를 처음 상태로)', async () => {
    const real = makeReal();
    const summary = idxOf(repairBeats, 'repair-08-summary');
    const mode = idxOf(repairBeats, 'repair-02-mode');
    assert.ok(summary > 0 && mode > 0);
    actions.requestTour('repair', { view: 'free' });
    let facts = store.practiceFacts();
    assert.deepEqual([facts.active, facts.track, facts.view, facts.role, facts.mode, facts.hasBase, facts.planCount, facts.allSubmitted], [true, 'repair', 'free', 'coordinator', 'repair', true, 0, true]);
    // 결과가 없어도 모든 반이 제출했으면 가이드가 대신 만들 수 있다 → 이어 보기
    assert.deepEqual(resumePoint(repairBeats, 'repair', summary, facts), { index: summary, restart: false });
    assert.deepEqual(resumePoint(repairBeats, 'repair', mode, facts), { index: mode, restart: false });
    // 멈춘 장면이 없거나(처음 화면에서 바로 시작) 첫 장면 → 처음부터
    assert.deepEqual(resumePoint(repairBeats, 'repair', null, facts), { index: 0, restart: true });
    assert.deepEqual(resumePoint(repairBeats, 'repair', 0, facts), { index: 0, restart: true });
    assert.deepEqual(resumePoint(repairBeats, 'repair', 999, facts), { index: 0, restart: true });
    // [← 처음 화면]으로 역할을 내려놓았으면 맞지 않음 → 처음부터
    actions.goHome();
    assert.equal(S().role, null);
    assert.equal(store.isTutorialActive(), true, '처음 화면으로 가도 연습은 이어진다');
    assert.deepEqual(resumePoint(repairBeats, 'repair', summary, store.practiceFacts()), { index: 0, restart: true });
    actions.setRole('coordinator');
    // 연습 안에서 "처음부터 새로 시작"해 명단을 지웠으면 맞지 않음
    actions.go('S3');
    actions.runRepair();
    await waitFor(() => S().run.status !== 'running' && S().planOrder.length > 0);
    facts = store.practiceFacts();
    assert.equal(facts.planCount > 0, true);
    assert.equal(practiceFits('repair', repairBeats[summary], facts), true);
    assert.equal(practiceFits('coordinator', repairBeats[summary], facts), false, '다른 트랙의 자료');
    actions.startOver();
    assert.equal(store.isTutorialActive(), true);
    assert.equal(practiceFits('repair', repairBeats[summary], store.practiceFacts()), false);
    // 처음부터일 때: 같은 가상 자료를 다시 넣으면 연습 자료만 처음 상태로, 선생님 자료는 그대로 보관
    actions.enterTutorialSandbox(createTutorialSandbox('repair'));
    assert.equal(S().planOrder.length, 0);
    assert.equal(S().collector.dashboard().readyForOneClick, true);
    actions.exitTutorialSandbox();
    sameAsReal(real);
    // 담임 트랙: 담임 화면이어야 맞다
    const homeBeats = allBeats('homeroom');
    actions.requestTour('homeroom', { view: 'free' });
    assert.deepEqual(resumePoint(homeBeats, 'homeroom', 3, store.practiceFacts()), { index: 3, restart: false });
    actions.setRole('coordinator');
    assert.deepEqual(resumePoint(homeBeats, 'homeroom', 3, store.practiceFacts()), { index: 0, restart: true });
    actions.exitTutorialSandbox();
    sameAsReal(real);
    assert.equal(practiceFits('repair', repairBeats[summary], null), false);
  });

  it('F4. 연습 중에는 작업 파일 저장·불러오기·모두 지우기를 하지 않고(이유를 알림), 끝내면 선생님 원래 자료가 그대로', async () => {
    const real = makeReal();
    actions.requestTour('repair', { view: 'free' });
    const save = await actions.saveWorkspace('합성작업키-2026-시험');
    assert.equal(save.code, 'IN_PRACTICE');
    assert.equal(S().notice.kind, 'warn');
    assert.match(S().notice.text, /연습 중에는 작업 파일을/);
    const load = await actions.loadWorkspace(new Uint8Array([1, 2, 3]), '합성작업키-2026-시험');
    assert.equal(load.code, 'IN_PRACTICE');
    assert.equal(S().busy, null);
    assert.equal(actions.wipeAll().code, 'IN_PRACTICE');
    assert.equal(store.isTutorialActive(), true);
    assert.equal(S().tutorial.active, true, '연습 표시가 지워지지 않는다');
    assert.equal(store.practiceHidesUnsaved(), false, '보관한 자료에 프로젝트가 없으면 창 닫기 확인을 하지 않는다');
    actions.exitTutorialSandbox();
    sameAsReal(real);
    assert.equal(store.practiceHidesUnsaved(), false);
  });

  it('F5. 자유롭게 살펴보기 화면에는 하이라이트·가리개·누르기 막기·단계 이동·키 가로채기가 없다(소스 검사)', () => {
    const jsx = readSrc('TourOverlay.jsx');
    const free = jsx.slice(jsx.indexOf('export function FreeExploreBar('), jsx.indexOf('function PracticeSession('));
    assert.ok(free.length > 200);
    assert.doesNotMatch(free, /tdim|tring|tshield|tcoach|holeClipPath|addEventListener|preventDefault|stopPropagation|onNavigate|onEnsure|scrollIntoView|trapTab/);
    for (const name of ['FREE_BAR_TEXT', 'FREE_BAR_FOLLOW', 'FREE_BAR_END', 'FREE_TRACK_LABELS']) assert.match(free, new RegExp(`\\b${name}\\b`), name);
    assert.match(free, /document\.body\.prepend\(host\)/, '띠가 Tab 순서 맨 앞');
    assert.match(free, /--tour-ribbon-height/, '띠 높이만큼 화면을 내려 머리글을 가리지 않음');
    const session = jsx.slice(jsx.indexOf('function PracticeSession('), jsx.indexOf('// 꽂이: App'));
    assert.match(session, /resumePoint\(/);
    assert.match(session, /FREE_RESTART_NOTE/);
    assert.match(session, /FREE_RESUME_NOTE/);
    assert.equal((session.match(/onExitSandbox\?\.\(\)/g) || []).length, 1, '연습을 끝낼 때 한 번만 되돌림');
    const coach = jsx.slice(jsx.indexOf('export function CoachOverlay('), jsx.indexOf('export function HelpSpotlight('));
    assert.equal((coach.match(/\{FREE_EXPLORE_BUTTON\}/g) || []).length, 2, '가이드 바(보통 장면·마침 장면)에 전환 단추');
    assert.match(coach, /if \(!live\.current\.managed\) live\.current\.onExitSandbox/);
    // 문구: 쉬운 한국어, 알고리즘 용어 없음
    const texts = [FREE_EXPLORE_BUTTON, FREE_BAR_TEXT, FREE_BAR_FOLLOW, FREE_BAR_END, FREE_RESUME_NOTE, FREE_RESTART_NOTE, ...Object.values(FREE_TRACK_LABELS)];
    for (const t of texts) {
      assert.match(t, /[가-힣]/);
      assert.doesNotMatch(t, /최적|알고리즘|샌드박스|sandbox|휴리스틱|솔버|HiGHS|모드/i, t);
    }
    assert.equal(FREE_BAR_TEXT, '연습 자료로 살펴보는 중입니다. 여기서 한 일은 선생님 자료에 남지 않습니다.');
    assert.deepEqual(Object.keys(FREE_TRACK_LABELS), ['repair', 'coordinator', 'homeroom']);
    // 기존 가이드 계약은 그대로
    assert.equal(TOUR_REPAIR_CONTRACT_IDS.length, 12);
    assert.equal(TOUR_CONTRACT_IDS.length, 19);
    // S0 에 세 트랙 모두 자유롭게 살펴보기 단추
    const s0 = readFileSync(fileURLToPath(new URL('../../src/ui/screens/S0Home.jsx', import.meta.url)), 'utf8');
    for (const track of ['repair', 'coordinator', 'homeroom']) assert.match(s0, new RegExp(`'${track}'\\]`), track);
    assert.match(s0, /requestTour\(track, \{ view: 'free' \}\)/);
    const css = readFileSync(fileURLToPath(new URL('../../src/ui/styles/components.css', import.meta.url)), 'utf8');
    assert.match(css, /\.practice-bar \{ position: fixed; top: 0;/);
  });
});
