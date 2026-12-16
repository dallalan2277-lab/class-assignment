// 통합 합성(가상) 자료 생성기 — Gate 1 (05 §8 D9: poc/synthetic/generator.mjs + poc/collect-sync/fixtures.mjs 를 하나로)
// - 브라우저·Node 양쪽에서 import 가능(process·fs 사용 없음). PoC 의 CLI 블록은 뺐다.
// - 아래 PoC 시나리오(ca-instance/0.1) 뒤에 Gate 1 시나리오(제외 학생·성적 미사용·묶음 2개 이상)와
//   Project + MergedInputSnapshot 생성기(toProjectAndSnapshot, 어댑터 시험용)를 덧붙였다.
// ---- 이하 PoC 원문 ----
// 합성(가상) 반편성 명단 생성기 — Gate 0 PoC
// - 실제 학생 정보는 절대 사용하지 않는다. 이름·성적·등급·관계는 모두 시드 기반 난수로 만든 가상값이다.
// - 같은 시드 → 같은 결과(결정적). 엔진·검증기와 독립된 "데이터" 모듈이다.
//
// 인스턴스(instance) 형식 요약 (schemaVersion: ca-instance/0.1)
//   classes[]        : 다음 학년 새 학급 { classId, name, minSize, maxSize }
//   currentClasses[] : 현재 학급 ID 목록
//   genderRule       : null(균형 목표로만 처리) | { mode:'hard', perClass:{ M:{min,max}, F:{min,max} } }
//   academic         : { subjects[], direction:'higher_better'|'lower_better', aggregate:'mean_of_available', minSubjects }
//   students[]       : { studentId, currentClassId, currentNumber, name, gender:'M'|'F',
//                        schoolLifeGrade(-3..+3), gradeReviewed(bool), scores{subject:number|null}, excluded(bool) }
//   relations[]      : { relationId, type:'MUST_SEPARATE'|'MUST_TOGETHER'|'PREFER_SEPARATE'|'PREFER_TOGETHER',
//                        members[studentId...], groupKind:'pair'|'clique', sourceClassId }
//                      * MUST_SEPARATE + clique(3명 이상) = 구성원 전원이 서로 다른 반 (분리 그룹)
//                      * A-B, B-C 쌍 분리는 A-C 분리를 뜻하지 않는다 (쌍 관계는 쌍만 구속)
//   fixed[]          : { studentId, classId } 학급 고정
//   balance          : 균형 목적 가중치(데이터). 엔진과 검증기가 각자 독립 구현으로 같은 정의를 계산한다.
//   expected         : 시나리오 의도(테스트용). { feasible, infeasibleCodes[], preflightDetectable }

export const SCHEMA_VERSION = 'ca-instance/0.1';

// ---------- 시드 난수 ----------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeRng(seed) {
  const r = mulberry32(seed);
  const api = {
    next: r,
    int: (lo, hi) => lo + Math.floor(r() * (hi - lo + 1)),
    pick: (arr) => arr[Math.floor(r() * arr.length)],
    normal: (mu = 0, sd = 1) => {
      let u = 0, v = 0;
      while (u === 0) u = r();
      while (v === 0) v = r();
      return mu + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    shuffle: (arr) => {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    },
  };
  return api;
}

// ---------- 가상 이름 (실존 인물과 무관한 음절 조합) ----------
const SURNAMES = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권', '황', '안', '송', '류', '전'];
const SYLL = ['가', '나', '다', '라', '마', '바', '사', '아', '자', '하', '온', '빛', '솔', '별', '찬', '윤', '서', '도', '하', '준', '린', '율', '결', '담', '슬', '새', '봄', '단', '해', '늘'];
function fakeName(rng) {
  return rng.pick(SURNAMES) + rng.pick(SYLL) + rng.pick(SYLL);
}

// ---------- 기본 균형 가중치 (설정 데이터; 교사 확인 전 임시값) ----------
export const DEFAULT_BALANCE = Object.freeze({
  // 특징별 가중치. 엔진·검증기 모두 "반별 합계 - 목표(정원 비례)"의 최대 절대편차 + lambda × 절대편차 합으로 계산.
  weights: {
    male: 3,
    pos: 4, neg: 4, // 양·음 학생 수 (각각 따로)
    P: 2, N: 2, // 양의 합계 P, 음의 강도 합계 N (각각 따로; P-N 순합은 사용하지 않음)
    'g+3': 3, 'g-3': 3, 'g+2': 2, 'g-2': 2, 'g+1': 1, 'g-1': 1, // 등급별 인원 (극단 가중)
    acadDev: 2, // 유효 성적 학생의 표준점수 합 (= 유효인원 × (반 평균 - 전체 평균)/표준편차)
    acadTop: 1, acadMid: 1, acadLow: 1, // 유효 성적 상·중·하 구간 인원
    acadMissing: 2, // 성적 누락 인원
    from: 0.5, // 현재(이전) 학급 출신 분산: 현재 학급마다 하나의 특징 'from:<id>'
  },
  lambdaSum: 0.25,
  preferSeparatePenalty: 3, // 권장 분리 미충족 1쌍당
  preferTogetherPenalty: 3, // 권장 동반 미충족 1쌍당
  bands: 3,
});

