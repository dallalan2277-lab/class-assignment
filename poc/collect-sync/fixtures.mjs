// fixtures.mjs — 이 PoC 전용 합성(가상) 학년 데이터 생성기. 실제 학생 정보는 절대 쓰지 않는다.
// 이름은 모두 "가상학생###" 형태이며 시드가 같으면 항상 같은 결과가 나온다.
import { FORMAT_VERSION, GRADES } from './schema.mjs';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rand) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * 합성 프로젝트. 기본값은 교사 확정 초기 기준(136명, 남 67/여 69)이며 하드코딩하지 않고 인자로 바꿀 수 있다.
 */
export function makeProject({
  total = 136,
  male = 67,
  currentClassCount = 5,
  targetClassCount = 5,
  seed = 20261216,
  missingScoreCount = 3,
  rosterVersion = 'roster-v1',
  rubricVersion = 'rubric-7step-v1',
} = {}) {
  const rand = mulberry32(seed);
  const currentClasses = Array.from({ length: currentClassCount }, (_, i) => ({ currentClassId: `C${i + 1}`, label: `현재 ${i + 1}반` }));
  const genders = shuffle([...Array(male).fill('M'), ...Array(total - male).fill('F')], rand);
  const students = [];
  const perClassCounter = new Map();
  for (let i = 0; i < total; i++) {
    const cls = currentClasses[i % currentClassCount].currentClassId;
    const n = (perClassCounter.get(cls) ?? 0) + 1;
    perClassCounter.set(cls, n);
    students.push({
      studentId: `stu-${String(i + 1).padStart(4, '0')}`,
      currentClassId: cls,
      currentNumber: n,
      name: `가상학생${String(i + 1).padStart(3, '0')}`,
      gender: genders[i],
      score: Math.round((45 + rand() * 55) * 10) / 10,
    });
  }
  for (const s of shuffle(students, rand).slice(0, missingScoreCount)) s.score = null; // 성적 누락(전입 등)
  return {
    kind: 'Project',
    formatVersion: FORMAT_VERSION,
    projectId: `proj-synthetic-${seed}`,
    rosterVersion,
    rubricVersion,
    currentClasses,
    targetClassSettings: { classIds: Array.from({ length: targetClassCount }, (_, i) => `N${i + 1}`) },
    students,
    fixedAssignments: [],
    optionalRuleSlots: [], // 특수교육·쌍둥이·동명이인 등: 나중에 추가(현재 강제 안 함)
  };
}

/** 담임이 배포 패키지만 보고 입력한 것처럼 모든 학생에게 등급을 주고 검토 완료로 표시. */
export function teacherFillsAll(draft, seed) {
  const rand = mulberry32(seed);
  const weights = [0.04, 0.08, 0.14, 0.44, 0.15, 0.1, 0.05];
  for (const e of draft.evaluations) {
    let r = rand(), idx = 0;
    while (r > weights[idx] && idx < weights.length - 1) { r -= weights[idx]; idx++; }
    e.schoolLifeGrade = GRADES[idx];
    e.reviewed = true;
  }
  return draft;
}
