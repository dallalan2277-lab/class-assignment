// cells.mjs — 공동 편집 표의 칸 정의(한 곳). 순수 함수만 있고 Firebase·화면을 모른다.
// 학생 한 명 = 문서 하나, 칸 하나 = 필드 하나. 보안 규칙(firestore.rules)의 값 검사와 범위를 똑같이 맞춘다.
import { createDemoProject, demoGrades, demoRanks } from '../ui/state/demoData.mjs';

export const LIMITS = Object.freeze({
  classMax: 30, numberMax: 99, nameMax: 80, noteMax: 500, scoreMin: 0, scoreMax: 1000,
});

/** 칸 정의(표 왼쪽부터 순서대로). kind: int | number | text | gender | grade */
export const FIELDS = Object.freeze([
  { key: 'prevClass', label: '이전 반', kind: 'int', min: 1, max: LIMITS.classMax, hint: '1~30 사이 숫자' },
  { key: 'number', label: '번호', kind: 'int', min: 1, max: LIMITS.numberMax, hint: '1~99 사이 숫자' },
  { key: 'name', label: '이름', kind: 'text', max: LIMITS.nameMax, hint: '80자 이하' },
  { key: 'gender', label: '성별', kind: 'gender', hint: '남 또는 여' },
  { key: 'score', label: '성적', kind: 'number', min: LIMITS.scoreMin, max: LIMITS.scoreMax, hint: '0~1000 사이 숫자' },
  { key: 'grade', label: '학교생활 등급', kind: 'grade', hint: '-4 ~ +3, 아직 안 봤으면 비워 둠' },
  { key: 'note', label: '메모', kind: 'text', max: LIMITS.noteMax, hint: '500자 이하' },
  { key: 'newClass', label: '새 반', kind: 'int', min: 1, max: LIMITS.classMax, hint: '1~30 사이 숫자' },
]);

export const FIELD_KEYS = Object.freeze(FIELDS.map((f) => f.key));
export const META_KEYS = Object.freeze(['updatedBy', 'updatedAt', 'updatedField']);
export const fieldOf = (key) => FIELDS.find((f) => f.key === key) ?? null;

/**
 * 기초 반(기초 배정안의 반). 표 8칸과 따로 둔다: 담임은 못 고치고(보안 규칙), 담당자가 가져오기로만 넣는다.
 * 선택 필드라 운영 저장소의 예전 학생 문서에는 없다(없음 = null).
 */
export const BASE_FIELD = Object.freeze({ key: 'baseClass', label: '기초 반', kind: 'int', min: 1, max: LIMITS.classMax, hint: '1~30 사이 숫자' });

/**
 * 학생 표시(켬/끔). 기초 반처럼 선택 필드라 예전 학생 문서에는 없지만(없음 = 표시 없음), 담임도 고친다.
 * 동명이인은 저장하지 않고 이름으로 알아낸다(derived.duplicateNameSet).
 */
export const MARKS = Object.freeze([
  Object.freeze({ key: 'multicultural', label: '다문화' }),
  Object.freeze({ key: 'specialClass', label: '특수반' }),
]);
export const MARK_KEYS = Object.freeze(MARKS.map((m) => m.key));
/** 이름이 같은지 볼 때의 모양: 띄어쓰기·대소문자·한글 저장 방식(자모 나눔)의 차이를 없앤다. */
export const nameKey = (v) => String(v ?? '').normalize('NFC').replace(/\s+/g, '').toLowerCase();

// ── 관계(rooms/main/relations/{id}) — 보안 규칙의 모양 검사와 같게 맞춘다 ──
/**
 * 그룹 대 그룹: members 앞쪽 splitAt 명이 한 그룹, 나머지가 상대 그룹이다.
 * 서로 다른 그룹의 학생끼리만 꼭 다른 반이고, 같은 그룹 안의 학생끼리는 묶지도 떼어 놓지도 않는다.
 */
export const GROUP_SEPARATE = 'must_separate_groups';
/** couple(남친/여친)은 '되도록 다른 반'과 똑같이 계산하고, 까닭만 이름으로 드러낸다. */
export const RELATION_TYPES = Object.freeze(['must_separate', 'must_together', 'prefer_separate', 'prefer_together', 'couple', 'fixed', GROUP_SEPARATE]);
export const RELATION_LABELS = Object.freeze({
  must_separate: '꼭 다른 반', must_together: '꼭 같은 반', prefer_separate: '되도록 다른 반', prefer_together: '되도록 같은 반', fixed: '새 반 고정',
  couple: '남친/여친(되도록 다른 반)',
  [GROUP_SEPARATE]: '그룹 대 그룹 꼭 다른 반',
});
export const RELATION_LIMITS = Object.freeze({ mustMin: 2, mustMax: 6, groupMax: 6, noteMax: 200 });

