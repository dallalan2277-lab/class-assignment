// Gate 1 W1 단위 시험 — 검증기 회귀 14종 + 엔진 import 금지 + 어댑터 + 성적 미사용 + 엔진 회귀 + D-004 묶음 편집 10종
//   + 다중 선택 토글 + D-005 편차 설명 카드 8종 + Worker 처리기 + HiGHS 지연 로딩 불가능 증명.
// 실행: node --test test/unit/engine_editor_explain.test.mjs   (합성 자료만 사용)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { generateScenario, SCENARIO_IDS, summarizeInstance, G1_SCENARIOS, toProjectAndSnapshot } from '../fixtures/synthetic.mjs';
import {
  validate, validateHard, balanceReport, balanceScore, computeAcademic,
  canonicalPartition, isIsomorphic, partitionDistance, candidateDiversity, inputReadiness,
} from '../../src/core/validator/validator.mjs';

const codes = (res) => res.violations.map((v) => v.code);

// 미리 지정한 학생 배치 후 나머지를 빈자리 순서대로 채운다(관계 없는 학생만 남는 인스턴스용)
function fillAssign(inst, preset = {}) {
  const out = { ...preset };
  const left = new Map(inst.classes.map((c) => [c.classId, c.maxSize]));
  for (const cid of Object.values(preset)) left.set(cid, left.get(cid) - 1);
  // 최소 인원을 먼저 채우기 위해 라운드로빈
  const order = inst.classes.map((c) => c.classId);
  let p = 0;
  for (const s of inst.students) {
    if (s.excluded || out[s.studentId]) continue;
    for (let t = 0; t < order.length; t++) {
      const cid = order[(p + t) % order.length];
      if (left.get(cid) > 0) { out[s.studentId] = cid; left.set(cid, left.get(cid) - 1); p = (p + t + 1) % order.length; break; }
    }
  }
  return out;
}

// 변형 시험용 소형 인스턴스(손으로 작성)
function tinyInstance() {
  const mk = (i, g, gender) => ({ studentId: `T${i}`, currentClassId: i <= 6 ? 'C1' : 'C2', currentNumber: i, name: `가상${i}`, gender, schoolLifeGrade: g, gradeReviewed: true, scores: { a: 50 + i, b: 60 + i }, excluded: false });
  const students = [];
  for (let i = 1; i <= 12; i++) students.push(mk(i, [0, 1, -1, 2, -2, 0][i % 6], i % 2 ? 'M' : 'F'));
  students.push({ ...mk(13, 0, 'M'), excluded: true }); // 전출(제외) 학생
  return {
    schemaVersion: 'ca-instance/0.1', scenarioId: 'tiny', synthetic: true,
    classes: [1, 2, 3].map((i) => ({ classId: `N${i}`, name: `새${i}반`, minSize: 4, maxSize: 4 })),
    currentClasses: ['C1', 'C2'],
    genderRule: { mode: 'hard', perClass: { M: { min: 2, max: 2 }, F: { min: 2, max: 2 } } },
    academic: { subjects: ['a', 'b'], direction: 'higher_better', aggregate: 'mean_of_available', minSubjects: 1 },
    students,
    relations: [
      { relationId: 'R1', type: 'MUST_SEPARATE', members: ['T1', 'T2'], groupKind: 'pair' },
      { relationId: 'R2', type: 'MUST_SEPARATE', members: ['T3', 'T6', 'T9'], groupKind: 'clique' },
      { relationId: 'R3', type: 'MUST_TOGETHER', members: ['T4', 'T7'], groupKind: 'pair' },
      { relationId: 'R4', type: 'PREFER_SEPARATE', members: ['T5', 'T8'], groupKind: 'pair' },
      { relationId: 'R5', type: 'PREFER_TOGETHER', members: ['T10', 'T11'], groupKind: 'pair' },
    ],
    fixed: [{ studentId: 'T12', classId: 'N3' }],
    balance: { weights: { male: 1, pos: 1, neg: 1, P: 1, N: 1, 'g+3': 1, 'g-3': 1, 'g+2': 1, 'g-2': 1, 'g+1': 1, 'g-1': 1, acadDev: 1, acadTop: 1, acadMid: 1, acadLow: 1, acadMissing: 1, from: 1 }, lambdaSum: 0.25, preferSeparatePenalty: 3, preferTogetherPenalty: 3, bands: 3 },
  };
}
// 손으로 만든 유효 배정: 남(홀수)·여(짝수) 각 반 2명씩
const TINY_VALID = {
  T1: 'N1', T4: 'N1', T7: 'N1', T6: 'N1', // 남 T1,T7 / 여 T4,T6
  T3: 'N2', T2: 'N2', T5: 'N2', T10: 'N2', // 남 T3,T5 / 여 T2,T10
  T9: 'N3', T11: 'N3', T8: 'N3', T12: 'N3', // 남 T9,T11 / 여 T8,T12
};

test('[검증기 회귀] 생성기: 결정적(같은 시드 → 같은 결과) + 교사 확정 프로필', () => {
  for (const id of SCENARIO_IDS) assert.equal(JSON.stringify(generateScenario(id)), JSON.stringify(generateScenario(id)), id);
  const g5 = summarizeInstance(generateScenario('g1_136_5class'));
  assert.deepEqual([g5.students, g5.males, g5.females, g5.classes], [136, 67, 69, 5]);
  assert.deepEqual(g5.sizeRange, [27, 28]);
  const g6 = summarizeInstance(generateScenario('g1_136_6class'));
  assert.deepEqual([g6.students, g6.males, g6.females, g6.classes], [136, 67, 69, 6]);
  assert.deepEqual(g6.sizeRange, [22, 23]);
  const st = summarizeInstance(generateScenario('stress_300_10class'));
  assert.deepEqual([st.students, st.males, st.females, st.classes], [300, 150, 150, 10]);
  // 136명 5반/6반은 같은 명단
  assert.equal(JSON.stringify(generateScenario('g1_136_5class').students), JSON.stringify(generateScenario('g1_136_6class').students));
  for (const id of SCENARIO_IDS) assert.equal(generateScenario(id).synthetic, true);
  // 일부 성적 누락 포함
  assert.ok(g5.allMissingScores > 0);
});

test('[검증기 회귀] 유효 배정은 통과한다 (손으로 만든 소형 + 관계 없는 경계 시나리오)', () => {
  const inst = tinyInstance();
  const r = validate(inst, TINY_VALID);
  assert.equal(r.valid, true, JSON.stringify(r.violations));
  const z = generateScenario('edge_all_zero');
  assert.equal(validate(z, fillAssign(z)).valid, true);
});

test('[검증기 회귀] 변형: 미배정·중복·제외 학생·없는 학생·없는 학급', () => {
  const inst = tinyInstance();
  const missing = { ...TINY_VALID }; delete missing.T5;
  assert.ok(codes(validate(inst, missing)).includes('MISSING_ASSIGNMENT'));
  const dupEntries = [...Object.entries(TINY_VALID), ['T5', 'N3']];
  assert.ok(codes(validate(inst, dupEntries)).includes('DUPLICATE_ASSIGNMENT'));
  assert.ok(codes(validate(inst, { ...TINY_VALID, T13: 'N1' })).includes('EXCLUDED_ASSIGNED'));
  assert.ok(codes(validate(inst, { ...TINY_VALID, ZZZ: 'N1' })).includes('UNKNOWN_STUDENT'));
  assert.ok(codes(validate(inst, { ...TINY_VALID, T5: 'N9' })).includes('UNKNOWN_CLASS'));
});

