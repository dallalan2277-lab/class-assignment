// demoData.mjs — 튜토리얼 체험용 가상 학생 자료 (전부 지어낸 이름·값, 실제 학생 정보 아님)
// - 136명(남 67, 여 69), 현재 5개 반(28·27·27·27·27명). 같은 씨앗값이면 늘 같은 자료가 나온다.
// - 담당자 체험: 5개 반 제출 완료 + 관계 충돌 1건 + 필수 동반 2쌍 + 필수 분리 + 두 반이 같이 낸 관계 1건
// - 담임 체험: 1반 28명 중 26명 검토 끝, 2명 미검토
// - 보정 체험('repair'): 가이드 샌드박스(tutorial/tourSandbox.mjs)와 같은 자료를 그대로 쓴다 —
//   가상학생001~136 + 가상 석차 + 석차 순으로 고르게 나눈 가상의 기초 반편성안 + 5개 반 제출 완료.
// 순수 ESM. 화면 코드(Preact·DOM)를 쓰지 않는다.
import { buildClassPackage, createDraftSubmission, addRelation, markSubmitted } from '../../core/collect/collector.mjs';
import { createTutorialSandbox } from '../tutorial/tourSandbox.mjs';

const SURNAMES = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권', '황', '안', '송', '류', '홍'];
const GIVEN_M = ['가람', '나루', '다온', '라온', '마루', '바다', '새벽', '아름', '자람', '차오', '한결', '누리', '도담', '미르', '보람', '솔찬', '우람', '잔디', '초롱', '푸름', '하늘', '겨레', '노을', '단비'];
const GIVEN_F = ['가을', '나래', '다솜', '라희', '모아', '보미', '새롬', '아라', '은솔', '지음', '채움', '하람', '고운', '늘봄', '다래', '마음', '별하', '소담', '여울', '이슬', '조은', '한별', '꽃님', '슬기'];
const CLASS_SIZES = [28, 27, 27, 27, 27];
const GRADE_TABLE = [[-3, 4], [-2, 8], [-1, 16], [0, 60], [1, 26], [2, 15], [3, 7]]; // 합계 136

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(list, rand) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** 공동 편집 연습용 석차. 명단과 등급을 섞는 난수와 독립적이다. */
export function demoRanks(count, seed) {
  return shuffle(Array.from({ length: count }, (_, i) => i + 1), rng(seed + 11));
}

/** 가상 프로젝트(명단 + 새 학급 설정). 성적은 쓰지 않는 설정(체험을 단순하게). */
export function createDemoProject(seed = 20261216) {
  const rand = rng(seed);
  const total = CLASS_SIZES.reduce((a, b) => a + b, 0);
  const genders = shuffle([...Array(67).fill('M'), ...Array(total - 67).fill('F')], rand);
  const students = [];
  const used = new Set();
  let n = 0;
  CLASS_SIZES.forEach((size, ci) => {
    for (let num = 1; num <= size; num++) {
      const gender = genders[n];
      let name;
      do {
        const pool = gender === 'M' ? GIVEN_M : GIVEN_F;
        name = SURNAMES[Math.floor(rand() * SURNAMES.length)] + pool[Math.floor(rand() * pool.length)];
      } while (used.has(name));
      used.add(name);
      n += 1;
      students.push({ studentId: `demo-${String(n).padStart(4, '0')}`, currentClassId: `C${ci + 1}`, currentNumber: num, name, gender, score: null });
    }
  });
  const k = CLASS_SIZES.length;
  const classIds = Array.from({ length: k }, (_, i) => `N${i + 1}`);
  const lo = Math.floor(total / k), hi = Math.ceil(total / k);
  return {
    kind: 'Project', formatVersion: 1, projectId: 'demo-tutorial', rosterVersion: 'r1', rubricVersion: 'v1',
    currentClasses: CLASS_SIZES.map((_, i) => ({ currentClassId: `C${i + 1}`, label: `1학년 ${i + 1}반` })),
    targetClassSettings: { classIds, classes: classIds.map((id, i) => ({ classId: id, name: `${i + 1}반`, minSize: lo, maxSize: hi })), genderRule: null },
    students,
    fixedAssignments: [],
    academicSettings: { enabled: false },
    numberingRule: 'name_ko',
    optionalRuleSlots: [],
  };
}

