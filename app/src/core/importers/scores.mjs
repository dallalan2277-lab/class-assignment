// scores.mjs — 성적표 따로 가져오기 (명단과 다른 파일·다른 순서여도 됨)
// - 학생 찾기: 학생ID(또는 학번) → 반·번호(+이름 확인) → 이름만(그 이름이 한 명일 때만). 줄 순서는 상관없음.
// - 과목 고르기: 머리글 중 신원 열(이름·반·번호 등)이 아닌 열을 과목 후보로 보여 주고 교사가 고른다.
// - 방향: higher_better(원점수, 높을수록 좋음) / lower_better(석차·등수, 낮을수록 좋음).
// - 유효 성적: 고른 과목 중 값이 있는 과목 수 ≥ minSubjects 이면 있는 과목의 평균(mean_of_available), 아니면 null.
//   빈 칸·'-'·'결시' 등 누락 값은 절대 0점으로 바꾸지 않는다(null).
// 순수 ESM. 성적은 메모리에서만 다루고 어디에도 보내지 않는다.
import { readTable, normalizeHeader, findHeaderRow, dataRowsAfter } from './tableParser.mjs';
import { ROSTER_HEADER_SYNONYMS, parseClassNumber, parsePositiveInt, defaultClassIdOf } from './roster.mjs';
import { ACADEMIC_DIRECTIONS, DEFAULT_ACADEMIC_SETTINGS } from '../schema/schema.mjs';

export const SCORE_ID_FIELDS = Object.freeze(['studentId', 'studentNo', 'name', 'classNo', 'number']);
const ID_SYNONYMS = Object.freeze({
  studentId: ['학생id', '내부id', 'studentid', 'id'],
  studentNo: ['학번', 'studentno'],
  name: ROSTER_HEADER_SYNONYMS.name,
  classNo: ROSTER_HEADER_SYNONYMS.classNo,
  number: ROSTER_HEADER_SYNONYMS.number,
});
/** 과목이 아닌 것이 분명한 머리글(과목 후보에서 뺀다). */
const NON_SUBJECT = new Set(['학년', '성별', '남녀', '비고', '합계', '총점', '평균', '석차', '등수', '순위', '전체석차', '반석차', 'grade', 'gender', 'total', 'sum', 'average', 'avg', 'rank', 'note', '제외', '전출'].map(normalizeHeader));

const ID_INDEX = (() => {
  const m = new Map();
  for (const [f, list] of Object.entries(ID_SYNONYMS)) for (const s of list) if (!m.has(normalizeHeader(s))) m.set(normalizeHeader(s), f);
  return m;
})();

/** 누락으로 보는 값(0점 아님). */
export const MISSING_SCORE_TOKENS = Object.freeze(['', '-', '–', '—', '결시', '결석', '미응시', '미입력', '없음', '해당없음', 'n/a', 'na', 'null', '.']);

export const SCORE_ISSUES = Object.freeze({
  MAPPING_INCOMPLETE: '학생을 찾을 열이 없습니다. 학생ID·학번 또는 반·번호(또는 이름) 열을 골라 주세요.',
  MAPPING_INVALID: '열 맞춤이 올바르지 않습니다.',
  NO_SUBJECTS: '반영할 과목을 하나 이상 골라 주세요.',
  MISSING_SUBJECT: '고른 과목이 성적표에 없습니다.',
  INVALID_DIRECTION: '성적 방향은 원점수(높을수록 좋음) 또는 석차(낮을수록 좋음)입니다.',
  INVALID_MIN_SUBJECTS: '유효 과목 수는 1 이상, 고른 과목 수 이하여야 합니다.',
  INVALID_SCORE: '숫자가 아닌 성적 값이 있습니다(이 칸은 반영하지 않음).',
  INVALID_RANK: '석차는 1 이상의 숫자여야 합니다(이 칸은 반영하지 않음).',
  UNMATCHED_ROW: '명단에서 이 학생을 찾지 못했습니다(반영하지 않음).',
  AMBIGUOUS_NAME: '같은 이름 학생이 여러 명이라 이름만으로는 찾을 수 없습니다. 반·번호 열을 넣어 주세요.',
  SEAT_NAME_MISMATCH: '반·번호는 맞는데 이름이 다릅니다(반영하지 않음). 성적표를 확인해 주세요.',
  DUPLICATE_ROW: '같은 학생의 성적 줄이 두 번 나옵니다(두 번째 줄은 반영하지 않음).',
  EXCLUDED_STUDENT_ROW: '배정에서 빠지는 학생(전출 등)의 성적이라 반영하지 않습니다.',
  STUDENT_WITHOUT_SCORES: '성적표에 없는 학생입니다(성적 없음으로 처리, 0점 아님).',
  BELOW_MIN_SUBJECTS: '유효 과목 수가 모자라 성적을 반영하지 않습니다(성적 없음으로 처리).',
});
const issue = (code, level, extra = {}) => ({ code, level, message: SCORE_ISSUES[code], ...extra });

