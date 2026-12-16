// 독립 검증기 단위 테스트 — 실행: node poc/synthetic/validator.test.mjs
// 엔진(poc/engine)과 highs 패키지를 가져오지 않는다. 손으로 만든 배정과 변형(mutation)으로 검증기 자체를 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateScenario, SCENARIO_IDS, summarizeInstance } from './generator.mjs';
import {
  validate, validateHard, balanceReport, balanceScore, computeAcademic,
  canonicalPartition, isIsomorphic, partitionDistance, candidateDiversity, inputReadiness,
} from './validator.mjs';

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

test('생성기: 결정적(같은 시드 → 같은 결과) + 교사 확정 프로필', () => {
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

test('유효 배정은 통과한다 (손으로 만든 소형 + 관계 없는 경계 시나리오)', () => {
  const inst = tinyInstance();
  const r = validate(inst, TINY_VALID);
  assert.equal(r.valid, true, JSON.stringify(r.violations));
  const z = generateScenario('edge_all_zero');
  assert.equal(validate(z, fillAssign(z)).valid, true);
});

test('변형: 미배정·중복·제외 학생·없는 학생·없는 학급', () => {
  const inst = tinyInstance();
  const missing = { ...TINY_VALID }; delete missing.T5;
  assert.ok(codes(validate(inst, missing)).includes('MISSING_ASSIGNMENT'));
  const dupEntries = [...Object.entries(TINY_VALID), ['T5', 'N3']];
  assert.ok(codes(validate(inst, dupEntries)).includes('DUPLICATE_ASSIGNMENT'));
  assert.ok(codes(validate(inst, { ...TINY_VALID, T13: 'N1' })).includes('EXCLUDED_ASSIGNED'));
  assert.ok(codes(validate(inst, { ...TINY_VALID, ZZZ: 'N1' })).includes('UNKNOWN_STUDENT'));
  assert.ok(codes(validate(inst, { ...TINY_VALID, T5: 'N9' })).includes('UNKNOWN_CLASS'));
});

test('변형: 정원·성비(필수)·필수 분리 쌍/그룹·필수 동반·학급 고정', () => {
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

test('A-B, B-C 분리는 A-C 분리가 아니다 / 분리 그룹은 전원 다른 반', () => {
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

test('동명이인은 이름이 아닌 학생 ID로 구분한다', () => {
  const inst = generateScenario('edge_homonym_rank');
  const names = ['E001', 'E002', 'E003'].map((id) => inst.students.find((s) => s.studentId === id).name);
  assert.equal(new Set(names).size, 1); // 셋 다 같은 이름
  // E001·E003(동명이인, 관계 없음) 같은 반 → 유효
  assert.equal(validate(inst, fillAssign(inst, { E001: 'N1', E003: 'N1', E002: 'N2' })).valid, true);
  // E001·E002(필수 분리) 같은 반 → 위반
  assert.ok(codes(validate(inst, fillAssign(inst, { E001: 'N1', E002: 'N1' }))).includes('MUST_SEPARATE_VIOLATION'));
});

test('석차형(낮을수록 우수) 방향과 성적 누락(0점 처리 금지, 유효 인원 분모)', () => {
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

test('적대적 P-N 함정: 순합은 모든 반이 같지만 극단(+3/-3)이 한 반에 몰림 → 검출', () => {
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

test('적대적 강도 함정: N=12로 같아도 -3 4명 반과 -1 12명 반을 구분', () => {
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

test('경계: 전원 0 / 극단 인원이 학급 수보다 적음', () => {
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

test('미검토 0과 확인된 0 구분 → 준비 미완료', () => {
  assert.equal(inputReadiness(generateScenario('edge_unreviewed')).ready, false);
  assert.equal(inputReadiness(generateScenario('edge_unreviewed')).unreviewed.length, 5);
  assert.equal(inputReadiness(generateScenario('edge_all_zero')).ready, true); // 전원 0이지만 모두 확인됨
});

test('동형 판별: 학급 번호만 바꾼 해는 같은 해, 교환 1회는 거리 2', () => {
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

test('불가능 시나리오: 어떤 배정도 필수 조건을 만족하지 못함 (검증기 관점)', () => {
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

test('균형 점수: 손 계산과 일치 (소형 인스턴스, 남학생 특징)', () => {
  const inst = tinyInstance();
  // 가중치를 male만 남기고 계산: 각 반 남 2명, 목표 6×(1/3)=2 → 편차 0
  inst.balance.weights = { male: 1 };
  inst.relations = inst.relations.filter((r) => !r.type.startsWith('PREFER'));
  assert.equal(balanceScore(inst, TINY_VALID).score, 0);
  // 남 T5(N2)↔여 T8(N3): N2 남 1, N3 남 3 → max 1 + 0.25×(0+1+1) = 1.5
  assert.ok(Math.abs(balanceScore(inst, { ...TINY_VALID, T5: 'N3', T8: 'N2' }).score - 1.5) < 1e-9);
});
