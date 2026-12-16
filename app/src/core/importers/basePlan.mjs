// basePlan.mjs — [G2A] 평가 담당자가 석차로 만든 "기초 반편성 엑셀" 가져오기 (docs/gate2a/00_design_dual_mode.md §3, §5.3)
// - 양식 두 가지를 자동 판별: (가) 한 시트에 전원 + '배정 반' 열  (나) 배정 학급마다 시트(시트 이름 또는 표 위 제목에서 반 이름)
// - 머리글 동의어 자동 맞춤 + 수동 맞춤(mapping). 머리글 위에 제목 줄이 있어도 찾는다.
// - 현재 반과 배정 반을 헷갈리지 않는다: '반' 열 하나만 있고 무엇인지 알 수 없으면 추측하지 않고 교사에게 고르게 한다.
// - 학생 찾기(명단 먼저 경로): 학번 → 현재 반·번호(+이름이 다르면 오류) → 이름만(그 이름이 한 명일 때만). scores.mjs 와 같은 원칙.
// - 오류가 하나라도 있으면 반영하지 않는다(부분 반영 금지). 잘못 연결된 줄을 "가장 비슷한 학생"에 붙이지 않는다.
// - 문제 문장·기록에 석차·성적 값을 넣지 않는다.
// 순수 ESM — 외부 패키지를 직접 불러오지 않는다(SheetJS 는 호출하는 쪽이 넘긴다). 파일 내용은 메모리에서만 다룬다.
import { readWorkbookTables, normalizeHeader, findHeaderRow } from './tableParser.mjs';
import {
  ROSTER_HEADER_SYNONYMS, normalizeGender, parseClassNumber, parsePositiveInt, parseExcluded,
  defaultClassIdOf, defaultClassLabelOf,
} from './roster.mjs';
import { parseScoreCell } from './scores.mjs';
import {
  validateProject, deepFreeze, fingerprint, defaultRepairSettings, fileNameOnly, activeStudents, REPAIR_CAPACITY_SLACK,
} from '../schema/schema.mjs';

export const BASE_PLAN_LAYOUTS = Object.freeze(['single', 'perSheet', 'auto']);
export const BASE_PLAN_FIELDS = Object.freeze(['name', 'gender', 'grade', 'classNo', 'number', 'studentNo', 'rank', 'score', 'targetClass', 'excluded']);
export const BASE_PLAN_FIELD_LABELS = Object.freeze({
  name: '이름', gender: '성별', grade: '학년', classNo: '현재 반', number: '번호', studentNo: '학번',
  rank: '석차', score: '성적', targetClass: '기초 배정 반', excluded: '제외(전출 등)',
});
/** 석차·성적을 기존 성적 구조에 넣을 때 쓰는 과목 이름. */
export const RANK_SUBJECT = '석차';
export const SCORE_SUBJECT = '성적';

/** 머리글 동의어(normalizeHeader 로 정리한 뒤 비교). '반'·'학급'처럼 현재 반인지 배정 반인지 모르는 머리글은 BARE_CLASS 로 따로 둔다. */
export const BASE_PLAN_HEADER_SYNONYMS = Object.freeze({
  name: ROSTER_HEADER_SYNONYMS.name,
  gender: ROSTER_HEADER_SYNONYMS.gender,
  grade: ROSTER_HEADER_SYNONYMS.grade,
  classNo: ['현재반', '현재학급', '이전반', '이전학급', '1학년반', '구반', '구학급', '원반', '기존반', '기존학급', '작년반', '원소속반', '소속반', '현반', 'currentclass', 'oldclass'],
  number: [...ROSTER_HEADER_SYNONYMS.number, '이전번호', '구번호', '기존번호', '1학년번호', '현재반번호'],
  studentNo: ROSTER_HEADER_SYNONYMS.studentNo,
  rank: ['석차', '등수', '전체석차', '학년석차', '전교석차', '전교등수', '학년등수', '종합석차', '석차등수', '순위', '전체순위', '학년순위', 'rank', 'ranking'],
  score: ['총점', '평균', '점수', '성적', '합계', '환산점수', '종합점수', '평균점수', '총점평균', 'score', 'total', 'average', 'avg'],
  targetClass: ['배정반', '배정학급', '새반', '새학급', '신반', '신학급', '진급반', '진급학급', '2학년반', '편성반', '편성학급', '기초배정반', '기초반', '배정', '반배정', '배정된반', '새로운반', 'newclass', 'targetclass', 'assignedclass'],
  excluded: ROSTER_HEADER_SYNONYMS.excluded,
});
const BARE_CLASS = Object.freeze(['반', '학급', 'class', 'classno', 'homeroom']);

const HEADER_INDEX = (() => {
  const m = new Map();
  for (const [field, list] of Object.entries(BASE_PLAN_HEADER_SYNONYMS)) for (const s of list) if (!m.has(normalizeHeader(s))) m.set(normalizeHeader(s), field);
  return m;
})();
const BARE_INDEX = new Set(BARE_CLASS.map(normalizeHeader));
const GRADE_CLASS_RE = /^(\d)학년반$/; // '1학년 반', '2학년 반' — 두 개면 작은 쪽이 현재 반, 큰 쪽이 배정 반