test('[검증기 회귀] 변형: 정원·성비(필수)·필수 분리 쌍/그룹·필수 동반·학급 고정', () => {
  const inst = tinyInstance();
  // 정원: T5를 N3로 옮기면 N2=3명, N3=5명
  assert.ok(codes(validate(inst, { ...TINY_VALID, T5: 'N3' })).includes('CAPACITY_VIOLATION'));
  // 성비: 같은 반 안 남녀 교환 대신 반 사이 남(T5)↔여(T8) 교환 → 인원은 같고 성비 위반
  const g = validate(inst, { ...TINY_VALID, T5: 'N3', T8: 'N2' });
  assert.ok(codes(g).includes('GENDER_RULE_VIOLATION'));
  assert.ok(!codes(g).includes('CAPACITY_VIOLATION'));
  // 필수 분리 쌍: T1·T2 같은 반 (T2↔T6 교환: 둘 다 여)
  assert.ok(codes(validate(inst, { ...TINY_VALID, T2: 'N1', T6: 'N2' })).includes('MUST_SEPARATE_VIOLATION'));
  // 분리 그룹: T3·T9 같은 반 (T9↔T5 교환: 둘 다 남)
  const c = validate(inst, { ...TINY_VALID, T9: 'N2', T5: 'N3' });
  assert.ok(c.violations.some((v) => v.code === 'MUST_SEPARATE_VIOLATION' && v.relationId === 'R2'));
  // 필수 동반: T7(남)↔T9(남) 교환 → T4·T7 분리
  assert.ok(codes(validate(inst, { ...TINY_VALID, T7: 'N3', T9: 'N1' })).includes('MUST_TOGETHER_VIOLATION'));
  // 학급 고정: T12(여, N3 고정)↔T10(여, N2)
  assert.ok(codes(validate(inst, { ...TINY_VALID, T12: 'N2', T10: 'N3' })).includes('FIXED_VIOLATION'));
});

test('[검증기 회귀] A-B, B-C 분리는 A-C 분리가 아니다 / 분리 그룹은 전원 다른 반', () => {
  const inst = generateScenario('edge_chain_vs_clique');
  const base = fillAssign(inst, { E001: 'N1', E003: 'N1', E002: 'N2', E010: 'N1', E011: 'N2', E012: 'N3', E013: 'N4' });
  const ok = validate(inst, base);
  assert.equal(ok.valid, true, JSON.stringify(ok.violations)); // A(E001)·C(E003) 같은 반 허용
  const bad1 = fillAssign(inst, { E001: 'N1', E003: 'N1', E002: 'N1', E010: 'N1', E011: 'N2', E012: 'N3', E013: 'N4' });
  assert.equal(validate(inst, bad1).violations.filter((v) => v.code === 'MUST_SEPARATE_VIOLATION').length, 2); // A-B, B-C
  const bad2 = fillAssign(inst, { E001: 'N1', E003: 'N1', E002: 'N2', E010: 'N1', E011: 'N2', E012: 'N3', E013: 'N3' });
  const v2 = validate(inst, bad2).violations.filter((v) => v.code === 'MUST_SEPARATE_VIOLATION');
  assert.equal(v2.length, 1);
  assert.deepEqual(v2[0].studentIds, ['E012', 'E013']);
});

test('[검증기 회귀] 동명이인은 이름이 아닌 학생 ID로 구분한다', () => {
  const inst = generateScenario('edge_homonym_rank');
  const names = ['E001', 'E002', 'E003'].map((id) => inst.students.find((s) => s.studentId === id).name);
  assert.equal(new Set(names).size, 1); // 셋 다 같은 이름
  // E001·E003(동명이인, 관계 없음) 같은 반 → 유효
  assert.equal(validate(inst, fillAssign(inst, { E001: 'N1', E003: 'N1', E002: 'N2' })).valid, true);
  // E001·E002(필수 분리) 같은 반 → 위반
  assert.ok(codes(validate(inst, fillAssign(inst, { E001: 'N1', E002: 'N1' }))).includes('MUST_SEPARATE_VIOLATION'));
});

test('[검증기 회귀] 석차형(낮을수록 우수) 방향과 성적 누락(0점 처리 금지, 유효 인원 분모)', () => {
  const inst = generateScenario('edge_homonym_rank');
  const ac = computeAcademic(inst);
  assert.equal(ac.byStudent.get('E005').band, 0); // 전 과목 1등 → 상위 구간
  assert.equal(ac.byStudent.get('E006').band, 2); // 전 과목 50등 → 하위 구간
  assert.equal(ac.byStudent.get('E007').valid, false); // 전 과목 누락
  assert.equal(ac.validCount, 49);
  const asg = fillAssign(inst, { E007: 'N1' });
  const rep = balanceReport(inst, asg);
  const n1 = rep.perClass.find((p) => p.classId === 'N1');
  assert.equal(n1.acadMissing, 1);
  assert.equal(n1.acadValid, n1.size - 1);
  // 평균 분모는 유효 성적 인원(누락 학생을 0으로 넣은 평균과 달라야 함)
  const ids = Object.entries(asg).filter(([, c]) => c === 'N1').map(([s]) => s);
  const raws = ids.map((id) => ac.byStudent.get(id)).filter((a) => a.valid).map((a) => a.raw);
  const expectMean = raws.reduce((x, y) => x + y, 0) / raws.length;
  assert.ok(Math.abs(n1.acadMean - expectMean) < 1e-9);
  assert.notEqual(+(n1.acadMean).toFixed(6), +(raws.reduce((x, y) => x + y, 0) / ids.length).toFixed(6));
  // 원점수형에서는 높을수록 우수
  const g = generateScenario('g1_136_5class');
  const ag = computeAcademic(g);
  const top = [...ag.byStudent.entries()].filter(([, a]) => a.valid).sort((x, y) => y[1].raw - x[1].raw)[0];
  assert.equal(top[1].band, 0);
});

test('[검증기 회귀] 적대적 P-N 함정: 순합은 모든 반이 같지만 극단(+3/-3)이 한 반에 몰림 → 검출', () => {
  const inst = generateScenario('adversarial_pn_trap');
  const { trapAssignment, balancedAssignment } = inst.fixtures;
  const trap = validate(inst, trapAssignment);
  const bal = validate(inst, balancedAssignment);
  assert.equal(trap.valid, true); // 필수 조건은 모두 충족(그래서 균형 검증이 따로 필요)
  assert.equal(bal.valid, true);
  // 함정이 진짜인지: P-N 순합만 보는 검사는 통과해 버린다
  assert.equal(trap.balance.summary.netRange, 0);
  const netOnlyCheckPasses = trap.balance.summary.netRange <= 1;
  assert.equal(netOnlyCheckPasses, true);
  // 독립 검증기는 잡아낸다
  const wcodes = trap.balance.warnings.map((w) => w.code);
  assert.ok(wcodes.includes('EXTREME_CONCENTRATION'));
  assert.ok(wcodes.includes('NET_SUM_MASKS_IMBALANCE'));
  assert.equal(trap.balance.summary.gradeRange[3], 5);
  assert.equal(trap.balance.summary.gradeRange[-3], 5);
  assert.equal(trap.balance.summary.PRange, 15);
  assert.equal(trap.balance.summary.NRange, 15);
  // 균형 배정에는 극단 편중 경고가 없다
  assert.ok(!bal.balance.warnings.some((w) => w.code === 'EXTREME_CONCENTRATION'));
  assert.ok(trap.score > bal.score);
});