const GRADE_DIST = [
  // [grade, probability] — 가상 분포
  [-3, 0.03], [-2, 0.06], [-1, 0.12], [0, 0.45], [1, 0.18], [2, 0.11], [3, 0.05],
];
function sampleGrade(rng) {
  const u = rng.next();
  let acc = 0;
  for (const [g, p] of GRADE_DIST) {
    acc += p;
    if (u < acc) return g;
  }
  return 0;
}

const SUBJECTS = ['kor', 'eng', 'math', 'sci', 'soc'];

function makeRoster(rng, { total, males, currentClassCount, idPrefix = 'S', allMissingRate = 0.03, oneMissingRate = 0.06 }) {
  const genders = rng.shuffle([...Array(males).fill('M'), ...Array(total - males).fill('F')]);
  const currentClasses = Array.from({ length: currentClassCount }, (_, i) => `C${i + 1}`);
  const students = [];
  const perClassNumber = new Array(currentClassCount).fill(0);
  for (let i = 0; i < total; i++) {
    const ci = i % currentClassCount;
    perClassNumber[ci]++;
    const ability = rng.normal(70, 14);
    const scores = {};
    const allMissing = rng.next() < allMissingRate; // 전입 등
    const oneMissing = !allMissing && rng.next() < oneMissingRate; // 미응시 1과목
    const missingSubj = oneMissing ? rng.pick(SUBJECTS) : null;
    for (const s of SUBJECTS) {
      if (allMissing || s === missingSubj) scores[s] = null;
      else scores[s] = Math.max(0, Math.min(100, Math.round(ability + rng.normal(0, 8))));
    }
    students.push({
      studentId: `${idPrefix}${String(i + 1).padStart(3, '0')}`,
      currentClassId: currentClasses[ci],
      currentNumber: perClassNumber[ci],
      name: fakeName(rng),
      gender: genders[i],
      schoolLifeGrade: sampleGrade(rng),
      gradeReviewed: true,
      scores,
      excluded: false,
    });
  }
  return { students, currentClasses };
}

function equalClasses(n, k, prefix = 'N') {
  const lo = Math.floor(n / k), hi = Math.ceil(n / k);
  return Array.from({ length: k }, (_, i) => ({ classId: `${prefix}${i + 1}`, name: `새 ${i + 1}반`, minSize: lo, maxSize: hi }));
}

function baseInstance(id, description, seed, extra = {}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    scenarioId: id,
    description,
    seed,
    synthetic: true,
    project: { projectId: `poc-${id}`, rosterVersion: 'r1', rubricVersion: 'rubric-7level-v1', gradeLevel: 1 },
    genderRule: null,
    academic: { subjects: SUBJECTS.slice(), direction: 'higher_better', aggregate: 'mean_of_available', minSubjects: 3 },
    relations: [],
    fixed: [],
    balance: JSON.parse(JSON.stringify(DEFAULT_BALANCE)),
    expected: { feasible: true, infeasibleCodes: [], preflightDetectable: true },
    ...extra,
  };
}