/** 문제 코드 → 쉬운 한국어 문장(석차·성적 값은 넣지 않는다). docs/gate2a/02_baseplan_import.md 에 표로 정리. */
export const BASE_PLAN_ISSUES = Object.freeze({
  // 읽기·양식
  NO_STUDENT_TABLE: '학생 명단 표를 찾지 못했습니다. 이름 열이 있는 표인지 확인해 주세요.',
  SHEET_SKIPPED: '학생 명단 표가 아닌 시트라 건너뛰었습니다(요약·합계 등).',
  ROW_SKIPPED: '학생 줄이 아니어서 건너뛰었습니다(합계·빈 줄 등).',
  LAYOUT_AMBIGUOUS: '파일 양식을 정하지 못했습니다. "한 시트에 배정 반 열"인지 "배정 반마다 시트"인지 골라 주세요.',
  MAPPING_INVALID: '열 맞춤이 올바르지 않습니다(없는 열이거나 같은 열을 두 번 골랐습니다).',
  MAPPING_INCOMPLETE: '꼭 필요한 열(이름)을 찾지 못했습니다. 어느 열인지 직접 골라 주세요.',
  TARGET_CLASS_COLUMN_AMBIGUOUS: "'반' 열이 현재 반인지 기초 배정 반인지 알 수 없습니다. 어느 열이 기초 배정 반인지 직접 골라 주세요.",
  CURRENT_CLASS_COLUMN_AMBIGUOUS: "반을 뜻하는 열이 여러 개라 어느 것이 현재 반인지 알 수 없습니다. 직접 골라 주세요.",
  TARGET_CLASS_COLUMN_MISSING: '기초 배정 반 열을 찾지 못했습니다. 배정 반 열을 골라 주거나, 배정 반마다 시트를 나눈 양식을 골라 주세요.',
  SHEET_TARGET_UNKNOWN: '이 시트가 어느 배정 반인지 알 수 없습니다. 시트 이름이나 표 위 제목에 반 이름(예: 1반, 2-3, 가반)을 적어 주세요.',
  TARGET_SHEET_MISMATCH: '시트 이름의 반과 배정 반 칸의 반이 다릅니다.',
  CURRENT_EQUALS_TARGET: '모든 학생의 현재 반과 기초 배정 반이 같습니다. 현재 반 열과 배정 반 열이 뒤바뀌었거나 같은 열을 고른 것은 아닌지 확인해 주세요.',
  TARGET_SINGLE_CLASS: '기초 배정 반이 하나뿐입니다. 배정 반 열을 제대로 골랐는지 확인해 주세요.',
  // 줄 단위
  MISSING_FIELD: '빈 칸이 있습니다.',
  TARGET_CLASS_BLANK: '기초 배정 반 칸이 비어 있습니다.',
  INVALID_GENDER: '성별을 읽지 못했습니다(남/여 또는 M/F).',
  INVALID_CLASS: '현재 반 값을 읽지 못했습니다(예: 3 또는 3반).',
  INVALID_NUMBER: '번호는 1 이상의 정수여야 합니다.',
  INVALID_EXCLUDED: '제외 칸 값을 읽지 못했습니다(제외면 O·예·Y, 아니면 비워 두기).',
  INVALID_RANK: '석차 칸 값을 읽지 못했습니다(1 이상의 숫자, 빈 칸·결시는 누락으로 처리).',
  INVALID_SCORE: '성적 칸 값을 읽지 못했습니다(숫자, 빈 칸·결시는 누락으로 처리).',
  MEASURE_MISSING: '석차(성적) 칸이 비어 있습니다. 0점이나 꼴찌로 바꾸지 않고 "없음"으로 둡니다.',
  MEASURE_COLUMN_MISSING: '고른 석차(성적) 열이 파일에 없습니다.',
  RANK_TIES_EXCESSIVE: '같은 석차가 너무 많습니다. 석차 열을 제대로 골랐는지 확인해 주세요.',
  EXCLUDED_ASSIGNED: '배정에서 빠지는 학생(전출 등)인데 기초 배정 반이 적혀 있습니다.',
  DUPLICATE_SEAT: '같은 반·같은 번호에 이름이 다른 학생이 두 명 이상입니다.',
  DUPLICATE_ROW_SAME_TARGET: '같은 학생이 두 줄 이상 있습니다(같은 배정 반).',
  DUPLICATE_ROW_DIFF_TARGET: '같은 학생이 서로 다른 배정 반에 두 번 들어 있습니다.',
  HOMONYM: '같은 이름 학생이 있습니다(동명이인). 반·번호로 구분합니다.',
  MIXED_GRADES: '여러 학년이 섞여 있습니다.',
  // 명단과 연결
  AMBIGUOUS_NAME: '같은 이름 학생이 여러 명이라 이름만으로는 연결할 수 없습니다. 현재 반·번호(또는 학번) 열을 넣어 주세요.',
  SEAT_NAME_MISMATCH: '현재 반·번호는 명단과 맞는데 이름이 다릅니다(연결하지 않음).',
  STUDENT_NO_NAME_MISMATCH: '학번은 명단과 맞는데 이름이 다릅니다(연결하지 않음).',
  GENDER_MISMATCH: '명단과 성별이 다릅니다.',
  UNMATCHED_ROW: '기초 배정에는 있는데 명단에서 찾지 못한 학생입니다.',
  MISSING_FROM_PLAN: '명단에는 있는데 기초 배정에 없는 학생입니다.',
  FIXED_CLASS_UNKNOWN: '학급 고정에 쓴 새 반이 기초 배정 반에 없습니다. 학급 고정을 다시 정해 주세요.',
  PROJECT_INVALID: '만든 프로젝트 자료가 올바르지 않습니다.',
  // [G2A F2] 의심스러우면 멈추고 교사에게 묻는다(조용히 한쪽을 고르지 않는다)
  ID_SEAT_MISMATCH: '학번과 현재 반·번호가 서로 다른 학생을 가리킵니다. 어느 쪽이 맞는지 확인해 주세요(연결하지 않음).',
  SHEET_TITLE_CLASS_MISMATCH: '시트 이름의 반과 표 위 제목의 반이 다릅니다. 어느 쪽을 따를지 골라 주세요.',
  TARGET_CLASS_COLUMN_DUPLICATE: '기초 배정 반으로 볼 수 있는 열이 둘 이상인데 값이 서로 다릅니다. 어느 열이 기초 배정 반인지 직접 골라 주세요.',
  SHEET_HEADER_UNREADABLE: '학생 명단처럼 보이는 시트인데 머리글(이름 열 등)을 읽지 못했습니다. 머리글을 고치거나 열을 직접 골라 주세요. 이 시트를 빼려면 [이 시트 빼고 읽기]를 눌러 주세요.',
});

const mk = (code, severity, extra = {}) => ({ code, severity, message: BASE_PLAN_ISSUES[code], ...extra });
const isErr = (i) => i.severity === 'error';
/** 문장 앞에 붙이는 위치: "'1반' 시트 3행" / "'1반' 시트 3·5행" / "'1반' 시트". */
const whereOf = (sheet, rowNos = []) => `'${sheet}' 시트${rowNos.length ? ` ${rowNos.join('·')}행` : ''}`;
/** 위치·자세한 내용을 앞에 붙인 문장(코드는 그대로, 석차·성적 값은 넣지 않는다). */
const mkAt = (code, severity, where, detail, extra = {}) => mk(code, severity, { ...extra, message: `${where}: ${detail ? `${detail} ` : ''}${BASE_PLAN_ISSUES[code]}` });

/** '1.0'·'3.00'처럼 소수 부분이 전부 0인 정수 표기 → '1'·'3'. 그 밖(학번 앞자리 0, '2-1' 등)은 그대로. */
export function integerLikeText(text) {
  const t = String(text ?? '').trim();
  const m = t.match(/^(\d+)\.0+$/);
  return m ? m[1] : t;
}

/** 머리글 한 칸 → { field } | { bare:true } | { gradeClass:n } | null. */
export function classifyBasePlanHeader(cell) {
  const key = normalizeHeader(cell);
  if (!key) return null;
  const gm = key.match(GRADE_CLASS_RE);
  if (gm) return { gradeClass: Number(gm[1]) };
  if (HEADER_INDEX.has(key)) return { field: HEADER_INDEX.get(key) };
  if (BARE_INDEX.has(key)) return { bare: true };
  return null;
}

// ---------------------------------------------------------------------------
// 반 이름 정리 · 자연 정렬
// ---------------------------------------------------------------------------

const ORDINAL_HANGUL = '가나다라마바사아자차카타파하';
const trimNum = (s) => String(Number(s));

/**
 * 글 안에서 반 이름을 찾는다(시트 이름·표 위 제목·배정 반 칸).
 * @returns {{label:string, key:string} | null} label = 적힌 모양(공백 정리), key = 같은 반을 묶는 열쇠('3', '가', ...)
 */
export function extractClassLabel(text) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const tries = [
    [/(\d+)\s*학년\s*(\d+)\s*반/, (m) => trimNum(m[2])],
    [/(?:신|새)\s*(\d+)\s*반/, (m) => trimNum(m[1])],
    [/(?:^|[^\d-])(\d{1,2})\s*-\s*(\d{1,2})(?![\d-])/, (m) => trimNum(m[2])],
    [/(\d+)\s*반/, (m) => trimNum(m[1])],
    [new RegExp(`(?:^|\\s)(?:신\\s*|새\\s*)?([${ORDINAL_HANGUL}])\\s*반(?:\\s|$)`), (m) => m[1]],
    [/^(\d+)$/, (m) => trimNum(m[1])],
    [new RegExp(`^([${ORDINAL_HANGUL}])$`), (m) => m[1]],
  ];
  for (const [re, keyOf] of tries) {
    const m = t.match(re);
    if (m) {
      let label = m[0].replace(/^[^\d가-힣]+/, '').trim();
      if (/^\d+$/.test(label)) label = `${trimNum(label)}반`;
      if (new RegExp(`^[${ORDINAL_HANGUL}]$`).test(label)) label = `${label}반`;
      return { label, key: keyOf(m) };
    }
  }
  return null;
}

/** 배정 반 칸 글자 → { label, key }. 알려진 모양이 아니면 공백·끝의 '반'만 정리한 글자를 열쇠로 쓴다(빈 칸이면 null). */
export function normalizeTargetLabel(raw) {
  const t = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const hit = extractClassLabel(t);
  if (hit) return hit;
  return { label: t, key: t.replace(/\s+/g, '').replace(/반$/, '') || t };
}