/**
 * 머리글로 신원 열과 과목 후보 열을 나눈다.
 * @param {string[]} headerRow
 * @param {Array<{cells:string[]}>} [dataRows] 있으면 숫자 칸이 하나도 없는 열은 과목 후보에서 뺀다
 */
export function suggestScoreMapping(headerRow, dataRows = []) {
  const mapping = {};
  const subjectColumns = [];
  headerRow.forEach((h, i) => {
    const key = normalizeHeader(h);
    if (!key) return;
    const f = ID_INDEX.get(key);
    if (f) { if (mapping[f] === undefined) mapping[f] = i; return; }
    if (NON_SUBJECT.has(key)) return;
    if (dataRows.length && !dataRows.some((r) => parseScoreCell(r.cells[i]).kind === 'value')) return;
    subjectColumns.push({ index: i, subject: String(h).trim() });
  });
  return { mapping, subjectColumns };
}

/** 성적 칸 하나 읽기: {kind:'value', value} | {kind:'missing'} | {kind:'invalid', raw}. */
export function parseScoreCell(raw) {
  const t = String(raw ?? '').trim();
  if (MISSING_SCORE_TOKENS.includes(t.toLowerCase())) return { kind: 'missing' };
  const cleaned = t.replace(/(점|등|위)$/, '').replace(/,/g, '').trim();
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(cleaned)) return { kind: 'invalid', raw: t };
  const v = Number(cleaned);
  return Number.isFinite(v) ? { kind: 'value', value: v } : { kind: 'invalid', raw: t };
}

