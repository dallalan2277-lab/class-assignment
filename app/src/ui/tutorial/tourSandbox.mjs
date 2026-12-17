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

//   보정(repair): { kind, track, synthetic:true, startScreen:'S1', project(assignmentMode:'repair' + baseAssignment), submissions[5], hints }
//     · 가상 석차 1~136등 + 석차 순으로 5개 반에 고르게 나눈 가상의 기초 반편성안(평가 담당자가 만든 엑셀을 가져온 상태)
//     · 5개 반 제출 완료, 관계 충돌 없음. 담임 입력으로 드러나는 문제는 조금만:
//         필수 분리 2쌍이 같은 기초 반 · 필수 동반 1쌍이 다른 기초 반 · 되도록 떨어뜨리기 1쌍이 같은 기초 반

import {
  FORMAT_VERSION, memberKey, relationKey, defaultRepairSettings, REPAIR_CAPACITY_SLACK,
} from '../../core/schema/schema.mjs';
import { Collector, buildClassPackage, createDraftSubmission, addRelation, markSubmitted } from '../../core/collect/collector.mjs';
import { acceptInput } from '../../core/collect/online.mjs';
import { buildBoard, readBoard } from '../../core/liveboard/snapshot.mjs';
import { makeBaseAssignment, academicSettingsFor, RANK_SUBJECT } from '../../core/importers/basePlan.mjs';

export const TUTORIAL_TRACKS = Object.freeze(['repair', 'coordinator', 'homeroom']);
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
    // 담당자(전체 자동) 가이드는 "전체 자동 반편성" 방식이다. 방식 선택 화면이 생겨도 기존 단계의 대상이 모두 보이게 분명히 적어 둔다.
    assignmentMode: 'full',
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

// ---------------------------------------------------------------------------
// 보정 트랙: 가상 석차 + 가상의 기초 반편성안
// ---------------------------------------------------------------------------

const REPAIR_SEED = 20261217;
const BASE_SOURCE_LABEL = '가상_기초반편성안.xlsx';
/** 기초 배정 반 이름(평가 담당자 엑셀에 적힌 이름이라고 가정). 내부 ID 는 N1..N5. */
const BASE_CLASS_NAMES = Object.freeze(['1반', '2반', '3반', '4반', '5반']);

/** 석차 r(1등부터) → 기초 반 번호(0부터). 1→1반 … 5→5반, 6→5반 … 10→1반 순서로 오가며 고르게 나눈다. */
function serpentineClassIndex(rank, k) {
  const pos = (rank - 1) % (2 * k);
  return pos < k ? pos : 2 * k - 1 - pos;
}

/**
 * 보정 트랙의 문제 설계. 기초 반 안에서 석차 순서로 몇 번째 학생인지(0부터)로 고른다 — 석차가 바뀌어도 같은 모양이 나온다.
 * - 필수 분리 2쌍: 같은 기초 반(2반, 4반)에 함께 들어 있음 → 꼭 고쳐야 할 문제
 * - 필수 동반 1쌍: 1반과 3반으로 갈라져 있음 → 꼭 고쳐야 할 문제
 * - 되도록 떨어뜨리기 1쌍: 같은 기초 반(5반) → 되도록 풀 요청
 * - 이미 지켜진 관계 몇 건: 담임 입력이 모두 문제는 아니라는 것을 보여 주기 위해
 */
const REPAIR_PLAN = Object.freeze({
  mustSeparate: [
    { members: [['N2', 3], ['N2', 17]] },
    { members: [['N4', 6], ['N4', 21]] },
  ],
  mustTogether: [{ members: [['N1', 9], ['N3', 11]] }],
  preferSeparate: [{ members: [['N5', 4], ['N5', 14]] }],
  satisfied: [
    { relationType: 'must_separate', members: [['N1', 2], ['N3', 5]] },
    { relationType: 'prefer_together', members: [['N2', 8], ['N2', 20]] },
    { relationType: 'prefer_separate', members: [['N4', 12], ['N5', 12]] },
  ],
});