/** 자연 정렬: 숫자는 크기순(2 < 10), 글자는 가나다순, 숫자가 글자보다 앞. */
export function compareClassKeys(a, b) {
  const chunks = (s) => String(s).match(/\d+|\D+/g) ?? [];
  const A = chunks(a), B = chunks(b);
  for (let i = 0; i < Math.min(A.length, B.length); i++) {
    const x = A[i], y = B[i];
    const xn = /^\d/.test(x), yn = /^\d/.test(y);
    if (xn && yn) { if (Number(x) !== Number(y)) return Number(x) - Number(y); continue; }
    if (xn !== yn) return xn ? -1 : 1;
    const c = x.localeCompare(y, 'ko');
    if (c) return c;
  }
  return A.length - B.length;
}

// ---------------------------------------------------------------------------
// 1) 읽기
// ---------------------------------------------------------------------------

function resolveManual(mapping, headerRow) {
  const out = {};
  const used = new Set();
  for (const [field, v] of Object.entries(mapping ?? {})) {
    if (!BASE_PLAN_FIELDS.includes(field)) return null;
    if (v === null || v === undefined || v === '') { out[field] = null; continue; } // null = 이 항목은 쓰지 않음
    const idx = typeof v === 'string' ? headerRow.findIndex((h) => normalizeHeader(h) === normalizeHeader(v)) : v;
    if (!Number.isInteger(idx) || idx < 0 || idx >= headerRow.length || used.has(idx)) return null;
    used.add(idx);
    out[field] = idx;
  }
  return out;
}

/** 시트 하나 살펴보기: 머리글 줄, 자동 맞춤, '반' 열 후보, 표 위 제목·시트 이름의 반 이름. */
function analyzeSheet(sheet, { mapping, headerRowIndex, classLabelFrom = null }) {
  const rows = sheet.rows;
  const known = (c) => classifyBasePlanHeader(c) !== null;
  const hdr = headerRowIndex ?? findHeaderRow(rows, known, { maxScan: 15 }).index;
  const headerRow = rows[hdr] ?? [];
  const auto = {};
  const bare = [];
  const gradeCols = [];
  const ambiguousDup = [];
  headerRow.forEach((cell, i) => {
    const c = classifyBasePlanHeader(cell);
    if (!c) return;
    if (c.bare) { bare.push(i); return; }
    if (c.gradeClass) { gradeCols.push({ i, n: c.gradeClass }); return; }
    if (auto[c.field] === undefined) auto[c.field] = i; else ambiguousDup.push({ field: c.field, columns: [auto[c.field], i] });
  });
  // 'N학년 반' 열: 두 개면 작은 학년 = 현재 반, 큰 학년 = 배정 반. 하나면 1학년 = 현재 반, 그 밖 = 배정 반.
  const distinctN = [...new Set(gradeCols.map((g) => g.n))].sort((a, b) => a - b);
  if (distinctN.length >= 2) {
    const lo = gradeCols.find((g) => g.n === distinctN[0]);
    const hi = gradeCols.find((g) => g.n === distinctN[distinctN.length - 1]);
    if (auto.classNo === undefined) auto.classNo = lo.i;
    if (auto.targetClass === undefined) auto.targetClass = hi.i;
  } else if (gradeCols.length === 1) {
    const g = gradeCols[0];
    if (g.n === 1) { if (auto.classNo === undefined) auto.classNo = g.i; } else if (auto.targetClass === undefined) auto.targetClass = g.i;
  }
  let map = { ...auto };
  let manualInvalid = false;
  let bareLeft = [...bare];
  if (mapping) {
    const manual = resolveManual(mapping, headerRow);
    if (!manual) manualInvalid = true;
    else {
      const manualCols = new Set(Object.values(manual).filter((v) => v !== null));
      for (const [f, i] of Object.entries(map)) if (manualCols.has(i)) delete map[f];
      for (const [f, i] of Object.entries(manual)) { if (i === null) delete map[f]; else map[f] = i; }
      bareLeft = bareLeft.filter((i) => !manualCols.has(i));
    }
  }
  const knownCount = headerRow.filter(known).length;
  const dataRowCount = Math.max(rows.length - hdr - 1, 0);
  const isStudentTable = !manualInvalid && map.name !== undefined && (knownCount >= 2 || mapping) && dataRowCount > 0;
  // [F2-B] 기초 배정 반으로 볼 수 있는 열 전부(교사가 직접 고르면 검사하지 않는다)
  const manualTarget = !!mapping && Object.prototype.hasOwnProperty.call(mapping, 'targetClass');
  const usedElsewhere = new Set(Object.entries(map).filter(([f]) => f !== 'targetClass').map(([, i]) => i));
  const targetCandidates = manualTarget ? [] : headerRow.map((cell, i) => {
    const c = classifyBasePlanHeader(cell);
    if (!c || usedElsewhere.has(i)) return null;
    if (c.field === 'targetClass') return i;
    if (c.gradeClass && ((distinctN.length >= 2 && c.gradeClass > distinctN[0]) || (distinctN.length === 1 && c.gradeClass !== 1))) return i;
    return null;
  }).filter((i) => i !== null);
  // 반 이름: 표 위 제목 칸과 시트 이름을 모두 읽는다. 둘 다 있고 다르면 classLabelFrom 으로 고르지 않는 한 충돌([F2-C]).
  let titleLabel = null;
  for (let r = 0; r < hdr && !titleLabel; r++) for (const c of rows[r]) { const hit = extractClassLabel(c); if (hit) { titleLabel = { ...hit, from: 'title', row: sheet.rowNumbers?.[r] ?? r + 1 }; break; } }
  const sheetHit = extractClassLabel(sheet.name);
  const sheetLabel = sheetHit ? { ...sheetHit, from: 'sheetName' } : null;
  let label = titleLabel ?? sheetLabel;
  let labelConflict = null;
  if (titleLabel && sheetLabel && titleLabel.key !== sheetLabel.key) {
    if (classLabelFrom === 'sheet') label = sheetLabel;
    else if (classLabelFrom === 'title') label = titleLabel;
    else labelConflict = { sheetLabel: sheetLabel.label, titleLabel: titleLabel.label, titleRow: titleLabel.row };
  }
  return {
    name: sheet.name, rows, values: sheet.values ?? null, rowNumbers: sheet.rowNumbers, hdr, headerRow, map, bare: bareLeft, manualInvalid, isStudentTable,
    label, labelConflict, ambiguousDup, targetCandidates, knownCount,
  };
}

/** [F2-D] 머리글을 못 읽었어도 학생 줄처럼 보이는가: 한 줄에 성별 칸과 이름처럼 보이는 글 칸이 함께 있다. */
function looksLikeStudentRows(rows, classNamed = false) {
  const nameLike = (c) => {
    const t = String(c ?? '').trim();
    return t.length >= 2 && t.length <= 20 && /[가-힣A-Za-z]/.test(t) && !/^\d/.test(t) && !normalizeGender(t)
      && !SUMMARY_WORDS.has(t.replace(/\s+/g, '')) && classifyBasePlanHeader(t) === null;
  };
  if (rows.some((r) => r.some((c) => normalizeGender(c)) && r.some(nameLike))) return true;
  // 반 이름이 붙은 시트는 성별 칸이 없어도 이름처럼 보이는 줄이 3줄 이상이면 학생 시트로 본다(조용히 빠지는 반이 없게)
  return classNamed && rows.filter((r) => r.some(nameLike)).length >= 3;
}

const SUMMARY_WORDS = new Set(['합계', '계', '소계', '총계', '평균', '인원', '총원', '남', '여', '남학생', '여학생', '비고']);

