import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseDelimited } from '../../src/core/importers/tableParser.mjs';
import { buildExport } from '../../src/collab/exportSheet.mjs';

const header = ['새 반', '새 번호', '이름', '성별', '이전 반', '이전 번호'];
const students = ['가상나', '가상가', '가상가', '가상,"라"'].map((name, i) => ({
  id: '학생' + i, name, prevClass: [1, 2, 1, 1][i], number: i + 1, gender: i % 2 ? '남' : '여',
  score: [980.25, null, 0, 45][i], grade: [-3, null, 3, 0][i], note: '비공개메모', ...(i === 1 ? { multicultural: true, specialClass: false } : {}),
  newClass: i === 3 ? 10 : 2, baseClass: [9, 2, null, 10][i],
}));
const input = {
  students, settings: { classCount: 10, scoreKind: 'score' },
  relations: [{ type: 'must_separate', members: ['학생0', '학생3'], note: '비공개관계' }],
};
test('교사용 내보내기에서 -4 등급을 보존한다', async () => {
  for (const format of ['xlsx', 'csv']) {
    const data = { ...input, students: [{ ...students[0], grade: -4 }] };
    const result = await buildExport(data, { kind: 'teacher', format, XLSX, includeSensitive: ['grade'] });
    const [columns, row] = readBack(result, format);
    assert.equal(String(row[columns.indexOf('등급')]), '-4');
  }
});

function readBack(result, format) {
  assert.ok(result.ok);
  assert.ok(result.fileName.endsWith('.' + format));
  let grid;
  if (format === 'xlsx') {
    assert.ok(result.data instanceof Uint8Array);
    const book = XLSX.read(result.data);
    assert.equal(book.SheetNames.length, 1);
    const sheet = book.Sheets[book.SheetNames[0]];
    assert.ok(Object.values(sheet).every(cell => !cell.f));
    grid = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true });
  } else {
    assert.equal(result.data[0], '\uFEFF');
    grid = parseDelimited(result.data).rows;
  }
  assert.deepEqual(grid, [result.table.header, ...result.table.rows]);
  return grid;
}

for (const format of ['xlsx', 'csv']) {
  test(`게시용 ${format}은 승인 목록과 무관하게 여섯 열뿐이고 새 반별 가나다순·동명이인 순서와 번호가 맞는다`, async () => {
    const result = await buildExport(input, { kind: 'public', format, XLSX,
      includeSensitive: ['grade', 'score', 'note', 'relations', 'baseClass', 'marks'] });
    const grid = readBack(result, format);
    assert.deepEqual(grid.map(row => row.map(String)), [
      header,
      ['2', '1', '가상가', '여', '1', '3'],
      ['2', '2', '가상가', '남', '2', '2'],
      ['2', '3', '가상나', '여', '1', '1'],
      ['10', '1', '가상,"라"', '남', '1', '4'],
    ]);
    assert.doesNotMatch(JSON.stringify(grid), /등급|성적|메모|관계|다문화|특수반|기초|변경|980|-3|must_separate/);
    assert.equal(students[0].name, '가상나');
  });

  test(`교사용 ${format}의 기초 반·변경·승인 열만 포함하고 미확인과 0, 음수 등급을 구별한다`, async () => {
    const result = await buildExport(input, { kind: 'teacher', format, XLSX, includeSensitive: ['score', 'grade', 'note'] });
    const grid = readBack(result, format);
    assert.deepEqual(grid[0], header.concat('기초 반', '변경', '등급', '성적'));
    assert.deepEqual(grid.slice(1).map(r => r.slice(6).map(String)), [
      ['', '', '3', '0'], ['2', '', '', ''], ['9', '변경', '-3', '980.25'], ['10', '', '0', '45'],
    ]);
    assert.doesNotMatch(JSON.stringify(grid), /메모|관계/);
  });

  test(`${format}의 = + - @ 로 시작하는 이름은 수식이 될 수 없고 다시 읽은 표가 일치한다`, async () => {
    const names = ['=1+2', '+가상', '-가상', '@가상'];
    const items = students.map((s, i) => ({ ...s, name: names[i] }));
    const result = await buildExport({ students: items }, { kind: 'public', format, XLSX });
    const grid = readBack(result, format);
    assert.deepEqual(grid.slice(1).map(r => r[2]).sort(), names.map(name => "'" + name).sort());
  });
}

test('교사용도 기본은 민감 열을 빼고 기초 반이 전혀 없으면 변경 열을 뺀다', async () => {
  const options = { kind: 'teacher', format: 'csv' };
  const data = { students: students.map(s => ({ ...s, baseClass: null })), settings: { scoreKind: 'rank' } };
  assert.deepEqual((await buildExport(data, options)).table.header, header);
  assert.deepEqual((await buildExport(data, { ...options, includeSensitive: ['score'] })).table.header, header.concat('석차'));
  assert.deepEqual((await buildExport(input, options)).table.header, header.concat('기초 반', '변경'));
});

test('교사용에 다문화·특수반을 고르면 표시한 학생만 O로 적는다', async () => {
  const result = await buildExport(input, { kind: 'teacher', format: 'csv', includeSensitive: ['marks'] });
  assert.deepEqual(result.table.header.slice(-2), ['다문화', '특수반']);
  assert.deepEqual(result.table.rows.map(r => r.slice(-2)), [['', ''], ['O', ''], ['', ''], ['', '']]);
});

test('새 반이 비거나 범위 밖이면 모든 해당 학생을 알리고 파일과 표는 만들지 않는다', async () => {
  const items = students.map((s, i) => ({ ...s, newClass: [null, 0, 31, 2][i] }));
  const result = await buildExport({ students: items }, { kind: 'public', format: 'csv' });
  assert.equal(result.ok, false);
  assert.equal(result.data, null);
  assert.deepEqual(result.table.rows, []);
  assert.equal(result.issues.length, 3);
  assert.match(result.issues[0].message, /가상나.*비어/);
});

test('학생 없음·엑셀 도구 없음·잘못된 종류나 형식은 오류로 반환한다', async () => {
  for (const [data, kind, format] of [
    [{ students: [] }, 'public', 'csv'], [input, 'teacher', 'xlsx'],
    [input, '기타', 'csv'], [input, 'public', 'pdf'],
  ]) {
    const result = await buildExport(data, { kind, format });
    assert.equal(result.ok, false);
    assert.equal(result.issues[0].severity, 'error');
    assert.equal(result.data, null);
  }
});