// 관계 생성기: 필수 동반 그룹을 먼저 만들고(서로 겹치지 않게), 분리는 다른 동반 그룹끼리만 만든다 → 실행 가능 보장 목적.
function addRelations(rng, inst, spec) {
  const ids = inst.students.map((s) => s.studentId);
  const byId = new Map(inst.students.map((s) => [s.studentId, s]));
  const pool = rng.shuffle(ids);
  let cursor = 0;
  const take = (n) => {
    const out = pool.slice(cursor, cursor + n);
    cursor += n;
    return out;
  };
  let rid = 0;
  const rel = (type, members, groupKind = members.length > 2 ? 'clique' : 'pair') => {
    inst.relations.push({
      relationId: `R${String(++rid).padStart(3, '0')}`,
      type,
      members,
      groupKind,
      sourceClassId: byId.get(members[0]).currentClassId,
    });
  };
  const togetherMembers = new Set();
  // 필수 동반 쌍/그룹
  for (let i = 0; i < spec.mustTogetherPairs; i++) {
    const m = take(2);
    m.forEach((x) => togetherMembers.add(x));
    rel('MUST_TOGETHER', m, 'pair');
  }
  for (const size of spec.mustTogetherGroups || []) {
    const m = take(size);
    m.forEach((x) => togetherMembers.add(x));
    rel('MUST_TOGETHER', m, 'clique');
  }
  // 학급 고정 (동반 그룹과 겹치지 않는 학생)
  const fixedIds = take(spec.fixedCount || 0);
  fixedIds.forEach((sid, i) => inst.fixed.push({ studentId: sid, classId: inst.classes[i % inst.classes.length].classId }));
  const fixedSet = new Set(fixedIds);
  // 분리 관계: 동반 그룹 구성원은 제외하고 남은 학생에서 뽑는다 (서로 다른 단위끼리)
  const rest = pool.slice(cursor).filter((x) => !togetherMembers.has(x) && !fixedSet.has(x));
  let rc = 0;
  const takeRest = (n) => {
    const out = rest.slice(rc, rc + n);
    rc += n;
    return out;
  };
  for (const size of spec.separateCliques || []) rel('MUST_SEPARATE', takeRest(size), 'clique');
  // 분리 쌍: 일부는 현재 학급이 다른 학생끼리(타 학급 관계)
  for (let i = 0; i < spec.mustSeparatePairs; i++) {
    const a = takeRest(1)[0];
    const b = rest[rc + rng.int(0, Math.max(0, Math.min(20, rest.length - rc - 1)))];
    if (!a || !b || a === b) continue;
    rel('MUST_SEPARATE', [a, b], 'pair');
  }
  // 고정 학생과 분리(서로 다른 반에 고정되지 않은 학생과만)
  for (let i = 0; i < (spec.fixedSeparate || 0) && i < fixedIds.length; i++) {
    const b = takeRest(1)[0];
    if (b) rel('MUST_SEPARATE', [fixedIds[i], b], 'pair');
  }
  // 권장 관계: 아무 학생 쌍 (동반 그룹 내부 쌍은 피함)
  const all = rng.shuffle(ids);
  let ac = 0;
  for (let i = 0; i < spec.preferSeparate; i++) {
    const [a, b] = [all[ac++ % all.length], all[ac++ % all.length]];
    if (a !== b) rel('PREFER_SEPARATE', [a, b], 'pair');
  }
  for (let i = 0; i < spec.preferTogether; i++) {
    const [a, b] = [all[ac++ % all.length], all[ac++ % all.length]];
    if (a !== b) rel('PREFER_TOGETHER', [a, b], 'pair');
  }
}

// ---------- 시나리오 ----------
function g1Roster(seed) {
  const rng = makeRng(seed);
  const { students, currentClasses } = makeRoster(rng, { total: 136, males: 67, currentClassCount: 5 });
  return { rng, students, currentClasses };
}

const G1_REL = {
  mustTogetherPairs: 2, mustTogetherGroups: [3], fixedCount: 2, fixedSeparate: 1,
  separateCliques: [3], mustSeparatePairs: 10, preferSeparate: 8, preferTogether: 8,
};

function scen_g1_136_5class() {
  const seed = 20261216;
  const { rng, students, currentClasses } = g1Roster(seed);
  const inst = baseInstance('g1_136_5class', '1학년 136명(남67/여69), 현재 5반 → 새 5반(27~28명)', seed, {
    students, currentClasses, classes: equalClasses(136, 5),
  });
  addRelations(rng, inst, G1_REL);
  return inst;
}

function scen_g1_136_6class() {
  const seed = 20261216; // 같은 명단(시드)으로 학급 수만 다르게
  const { rng, students, currentClasses } = g1Roster(seed);
  const inst = baseInstance('g1_136_6class', '1학년 136명(남67/여69), 현재 5반 → 새 6반(22~23명)', seed, {
    students, currentClasses, classes: equalClasses(136, 6),
  });
  addRelations(rng, inst, G1_REL);
  return inst;
}

function scen_stress_300_10class() {
  const seed = 300300;
  const rng = makeRng(seed);
  const { students, currentClasses } = makeRoster(rng, { total: 300, males: 150, currentClassCount: 10 });
  const inst = baseInstance('stress_300_10class', '스트레스 300명(남150/여150), 현재 10반 → 새 10반(30명), 성비 필수 범위(남 13~17) 적용', seed, {
    students, currentClasses, classes: equalClasses(300, 10),
    genderRule: { mode: 'hard', perClass: { M: { min: 13, max: 17 }, F: { min: 13, max: 17 } } },
  });
  addRelations(rng, inst, {
    mustTogetherPairs: 8, mustTogetherGroups: [3, 3], fixedCount: 6, fixedSeparate: 3,
    separateCliques: [4, 5, 6], mustSeparatePairs: 40, preferSeparate: 30, preferTogether: 30,
  });
  return inst;
}

function smallRoster(seed, total, males, currentClassCount, idPrefix = 'E') {
  const rng = makeRng(seed);
  const r = makeRoster(rng, { total, males, currentClassCount, idPrefix });
  return { rng, ...r };
}