/**
 * 기초 반편성 엑셀 읽기.
 * @param {string|Uint8Array|ArrayBuffer|string[][]|{sheets:Array<{name,rows}>}} input
 * @param {object} [o]
 * @param {object} [o.XLSX] SheetJS(엑셀 파일일 때만, 이 파일은 직접 import 하지 않는다)
 * @param {object} [o.mapping] 수동 맞춤 { targetClass:'반', classNo:2, ... } (값은 열 번호 또는 머리글 글자, null = 쓰지 않음)
 * @param {'single'|'perSheet'|'auto'} [o.layout]
 * @param {number} [o.headerRowIndex] 머리글 줄 위치(모든 시트 공통, 없으면 자동)
 * @param {'sheet'|'title'|null} [o.classLabelFrom] [F2] 시트 이름과 표 위 제목의 반이 다를 때 따를 쪽(없으면 충돌 시 멈춤)
 * @param {string[]} [o.skipSheets] [F2] 교사가 빼겠다고 한 시트 이름들(머리글을 못 읽은 학생 시트도 이걸로만 뺄 수 있다)
 */
export function parseBasePlan(input, { XLSX = null, mapping = null, layout = 'auto', headerRowIndex = null, classLabelFrom = null, skipSheets = null } = {}) {
  const issues = [];
  const result = (extra) => {
    const errors = issues.filter(isErr).length;
    return {
      ok: errors === 0 && (extra.rows?.length ?? 0) > 0,
      layout: extra.layout ?? null,
      sheets: extra.sheets ?? [], rows: extra.rows ?? [], targetLabels: extra.targetLabels ?? [], targetClasses: extra.targetClasses ?? [],
      availableColumns: extra.availableColumns ?? [], issues, measures: extra.measures ?? { rank: 0, score: 0, rankColumn: false, scoreColumn: false },
      summary: { rows: extra.rows?.length ?? 0, errors, warnings: issues.filter((i) => i.severity === 'warn').length, ...(extra.summary ?? {}) },
    };
  };
  if (!BASE_PLAN_LAYOUTS.includes(layout)) { issues.push(mk('LAYOUT_AMBIGUOUS', 'error')); return result({}); }
  const wb = readWorkbookTables(input, { XLSX });
  if (!wb.ok) { issues.push({ code: wb.code, severity: 'error', message: wb.message }); return result({}); }

  const skipSet = new Set((Array.isArray(skipSheets) ? skipSheets : []).map((n) => String(n ?? '').trim()));
  const labelFrom = ['sheet', 'title'].includes(classLabelFrom) ? classLabelFrom : null;
  const analyzed = wb.sheets.filter((s) => !skipSet.has(String(s.name).trim())).map((s) => analyzeSheet(s, { mapping, headerRowIndex, classLabelFrom: labelFrom }));
  const availableColumns = analyzed.flatMap((a) => a.headerRow.map((h, index) => ({ sheet: a.name, index, header: String(h ?? '').trim() }))
    .filter((c) => c.header !== '')
    .map((c) => ({ ...c, field: Object.entries(a.map).find(([, i]) => i === c.index)?.[0] ?? (a.bare.includes(c.index) ? 'classAmbiguous' : null) })));
  for (const a of analyzed) if (a.manualInvalid) issues.push(mk('MAPPING_INVALID', 'error', { ref: { sheet: a.name } }));
  if (issues.some(isErr)) return result({ availableColumns });
  for (const s of wb.sheets) if (skipSet.has(String(s.name).trim())) issues.push(mk('SHEET_SKIPPED', 'info', { ref: { sheet: s.name }, byTeacher: true }));
  const studentSheets = analyzed.filter((a) => a.isStudentTable);
  for (const a of analyzed) {
    if (a.isStudentTable) continue;
    // [F2-D] 반 이름(시트 이름·제목)이 있고 학생 줄처럼 보이는데 머리글을 못 읽은 시트는 건너뛰지 않고 멈춘다(빼려면 skipSheets)
    if ((a.label || a.labelConflict) && looksLikeStudentRows(a.rows, true)) issues.push(mkAt('SHEET_HEADER_UNREADABLE', 'error', whereOf(a.name), '', { ref: { sheet: a.name } }));
    else issues.push(mk('SHEET_SKIPPED', 'info', { ref: { sheet: a.name } }));
  }
  if (!studentSheets.length) {
    const nameMissing = analyzed.some((a) => a.rows.length && a.knownCount >= 1 && a.map.name === undefined);
    issues.push(mk(nameMissing ? 'MAPPING_INCOMPLETE' : 'NO_STUDENT_TABLE', 'error'));
    return result({ availableColumns });
  }

  // 양식 정하기
  let chosen = layout;
  if (layout === 'auto') {
    const withTarget = studentSheets.filter((a) => a.map.targetClass !== undefined).length;
    if (withTarget === studentSheets.length) chosen = 'single';
    else if (withTarget === 0) {
      if (studentSheets.length >= 2 && studentSheets.every((a) => a.label)) chosen = 'perSheet';
      else if (studentSheets.length >= 2) { issues.push(mk('LAYOUT_AMBIGUOUS', 'error')); return result({ availableColumns }); }
      else chosen = 'single'; // 시트 하나 + 배정 반 열 없음 → 아래에서 '반' 열 애매/없음 오류
    } else { issues.push(mk('LAYOUT_AMBIGUOUS', 'error')); return result({ availableColumns }); }
  }

  // 시트마다 현재 반·배정 반 열 확정('반' 열 추측 금지)
  for (const a of studentSheets) {
    const ref = { sheet: a.name };
    if (chosen === 'single') {
      if (a.map.targetClass === undefined) {
        issues.push(mk(a.bare.length ? 'TARGET_CLASS_COLUMN_AMBIGUOUS' : 'TARGET_CLASS_COLUMN_MISSING', 'error', { ref, columns: a.bare }));
        continue;
      }
    } else if (a.labelConflict) {
      const c = a.labelConflict;
      issues.push(mkAt('SHEET_TITLE_CLASS_MISMATCH', 'error', whereOf(a.name), `시트 이름은 '${c.sheetLabel}', 표 위 제목(${c.titleRow}행)은 '${c.titleLabel}'입니다.`, {
        ref: { sheet: a.name, row: c.titleRow }, sheetLabel: c.sheetLabel, titleLabel: c.titleLabel,
      }));
      continue;
    } else if (!a.label) {
      issues.push(mk('SHEET_TARGET_UNKNOWN', 'error', { ref }));
      continue;
    }
    if (a.map.classNo === undefined && a.bare.length === 1) a.map.classNo = a.bare[0];
    else if (a.map.classNo === undefined && a.bare.length > 1) issues.push(mk('CURRENT_CLASS_COLUMN_AMBIGUOUS', 'error', { ref, columns: a.bare }));
  }
  if (issues.some(isErr)) return result({ layout: chosen, availableColumns });

  // 줄 읽기
  const rows = [];
  const grades = new Set();
  const sheetsOut = [];
  const missingRefs = { rank: [], score: [] };
  for (const a of studentSheets) {
    const m = a.map;
    const cell = (cells, f) => (m[f] === undefined ? '' : String(cells[m[f]] ?? '').trim());
    // [F2-E] 반·번호·배정 반: 엑셀 숫자 칸은 표시 형식이 아니라 실제 값, '1.0'·'3.00'은 정수로
    const intCellAt = (i, col) => {
      const v = a.values?.[i]?.[col];
      return integerLikeText(typeof v === 'number' && Number.isFinite(v) ? String(v) : String(a.rows[i][col] ?? ''));
    };
    const intCell = (i, f) => (m[f] === undefined ? '' : intCellAt(i, m[f]));
    const dupTargetCols = m.targetClass !== undefined && a.targetCandidates.length >= 2 && a.targetCandidates.includes(m.targetClass) ? a.targetCandidates : null;
    const dupTargetRows = [];
    let rowCount = 0;
    let skipped = 0;
    for (let i = a.hdr + 1; i < a.rows.length; i++) {
      const cells = a.rows[i];
      const ref = { sheet: a.name, row: a.rowNumbers?.[i] ?? i + 1 };
      const name = cell(cells, 'name').replace(/\s+/g, ' ');
      const genderRaw = cell(cells, 'gender');
      const numberRaw = intCell(i, 'number');
      if (SUMMARY_WORDS.has(name.replace(/\s+/g, '')) || (!name && !genderRaw && !numberRaw)) { skipped += 1; continue; }
      if (!name) { issues.push(mk('MISSING_FIELD', 'error', { ref, fields: ['name'] })); continue; }
      if (dupTargetCols && new Set(dupTargetCols.map((col) => normalizeTargetLabel(intCellAt(i, col))?.key ?? '')).size > 1) dupTargetRows.push(ref.row);
      const classRaw = intCell(i, 'classNo');
      const gradeRaw = cell(cells, 'grade');
      const row = {
        ref, name, gender: null, grade: null, classNo: null, number: null, studentNo: cell(cells, 'studentNo') || null,
        rank: null, score: null, targetLabel: null, targetKey: null, excluded: false,
      };
      if (genderRaw) { row.gender = normalizeGender(genderRaw); if (!row.gender) issues.push(mk('INVALID_GENDER', 'error', { ref })); }
      if (classRaw) { row.classNo = parseClassNumber(classRaw); if (!row.classNo) issues.push(mk('INVALID_CLASS', 'error', { ref })); }
      if (numberRaw) { row.number = parsePositiveInt(numberRaw); if (!row.number) issues.push(mk('INVALID_NUMBER', 'error', { ref })); }
      if (gradeRaw) { row.grade = parsePositiveInt(gradeRaw.replace(/학년$/, '')) ?? gradeRaw; grades.add(String(row.grade)); }
      if (m.excluded !== undefined) {
        const ex = parseExcluded(cell(cells, 'excluded'));
        if (ex === null) issues.push(mk('INVALID_EXCLUDED', 'error', { ref })); else row.excluded = ex;
      }
      // 석차·성적 누락: 두 열 모두 위치를 모아 두고(missingRefs), 읽기 단계 경고는 자동 선택(석차 있으면 석차) 기준.
      // 실제로 쓸 열이 정해지는 buildProjectFromBasePlan·matchBasePlanToProject 에서 그 열 기준으로 다시 낸다([F2-F]).
      if (m.rank !== undefined) {
        const p = parseScoreCell(cells[m.rank]);
        if (p.kind === 'value' && p.value >= 1) row.rank = p.value;
        else if (p.kind === 'missing') { if (!row.excluded) { missingRefs.rank.push(ref); issues.push(mk('MEASURE_MISSING', 'warn', { ref, field: 'rank' })); } }
        else issues.push(mk('INVALID_RANK', 'error', { ref }));
      }
      if (m.score !== undefined) {
        const p = parseScoreCell(cells[m.score]);
        if (p.kind === 'value') row.score = p.value;
        else if (p.kind === 'missing') { if (!row.excluded) { missingRefs.score.push(ref); if (m.rank === undefined) issues.push(mk('MEASURE_MISSING', 'warn', { ref, field: 'score' })); } }
        else issues.push(mk('INVALID_SCORE', 'error', { ref }));
      }
      // 배정 반
      let target = null;
      if (chosen === 'single') target = normalizeTargetLabel(intCell(i, 'targetClass'));
      else {
        target = { label: a.label.label, key: a.label.key };
        if (m.targetClass !== undefined) {
          const own = normalizeTargetLabel(intCell(i, 'targetClass'));
          if (own && own.key !== target.key) issues.push(mk('TARGET_SHEET_MISMATCH', 'error', { ref }));
        }
      }
      if (target) { row.targetLabel = target.label; row.targetKey = target.key; }
      if (row.excluded && target && (chosen === 'single')) issues.push(mk('EXCLUDED_ASSIGNED', 'error', { ref }));
      else if (row.excluded && chosen === 'perSheet') issues.push(mk('EXCLUDED_ASSIGNED', 'error', { ref }));
      if (!row.excluded && !target) issues.push(mk('TARGET_CLASS_BLANK', 'error', { ref }));
      rows.push(row);
      rowCount += 1;
    }
    if (skipped) issues.push(mk('ROW_SKIPPED', 'info', { ref: { sheet: a.name }, count: skipped }));
    if (dupTargetRows.length) {
      const headers = dupTargetCols.map((col) => String(a.headerRow[col] ?? '').trim());
      const shown = dupTargetRows.slice(0, 5);
      issues.push(mkAt('TARGET_CLASS_COLUMN_DUPLICATE', 'error', whereOf(a.name, shown), `${headers.map((h) => `'${h}'`).join(', ')} 열의 반이 ${dupTargetRows.length}줄에서 서로 다릅니다${dupTargetRows.length > shown.length ? '(앞 5줄만 표시)' : ''}.`, {
        ref: { sheet: a.name, row: shown[0] }, columns: [...dupTargetCols], headers, rows: [...dupTargetRows],
      }));
    }
    const mappingOut = Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined));
    sheetsOut.push({ name: a.name, headerRowIndex: a.hdr, mapping: mappingOut, rowCount, ...(chosen === 'perSheet' ? { targetLabel: a.label.label } : {}) });
  }

  // 배정 반 목록(같은 열쇠는 한 반, 처음 적힌 모양을 이름으로, 자연 정렬)
  const byKey = new Map();
  for (const r of rows) {
    if (!r.targetKey || r.excluded) continue;
    if (!byKey.has(r.targetKey)) byKey.set(r.targetKey, { label: r.targetLabel, key: r.targetKey, count: 0 });
    byKey.get(r.targetKey).count += 1;
  }
  for (const r of rows) if (r.targetKey && byKey.has(r.targetKey)) r.targetLabel = byKey.get(r.targetKey).label;
  const targetClasses = [...byKey.values()].sort((x, y) => compareClassKeys(x.key, y.key));
  if (rows.length && targetClasses.length === 1) issues.push(mk('TARGET_SINGLE_CLASS', 'error'));
  if (grades.size > 1) issues.push(mk('MIXED_GRADES', 'warn', { grades: [...grades] }));

  checkFileDuplicates(rows, issues);

  // 현재 반 = 배정 반(전원) → 열이 뒤바뀌었거나 같은 열일 수 있음
  const comparable = rows.filter((r) => !r.excluded && r.classNo && r.targetKey);
  if (comparable.length >= 2 && comparable.every((r) => /^\d+$/.test(r.targetKey) && Number(r.targetKey) === r.classNo)) issues.push(mk('CURRENT_EQUALS_TARGET', 'warn'));

  // 석차 동점이 지나치게 많음
  const ranks = rows.filter((r) => !r.excluded && r.rank !== null).map((r) => r.rank);
  const ties = ranks.length - new Set(ranks).size;
  if (ranks.length >= 10 && ties > Math.max(2, Math.floor(ranks.length * 0.1))) issues.push(mk('RANK_TIES_EXCESSIVE', 'warn'));

  const active = rows.filter((r) => !r.excluded);
  return result({
    layout: chosen, sheets: sheetsOut, rows, targetLabels: targetClasses.map((t) => t.label), targetClasses, availableColumns,
    measures: {
      rank: active.filter((r) => r.rank !== null).length, score: active.filter((r) => r.score !== null).length,
      rankColumn: studentSheets.some((a) => a.map.rank !== undefined), scoreColumn: studentSheets.some((a) => a.map.score !== undefined),
      missingRefs, // [F2-F] 열마다 누락 위치(값 없음). 쓸 열이 정해지면 그 열 기준으로 경고를 다시 낸다.
    },
    summary: {
      sheets: sheetsOut.length, active: active.length, excluded: rows.length - active.length,
      male: active.filter((r) => r.gender === 'M').length, female: active.filter((r) => r.gender === 'F').length, targetClasses: targetClasses.length,
    },
  });
}