/** 그룹 대 그룹 관계의 두 그룹. 나누는 자리가 틀렸으면 null. */
export function relationGroups(rel) {
  const { members, splitAt } = rel ?? {};
  if (!Array.isArray(members) || !Number.isInteger(splitAt) || splitAt < 1 || splitAt >= members.length) return null;
  return [members.slice(0, splitAt), members.slice(splitAt)];
}

/** 이 관계가 그 학생과 묶는 상대 학생들. 그룹 대 그룹은 상대 그룹만(같은 그룹 학생은 묶지 않는다). */
export function relationMates(rel, studentId) {
  const members = Array.isArray(rel?.members) ? rel.members : [];
  if (!members.includes(studentId)) return [];
  const groups = rel.type === GROUP_SEPARATE ? relationGroups(rel) : null;
  if (groups) return groups[0].includes(studentId) ? groups[1] : groups[0];
  return members.filter((m) => m !== studentId);
}

const SEPARATES = new Set(['must_separate', 'prefer_separate', 'couple', GROUP_SEPARATE]);
const GATHERS = new Set(['must_together', 'prefer_together']);

/**
 * 새 관계가 이미 있는 관계와 겹치거나 서로 반대되면 그 이유 문장, 괜찮으면 null.
 * 반대 관계는 새 관계가 묶는 모든 학생 쌍에서 찾는다(그룹 대 그룹은 서로 다른 그룹의 학생끼리만).
 * 같은 종류가 이미 있을 때: 보통 관계는 members 맨 앞 학생(관계를 넣는 학생)의 쌍만 막는다.
 * 그룹 대 그룹은 일부만 겹치면 넣을 수 있고, 새로 떼어 놓는 학생이 하나도 없을 때만 막는다.
 * @param nameOf 학생 id → 화면 이름
 */
export function relationConflict(rel, relations, nameOf) {
  const label = RELATION_LABELS[rel.type];
  const groups = rel.type === GROUP_SEPARATE ? relationGroups(rel) : null;
  const pairs = groups ? groups[0].flatMap((a) => groups[1].map((b) => [a, b]))
    : rel.members.flatMap((a, i) => rel.members.slice(i + 1).map((b) => [a, b]));
  let isNew = !groups;
  for (const [a, b] of pairs) {
    const pair = `${nameOf(a)}과(와) ${nameOf(b)}`;
    let covered = false;
    for (const r of relations ?? []) {
      if (!relationMates(r, a).includes(b)) continue;
      if (r.type === rel.type) {
        if (!groups && a === rel.members[0]) return `${pair} 사이에는 이미 '${label}' 관계가 있습니다.`;
        covered = true;
      } else if ((SEPARATES.has(rel.type) && GATHERS.has(r.type)) || (GATHERS.has(rel.type) && SEPARATES.has(r.type))) {
        return `${pair} 사이에는 이미 '${RELATION_LABELS[r.type]}' 관계가 있어 '${label}'을(를) 함께 넣을 수 없습니다. 먼저 기존 관계를 지워 주세요.`;
      }
    }
    if (!covered) isNew = true;
  }
  return isNew ? null : `고른 두 그룹은 이미 '${label}' 관계로 나뉘어 있습니다.`;
}

/**
 * 관계 한 건의 모양 검사(저장 전 화면 방어용, 보안 규칙과 같은 기준). 문제가 없으면 null, 있으면 쉬운 문장.
 * @param {{type, members, classNo?, splitAt?, note?}} rel
 */