function scen_edge_all_zero() {
  const { students, currentClasses } = smallRoster(101, 60, 30, 3);
  students.forEach((s) => { s.schoolLifeGrade = 0; s.gradeReviewed = true; }); // 확인된 0
  return baseInstance('edge_all_zero', '경계: 전원 등급 0(교사 확인 완료) — 60명/3반', 101, {
    students, currentClasses, classes: equalClasses(60, 3),
  });
}

function scen_edge_sparse_extremes() {
  const { students, currentClasses } = smallRoster(102, 100, 50, 4);
  students.forEach((s) => { if (Math.abs(s.schoolLifeGrade) === 3) s.schoolLifeGrade = 0; });
  // +3 2명, -3 3명 (학급 수 5보다 적음)
  [0, 1].forEach((i) => { students[i * 7].schoolLifeGrade = 3; });
  [0, 1, 2].forEach((i) => { students[i * 11 + 3].schoolLifeGrade = -3; });
  return baseInstance('edge_sparse_extremes', '경계: +3 2명·-3 3명(학급 수 5보다 적음) — 100명/5반', 102, {
    students, currentClasses, classes: equalClasses(100, 5),
  });
}

function scen_edge_chain_vs_clique() {
  const { students, currentClasses } = smallRoster(103, 60, 30, 3);
  const inst = baseInstance('edge_chain_vs_clique', '경계: A-B, B-C 분리(A-C 미지정, A·C 같은 반 고정) vs 4인 전체 분리 그룹 — 60명/4반', 103, {
    students, currentClasses, classes: equalClasses(60, 4),
  });
  const [A, B, C, D, E, F, G] = ['E001', 'E002', 'E003', 'E010', 'E011', 'E012', 'E013'];
  inst.relations.push(
    { relationId: 'R001', type: 'MUST_SEPARATE', members: [A, B], groupKind: 'pair', sourceClassId: 'C1' },
    { relationId: 'R002', type: 'MUST_SEPARATE', members: [B, C], groupKind: 'pair', sourceClassId: 'C2' },
    { relationId: 'R003', type: 'MUST_SEPARATE', members: [D, E, F, G], groupKind: 'clique', sourceClassId: 'C1' },
  );
  // A와 C를 같은 반에 고정: A-C 분리가 아님을 증명 (실행 가능해야 함)
  inst.fixed.push({ studentId: A, classId: 'N1' }, { studentId: C, classId: 'N1' });
  inst.expected.notes = 'A(E001)-C(E003) 같은 반 허용. D,E,F,G(E010~E013)는 전원 다른 반.';
  return inst;
}

function scen_edge_homonym_rank() {
  const { students, currentClasses } = smallRoster(104, 50, 25, 2);
  // 석차(낮을수록 우수) 형식: 과목별 석차 1..50, 일부 누락
  const rng = makeRng(1040);
  for (const subj of SUBJECTS) {
    const order = rng.shuffle(students.map((_, i) => i));
    order.forEach((idx, r) => { students[idx].scores[subj] = r + 1; });
  }
  // 학생 E005는 모든 과목 1등(가장 우수), E006은 모든 과목 50등
  for (const subj of SUBJECTS) {
    const holder1 = students.find((s) => s.scores[subj] === 1);
    const s5 = students[4], s6 = students[5];
    holder1.scores[subj] = s5.scores[subj]; s5.scores[subj] = 1;
    const h50 = students.find((s) => s.scores[subj] === 50);
    h50.scores[subj] = s6.scores[subj]; s6.scores[subj] = 50;
  }
  // 누락: E007 전 과목 누락
  for (const subj of SUBJECTS) students[6].scores[subj] = null;
  // 동명이인: E001, E002 같은 이름 (서로 다른 학생) + 필수 분리
  students[0].name = '김하늘'; students[1].name = '김하늘'; students[2].name = '김하늘';
  const inst = baseInstance('edge_homonym_rank', '경계: 동명이인 3명(이름 같음, ID 다름) + 석차형 성적(낮을수록 우수) + 전 과목 누락 1명 — 50명/2반', 104, {
    students, currentClasses, classes: equalClasses(50, 2),
    academic: { subjects: SUBJECTS.slice(), direction: 'lower_better', aggregate: 'mean_of_available', minSubjects: 3 },
  });
  inst.relations.push({ relationId: 'R001', type: 'MUST_SEPARATE', members: ['E001', 'E002'], groupKind: 'pair', sourceClassId: 'C1' });
  inst.expected.notes = 'E001·E002·E003 동명이인. E001-E002만 분리(E003은 무관). E005 최우수(상위 구간), E006 최하(하위 구간), E007 성적 누락.';
  return inst;
}

