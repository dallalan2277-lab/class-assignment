// snapshot.mjs — 실시간 현황판에 올리는 자료와, 보는 쪽에서 쓰는 계산.
// 올리는 항목: 이름·성별·기존 반·번호·기초 배정 반·지금 반 + 학교생활 종합 등급·성적(또는 석차)·관계.
// 담임들이 회의에서 함께 보는 자료라 등급·성적·관계도 넣는다(사용자 결정). 암호가 맞아야 받을 수 있다.
// 순수 ESM: 브라우저·Node 공통.
import { activeStudents, MAX_RELATION_REASON_LENGTH, RELATION_TYPES } from '../schema/schema.mjs';

export const BOARD_VERSION = 2;
export const GRADE_STEPS = Object.freeze([3, 2, 1, 0, -1, -2, -3]);

const byLabel = (a, b) => String(a).localeCompare(String(b), 'ko', { numeric: true });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * 담당자 쪽: 지금 편성안으로 현황판 자료를 만든다.
 * @param {object} input
 * @param {object} input.project      담당자 원본(명단·성적·학급 설정·기초 배정)
 * @param {object} [input.snapshot]   통합 입력(등급 evaluations · 관계 relations). 없으면 등급·관계 없이 만든다.
 * @param {Map} [input.classInputs]   공동 입력 전용. 각 반의 최신 제출 자료.
 * @param {Record<string,string>} input.assignment  학생 → 지금 반
 * @returns {{ v:number, at:string, plan:{label:string, final:boolean}, hasBase:boolean, unit:'rank'|'score'|null,
 *   classes:string[], students:Array<Array>, relations:Array<[string, string[], [string, string][]?]> }}
 *   students 한 줄 = [학생 열쇠, 이름, 성별(M|F), 기존 반, 기존 번호, 기초 배정 반 순번(-1 = 없음), 지금 반 순번, 등급(-3~3 | null), 성적·석차(숫자 | null)]
 *   relations 한 줄 = [관계 종류, [학생 열쇠…]]. 공동 입력에서만 세 번째 칸에 반별 공유 메모를 붙인다.
 */
export function buildBoard({ project, snapshot = null, assignment, planLabel = '', final = false, at = new Date().toISOString(), classInputs }) {
  const classIds = [...(project?.targetClassSettings?.classIds ?? [])];
  const names = new Map((project?.targetClassSettings?.classes ?? []).map((c) => [c.classId, c.name || c.classId]));
  const current = new Map((project?.currentClasses ?? []).map((c) => [c.currentClassId, c.label]));
  const index = new Map(classIds.map((id, i) => [id, i]));
  const base = project?.baseAssignment?.assignment ?? null;
  const a = project?.academicSettings;
  const unit = a?.enabled === true ? (a.direction === 'lower_better' ? 'rank' : 'score') : null;
  const grades = new Map((snapshot?.evaluations ?? []).filter((e) => e.reviewed !== false).map((e) => [e.studentId, e.schoolLifeGrade]));
  const students = [];
  const onBoard = new Set();
  for (const s of activeStudents(project)) {
    const now = index.get(assignment?.[s.studentId]);
    if (now === undefined) continue;
    const b = base ? index.get(base[s.studentId]) : undefined;
    const g = grades.get(s.studentId);
    onBoard.add(s.studentId);
    students.push([
      s.studentId, s.name ?? '', s.gender ?? '', current.get(s.currentClassId) ?? String(s.currentClassId ?? ''), s.currentNumber ?? '',
      b === undefined ? -1 : b, now, isNum(g) ? g : null, unit && isNum(s.score) ? s.score : null,
    ]);
  }
  // 제외(전출 등) 학생은 관계에서 빼고, 남은 학생이 2명 이상이면 그대로 둔다(엔진·검증기와 같은 규칙).
  const relations = [];
  for (const r of snapshot?.relations ?? []) {
    if (r.status !== 'active' || !Object.hasOwn(RELATION_TYPES, r.relationType)) continue;
    const members = r.studentIds.filter((id) => onBoard.has(id));
    if (members.length < 2) continue;
    const row = [r.relationType, members];
    // 보기 전용 링크에는 원본 제출 자료를 넘기지 않는다. 예전 메모와 제외된 학생의 사유도 내보내지 않는다.
    if (classInputs && members.length === r.studentIds.length) {
      const notes = [];
      for (const source of r.sources ?? []) {
        const { sourceClassId, submissionVersion, relationId } = source;
        const submission = classInputs.get(sourceClassId)?.submission;
        if (!submission || submission.submissionVersion !== submissionVersion) continue;
        const entry = submission.relations.find(item => item.relationId === relationId);
        if (entry?.shareReasonWithGrade === true && entry.relationReason) {
          notes.push([current.get(sourceClassId) ?? sourceClassId, entry.relationReason]);
        }
      }
      if (notes.length) row.push(notes);
    }
    relations.push(row);
  }
  return {
    v: BOARD_VERSION, at, plan: { label: String(planLabel ?? ''), final: !!final },
    hasBase: !!base, unit, classes: classIds.map((id) => names.get(id) ?? id), students, relations,
  };
}