/** 파일 안 중복: 학번이 같은 줄, 현재 반·번호가 같은 줄(이름이 같으면 같은 학생 두 줄, 다르면 같은 반·번호 중복), 동명이인(경고). */
function checkFileDuplicates(rows, issues) {
  const reported = new Set();
  const dupCode = (group) => (new Set(group.map((r) => r.targetKey)).size > 1 ? 'DUPLICATE_ROW_DIFF_TARGET' : 'DUPLICATE_ROW_SAME_TARGET');
  const sheetRowsText = (group) => {
    const sheets = [...new Set(group.map((r) => r.ref.sheet))];
    return sheets.map((sh) => whereOf(sh, group.filter((r) => r.ref.sheet === sh).map((r) => r.ref.row))).join(', ');
  };
  const byNo = new Map();
  for (const r of rows) if (r.studentNo) (byNo.get(r.studentNo) ?? byNo.set(r.studentNo, []).get(r.studentNo)).push(r);
  for (const group of byNo.values()) {
    if (group.length < 2) continue;
    // [F2-A] 학번이 같은데 반·번호·이름·성별이 다르면 "같은 학생 두 줄"이 아니라 학번과 반·번호의 충돌
    const fields = [['classNo', 'classNo'], ['number', 'number'], ['name', 'name'], ['gender', 'gender']]
      .filter(([f]) => new Set(group.map((r) => r[f]).filter((v) => v !== null && v !== '')).size > 1).map(([f]) => f);
    if (fields.length) {
      issues.push(mkAt('ID_SEAT_MISMATCH', 'error', sheetRowsText(group), `학번이 같은데 ${fields.map((f) => BASE_PLAN_FIELD_LABELS[f]).join('·')} 칸이 서로 다릅니다.`, { refs: group.map((r) => r.ref), fields }));
    } else issues.push(mk(dupCode(group), 'error', { refs: group.map((r) => r.ref), name: group[0].name }));
    for (const r of group) reported.add(r);
  }
  const bySeat = new Map();
  for (const r of rows) {
    if (r.excluded || !r.classNo || !r.number) continue;
    const k = `${r.classNo}#${r.number}`;
    (bySeat.get(k) ?? bySeat.set(k, []).get(k)).push(r);
  }
  for (const group of bySeat.values()) {
    if (group.length < 2 || group.every((r) => reported.has(r))) continue;
    const sameName = new Set(group.map((r) => r.name)).size === 1;
    const nos = new Set(group.map((r) => r.studentNo).filter(Boolean));
    if (sameName && nos.size > 1) {
      // [F2-A] 같은 반·번호·이름인데 학번이 다르면 같은 학생인지 알 수 없다
      issues.push(mkAt('ID_SEAT_MISMATCH', 'error', sheetRowsText(group), '현재 반·번호와 이름이 같은데 학번이 서로 다릅니다.', { refs: group.map((r) => r.ref), fields: ['studentNo'] }));
    } else issues.push(mk(sameName ? dupCode(group) : 'DUPLICATE_SEAT', 'error', { refs: group.map((r) => r.ref), ...(sameName ? { name: group[0].name } : {}) }));
    for (const r of group) reported.add(r);
  }
  const byName = new Map();
  for (const r of rows) if (!r.excluded && !reported.has(r)) (byName.get(r.name) ?? byName.set(r.name, []).get(r.name)).push(r);
  for (const [name, group] of byName) if (group.length > 1) issues.push(mk('HOMONYM', 'warn', { name, refs: group.map((r) => r.ref) }));
}

