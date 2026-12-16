// 가져오기용 엑셀 양식: 내려받은 파일을 그대로 다시 가져와도 읽혀야 한다(합성 예시 줄만 들어 있다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { TEMPLATE_KINDS, templateTable, exportTemplate } from '../../src/core/exporters/templates.mjs';
import { importRoster, buildProjectFromRoster } from '../../src/core/importers/roster.mjs';
import { importScores } from '../../src/core/importers/scores.mjs';
import { parseBasePlan } from '../../src/core/importers/basePlan.mjs';

const errors = (r) => (r.issues ?? []).filter((i) => i.level === 'error');

test('양식 세 가지 모두 xlsx 한 시트로 만들어지고 예시 이름은 합성 자료다', () => {
  assert.deepEqual([...TEMPLATE_KINDS], ['roster', 'scores', 'basePlan']);
  for (const kind of TEMPLATE_KINDS) {
    const r = exportTemplate(kind, { XLSX });
    assert.equal(r.ok, true);
    assert.match(r.fileName, /_양식\.xlsx$/);
    const wb = XLSX.read(r.bytes, { type: 'array' });
    assert.equal(wb.SheetNames.length, 1, '시트는 하나(설명 시트를 두면 반별 시트 양식으로 잘못 읽을 수 있다)');
    const t = templateTable(kind);
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
    assert.deepEqual(aoa[0], t.header);
    assert.equal(aoa.length, t.body.length + 1);
    const nameCol = t.header.indexOf('이름');
    for (const row of t.body) assert.match(row[nameCol], /^예시학생\d$/);
  }
});

test('모르는 양식 이름이나 엑셀 기능이 없으면 만들지 않는다', () => {
  assert.equal(exportTemplate('nope', { XLSX }).code, 'UNKNOWN_TEMPLATE');
  assert.equal(exportTemplate('roster').code, 'XLSX_ADAPTER_REQUIRED');
  assert.equal(templateTable('nope'), null);
});

test('명단 양식을 그대로 가져오면 4명(1명 제외)으로 읽힌다', () => {
  const r = importRoster(exportTemplate('roster', { XLSX }).bytes, { XLSX });
  assert.equal(r.ok, true);
  assert.equal(errors(r).length, 0);
  assert.equal(r.students.length, 4);
  assert.deepEqual(r.students.map((s) => !!s.excluded), [false, false, false, true]);
  assert.deepEqual(r.students.map((s) => s.gender), ['M', 'F', 'F', 'M']);
});

test('성적표 양식을 그대로 가져오면 명단과 이어지고 과목 열을 찾는다', () => {
  const roster = importRoster(exportTemplate('roster', { XLSX }).bytes, { XLSX });
  const built = buildProjectFromRoster(roster, { projectId: 'P-TEMPLATE', targetClassIds: ['N1', 'N2'] });
  assert.equal(built.ok, true, JSON.stringify(built.errors));
  const r = importScores(exportTemplate('scores', { XLSX }).bytes, { students: built.project.students, currentClasses: built.project.currentClasses, XLSX });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.equal(errors(r).length, 0);
  assert.deepEqual(r.academicSettings.subjects, ['국어', '수학', '영어']);
});

test('기초 반편성 양식을 그대로 가져오면 한 시트 양식 4명·석차·배정 반으로 읽힌다', () => {
  const r = parseBasePlan(exportTemplate('basePlan', { XLSX }).bytes, { XLSX });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.equal(r.layout, 'single');
  assert.equal(r.rows.length, 4);
  assert.equal(errors(r).length, 0);
  assert.deepEqual(r.rows.map((x) => x.rank), [1, 2, 3, 4]);
  assert.deepEqual(r.rows.map((x) => x.targetLabel), ['1반', '2반', '2반', '1반']);
});