function scen_edge_unreviewed() {
  const { students, currentClasses } = smallRoster(105, 40, 20, 2);
  students.slice(0, 5).forEach((s) => { s.schoolLifeGrade = 0; s.gradeReviewed = false; }); // 미검토 0
  const inst = baseInstance('edge_unreviewed', '경계: 미검토 0 학생 5명 — 원클릭 준비 미완료(NOT_READY)여야 함', 105, {
    students, currentClasses, classes: equalClasses(40, 2),
  });
  inst.expected = { feasible: true, notReady: true, infeasibleCodes: [], readinessCodes: ['UNREVIEWED_GRADES'], preflightDetectable: true };
  return inst;
}

// 적대적 P-N 함정: 모든 반의 P-N 순합이 같지만 극단 등급이 한 반에 몰린 배정
function scen_adversarial_pn_trap() {
  const { students, currentClasses } = smallRoster(106, 50, 25, 5);
  students.forEach((s) => { s.schoolLifeGrade = 0; });
  for (let i = 0; i < 5; i++) students[i].schoolLifeGrade = 3; // E001~E005 +3
  for (let i = 5; i < 10; i++) students[i].schoolLifeGrade = -3; // E006~E010 -3
  const inst = baseInstance('adversarial_pn_trap', '적대적: +3 5명·-3 5명, 나머지 0 — 5반×10명. 함정 배정은 모든 반 P-N=0이지만 극단이 1반에 집중', 106, {
    students, currentClasses, classes: equalClasses(50, 5),
  });
  const ids = students.map((s) => s.studentId);
  // 함정 배정: 1반 = +3 5명 + -3 5명, 나머지 반 = 0 등급만
  const trap = {};
  ids.forEach((sid, i) => { trap[sid] = i < 10 ? 'N1' : `N${2 + Math.floor((i - 10) / 10)}`; });
  // 균형 배정: 각 반 +3 1명, -3 1명
  const balanced = {};
  ids.forEach((sid, i) => {
    if (i < 5) balanced[sid] = `N${i + 1}`;
    else if (i < 10) balanced[sid] = `N${i - 4}`;
    else balanced[sid] = `N${1 + ((i - 10) % 5)}`;
  });
  inst.fixtures = { trapAssignment: trap, balancedAssignment: balanced };
  return inst;
}

// 같은 N(음의 강도 12)인데 -3 4명 vs -1 12명 (명세 7.4 예시)
function scen_adversarial_intensity_trap() {
  const { students, currentClasses } = smallRoster(107, 32, 16, 2);
  students.forEach((s) => { s.schoolLifeGrade = 0; });
  for (let i = 0; i < 4; i++) students[i].schoolLifeGrade = -3;
  for (let i = 4; i < 16; i++) students[i].schoolLifeGrade = -1;
  const inst = baseInstance('adversarial_intensity_trap', '적대적: 두 반 N=12 동일, 한 반은 -3 4명, 다른 반은 -1 12명 — 2반×16명', 107, {
    students, currentClasses, classes: equalClasses(32, 2),
  });
  const ids = students.map((s) => s.studentId);
  const trap = {};
  // 1반: -3 4명 + 0 12명 / 2반: -1 12명 + 0 4명
  ids.forEach((sid, i) => {
    if (i < 4) trap[sid] = 'N1';
    else if (i < 16) trap[sid] = 'N2';
    else trap[sid] = i < 28 ? 'N1' : 'N2';
  });
  inst.fixtures = { trapAssignment: trap };
  return inst;
}

function infeasibleBase(id, desc, seed, extra = {}) {
  const { students, currentClasses } = smallRoster(seed, 40, 20, 4, 'X');
  const inst = baseInstance(id, desc, seed, { students, currentClasses, classes: equalClasses(40, 4), ...extra });
  return inst;
}

function scen_infeasible_sep_together() {
  const inst = infeasibleBase('infeasible_sep_together', '불가능(a): X001-X002 필수 동반, X002-X003 필수 동반, X001-X003 필수 분리', 201);
  inst.relations.push(
    { relationId: 'R001', type: 'MUST_TOGETHER', members: ['X001', 'X002'], groupKind: 'pair', sourceClassId: 'C1' },
    { relationId: 'R002', type: 'MUST_TOGETHER', members: ['X002', 'X003'], groupKind: 'pair', sourceClassId: 'C2' },
    { relationId: 'R003', type: 'MUST_SEPARATE', members: ['X001', 'X003'], groupKind: 'pair', sourceClassId: 'C1' },
  );
  inst.expected = { feasible: false, infeasibleCodes: ['TOGETHER_SEPARATE_CONFLICT'], preflightDetectable: true };
  return inst;
}