test('[검증기 회귀] 적대적 강도 함정: N=12로 같아도 -3 4명 반과 -1 12명 반을 구분', () => {
  const inst = generateScenario('adversarial_intensity_trap');
  const r = validate(inst, inst.fixtures.trapAssignment);
  assert.equal(r.valid, true);
  assert.equal(r.balance.summary.NRange, 0); // 음의 강도 합계는 같음
  assert.equal(r.balance.summary.PRange, 0);
  assert.equal(r.balance.summary.netRange, 0);
  assert.equal(r.balance.summary.negRange, 8); // 음의 학생 수 4 vs 12
  assert.equal(r.balance.summary.gradeRange[-3], 4);
  assert.ok(r.balance.summary.gradeExcess[-3] > 0);
  const w = r.balance.warnings.map((x) => x.code);
  assert.ok(w.includes('EXTREME_CONCENTRATION'));
  assert.ok(w.includes('NET_SUM_MASKS_IMBALANCE'));
});

test('[검증기 회귀] 경계: 전원 0 / 극단 인원이 학급 수보다 적음', () => {
  const z = generateScenario('edge_all_zero');
  const rz = validate(z, fillAssign(z));
  assert.equal(rz.balance.summary.PRange + rz.balance.summary.NRange + rz.balance.summary.posRange + rz.balance.summary.negRange, 0);
  assert.equal(rz.balance.warnings.filter((w) => w.code === 'EXTREME_CONCENTRATION').length, 0);
  const sp = generateScenario('edge_sparse_extremes');
  const plus3 = sp.students.filter((s) => s.schoolLifeGrade === 3).map((s) => s.studentId);
  const minus3 = sp.students.filter((s) => s.schoolLifeGrade === -3).map((s) => s.studentId);
  assert.deepEqual([plus3.length, minus3.length], [2, 3]);
  // 서로 다른 반에 1명씩 → 편중 경고 없음(기대값 0.4/0.6이므로 0 또는 1명은 정상)
  const spread = fillAssign(sp, { [plus3[0]]: 'N1', [plus3[1]]: 'N2', [minus3[0]]: 'N3', [minus3[1]]: 'N4', [minus3[2]]: 'N5' });
  assert.equal(validate(sp, spread).balance.warnings.filter((w) => w.code === 'EXTREME_CONCENTRATION').length, 0);
  // 한 반에 -3 2명 → 경고
  const clumped = fillAssign(sp, { [plus3[0]]: 'N1', [plus3[1]]: 'N2', [minus3[0]]: 'N3', [minus3[1]]: 'N3', [minus3[2]]: 'N5' });
  assert.ok(validate(sp, clumped).balance.warnings.some((w) => w.code === 'EXTREME_CONCENTRATION' && w.grade === -3));
});

test('[검증기 회귀] 미검토 0과 확인된 0 구분 → 준비 미완료', () => {
  assert.equal(inputReadiness(generateScenario('edge_unreviewed')).ready, false);
  assert.equal(inputReadiness(generateScenario('edge_unreviewed')).unreviewed.length, 5);
  assert.equal(inputReadiness(generateScenario('edge_all_zero')).ready, true); // 전원 0이지만 모두 확인됨
});

test('[검증기 회귀] 동형 판별: 학급 번호만 바꾼 해는 같은 해, 교환 1회는 거리 2', () => {
  const inst = tinyInstance();
  const perm = { N1: 'N2', N2: 'N3', N3: 'N1' };
  const permuted = Object.fromEntries(Object.entries(TINY_VALID).map(([s, c]) => [s, perm[c]]));
  assert.equal(isIsomorphic(TINY_VALID, permuted), true);
  assert.equal(canonicalPartition(TINY_VALID), canonicalPartition(permuted));
  assert.equal(partitionDistance(TINY_VALID, permuted), 0);
  const swapped = { ...TINY_VALID, T5: 'N3', T9: 'N2' };
  assert.equal(isIsomorphic(TINY_VALID, swapped), false);
  assert.equal(partitionDistance(TINY_VALID, swapped), 2);
  const permSwapped = Object.fromEntries(Object.entries(swapped).map(([s, c]) => [s, perm[c]]));
  assert.equal(partitionDistance(TINY_VALID, permSwapped), 2);
  const div = candidateDiversity([TINY_VALID, permuted, swapped]);
  assert.equal(div.isomorphicPairs, 1);
  assert.equal(div.minDistance, 0);
});

test('[검증기 회귀] 불가능 시나리오: 어떤 배정도 필수 조건을 만족하지 못함 (검증기 관점)', () => {
  const st = generateScenario('infeasible_sep_together');
  assert.ok(codes(validate(st, fillAssign(st, { X001: 'N1', X002: 'N1', X003: 'N1' }))).includes('MUST_SEPARATE_VIOLATION'));
  assert.ok(codes(validate(st, fillAssign(st, { X001: 'N1', X002: 'N1', X003: 'N2' }))).includes('MUST_TOGETHER_VIOLATION'));
  const fc = generateScenario('infeasible_fixed_conflict');
  const fcr = validate(fc, fillAssign(fc, { X001: 'N1', X002: 'N2', X005: 'N3', X006: 'N3' }));
  assert.ok(codes(fcr).includes('MUST_TOGETHER_VIOLATION'));
  assert.ok(codes(fcr).includes('MUST_SEPARATE_VIOLATION'));
  const cap = generateScenario('infeasible_capacity');
  assert.ok(codes(validate(cap, fillAssign(cap))).some((c) => c === 'CAPACITY_VIOLATION' || c === 'MISSING_ASSIGNMENT'));
  // 비둘기집: 5명 분리 그룹 × 4반 → 4^5 = 1024 가지 전부 위반
  for (const id of ['infeasible_clique_exceeds', 'infeasible_pairwise_clique']) {
    const inst = generateScenario(id);
    const members = [...new Set(inst.relations.flatMap((r) => r.members))];
    assert.equal(members.length, 5);
    let feasibleFound = 0;
    for (let code = 0; code < 4 ** 5; code++) {
      const pre = {};
      members.forEach((m, i) => { pre[m] = `N${1 + (Math.floor(code / 4 ** i) % 4)}`; });
      if (!validateHard(inst, pre).violations.some((v) => v.code === 'MUST_SEPARATE_VIOLATION')) feasibleFound++;
    }
    assert.equal(feasibleFound, 0, id);
  }
  // 바퀴 W5 × 3반: 3^6 = 729 가지 색칠 전부 위반 → 솔버의 INFEASIBLE 판정을 독립적으로 뒷받침
  const wh = generateScenario('infeasible_solver_only_wheel');
  const wm = [...new Set(wh.relations.flatMap((r) => r.members))];
  assert.equal(wm.length, 6);
  let ok = 0;
  for (let code = 0; code < 3 ** 6; code++) {
    const pre = {};
    wm.forEach((m, i) => { pre[m] = `N${1 + (Math.floor(code / 3 ** i) % 3)}`; });
    if (!validateHard(wh, pre).violations.some((v) => v.code === 'MUST_SEPARATE_VIOLATION')) ok++;
  }
  assert.equal(ok, 0);
});

