// roster.mjs — 학생 명단 가져오기 (엑셀·CSV·붙여넣기 → Project.students / currentClasses)
// - 머리글 자동 맞춤(이름·성별·학년·반·번호·제외·학번) + 교사가 직접 고르는 수동 맞춤(mapping)
// - 학생마다 내부 고유 ID(studentId)를 만든다(이름·학번을 ID 로 쓰지 않음 — 동명이인·개인정보 보호)
// - 점검: 동명이인(경고), 같은 반·번호 중복(오류), 빈 칸(오류), 성별 값 이상(오류), 번호 이상(오류), 제외 학생(안내)
// 순수 ESM. 명단 내용은 메모리에서만 다루고 어디에도 보내지 않는다.
import { readTable, normalizeHeader, findHeaderRow, dataRowsAfter } from './tableParser.mjs';
import { validateProject } from '../schema/schema.mjs';

export const ROSTER_FIELDS = Object.freeze(['name', 'gender', 'grade', 'classNo', 'number', 'excluded', 'studentNo']);
export const ROSTER_REQUIRED_FIELDS = Object.freeze(['name', 'gender', 'classNo', 'number']);
export const ROSTER_FIELD_LABELS = Object.freeze({
  name: '이름', gender: '성별', grade: '학년', classNo: '반', number: '번호', excluded: '제외(전출 등)', studentNo: '학번',
});

/** 머리글 동의어(정리한 뒤 비교: 공백·괄호 제거, 소문자). */
export const ROSTER_HEADER_SYNONYMS = Object.freeze({
  name: ['이름', '성명', '학생이름', '학생명', '학생성명', 'name', 'studentname'],
  gender: ['성별', '남녀', '남여', 'gender', 'sex'],
  grade: ['학년', 'grade', 'year'],
  classNo: ['반', '학급', '현재반', '현재학급', 'class', 'classno', 'homeroom'],
  number: ['번호', '번', '출석번호', '현재번호', '학생번호', 'no', 'number', 'num', 'seat'],
  excluded: ['제외', '배정제외', '편성제외', '제외여부', '전출', '전출여부', '전출예정', 'excluded', 'exclude'],
  studentNo: ['학번', 'studentno', 'studentid', '학생id'],
});

const SYNONYM_INDEX = (() => {
  const m = new Map();
  for (const [field, list] of Object.entries(ROSTER_HEADER_SYNONYMS)) for (const s of list) m.set(normalizeHeader(s), field);
  return m;
})();

export const ROSTER_ISSUES = Object.freeze({
  MAPPING_INCOMPLETE: '꼭 필요한 열(이름·성별·반·번호)을 찾지 못했습니다. 어느 열인지 직접 골라 주세요.',
  MAPPING_INVALID: '열 맞춤이 올바르지 않습니다(없는 열이거나 같은 열을 두 번 골랐습니다).',
  MISSING_FIELD: '빈 칸이 있습니다.',
  INVALID_GENDER: '성별은 남/여(M/F)로 적어 주세요.',
  INVALID_CLASS: '반 값을 읽지 못했습니다(예: 3 또는 3반).',
  INVALID_NUMBER: '번호는 1 이상의 정수여야 합니다.',
  INVALID_EXCLUDED: '제외 칸 값을 읽지 못했습니다(제외면 O·예·Y, 아니면 비워 두기).',
  DUPLICATE_SEAT: '같은 반·같은 번호 학생이 두 명 이상입니다.',
  DUPLICATE_STUDENT_NO: '같은 학번이 두 번 나옵니다.',
  HOMONYM: '같은 이름 학생이 있습니다(동명이인). 이름만으로 구분하지 않도록 반·번호를 꼭 확인해 주세요.',
  MIXED_GRADES: '여러 학년이 섞여 있습니다.',
  EXCLUDED: '배정에서 빠지는 학생입니다(전출 등).',
  ID_COLLISION: '프로그램이 학생을 구분하려고 붙이는 번호가 겹쳤습니다. 명단을 다시 읽어 주세요.',
});

const issue = (code, level, extra = {}) => ({ code, level, message: ROSTER_ISSUES[code], ...extra });