function createRepairSandbox() {
  const { students, grades } = buildRoster();
  const rng = makeRng(REPAIR_SEED);
  const k = SANDBOX_TOTALS.targetClasses;
  const classIds = Array.from({ length: k }, (_, i) => `N${i + 1}`);

  // 가상 석차(1~136등, 겹침 없음). 학생마다 석차 하나만 성적 자리에 넣는다(설계 §3: subjects ['석차'], lower_better).
  const ranks = rng.shuffle(students.map((_, i) => i + 1));
  const rankOf = new Map();
  students.forEach((s, i) => {
    rankOf.set(s.studentId, ranks[i]);
    s.scores = { [RANK_SUBJECT]: ranks[i] };
  });

  // 기초 반편성안: 석차 순으로 반을 오가며 고르게 나눈 것(가상)
  const assignment = {};
  for (const s of students) assignment[s.studentId] = classIds[serpentineClassIndex(rankOf.get(s.studentId), k)];
  const members = new Map(classIds.map((c) => [c, []]));
  for (const s of students) members.get(assignment[s.studentId]).push(s);
  for (const list of members.values()) list.sort((a, b) => rankOf.get(a.studentId) - rankOf.get(b.studentId));
  const at = ([classId, i]) => {
    const s = members.get(classId)[i];
    if (!s) throw new Error(`가상 기초 배정에 없는 자리: ${classId} ${i}`);
    return s;
  };
  const idsOf = (pair) => pair.map((m) => at(m).studentId);

  const project = buildProject(students);
  project.projectId = 'tutorial-sandbox-repair';
  project.academicSettings = academicSettingsFor('rank');
  project.targetClassSettings = {
    classIds,
    classes: classIds.map((classId, i) => {
      const n = members.get(classId).length;
      return { classId, name: BASE_CLASS_NAMES[i], minSize: Math.max(0, n - REPAIR_CAPACITY_SLACK), maxSize: n + REPAIR_CAPACITY_SLACK };
    }),
    genderRule: null,
  };
  project.assignmentMode = 'repair';
  project.baseAssignment = makeBaseAssignment(assignment, { sourceLabel: BASE_SOURCE_LABEL, importedAt: FIXED_TIME });
  project.repairSettings = defaultRepairSettings();

  // 담임 제출(5개 반 모두 제출 완료). 관계는 첫 학생의 현재 반 담임이 적은 것으로 둔다.
  const drafts = new Map();
  for (const c of project.currentClasses) {
    const draft = createDraftSubmission(buildClassPackage(project, c.currentClassId), { now: FIXED_TIME });
    for (const e of draft.evaluations) {
      e.schoolLifeGrade = grades.get(e.studentId);
      e.reviewed = true;
    }
    drafts.set(c.currentClassId, draft);
  }
  const add = (relationType, pair) => {
    const ids = idsOf(pair);
    addRelation(drafts.get(at(pair[0]).currentClassId), { relationType, studentIds: ids });
    return ids;
  };
  const mustSeparate = REPAIR_PLAN.mustSeparate.map((r) => add('must_separate', r.members));
  const mustTogether = REPAIR_PLAN.mustTogether.map((r) => add('must_together', r.members));
  const preferSeparate = REPAIR_PLAN.preferSeparate.map((r) => add('prefer_separate', r.members));
  for (const r of REPAIR_PLAN.satisfied) add(r.relationType, r.members);

  const submissions = [];
  for (const draft of drafts.values()) {
    const done = markSubmitted(draft, { now: FIXED_TIME });
    if (!done.ok) throw new Error('가상 제출물을 만들지 못했습니다(미검토 학생이 남아 있음).');
    submissions.push(draft);
  }

  const describePair = (ids) => ids.map((id) => {
    const s = students.find((x) => x.studentId === id);
    const ci = classIds.indexOf(assignment[id]);
    return { ...describeStudent(s), baseClassId: assignment[id], baseClassName: BASE_CLASS_NAMES[ci] };
  });
  return {
    kind: SANDBOX_KIND,
    formatVersion: FORMAT_VERSION,
    track: 'repair',
    synthetic: true,
    label: '가상 학생 136명 · 기존 반편성안 보정 가이드용',
    startScreen: 'S1',
    screen: 'S1', // appStore.enterTutorialSandbox 가 읽는 이름
    project,
    submissions,
    hints: {
      totals: { ...SANDBOX_TOTALS },
      baseClassSizes: Object.fromEntries(classIds.map((c) => [c, members.get(c).length])),
      problems: {
        mustSeparate: mustSeparate.map((ids) => ({ studentIds: ids, students: describePair(ids) })),
        mustTogether: mustTogether.map((ids) => ({ studentIds: ids, students: describePair(ids) })),
        preferSeparate: preferSeparate.map((ids) => ({ studentIds: ids, students: describePair(ids) })),
      },
    },
  };
}

// 같은 가상 명단의 기초 배정에 연습 중인 반의 입력만 덧씌운다. 실제 작업·공유 연결은 사용하지 않는다.
export function homeroomPracticeBoard(draft) {
  if (draft?.projectId !== 'tutorial-sandbox' || draft.currentClassId !== HOMEROOM_CLASS) return null;
  const { project, submissions } = createRepairSandbox();
  const collector = new Collector(project);
  collector.ingestMany(submissions.filter(s => s.currentClassId !== HOMEROOM_CLASS));
  const result = acceptInput(collector, HOMEROOM_CLASS, { base: null, input: draft }, 'teacher');
  if (result.error) return null;
  const raw = buildBoard({
    project: { ...project, baseAssignment: null }, assignment: project.baseAssignment.assignment, snapshot: collector.merge(),
    classInputs: collector.latest, planLabel: '연습용 기초 배정',
  });
  const board = readBoard(raw, { classRoom: true });
  // 연습에서는 방금 적은 메모가 있는 관계부터 보여 준다.
  board.relations.sort((a,b) => Number(!!b.notes) - Number(!!a.notes));
  return board;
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
 * @param {'repair'|'coordinator'|'homeroom'} track
 */
export function createTutorialSandbox(track = 'coordinator') {
  if (track === 'repair') return createRepairSandbox();
  if (track === 'coordinator') return createCoordinatorSandbox();
  if (track === 'homeroom') return createHomeroomSandbox();
  throw new Error(`알 수 없는 가이드 종류: ${track} (repair, coordinator, homeroom 중 하나)`);
}
