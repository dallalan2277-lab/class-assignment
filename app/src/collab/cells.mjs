// cells.mjs — 공동 편집 표의 칸 정의(한 곳). 순수 함수만 있고 Firebase·화면을 모른다.
// 학생 한 명 = 문서 하나, 칸 하나 = 필드 하나. 보안 규칙(firestore.rules)의 값 검사와 범위를 똑같이 맞춘다.
import { createDemoProject } from '../ui/state/demoData.mjs';

export const LIMITS = Object.freeze({
  classMax: 30, numberMax: 99, nameMax: 40, noteMax: 500, scoreMin: 0, scoreMax: 1000,
});

/** 칸 정의(표 왼쪽부터 순서대로). kind: int | number | text | gender | grade */
export const FIELDS = Object.freeze([
  { key: 'prevClass', label: '이전 반', kind: 'int', min: 1, max: LIMITS.classMax, hint: '1~30 사이 숫자' },
  { key: 'number', label: '번호', kind: 'int', min: 1, max: LIMITS.numberMax, hint: '1~99 사이 숫자' },
  { key: 'name', label: '이름', kind: 'text', max: LIMITS.nameMax, hint: '40자 이하' },
  { key: 'gender', label: '성별', kind: 'gender', hint: '남 또는 여' },
  { key: 'score', label: '성적', kind: 'number', min: LIMITS.scoreMin, max: LIMITS.scoreMax, hint: '0~1000 사이 숫자' },
  { key: 'grade', label: '학교생활 등급', kind: 'grade', hint: '-3 ~ +3, 아직 안 봤으면 비워 둠' },
  { key: 'note', label: '메모', kind: 'text', max: LIMITS.noteMax, hint: '500자 이하' },
  { key: 'newClass', label: '새 반', kind: 'int', min: 1, max: LIMITS.classMax, hint: '1~30 사이 숫자' },
]);

export const FIELD_KEYS = Object.freeze(FIELDS.map((f) => f.key));
export const META_KEYS = Object.freeze(['updatedBy', 'updatedAt', 'updatedField']);
export const fieldOf = (key) => FIELDS.find((f) => f.key === key) ?? null;

export const GENDERS = Object.freeze(['남', '여', '']);
export const GRADE_VALUES = Object.freeze([3, 2, 1, 0, -1, -2, -3]);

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
      if (!/^-?\d$/.test(s)) return { ok: false, message: '학교생활 등급은 -3부터 +3 사이 정수로 넣어 주세요.' };
      const n = Number(s);
      if (n < -3 || n > 3) return { ok: false, message: '학교생활 등급은 -3부터 +3 사이 정수로 넣어 주세요.' };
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
    if (f.kind === 'grade' && !(v === null || (Number.isInteger(v) && v >= -3 && v <= 3))) return false;
  }
  return true;
}

const nullLast = (a, b) => (a == null && b == null ? 0 : a == null ? 1 : b == null ? -1 : a - b);

/** 정렬: 이전 반 → 번호 → 이름 → id (빈 값은 뒤로). */
export function compareStudents(a, b) {
  return nullLast(a.prevClass, b.prevClass)
    || nullLast(a.number, b.number)
    || String(a.name ?? '').localeCompare(String(b.name ?? ''), 'ko')
    || String(a.id ?? '').localeCompare(String(b.id ?? ''));
}
export const sortStudents = (list) => list.slice().sort(compareStudents);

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
 * 연습용 가상 명단(합성 자료). 기존 생성기 createDemoProject 를 다시 쓴다.
 * 이름 뒤에 "(가상)"을 붙여 한눈에 가상임을 알 수 있게 한다. 136명(남 67·여 69), 5개 반.
 */
export function demoStudents(seed = 20261216) {
  const project = createDemoProject(seed);
  return project.students.map((s) => ({
    ...emptyStudent(),
    prevClass: Number(String(s.currentClassId).replace(/\D/g, '')) || null,
    number: s.currentNumber ?? null,
    name: `${s.name}(가상)`,
    gender: s.gender === 'M' ? '남' : s.gender === 'F' ? '여' : '',
  }));
}
