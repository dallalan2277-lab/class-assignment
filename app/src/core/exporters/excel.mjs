// excel.mjs — 확정 결과 내보내기 (교사용 / 게시용) : CSV(UTF-8 BOM) 기본, 엑셀(.xlsx)은 호출하는 쪽이 SheetJS 를 넘길 때만
// 원칙(05 §4.7):
//  - 내보내기 직전에 반드시 누출 검사(scanForLeaks)를 한다. 하나라도 걸리면 파일을 만들지 않는다(LEAK_BLOCKED, 바이트 없음).
//  - 게시용: 새 반·새 번호·이름만. 교사용: + 성별·이전 반·이전 번호. 등급·성적은 학교가 승인한 항목만(approvedSensitiveFields).
//  - 엑셀 수식 주입 방지: = + - @ 로 시작하는 글자 칸 앞에 ' 를 붙인다.
// 순수 ESM — 외부 패키지를 직접 불러오지 않는다(XLSX 는 주입). 만든 바이트는 호출하는 쪽이 내려받기로만 쓴다(서버 전송 없음).
import { teacherExcelRows, publicExcelRows, scanForLeaks, TEACHER_EXCEL_SENSITIVE_OPTIONS } from '../projections/projections.mjs';

export const EXPORT_KINDS = Object.freeze(['teacher', 'public']);
export const EXPORT_FORMATS = Object.freeze(['csv', 'xlsx']);

/** 열 머리글(한국어). 순서도 이 순서. */
export const EXPORT_COLUMN_LABELS = Object.freeze({
  newClassId: '새 반', newNumber: '새 번호', name: '이름', gender: '성별', currentClassId: '이전 반', currentNumber: '이전 번호',
  schoolLifeGrade: '학교생활 종합 등급', score: '성적',
});
const COLUMN_ORDER = Object.keys(EXPORT_COLUMN_LABELS);

export const EXPORT_ERRORS = Object.freeze({
  LEAK_BLOCKED: '내보낼 자료에 들어가면 안 되는 항목이 있어 파일을 만들지 않았습니다.',
  XLSX_ADAPTER_REQUIRED: '엑셀 파일을 만드는 기능이 준비되지 않았습니다. CSV 로 내보내 주세요.',
  UNKNOWN_FORMAT: '알 수 없는 파일 형식입니다.',
  UNKNOWN_KIND: '알 수 없는 내보내기 종류입니다.',
  EMPTY_EXPORT: '내보낼 학생이 없습니다.',
});

/** 교사용 줄(원래 항목 이름). approvedSensitiveFields 는 학교 승인 항목만. */
export function buildTeacherExportRows(hostState, { approvedSensitiveFields = [] } = {}) {
  return teacherExcelRows(hostState, { approvedSensitiveFields });
}

/** 게시용 줄(새 반·새 번호·이름만). */
export function buildPublicExportRows(hostState) {
  return publicExcelRows(hostState);
}

/** 반 ID → 화면 이름. 새 반(targetClassSettings.classes[].name)과 이전 반(currentClasses[].label)은 따로 둔다(ID 가 겹쳐도 섞이지 않게). */
function classNameMaps(hostState) {
  const target = new Map();
  const current = new Map();
  for (const c of hostState?.project?.targetClassSettings?.classes ?? []) if (c?.name) target.set(c.classId, c.name);
  for (const c of hostState?.project?.currentClasses ?? []) if (c?.label) current.set(c.currentClassId, c.label);
  return { target, current };
}

const GENDER_LABEL = { M: '남', F: '여' };

/** 줄 → 표(머리글 + 값). 값은 사람이 읽는 글자로(성별 남/여, 반 이름). 누락 성적은 빈 칸(0 아님). */
export function rowsToTable(rows, hostState = null) {
  const cols = COLUMN_ORDER.filter((k) => rows.some((r) => Object.prototype.hasOwnProperty.call(r, k)));
  const names = classNameMaps(hostState);
  const body = rows.map((r) => cols.map((k) => {
    const v = r[k];
    if (v === null || v === undefined) return '';
    if (k === 'gender') return GENDER_LABEL[v] ?? String(v);
    if (k === 'newClassId') return names.target.get(v) ?? v;
    if (k === 'currentClassId') return names.current.get(v) ?? v;
    return v;
  }));
  return { header: cols.map((k) => EXPORT_COLUMN_LABELS[k]), keys: cols, body };
}