function scen_infeasible_fixed_conflict() {
  const inst = infeasibleBase('infeasible_fixed_conflict', '불가능(b): X001(1반 고정)-X002(2반 고정) 필수 동반 + X005·X006 같은 반 고정인데 필수 분리', 202);
  inst.relations.push(
    { relationId: 'R001', type: 'MUST_TOGETHER', members: ['X001', 'X002'], groupKind: 'pair', sourceClassId: 'C1' },
    { relationId: 'R002', type: 'MUST_SEPARATE', members: ['X005', 'X006'], groupKind: 'pair', sourceClassId: 'C1' },
  );
  inst.fixed.push({ studentId: 'X001', classId: 'N1' }, { studentId: 'X002', classId: 'N2' }, { studentId: 'X005', classId: 'N3' }, { studentId: 'X006', classId: 'N3' });
  inst.expected = { feasible: false, infeasibleCodes: ['FIXED_CONFLICT'], preflightDetectable: true };
  return inst;
}

function scen_infeasible_clique_exceeds() {
  const inst = infeasibleBase('infeasible_clique_exceeds', '불가능(c): 5명 전체 분리 그룹, 학급은 4개', 203);
  inst.relations.push({ relationId: 'R001', type: 'MUST_SEPARATE', members: ['X001', 'X002', 'X003', 'X004', 'X005'], groupKind: 'clique', sourceClassId: 'C1' });
  inst.expected = { feasible: false, infeasibleCodes: ['SEPARATION_GROUP_EXCEEDS_CLASSES'], preflightDetectable: true };
  return inst;
}

function scen_infeasible_pairwise_clique() {
  const inst = infeasibleBase('infeasible_pairwise_clique', '불가능(c-2): 5명이 쌍 분리 10건으로 서로 모두 분리(그룹 표기 없음), 학급 4개 — 최대 클리크 탐지 필요', 204);
  const m = ['X011', 'X012', 'X013', 'X014', 'X015'];
  let r = 0;
  for (let i = 0; i < m.length; i++) for (let j = i + 1; j < m.length; j++) {
    inst.relations.push({ relationId: `R${String(++r).padStart(3, '0')}`, type: 'MUST_SEPARATE', members: [m[i], m[j]], groupKind: 'pair', sourceClassId: 'C1' });
  }
  inst.expected = { feasible: false, infeasibleCodes: ['SEPARATION_GROUP_EXCEEDS_CLASSES'], preflightDetectable: true };
  return inst;
}

function scen_infeasible_capacity() {
  const { students, currentClasses } = smallRoster(205, 41, 20, 4, 'X');
  const classes = equalClasses(40, 4); // 최대 10명 × 4 = 40 < 41
  const inst = baseInstance('infeasible_capacity', '불가능(d): 41명인데 정원 합계 최대 40명(10명×4반)', 205, { students, currentClasses, classes });
  inst.expected = { feasible: false, infeasibleCodes: ['CAPACITY_MISMATCH'], preflightDetectable: true };
  return inst;
}

// 사전 점검으로는 드러나지 않고 솔버만 증명할 수 있는 불가능: 3반에 바퀴 그래프 W5(최대 클리크 3, 3색 불가능)
function scen_infeasible_solver_only_wheel() {
  const { students, currentClasses } = smallRoster(206, 30, 15, 3, 'X');
  const inst = baseInstance('infeasible_solver_only_wheel', '불가능(e): 3반, 6명이 바퀴 모양 분리(가운데 1명 + 둘레 5명 고리). 어느 3명도 4인 클리크가 아니어서 사전 점검 통과, 솔버가 불가능 증명해야 함', 206, {
    students, currentClasses, classes: equalClasses(30, 3),
  });
  const hub = 'X001', rim = ['X002', 'X003', 'X004', 'X005', 'X006'];
  let r = 0;
  const add = (a, b) => inst.relations.push({ relationId: `R${String(++r).padStart(3, '0')}`, type: 'MUST_SEPARATE', members: [a, b], groupKind: 'pair', sourceClassId: 'C1' });
  rim.forEach((x) => add(hub, x));
  rim.forEach((x, i) => add(x, rim[(i + 1) % rim.length]));
  inst.expected = { feasible: false, infeasibleCodes: ['SOLVER_PROVEN_INFEASIBLE'], preflightDetectable: false };
  return inst;
}