test('[검증기 회귀] 균형 점수: 손 계산과 일치 (소형 인스턴스, 남학생 특징)', () => {
  const inst = tinyInstance();
  // 가중치를 male만 남기고 계산: 각 반 남 2명, 목표 6×(1/3)=2 → 편차 0
  inst.balance.weights = { male: 1 };
  inst.relations = inst.relations.filter((r) => !r.type.startsWith('PREFER'));
  assert.equal(balanceScore(inst, TINY_VALID).score, 0);
  // 남 T5(N2)↔여 T8(N3): N2 남 1, N3 남 3 → max 1 + 0.25×(0+1+1) = 1.5
  assert.ok(Math.abs(balanceScore(inst, { ...TINY_VALID, T5: 'N3', T8: 'N2' }).score - 1.5) < 1e-9);
});

// =====================================================================================
// Gate 1 신규 시험
// =====================================================================================
import { toEngineInstance, RELATION_TYPE_MAP } from '../../src/core/adapter/toEngineInstance.mjs';
import { runAssignment } from '../../src/core/engine/index.mjs';
import { preflight } from '../../src/core/engine/preflight.mjs';
import { buildModel } from '../../src/core/engine/model.mjs';
import { isHighsLoaded } from '../../src/core/engine/solver_highs.mjs';
import { computeBundles } from '../../src/core/editor/bundles.mjs';
import { buildSwap, buildMove, toDeltaOp } from '../../src/core/editor/editOps.mjs';
import { previewOp } from '../../src/core/editor/preview.mjs';
import { createPlan, commitOp, undo, redo, clonePlan, confirmPlan } from '../../src/core/editor/history.mjs';
import { createSelection, toggleStudent, confirmSwitch, cancelSwitch, comparisonLine, clearSelection, selectionToRequest } from '../../src/core/editor/selection.mjs';
import { explainDeviations } from '../../src/core/explain/deviationCard.mjs';
import { renderLine } from '../../src/core/explain/deviationText.mjs';
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../../src');
const instOf = (inst) => { const { project, snapshot } = toProjectAndSnapshot(inst); const r = toEngineInstance(project, snapshot); assert.equal(r.ok, true, r.message); return r.instance; };
const vcodes = (h) => [...new Set(h.violations.map((v) => v.code))];
const applyTried = (a, t) => { const next = { ...a }; for (const id of t.studentIdsA) next[id] = t.toClassId; for (const id of t.studentIdsB || []) next[id] = t.fromClassId; return next; };

// ---------- 엔진 import 금지 (상대 경로 import 를 따라가며 검사, 동적 import 포함) ----------
function importsOf(file) {
  const src = readFileSync(file, 'utf8');
  const out = [];
  const re = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s*['"]([^'"]+)['"]/gm;
  let m;
  while ((m = re.exec(src))) out.push(m[1] || m[2] || m[3]);
  return out;
}
function closure(dir) {
  const seen = new Set();
  const bare = new Set();
  const stack = readdirSync(dir).filter((f) => f.endsWith('.mjs')).map((f) => path.join(dir, f));
  while (stack.length) {
    const f = path.resolve(stack.pop());
    if (seen.has(f)) continue;
    seen.add(f);
    for (const spec of importsOf(f)) {
      if (spec.startsWith('.')) stack.push(path.resolve(path.dirname(f), spec));
      else bare.add(spec);
    }
  }
  return { files: [...seen], bare: [...bare] };
}
test('[import 금지] core/validator 와 core/explain 은 core/engine·highs 를 (간접 포함) import 하지 않는다', () => {
  const engineDir = path.join(SRC, 'core', 'engine') + path.sep;
  for (const d of ['validator', 'explain']) {
    const { files, bare } = closure(path.join(SRC, 'core', d));
    assert.ok(files.length >= 1);
    const bad = files.filter((f) => f.startsWith(engineDir));
    assert.deepEqual(bad, [], `${d} → engine import: ${bad.join(', ')}`);
    assert.ok(!bare.some((b) => b === 'highs' || b.startsWith('highs/')), `${d} → highs import`);
  }
  // 검사기 자체가 동작하는지 대조: engine 쪽 closure 에는 validator 와 highs 가 잡혀야 함
  const eng = closure(path.join(SRC, 'core', 'engine'));
  assert.ok(eng.files.some((f) => f.includes(`${path.sep}validator${path.sep}`)));
  assert.ok(eng.bare.includes('highs'));
});

// ---------- 어댑터 (05 §2.8 ①~⑤ + NOT_READY·추가 규칙·제외 학생) ----------
test('[어댑터] ① 136/5·136/6·300/10 변환 후 preflight OK', () => {
  for (const id of ['g1_136_5class', 'g1_136_6class', 'stress_300_10class']) {
    const inst = instOf(generateScenario(id));
    assert.equal(preflight(inst).status, 'OK', id);
    assert.equal(inst.schemaVersion, 'ca-instance/0.1');
  }
});
test('[어댑터] ② 7개 관계 유형 → type/groupKind, ③ excluded_by_resolution 제외, ⑤ 같은 입력 → 같은 instanceHash', () => {
  const base = generateScenario('g1_136_5class');
  const ids = base.students.map((s) => s.studentId);
  const extra = Object.keys(RELATION_TYPE_MAP).map((t, i) => {
    const studentIds = (t.endsWith('group') ? ids.slice(100 + i * 3, 103 + i * 3) : ids.slice(100 + i * 3, 102 + i * 3)).sort();
    return { relationKey: `${t}|${studentIds.join('+')}`, relationType: t, family: 'x', strength: 'x', studentIds, status: 'active', sources: [{ sourceClassId: 'C1', submissionVersion: 1, relationId: `X${i}` }] };
  });
  const dropped = { ...extra[0], relationKey: 'must_separate|S9998+S9999', studentIds: [ids[0], ids[1]], status: 'excluded_by_resolution' };
  const { project, snapshot } = toProjectAndSnapshot(base, { extraRelations: [...extra, dropped] });
  const r = toEngineInstance(project, snapshot);
  assert.equal(r.ok, true, r.message);
  for (const e of extra) {
    const got = r.instance.relations.find((x) => x.relationId === e.relationKey);
    assert.ok(got, e.relationKey);
    assert.equal(got.type, RELATION_TYPE_MAP[e.relationType].type);
    assert.equal(got.groupKind, RELATION_TYPE_MAP[e.relationType].groupKind);
    assert.deepEqual([...got.members].sort(), e.studentIds);
  }
  assert.ok(!r.instance.relations.some((x) => x.relationId === dropped.relationKey));
  const again = toProjectAndSnapshot(base, { extraRelations: [...extra, dropped] });
  again.snapshot.createdAt = '2030-01-01T00:00:00.000Z';
  assert.equal(toEngineInstance(again.project, again.snapshot).instanceHash, r.instanceHash);
  const changed = toProjectAndSnapshot(base);
  assert.notEqual(toEngineInstance(changed.project, changed.snapshot).instanceHash, r.instanceHash);
});
test('[어댑터] ④ 평가 누락 → MISSING_EVALUATION, 미검토 → NOT_READY, 켜진 추가 규칙 → OPTIONAL_RULE_NOT_SUPPORTED', () => {
  const { project, snapshot } = toProjectAndSnapshot(generateScenario('g1_136_5class'));
  const r1 = toEngineInstance(project, { ...snapshot, evaluations: snapshot.evaluations.slice(1) });
  assert.equal(r1.ok, false);
  assert.equal(r1.code, 'MISSING_EVALUATION');
  assert.ok(r1.studentIds.includes(snapshot.evaluations[0].studentId));
  const s2 = { ...snapshot, evaluations: snapshot.evaluations.map((e, i) => (i < 2 ? { ...e, schoolLifeGrade: 0, reviewed: false } : e)) };
  const r2 = toEngineInstance(project, s2);
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'NOT_READY');
  assert.equal(r2.studentIds.length, 2);
  assert.equal(preflight(r2.instance).status, 'NOT_READY');
  const slot = { ruleId: 'r1', ruleType: 'twins', strength: 'must', studentIds: [], params: {} };
  assert.equal(toEngineInstance({ ...project, optionalRuleSlots: [{ ...slot, enabled: true }] }, snapshot).code, 'OPTIONAL_RULE_NOT_SUPPORTED');
  assert.equal(toEngineInstance({ ...project, optionalRuleSlots: [{ ...slot, enabled: false }] }, snapshot).ok, true);
});
test('[제외 학생] excluded=true 는 배정 대상 아님: 어댑터 통과·편성 결과에 없음·배정하면 EXCLUDED_ASSIGNED', async () => {
  const raw = G1_SCENARIOS.g1_136_5class_excluded3();
  const exIds = raw.students.filter((s) => s.excluded).map((s) => s.studentId);
  assert.equal(exIds.length, 3);
  const inst = instOf(raw);
  assert.equal(inst.students.filter((s) => s.excluded).length, 3);
  const res = await runAssignment({ instance: inst, timeLimitMs: 300, loadHighs: false });
  assert.equal(res.status, 'FEASIBLE');
  const a = res.candidates[0].assignment;
  assert.equal(Object.keys(a).length, 133);
  for (const id of exIds) assert.equal(a[id], undefined);
  assert.ok(vcodes(validateHard(inst, { ...a, [exIds[0]]: inst.classes[0].classId })).includes('EXCLUDED_ASSIGNED'));
});