/** 가상 학생별 학교생활 등급. 튜토리얼과 공동 편집 연습에서 같은 분포를 쓴다. */
export function demoGrades(project, seed) {
  const rand = rng(seed + 7);
  const bag = shuffle(GRADE_TABLE.flatMap(([g, c]) => Array(c).fill(g)), rand);
  return new Map(project.students.map((s, i) => [s.studentId, bag[i % bag.length]]));
}

/** 반별 제출물(가상). reviewedUpTo: 그 반에서 앞에서 몇 명까지 검토했는가(없으면 전원). */
function demoSubmission(project, classId, grades, { unreviewedIds = [], submit = true } = {}) {
  const pkg = buildClassPackage(project, classId);
  const draft = createDraftSubmission(pkg, { now: '2026-12-16T09:00:00.000Z' });
  for (const e of draft.evaluations) {
    if (unreviewedIds.includes(e.studentId)) continue;
    e.schoolLifeGrade = grades.get(e.studentId);
    e.reviewed = true;
  }
  draft.reviewedCount = draft.evaluations.filter((e) => e.reviewed).length;
  return { pkg, draft, finish: () => { if (submit) markSubmitted(draft, { now: '2026-12-16T10:00:00.000Z' }); return draft; } };
}

/**
 * 보정 방식 체험 자료(결정적: 부를 때마다 같은 자료의 새 사본). 이름은 가상학생NNN 만 쓴다.
 * @returns {{track:'repair', role:'coordinator', screen:'S1', project, submissions}}
 */
export function createRepairDemoData() {
  const sb = createTutorialSandbox('repair');
  return { track: 'repair', role: 'coordinator', screen: sb.screen, project: sb.project, submissions: sb.submissions, hints: sb.hints };
}

/**
 * 체험 자료 만들기.
 * @param {'repair'|'coordinator'|'homeroom'} track
 * @returns {{track, role, screen, project, submissions?, pkg?, draft?}}
 */
export function createDemoData(track = 'coordinator', seed = 20261216) {
  if (track === 'repair') return createRepairDemoData();
  const project = createDemoProject(seed);
  const grades = demoGrades(project, seed);
  const of = (cid) => project.students.filter((s) => s.currentClassId === cid);
  const [c1, c2, c3, c4, c5] = ['C1', 'C2', 'C3', 'C4', 'C5'].map(of);

  if (track === 'homeroom') {
    const d = demoSubmission(project, 'C1', grades, { unreviewedIds: [c1[11].studentId, c1[23].studentId], submit: false });
    addRelation(d.draft, { relationType: 'must_separate', studentIds: [c1[2].studentId, c2[5].studentId], relationReason: '1학기 갈등(체험용 예시)' });
    return { track, role: 'homeroom', screen: 'S2', project, pkg: d.pkg, draft: d.draft };
  }

  const subs = ['C1', 'C2', 'C3', 'C4', 'C5'].map((cid) => demoSubmission(project, cid, grades));
  const [s1, s2, s3, s4, s5] = subs.map((x) => x.draft);
  // 필수 분리(다른 반 학생과)
  addRelation(s1, { relationType: 'must_separate', studentIds: [c1[2].studentId, c2[5].studentId], relationReason: '1학기 갈등(체험용 예시)' });
  // 두 반이 같은 관계를 각각 냄 → 하나로 합쳐짐
  addRelation(s2, { relationType: 'must_separate', studentIds: [c2[5].studentId, c1[2].studentId] });
  // 필수 동반 2쌍(듀엣)
  addRelation(s2, { relationType: 'must_together', studentIds: [c2[9].studentId, c2[10].studentId], relationReason: '서로 의지하는 친구(체험용 예시)' });
  addRelation(s3, { relationType: 'must_together', studentIds: [c3[3].studentId, c4[7].studentId] });
  // 권장 관계
  addRelation(s4, { relationType: 'prefer_separate', studentIds: [c4[1].studentId, c4[14].studentId] });
  addRelation(s5, { relationType: 'prefer_together', studentIds: [c5[6].studentId, c5[20].studentId] });
  // 관계 충돌 1건: 3반은 분리 권장, 5반은 동반 권장
  addRelation(s3, { relationType: 'prefer_separate', studentIds: [c3[12].studentId, c5[2].studentId] });
  addRelation(s5, { relationType: 'prefer_together', studentIds: [c5[2].studentId, c3[12].studentId] });
  return { track: 'coordinator', role: 'coordinator', screen: 'S3', project, submissions: subs.map((x) => x.finish()) };
}
