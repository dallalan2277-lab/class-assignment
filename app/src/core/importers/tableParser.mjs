// tableParser.mjs — 명단·성적 표 읽기 (CSV / TSV / 엑셀에서 복사해 붙여 넣은 글 / 선택: SheetJS 로 연 엑셀 파일)
// 지원: 따옴표로 감싼 칸, 칸 안 줄바꿈("..."), 따옴표 두 번("")은 따옴표 하나, UTF-8 BOM 제거, CRLF/LF/CR 줄끝,
//       구분자 자동 판별(탭 > 쉼표 > 세미콜론), 빈 줄 건너뛰기, 머리글 줄 자동 찾기.
// 엑셀(.xlsx) 파일은 호출하는 쪽이 SheetJS(XLSX) 객체를 넘겨줄 때만 읽는다(이 파일은 외부 패키지를 직접 불러오지 않는다).
// 순수 ESM — 브라우저 TextDecoder 만 쓴다. 파일 내용은 어디에도 보내거나 저장하지 않는다.

export const TABLE_ERRORS = Object.freeze({
  EMPTY_TABLE: '표에 내용이 없습니다.',
  UNTERMINATED_QUOTE: '따옴표(")가 닫히지 않은 칸이 있습니다. 파일을 다시 저장해 주세요.',
  XLSX_ADAPTER_REQUIRED: '엑셀 파일을 읽는 기능이 준비되지 않았습니다. 엑셀에서 CSV 로 저장하거나 표를 복사해 붙여 넣어 주세요.',
  XLSX_READ_FAILED: '엑셀 파일을 열지 못했습니다. 파일이 손상되었거나 암호가 걸려 있을 수 있습니다.',
  NO_SHEET: '엑셀 파일에 시트가 없습니다.',
  UNKNOWN_SHEET: '지정한 시트를 찾지 못했습니다.',
  DECODE_FAILED: '파일 글자를 읽지 못했습니다(UTF-8 또는 EUC-KR 이 아님).',
});

function fail(code, extra = {}) { return { ok: false, code, message: TABLE_ERRORS[code], ...extra }; }

/** 글 첫머리 BOM(﻿) 제거. */
export function stripBom(text) {
  return typeof text === 'string' && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** 따옴표 밖의 첫 줄(최대 몇 줄)에서 가장 많이 나온 구분자. 기본 쉼표. */
export function detectDelimiter(text) {
  const sample = String(text).slice(0, 20000);
  const counts = { '\t': 0, ',': 0, ';': 0 };
  let inQ = false, lines = 0;
  for (let i = 0; i < sample.length && lines < 20; i++) {
    const c = sample[i];
    if (c === '"') inQ = !inQ;
    else if (!inQ && (c === '\n' || c === '\r')) lines += 1;
    else if (!inQ && c in counts) counts[c] += 1;
  }
  if (counts['\t'] > 0 && counts['\t'] >= counts[',']) return '\t'; // 엑셀에서 복사·붙여넣기는 탭
  if (counts[','] >= counts[';'] && counts[','] > 0) return ',';
  if (counts[';'] > 0) return ';';
  return ',';
}

/**
 * 구분자 글을 2차원 배열(문자열)로. 칸 앞뒤 공백은 그대로 두고(값 정리는 가져오기 단계에서), 완전히 빈 줄은 뺀다.
 * rowNumbers[i] 는 rows[i] 가 원본에서 몇 번째 줄(레코드)인지(1부터, 빈 줄도 셈 — 엑셀에서 연 행 번호와 같음).
 * @returns {{ok:true, rows:string[][], rowNumbers:number[], delimiter:string} | {ok:false, code:string}}
 */
export function parseDelimited(text, { delimiter = null } = {}) {
  const src = stripBom(String(text ?? ''));
  const d = delimiter ?? detectDelimiter(src);
  const rows = [];
  const rowNumbers = [];
  let record = 0;
  let row = [], field = '', inQ = false, fieldStarted = false;
  const endField = () => { row.push(field); field = ''; fieldStarted = false; };
  const endRow = () => { endField(); record += 1; if (row.some((v) => v.trim() !== '')) { rows.push(row); rowNumbers.push(record); } row = []; };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQ) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; } else inQ = false;
      } else field += c;
      continue;
    }
    if (c === '"' && !fieldStarted && field === '') { inQ = true; fieldStarted = true; continue; }
    if (c === d) { endField(); continue; }
    if (c === '\r') { if (src[i + 1] === '\n') i += 1; endRow(); continue; }
    if (c === '\n') { endRow(); continue; }
    field += c; fieldStarted = true;
  }
  if (inQ) return fail('UNTERMINATED_QUOTE');
  if (field !== '' || row.length) endRow();
  if (!rows.length) return fail('EMPTY_TABLE');
  return { ok: true, rows, rowNumbers, delimiter: d };
}

