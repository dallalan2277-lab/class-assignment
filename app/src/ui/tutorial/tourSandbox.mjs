// tourSandbox.mjs — `▶ 가이드` 체험용 가상 학생 136명 샌드박스 생성기 (D-007)
// - 실제 학생 정보 0건. 이름은 모두 `가상학생001`~`가상학생136`, ID 는 모두 `TUT-S001`~ 로 시작한다.
// - 같은 입력이면 항상 같은 결과(시드 고정 난수, 시계·Math.random 사용 없음). 부를 때마다 새 사본을 돌려준다.
// - 브라우저·Node 양쪽에서 그대로 도는 순수 ESM (`node:` 모듈·process·Buffer 사용 없음).
// - 자료 모양은 core 의 실제 함수(buildClassPackage·createDraftSubmission·markSubmitted)로 만들어
//   실제 화면이 쓰는 Project / HomeroomSubmission / ClassDistributionPackage 와 똑같다.
//
// 돌려주는 값 (track 에 따라 다름)
//   담당자(coordinator): { kind, track, synthetic:true, startScreen:'S1', project, submissions[5], hints }
//     · 5개 반 제출 완료 + 관계 충돌 1건(열림) + 필수 동반 듀엣 2쌍 + 5명 분리 그룹(필수 분리)
//     · 듀엣마다 한 명이 분리 그룹에 들어 있어서, 엔진이 어떻게 배정하든
//         듀엣 ↔ 듀엣 맞교환은 필수 조건 통과, 듀엣 ↔ 묶음 아닌 학생 교환은 필수 분리로 차단된다.
//   담임(homeroom): { kind, track, synthetic:true, startScreen:'S2', classPackage, draftSubmission, hints }
//     · screen / pkg / draft 는 W3 appStore.enterTutorialSandbox(sandbox) 가 읽는 같은 값의 다른 이름이다.
//     · 현재 1반 28명 중 26명 검토 완료 + 2명 미검토, 다른 반 108명은 4항목(ID·반·번호·이름)만.
//     · 담임 PC 에는 프로젝트 원본이 없으므로 project 를 넣지 않는다(실제 흐름과 같게).

import { FORMAT_VERSION, memberKey, relationKey } from '../../core/schema/schema.mjs';
import { buildClassPackage, createDraftSubmission, addRelation, markSubmitted } from '../../core/collect/collector.mjs';

export const TUTORIAL_TRACKS = Object.freeze(['coordinator', 'homeroom']);
export const SANDBOX_KIND = 'TutorialSandbox';
export const SANDBOX_STUDENT_ID_PREFIX = 'TUT-S';
export const SANDBOX_NAME_PREFIX = '가상학생';
/** 초기 기준 프로필(AGENTS.md §3)과 같은 규모. 화면 구현은 이 숫자를 하드코딩하지 않는다 — 샌드박스 자료일 뿐이다. */
export const SANDBOX_TOTALS = Object.freeze({ students: 136, male: 67, female: 69, currentClasses: 5, targetClasses: 5 });

const SEED = 20261216;
const FIXED_TIME = '2026-12-16T09:00:00.000Z'; // 가상 시각(시계를 읽지 않는다)
const SUBJECTS = Object.freeze(['국어', '영어', '수학', '과학', '사회']);
const GRADE_DIST = [[-3, 0.03], [-2, 0.06], [-1, 0.12], [0, 0.45], [1, 0.18], [2, 0.11], [3, 0.05]];
const HOMEROOM_CLASS = 'C1';
const HOMEROOM_UNREVIEWED_NUMBERS = Object.freeze([6, 19]);

export function isTutorialStudentId(id) {
  return typeof id === 'string' && /^TUT-S\d{3}$/.test(id);
}
export function isTutorialStudentName(name) {
  return typeof name === 'string' && /^가상학생\d{3}$/.test(name);
}