export const SCENARIOS = {
  g1_136_5class: { suite: 'main', build: scen_g1_136_5class },
  g1_136_6class: { suite: 'main', build: scen_g1_136_6class },
  stress_300_10class: { suite: 'main', build: scen_stress_300_10class },
  edge_all_zero: { suite: 'edge_zero_and_sparse', build: scen_edge_all_zero },
  edge_sparse_extremes: { suite: 'edge_zero_and_sparse', build: scen_edge_sparse_extremes },
  edge_chain_vs_clique: { suite: 'edge_zero_and_sparse', build: scen_edge_chain_vs_clique },
  edge_homonym_rank: { suite: 'edge_zero_and_sparse', build: scen_edge_homonym_rank },
  edge_unreviewed: { suite: 'edge_zero_and_sparse', build: scen_edge_unreviewed },
  adversarial_pn_trap: { suite: 'adversarial_pn_trap', build: scen_adversarial_pn_trap },
  adversarial_intensity_trap: { suite: 'adversarial_pn_trap', build: scen_adversarial_intensity_trap },
  infeasible_sep_together: { suite: 'infeasible_cases', build: scen_infeasible_sep_together },
  infeasible_fixed_conflict: { suite: 'infeasible_cases', build: scen_infeasible_fixed_conflict },
  infeasible_clique_exceeds: { suite: 'infeasible_cases', build: scen_infeasible_clique_exceeds },
  infeasible_pairwise_clique: { suite: 'infeasible_cases', build: scen_infeasible_pairwise_clique },
  infeasible_capacity: { suite: 'infeasible_cases', build: scen_infeasible_capacity },
  infeasible_solver_only_wheel: { suite: 'infeasible_cases', build: scen_infeasible_solver_only_wheel },
};

export const SCENARIO_IDS = Object.keys(SCENARIOS);

export function generateScenario(id) {
  const s = SCENARIOS[id];
  if (!s) throw new Error(`알 수 없는 시나리오: ${id}`);
  const inst = s.build();
  inst.suite = s.suite;
  return inst;
}

export function generateAll() {
  return SCENARIO_IDS.map(generateScenario);
}

export function summarizeInstance(inst) {
  const active = inst.students.filter((s) => !s.excluded);
  const count = (pred) => active.filter(pred).length;
  const gradeDist = {};
  for (let g = -3; g <= 3; g++) gradeDist[g] = count((s) => s.schoolLifeGrade === g);
  const relCount = {};
  for (const r of inst.relations) relCount[r.type] = (relCount[r.type] || 0) + 1;
  return {
    scenarioId: inst.scenarioId,
    students: active.length,
    males: count((s) => s.gender === 'M'),
    females: count((s) => s.gender === 'F'),
    classes: inst.classes.length,
    sizeRange: [Math.min(...inst.classes.map((c) => c.minSize)), Math.max(...inst.classes.map((c) => c.maxSize))],
    gradeDist,
    allMissingScores: count((s) => Object.values(s.scores).every((v) => v == null)),
    relations: relCount,
    fixed: inst.fixed.length,
    genderRule: inst.genderRule ? 'hard' : 'balance-only',
  };
}


// =====================================================================================
// Gate 1 추가 시나리오
// =====================================================================================

// 136명/5반 + 제외(전출) 학생 3명 → 배정 대상 133명. 제외 학생은 관계·고정에 쓰이지 않는 학생으로 고른다.
export function scenExcluded136() {
  const inst = generateScenario('g1_136_5class');
  const used = new Set([...inst.relations.flatMap((r) => r.members), ...inst.fixed.map((f) => f.studentId)]);
  const pick = inst.students.filter((s) => !used.has(s.studentId)).slice(0, 3);
  pick.forEach((s) => { s.excluded = true; });
  inst.scenarioId = 'g1_136_5class_excluded3';
  inst.classes = equalClasses(133, 5);
  inst.expected = { feasible: true, excludedIds: pick.map((s) => s.studentId) };
  return inst;
}

// 성적 미사용 모드(academicSettings.enabled = false, 05 §2.2)
export function scenAcademicOff136() {
  const inst = generateScenario('g1_136_5class');
  inst.scenarioId = 'g1_136_5class_academic_off';
  inst.academic = { enabled: false };
  return inst;
}

// 묶음 2개 이상 시나리오: 136명/5반 기본 관계(필수 동반 쌍 2 + 3인 그룹 1) 위에 동반 사슬 A-B, B-C 추가
export function scenBundles136() {
  const inst = generateScenario('g1_136_5class');
  inst.scenarioId = 'g1_136_5class_bundles';
  const used = new Set([...inst.relations.flatMap((r) => r.members), ...inst.fixed.map((f) => f.studentId)]);
  const free = inst.students.filter((s) => !used.has(s.studentId)).map((s) => s.studentId);
  const [a, b, c] = free.slice(0, 3);
  inst.relations.push(
    { relationId: 'R901', type: 'MUST_TOGETHER', members: [a, b], groupKind: 'pair', sourceClassId: 'C1' },
    { relationId: 'R902', type: 'MUST_TOGETHER', members: [b, c], groupKind: 'pair', sourceClassId: 'C2' },
  );
  inst.expected = { feasible: true, chain: [a, b, c] };
  return inst;
}