/** 파일 바이트가 엑셀(.xlsx = zip) 인가: 'PK\x03\x04'. */
export function looksLikeXlsx(bytes) {
  return bytes instanceof Uint8Array && bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/** 바이트 → 글. UTF-8(BOM 포함)을 먼저, 깨지면 EUC-KR(옛 한글 엑셀 CSV) 로 다시 읽는다. */
export function decodeText(bytes) {
  try {
    return { ok: true, text: stripBom(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), encoding: 'utf-8' };
  } catch { /* 아래에서 EUC-KR */ }
  try {
    return { ok: true, text: stripBom(new TextDecoder('euc-kr', { fatal: true }).decode(bytes)), encoding: 'euc-kr' };
  } catch {
    return fail('DECODE_FAILED');
  }
}

/** SheetJS 로 연 통합문서(workbook)의 한 시트를 2차원 배열로(선택 어댑터). 숫자는 문자열로 바꾼다. */
export function sheetRowsFromWorkbook(workbook, XLSX, { sheetName = null } = {}) {
  if (!XLSX?.utils?.sheet_to_json) return fail('XLSX_ADAPTER_REQUIRED');
  const names = workbook?.SheetNames ?? [];
  if (!names.length) return fail('NO_SHEET');
  const name = sheetName ?? names[0];
  const sheet = workbook.Sheets?.[name];
  if (!sheet) return fail('UNKNOWN_SHEET', { sheetNames: [...names] });
  // 빈 행도 받아 원래 엑셀 행 번호를 지킨다(시트가 3행부터 시작하면 그 위치부터)
  const raw = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '', blankrows: true });
  let firstRow = 1;
  try { if (sheet['!ref'] && XLSX.utils.decode_range) firstRow = XLSX.utils.decode_range(sheet['!ref']).s.r + 1; } catch { firstRow = 1; }
  const rows = [];
  const rowNumbers = [];
  raw.forEach((r, i) => {
    const cells = (Array.isArray(r) ? r : []).map((v) => (v == null ? '' : String(v)));
    if (cells.some((v) => v.trim() !== '')) { rows.push(cells); rowNumbers.push(firstRow + i); }
  });
  if (!rows.length) return fail('EMPTY_TABLE');
  return { ok: true, rows, rowNumbers, sheetName: name, sheetNames: [...names] };
}

/**
 * 어떤 입력이든 2차원 배열로: 문자열(붙여넣기·CSV 글) / Uint8Array·ArrayBuffer(파일).
 * 엑셀 바이트는 opts.XLSX 를 넘겨야 읽는다(없으면 XLSX_ADAPTER_REQUIRED).
 */
export function readTable(input, { XLSX = null, sheetName = null, delimiter = null } = {}) {
  if (typeof input === 'string') return parseDelimited(input, { delimiter });
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : input;
  if (!(bytes instanceof Uint8Array)) return fail('EMPTY_TABLE');
  if (looksLikeXlsx(bytes)) {
    if (!XLSX?.read) return fail('XLSX_ADAPTER_REQUIRED');
    let wb;
    try { wb = XLSX.read(bytes, { type: 'array' }); } catch { return fail('XLSX_READ_FAILED'); }
    return sheetRowsFromWorkbook(wb, XLSX, { sheetName });
  }
  const dec = decodeText(bytes);
  if (!dec.ok) return dec;
  const r = parseDelimited(dec.text, { delimiter });
  return r.ok ? { ...r, encoding: dec.encoding } : r;
}

/** 머리글 비교용 정리: 공백·괄호·밑줄·점 제거, 소문자. */
export function normalizeHeader(h) {
  return String(h ?? '').replace(/﻿/g, '').replace(/[\s()[\]{}_.\-·:/]/g, '').toLowerCase();
}

/**
 * 머리글 줄 찾기: 위쪽 몇 줄 중 알려진 머리글 이름이 가장 많이 맞는 줄(학교 엑셀은 제목 줄이 먼저 있는 경우가 많다).
 * @param {string[][]} rows
 * @param {(cell:string)=>boolean} isKnownHeader
 */
export function findHeaderRow(rows, isKnownHeader, { maxScan = 10 } = {}) {
  let best = 0, bestScore = -1;
  for (let i = 0; i < Math.min(rows.length, maxScan); i++) {
    const score = rows[i].filter((c) => isKnownHeader(c)).length;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return { index: best, score: Math.max(bestScore, 0) };
}

/**
 * 머리글 줄 다음부터 각 줄을 칸 번호 배열로. rowNumber 는 교사에게 보여 주는 원본 행 번호
 * (rowNumbers 가 있으면 그것 — 빈 줄을 건너뛰어도 원본 엑셀/CSV 행 번호와 같음, 없으면 배열 위치+1).
 */
export function dataRowsAfter(rows, headerIndex, rowNumbers = null) {
  const out = [];
  for (let i = headerIndex + 1; i < rows.length; i++) out.push({ rowNumber: rowNumbers?.[i] ?? i + 1, cells: rows[i] });
  return out;
}
