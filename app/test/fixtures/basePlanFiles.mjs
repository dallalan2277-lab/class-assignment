// basePlanFiles.mjs — [G2A W2] 합성(가상) "기초 반편성 엑셀" 생성기. 실제 학생 자료 없음.
// 136명(남 67·여 69), 현재 5개 반 → 기초 배정 5개 반(석차 지그재그) 기준.
// 양식: (가) 한 시트 + '배정 반' 열, (나) 배정 반마다 시트. 머리글 변형(동의어·제목 줄·열 순서)과 문제를 심은 변형을 만든다.
import { mulberry32 } from './synthetic.mjs';

const SURNAMES = ['가상', '모의', '예시', '시험', '연습'];
const SYL = ['가', '나', '다', '라', '마', '바', '사', '아', '자', '차', '카', '타', '파', '하', '도', '루', '미', '서', '윤', '준'];

/**
 * 가상 학생 목록. rank 는 1..total(겹치지 않음), score 는 석차와 반대 방향의 점수, target 은 1..targetClassCount.
 * @returns {Array<{seq, classNo, number, name, gender, studentNo, rank, score, target, excluded}>}
 */
export function makeBaseStudents({ total = 136, male = 67, currentClassCount = 5, targetClassCount = 5, seed = 11 } = {}) {
  const rnd = mulberry32(seed);
  const names = [];
  const used = new Set();
  for (const sn of SURNAMES) for (const a of SYL) for (const b of SYL) {
    const n = `${sn}${a}${b}`;
    if (!used.has(n)) { used.add(n); names.push(n); }
  }
  // 섞기(결정적)
  for (let i = names.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [names[i], names[j]] = [names[j], names[i]]; }
  const genders = Array.from({ length: total }, (_, i) => (i < male ? 'M' : 'F'));
  for (let i = genders.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [genders[i], genders[j]] = [genders[j], genders[i]]; }
  const ranks = Array.from({ length: total }, (_, i) => i + 1);
  for (let i = ranks.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [ranks[i], ranks[j]] = [ranks[j], ranks[i]]; }
  const students = Array.from({ length: total }, (_, i) => ({
    seq: i + 1, classNo: (i % currentClassCount) + 1, number: 0, name: names[i], gender: genders[i],
    studentNo: `2${String((i % currentClassCount) + 1).padStart(2, '0')}${String(i + 1).padStart(3, '0')}`,
    rank: ranks[i], score: Math.round((600 - ranks[i] * 3.5 + rnd() * 2) * 10) / 10, target: 0, excluded: false,
  }));
  // 반 안 번호: 이름 가나다순
  for (let c = 1; c <= currentClassCount; c++) {
    students.filter((s) => s.classNo === c).sort((a, b) => a.name.localeCompare(b.name, 'ko')).forEach((s, i) => { s.number = i + 1; });
  }
  // 기초 배정: 성별마다 석차 지그재그(평가 담당자 방식 흉내)
  let offset = 0;
  for (const g of ['M', 'F']) {
    const list = students.filter((s) => s.gender === g).sort((a, b) => a.rank - b.rank);
    list.forEach((s, i) => {
      const k = targetClassCount;
      const pos = (i + offset) % (2 * k);
      s.target = pos < k ? pos + 1 : 2 * k - pos;
    });
    offset += list.length;
  }
  return students;
}

/** 배정 반 번호 → 파일에 적는 반 이름. style: 'ban'(1반) | 'dash'(2-1) | 'shin'(신 1반) | 'hangul'(가반) | 'num'(1) */
export function targetLabel(n, style = 'ban') {
  if (style === 'dash') return `2-${n}`;
  if (style === 'shin') return `신 ${n}반`;
  if (style === 'hangul') return `${'가나다라마바사아자차'[n - 1]}반`;
  if (style === 'num') return String(n);
  return `${n}반`;
}

export const HEADER_SETS = Object.freeze({
  standard: { grade: '학년', classNo: '반', number: '번호', name: '이름', gender: '성별', studentNo: '학번', rank: '석차', score: null, target: '배정 반' },
  synonyms: { grade: null, classNo: '현재반', number: '번', name: '성명', gender: '남녀', studentNo: null, rank: '등수', score: null, target: '신반' },
  gradeClass: { grade: null, classNo: '1학년 반', number: '번호', name: '이름', gender: '성별', studentNo: null, rank: '전체석차', score: null, target: '2학년 반' },
  scoreOnly: { grade: null, classNo: '이전 반', number: '번호', name: '이름', gender: '성별', studentNo: null, rank: null, score: '총점', target: '편성반' },
  // 문제: '반' 열이 하나뿐(배정 반인지 현재 반인지 알 수 없음)
  bareOnly: { grade: null, classNo: null, number: '번호', name: '이름', gender: '성별', studentNo: null, rank: '석차', score: null, target: '반' },
  // 배정 반마다 시트: 배정 반 열 없음, '반'은 현재 반
  perSheet: { grade: null, classNo: '반', number: '번호', name: '이름', gender: '성별', studentNo: null, rank: '석차', score: null, target: null },
});

const FIELD_ORDER = ['grade', 'classNo', 'number', 'name', 'gender', 'studentNo', 'rank', 'score', 'target'];

function cellsOf(s, field, { labelStyle, classStyle }) {
  switch (field) {
    case 'grade': return '1';
    case 'classNo': return classStyle === 'ban' ? `${s.classNo}반` : String(s.classNo);
    case 'number': return String(s.number);
    case 'name': return s.name;
    case 'gender': return s.gender === 'M' ? '남' : '여';
    case 'studentNo': return s.studentNo;
    case 'rank': return s.rank === null ? '' : String(s.rank);
    case 'score': return s.score === null ? '' : String(s.score);
    case 'target': return s.target ? targetLabel(s.target, labelStyle) : '';
    default: return '';
  }
}