// ---------- 시드 난수 (mulberry32) ----------
function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = (mu, sd) => {
    let u = 0, v = 0;
    while (u === 0) u = next();
    while (v === 0) v = next();
    return mu + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const shuffle = (arr) => {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  return { next, normal, shuffle };
}

function sampleGrade(rng) {
  const u = rng.next();
  let acc = 0;
  for (const [g, p] of GRADE_DIST) {
    acc += p;
    if (u < acc) return g;
  }
  return 0;
}

const pad3 = (n) => String(n).padStart(3, '0');

/** 반별 인원: 136명 ÷ 5반 = 27, 나머지 1 → 1반만 28명. */
function classSizes() {
  const { students, currentClasses: k } = SANDBOX_TOTALS;
  const base = Math.floor(students / k);
  const extra = students % k;
  return Array.from({ length: k }, (_, i) => base + (i < extra ? 1 : 0));
}

/** 가상 명단 + 가상 등급. 반 순서대로 가상학생001~136 을 붙인다(1반 001~028, 2반 029~055 …). */
function buildRoster() {
  const rng = makeRng(SEED);
  const { students: total, male } = SANDBOX_TOTALS;
  const genders = rng.shuffle([...Array(male).fill('M'), ...Array(total - male).fill('F')]);
  const students = [];
  const grades = new Map();
  let serial = 0;
  classSizes().forEach((size, ci) => {
    for (let n = 1; n <= size; n++) {
      serial += 1;
      const ability = rng.normal(70, 14);
      const allMissing = rng.next() < 0.03; // 전입 등으로 성적이 없는 가상 사례
      const scores = {};
      for (const subject of SUBJECTS) {
        scores[subject] = allMissing ? null : Math.max(0, Math.min(100, Math.round(ability + rng.normal(0, 8))));
      }
      const studentId = `${SANDBOX_STUDENT_ID_PREFIX}${pad3(serial)}`;
      students.push({
        studentId,
        currentClassId: `C${ci + 1}`,
        currentNumber: n,
        name: `${SANDBOX_NAME_PREFIX}${pad3(serial)}`,
        gender: genders[serial - 1],
        score: null,
        scores,
        excluded: false,
      });
      grades.set(studentId, sampleGrade(rng));
    }
  });
  return { students, grades };
}

function buildProject(students) {
  const { students: total, currentClasses, targetClasses } = SANDBOX_TOTALS;
  const lo = Math.floor(total / targetClasses);
  const hi = Math.ceil(total / targetClasses);
  const classIds = Array.from({ length: targetClasses }, (_, i) => `N${i + 1}`);
  return {
    kind: 'Project',
    formatVersion: FORMAT_VERSION,
    projectId: 'tutorial-sandbox',
    rosterVersion: 'tutorial-roster-v1',
    rubricVersion: 'rubric-7step-v1',
    currentClasses: Array.from({ length: currentClasses }, (_, i) => ({ currentClassId: `C${i + 1}`, label: `현재 ${i + 1}반` })),
    targetClassSettings: {
      classIds,
      classes: classIds.map((classId, i) => ({ classId, name: `새 ${i + 1}반`, minSize: lo, maxSize: hi })),
      genderRule: null,
    },
    students,
    fixedAssignments: [],
    optionalRuleSlots: [],
    academicSettings: { enabled: true, subjects: [...SUBJECTS], direction: 'higher_better', aggregate: 'mean_of_available', minSubjects: 3 },
    numberingRule: 'name_ko',
  };
}

function describeStudent(s) {
  return {
    studentId: s.studentId,
    name: s.name,
    currentClassId: s.currentClassId,
    currentNumber: s.currentNumber,
    label: `현재 ${s.currentClassId.slice(1)}반 ${s.currentNumber}번 ${s.name}`,
  };
}

/**
 * 담당자 트랙의 가상 관계 설계. [반, 번호] 로 학생을 가리킨다.
 * - 듀엣 A = 1반 3번 + 1반 9번, 듀엣 B = 2반 5번 + 4반 11번 (반이 다른 듀엣 — 다른 반 학생 관계 예시)
 * - 분리 그룹 = 1반 3번(듀엣 A) · 2반 5번(듀엣 B) · 3반 7번 · 4반 2번 · 5반 14번 → 5명이 5개 새 반에 한 명씩
 * - 충돌 = 1반 12번 ↔ 3반 4번: 1반은 "필수 분리", 3반은 "동반 권장"
 */
const COORDINATOR_PLAN = Object.freeze({
  duets: [
    { source: 'C1', members: [['C1', 3], ['C1', 9]] },
    { source: 'C2', members: [['C2', 5], ['C4', 11]] },
  ],
  separateGroup: { source: 'C1', members: [['C1', 3], ['C2', 5], ['C3', 7], ['C4', 2], ['C5', 14]] },
  conflict: { pair: [['C1', 12], ['C3', 4]], separateBy: 'C1', togetherBy: 'C3' },
  others: [
    { source: 'C2', relationType: 'prefer_separate', members: [['C2', 8], ['C2', 15]] },
    { source: 'C3', relationType: 'must_separate', members: [['C3', 10], ['C5', 6]] },
    { source: 'C4', relationType: 'prefer_together', members: [['C4', 7], ['C4', 19]] },
    { source: 'C5', relationType: 'mutual_negative', members: [['C5', 3], ['C2', 20]] },
    { source: 'C5', relationType: 'prefer_separate', members: [['C5', 9], ['C5', 21]] },
  ],
});

function createCoordinatorSandbox() {
  const { students, grades } = buildRoster();
  const project = buildProject(students);
  const bySeat = new Map(students.map((s) => [`${s.currentClassId}#${s.currentNumber}`, s]));
  const at = ([classId, number]) => {
    const s = bySeat.get(`${classId}#${number}`);
    if (!s) throw new Error(`가상 명단에 없는 자리: ${classId} ${number}번`);
    return s;
  };
  const idsOf = (members) => members.map((m) => at(m).studentId);

  const drafts = new Map();
  for (const c of project.currentClasses) {
    const draft = createDraftSubmission(buildClassPackage(project, c.currentClassId), { now: FIXED_TIME });
    for (const e of draft.evaluations) {
      e.schoolLifeGrade = grades.get(e.studentId);
      e.reviewed = true;
    }
    drafts.set(c.currentClassId, draft);
  }
  const add = (source, relationType, members) => addRelation(drafts.get(source), { relationType, studentIds: idsOf(members) });

  for (const d of COORDINATOR_PLAN.duets) add(d.source, 'must_together', d.members);
  add(COORDINATOR_PLAN.separateGroup.source, 'separate_group', COORDINATOR_PLAN.separateGroup.members);
  const { pair, separateBy, togetherBy } = COORDINATOR_PLAN.conflict;
  add(separateBy, 'must_separate', pair);
  add(togetherBy, 'prefer_together', [pair[1], pair[0]]);
  for (const o of COORDINATOR_PLAN.others) add(o.source, o.relationType, o.members);

  const submissions = [];
  for (const draft of drafts.values()) {
    const done = markSubmitted(draft, { now: FIXED_TIME });
    if (!done.ok) throw new Error('가상 제출물을 만들지 못했습니다(미검토 학생이 남아 있음).');
    submissions.push(draft);
  }

  const conflictIds = idsOf(pair);
  const separateKey = relationKey('must_separate', conflictIds);
  const togetherKey = relationKey('prefer_together', conflictIds);
  return {
    kind: SANDBOX_KIND,
    formatVersion: FORMAT_VERSION,
    track: 'coordinator',
    synthetic: true,
    label: '가상 학생 136명 · 담당자 가이드용',
    startScreen: 'S1',
    screen: 'S1', // appStore.enterTutorialSandbox 가 읽는 이름
    project,
    submissions,
    hints: {
      totals: { ...SANDBOX_TOTALS },
      duets: COORDINATOR_PLAN.duets.map((d) => ({ studentIds: idsOf(d.members), students: d.members.map((m) => describeStudent(at(m))) })),
      separateGroup: {
        studentIds: idsOf(COORDINATOR_PLAN.separateGroup.members),
        students: COORDINATOR_PLAN.separateGroup.members.map((m) => describeStudent(at(m))),
      },
      conflict: {
        conflictKey: memberKey(conflictIds),
        studentIds: [...conflictIds].sort(),
        students: pair.map((m) => describeStudent(at(m))),
        relationKeys: { separate: separateKey, together: togetherKey },
        // 가이드가 권하는 결정(자동 적용 아님 — 사람이 직접 고르거나, 건너뛸 때만 통합 쪽에서 대신 넣는다)
        suggestedResolution: { keepRelationKeys: [separateKey], resolvedBy: '가이드 체험(가상)', note: '가이드 체험용 가상 결정' },
      },
    },
  };
}

function createHomeroomSandbox() {
  const { students, grades } = buildRoster();
  // 담임에게 가는 것은 배포 패키지뿐이다. 프로젝트 원본(성별·성적 포함)은 이 함수 밖으로 나가지 않는다.
  const classPackage = buildClassPackage(buildProject(students), HOMEROOM_CLASS);
  const draftSubmission = createDraftSubmission(classPackage, { now: FIXED_TIME });
  const numberOf = new Map(classPackage.ownStudents.map((s) => [s.studentId, s.currentNumber]));
  for (const e of draftSubmission.evaluations) {
    if (HOMEROOM_UNREVIEWED_NUMBERS.includes(numberOf.get(e.studentId))) continue; // 미검토 0 그대로
    e.schoolLifeGrade = grades.get(e.studentId);
    e.reviewed = true;
  }
  draftSubmission.reviewedCount = draftSubmission.evaluations.filter((e) => e.reviewed).length;
  const own = (number) => classPackage.ownStudents.find((s) => s.currentNumber === number);
  addRelation(draftSubmission, { relationType: 'prefer_separate', studentIds: [own(2).studentId, own(14).studentId] });

  const unreviewed = draftSubmission.evaluations.filter((e) => !e.reviewed).map((e) => e.studentId);
  const other = classPackage.otherStudents.find((s) => s.currentClassId === 'C3' && s.currentNumber === 4);
  return {
    kind: SANDBOX_KIND,
    formatVersion: FORMAT_VERSION,
    track: 'homeroom',
    synthetic: true,
    label: '가상 학생 136명 · 담임 가이드용(현재 1반)',
    startScreen: 'S2',
    screen: 'S2',
    classPackage,
    draftSubmission,
    // appStore.enterTutorialSandbox 가 읽는 이름(같은 객체를 가리킨다)
    pkg: classPackage,
    draft: draftSubmission,
    hints: {
      totals: { ...SANDBOX_TOTALS },
      ownClassId: HOMEROOM_CLASS,
      ownCount: classPackage.ownStudents.length,
      otherCount: classPackage.otherStudents.length,
      reviewedCount: draftSubmission.reviewedCount,
      unreviewedStudentIds: unreviewed,
      firstUnreviewedStudentId: unreviewed[0],
      // 관계 등록을 연습할 때 찾아볼 다른 반 학생(4항목만)
      relationSearchExample: { ...other },
    },
  };
}

/**
 * 가이드 체험용 샌드박스 자료를 만든다. 실제 작업 자료와 섞이지 않게 화면 쪽에서
 * enterTutorialSandbox(sandbox) / exitTutorialSandbox() 로 넣고 뺀다.
 * @param {'coordinator'|'homeroom'} track
 */
export function createTutorialSandbox(track = 'coordinator') {
  if (track === 'coordinator') return createCoordinatorSandbox();
  if (track === 'homeroom') return createHomeroomSandbox();
  throw new Error(`알 수 없는 가이드 종류: ${track} (coordinator 또는 homeroom)`);
}