/** 머리글 한 칸이 어떤 항목인지(모르면 null). */
export function matchRosterHeader(cell) {
  return SYNONYM_INDEX.get(normalizeHeader(cell)) ?? null;
}

/**
 * 머리글 줄로 자동 맞춤 제안. 같은 항목이 두 열이면 앞의 열만 쓰고 나머지는 ambiguous 로 알린다.
 * @param {string[]} headerRow
 * @returns {{mapping:Object<string,number>, missingRequired:string[], unmatchedColumns:number[], ambiguous:Array}}
 */
export function suggestRosterMapping(headerRow) {
  const mapping = {};
  const ambiguous = [];
  const unmatchedColumns = [];
  headerRow.forEach((cell, i) => {
    const f = matchRosterHeader(cell);
    if (!f) { if (String(cell ?? '').trim() !== '') unmatchedColumns.push(i); return; }
    if (mapping[f] === undefined) mapping[f] = i;
    else ambiguous.push({ field: f, columns: [mapping[f], i] });
  });
  return { mapping, missingRequired: ROSTER_REQUIRED_FIELDS.filter((f) => mapping[f] === undefined), unmatchedColumns, ambiguous };
}

/** 수동 맞춤 정리: 값은 열 번호(0부터) 또는 머리글 글자. 잘못되면 null. */
export function resolveMapping(mapping, headerRow) {
  const out = {};
  const used = new Set();
  for (const [field, v] of Object.entries(mapping ?? {})) {
    if (v === null || v === undefined || v === '') continue;
    if (!ROSTER_FIELDS.includes(field) && !field.startsWith('subject:')) return null;
    let idx = v;
    if (typeof v === 'string') idx = headerRow.findIndex((h) => normalizeHeader(h) === normalizeHeader(v));
    if (!Number.isInteger(idx) || idx < 0 || idx >= headerRow.length || used.has(idx)) return null;
    used.add(idx);
    out[field] = idx;
  }
  return out;
}

const MALE = new Set(['남', '남자', '남학생', '남성', 'm', 'male', 'boy', '男']);
const FEMALE = new Set(['여', '여자', '여학생', '여성', 'f', 'female', 'girl', '女']);
/** 성별 글자 → 'M' | 'F' | null. */
export function normalizeGender(v) {
  const t = String(v ?? '').trim().toLowerCase();
  if (MALE.has(t)) return 'M';
  if (FEMALE.has(t)) return 'F';
  return null;
}