/**
 * (가) 한 시트 양식 2차원 배열.
 * @param {Array} students
 * @param {object} o { headers(HEADER_SETS 키 또는 객체), titleRows:string[][], shuffleSeed, labelStyle, classStyle, includeScore }
 */
export function singleSheetAoa(students, { headers = 'standard', titleRows = [], shuffleSeed = null, labelStyle = 'ban', classStyle = 'num', extraFields = {} } = {}) {
  const h = { ...(typeof headers === 'string' ? HEADER_SETS[headers] : headers), ...extraFields };
  let fields = FIELD_ORDER.filter((f) => h[f]);
  if (shuffleSeed !== null) {
    const rnd = mulberry32(shuffleSeed);
    fields = [...fields];
    for (let i = fields.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [fields[i], fields[j]] = [fields[j], fields[i]]; }
  }
  return [...titleRows, fields.map((f) => h[f]), ...students.map((s) => fields.map((f) => cellsOf(s, f, { labelStyle, classStyle })))];
}

/**
 * (나) 배정 반마다 시트. sheetNameStyle: 'label'(시트 이름 = 반 이름) | 'generic'(Sheet1.. + 표 위 제목에 반 이름)
 * @returns {Array<{name, rows}>}
 */
export function perSheetSheets(students, { headers = 'perSheet', labelStyle = 'ban', sheetNameStyle = 'label', addSummarySheet = true, targetClassCount = null } = {}) {
  const h = typeof headers === 'string' ? HEADER_SETS[headers] : headers;
  const fields = FIELD_ORDER.filter((f) => h[f] && f !== 'target');
  const k = targetClassCount ?? Math.max(...students.map((s) => s.target));
  const sheets = [];
  for (let t = 1; t <= k; t++) {
    const members = students.filter((s) => s.target === t);
    const label = targetLabel(t, labelStyle);
    const title = sheetNameStyle === 'generic' ? [[`2027학년도 ${label} 기초 배정 명단(가상)`], []] : [];
    sheets.push({
      name: sheetNameStyle === 'generic' ? `Sheet${t}` : label,
      rows: [...title, fields.map((f) => h[f]), ...members.map((s) => fields.map((f) => cellsOf(s, f, { labelStyle, classStyle: 'num' })))],
    });
  }
  if (addSummarySheet) {
    sheets.push({ name: '요약', rows: [['반별 인원(가상)'], ['구분', '인원'], ...Array.from({ length: k }, (_, i) => [targetLabel(i + 1, labelStyle), String(students.filter((s) => s.target === i + 1).length)])] });
  }
  return sheets;
}

/** 2차원 배열 → CSV 글(쉼표, 필요하면 따옴표). */
export function aoaToCsv(aoa) {
  const cell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + aoa.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** 시트 목록 → xlsx 바이트(SheetJS 필요). [F2] s.edit(ws, XLSX) 가 있으면 시트를 넣기 전에 칸(표시 형식 등)을 고친다. */
export function sheetsToXlsx(XLSX, sheets) {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) { const ws = XLSX.utils.aoa_to_sheet(s.rows); s.edit?.(ws, XLSX); XLSX.utils.book_append_sheet(wb, ws, s.name); }
  return new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
}

/** 명단(담임 배포용) 2차원 배열: 반·번호·이름·성별(+학번). "명단 먼저" 경로 시험용. */
export function rosterAoa(students, { withStudentNo = false } = {}) {
  return [['반', '번호', '이름', '성별', ...(withStudentNo ? ['학번'] : [])],
    ...students.map((s) => [String(s.classNo), String(s.number), s.name, s.gender === 'M' ? '남' : '여', ...(withStudentNo ? [s.studentNo] : [])])];
}

/**
 * 문제를 심은 학생 목록(복사본). kind:
 *  'homonym'     — 다른 반 두 학생 이름을 같게(동명이인)
 *  'duplicate'   — 한 학생 줄을 다른 배정 반으로 한 번 더
 *  'duplicateSame' — 한 학생 줄을 같은 배정 반으로 한 번 더
 *  'missing'     — 한 학생 줄 빼기(명단 먼저 경로에서 누락)
 *  'nameMismatch'— 한 학생 이름을 바꿈(명단 먼저 경로에서 반·번호는 맞고 이름 다름)
 *  'blankTarget' — 한 학생 배정 반을 빈 칸으로
 *  'genderMismatch' — 한 학생 성별을 바꿈
 *  'extraRow'    — 명단에 없는 학생 줄 추가
 *  'seatDup'     — 다른 이름 학생이 같은 반·번호
 */
export function plantProblem(students, kind, { at = 5 } = {}) {
  const list = students.map((s) => ({ ...s }));
  const s = list[at];
  switch (kind) {
    case 'homonym': { const other = list.find((x) => x.classNo !== s.classNo); other.name = s.name; break; }
    case 'duplicate': list.push({ ...s, target: (s.target % 5) + 1 }); break;
    case 'duplicateSame': list.push({ ...s }); break;
    case 'missing': list.splice(at, 1); break;
    case 'nameMismatch': s.name = '가상바뀜'; break;
    case 'blankTarget': s.target = 0; break;
    case 'genderMismatch': s.gender = s.gender === 'M' ? 'F' : 'M'; break;
    case 'extraRow': list.push({ ...s, name: '가상없음', number: 99, studentNo: '299999' }); break;
    case 'seatDup': { const other = list.find((x) => x.classNo === s.classNo && x !== s); other.number = s.number; break; }
    default: throw new Error(`알 수 없는 문제 종류: ${kind}`);
  }
  return list;
}