// ---------------------------------------------------------------------------
// 공통: 석차/성적 고르기 · 새 학급 · 기초 배정안
// ---------------------------------------------------------------------------

/** measure: 'auto'(석차 있으면 석차, 없으면 성적, 둘 다 없으면 없음) | 'rank' | 'score' | 'none'. */
function resolveMeasure(parsed, measure, issues) {
  const m = parsed.measures ?? {};
  if (measure === 'none') return null;
  if (measure === 'rank') { if (!m.rankColumn) { issues.push(mk('MEASURE_COLUMN_MISSING', 'error', { field: 'rank' })); return null; } return 'rank'; }
  if (measure === 'score') { if (!m.scoreColumn) { issues.push(mk('MEASURE_COLUMN_MISSING', 'error', { field: 'score' })); return null; } return 'score'; }
  if (m.rankColumn) return 'rank';
  if (m.scoreColumn) return 'score';
  return null;
}

/** 석차 → { subjects:['석차'], direction:'lower_better' }, 성적 → { subjects:['성적'], direction:'higher_better' } (새 성적 개념을 만들지 않는다). */
export function academicSettingsFor(kind) {
  if (kind === 'rank') return { enabled: true, subjects: [RANK_SUBJECT], direction: 'lower_better', aggregate: 'mean_of_available', minSubjects: 1 };
  if (kind === 'score') return { enabled: true, subjects: [SCORE_SUBJECT], direction: 'higher_better', aggregate: 'mean_of_available', minSubjects: 1 };
  return { enabled: false, subjects: [], direction: 'higher_better', aggregate: 'mean_of_available', minSubjects: 1 };
}

const measureValue = (row, kind) => (kind === 'rank' ? row.rank : kind === 'score' ? row.score : null);
const subjectOf = (kind) => (kind === 'rank' ? RANK_SUBJECT : SCORE_SUBJECT);

/** 새 학급 ID(N1..Nk)와 학급 설정: 기초 배정안의 반 이름·순서, 필수 정원 = 기초 인원 ± REPAIR_CAPACITY_SLACK(0 미만은 0). [개정 1] 인원 허용 폭(sizeTolerance)과는 따로다. */
function targetClassPlan(targetClasses) {
  const tol = REPAIR_CAPACITY_SLACK;
  const classIdByKey = new Map(targetClasses.map((t, i) => [t.key, `N${i + 1}`]));
  const classes = targetClasses.map((t, i) => ({ classId: `N${i + 1}`, name: t.label, minSize: Math.max(0, t.count - tol), maxSize: t.count + tol }));
  return { classIdByKey, classIds: classes.map((c) => c.classId), classes };
}

/** 기초 배정안(바뀌지 않는 원본). contentHash = fingerprint(assignment). 결과는 깊게 얼린다. */
export function makeBaseAssignment(assignment, { sourceLabel = '', importedAt = new Date().toISOString() } = {}) {
  const sorted = Object.fromEntries(Object.keys(assignment ?? {}).sort().map((k) => [k, assignment[k]]));
  return deepFreeze({
    kind: 'BaseAssignment', formatVersion: 1, importedAt, sourceLabel: fileNameOnly(sourceLabel),
    assignment: sorted, contentHash: fingerprint(sorted),
  });
}

const cloneIssues = (list) => (list ?? []).map((i) => ({ ...i }));

/** [F2-F] 석차·성적 누락 경고를 실제로 쓰기로 한 열(kind) 기준으로 다시 낸다(issues 를 그 자리에서 고친다). 위치 정보가 없는 옛 결과는 그대로 둔다. */
function retargetMeasureWarnings(issues, parsed, kind) {
  const refs = parsed?.measures?.missingRefs;
  if (!refs) return;
  for (let i = issues.length - 1; i >= 0; i--) if (issues[i].code === 'MEASURE_MISSING') issues.splice(i, 1);
  if (kind) for (const ref of refs[kind] ?? []) issues.push(mk('MEASURE_MISSING', 'warn', { ref: { ...ref }, field: kind }));
}

// ---------------------------------------------------------------------------
// 2) 기초 배정 파일로 시작: 파일 하나로 명단·현재 학급·석차/성적·새 학급·기초 배정안
// ---------------------------------------------------------------------------

/**
 * @param {object} parsed parseBasePlan 결과
 * @param {object} o
 * @returns {{ok:boolean, project:object|null, studentNoById:object, issues:Array}}
 */