/** '3', '3반', '03', '1-3', '1학년 3반' → 3. 못 읽으면 null. */
export function parseClassNumber(v) {
  const t = String(v ?? '').trim();
  if (!t) return null;
  let m = t.match(/(\d+)\s*반/);
  if (!m) m = t.match(/^\d+\s*[-.]\s*(\d+)$/);
  if (!m) m = t.match(/^(\d+)$/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** '5', '5번', '05' → 5. 못 읽으면 null. */
export function parsePositiveInt(v) {
  const t = String(v ?? '').trim().replace(/번$/, '').trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const EXCLUDED_YES = new Set(['o', '○', '◯', 'v', '✓', '✔', 'y', 'yes', '예', '네', '1', 'true', '제외', '전출', '전출예정', '배정제외']);
const EXCLUDED_NO = new Set(['', 'x', '×', 'n', 'no', '아니오', '아니요', '0', 'false', '-']);
/** 제외 칸 → true | false | null(못 읽음). */
export function parseExcluded(v) {
  const t = String(v ?? '').trim().toLowerCase();
  if (EXCLUDED_YES.has(t)) return true;
  if (EXCLUDED_NO.has(t)) return false;
  return null;
}

/** 반 번호 → 현재 학급 ID / 이름 (기본: C3 / '3반'). */
export const defaultClassIdOf = (n) => `C${n}`;
export const defaultClassLabelOf = (n, grade) => (grade ? `${grade}학년 ${n}반` : `${n}반`);

/**
 * 명단 가져오기.
 * @param {string|Uint8Array|ArrayBuffer|string[][]} input 붙여넣은 글·파일 바이트·이미 읽은 2차원 배열
 * @param {object} [o]
 * @param {object} [o.mapping] 수동 맞춤 { name: 0 | '성명', ... } (없으면 자동)
 * @param {number} [o.headerRowIndex] 머리글 줄 위치(없으면 자동)
 * @param {object} [o.XLSX] SheetJS(엑셀 파일일 때만)
 * @param {(seq:number)=>string} [o.idFactory] 내부 ID 만들기(기본 stu-0001 …, 줄 순서)
 * @param {Iterable<string>} [o.reservedIds] 이미 쓰는 ID(겹치면 건너뜀)
 * @returns {{ok:boolean, students:Array, currentClasses:Array, issues:Array, mapping:object, headerRowIndex:number, summary:object, studentNoById:object}}
 */
export function importRoster(input, {
  mapping = null, headerRowIndex = null, XLSX = null, sheetName = null,
  idFactory = (seq) => `stu-${String(seq).padStart(4, '0')}`, reservedIds = [],
  classIdOf = defaultClassIdOf, classLabelOf = defaultClassLabelOf,
} = {}) {
  const table = Array.isArray(input) ? { ok: true, rows: input.map((r) => r.map((c) => String(c ?? ''))) } : readTable(input, { XLSX, sheetName });
  const empty = (extra) => ({ ok: false, students: [], currentClasses: [], mapping: {}, headerRowIndex: -1, summary: { rows: 0, students: 0, active: 0, excluded: 0, errors: 1, warnings: 0 }, studentNoById: {}, ...extra });
  if (!table.ok) return empty({ issues: [{ code: table.code, level: 'error', message: table.message }] });
  const rows = table.rows;
  const hdr = headerRowIndex ?? findHeaderRow(rows, (c) => matchRosterHeader(c) !== null).index;
  const headerRow = rows[hdr] ?? [];
  const map = mapping ? resolveMapping(mapping, headerRow) : suggestRosterMapping(headerRow).mapping;
  if (!map) return empty({ headerRowIndex: hdr, issues: [issue('MAPPING_INVALID', 'error')] });
  const missing = ROSTER_REQUIRED_FIELDS.filter((f) => map[f] === undefined);
  if (missing.length) {
    return empty({ headerRowIndex: hdr, mapping: map, issues: [issue('MAPPING_INCOMPLETE', 'error', { fields: missing, headerRow: [...headerRow] })] });
  }

  const issues = [];
  const reserved = new Set(reservedIds);
  const usedIds = new Set();
  let seq = 0;
  const nextId = () => {
    for (let guard = 0; guard < 1e6; guard++) {
      const id = idFactory(++seq);
      if (!reserved.has(id) && !usedIds.has(id)) { usedIds.add(id); return id; }
    }
    return null;
  };
  const cell = (r, f) => (map[f] === undefined ? '' : String(r.cells[map[f]] ?? '').trim());
  const students = [];
  const classMap = new Map(); // classNo -> {currentClassId,label}
  const grades = new Set();
  const studentNoById = {};
  const studentNoSeen = new Map();
  for (const r of dataRowsAfter(rows, hdr, table.rowNumbers)) {
    const name = cell(r, 'name').replace(/\s+/g, ' ');
    const genderRaw = cell(r, 'gender');
    const classRaw = cell(r, 'classNo');
    const numberRaw = cell(r, 'number');
    const gradeRaw = cell(r, 'grade');
    const at = { rowNumber: r.rowNumber };
    const missingF = [];
    if (!name) missingF.push('name');
    if (!genderRaw) missingF.push('gender');
    if (!classRaw) missingF.push('classNo');
    if (!numberRaw) missingF.push('number');
    if (missingF.length) { issues.push(issue('MISSING_FIELD', 'error', { ...at, fields: missingF })); continue; }
    const gender = normalizeGender(genderRaw);
    const classNo = parseClassNumber(classRaw);
    const number = parsePositiveInt(numberRaw);
    let bad = false;
    if (!gender) { issues.push(issue('INVALID_GENDER', 'error', { ...at, value: genderRaw })); bad = true; }
    if (!classNo) { issues.push(issue('INVALID_CLASS', 'error', { ...at, value: classRaw })); bad = true; }
    if (!number) { issues.push(issue('INVALID_NUMBER', 'error', { ...at, value: numberRaw })); bad = true; }
    let excluded = false;
    if (map.excluded !== undefined) {
      const ex = parseExcluded(cell(r, 'excluded'));
      if (ex === null) { issues.push(issue('INVALID_EXCLUDED', 'error', { ...at, value: cell(r, 'excluded') })); bad = true; } else excluded = ex;
    }
    if (bad) continue;
    if (gradeRaw) grades.add(parsePositiveInt(gradeRaw.replace(/학년$/, '')) ?? gradeRaw);
    if (!classMap.has(classNo)) classMap.set(classNo, { currentClassId: classIdOf(classNo), label: classLabelOf(classNo, gradeRaw ? (parsePositiveInt(gradeRaw.replace(/학년$/, '')) ?? null) : null) });
    const studentId = nextId();
    if (!studentId) { issues.push(issue('ID_COLLISION', 'error', at)); continue; }
    const s = { studentId, currentClassId: classIdOf(classNo), currentNumber: number, name, gender, score: null };
    if (excluded) { s.excluded = true; issues.push(issue('EXCLUDED', 'info', { ...at, studentId })); }
    const sn = cell(r, 'studentNo');
    if (sn) {
      if (studentNoSeen.has(sn)) issues.push(issue('DUPLICATE_STUDENT_NO', 'error', { rowNumbers: [studentNoSeen.get(sn), r.rowNumber] }));
      else { studentNoSeen.set(sn, r.rowNumber); studentNoById[studentId] = sn; }
    }
    s._row = r.rowNumber;
    students.push(s);
  }

  // 같은 반·번호(제외 학생 빼고)
  const seats = new Map();
  for (const s of students) {
    if (s.excluded) continue;
    const k = `${s.currentClassId}#${s.currentNumber}`;
    (seats.get(k) ?? seats.set(k, []).get(k)).push(s._row);
  }
  for (const [k, rowsAt] of seats) if (rowsAt.length > 1) issues.push(issue('DUPLICATE_SEAT', 'error', { seat: k, rowNumbers: rowsAt }));
  // 동명이인(제외 학생 빼고) — 막지는 않고 알린다
  const byName = new Map();
  for (const s of students) if (!s.excluded) (byName.get(s.name) ?? byName.set(s.name, []).get(s.name)).push(s);
  for (const [name, list] of byName) {
    if (list.length > 1) issues.push(issue('HOMONYM', 'warning', { name, rowNumbers: list.map((s) => s._row), studentIds: list.map((s) => s.studentId) }));
  }
  if (grades.size > 1) issues.push(issue('MIXED_GRADES', 'warning', { grades: [...grades].map(String) }));
  for (const s of students) delete s._row;

  const currentClasses = [...classMap.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  const errors = issues.filter((i) => i.level === 'error').length;
  const excludedCount = students.filter((s) => s.excluded).length;
  return {
    ok: errors === 0 && students.length > 0,
    students, currentClasses, issues, mapping: map, headerRowIndex: hdr, studentNoById,
    summary: {
      rows: Math.max(rows.length - hdr - 1, 0), students: students.length, active: students.length - excludedCount, excluded: excludedCount,
      male: students.filter((s) => !s.excluded && s.gender === 'M').length, female: students.filter((s) => !s.excluded && s.gender === 'F').length,
      errors, warnings: issues.filter((i) => i.level === 'warning').length,
    },
  };
}

/**
 * 가져온 명단으로 Project 뼈대 만들기(학급 설정은 교사가 화면에서 고친다). 결과는 validateProject 로 검사해 돌려준다.
 * @returns {{ok:boolean, project:object, errors:Array}}
 */
export function buildProjectFromRoster(roster, { projectId, rosterVersion = 'r1', rubricVersion = 'v1', targetClassIds, academicSettings } = {}) {
  const project = {
    kind: 'Project', formatVersion: 1, projectId, rosterVersion, rubricVersion,
    currentClasses: roster.currentClasses.map((c) => ({ ...c })),
    targetClassSettings: { classIds: [...(targetClassIds ?? [])] },
    students: roster.students.map((s) => ({ ...s })),
    fixedAssignments: [],
    optionalRuleSlots: [],
  };
  if (academicSettings) project.academicSettings = { ...academicSettings, subjects: [...(academicSettings.subjects ?? [])] };
  const errors = validateProject(project);
  return { ok: errors.length === 0, project, errors };
}