/** 있는 과목 값 평균(유효 과목 수 미달이면 null). W1 검증기 computeAcademic 과 같은 규칙: count ≥ minSubjects && count > 0. */
export function meanOfAvailable(scores, subjects, minSubjects) {
  const vals = subjects.map((s) => scores?.[s]).filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (vals.length === 0 || vals.length < minSubjects) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

/**
 * 성적표 가져오기.
 * @param {string|Uint8Array|ArrayBuffer|string[][]} input
 * @param {object} o
 * @param {Array} o.students 명단(Project.students). 제외 학생은 자동으로 뺀다.
 * @param {Array} [o.currentClasses] 반 글자('3반')를 학급 ID 로 바꿀 때 사용
 * @param {string[]} [o.subjects] 반영할 과목(머리글 글자). 없으면 과목 후보 전부
 * @param {'higher_better'|'lower_better'} [o.direction]
 * @param {number} [o.minSubjects] 기본 min(3, 과목 수)
 * @param {object} [o.mapping] 신원 열 수동 맞춤 { classNo: '반', number: 2, ... }
 * @param {object} [o.studentNoById] 명단 가져오기에서 받은 학번 표(학번으로 찾을 때)
 */
export function importScores(input, {
  students, currentClasses = [], subjects = null, direction = DEFAULT_ACADEMIC_SETTINGS.direction, minSubjects = null,
  mapping = null, headerRowIndex = null, studentNoById = {}, XLSX = null, sheetName = null, classIdOf = defaultClassIdOf,
} = {}) {
  const base = { ok: false, students: [], academicSettings: null, issues: [], subjectCandidates: [], summary: {} };
  if (!ACADEMIC_DIRECTIONS.includes(direction)) return { ...base, issues: [issue('INVALID_DIRECTION', 'error')] };
  const table = Array.isArray(input) ? { ok: true, rows: input.map((r) => r.map((c) => String(c ?? ''))) } : readTable(input, { XLSX, sheetName });
  if (!table.ok) return { ...base, issues: [{ code: table.code, level: 'error', message: table.message }] };
  const rows = table.rows;
  const hdr = headerRowIndex ?? findHeaderRow(rows, (c) => ID_INDEX.has(normalizeHeader(c))).index;
  const headerRow = rows[hdr] ?? [];
  const dataRows = dataRowsAfter(rows, hdr, table.rowNumbers);
  const suggestion = suggestScoreMapping(headerRow, dataRows);
  let map = suggestion.mapping;
  if (mapping) {
    map = {};
    const used = new Set();
    for (const [f, v] of Object.entries(mapping)) {
      if (v === null || v === undefined || v === '') continue;
      const idx = typeof v === 'string' ? headerRow.findIndex((h) => normalizeHeader(h) === normalizeHeader(v)) : v;
      if (!SCORE_ID_FIELDS.includes(f) || !Number.isInteger(idx) || idx < 0 || idx >= headerRow.length || used.has(idx)) return { ...base, issues: [issue('MAPPING_INVALID', 'error')] };
      used.add(idx); map[f] = idx;
    }
  }
  const subjectCandidates = suggestion.subjectColumns.filter((c) => !Object.values(map).includes(c.index)).map((c) => c.subject);
  const canIdentify = map.studentId !== undefined || map.studentNo !== undefined || (map.classNo !== undefined && map.number !== undefined) || map.name !== undefined;
  if (!canIdentify) return { ...base, subjectCandidates, issues: [issue('MAPPING_INCOMPLETE', 'error', { headerRow: [...headerRow] })] };

  const chosen = subjects ? [...subjects] : [...subjectCandidates];
  if (!chosen.length) return { ...base, subjectCandidates, issues: [issue('NO_SUBJECTS', 'error')] };
  const subjectCol = {};
  const missingSubjects = [];
  for (const s of chosen) {
    const i = headerRow.findIndex((h, idx) => normalizeHeader(h) === normalizeHeader(s) && !Object.values(map).includes(idx));
    if (i < 0) missingSubjects.push(s); else subjectCol[s] = i;
  }
  if (missingSubjects.length) return { ...base, subjectCandidates, issues: [issue('MISSING_SUBJECT', 'error', { subjects: missingSubjects })] };
  if (new Set(chosen).size !== chosen.length) return { ...base, subjectCandidates, issues: [issue('MAPPING_INVALID', 'error')] };
  const minS = minSubjects ?? Math.min(DEFAULT_ACADEMIC_SETTINGS.minSubjects, chosen.length);
  if (!Number.isInteger(minS) || minS < 1 || minS > chosen.length) return { ...base, subjectCandidates, issues: [issue('INVALID_MIN_SUBJECTS', 'error')] };

  // 명단 색인
  const all = students ?? [];
  const byId = new Map(all.map((s) => [s.studentId, s]));
  const byNo = new Map(Object.entries(studentNoById).map(([id, no]) => [String(no).trim(), byId.get(id)]).filter(([, s]) => s));
  const bySeat = new Map(all.map((s) => [`${s.currentClassId}#${s.currentNumber}`, s]).filter(([, s]) => !s.excluded));
  for (const s of all) if (s.excluded && !bySeat.has(`${s.currentClassId}#${s.currentNumber}`)) bySeat.set(`${s.currentClassId}#${s.currentNumber}`, s);
  const byName = new Map();
  for (const s of all) (byName.get(s.name) ?? byName.set(s.name, []).get(s.name)).push(s);
  const classIds = new Set(all.map((s) => s.currentClassId));
  const classByNo = new Map();
  for (const c of currentClasses) {
    const n = parseClassNumber(c.label);
    if (n && !classByNo.has(n)) classByNo.set(n, c.currentClassId);
  }
  const resolveClass = (raw) => {
    const t = String(raw ?? '').trim();
    if (classIds.has(t)) return t;
    const n = parseClassNumber(t);
    if (!n) return null;
    return classByNo.get(n) ?? (classIds.has(classIdOf(n)) ? classIdOf(n) : null);
  };

  const issues = [];
  const applied = new Map(); // studentId -> {scores, rowNumber}
  const cellOf = (r, f) => (map[f] === undefined ? '' : String(r.cells[map[f]] ?? '').trim());
  let unmatched = 0;
  for (const r of dataRows) {
    const at = { rowNumber: r.rowNumber };
    const name = cellOf(r, 'name').replace(/\s+/g, ' ');
    let s = null;
    if (map.studentId !== undefined && cellOf(r, 'studentId')) s = byId.get(cellOf(r, 'studentId')) ?? null;
    if (!s && map.studentNo !== undefined && cellOf(r, 'studentNo')) s = byNo.get(cellOf(r, 'studentNo')) ?? null;
    if (!s && map.classNo !== undefined && map.number !== undefined) {
      const cid = resolveClass(cellOf(r, 'classNo'));
      const num = parsePositiveInt(cellOf(r, 'number'));
      if (cid && num) s = bySeat.get(`${cid}#${num}`) ?? null;
    }
    if (s && name && map.name !== undefined && s.name !== name) {
      issues.push(issue('SEAT_NAME_MISMATCH', 'error', { ...at, studentId: s.studentId })); unmatched += 1; continue;
    }
    if (!s && name && map.name !== undefined && !(map.classNo !== undefined && map.number !== undefined) && map.studentId === undefined && map.studentNo === undefined) {
      const cands = (byName.get(name) ?? []).filter((x) => !x.excluded);
      if (cands.length === 1) s = cands[0];
      else if (cands.length > 1) { issues.push(issue('AMBIGUOUS_NAME', 'error', { ...at, studentIds: cands.map((x) => x.studentId) })); unmatched += 1; continue; }
    }
    if (!s) { issues.push(issue('UNMATCHED_ROW', 'warning', at)); unmatched += 1; continue; }
    if (s.excluded) { issues.push(issue('EXCLUDED_STUDENT_ROW', 'info', { ...at, studentId: s.studentId })); continue; }
    if (applied.has(s.studentId)) { issues.push(issue('DUPLICATE_ROW', 'error', { rowNumbers: [applied.get(s.studentId).rowNumber, r.rowNumber], studentId: s.studentId })); continue; }
    const sc = {};
    for (const subj of chosen) {
      const p = parseScoreCell(r.cells[subjectCol[subj]]);
      if (p.kind === 'value' && direction === 'lower_better' && !(p.value >= 1)) { issues.push(issue('INVALID_RANK', 'error', { ...at, subject: subj, studentId: s.studentId })); sc[subj] = null; }
      else if (p.kind === 'value') sc[subj] = p.value;
      else {
        if (p.kind === 'invalid') issues.push(issue('INVALID_SCORE', 'error', { ...at, subject: subj, studentId: s.studentId }));
        sc[subj] = null; // 누락·잘못된 값은 0점이 아니라 null
      }
    }
    applied.set(s.studentId, { scores: sc, rowNumber: r.rowNumber });
  }

  const outStudents = all.map((s) => {
    const c = { ...s };
    delete c.scores;
    if (s.excluded) { c.score = null; return c; }
    const a = applied.get(s.studentId);
    c.scores = Object.fromEntries(chosen.map((subj) => [subj, a ? a.scores[subj] : null]));
    c.score = meanOfAvailable(c.scores, chosen, minS);
    if (!a) issues.push(issue('STUDENT_WITHOUT_SCORES', 'warning', { studentId: s.studentId }));
    else if (c.score === null) issues.push(issue('BELOW_MIN_SUBJECTS', 'warning', { studentId: s.studentId, rowNumber: a.rowNumber }));
    return c;
  });
  const active = outStudents.filter((s) => !s.excluded);
  const errors = issues.filter((i) => i.level === 'error').length;
  return {
    ok: errors === 0,
    students: outStudents,
    academicSettings: { enabled: true, subjects: chosen, direction, aggregate: 'mean_of_available', minSubjects: minS },
    issues, subjectCandidates, mapping: map, headerRowIndex: hdr,
    summary: {
      rows: dataRows.length, matched: applied.size, unmatched, activeStudents: active.length,
      validScore: active.filter((s) => s.score !== null).length, missingScore: active.filter((s) => s.score === null).length,
      errors, warnings: issues.filter((i) => i.level === 'warning').length,
    },
  };
}
