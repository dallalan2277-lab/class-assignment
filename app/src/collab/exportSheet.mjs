import { compareForNumbering } from '../core/projections/projections.mjs';
import { CHANGED_MARK, EXPORT_ERRORS, neutralizeFormula, toCsv } from '../core/exporters/excel.mjs';
import { LIMITS, MARKS } from './cells.mjs';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function failure(...messages) {
  return {
    ok: false, fileName: '', mime: '', data: null, table: { header: [], rows: [] },
    issues: messages.map(message => ({ severity: 'error', message })),
  };
}

function makeTable(students, settings, kind, includeSensitive) {
  // 게시용은 여기 적은 여섯 칸만 쓴다. 학생 문서나 관계를 통째로 복사하지 않는다.
  const columns = [
    ['새 반', s => s.newClass], ['새 번호', (_, n) => n],
    ['이름', s => s.name], ['성별', s => s.gender],
    ['이전 반', s => s.prevClass], ['이전 번호', s => s.number],
  ];
  if (kind === 'teacher') {
    if (students.some(s => s.baseClass != null)) {
      columns.push(['기초 반', s => s.baseClass],
        ['변경', s => s.baseClass != null && s.newClass !== s.baseClass ? CHANGED_MARK : '']);
    }
    if (includeSensitive.includes('grade')) columns.push(['등급', s => s.grade]);
    if (includeSensitive.includes('score')) columns.push([settings?.scoreKind === 'rank' ? '석차' : '성적', s => s.score]);
    if (includeSensitive.includes('marks')) columns.push(...MARKS.map(({ key, label }) => [label, s => s[key] === true ? 'O' : '']));
  }

  const sorted = students.map(s => ({
    student: s, studentId: s.id, name: s.name ?? '',
    currentClassId: `C${s.prevClass}`, currentNumber: s.number,
  })).sort((a, b) => a.student.newClass - b.student.newClass || compareForNumbering(a, b));

  let number = 0;
  const rows = sorted.map(({ student }, i) => {
    if (student.newClass !== sorted[i - 1]?.student.newClass) number = 0;
    number++;
    return columns.map(([, value]) => neutralizeFormula(value(student, number) ?? ''));
  });
  return { header: columns.map(([label]) => label), rows };
}

export async function buildExport({ students, settings }, { kind, format, XLSX = null, includeSensitive = [] } = {}) {
  if (kind !== 'teacher' && kind !== 'public') return failure(EXPORT_ERRORS.UNKNOWN_KIND);
  if (format !== 'xlsx' && format !== 'csv') return failure(EXPORT_ERRORS.UNKNOWN_FORMAT);
  if (!students.length) return failure(EXPORT_ERRORS.EMPTY_EXPORT);
  const problems = [];
  students.forEach((s, i) => {
    const who = `${s.prevClass ?? '?'}반 ${s.number ?? '?'}번 ${s.name || `(${i + 1}번째 학생)`}`;
    if (s.newClass == null || s.newClass === '') problems.push(`${who} 학생의 새 반이 비어 있습니다.`);
    else if (!Number.isInteger(s.newClass) || s.newClass < 1 || s.newClass > LIMITS.classMax) {
      problems.push(`${who} 학생의 새 반을 1~${LIMITS.classMax} 사이 정수로 입력해 주세요.`);
    }
  });
  if (problems.length) return failure(...problems);

  const table = makeTable(students, settings, kind, includeSensitive);
  const label = kind === 'teacher' ? '교사용' : '게시용';
  const fileName = `반편성_${label}.${format}`;
  if (format === 'csv') {
    const data = toCsv({ header: table.header, body: table.rows });
    // CSV는 다시 읽을 때 모든 칸이 글자다. 음수 등급은 숫자로 기록한 뒤 변환한다.
    return { ok: true, fileName, mime: 'text/csv;charset=utf-8', data,
      table: { header: table.header, rows: table.rows.map(row => row.map(String)) }, issues: [] };
  }
  if (!XLSX?.utils?.aoa_to_sheet || !XLSX.write) return failure(EXPORT_ERRORS.XLSX_ADAPTER_REQUIRED);
  try {
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([table.header, ...table.rows]);
    XLSX.utils.book_append_sheet(book, sheet, label);
    const data = new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }));
    return { ok: true, fileName, mime: XLSX_MIME, data, table, issues: [] };
  } catch {
    return failure('엑셀 파일을 만들지 못했습니다. CSV로 내보내 주세요.');
  }
}
