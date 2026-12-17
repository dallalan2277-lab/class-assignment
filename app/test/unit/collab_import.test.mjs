import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseForSheet, matchBaseToStudents, templateFor } from '../../src/collab/importSheet.mjs';

const header = ['반', '번호', '이름', '성별'];
const one = [1, 1, '가상가', '남'];
const two = [1, 2, '가상나', '여'];
const students = [one, two].map(([prevClass, number, name, gender], i) => ({
  id: 's' + i, prevClass, number, name, gender, grade: null, score: 85, note: '', newClass: null,
}));
function workbook(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}
function blocked(result, pattern) {
  assert.equal(result.ok, false);
  assert.deepEqual(result.rows ?? result.updates, []);
  const issue = result.issues.find(i => i.severity === 'error' && pattern.test(i.message));
  assert.ok(issue, JSON.stringify(result.issues));
  return issue;
}

test('빈 글·빈 파일·머리글뿐인 표·잘못된 CSV에는 반영할 줄이 없다', async () => {
  for (const input of ['', new Uint8Array(), header.join(','), '반,번호,이름,성별\n1,1,"가상,남']) {
    blocked(await parseForSheet(input), /[가-힣]/);
  }
  const bytes = workbook({ 학년명단: [header, one] });
  blocked(await parseForSheet(bytes), /엑셀/);
});

test('탭 붙여넣기에서 제목·전각 숫자·성별 표기·결시·0점과 반별 인원을 읽는다', async () => {
  const p = await parseForSheet('학년 명단\n이전 반\t이전 번호\t성명\t남녀\t성적\n０２반\t０１번\t가상가\tM\t９０．５점\n1\t2\t가상나\t여학생\t결시\n2\t3\t가상다\t여\t0');
  assert.equal(p.ok, true);
  assert.equal(p.kind, 'roster');
  assert.equal(p.classCount, null);
  assert.equal(p.scoreKind, 'score');
  assert.deepEqual(p.rows[0], { prevClass: 2, number: 1, name: '가상가', gender: '남', score: 90.5, baseClass: null });
  assert.deepEqual(p.rows.map(r => r.score), [90.5, null, 0]);
  assert.deepEqual(p.summary, { students: 3, classes: [{ prevClass: 1, count: 1 }, { prevClass: 2, count: 2 }], baseClasses: [] });
});

test('한글 시트와 빈 줄 뒤의 원래 오류 위치를 보존하고 한 줄도 반영하지 않는다', async () => {
  const input = workbook({ 학년학생명단: [['명단'], [], header, one, [], [1, 1, '가상다', '여']] });
  const p = await parseForSheet(new Uint8Array(input), { XLSX });
  assert.deepEqual(blocked(p, /번호/).ref, { sheet: '학년학생명단', row: 6 });
});

test('두 명단 시트 사이의 같은 반·번호도 중복이다', async () => {
  const p = await parseForSheet(workbook({ 앞쪽: [header, one], 뒤쪽: [header, one] }), { XLSX });
  assert.deepEqual(blocked(p, /번호/).ref, { sheet: '뒤쪽', row: 2 });
});

test('반별 시트·요약 시트·숫자 표시 형식, 석차 우선과 실제 반 번호를 유지한다', async () => {
  const h = [...header, '성적', '석차'];
  const p = await parseForSheet(workbook({
    학년요약: [['합계', '인원'], ['학년', 2]],
    '새 ４반': [h, [...two, 98, 1]],
    '새 ２반': [['학생 명단'], h, [1, { t: 'n', v: 1, z: '000' }, '가상가', '남', 84, '２등']],
  }), { XLSX });
  assert.equal(p.ok, true);
  assert.equal(p.kind, 'basePlan');
  assert.equal(p.classCount, 2);
  assert.equal(p.scoreKind, 'rank');
  assert.deepEqual(p.summary.baseClasses, [{ baseClass: 2, count: 1 }, { baseClass: 4, count: 1 }]);
  assert.deepEqual(p.rows.map(r => r.score), [1, 2]);
  const result = matchBaseToStudents(p, students);
  assert.equal(result.ok, true);
  assert.deepEqual(result.updates, [
    { id: 's0', baseClass: 2, newClass: 2, score: 2 },
    { id: 's1', baseClass: 4, newClass: 4, score: 1 },
  ]);
});

test('CSV 바이트의 새 반 열과 성적을 읽고 빈 성적은 기존 점수를 덮지 않는다', async () => {
  const p = await parseForSheet(new TextEncoder().encode('반,번호,이름,성별,점수,새 반\n1,1,가상가,남,0,２반\n1,2,가상나,여,,1'));
  assert.equal(p.ok, true);
  assert.equal(p.scoreKind, 'score');
  assert.deepEqual(matchBaseToStudents(p, students).updates, [
    { id: 's0', baseClass: 2, newClass: 2, score: 0 }, { id: 's1', baseClass: 1, newClass: 1 },
  ]);
});