export function buildProjectFromBasePlan(parsed, {
  projectId, rosterVersion = 'r1', rubricVersion = 'v1', measure = 'auto', sourceLabel = '', importedAt = new Date().toISOString(), sizeTolerance = 0,
  idFactory = (seq) => `stu-${String(seq).padStart(4, '0')}`,
} = {}) {
  const issues = cloneIssues(parsed?.issues);
  const fail = () => ({ ok: false, project: null, studentNoById: {}, issues });
  if (!parsed?.ok) return fail();
  for (const r of parsed.rows) {
    const missing = ['gender', 'classNo', 'number'].filter((f) => !r[f]);
    if (missing.length) issues.push(mk('MISSING_FIELD', 'error', { ref: r.ref, fields: missing }));
  }
  const kind = resolveMeasure(parsed, measure, issues);
  retargetMeasureWarnings(issues, parsed, kind);
  if (issues.some(isErr)) return fail();

  // 학생 ID 는 현재 반·번호 순(양식·시트 순서가 달라도 같은 학생은 같은 ID)
  const rows = [...parsed.rows].sort((a, b) => a.classNo - b.classNo || a.number - b.number || (a.excluded === b.excluded ? 0 : a.excluded ? 1 : -1));
  const grade = (() => { const g = new Set(rows.map((r) => r.grade).filter((x) => Number.isInteger(x))); return g.size === 1 ? [...g][0] : null; })();
  const plan = targetClassPlan(parsed.targetClasses);
  const students = [];
  const assignment = {};
  const studentNoById = {};
  const currentNos = new Set();
  rows.forEach((r, i) => {
    const studentId = idFactory(i + 1);
    currentNos.add(r.classNo);
    const s = { studentId, currentClassId: defaultClassIdOf(r.classNo), currentNumber: r.number, name: r.name, gender: r.gender, score: null };
    if (r.excluded) s.excluded = true;
    else {
      if (kind) { const v = measureValue(r, kind); s.scores = { [subjectOf(kind)]: v }; s.score = v; }
      assignment[studentId] = plan.classIdByKey.get(r.targetKey);
    }
    if (r.studentNo) studentNoById[studentId] = r.studentNo;
    students.push(s);
  });
  const project = {
    kind: 'Project', formatVersion: 1, projectId, rosterVersion, rubricVersion,
    assignmentMode: 'repair',
    currentClasses: [...currentNos].sort((a, b) => a - b).map((n) => ({ currentClassId: defaultClassIdOf(n), label: defaultClassLabelOf(n, grade) })),
    targetClassSettings: { classIds: plan.classIds, classes: plan.classes, genderRule: null },
    students,
    fixedAssignments: [],
    optionalRuleSlots: [],
    academicSettings: academicSettingsFor(kind),
    numberingRule: 'name_ko',
    repairSettings: { ...defaultRepairSettings(), sizeTolerance: [0, 1, 2].includes(sizeTolerance) ? sizeTolerance : 0 },
    baseAssignment: makeBaseAssignment(assignment, { sourceLabel, importedAt }),
  };
  const errors = validateProject(project);
  if (errors.length) { issues.push(mk('PROJECT_INVALID', 'error', { errors })); return fail(); }
  return { ok: true, project, studentNoById, issues };
}

// ---------------------------------------------------------------------------
// 3) 명단 먼저, 기초 배정은 나중: 이미 있는 학생에 연결 → applyBasePlan 으로 반영
// ---------------------------------------------------------------------------

/**
 * 기초 배정 줄을 이미 있는 학생에 연결한다(학생 ID·명단 버전은 바꾸지 않는다).
 * @returns {{ ok, projectId, rosterVersion, assignmentByStudentId, scoresByStudentId|null, academicSettings|null,
 *   targetClasses:[{label,key,classId,count}], matchedBy:{studentNo,seat,name}, issues }}
 */