/** 올릴 자료가 달라졌는지 볼 때 쓰는 글자(시각은 빼고 비교한다). */
export function boardKey(board) {
  if (!board) return '';
  const { at, ...rest } = board;
  return JSON.stringify(rest);
}

/**
 * 보는 쪽: 받은 자료를 화면에서 쓰기 좋은 모양으로 푼다. 모양이 맞지 않으면 null.
 * @returns {null | { at:string, plan:{label:string, final:boolean}, hasBase:boolean, unit:'rank'|'score'|null, classes:string[],
 *   students:Array<{ key:string, name:string, gender:string, oldClass:string, oldNo:number|string, base:string|null, now:string, moved:boolean, grade:number|null, score:number|null }>,
 *   relations:Array<{ type:string, label:string, family:string, must:boolean, members:object[], ok:boolean, notes?:[string, string][] }> }}
 */
export function readBoard(raw, { classRoom = false } = {}) {
  if (!raw || typeof raw !== 'object' || raw.v !== BOARD_VERSION) return null;
  if (!Array.isArray(raw.classes) || !Array.isArray(raw.students)) return null;
  const classes = raw.classes.map(String);
  const unit = raw.unit === 'rank' || raw.unit === 'score' ? raw.unit : null;
  const inRange = (i) => Number.isInteger(i) && i >= 0 && i < classes.length;
  const students = [];
  for (const row of raw.students) {
    if (!Array.isArray(row) || row.length < 7) return null;
    const [key, name, gender, oldClass, oldNo, b, n, grade, score] = row;
    if (!inRange(n)) return null;
    const baseIdx = raw.hasBase && inRange(b) ? b : -1;
    students.push({
      key: String(key), name: String(name), gender: String(gender), oldClass: String(oldClass), oldNo,
      baseIdx, nowIdx: n, base: baseIdx >= 0 ? classes[baseIdx] : null, now: classes[n], moved: baseIdx >= 0 && baseIdx !== n,
      grade: GRADE_STEPS.includes(grade) ? grade : null, score: unit && isNum(score) ? score : null,
    });
  }
  students.sort((x, y) => byLabel(x.oldClass, y.oldClass) || (Number(x.oldNo) - Number(y.oldNo)) || byLabel(x.name, y.name));
  const byKey = new Map(students.map((s) => [s.key, s]));
  const relations = [];
  for (const rel of Array.isArray(raw.relations) ? raw.relations : []) {
    const meta = Array.isArray(rel) && typeof rel[0] === 'string' && Object.hasOwn(RELATION_TYPES, rel[0]) ? RELATION_TYPES[rel[0]] : null;
    const members = meta && Array.isArray(rel[1]) ? rel[1].map((k) => byKey.get(String(k))) : [];
    if (!meta || members.length < 2 || members.some((m) => !m)) continue;
    const distinct = new Set(members.map((m) => m.nowIdx)).size;
    const notes = classRoom && Array.isArray(rel[2]) ? rel[2].filter(n =>
      Array.isArray(n) && typeof n[0] === 'string' && typeof n[1] === 'string' && n[1].length <= MAX_RELATION_REASON_LENGTH
    ) : [];
    relations.push({
      ...(notes.length ? { notes } : {}),
      type: rel[0], label: meta.label, family: meta.family, must: meta.strength === 'must', members,
      ok: meta.family === 'separate' ? distinct === members.length : distinct === 1,
    });
  }
  relations.sort((x, y) => Number(x.ok) - Number(y.ok) || Number(y.must) - Number(x.must));
  return { at: String(raw.at ?? ''), plan: { label: String(raw.plan?.label ?? ''), final: !!raw.plan?.final }, hasBase: !!raw.hasBase, unit, classes, students, relations };
}