export function relationProblem(rel) {
  if (!rel || !RELATION_TYPES.includes(rel.type)) return '관계 종류를 골라 주세요.';
  const m = rel.members;
  if (!Array.isArray(m) || m.some((x) => typeof x !== 'string' || x.length < 1 || x.length > 128)) return '학생을 다시 골라 주세요.';
  if (new Set(m).size !== m.length) return '같은 학생을 두 번 고를 수 없습니다.';
  const note = rel.note ?? '';
  if (typeof note !== 'string' || note.length > RELATION_LIMITS.noteMax) return `메모는 ${RELATION_LIMITS.noteMax}자 이하로 적어 주세요.`;
  if (rel.type !== GROUP_SEPARATE && rel.splitAt != null) return '학생을 두 그룹으로 나누는 것은 그룹 대 그룹 관계에서만 합니다.';
  if (rel.type === 'fixed') {
    if (m.length !== 1) return '새 반 고정은 학생 한 명에게만 정합니다.';
    if (!Number.isInteger(rel.classNo) || rel.classNo < 1 || rel.classNo > LIMITS.classMax) return '고정할 새 반 번호(1~30)를 골라 주세요.';
    return null;
  }
  if (rel.classNo != null) return '새 반 번호는 새 반 고정에만 적습니다.';
  if (rel.type === GROUP_SEPARATE) {
    const groups = relationGroups(rel);
    if (!groups) return '두 그룹에 학생을 한 명 이상씩 골라 주세요.';
    return groups.every((g) => g.length <= RELATION_LIMITS.groupMax) ? null : `한 그룹은 ${RELATION_LIMITS.groupMax}명까지 고를 수 있습니다.`;
  }
  if (rel.type.startsWith('prefer_') || rel.type === 'couple') return m.length === 2 ? null : '‘되도록’ 관계는 학생 두 명 사이에만 정합니다.';
  return m.length >= RELATION_LIMITS.mustMin && m.length <= RELATION_LIMITS.mustMax ? null : '‘꼭’ 관계는 학생 2~6명 사이에 정합니다.';
}

export const GENDERS = Object.freeze(['남', '여', '']);
export const GRADE_VALUES = Object.freeze([3, 2, 1, 0, -1, -2, -3, -4]);

/** 빈 학생 한 줄(칸 값만). */
export function emptyStudent() {
  return { prevClass: null, number: null, name: '', gender: '', score: null, grade: null, note: '', newClass: null };
}

const toHalfWidth = (s) => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
const normMinus = (s) => s.replace(/[−–—]/g, '-');

/**
 * 입력값 해석. raw 는 칸에 친 글자(또는 고른 값).
 * @returns {{ok:true, value:any} | {ok:false, message:string}}
 */
export function parseCell(field, raw) {
  const def = fieldOf(field);
  if (!def) return { ok: false, message: '없는 칸입니다.' };
  const text = raw == null ? '' : String(raw);
  const t = normMinus(toHalfWidth(text.trim()));

  switch (def.kind) {
    case 'int': {
      if (t === '') return { ok: true, value: null };
      const s = t.replace(/\s*(반|번)$/, '');
      if (!/^\d+$/.test(s)) return { ok: false, message: `숫자만 넣어 주세요(${def.hint}).` };
      const n = Number(s);
      if (n < def.min || n > def.max) return { ok: false, message: `${def.label}은(는) ${def.hint}로 넣어 주세요.` };
      return { ok: true, value: n };
    }
    case 'number': {
      if (t === '') return { ok: true, value: null };
      const s = t.replace(/\s*점$/, '');
      if (!/^-?\d+(\.\d+)?$/.test(s)) return { ok: false, message: `숫자만 넣어 주세요(${def.hint}).` };
      const n = Number(s);
      if (!Number.isFinite(n) || n < def.min || n > def.max) return { ok: false, message: `${def.label}은(는) ${def.hint}로 넣어 주세요.` };
      return { ok: true, value: n };
    }
    case 'text': {
      const v = field === 'note' ? text.replace(/\s+$/, '') : text.trim();
      if (v.length > def.max) return { ok: false, message: `${def.label}이(가) 너무 깁니다(${def.max}자 이하, 지금 ${v.length}자).` };
      return { ok: true, value: v };
    }
    case 'gender': {
      if (t === '') return { ok: true, value: '' };
      if (['남', '남자', 'M', 'm'].includes(t)) return { ok: true, value: '남' };
      if (['여', '여자', 'F', 'f'].includes(t)) return { ok: true, value: '여' };
      return { ok: false, message: '성별은 "남" 또는 "여"로 넣어 주세요.' };
    }
    case 'grade': {
      if (t === '' || t === '아직 안 봄') return { ok: true, value: null };
      const s = t.replace(/^\+/, '');
      if (!/^-?\d$/.test(s)) return { ok: false, message: '학교생활 등급은 -4부터 +3 사이 정수로 넣어 주세요.' };
      const n = Number(s);
      if (!GRADE_VALUES.includes(n)) return { ok: false, message: '학교생활 등급은 -4부터 +3 사이 정수로 넣어 주세요.' };
      return { ok: true, value: n === 0 ? 0 : n }; // -0 을 0 으로
    }
    default:
      return { ok: false, message: '알 수 없는 칸입니다.' };
  }
}