// ---------- 성적 미사용 ----------
test('[성적 미사용] academic.enabled=false: 성적 특징 0개·성적 집계 null·objective = validatorScore', async () => {
  const inst = instOf(G1_SCENARIOS.g1_136_5class_academic_off());
  assert.equal(inst.academic.enabled, false);
  assert.equal(buildModel(inst).feats.filter((f) => String(f).startsWith('acad')).length, 0);
  const res = await runAssignment({ instance: inst, timeLimitMs: 400, loadHighs: false });
  assert.equal(res.status, 'FEASIBLE');
  const c = res.candidates[0];
  const v = validate(inst, c.assignment);
  assert.equal(v.valid, true);
  assert.ok(Math.abs(v.score - c.objective) < 1e-6);
  assert.equal(Object.keys(v.scoreParts).filter((k) => k.startsWith('acad')).length, 0);
  for (const pc of v.balance.perClass) { assert.equal(pc.acadMean, null); assert.equal(pc.acadMissing, null); assert.equal(pc.bands, null); }
  assert.equal(v.balance.summary.acadMissingRange, null);
  // 대조: 성적 사용 모드에서는 성적 특징이 있음
  assert.ok(buildModel(instOf(generateScenario('g1_136_5class'))).feats.some((f) => String(f).startsWith('acad')));
});

// ---------- 엔진 회귀 + HiGHS 지연 로딩 ----------
test('[엔진] 불가능 (a)~(d)·(c-2) 사전 점검 INFEASIBLE, 미검토 NOT_READY, 시간 0 → UNKNOWN(불가능 아님), 유효안이면 HiGHS 미로딩', async () => {
  for (const id of SCENARIO_IDS.filter((x) => x.startsWith('infeasible_') && !x.includes('wheel') && !x.includes('solver'))) {
    const r = await runAssignment({ instance: generateScenario(id), timeLimitMs: 200, loadHighs: false });
    assert.equal(r.status, 'INFEASIBLE', id);
    assert.equal(r.engine, 'preflight', id);
    assert.ok(r.diagnosis.issues.length > 0, id);
  }
  const nr = await runAssignment({ instance: generateScenario('edge_unreviewed'), timeLimitMs: 200 });
  assert.equal(nr.status, 'NOT_READY');
  const unk = await runAssignment({ instance: generateScenario('g1_136_5class'), timeLimitMs: 0, loadHighs: false });
  assert.equal(unk.status, 'UNKNOWN');
  assert.equal(unk.candidates.length, 0);
  const ok = await runAssignment({ instance: generateScenario('g1_136_5class'), timeLimitMs: 300 });
  assert.equal(ok.status, 'FEASIBLE');
  assert.equal(isHighsLoaded(), false, '유효안이 나오면 HiGHS 를 내려받지 않는다');
});
test('[엔진] 원클릭: 첫 초안 알림이 후보보다 먼저, 독립 검증기 valid·objective=validatorScore (136/5·136/6·300/10)', async () => {
  for (const id of ['g1_136_5class', 'g1_136_6class', 'stress_300_10class']) {
    const inst = instOf(generateScenario(id));
    const phases = [];
    const r = await runAssignment({ instance: inst, timeLimitMs: 500, loadHighs: false, onProgress: (e) => phases.push(e.phase) });
    assert.equal(r.status, 'FEASIBLE', id);
    assert.equal(r.candidates.length, 1);
    assert.equal(r.candidates[0].label, 'A');
    assert.ok(phases.indexOf('first_draft') >= 0 && phases.indexOf('first_draft') < phases.indexOf('candidate'), phases.join(','));
    assert.equal(validate(inst, r.candidates[0].assignment).valid, true);
    assert.ok(Math.abs(r.candidates[0].objective - r.candidates[0].validatorScore) < 1e-6);
  }
});
test('[엔진] 선택 2~3안: 서로 비동형·최소 거리 ≥ d', async () => {
  const inst = instOf(generateScenario('g1_136_5class'));
  const r = await runAssignment({ instance: inst, mode: 'multi', candidateCount: 3, timeLimitMs: 400, extraTimeLimitMs: 300, loadHighs: false });
  assert.equal(r.status, 'FEASIBLE');
  assert.ok(r.candidates.length >= 2, `후보 ${r.candidates.length}개`);
  const div = candidateDiversity(r.candidates.map((c) => c.assignment));
  assert.equal(div.isomorphicPairs, 0);
  assert.ok(div.minDistance >= 3, `최소 거리 ${div.minDistance}`);
  for (const c of r.candidates) assert.ok(Math.abs(c.objective - c.validatorScore) < 1e-6);
});
test('[엔진] HiGHS 지연 로딩: 사전 점검이 못 잡는 불가능(바퀴)을 담금질 UNKNOWN 뒤 HiGHS 가 INFEASIBLE 로 증명', async () => {
  const wheelId = SCENARIO_IDS.find((x) => x.includes('wheel'));
  const inst = generateScenario(wheelId);
  assert.equal(preflight(inst).status, 'OK');
  const off = await runAssignment({ instance: inst, timeLimitMs: 150, loadHighs: false });
  assert.equal(off.status, 'UNKNOWN', 'HiGHS 없이는 불가능이라고 말하지 않는다');
  const phases = [];
  const r = await runAssignment({ instance: inst, timeLimitMs: 150, highsTimeLimitMs: 10000, onProgress: (e) => phases.push(e.phase) });
  assert.ok(phases.includes('highs_loading'));
  assert.equal(isHighsLoaded(), true);
  assert.equal(r.status, 'INFEASIBLE');
  assert.equal(r.engine, 'highs');
  assert.ok(JSON.stringify(r.diagnosis).length > 2);
});