test('명단과 배정안의 범위 밖 값·필수 칸 누락·잘못된 성별을 막는다', async () => {
  for (const [bad, pattern] of [
    [[31, 1, '가상가', '남', 100], /반/], [[1, 100, '가상가', '남', 100], /번호/],
    [[1, 1, '가'.repeat(41), '남', 0], /이름/], [[1, 1, '가상가', 'X', 0], /성별/],
    [[1, 1, '가상가', '', 0], /성별/], [[1, 1, '', '남', 0], /빈 칸|이름/],
    [[...one, -1], /성적/], [[...one, 1000.1], /성적/], [[...one, '미정'], /성적/],
  ]) {
    for (const base of [false, true]) {
      const t = [header.concat('성적'), bad, [...two, 1000]].map((r, i) => base ? r.concat(['배정 반', 1, 2][i]) : r);
      assert.equal(blocked(await parseForSheet(t.map(r => r.join(',')).join('\n')), pattern).ref.row, 2);
    }
  }
  for (const value of ['', '0', '31', '1.5', '-1', '-1반', '1.5반']) {
    const p = await parseForSheet(`반,번호,이름,성별,배정 반\n1,1,가상가,남,${value}\n1,2,가상나,여,2`);
    blocked(p, /반/);
  }
});

test('반 값의 일부만 읽거나 덜 쓴 학생을 합계 줄로 처리하지 않는다', async () => {
  blocked(await parseForSheet('반,번호,이름,성별\n1.5,1,가상가,남'), /반/);
  const input = '반,번호,이름,성별,배정 반\n1,1,가상가,남,2\n1,2,가상나,여,1';
  const issue = blocked(await parseForSheet(input + '\n\n1,,,,2'), /학생 줄/);
  assert.equal(issue.ref.row, 5);
  assert.equal((await parseForSheet(input + '\n,,합계,,2')).ok, true);
});

test('명단의 석차 열·동명이인·제외 표시와 이전 반 번호가 없는 이름 연결을 구분한다', async () => {
  const p = await parseForSheet('반,번호,이름,성별,석차,제외\n1,1,가상가,남,２,\n2,1,가상가,여,1,\n1,3,가상다,여,,O');
  assert.equal(p.ok, true);
  assert.deepEqual(p.rows.map(r => r.score), [2, 1]);
  assert.equal(p.scoreKind, 'rank');
  assert.ok(p.issues.some(i => i.severity === 'warn' && /동명이인/.test(i.message)));
  const plan = { ok: true, kind: 'basePlan', rows: students.map((s, i) => ({ name: s.name, baseClass: i + 1 })), issues: [] };
  assert.deepEqual(matchBaseToStudents(plan, students).updates, [
    { id: 's0', baseClass: 1, newClass: 1 }, { id: 's1', baseClass: 2, newClass: 2 },
  ]);
});

test('동명이인은 반·번호로만 구분하고 이름만 있으면 연결하지 않는다', async () => {
  const p = await parseForSheet('반,번호,이름,성별,배정 반\n1,1,가상가,남,2\n1,2,가상가,여,1');
  const roster = students.map(s => ({ ...s, name: '가상가' }));
  assert.ok(p.issues.some(i => i.severity === 'warn' && /동명이인/.test(i.message)));
  assert.equal(matchBaseToStudents(p, roster).ok, true);
  const noSeat = { ...p, rows: p.rows.map(r => ({ ...r, prevClass: null, number: null })) };
  blocked(matchBaseToStudents(noSeat, roster), /같은 이름/);
});

test('기존 명단과 이름·성별 불일치, 중복, 누락, 명단에 없는 학생은 전체 반영을 막는다', async () => {
  const p = await parseForSheet(workbook({ 기초배정안: [header.concat('배정 반'), [], one.concat(2), two.concat(1)] }), { XLSX });
  for (const [patch, pattern] of [[{ name: '가상라' }, /이름/], [{ gender: '여' }, /성별/], [{ number: 3 }, /찾지/]]) {
    const result = matchBaseToStudents(p, [{ ...students[0], ...patch }, students[1]]);
    assert.deepEqual(blocked(result, pattern).ref, { sheet: '기초배정안', row: 3 });
  }
  blocked(matchBaseToStudents(p, [...students, { ...students[0], id: '더', number: 3 }]), /빠졌/);
  blocked(matchBaseToStudents(p, [...students, { ...students[0], id: '더' }]), /두 명/);
  blocked(matchBaseToStudents({ ...p, rows: [...p.rows, p.rows[0]] }, students), /두 줄/);
  blocked(matchBaseToStudents(await parseForSheet(''), students), /내용/);
});

test('두 양식은 엑셀에서 머리글만 다시 읽히고 예시 학생은 없다', () => {
  for (const kind of ['roster', 'basePlan']) {
    const t = templateFor(kind, { XLSX });
    assert.ok(t.ok && t.bytes instanceof Uint8Array);
    const wb = XLSX.read(t.bytes);
    const grid = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    assert.deepEqual(grid, [kind === 'roster' ? header.concat('제외') : header.concat('석차', '배정 반')]);
  }
  assert.equal(templateFor('roster', {}).ok, false);
})