function count(list) {
  const scores = list.map((s) => s.score).filter(isNum);
  const grades = Object.fromEntries(GRADE_STEPS.map((g) => [g, 0]));
  let ungraded = 0;
  for (const s of list) { if (s.grade === null) ungraded += 1; else grades[s.grade] += 1; }
  return {
    total: list.length, male: list.filter((s) => s.gender === 'M').length, female: list.filter((s) => s.gender === 'F').length,
    grades, ungraded, scoreMean: scores.length ? Math.round((scores.reduce((x, y) => x + y, 0) / scores.length) * 10) / 10 : null,
  };
}

/** 새 반별 묶음: 지금 인원·남·여·등급 분포·성적 평균, 기초 배정 때 인원, 들어온 학생·나간 학생. */
export function byNewClass(board) {
  // 새 반 이름이 겹쳐도 섞이지 않게 반 순번으로 가른다.
  return board.classes.map((name, idx) => {
    const members = board.students.filter((s) => s.nowIdx === idx);
    const baseMembers = board.hasBase ? board.students.filter((s) => s.baseIdx === idx) : [];
    return {
      name, idx, ...count(members), members,
      baseTotal: board.hasBase ? baseMembers.length : null,
      movedIn: members.filter((s) => s.moved),
      movedOut: baseMembers.filter((s) => s.nowIdx !== idx),
    };
  });
}

/** 등급 자료가 하나라도 있는가 */
export const hasGrades = (board) => board.students.some((s) => s.grade !== null);

/** 학생 열쇠 → 그 학생이 들어 있는 관계 목록 */
export function relationsByStudent(board) {
  const out = new Map();
  for (const r of board.relations) for (const m of r.members) { if (!out.has(m.key)) out.set(m.key, []); out.get(m.key).push(r); }
  return out;
}

/** 기존 반 이름 목록(반 이름 순). */
export function oldClassesOf(board) {
  return [...new Set(board.students.map((s) => s.oldClass))].sort(byLabel);
}

/** 기초 배정과 반이 달라진 학생. */
export function movedOf(board) {
  return board.students.filter((s) => s.moved);
}

/** 앞서 본 자료와 견주어 반이 바뀐 학생의 열쇠 모음(방금 바뀐 학생 표시용). */
export function changedKeys(prev, next) {
  const out = new Set();
  if (!prev || !next) return out;
  const before = new Map(prev.students.map((s) => [s.key, s]));
  for (const s of next.students) {
    const was = before.get(s.key);
    if (was && (was.nowIdx !== s.nowIdx || was.now !== s.now)) out.add(s.key);
  }
  return out;
}

/** 이름·기존 반으로 찾기(빈 검색어면 모두). */
export function matches(student, query) {
  const q = String(query ?? '').trim();
  if (!q) return true;
  return student.name.includes(q) || `${student.oldClass} ${student.oldNo}`.includes(q);
}