// ---------- D-004 묶음 편집 ----------
// 손으로 만든 소형: 3반×4명(정원 3~5), 홀수 남·짝수 여, 묶음 [T1+T2](N1), [T5+T6](N2), [T7+T8](N2, T8 고정)
function editorInstance({ genderHard = false } = {}) {
  const students = Array.from({ length: 12 }, (_, i) => ({ studentId: `T${i + 1}`, currentClassId: i < 6 ? 'C1' : 'C2', currentNumber: i + 1, name: `가상${i + 1}`, gender: (i + 1) % 2 ? 'M' : 'F', schoolLifeGrade: [0, 1, -1, 2, -2, 0][i % 6], gradeReviewed: true, scores: {}, excluded: false }));
  return {
    schemaVersion: 'ca-instance/0.1',
    classes: [1, 2, 3].map((i) => ({ classId: `N${i}`, name: `새${i}반`, minSize: 3, maxSize: 5 })),
    currentClasses: ['C1', 'C2'],
    genderRule: genderHard ? { mode: 'hard', perClass: { M: { min: 2, max: 2 }, F: { min: 2, max: 2 } } } : null,
    academic: { enabled: false },
    students,
    relations: [
      { relationId: 'MT1', type: 'MUST_TOGETHER', members: ['T1', 'T2'], groupKind: 'pair' },
      { relationId: 'MT2', type: 'MUST_TOGETHER', members: ['T5', 'T6'], groupKind: 'pair' },
      { relationId: 'MT3', type: 'MUST_TOGETHER', members: ['T7', 'T8'], groupKind: 'pair' },
      { relationId: 'MS1', type: 'MUST_SEPARATE', members: ['T1', 'T10'], groupKind: 'pair' },
      { relationId: 'PT1', type: 'PREFER_TOGETHER', members: ['T4', 'T9'], groupKind: 'pair' },
    ],
    fixed: [{ studentId: 'T8', classId: 'N2' }],
    balance: { weights: { male: 1, pos: 1, neg: 1, P: 1, N: 1 }, lambdaSum: 0.25, preferSeparatePenalty: 3, preferTogetherPenalty: 3, bands: 3 },
  };
}
const EDIT_BASE = { T1: 'N1', T2: 'N1', T3: 'N1', T4: 'N1', T5: 'N2', T6: 'N2', T7: 'N2', T8: 'N2', T9: 'N3', T10: 'N3', T11: 'N3', T12: 'N3' };
const blockCodes = (p) => p.blocking.map((x) => x.code);
const blockText = (p) => p.blocking.map((x) => x.text || x.message || '').join(' / ');

test('[묶음 편집] ① 묶음 학생 하나 선택 → 묶음 전원 ② 동반 사슬 A-B, B-C → [A+B+C] ⑧ 권장 동반은 묶음 아님', () => {
  const inst = editorInstance();
  assert.equal(validate(inst, EDIT_BASE).valid, true);
  const b = computeBundles(inst);
  const sel = toggleStudent(createSelection(), 'T2', { assignment: EDIT_BASE, bundles: b, instance: inst });
  assert.deepEqual([...sel.sideA.studentIds].sort(), ['T1', 'T2']);
  const raw = G1_SCENARIOS.g1_136_5class_bundles();
  const chain = raw.expected.chain;
  const bb = computeBundles(raw);
  assert.deepEqual([...bb.membersOf(chain[2])].sort(), [...chain].sort());
  assert.equal(bb.bundleOf.get(chain[0]), bb.bundleOf.get(chain[2]));
  assert.equal(b.isBundled('T4'), false);
  assert.equal(b.isBundled('T9'), false);
});
test('[묶음 편집] ③ 묶음↔묶음 교환 성공 ④ 목표 반 필수 분리 차단(이름 포함) ⑤ 상대 묶음 고정 위반 차단 ⑥ 정원 차단', () => {
  const inst = editorInstance();
  const b = computeBundles(inst);
  const s3 = buildSwap(EDIT_BASE, b, ['T1'], ['T5']);
  assert.equal(s3.ok, true);
  assert.deepEqual([...s3.op.sideA.studentIds].sort(), ['T1', 'T2']);
  assert.deepEqual([...s3.op.sideB.studentIds].sort(), ['T5', 'T6']);
  const p3 = previewOp(inst, EDIT_BASE, s3.op);
  assert.equal(p3.ok, true, blockText(p3));
  assert.equal(p3.next.T1, 'N2');
  assert.equal(p3.next.T6, 'N1');
  const p4 = previewOp(inst, EDIT_BASE, buildSwap(EDIT_BASE, b, ['T1'], ['T9', 'T11']).op);
  assert.equal(p4.ok, false);
  assert.ok(blockCodes(p4).includes('MUST_SEPARATE_VIOLATION'));
  assert.match(blockText(p4), /가상1/);
  assert.match(blockText(p4), /가상10/);
  const s5 = buildSwap(EDIT_BASE, b, ['T3', 'T4'], ['T7']);
  assert.deepEqual([...s5.op.sideB.studentIds].sort(), ['T7', 'T8']);
  const p5 = previewOp(inst, EDIT_BASE, s5.op);
  assert.equal(p5.ok, false);
  assert.ok(blockCodes(p5).includes('FIXED_VIOLATION'));
  assert.match(blockText(p5), /가상8/);
  const p6 = previewOp(inst, EDIT_BASE, buildSwap(EDIT_BASE, b, ['T1', 'T3'], ['T9']).op);
  assert.equal(p6.ok, false);
  assert.ok(blockCodes(p6).includes('CAPACITY_VIOLATION'));
  assert.equal(previewOp(inst, EDIT_BASE, buildMove(EDIT_BASE, b, ['T3'], 'N2').op).ok, true);
  assert.equal(buildMove(EDIT_BASE, b, ['T3'], 'N1').ok, false);
});
test('[묶음 편집] ⑦ 필수 성비 켠 상태에서 남↔여 1:1 교환 차단, 남↔남은 통과', () => {
  const inst = editorInstance({ genderHard: true });
  assert.equal(validate(inst, EDIT_BASE).valid, true);
  const b = computeBundles(inst);
  const p = previewOp(inst, EDIT_BASE, buildSwap(EDIT_BASE, b, ['T3'], ['T12']).op);
  assert.equal(p.ok, false);
  assert.ok(blockCodes(p).includes('GENDER_RULE_VIOLATION'), blockText(p));
  assert.equal(previewOp(inst, EDIT_BASE, buildSwap(EDIT_BASE, b, ['T3'], ['T11']).op).ok, true);
});
test('[묶음 편집] ⑨ 되돌리기 후 배정이 원래와 완전히 같음(새 버전 + undoOfVersion), 다시 하기·필수 위반 거부·확정 후 잠금', () => {
  const inst = editorInstance();
  const b = computeBundles(inst);
  const p0 = createPlan({ planId: 'p1', assignment: EDIT_BASE });
  const c1 = commitOp(inst, p0, buildSwap(EDIT_BASE, b, ['T1'], ['T5']).op);
  assert.equal(c1.ok, true);
  assert.equal(c1.plan.version, 1);
  assert.ok(Math.abs(validate(inst, c1.plan.assignment).score - c1.preview.scoreAfter) < 1e-9, '미리보기 수치 = 확정 후 수치');
  const u = undo(inst, c1.plan);
  assert.equal(u.ok, true);
  assert.equal(u.plan.version, 2);
  assert.deepEqual({ ...u.plan.assignment }, EDIT_BASE);
  assert.equal(u.plan.log[u.plan.log.length - 1].op.undoOfVersion, 1);
  const r = redo(inst, u.plan);
  assert.equal(r.ok, true);
  assert.deepEqual({ ...r.plan.assignment }, { ...c1.plan.assignment });
  const bad = commitOp(inst, r.plan, buildSwap(r.plan.assignment, b, ['T3'], ['T7']).op);
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'HARD_VIOLATION');
  assert.ok(clonePlan(r.plan, 'p2'));
  const cf = confirmPlan(inst, r.plan);
  assert.equal(cf.ok, true);
  assert.equal(commitOp(inst, cf.plan, buildMove(cf.plan.assignment, b, ['T3'], 'N3').op).code, 'PLAN_CONFIRMED');
  const d = toDeltaOp(buildMove(EDIT_BASE, b, ['T1'], 'N2').op);
  assert.equal(d.command, 'MOVE');
  assert.deepEqual([...d.studentIds].sort(), ['T1', 'T2']);
  assert.deepEqual(d.toClassIds, ['N2', 'N2']);
  assert.deepEqual(d.fromClassIds, ['N1', 'N1']);
});
test('[묶음 편집] ⑩ 136명 묶음 시나리오 무작위 교환 200회(유효한 것만 적용) 뒤 편성안이 항상 valid', async () => {
  const inst = instOf(G1_SCENARIOS.g1_136_5class_bundles());
  const res = await runAssignment({ instance: inst, timeLimitMs: 300, loadHighs: false });
  assert.equal(res.status, 'FEASIBLE');
  const b = computeBundles(inst);
  let plan = createPlan({ planId: 'rand', assignment: res.candidates[0].assignment });
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const ids = Object.keys(plan.assignment);
  let applied = 0, blocked = 0, tries = 0;
  for (let i = 0; i < 200; i++) {
    const x = ids[Math.floor(rnd() * ids.length)], y = ids[Math.floor(rnd() * ids.length)];
    const s = rnd() < 0.15 ? buildMove(plan.assignment, b, [x], plan.assignment[y]) : buildSwap(plan.assignment, b, [x], [y]);
    if (!s.ok) continue;
    tries++;
    const c = commitOp(inst, plan, s.op);
    if (!c.ok) { blocked++; continue; }
    applied++;
    plan = c.plan;
    const v = validate(inst, plan.assignment);
    assert.equal(v.valid, true, JSON.stringify(v.violations));
    assert.ok(Math.abs(v.score - c.preview.scoreAfter) < 1e-9);
  }
  assert.ok(tries > 100, `시도 ${tries}`);
  assert.ok(applied > 10, `적용 ${applied}`);
  assert.equal(plan.version, applied);
});