export function matchBasePlanToProject(parsed, project, { studentNoById = {}, measure = 'auto' } = {}) {
  const issues = cloneIssues(parsed?.issues);
  const out = {
    ok: false, projectId: project?.projectId ?? null, rosterVersion: project?.rosterVersion ?? null,
    assignmentByStudentId: {}, scoresByStudentId: null, academicSettings: null, targetClasses: [], matchedBy: { studentNo: 0, seat: 0, name: 0 }, issues,
  };
  if (!parsed?.ok || !project) return out;
  const kind = resolveMeasure(parsed, measure, issues);
  retargetMeasureWarnings(issues, parsed, kind);
  const all = project.students ?? [];
  const byId = new Map(all.map((s) => [s.studentId, s]));
  const byNo = new Map(Object.entries(studentNoById ?? {}).map(([id, no]) => [String(no).trim(), byId.get(id)]).filter(([, s]) => s));
  const bySeat = new Map();
  for (const s of all) if (!s.excluded) bySeat.set(`${s.currentClassId}#${s.currentNumber}`, s);
  for (const s of all) if (s.excluded && !bySeat.has(`${s.currentClassId}#${s.currentNumber}`)) bySeat.set(`${s.currentClassId}#${s.currentNumber}`, s);
  const byName = new Map();
  for (const s of all) if (!s.excluded) (byName.get(s.name) ?? byName.set(s.name, []).get(s.name)).push(s);
  const classByNo = new Map();
  for (const c of project.currentClasses ?? []) { const n = parseClassNumber(c.label); if (n && !classByNo.has(n)) classByNo.set(n, c.currentClassId); }
  const classIds = new Set((project.currentClasses ?? []).map((c) => c.currentClassId));
  const classIdOfNo = (n) => classByNo.get(n) ?? (classIds.has(defaultClassIdOf(n)) ? defaultClassIdOf(n) : null);

  const plan = targetClassPlan(parsed.targetClasses, 0);
  const linked = new Map(); // studentId -> row
  const attempted = new Set(); // 줄은 있었지만 문제로 연결하지 못한 학생(누락으로 두 번 알리지 않게)
  const scores = {};
  // [F2-A] 학번으로 찾았더라도 그 줄의 현재 반·번호·이름·성별을 명단과 대조한다. 하나라도 다르면 연결하지 않는다.
  const classLabelOf = new Map((project.currentClasses ?? []).map((c) => [c.currentClassId, c.label]));
  const rosterNoOf = new Map(Object.entries(studentNoById ?? {}).map(([id, no]) => [id, String(no).trim()]));
  const sameNo = (a, b) => a === b || a.replace(/^0+(?=\d)/, '') === b.replace(/^0+(?=\d)/, '');
  const seatFieldsDiffer = (r, s) => {
    const out = [];
    if (r.classNo && classIdOfNo(r.classNo) !== s.currentClassId) out.push('classNo');
    if (r.number && r.number !== s.currentNumber) out.push('number');
    return out;
  };
  const seatText = (r, s) => `(파일: ${r.classNo ? `${r.classNo}반` : '반 없음'} ${r.number ? `${r.number}번` : ''} / 명단: ${classLabelOf.get(s.currentClassId) ?? s.currentClassId} ${s.currentNumber}번)`.replace(/\s+\//, ' /');
  for (const r of parsed.rows) {
    const ref = r.ref;
    let s = null;
    let how = null;
    if (r.studentNo && byNo.has(r.studentNo)) {
      s = byNo.get(r.studentNo); how = 'studentNo';
      const seatDiff = seatFieldsDiffer(r, s);
      if (s.name !== r.name) { attempted.add(s.studentId); issues.push(mk('STUDENT_NO_NAME_MISMATCH', 'error', { ref, studentId: s.studentId, ...(seatDiff.length ? { fields: ['name', ...seatDiff] } : {}) })); continue; }
      if (seatDiff.length) {
        const fields = [...seatDiff, ...(r.gender && r.gender !== s.gender ? ['gender'] : [])];
        attempted.add(s.studentId);
        const other = r.classNo && r.number ? bySeat.get(`${classIdOfNo(r.classNo)}#${r.number}`) : null;
        issues.push(mkAt('ID_SEAT_MISMATCH', 'error', whereOf(ref.sheet, [ref.row]),
          `학번은 명단의 학생과 맞는데 ${fields.map((f) => BASE_PLAN_FIELD_LABELS[f]).join('·')} 칸이 다릅니다${seatText(r, s)}.`,
          { ref, studentId: s.studentId, fields, ...(other && other.studentId !== s.studentId ? { seatStudentId: other.studentId } : {}) }));
        continue;
      }
    }
    if (!s && r.classNo && r.number) {
      const cid = classIdOfNo(r.classNo);
      const cand = cid ? bySeat.get(`${cid}#${r.number}`) : null;
      if (cand && cand.name !== r.name) { attempted.add(cand.studentId); issues.push(mk('SEAT_NAME_MISMATCH', 'error', { ref, studentId: cand.studentId })); continue; }
      if (cand) { s = cand; how = 'seat'; }
      else { issues.push(mk('UNMATCHED_ROW', 'error', { ref, name: r.name })); continue; }
    }
    if (!s) {
      const cands = byName.get(r.name) ?? [];
      if (cands.length > 1) { for (const x of cands) attempted.add(x.studentId); issues.push(mk('AMBIGUOUS_NAME', 'error', { ref, name: r.name, studentIds: cands.map((x) => x.studentId) })); continue; }
      if (cands.length === 1) { s = cands[0]; how = 'name'; }
    }
    if (!s) { issues.push(mk('UNMATCHED_ROW', 'error', { ref, name: r.name })); continue; }
    // [F2-A] 반·번호(또는 이름)로 찾았는데 그 줄의 학번이 명단의 그 학생 학번과 다르면(앞자리 0 차이는 같다고 봄) 연결하지 않는다
    if (how !== 'studentNo' && r.studentNo && rosterNoOf.has(s.studentId) && !sameNo(String(r.studentNo).trim(), rosterNoOf.get(s.studentId))) {
      attempted.add(s.studentId);
      issues.push(mkAt('ID_SEAT_MISMATCH', 'error', whereOf(ref.sheet, [ref.row]),
        `${how === 'seat' ? '현재 반·번호' : '이름'}로 찾은 명단 학생과 학번 칸이 다릅니다.`, { ref, studentId: s.studentId, fields: ['studentNo'] }));
      continue;
    }
    if (r.gender && r.gender !== s.gender) { attempted.add(s.studentId); issues.push(mk('GENDER_MISMATCH', 'error', { ref, studentId: s.studentId })); continue; }
    if (linked.has(s.studentId)) {
      const prev = linked.get(s.studentId);
      issues.push(mk(prev.targetKey === r.targetKey ? 'DUPLICATE_ROW_SAME_TARGET' : 'DUPLICATE_ROW_DIFF_TARGET', 'error', { refs: [prev.ref, ref], studentId: s.studentId, name: s.name }));
      continue;
    }
    linked.set(s.studentId, r);
    out.matchedBy[how] += 1;
    if (s.excluded) {
      if (r.targetKey || !r.excluded) issues.push(mk('EXCLUDED_ASSIGNED', 'error', { ref, studentId: s.studentId }));
      continue;
    }
    if (r.excluded) continue; // 파일에서만 제외 표시 → 아래 '누락'으로 잡힌다
    out.assignmentByStudentId[s.studentId] = plan.classIdByKey.get(r.targetKey);
    if (kind) scores[s.studentId] = { [subjectOf(kind)]: measureValue(r, kind) };
  }
  for (const s of activeStudents(project)) {
    if (!Object.prototype.hasOwnProperty.call(out.assignmentByStudentId, s.studentId) && !attempted.has(s.studentId) && !(linked.has(s.studentId) && !linked.get(s.studentId).excluded)) {
      issues.push(mk('MISSING_FROM_PLAN', 'error', { studentId: s.studentId, name: s.name }));
    }
  }
  out.targetClasses = parsed.targetClasses.map((t) => ({ label: t.label, key: t.key, classId: plan.classIdByKey.get(t.key), count: t.count }));
  if (kind) { out.scoresByStudentId = scores; out.academicSettings = academicSettingsFor(kind); }
  out.ok = !issues.some(isErr);
  if (!out.ok) { out.assignmentByStudentId = {}; out.scoresByStudentId = null; }
  return out;
}

/**
 * 연결 결과를 프로젝트에 반영한 "새 프로젝트"를 돌려준다(순수 함수, 받은 project 는 바꾸지 않는다).
 * 학생 ID·rosterVersion 은 그대로(담임 제출 자료가 무효가 되지 않게). 오류가 있으면 아무것도 반영하지 않고 던진다(code 붙임).
 * - assignmentMode='repair', baseAssignment(원본, 지문 포함), targetClassSettings.classes = 기초 배정 반 이름·순서, 필수 정원 = 기초 인원 ± REPAIR_CAPACITY_SLACK([개정 1], sizeTolerance 는 repairSettings 에만 저장)
 * - 석차/성적이 있으면 academicSettings·students[].scores·score 를 바꾼다(없으면 원래 성적 그대로).
 */
export function applyBasePlan(project, matchResult, { sourceLabel = '', sizeTolerance = 0, importedAt = new Date().toISOString() } = {}) {
  const fail = (code, message, extra = {}) => { const e = new Error(message); e.code = code; Object.assign(e, extra); throw e; };
  if (!matchResult?.ok) fail('BASE_PLAN_NOT_OK', '기초 배정안에 고칠 문제가 있어 반영하지 않았습니다.', { issues: matchResult?.issues ?? [] });
  if (matchResult.projectId !== project?.projectId || matchResult.rosterVersion !== project?.rosterVersion) {
    fail('ROSTER_CHANGED', '명단이 바뀌어 기초 배정안 연결을 다시 해야 합니다.');
  }
  const tol = [0, 1, 2].includes(sizeTolerance) ? sizeTolerance : 0;
  const counts = new Map();
  for (const cid of Object.values(matchResult.assignmentByStudentId)) counts.set(cid, (counts.get(cid) ?? 0) + 1);
  const classes = matchResult.targetClasses.map((t) => {
    const n = counts.get(t.classId) ?? 0;
    return { classId: t.classId, name: t.label, minSize: Math.max(0, n - REPAIR_CAPACITY_SLACK), maxSize: n + REPAIR_CAPACITY_SLACK };
  });
  const next = JSON.parse(JSON.stringify(project));
  next.assignmentMode = 'repair';
  next.targetClassSettings = { ...next.targetClassSettings, classIds: classes.map((c) => c.classId), classes };
  if (next.targetClassSettings.genderRule === undefined) next.targetClassSettings.genderRule = null;
  const known = new Set(next.targetClassSettings.classIds);
  const badFixed = (next.fixedAssignments ?? []).filter((f) => !known.has(f.targetClassId));
  if (badFixed.length) fail('FIXED_CLASS_UNKNOWN', BASE_PLAN_ISSUES.FIXED_CLASS_UNKNOWN, { issues: badFixed.map((f) => mk('FIXED_CLASS_UNKNOWN', 'error', { studentId: f.studentId })) });
  if (matchResult.scoresByStudentId && matchResult.academicSettings) {
    next.academicSettings = { ...matchResult.academicSettings, subjects: [...matchResult.academicSettings.subjects] };
    const subj = next.academicSettings.subjects[0];
    for (const s of next.students) {
      delete s.scores;
      if (s.excluded) { s.score = null; continue; }
      const v = matchResult.scoresByStudentId[s.studentId]?.[subj] ?? null;
      s.scores = { [subj]: v };
      s.score = v;
    }
  }
  next.repairSettings = { ...defaultRepairSettings(), ...(project.repairSettings ?? {}), sizeTolerance: tol };
  next.baseAssignment = makeBaseAssignment(matchResult.assignmentByStudentId, { sourceLabel, importedAt });
  const errors = validateProject(next);
  if (errors.length) fail('PROJECT_INVALID', BASE_PLAN_ISSUES.PROJECT_INVALID, { errors });
  return next;
}
