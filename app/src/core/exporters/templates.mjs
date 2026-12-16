// templates.mjs — 가져오기용 엑셀 양식(샘플) 만들기.
// 머리글 한 줄 + 예시 줄 몇 개뿐인 한 시트 파일이다. 예시 이름은 누가 봐도 가짜인 합성 자료만 쓴다.
// 이 파일을 그대로 다시 가져와도 읽히도록(왕복 시험: test/unit/templates.test.mjs) 가져오기가 아는 머리글만 쓴다.

export const TEMPLATE_KINDS = Object.freeze(['roster', 'scores', 'basePlan']);

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const TEMPLATES = Object.freeze({
  // 학년 명단: 반·번호·이름·성별 (+ 전출 등으로 빠지는 학생은 '제외' 칸에 O)
  roster: {
    fileName: '명단_양식.xlsx',
    sheetName: '명단',
    header: ['반', '번호', '이름', '성별', '제외'],
    body: [
      ['1', '1', '예시학생1', '남', ''],
      ['1', '2', '예시학생2', '여', ''],
      ['2', '1', '예시학생3', '여', ''],
      ['2', '2', '예시학생4', '남', 'O'],
    ],
    widths: [6, 6, 14, 6, 8],
  },
  // 성적표: 반·번호·이름 + 과목별 점수(과목 이름과 개수는 자유)
  scores: {
    fileName: '성적표_양식.xlsx',
    sheetName: '성적표',
    header: ['반', '번호', '이름', '국어', '수학', '영어'],
    body: [
      ['1', '1', '예시학생1', '82', '75', '90'],
      ['1', '2', '예시학생2', '91', '88', '79'],
      ['2', '1', '예시학생3', '68', '94', '85'],
    ],
    widths: [6, 6, 14, 8, 8, 8],
  },
  // 기초 반편성안: 현재 반·번호·이름·성별·석차·배정 반 (한 시트 양식)
  basePlan: {
    fileName: '기초반편성_양식.xlsx',
    sheetName: '기초 반편성',
    header: ['반', '번호', '이름', '성별', '석차', '배정 반'],
    body: [
      ['1', '1', '예시학생1', '남', '1', '1반'],
      ['1', '2', '예시학생2', '여', '2', '2반'],
      ['2', '1', '예시학생3', '여', '3', '2반'],
      ['2', '2', '예시학생4', '남', '4', '1반'],
    ],
    widths: [6, 6, 14, 6, 8, 10],
  },
});

/** 양식 내용(머리글·예시 줄). 화면 설명이나 시험에서 쓴다. */
export function templateTable(kind) {
  const t = TEMPLATES[kind];
  if (!t) return null;
  return { fileName: t.fileName, sheetName: t.sheetName, header: [...t.header], body: t.body.map((r) => [...r]) };
}

/**
 * 양식 파일 만들기.
 * @param {'roster'|'scores'|'basePlan'} kind
 * @param {{ XLSX: object }} o SheetJS(호출하는 쪽이 넘긴다)
 * @returns {{ ok:true, bytes:Uint8Array, fileName:string, mimeType:string } | { ok:false, code:string, message:string }}
 */
export function exportTemplate(kind, { XLSX = null } = {}) {
  const t = TEMPLATES[kind];
  if (!t) return { ok: false, code: 'UNKNOWN_TEMPLATE', message: '알 수 없는 양식입니다.' };
  if (!XLSX?.utils?.aoa_to_sheet || !XLSX?.write) return { ok: false, code: 'XLSX_ADAPTER_REQUIRED', message: '엑셀 파일을 만드는 기능을 불러오지 못했습니다.' };
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([t.header, ...t.body]);
  ws['!cols'] = t.widths.map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(wb, ws, t.sheetName);
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return { ok: true, bytes: out instanceof Uint8Array ? out : new Uint8Array(out), fileName: t.fileName, mimeType: XLSX_MIME };
}