// ---------- 다중 선택 토글 (05 §4.5) ----------
test('[다중 선택] [A+B] 뒤 상대 반 C·D 차례로 → [C,D], 다시 누르면 빠짐, 세 번째 반은 확인 질문, 인원 비교 줄', () => {
  const inst = editorInstance();
  const ctx = { assignment: EDIT_BASE, bundles: computeBundles(inst), instance: inst };
  let s = toggleStudent(createSelection(), 'T1', ctx);
  s = toggleStudent(s, 'T9', ctx);
  s = toggleStudent(s, 'T11', ctx);
  assert.equal(s.sideB.classId, 'N3');
  assert.deepEqual([...s.sideB.studentIds].sort(), ['T11', 'T9']);
  assert.match(comparisonLine(s, ctx), /2명 ↔ 2명/);
  s = toggleStudent(s, 'T11', ctx);
  assert.deepEqual(s.sideB.studentIds, ['T9']);
  assert.match(comparisonLine(s, ctx), /새3반/);
  s = toggleStudent(s, 'T2', ctx); // 묶음 통째로 빠짐 → 내 쪽이 비면 상대 쪽(새3반)이 내 쪽이 됨
  assert.deepEqual(s.sideA, { classId: 'N3', studentIds: ['T9'] });
  assert.equal(s.sideB, null);
  s = toggleStudent(s, 'T3', ctx); // 새1반 → 상대 쪽
  assert.deepEqual(s.sideB.studentIds, ['T3']);
  const q = toggleStudent(s, 'T5', ctx); // 세 번째 반(새2반)
  assert.ok(q.pendingSwitch && /새1반 선택을 지우고 새2반/.test(q.pendingSwitch.question), q.pendingSwitch && q.pendingSwitch.question);
  assert.deepEqual(q.sideB.studentIds, ['T3']);
  assert.deepEqual(cancelSwitch(q).sideB.studentIds, ['T3']);
  const sw = confirmSwitch(q);
  assert.equal(sw.sideB.classId, 'N2');
  assert.deepEqual([...sw.sideB.studentIds].sort(), ['T5', 'T6']);
  assert.ok(selectionToRequest(sw));
  assert.ok(!clearSelection().sideA);
});