/** 칸 값을 화면 글자로(입력 칸에 보일 값). */
export function formatCell(field, value) {
  if (value === null || value === undefined) return '';
  if (field === 'grade') return value > 0 ? `+${value}` : String(value);
  return String(value);
}

/** 저장된 값이 규칙에 맞는가(보안 규칙과 같은 검사, 시험·방어용). */
export function isValidStudent(s) {
  if (!s || typeof s !== 'object') return false;
  for (const f of FIELDS) {
    if (!(f.key in s)) return false;
    const v = s[f.key];
    if (f.kind === 'int' && !(v === null || (Number.isInteger(v) && v >= f.min && v <= f.max))) return false;
    if (f.kind === 'number' && !(v === null || (typeof v === 'number' && Number.isFinite(v) && v >= f.min && v <= f.max))) return false;
    if (f.kind === 'text' && !(typeof v === 'string' && v.length <= f.max)) return false;
    if (f.kind === 'gender' && !GENDERS.includes(v)) return false;
    if (f.kind === 'grade' && !(v === null || GRADE_VALUES.includes(v))) return false;
  }
  const b = s[BASE_FIELD.key];
  if (!(b === undefined || b === null || (Number.isInteger(b) && b >= BASE_FIELD.min && b <= BASE_FIELD.max))) return false;
  return MARK_KEYS.every((k) => s[k] === undefined || typeof s[k] === 'boolean');
}

const nullLast = (a, b, direction = 1) => (a == null && b == null ? 0 : a == null ? 1 : b == null ? -1 : (a - b) * direction);

/** 정렬: 이전 반 → 번호 → 이름 → id (빈 값은 뒤로). */
export function compareStudents(a, b) {
  return nullLast(a.prevClass, b.prevClass)
    || nullLast(a.number, b.number)
    || String(a.name ?? '').localeCompare(String(b.name ?? ''), 'ko')
    || String(a.id ?? '').localeCompare(String(b.id ?? ''));
}
export const sortStudents = (list) => list.slice().sort(compareStudents);

/** 새 반 안에서만 쓰는 표시 순서. 빈 값은 양방향 모두 마지막에 둔다. */
export function planComparator(order, scoreKind) {
  if (order === 'name') return (a, b) => (a.name || '').localeCompare(b.name || '', 'ko') || compareStudents(a, b);
  if (order === 'score') {
    const direction = scoreKind === 'rank' ? 1 : -1;
    return (a, b) => nullLast(a.score, b.score, direction) || compareStudents(a, b);
  }
  if (order === 'gradeHigh' || order === 'gradeLow') {
    const direction = order === 'gradeHigh' ? -1 : 1;
    return (a, b) => nullLast(a.grade, b.grade, direction) || compareStudents(a, b);
  }
  return compareStudents;
}

/** 이전 반별로 묶기(정렬된 순서 유지). 반이 비어 있는 학생은 key null 묶음. */
export function groupByPrevClass(sorted) {
  const groups = [];
  for (const s of sorted) {
    const key = s.prevClass ?? null;
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) { g = { key, students: [] }; groups.push(g); }
    g.students.push(s);
  }
  return groups;
}

/**
 * 연습용 가상 명단. 학교생활 등급까지 채우고 기초 반·새 반 배정은 demoSheet에서 한다.
 * 이름 뒤에 "(가상)"을 붙여 한눈에 가상임을 알 수 있게 한다. 136명(남 67·여 69), 5개 반.
 */
export function demoStudents(seed = 20261216) {
  const project = createDemoProject(seed);
  const grades = demoGrades(project, seed);
  const ranks = demoRanks(project.students.length, seed);
  return project.students.map((s, i) => ({
    ...emptyStudent(),
    prevClass: Number(String(s.currentClassId).replace(/\D/g, '')) || null,
    number: s.currentNumber ?? null,
    name: `${s.name}(가상)`,
    gender: s.gender === 'M' ? '남' : s.gender === 'F' ? '여' : '',
    grade: grades.get(s.studentId),
    score: ranks[i],
  }));
}