/** 엑셀 수식 주입 방지. */
export function neutralizeFormula(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

function csvCell(v) {
  const s = String(neutralizeFormula(v));
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 표 → CSV 글(UTF-8 BOM, CRLF — 한글 엑셀에서 바로 열림). */
export function toCsv(table) {
  const lines = [table.header, ...table.body].map((r) => r.map(csvCell).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/**
 * 내보내기(누출 검사 → 파일 바이트).
 * @param {object} hostState { project, snapshot, plan }
 * @param {object} o
 * @param {'teacher'|'public'} o.kind
 * @param {'csv'|'xlsx'} [o.format]
 * @param {string[]} [o.approvedSensitiveFields] 교사용만, 학교 승인 항목
 * @param {object} [o.XLSX] SheetJS (xlsx 일 때)
 * @param {Array} [o.sentinels] 시험용 표식 값
 * @param {Function} [o.rowsOverride] 시험용: 줄을 바꿔 끼워 누출 차단을 확인
 * @returns {{ok:true, bytes:Uint8Array, mimeType:string, fileName:string, rowCount:number, columns:string[]} | {ok:false, code:string, message:string, violations?:Array}}
 */
export function exportAssignment(hostState, { kind, format = 'csv', approvedSensitiveFields = [], XLSX = null, sentinels = [], fileBaseName = null, rowsOverride = null } = {}) {
  if (!EXPORT_KINDS.includes(kind)) return { ok: false, code: 'UNKNOWN_KIND', message: EXPORT_ERRORS.UNKNOWN_KIND };
  if (!EXPORT_FORMATS.includes(format)) return { ok: false, code: 'UNKNOWN_FORMAT', message: EXPORT_ERRORS.UNKNOWN_FORMAT };
  if (kind === 'public' && approvedSensitiveFields.length) {
    return { ok: false, code: 'LEAK_BLOCKED', message: EXPORT_ERRORS.LEAK_BLOCKED, violations: approvedSensitiveFields.map((k) => ({ code: 'FORBIDDEN_KEY', key: k, path: k })) };
  }
  let rows;
  try {
    rows = kind === 'teacher' ? buildTeacherExportRows(hostState, { approvedSensitiveFields }) : buildPublicExportRows(hostState);
  } catch (e) {
    return { ok: false, code: e.code ?? 'EXPORT_FAILED', message: e.message };
  }
  if (rowsOverride) rows = rowsOverride(rows);
  // ① 누출 검사(필수). 교사용은 승인한 민감 항목만 허용.
  const allow = kind === 'teacher' ? approvedSensitiveFields.filter((k) => TEACHER_EXCEL_SENSITIVE_OPTIONS.includes(k)) : [];
  const scan = scanForLeaks(rows, kind === 'teacher' ? 'teacherExcel' : 'publicExcel', { allowKeys: allow, extraAllowedKeys: allow, sentinels });
  if (!scan.ok) return { ok: false, code: 'LEAK_BLOCKED', message: EXPORT_ERRORS.LEAK_BLOCKED, violations: scan.violations };
  if (!rows.length) return { ok: false, code: 'EMPTY_EXPORT', message: EXPORT_ERRORS.EMPTY_EXPORT };
  // ② 파일 만들기
  const table = rowsToTable(rows, hostState);
  const base = fileBaseName ?? (kind === 'teacher' ? '반편성_교사용' : '반편성_게시용');
  if (format === 'csv') {
    return { ok: true, bytes: new TextEncoder().encode(toCsv(table)), mimeType: 'text/csv;charset=utf-8', fileName: `${base}.csv`, rowCount: rows.length, columns: table.header };
  }
  if (!XLSX?.utils?.aoa_to_sheet || !XLSX?.write) return { ok: false, code: 'XLSX_ADAPTER_REQUIRED', message: EXPORT_ERRORS.XLSX_ADAPTER_REQUIRED };
  const aoa = [table.header, ...table.body.map((r) => r.map(neutralizeFormula))];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, kind === 'teacher' ? '교사용' : '게시용');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const bytes = out instanceof Uint8Array ? out : new Uint8Array(out);
  return { ok: true, bytes, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName: `${base}.xlsx`, rowCount: rows.length, columns: table.header };
}