// 135명/5반(나눗셈 나머지 0 → 인원 차이 줄이 없어야 함)
export function scen135() {
  const rng = makeRng(13505);
  const { students, currentClasses } = makeRoster(rng, { total: 135, males: 67, currentClassCount: 5 });
  return baseInstance('g1_135_5class', '135명(남67/여68) → 새 5반(27명)', 13505, { students, currentClasses, classes: equalClasses(135, 5) });
}

export const G1_SCENARIOS = {
  g1_136_5class_excluded3: scenExcluded136,
  g1_136_5class_academic_off: scenAcademicOff136,
  g1_136_5class_bundles: scenBundles136,
  g1_135_5class: scen135,
};

// =====================================================================================
// Project + MergedInputSnapshot (05 §2.2, §2.6) 생성기 — 어댑터 시험용
//   ca-instance 를 "수합 쪽 모양"으로 바꿔 만든다(core/schema·collector 를 import 하지 않음: W2 병렬 작업과 독립).
// =====================================================================================
const TYPE_TO_RELATION = (r, i) => {
  if (r.type === 'MUST_SEPARATE') return r.groupKind === 'clique' || r.members.length > 2 ? 'separate_group' : 'must_separate';
  if (r.type === 'MUST_TOGETHER') return r.groupKind === 'clique' || r.members.length > 2 ? 'together_group' : 'must_together';
  if (r.type === 'PREFER_SEPARATE') return i % 2 ? 'mutual_negative' : 'prefer_separate';
  return 'prefer_together';
};
const FAMILY = { must_separate: ['separate', 'must'], separate_group: ['separate', 'must'], prefer_separate: ['separate', 'prefer'], mutual_negative: ['separate', 'prefer'], must_together: ['together', 'must'], together_group: ['together', 'must'], prefer_together: ['together', 'prefer'] };

export function toProjectAndSnapshot(inst, { extraRelations = [] } = {}) {
  const academic = inst.academic?.enabled === false
    ? { enabled: false, subjects: [], direction: 'higher_better', aggregate: 'mean_of_available', minSubjects: 3 }
    : { enabled: true, ...inst.academic };
  const project = {
    kind: 'Project', formatVersion: 1,
    projectId: `proj-${inst.scenarioId}`, rosterVersion: 'roster-v1', rubricVersion: 'rubric-7step-v1',
    currentClasses: inst.currentClasses.map((c, i) => ({ currentClassId: c, label: `현재 ${i + 1}반` })),
    targetClassSettings: {
      classIds: inst.classes.map((c) => c.classId),
      classes: inst.classes.map((c) => ({ ...c })),
      genderRule: inst.genderRule ? JSON.parse(JSON.stringify(inst.genderRule)) : null,
    },
    students: inst.students.map((s) => ({
      studentId: s.studentId, currentClassId: s.currentClassId, currentNumber: s.currentNumber, name: s.name, gender: s.gender,
      score: null, scores: { ...s.scores }, excluded: !!s.excluded,
    })),
    fixedAssignments: inst.fixed.map((f) => ({ studentId: f.studentId, targetClassId: f.classId })),
    optionalRuleSlots: [],
    academicSettings: academic,
    balanceSettings: JSON.parse(JSON.stringify(inst.balance)),
    numberingRule: 'name_ko',
  };
  const relations = [...inst.relations.map((r, i) => {
    const relationType = TYPE_TO_RELATION(r, i);
    const studentIds = r.members.slice().sort();
    return {
      relationKey: `${relationType}|${studentIds.join('+')}`, relationType, family: FAMILY[relationType][0], strength: FAMILY[relationType][1],
      studentIds, status: 'active', sources: [{ sourceClassId: r.sourceClassId || 'C1', submissionVersion: 1, relationId: r.relationId }],
    };
  }), ...extraRelations];
  const evaluations = inst.students.filter((s) => !s.excluded).map((s) => ({ studentId: s.studentId, currentClassId: s.currentClassId, schoolLifeGrade: s.schoolLifeGrade, reviewed: !!s.gradeReviewed }))
    .sort((a, b) => (a.studentId < b.studentId ? -1 : 1));
  const snapshot = {
    kind: 'MergedInputSnapshot', formatVersion: 1, snapshotId: `snap-${inst.scenarioId}`, projectId: project.projectId,
    rosterVersion: project.rosterVersion, rubricVersion: project.rubricVersion, createdAt: '2026-12-16T00:00:00.000Z',
    adoptedSubmissions: inst.currentClasses.map((c) => ({ currentClassId: c, submissionVersion: 1, contentHash: '0', submittedAt: '2026-12-16T00:00:00.000Z' })),
    evaluations, relations, conflictResolutions: [], warnings: [],
    fixedAssignments: project.fixedAssignments.map((f) => ({ ...f })), contentHash: '0',
  };
  return { project, snapshot };
}