// ---------- D-005 편차 설명 카드 ----------
function tiny2(students, { relations = [], fixed = [], weights = { male: 1, pos: 1, neg: 1 }, preferTogetherPenalty = 3 } = {}) {
  return {
    schemaVersion: 'ca-instance/0.1', classes: [{ classId: 'N1', name: '새1반', minSize: 4, maxSize: 4 }, { classId: 'N2', name: '새2반', minSize: 4, maxSize: 4 }],
    currentClasses: ['C1'], genderRule: null, academic: { enabled: false },
    students: students.map(([id, gender, g], i) => ({ studentId: id, currentClassId: 'C1', currentNumber: i + 1, name: `가상${id}`, gender, schoolLifeGrade: g, gradeReviewed: true, scores: {}, excluded: false })),
    relations, fixed, balance: { weights, lambdaSum: 0.25, preferSeparatePenalty: 3, preferTogetherPenalty, bands: 3 },
  };
}
test('[편차 카드] ① 136/5 인원 차이 → 나눗셈 줄, 135/5 는 인원 줄 없음 ⑤ 모든 줄 text = renderLine(evidence) ⑧ 성적 미사용이면 성적 줄 없음', async () => {
  const inst = instOf(generateScenario('g1_136_5class'));
  const a = (await runAssignment({ instance: inst, timeLimitMs: 300, loadHighs: false })).candidates[0].assignment;
  const card = explainDeviations(inst, a, { budgetMs: 3000 });
  const size = card.lines.find((l) => l.item === 'size');
  assert.ok(size);
  assert.equal(size.category, 'division');
  assert.match(size.text, /136명 ÷ 5개 반/);
  for (const l of card.lines) {
    assert.ok(l.evidence && typeof l.evidence === 'object');
    assert.equal(l.text, renderLine(l.evidence));
  }
  assert.equal(card.summary.total, card.lines.length);
  const i135 = instOf(G1_SCENARIOS.g1_135_5class());
  const a135 = (await runAssignment({ instance: i135, timeLimitMs: 300, loadHighs: false })).candidates[0].assignment;
  assert.equal(explainDeviations(i135, a135).lines.some((l) => l.item === 'size'), false);
  const off = instOf(G1_SCENARIOS.g1_136_5class_academic_off());
  const aOff = (await runAssignment({ instance: off, timeLimitMs: 300, loadHighs: false })).candidates[0].assignment;
  const cOff = explainDeviations(off, aOff);
  assert.equal(cOff.academicEnabled, false);
  assert.equal(cOff.lines.some((l) => String(l.item).startsWith('acad')), false);
});
test('[편차 카드] ② 필수 조건으로 남학생 차이가 강제됨 → 분류 ②, "막힘" 후보를 시험이 따로 validateHard 로 재확인', () => {
  const inst = tiny2([['M1', 'M', 0], ['M2', 'M', 0], ['M3', 'M', 0], ['F4', 'F', 0], ['F5', 'F', 0], ['F6', 'F', 0], ['F7', 'F', 0], ['F8', 'F', 0]], {
    relations: [{ relationId: 'S1', type: 'MUST_SEPARATE', members: ['M3', 'F6'], groupKind: 'pair' }, { relationId: 'S2', type: 'MUST_SEPARATE', members: ['M3', 'F7'], groupKind: 'pair' }, { relationId: 'S3', type: 'MUST_SEPARATE', members: ['M3', 'F8'], groupKind: 'pair' }, { relationId: 'S4', type: 'MUST_SEPARATE', members: ['M3', 'F5'], groupKind: 'pair' }],
    fixed: [{ studentId: 'M1', classId: 'N1' }, { studentId: 'M2', classId: 'N1' }],
  });
  const a = { M1: 'N1', M2: 'N1', M3: 'N1', F4: 'N1', F5: 'N2', F6: 'N2', F7: 'N2', F8: 'N2' };
  assert.equal(validate(inst, a).valid, true);
  const card = explainDeviations(inst, a);
  const m = card.lines.find((l) => l.item === 'M' || l.item === 'male');
  assert.ok(m, JSON.stringify(card.lines.map((l) => l.item)));
  assert.equal(m.category, 'hard', m.text);
  assert.ok(m.evidence.tried.length > 0);
  const recount = {};
  for (const t of m.evidence.tried) {
    const h = validateHard(inst, applyTried(a, t));
    assert.equal(h.valid, false, JSON.stringify(t));
    const codesH = vcodes(h);
    const primary = ['MUST_SEPARATE_VIOLATION', 'MUST_TOGETHER_VIOLATION', 'FIXED_VIOLATION', 'CAPACITY_VIOLATION', 'GENDER_RULE_VIOLATION'].find((c) => codesH.includes(c));
    recount[primary] = (recount[primary] || 0) + 1;
  }
  assert.deepEqual(recount, m.evidence.blockedByCode);
});
test('[편차 카드] ③ 맞바꿈 → 분류 ③(실행 가능한 후보 모두 점수 증가) ④ 나쁜 편성안 → 개선 가능(제시 동작 적용 시 점수 비증가)', () => {
  const studs = [['Ma', 'M', -1], ['Mb', 'M', -1], ['Fa', 'F', 0], ['Fb', 'F', 0], ['Mc', 'M', 0], ['Md', 'M', 0], ['Fc', 'F', 0], ['Fd', 'F', 0]];
  const a = { Ma: 'N1', Mb: 'N1', Fa: 'N1', Fb: 'N1', Mc: 'N2', Md: 'N2', Fc: 'N2', Fd: 'N2' };
  const prefer = [['Ma', 'Mb'], ['Ma', 'Fa'], ['Mb', 'Fa'], ['Ma', 'Fb'], ['Mb', 'Fb']].map((m, i) => ({ relationId: `P${i}`, type: 'PREFER_TOGETHER', members: m, groupKind: 'pair' }));
  const tr = tiny2(studs, { relations: prefer, weights: { neg: 1 }, preferTogetherPenalty: 100 });
  const neg = explainDeviations(tr, a).lines.find((l) => l.item === 'neg');
  assert.ok(neg);
  assert.equal(neg.category, 'tradeoff', neg.text);
  const s0 = balanceScore(tr, a).score;
  for (const t of neg.evidence.tried) {
    const next = applyTried(a, t);
    if (validateHard(tr, next).valid) assert.ok(balanceScore(tr, next).score > s0);
  }
  const im = tiny2(studs, { weights: { neg: 1, male: 1 } });
  const n4 = explainDeviations(im, a).lines.find((l) => l.item === 'neg');
  assert.ok(n4);
  assert.equal(n4.category, 'improvable', n4.text);
  const s4 = balanceScore(im, a).score;
  const listed = n4.evidence.examples || n4.evidence.improving || n4.evidence.tried;
  assert.ok(listed.length > 0);
  const okOnes = listed.filter((t) => validateHard(im, applyTried(a, t)).valid && balanceScore(im, applyTried(a, t)).score <= s4 + 1e-9);
  assert.ok(okOnes.length > 0);
});
test('[편차 카드] ⑥ 시간 예산 0.01초(빨리 가는 시계) → 분류 대신 "확인되지 않음"', async () => {
  const inst = instOf(generateScenario('stress_300_10class'));
  const a = (await runAssignment({ instance: inst, timeLimitMs: 200, loadHighs: false })).candidates[0].assignment;
  let t = 0;
  const card = explainDeviations(inst, a, { budgetMs: 10, now: () => (t += 100) });
  const nonDivision = card.lines.filter((l) => l.category !== 'division');
  assert.ok(nonDivision.length > 0);
  for (const l of nonDivision) assert.equal(l.category, 'unverified', l.text);
  const real = explainDeviations(inst, a, { budgetMs: 10 });
  assert.ok(real.lines.every((l) => ['division', 'hard', 'tradeoff', 'improvable', 'unverified'].includes(l.category)));
});
test('[편차 카드] ⑦ 카드는 편성 후보·배정과 따로 있는 호스트 전용 객체', async () => {
  const inst = instOf(generateScenario('g1_136_5class'));
  const posts = [];
  const handle = createEngineHandler((m) => posts.push(m), { loadHighs: false });
  await handle({ type: 'RUN_ASSIGNMENT', requestId: 'r1', instance: inst, timeLimitMs: 300 });
  const res = posts.find((m) => m.type === 'RESULT').result;
  assert.equal(res.deviationCard.kind, 'DeviationCard');
  for (const c of res.candidates) assert.equal('deviationCard' in c, false);
  assert.ok(!/schoolLifeGrade|"scores"/.test(JSON.stringify(res.deviationCard)));
});

// ---------- Worker 처리기 ----------
test('[Worker] RUN_ASSIGNMENT 진행률(첫 초안 먼저)·결과, EXPLAIN_DEVIATIONS, VALIDATE, 시작 전 CANCEL, 모르는 요청', async () => {
  const inst = instOf(generateScenario('g1_136_5class'));
  const posts = [];
  const handle = createEngineHandler((m) => posts.push(m), { loadHighs: false });
  await handle({ type: 'RUN_ASSIGNMENT', requestId: 'a', instance: inst, timeLimitMs: 300 });
  const types = posts.map((m) => (m.type === 'PROGRESS' ? m.phase : m.type));
  assert.ok(types.indexOf('first_draft') >= 0 && types.indexOf('first_draft') < types.indexOf('RESULT'), types.join(','));
  const result = posts.find((m) => m.type === 'RESULT').result;
  assert.equal(result.status, 'FEASIBLE');
  posts.length = 0;
  await handle({ type: 'EXPLAIN_DEVIATIONS', requestId: 'b', instance: inst, assignment: result.candidates[0].assignment });
  assert.equal(posts.length, 1);
  assert.ok(JSON.stringify(posts[0]).includes('DeviationCard'));
  posts.length = 0;
  await handle({ type: 'VALIDATE', requestId: 'c', instance: inst, assignment: result.candidates[0].assignment });
  assert.ok(JSON.stringify(posts[0]).includes('"valid":true'));
  await handle({ type: 'CANCEL', requestId: 'd' });
  await handle({ type: 'RUN_ASSIGNMENT', requestId: 'd', instance: inst, timeLimitMs: 5000 });
  assert.equal(posts[posts.length - 1].type, 'CANCELLED');
  await handle({ type: 'NOPE', requestId: 'e' });
  assert.ok(JSON.stringify(posts[posts.length - 1]).includes('UNKNOWN_MESSAGE'));
});