/**
 * 자동 보정·편성 연습용 표. 등급이 있는 가상 학생 136명에게 기초 반과 새 반을 배정하고 관계를 추가한다.
 * - 기초 반: 남·여를 따로 석차순으로 줄 세워 지그재그(1→5반, 5→1반 …)로 나눈 가상 배정
 *   (5반, 28·27·27·27·27명, 남녀와 반 평균 석차가 고르게). 실제 학교의 기초 배정처럼 석차가 고른 출발점이다.
 * - 관계: 일부러 기초 반과 어긋나게 두어 '새 반 보기'에서 고칠 문제가 보이게 한다
 *   (꼭 다른 반 1건이 같은 반, 꼭 같은 반 1건이 갈라짐, 되도록 다른 반 1건이 같은 반, 지켜진 꼭 같은 반 1건, 새 반 고정 1건).
 * 관계 members 는 students 배열의 자리 번호(memberIdx)로 준다 — 문서 id 는 저장할 때 정해진다.
 * @returns {{ students: object[], relations: {type, memberIdx:number[], classNo?, note}[], classCount:number }}
 */
export function demoSheet(seed = 20261216) {
  const students = demoStudents(seed);
  const k = new Set(students.map((s) => s.prevClass)).size;
  const rank = (s) => (typeof s.score === 'number' ? s.score : Infinity);
  const order = students.map((s, i) => i).sort((a, b) => rank(students[a]) - rank(students[b]) || compareStudents(students[a], students[b]));
  // 지그재그: 짝수 바퀴는 k→1반, 홀수 바퀴는 1→k반(남는 한 명이 1반으로 가도록 이 방향).
  const zigzag = (t) => (Math.floor(t / k) % 2 ? t % k : k - 1 - (t % k));
  let turn = 0;
  for (const g of ['남', '여']) {
    for (const i of order) {
      if (students[i].gender !== g) continue;
      students[i].baseClass = zigzag(turn) + 1;
      students[i].newClass = students[i].baseClass;
      turn += 1;
    }
  }
  for (const s of students) if (s.baseClass === undefined) { s.baseClass = zigzag(turn) + 1; s.newClass = s.baseClass; turn += 1; }
  const idx = students.map((_, i) => i);
  // 지그재그 끝자리(남는 학생) 때문에 남는 반 평균 차이를 같은 성별끼리 맞바꿔 줄인다(반 인원·남녀 수는 그대로).
  const scored = idx.filter((i) => typeof students[i].score === 'number');
  const mean = scored.reduce((sum, i) => sum + students[i].score, 0) / (scored.length || 1);
  const dev = Array(k).fill(0); // 반마다 Σ(석차 - 전체 평균). 모두 0이면 반 평균이 같다.
  for (const i of scored) dev[students[i].baseClass - 1] += students[i].score - mean;
  for (;;) {
    let best = null;
    for (const a of scored) for (const b of scored) {
      const A = students[a], B = students[b];
      if (a >= b || A.gender !== B.gender || A.baseClass === B.baseClass) continue;
      const ca = A.baseClass - 1, cb = B.baseClass - 1, d = B.score - A.score;
      const gain = dev[ca] ** 2 + dev[cb] ** 2 - (dev[ca] + d) ** 2 - (dev[cb] - d) ** 2;
      if (gain > (best?.gain ?? 1e-9)) best = { a, b, ca, cb, d, gain };
    }
    if (!best) break;
    dev[best.ca] += best.d; dev[best.cb] -= best.d;
    students[best.a].baseClass = best.cb + 1; students[best.b].baseClass = best.ca + 1;
  }
  for (const s of students) s.newClass = s.baseClass;
  const find = (pred, skip = []) => {
    for (const a of idx) for (const b of idx) if (a < b && !skip.includes(a) && !skip.includes(b) && pred(students[a], students[b])) return [a, b];
    return null;
  };
  const used = [];
  const pick = (pred) => { const p = find(pred, used); if (p) used.push(...p); return p; };
  const note = '연습용 예시(가상)';
  const relations = [];
  const add = (type, memberIdx, extra = {}) => { if (memberIdx) relations.push({ type, memberIdx, note, ...extra }); };
  add('must_separate', pick((a, b) => a.baseClass === b.baseClass && a.prevClass !== b.prevClass && a.number > 3 && b.number > 3));
  add('must_together', pick((a, b) => a.baseClass !== b.baseClass && a.gender === b.gender && a.prevClass === b.prevClass && a.number > 5));
  add('must_together', pick((a, b) => a.baseClass === b.baseClass && a.prevClass !== b.prevClass && a.number > 8));
  add('prefer_separate', pick((a, b) => a.baseClass === b.baseClass && a.prevClass === b.prevClass && a.number > 10));
  const fixed = idx.find((i) => !used.includes(i) && students[i].number === 15);
  if (fixed !== undefined) { used.push(fixed); add('fixed', [fixed], { classNo: students[fixed].baseClass }); }
  return { students, relations, classCount: k };
}
