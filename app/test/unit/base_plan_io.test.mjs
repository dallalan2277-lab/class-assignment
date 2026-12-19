// base_plan_io.test.mjs — [G2A W2] 기초 반편성 엑셀 가져오기 · 스키마 · 내보내기 시험 (합성 자료만)
// 실행: node --test test/unit/base_plan_io.test.mjs (작업 폴더 app)
// 설계: docs/gate2a/00_design_dual_mode.md §3, §5.3, §5.4, §6(시나리오 9·11) / 명세: docs/specs/gate2a-w2-baseplan-io.md
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseBasePlan, buildProjectFromBasePlan, matchBasePlanToProject, applyBasePlan, makeBaseAssignment,
  compareClassKeys, normalizeTargetLabel, extractClassLabel, BASE_PLAN_ISSUES,
} from '../../src/core/importers/basePlan.mjs';
import { readWorkbookTables, readTable } from '../../src/core/importers/tableParser.mjs';
import { importRoster, buildProjectFromRoster } from '../../src/core/importers/roster.mjs';
import {
  validateProject, validateWorkspace, assignmentModeOf, defaultRepairSettings, ASSIGNMENT_MODES, fingerprint, deepClone, deepFreeze,
} from '../../src/core/schema/schema.mjs';
import { buildClassPackage, buildAllClassPackages, createDraftSubmission, Collector } from '../../src/core/collect/collector.mjs';
import { packWorkspace, unpackWorkspace } from '../../src/core/crypto/crypto_pack.mjs';
import { publicExcelRows, teacherExcelRows, changeListRows, scanForLeaks } from '../../src/core/projections/projections.mjs';
import { exportAssignment, exportChangeList, EXPORT_COLUMN_LABELS, CHANGE_LIST_SHEET_NAME } from '../../src/core/exporters/excel.mjs';
import {
  makeBaseStudents, singleSheetAoa, perSheetSheets, aoaToCsv, sheetsToXlsx, rosterAoa, plantProblem, targetLabel,
} from '../fixtures/basePlanFiles.mjs';

async function loadXlsx() {
  try { const m = await import('xlsx'); return m.utils ? m : m.default; } catch { return null; }
}
let XLSX = null;
before(async () => { XLSX = await loadXlsx(); });
const needXlsx = (t) => { if (!XLSX) { t.skip('xlsx 패키지가 없어 실제 엑셀 확인은 건너뜀'); return false; } return true; };

const T0 = '2026-12-16T09:00:00.000Z';
const LOW_ITER = 1000;
const codes = (issues, severity = null) => issues.filter((i) => !severity || i.severity === severity).map((i) => i.code);
const errorCodes = (r) => codes(r.issues, 'error');
const STUDENTS = makeBaseStudents();

/** 파일로 시작 → 프로젝트. */
function projectFromFile(input, opts = {}, parseOpts = {}) {
  const parsed = parseBasePlan(input, parseOpts);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.issues.filter((i) => i.severity === 'error').slice(0, 3)));
  const built = buildProjectFromBasePlan(parsed, { projectId: 'proj-w2', importedAt: T0, sourceLabel: '기초배정(가상).xlsx', ...opts });
  assert.equal(built.ok, true, JSON.stringify(built.issues.filter((i) => i.severity === 'error').slice(0, 3)));
  return { parsed, ...built };
}
/** 학생(가상) → 기초 배정 반 이름 표. 학생은 (현재 반, 번호)로 구분. */
const expectedByseat = (students, style = 'ban') => new Map(students.filter((s) => !s.excluded).map((s) => [`${s.classNo}#${s.number}`, targetLabel(s.target, style)]));
/** 프로젝트 → (현재 반 번호#번호) → 기초 배정 반 이름. */
function baseBySeat(project) {
  const name = new Map(project.targetClassSettings.classes.map((c) => [c.classId, c.name]));
  const cur = new Map(project.currentClasses.map((c) => [c.currentClassId, Number(String(c.label).match(/(\d+)\s*반/)[1])]));
  return new Map(project.students.filter((s) => !s.excluded).map((s) => [`${cur.get(s.currentClassId)}#${s.currentNumber}`, name.get(project.baseAssignment.assignment[s.studentId])]));
}
/** 명단 먼저 경로: 명단 → 프로젝트(새 학급은 임시 2개). */
function rosterProject(students, { withStudentNo = false, excludedSeats = [] } = {}) {
  const aoa = rosterAoa(students, { withStudentNo });
  if (excludedSeats.length) {
    aoa[0].push('제외');
    for (let i = 1; i < aoa.length; i++) aoa[i].push(excludedSeats.includes(`${aoa[i][0]}#${aoa[i][1]}`) ? 'O' : '');
  }
  const roster = importRoster(aoa);
  assert.equal(roster.ok, true, JSON.stringify(roster.issues.slice(0, 3)));
  const built = buildProjectFromRoster(roster, { projectId: 'proj-roster', rosterVersion: 'roster-v1', targetClassIds: ['T1', 'T2'] });
  assert.equal(built.ok, true, JSON.stringify(built.errors));
  return { project: built.project, studentNoById: roster.studentNoById };
}
const minimalSnapshot = (project) => ({
  evaluations: project.students.filter((s) => !s.excluded).map((s) => ({ studentId: s.studentId, currentClassId: s.currentClassId, schoolLifeGrade: 0, reviewed: true })),
  relations: [], fixedAssignments: [],
});

// ===========================================================================
describe('W2-A 읽기: 두 양식 자동 판별 · 머리글 변형 · 반 이름 정리', () => {
  it('A1 (가) 한 시트 + 배정 반 열: 2차원 배열·CSV 글·CSV 바이트 모두 136명 5반으로 읽는다', () => {
    const aoa = singleSheetAoa(STUDENTS);
    for (const input of [aoa, aoaToCsv(aoa), new TextEncoder().encode(aoaToCsv(aoa))]) {
      const p = parseBasePlan(input);
      assert.equal(p.ok, true, JSON.stringify(p.issues));
      assert.equal(p.layout, 'single');
      assert.equal(p.rows.length, 136);
      assert.deepEqual(p.targetLabels, ['1반', '2반', '3반', '4반', '5반']);
      assert.equal(p.summary.male, 67); assert.equal(p.summary.female, 69);
      assert.equal(p.sheets[0].mapping.classNo, 1, "'반' 열은 배정 반 열이 따로 있으므로 현재 반");
      assert.equal(p.sheets[0].mapping.targetClass, 7);
    }
  });
  it('A2 (가) 엑셀 파일(xlsx 바이트)', (t) => {
    if (!needXlsx(t)) return;
    const bytes = sheetsToXlsx(XLSX, [{ name: '기초배정', rows: singleSheetAoa(STUDENTS, { titleRows: [['2027학년도 2학년 기초 반편성(가상)'], []] }) }]);
    const p = parseBasePlan(bytes, { XLSX });
    assert.equal(p.ok, true); assert.equal(p.layout, 'single'); assert.equal(p.rows.length, 136);
    assert.equal(p.rows[0].ref.sheet, '기초배정');
    assert.equal(p.rows[0].ref.row, 4, '엑셀 행 번호 그대로(제목 1행 + 빈 2행 + 머리글 3행 → 첫 학생 4행)');
  });
  it('A3 엑셀 바이트인데 SheetJS 를 안 넘기면 XLSX_ADAPTER_REQUIRED(추측하지 않음)', (t) => {
    if (!needXlsx(t)) return;
    const bytes = sheetsToXlsx(XLSX, [{ name: 'a', rows: singleSheetAoa(STUDENTS) }]);
    const p = parseBasePlan(bytes);
    assert.equal(p.ok, false); assert.deepEqual(errorCodes(p), ['XLSX_ADAPTER_REQUIRED']);
  });
  it('A4 머리글 동의어·표 위 제목 줄·열 순서 뒤섞기(현재반/번/성명/남녀/등수/신반, 2-1 표기)', () => {
    const aoa = singleSheetAoa(STUDENTS, { headers: 'synonyms', titleRows: [['2027 기초 반편성(가상)'], ['작성일 2026-12-16']], shuffleSeed: 3, labelStyle: 'dash' });
    const p = parseBasePlan(aoaToCsv(aoa));
    assert.equal(p.ok, true, JSON.stringify(p.issues));
    assert.equal(p.sheets[0].headerRowIndex, 2);
    assert.deepEqual(p.targetLabels, ['2-1', '2-2', '2-3', '2-4', '2-5'], '날짜(2026-12-16)를 반 이름으로 착각하지 않는다');
    const exp = expectedByseat(STUDENTS, 'dash');
    for (const r of p.rows) assert.equal(r.targetLabel, exp.get(`${r.classNo}#${r.number}`));
  });
  it("A5 '1학년 반' = 현재 반, '2학년 반' = 배정 반 / '신 2반' 표기 / 성적(총점)만 있는 파일 / 가·나·다 반", () => {
    const g = parseBasePlan(singleSheetAoa(STUDENTS, { headers: 'gradeClass', labelStyle: 'shin' }));
    assert.equal(g.ok, true); assert.deepEqual(g.targetLabels, ['신 1반', '신 2반', '신 3반', '신 4반', '신 5반']);
    assert.equal(g.sheets[0].mapping.classNo, 0); assert.equal(g.sheets[0].mapping.targetClass, 5);
    const sc = parseBasePlan(singleSheetAoa(STUDENTS, { headers: 'scoreOnly', labelStyle: 'hangul' }));
    assert.equal(sc.ok, true); assert.deepEqual(sc.targetLabels, ['가반', '나반', '다반', '라반', '마반']);
    assert.equal(sc.measures.scoreColumn, true); assert.equal(sc.measures.rankColumn, false);
  });
  it('A6 (나) 배정 반마다 시트(시트 이름 = 반 이름) + 요약 시트는 건너뛰고 알린다', (t) => {
    if (!needXlsx(t)) return;
    const p = parseBasePlan(sheetsToXlsx(XLSX, perSheetSheets(STUDENTS)), { XLSX });
    assert.equal(p.ok, true, JSON.stringify(p.issues));
    assert.equal(p.layout, 'perSheet');
    assert.equal(p.rows.length, 136);
    assert.deepEqual(p.targetLabels, ['1반', '2반', '3반', '4반', '5반']);
    assert.ok(p.issues.some((i) => i.code === 'SHEET_SKIPPED' && i.ref.sheet === '요약' && i.severity === 'info'));
    const exp = expectedByseat(STUDENTS);
    for (const r of p.rows) assert.equal(r.targetLabel, exp.get(`${r.classNo}#${r.number}`));
  });
  it('A7 (나) 시트 이름이 Sheet1.. 이면 표 위 제목 칸에서 반 이름(2-3)을 얻는다', (t) => {
    if (!needXlsx(t)) return;
    const p = parseBasePlan(sheetsToXlsx(XLSX, perSheetSheets(STUDENTS, { sheetNameStyle: 'generic', labelStyle: 'dash' })), { XLSX });
    assert.equal(p.ok, true, JSON.stringify(p.issues));
    assert.equal(p.layout, 'perSheet');
    assert.deepEqual(p.targetLabels, ['2-1', '2-2', '2-3', '2-4', '2-5']);
    assert.deepEqual(p.sheets.map((s) => s.targetLabel), ['2-1', '2-2', '2-3', '2-4', '2-5']);
  });
  it('A8 (나) 시트 이름에도 제목에도 반 이름이 없으면 양식을 정하지 않고 교사에게 고르게 한다', () => {
    const sheets = perSheetSheets(STUDENTS, { addSummarySheet: false }).map((s, i) => ({ ...s, name: i === 0 ? '명단' : s.name }));
    const p = parseBasePlan({ sheets });
    assert.equal(p.ok, false); assert.deepEqual(errorCodes(p), ['LAYOUT_AMBIGUOUS']);
    const forced = parseBasePlan({ sheets }, { layout: 'perSheet' });
    assert.ok(errorCodes(forced).includes('SHEET_TARGET_UNKNOWN'));
  });
  it('A9 반 이름 정리·자연 정렬: 1반…10반, 가·나·다, 공백·반 표기 차이는 같은 반', () => {
    const ten = makeBaseStudents({ total: 200, male: 100, targetClassCount: 10, seed: 5 });
    const p = parseBasePlan(singleSheetAoa(ten));
    assert.equal(p.ok, true);
    assert.deepEqual(p.targetLabels, ['1반', '2반', '3반', '4반', '5반', '6반', '7반', '8반', '9반', '10반']);
    assert.equal(normalizeTargetLabel(' 3 반 ').key, normalizeTargetLabel('3반').key);
    assert.equal(normalizeTargetLabel('03').key, '3');
    assert.equal(normalizeTargetLabel('2학년 3반').key, '3');
    assert.equal(normalizeTargetLabel('신 3반').key, '3');
    assert.equal(normalizeTargetLabel('다반').key, '다');
    assert.equal(normalizeTargetLabel('해오름').key, '해오름');
    assert.equal(extractClassLabel('작성 2026-12-16'), null);
    assert.deepEqual(['10', '2', '1', '다', '가', '나'].sort(compareClassKeys), ['1', '2', '10', '가', '나', '다']);
    // 같은 파일 안에서 '3반'과 '3 반'과 '3'은 한 반으로 묶인다
    const aoa = singleSheetAoa(STUDENTS);
    for (let i = 1; i < aoa.length; i += 3) aoa[i][7] = aoa[i][7].replace('반', ' 반');
    for (let i = 2; i < aoa.length; i += 3) aoa[i][7] = aoa[i][7].replace('반', '');
    assert.deepEqual(parseBasePlan(aoa).targetLabels.length, 5);
  });
  it("A10 '반' 열 하나뿐이면 추측하지 않는다(TARGET_CLASS_COLUMN_AMBIGUOUS) → 교사가 고르면(mapping) 읽는다", () => {
    const aoa = singleSheetAoa(STUDENTS, { headers: 'bareOnly' });
    const p = parseBasePlan(aoa);
    assert.equal(p.ok, false); assert.deepEqual(errorCodes(p), ['TARGET_CLASS_COLUMN_AMBIGUOUS']);
    assert.equal(p.rows.length, 0, '오류면 줄을 내놓지 않는다');
    assert.ok(p.availableColumns.some((c) => c.header === '반' && c.field === 'classAmbiguous'));
    const chosen = parseBasePlan(aoa, { mapping: { targetClass: '반' } });
    assert.equal(chosen.ok, true); assert.equal(chosen.rows[0].classNo, null);
    // 현재 반이 없으니 파일로 시작하는 경로는 막힌다(빈 칸 오류)
    const built = buildProjectFromBasePlan(chosen, { projectId: 'x' });
    assert.equal(built.ok, false); assert.ok(errorCodes(built).includes('MISSING_FIELD'));
  });
  it('A11 배정 반 열이 아예 없으면 TARGET_CLASS_COLUMN_MISSING, 이름 열이 없으면 학생 표가 아니다', () => {
    const noTarget = singleSheetAoa(STUDENTS, { headers: { ...{ classNo: '현재반', number: '번호', name: '이름', gender: '성별', rank: '석차' } } });
    assert.deepEqual(errorCodes(parseBasePlan(noTarget)), ['TARGET_CLASS_COLUMN_MISSING']);
    const noName = [['현재반', '번호', '성별', '배정반'], ['1', '1', '남', '1반']];
    const p = parseBasePlan(noName);
    assert.equal(p.ok, false); assert.ok(['MAPPING_INCOMPLETE', 'NO_STUDENT_TABLE'].includes(errorCodes(p)[0]));
  });
  it('A12 합계 줄·빈 줄은 건너뛰고(안내), 석차 빈 칸·결시는 0이나 꼴찌가 아니라 없음(null)', () => {
    const list = STUDENTS.map((s) => ({ ...s }));
    list[0].rank = null; // 빈 칸
    const aoa = singleSheetAoa(list);
    aoa[2][6] = '결시';
    aoa.push(['', '', '', '합계', '', '', '', '136명']);
    const p = parseBasePlan(aoa);
    assert.equal(p.ok, true, JSON.stringify(p.issues));
    assert.equal(p.rows.length, 136);
    assert.equal(p.rows[0].rank, null); assert.equal(p.rows[1].rank, null);
    assert.equal(codes(p.issues).filter((c) => c === 'MEASURE_MISSING').length, 2);
    assert.ok(codes(p.issues).includes('ROW_SKIPPED'));
    const b = buildProjectFromBasePlan(p, { projectId: 'x' });
    assert.equal(b.ok, true);
    const missing = b.project.students.filter((s) => s.scores['석차'] === null);
    assert.equal(missing.length, 2); assert.ok(missing.every((s) => s.score === null));
  });
  it('A13 readWorkbookTables: 시트 목록 객체·2차원 배열·글을 시트로 나누고, 기존 readTable 동작은 그대로', (t) => {
    const a = readWorkbookTables([['a', 'b'], ['', ''], ['1', '2']]);
    assert.equal(a.ok, true); assert.equal(a.sheets.length, 1); assert.deepEqual(a.sheets[0].rowNumbers, [1, 3]);
    const s = readWorkbookTables({ sheets: [{ name: 'x', rows: [['1']] }, { name: 'y', rows: [] }] });
    assert.deepEqual(s.sheets.map((x) => x.name), ['x', 'y']);
    assert.equal(readTable('a,b\n1,2').rows.length, 2);
    if (!needXlsx(t)) return;
    const bytes = sheetsToXlsx(XLSX, [{ name: '하나', rows: [['a']] }, { name: '둘', rows: [['b'], ['c']] }]);
    const w = readWorkbookTables(bytes, { XLSX });
    assert.deepEqual(w.sheets.map((x) => [x.name, x.rows.length]), [['하나', 1], ['둘', 2]]);
  });
});

// ===========================================================================
describe('W2-B 파일로 시작하는 경로(buildProjectFromBasePlan)', () => {
  it('B1 석차 파일 → 보정 모드 프로젝트: 명단·현재 반·석차(lower_better)·새 학급(이름·순서·정원)·기초 배정안', () => {
    const { project, studentNoById } = projectFromFile(singleSheetAoa(STUDENTS));
    assert.deepEqual(validateProject(project), []);
    assert.equal(project.assignmentMode, 'repair');
    assert.equal(project.students.length, 136);
    assert.ok(project.students.every((s) => /^stu-\d{4}$/.test(s.studentId)), '내부 ID 는 이름·학번이 아니다');
    assert.ok(!project.students.some((s) => Object.values(studentNoById).includes(s.studentId)));
    assert.equal(Object.keys(studentNoById).length, 136);
    assert.deepEqual(project.academicSettings, { enabled: true, subjects: ['석차'], direction: 'lower_better', aggregate: 'mean_of_available', minSubjects: 1 });
    const bySeat = new Map(STUDENTS.map((s) => [`C${s.classNo}#${s.number}`, s]));
    for (const s of project.students) {
      const src = bySeat.get(`${s.currentClassId}#${s.currentNumber}`);
      assert.equal(s.name, src.name); assert.equal(s.gender, src.gender);
      assert.deepEqual(s.scores, { 석차: src.rank }); assert.equal(s.score, src.rank);
    }
    assert.deepEqual(project.targetClassSettings.classIds, ['N1', 'N2', 'N3', 'N4', 'N5']);
    assert.deepEqual(project.targetClassSettings.classes.map((c) => c.name), ['1반', '2반', '3반', '4반', '5반']);
    for (const c of project.targetClassSettings.classes) {
      const n = Object.values(project.baseAssignment.assignment).filter((x) => x === c.classId).length;
      assert.equal(c.minSize, n - 2); assert.equal(c.maxSize, n + 2); // [개정 1] 필수 정원 = 기초 인원 ± 2, 인원 허용 폭과는 따로
    }
    assert.deepEqual([...baseBySeat(project)].sort(), [...expectedByseat(STUDENTS)].sort());
    assert.deepEqual(project.repairSettings, defaultRepairSettings());
    assert.equal(project.baseAssignment.sourceLabel, '기초배정(가상).xlsx');
    assert.equal(project.baseAssignment.contentHash, fingerprint(project.baseAssignment.assignment));
    assert.ok(Object.isFrozen(project.baseAssignment) && Object.isFrozen(project.baseAssignment.assignment), '원본은 깊게 얼린다');
  });
  it('B2 성적(총점) 파일 → higher_better, 정원 허용 폭(sizeTolerance=1) 반영, 경로는 파일 이름만 저장', () => {
    const { project } = projectFromFile(singleSheetAoa(STUDENTS, { headers: 'scoreOnly' }), { sizeTolerance: 1, sourceLabel: String.raw`C:\학교\평가\기초배정.xlsx` });
    assert.deepEqual(project.academicSettings.subjects, ['성적']); assert.equal(project.academicSettings.direction, 'higher_better');
    const src = new Map(STUDENTS.map((s) => [`C${s.classNo}#${s.number}`, s.score]));
    for (const s of project.students) assert.equal(s.score, src.get(`${s.currentClassId}#${s.currentNumber}`));
    for (const c of project.targetClassSettings.classes) assert.equal(c.maxSize - c.minSize, 4); // 허용 폭을 바꿔도 필수 정원은 그대로
    assert.equal(project.repairSettings.sizeTolerance, 1);
    assert.equal(project.baseAssignment.sourceLabel, '기초배정.xlsx');
  });
  it('B3 (가)·(나) 양식과 CSV·엑셀이 달라도 같은 학생은 같은 ID·같은 기초 배정(같은 지문)', (t) => {
    if (!needXlsx(t)) return;
    const a = projectFromFile(singleSheetAoa(STUDENTS)).project;
    const b = projectFromFile(aoaToCsv(singleSheetAoa(STUDENTS, { shuffleSeed: 9, titleRows: [['제목(가상)']] }))).project;
    const c = projectFromFile(sheetsToXlsx(XLSX, perSheetSheets(STUDENTS)), {}, { XLSX }).project;
    for (const x of [b, c]) {
      assert.deepEqual(x.baseAssignment.assignment, a.baseAssignment.assignment);
      assert.equal(x.baseAssignment.contentHash, a.baseAssignment.contentHash);
      assert.deepEqual(x.students.map((s) => [s.studentId, s.name]), a.students.map((s) => [s.studentId, s.name]));
    }
  });
  it('B4 measure 를 고를 수 있다: none 이면 성적 미사용, 없는 열을 고르면 오류', () => {
    const p = parseBasePlan(singleSheetAoa(STUDENTS));
    const none = buildProjectFromBasePlan(p, { projectId: 'x', measure: 'none' });
    assert.equal(none.ok, true); assert.equal(none.project.academicSettings.enabled, false);
    const bad = buildProjectFromBasePlan(p, { projectId: 'x', measure: 'score' });
    assert.equal(bad.ok, false); assert.deepEqual(errorCodes(bad), ['MEASURE_COLUMN_MISSING']);
  });
});

// ===========================================================================
describe('W2-C 시나리오 9 — 동명이인·중복·누락·잘못된 연결 검출(오류면 아무것도 반영하지 않음)', () => {
  const fileFirst = (students, aoaOpts = {}) => {
    const p = parseBasePlan(singleSheetAoa(students, aoaOpts));
    const b = buildProjectFromBasePlan(p, { projectId: 'x' });
    return { p, b };
  };
  it('C1 [파일로 시작] 같은 학생 두 줄 — 다른 배정 반이면 DUPLICATE_ROW_DIFF_TARGET, 같은 반이면 DUPLICATE_ROW_SAME_TARGET', () => {
    for (const [kind, code] of [['duplicate', 'DUPLICATE_ROW_DIFF_TARGET'], ['duplicateSame', 'DUPLICATE_ROW_SAME_TARGET']]) {
      const { p, b } = fileFirst(plantProblem(STUDENTS, kind));
      assert.equal(p.ok, false); assert.deepEqual(errorCodes(p), [code]);
      assert.equal(p.issues.find((i) => i.code === code).refs.length, 2, '두 줄 위치를 모두 알려 준다');
      assert.equal(b.ok, false); assert.equal(b.project, null, '부분 반영 금지');
    }
  });
  it('C2 [파일로 시작] 같은 반·번호에 이름이 다른 학생 → DUPLICATE_SEAT / 동명이인은 반·번호로 구분되므로 경고만', () => {
    assert.deepEqual(errorCodes(fileFirst(plantProblem(STUDENTS, 'seatDup')).p), ['DUPLICATE_SEAT']);
    const { p, b } = fileFirst(plantProblem(STUDENTS, 'homonym'));
    assert.equal(p.ok, true); assert.ok(codes(p.issues, 'warn').includes('HOMONYM'));
    assert.equal(b.ok, true);
    const dupName = b.project.students.filter((s) => s.name === STUDENTS[5].name);
    assert.equal(dupName.length, 2); assert.notEqual(dupName[0].studentId, dupName[1].studentId);
  });
  it('C3 [파일로 시작] 배정 반 빈 칸 · 알 수 없는 성별 · 번호 이상 · 배정 반 하나뿐', () => {
    const blank = fileFirst(plantProblem(STUDENTS, 'blankTarget')).p;
    assert.deepEqual(errorCodes(blank), ['TARGET_CLASS_BLANK']);
    const at = blank.issues.find((i) => i.code === 'TARGET_CLASS_BLANK').ref;
    assert.equal(at.row, 7, '줄 위치(머리글 1행 + 6번째 학생 = 7행)');
    assert.ok(BASE_PLAN_ISSUES.TARGET_CLASS_BLANK.length > 0);
    const aoa = singleSheetAoa(STUDENTS);
    aoa[3][4] = '모름'; aoa[4][2] = '0';
    assert.deepEqual(errorCodes(parseBasePlan(aoa)).sort(), ['INVALID_GENDER', 'INVALID_NUMBER']);
    const one = STUDENTS.map((s) => ({ ...s, target: 1 }));
    assert.ok(errorCodes(parseBasePlan(singleSheetAoa(one))).includes('TARGET_SINGLE_CLASS'));
  });
  it('C4 [파일로 시작] 현재 반과 배정 반이 전원 같으면(열이 뒤바뀐 듯) 경고, 석차 동점이 지나치게 많으면 경고', () => {
    const same = STUDENTS.map((s) => ({ ...s, target: s.classNo }));
    const p = parseBasePlan(singleSheetAoa(same));
    assert.equal(p.ok, true); assert.ok(codes(p.issues, 'warn').includes('CURRENT_EQUALS_TARGET'));
    assert.ok(!codes(parseBasePlan(singleSheetAoa(STUDENTS)).issues).includes('CURRENT_EQUALS_TARGET'));
    const ties = STUDENTS.map((s, i) => ({ ...s, rank: i < 40 ? 1 : s.rank }));
    assert.ok(codes(parseBasePlan(singleSheetAoa(ties)).issues, 'warn').includes('RANK_TIES_EXCESSIVE'));
  });
  it('C5 [파일로 시작] 제외(전출) 학생에게 배정 반이 적혀 있으면 오류, 배정 반이 비어 있으면 제외 학생으로 들어간다', () => {
    const aoa = singleSheetAoa(STUDENTS);
    aoa[0].push('제외');
    for (let i = 1; i < aoa.length; i++) aoa[i].push(i === 3 ? 'O' : '');
    assert.deepEqual(errorCodes(parseBasePlan(aoa)), ['EXCLUDED_ASSIGNED']);
    aoa[3][7] = '';
    const p = parseBasePlan(aoa);
    assert.equal(p.ok, true);
    const b = buildProjectFromBasePlan(p, { projectId: 'x' });
    assert.equal(b.ok, true);
    const ex = b.project.students.filter((s) => s.excluded);
    assert.equal(ex.length, 1);
    assert.ok(!(ex[0].studentId in b.project.baseAssignment.assignment));
    assert.equal(Object.keys(b.project.baseAssignment.assignment).length, 135);
  });
  it('C6 [명단 먼저] 정상: 반·번호로 136명 연결, 학생 ID·명단 버전 그대로, 원래 프로젝트는 바뀌지 않는다', () => {
    const { project } = rosterProject(STUDENTS);
    const frozen = deepFreeze(deepClone(project));
    const before = JSON.stringify(frozen);
    const m = matchBasePlanToProject(parseBasePlan(singleSheetAoa(STUDENTS)), frozen);
    assert.equal(m.ok, true, JSON.stringify(m.issues.filter((i) => i.severity === 'error')));
    assert.deepEqual(m.matchedBy, { studentNo: 0, seat: 136, name: 0 });
    const next = applyBasePlan(frozen, m, { sourceLabel: '기초.xlsx', importedAt: T0 });
    assert.equal(JSON.stringify(frozen), before);
    assert.equal(next.rosterVersion, project.rosterVersion);
    assert.deepEqual(next.students.map((s) => s.studentId), project.students.map((s) => s.studentId));
    assert.deepEqual(validateProject(next), []);
    assert.equal(assignmentModeOf(next), 'repair');
    assert.deepEqual([...baseBySeat(next)].sort(), [...expectedByseat(STUDENTS)].sort());
    assert.deepEqual(next.academicSettings.subjects, ['석차']);
    // 담임 배포 파일은 기초 배정 반영 전과 한 글자도 다르지 않다(이미 나간 배포·제출이 무효가 되지 않음)
    assert.deepEqual(buildAllClassPackages(next), buildAllClassPackages(project));
  });
  it('C7 [명단 먼저] 학번으로 연결(반·번호가 없어도)', () => {
    const { project, studentNoById } = rosterProject(STUDENTS, { withStudentNo: true });
    const aoa = singleSheetAoa(STUDENTS, { headers: { name: '이름', gender: '성별', studentNo: '학번', rank: '석차', target: '배정반' } });
    const m = matchBasePlanToProject(parseBasePlan(aoa), project, { studentNoById });
    assert.equal(m.ok, true, JSON.stringify(m.issues.slice(0, 3)));
    assert.equal(m.matchedBy.studentNo, 136);
  });
  it('C8 [명단 먼저] 동명이인은 이름만으로 연결하지 않는다(AMBIGUOUS_NAME), 한 명뿐인 이름은 연결', () => {
    const homonym = plantProblem(STUDENTS, 'homonym');
    const { project } = rosterProject(homonym);
    const aoa = singleSheetAoa(homonym, { headers: { name: '이름', gender: '성별', rank: '석차', target: '배정반' } });
    const m = matchBasePlanToProject(parseBasePlan(aoa), project);
    assert.equal(m.ok, false);
    assert.deepEqual([...new Set(errorCodes(m))], ['AMBIGUOUS_NAME']);
    assert.equal(m.matchedBy.name, 134);
    assert.deepEqual(m.assignmentByStudentId, {}, '오류면 연결 결과를 내놓지 않는다');
    assert.throws(() => applyBasePlan(project, m, {}), (e) => e.code === 'BASE_PLAN_NOT_OK');
  });
  it('C9 [명단 먼저] 반·번호는 맞는데 이름이 다름 / 성별 불일치 / 명단에 없는 줄 / 기초 배정에 빠진 학생', () => {
    const { project } = rosterProject(STUDENTS);
    const run = (students) => matchBasePlanToProject(parseBasePlan(singleSheetAoa(students)), project);
    const nm = run(plantProblem(STUDENTS, 'nameMismatch'));
    assert.deepEqual(errorCodes(nm), ['SEAT_NAME_MISMATCH'], '이름 다른 줄을 "가장 비슷한 학생"에 붙이지 않고, 누락으로 두 번 알리지도 않는다');
    assert.equal(nm.issues.find((i) => i.code === 'SEAT_NAME_MISMATCH').ref.row, 7);
    assert.deepEqual(errorCodes(run(plantProblem(STUDENTS, 'genderMismatch'))), ['GENDER_MISMATCH']);
    assert.deepEqual(errorCodes(run(plantProblem(STUDENTS, 'extraRow'))), ['UNMATCHED_ROW']);
    const miss = run(plantProblem(STUDENTS, 'missing'));
    assert.deepEqual(errorCodes(miss), ['MISSING_FROM_PLAN']);
    assert.equal(miss.issues.find((i) => i.code === 'MISSING_FROM_PLAN').name, STUDENTS[5].name);
    for (const r of [nm, miss]) assert.throws(() => applyBasePlan(project, r, {}), (e) => e.code === 'BASE_PLAN_NOT_OK');
  });
  it('C10 [명단 먼저] 제외(전출) 학생이 기초 배정에 들어 있으면 오류, 빠져 있으면 정상', () => {
    const exSeat = `${STUDENTS[2].classNo}#${STUDENTS[2].number}`;
    const { project } = rosterProject(STUDENTS, { excludedSeats: [exSeat] });
    assert.deepEqual(errorCodes(matchBasePlanToProject(parseBasePlan(singleSheetAoa(STUDENTS)), project)), ['EXCLUDED_ASSIGNED']);
    const without = STUDENTS.filter((_, i) => i !== 2);
    const ok = matchBasePlanToProject(parseBasePlan(singleSheetAoa(without)), project);
    assert.equal(ok.ok, true);
    const next = applyBasePlan(project, ok, { importedAt: T0 });
    assert.equal(Object.keys(next.baseAssignment.assignment).length, 135);
  });
  it('C11 [명단 먼저] 같은 학생 두 줄(이름만으로 연결되는 경우에도) / 명단이 바뀌면 반영 거부', () => {
    const { project } = rosterProject(STUDENTS);
    const dup = [...STUDENTS, { ...STUDENTS[0] }];
    const aoa = singleSheetAoa(dup, { headers: { name: '이름', gender: '성별', rank: '석차', target: '배정반' } });
    const m = matchBasePlanToProject(parseBasePlan(aoa), project);
    assert.deepEqual(errorCodes(m), ['DUPLICATE_ROW_SAME_TARGET']);
    assert.equal(m.ok, false);
    const good = matchBasePlanToProject(parseBasePlan(singleSheetAoa(STUDENTS)), project);
    assert.throws(() => applyBasePlan({ ...project, rosterVersion: 'roster-v2' }, good, {}), (e) => e.code === 'ROSTER_CHANGED');
  });
  it('C12 문제 문장·기록에 석차·성적 값이 들어가지 않는다', () => {
    const SENT = 987.654;
    const list = plantProblem(STUDENTS, 'nameMismatch').map((s, i) => ({ ...s, score: i < 10 ? SENT : s.score }));
    const aoa = singleSheetAoa(list, { headers: 'scoreOnly' });
    aoa[8][4] = 'SENTINEL-RANK-77';
    const p = parseBasePlan(aoa);
    assert.ok(codes(p.issues).includes('INVALID_SCORE'));
    const { project } = rosterProject(STUDENTS);
    const m = matchBasePlanToProject(parseBasePlan(singleSheetAoa(list, { headers: 'scoreOnly' })), project);
    for (const text of [JSON.stringify(p.issues), JSON.stringify(m.issues)]) {
      assert.ok(!text.includes('987.654') && !text.includes('SENTINEL-RANK'), '문제 목록에 성적 값이 보인다');
    }
  });
  it('C13 두 경로(파일로 시작 / 명단 먼저)의 기초 배정이 학생별로 같다', () => {
    const a = projectFromFile(singleSheetAoa(STUDENTS)).project;
    const { project } = rosterProject(STUDENTS);
    const b = applyBasePlan(project, matchBasePlanToProject(parseBasePlan(singleSheetAoa(STUDENTS)), project), { importedAt: T0 });
    assert.deepEqual([...baseBySeat(a)].sort(), [...baseBySeat(b)].sort());
  });
});

// ===========================================================================
describe('W2-D 스키마: 새 필드 검사와 옛 자료 호환', () => {
  const fresh = () => deepClone(projectFromFile(singleSheetAoa(STUDENTS)).project);
  const errCodes = (p) => validateProject(p).map((e) => e.code);
  it('D1 옛 자료(새 필드 없음)는 지금과 같다: 오류 없음, 편성 방식은 full', () => {
    const p = fresh();
    delete p.assignmentMode; delete p.baseAssignment; delete p.repairSettings;
    assert.deepEqual(validateProject(p), []);
    assert.equal(assignmentModeOf(p), 'full');
    assert.equal(assignmentModeOf({ ...p, assignmentMode: 'repair' }), 'repair');
    assert.deepEqual(ASSIGNMENT_MODES, ['repair', 'full']);
    assert.deepEqual(validateProject({ ...p, baseAssignment: null }), []);
  });
  it('D2 기본 보정 기준은 매번 새 객체(설계 §3 값)', () => {
    const a = defaultRepairSettings();
    a.sizeTolerance = 2;
    assert.deepEqual(defaultRepairSettings(), { sizeTolerance: 0, genderTolerance: 0, limitAcademic: true, academicTolerance: null, softMoveBudget: null, netTolerance: 5, resolvePreferred: true, relieveBurden: true });
  });
  it('D3 변조(배정 한 명 바꿈) → BASE_ASSIGNMENT_TAMPERED', () => {
    const p = fresh();
    const sid = Object.keys(p.baseAssignment.assignment)[0];
    p.baseAssignment.assignment[sid] = p.baseAssignment.assignment[sid] === 'N1' ? 'N2' : 'N1';
    assert.deepEqual(errCodes(p), ['BASE_ASSIGNMENT_TAMPERED']);
  });
  it('D4 누락 학생 / 모르는 학생 / 모르는 학급 / 제외 학생 — 지문을 다시 맞춰도 잡는다', () => {
    const withHash = (p, mut) => { mut(p.baseAssignment.assignment); p.baseAssignment.contentHash = fingerprint(p.baseAssignment.assignment); return p; };
    const first = (p) => Object.keys(p.baseAssignment.assignment)[0];
    let p = fresh(); withHash(p, (a) => delete a[first(p)]);
    assert.deepEqual(errCodes(p), ['BASE_ASSIGNMENT_MISSING_STUDENT']);
    p = fresh(); withHash(p, (a) => { a['stu-9999'] = 'N1'; });
    assert.deepEqual(errCodes(p), ['BASE_ASSIGNMENT_UNKNOWN_STUDENT']);
    p = fresh(); withHash(p, (a) => { a[first(p)] = 'N9'; });
    assert.deepEqual(errCodes(p), ['BASE_ASSIGNMENT_UNKNOWN_CLASS']);
    p = fresh(); p.students[0].excluded = true;
    assert.deepEqual(errCodes(p), ['BASE_ASSIGNMENT_EXCLUDED_STUDENT']);
  });
  it('D5 모양 검사: kind·형식 버전·경로가 든 출처·모르는 항목, 편성 방식·보정 기준 값', () => {
    let p = fresh(); p.baseAssignment = { ...p.baseAssignment, kind: 'X' };
    assert.ok(errCodes(p).includes('SCHEMA_INVALID'));
    p = fresh(); p.baseAssignment = { ...p.baseAssignment, sourceLabel: 'C:/a/b.xlsx' };
    assert.ok(errCodes(p).includes('SCHEMA_INVALID'));
    p = fresh(); p.baseAssignment = { ...p.baseAssignment, note: 'x' };
    assert.ok(errCodes(p).includes('UNEXPECTED_FIELD'));
    p = fresh(); p.baseAssignment = { ...p.baseAssignment, formatVersion: 2 };
    assert.ok(errCodes(p).includes('UNSUPPORTED_FORMAT'));
    assert.ok(errCodes({ ...fresh(), assignmentMode: 'auto' }).includes('SCHEMA_INVALID'));
    for (const bad of [{ sizeTolerance: 3 }, { genderTolerance: -1 }, { academicTolerance: -0.5 }, { softMoveBudget: 1.5 }, { softMoveBudget: -1 },
      { netTolerance: 0 }, { netTolerance: 16 }, { netTolerance: 5.5 }, { resolvePreferred: 'yes' }, { limitAcademic: 0 }, { extra: 1 }]) {
      const q = fresh(); q.repairSettings = { ...q.repairSettings, ...bad };
      assert.ok(validateProject(q).length > 0, JSON.stringify(bad));
    }
    const ok = fresh(); ok.repairSettings = { sizeTolerance: 2, genderTolerance: 1, limitAcademic: false, academicTolerance: 2.5, softMoveBudget: 0, resolvePreferred: false, relieveBurden: false };
    // 옛 파일은 추가 이동 한도에 상한 없이 저장됐다(공동 편집 저장만 규칙에서 50까지).
    { const old = fresh(); old.repairSettings = { ...old.repairSettings, softMoveBudget: 51 }; assert.deepEqual(validateProject(old), []); }
    assert.deepEqual(validateProject(ok), []);
    ok.repairSettings.netTolerance = 15;
    assert.deepEqual(validateProject(ok), []);
  });
  it('D6 makeBaseAssignment: 키 순서와 무관한 같은 지문, 깊게 얼림', () => {
    const a = makeBaseAssignment({ b: 'N2', a: 'N1' }, { sourceLabel: '/x/y.csv', importedAt: T0 });
    const b = makeBaseAssignment({ a: 'N1', b: 'N2' }, { sourceLabel: 'y.csv', importedAt: T0 });
    assert.deepEqual(a, b);
    assert.deepEqual(Object.keys(a.assignment), ['a', 'b']);
    assert.ok(Object.isFrozen(a.assignment));
    assert.throws(() => { a.assignment.a = 'N2'; });
  });
});

// ===========================================================================
describe('W2-E 작업 파일 왕복 · 기초 배정안이 새지 않음(4.3)', () => {
  const SENT_SOURCE = 'SENTINEL-BASE-XQ7.xlsx';
  const make = () => projectFromFile(singleSheetAoa(STUDENTS), { sourceLabel: SENT_SOURCE }).project;
  it('E1 .classpack 저장 → 불러오기에서 assignmentMode·baseAssignment·repairSettings 가 그대로', async () => {
    const project = make();
    project.repairSettings = { ...project.repairSettings, genderTolerance: 1 };
    const ws = new Collector(project).toWorkspace({ savedAt: T0 });
    assert.deepEqual(validateWorkspace(ws), []);
    const bytes = await packWorkspace(ws, 'pw-base-plan-2026', { iterations: LOW_ITER, createdAt: T0 });
    const opened = await unpackWorkspace(bytes, 'pw-base-plan-2026');
    assert.equal(opened.ok, true);
    const back = Collector.fromWorkspace(opened.workspace);
    assert.equal(back.ok, true);
    for (const k of ['assignmentMode', 'baseAssignment', 'repairSettings']) assert.deepEqual(back.collector.project[k], project[k], k);
  });
  it('E2 변조된 기초 배정안이 든 작업 파일은 열지 않는다', () => {
    const project = deepClone(make());
    const sid = Object.keys(project.baseAssignment.assignment)[3];
    project.baseAssignment.assignment[sid] = project.baseAssignment.assignment[sid] === 'N1' ? 'N2' : 'N1';
    assert.throws(() => new Collector(project), /기초 배정안 원본이 바뀌었습니다/);
  });
  it('E3 담임 배포 파일·HomeroomSubmission·게시용 엑셀에 기초 배정안이 들어가지 않는다', (t) => {
    const project = make();
    const sentinels = [SENT_SOURCE, project.baseAssignment.contentHash];
    const assertClean = (value, what) => {
      const text = JSON.stringify(value);
      for (const s of sentinels) assert.ok(!text.includes(s), `${what} 에 기초 배정안이 보인다`);
      for (const k of ['baseAssignment', 'baseClassId', 'repairSettings', 'assignmentMode']) assert.ok(!text.includes(`"${k}"`), `${what} 에 ${k}`);
    };
    for (const c of project.currentClasses) {
      const pkg = buildClassPackage(project, c.currentClassId);
      assertClean(pkg, '배포 파일');
      assertClean(createDraftSubmission(pkg, { now: T0 }), '담임 제출');
    }
    const plan = { planId: 'p1', version: 1, assignment: { ...project.baseAssignment.assignment } };
    const hostState = { project, snapshot: minimalSnapshot(project), plan };
    assertClean(publicExcelRows(hostState), '게시용 줄');
    for (const format of ['csv', ...(XLSX ? ['xlsx'] : [])]) {
      const r = exportAssignment(hostState, { kind: 'public', format, XLSX, sentinels });
      assert.equal(r.ok, true);
      assert.deepEqual(r.columns, ['새 반', '새 번호', '이름']);
    }
    // 누출 검사기는 기초 배정 항목을 공개 화면에서 금지 항목으로 잡는다
    assert.equal(scanForLeaks([{ newClassId: 'N1', newNumber: 1, name: 'a', baseAssignment: {} }], 'publicExcel').violations[0].code, 'FORBIDDEN_KEY');
    assert.equal(scanForLeaks([{ newClassId: 'N1', newNumber: 1, name: 'a', baseClassId: 'N2' }], 'publicExcel').violations[0].code, 'FORBIDDEN_KEY');
  });
});

// ===========================================================================
describe('W2-F 시나리오 11 — 최종 엑셀이 실제 수정안·기초 원본과 일치', () => {
  /** 기초 배정에서 같은 성별 세 쌍을 맞바꾼 수정안(6명 변경). */
  function repairedHostState() {
    const project = projectFromFile(singleSheetAoa(STUDENTS)).project;
    const a = { ...project.baseAssignment.assignment };
    const pick = (cls, g, skip) => project.students.find((s) => !s.excluded && a[s.studentId] === cls && s.gender === g && !skip.has(s.studentId));
    const moved = new Set();
    for (const [x, y, g] of [['N1', 'N2', 'M'], ['N3', 'N5', 'F'], ['N4', 'N1', 'F']]) {
      const s1 = pick(x, g, moved), s2 = pick(y, g, moved);
      a[s1.studentId] = y; a[s2.studentId] = x; moved.add(s1.studentId); moved.add(s2.studentId);
    }
    const plan = { planId: 'plan-repair-1', version: 2, assignment: a };
    return { hostState: { project, snapshot: minimalSnapshot(project), plan }, moved };
  }
  const reasonOf = (sid) => `필수 분리 조건 해결을 위해 교환(가상 ${sid.slice(-4)})`;

  /** 읽어 온 교사용 표 → 학생별 확인. */
  function checkTeacherTable(rows, hostState, moved) {
    const { project, plan } = hostState;
    const [header, ...body] = rows;
    assert.deepEqual(header, ['새 반', '새 번호', '이름', '성별', '이전 반', '이전 번호', '기초 배정 반', '변경']);
    assert.equal(body.length, 136);
    const tName = new Map(project.targetClassSettings.classes.map((c) => [c.classId, c.name]));
    const cLabel = new Map(project.currentClasses.map((c) => [c.label, c.currentClassId]));
    const bySeat = new Map(project.students.map((s) => [`${s.currentClassId}#${s.currentNumber}`, s]));
    const seen = new Set();
    for (const r of body) {
      const s = bySeat.get(`${cLabel.get(r[4])}#${Number(r[5])}`);
      assert.ok(s, `학생을 찾지 못함: ${r.join(',')}`);
      assert.equal(r[2], s.name);
      assert.equal(r[0], tName.get(plan.assignment[s.studentId]), '새 반 = 수정안');
      assert.equal(r[6], tName.get(project.baseAssignment.assignment[s.studentId]), '기초 배정 반 = 원본');
      assert.equal(r[7], moved.has(s.studentId) ? '변경' : '', '변경 표시');
      seen.add(s.studentId);
    }
    assert.equal(seen.size, 136, '한 학생도 빠지거나 두 번 나오지 않는다');
  }
  function checkChangeTable(rows, hostState, moved, withReasons) {
    const { project, plan } = hostState;
    const [header, ...body] = rows;
    assert.deepEqual(header, ['이전 반', '이전 번호', '이름', '기초 배정 반', '최종 반', '근거']);
    assert.equal(body.length, moved.size);
    const tName = new Map(project.targetClassSettings.classes.map((c) => [c.classId, c.name]));
    const cLabel = new Map(project.currentClasses.map((c) => [c.label, c.currentClassId]));
    const bySeat = new Map(project.students.map((s) => [`${s.currentClassId}#${s.currentNumber}`, s]));
    for (const r of body) {
      const s = bySeat.get(`${cLabel.get(r[0])}#${Number(r[1])}`);
      assert.ok(moved.has(s.studentId)); assert.equal(r[2], s.name);
      assert.equal(r[3], tName.get(project.baseAssignment.assignment[s.studentId]));
      assert.equal(r[4], tName.get(plan.assignment[s.studentId]));
      assert.notEqual(r[3], r[4]);
      assert.equal(r[5] ?? '', withReasons ? reasonOf(s.studentId) : '');
    }
  }

  it('F1 교사용 줄: 기초 배정 반·변경 열이 수정안·원본과 같다(근거 문장 없이도)', () => {
    const { hostState, moved } = repairedHostState();
    const rows = teacherExcelRows(hostState);
    assert.equal(rows.filter((r) => r.changed).length, 6);
    for (const r of rows) assert.ok('baseClassId' in r && 'changed' in r);
    const ch = changeListRows(hostState);
    assert.equal(ch.length, moved.size); assert.ok(ch.every((r) => r.reason === ''));
    assert.equal(EXPORT_COLUMN_LABELS.baseClassId, '기초 배정 반'); assert.equal(EXPORT_COLUMN_LABELS.changed, '변경');
  });
  it('F2 [CSV] 교사용 파일 + 변경 내역 파일을 다시 읽으면 한 줄도 다르지 않다', () => {
    const { hostState, moved } = repairedHostState();
    const changeRows = [...moved].map((studentId) => ({ studentId, reason: reasonOf(studentId) }));
    const t = exportAssignment(hostState, { kind: 'teacher', format: 'csv', changeRows });
    assert.equal(t.ok, true, JSON.stringify(t));
    const tbl = readTable(t.bytes);
    checkTeacherTable(tbl.rows, hostState, moved);
    const c = exportChangeList(hostState, { format: 'csv', changeRows });
    assert.equal(c.ok, true); assert.equal(c.fileName, '반편성_변경내역.csv'); assert.equal(c.rowCount, 6);
    checkChangeTable(readTable(c.bytes).rows, hostState, moved, true);
    // 근거를 객체({studentId: 문장})로 넘겨도 같다
    const c2 = exportChangeList(hostState, { format: 'csv', changeRows: Object.fromEntries(changeRows.map((r) => [r.studentId, r.reason])) });
    assert.deepEqual(c2.bytes, c.bytes);
  });
  it("F3 [xlsx] 교사용 파일 첫 시트 '교사용' + 둘째 시트 '변경 내역'을 다시 읽으면 한 줄도 다르지 않다", (t) => {
    if (!needXlsx(t)) return;
    const { hostState, moved } = repairedHostState();
    const changeRows = [...moved].map((studentId) => ({ studentId, reason: reasonOf(studentId) }));
    const r = exportAssignment(hostState, { kind: 'teacher', format: 'xlsx', XLSX, changeRows });
    assert.equal(r.ok, true, JSON.stringify(r));
    const wb = readWorkbookTables(r.bytes, { XLSX });
    assert.deepEqual(wb.sheets.map((s) => s.name), ['교사용', CHANGE_LIST_SHEET_NAME]);
    checkTeacherTable(wb.sheets[0].rows, hostState, moved);
    checkChangeTable(wb.sheets[1].rows, hostState, moved, true);
    // 근거 없이 내보내면 근거 칸은 빈 칸
    const plain = readWorkbookTables(exportAssignment(hostState, { kind: 'teacher', format: 'xlsx', XLSX }).bytes, { XLSX });
    checkChangeTable(plain.sheets[1].rows, hostState, moved, false);
    const cx = exportChangeList(hostState, { format: 'xlsx', XLSX, changeRows });
    checkChangeTable(readWorkbookTables(cx.bytes, { XLSX }).sheets[0].rows, hostState, moved, true);
  });
  it('F4 변경이 없으면(기초 배정 그대로) 변경 표시 0명, 변경 내역은 머리글만', () => {
    const project = projectFromFile(singleSheetAoa(STUDENTS)).project;
    const hostState = { project, snapshot: minimalSnapshot(project), plan: { planId: 'p0', version: 1, assignment: { ...project.baseAssignment.assignment } } };
    assert.equal(teacherExcelRows(hostState).filter((r) => r.changed).length, 0);
    const c = exportChangeList(hostState, { format: 'csv' });
    assert.equal(c.ok, true); assert.equal(readTable(c.bytes).rows.length, 1);
  });
  it('F5 게시용은 기초 배정안이 있어도 없을 때와 바이트까지 같다 / 교사용은 기초 배정안이 없으면 예전 열 그대로', (t) => {
    const { hostState } = repairedHostState();
    const old = deepClone(hostState.project);
    delete old.baseAssignment; delete old.assignmentMode; delete old.repairSettings;
    const oldState = { ...hostState, project: old };
    for (const format of ['csv', ...(XLSX ? ['xlsx'] : [])]) {
      const a = exportAssignment(hostState, { kind: 'public', format, XLSX });
      const b = exportAssignment(oldState, { kind: 'public', format, XLSX });
      assert.equal(a.ok && b.ok, true);
      if (format === 'csv') assert.deepEqual(a.bytes, b.bytes);
      else assert.deepEqual(readWorkbookTables(a.bytes, { XLSX }).sheets, readWorkbookTables(b.bytes, { XLSX }).sheets);
    }
    const oldTeacher = exportAssignment(oldState, { kind: 'teacher', format: 'csv' });
    assert.deepEqual(oldTeacher.columns, ['새 반', '새 번호', '이름', '성별', '이전 반', '이전 번호']);
    assert.equal(exportChangeList(oldState, {}).code, 'NO_BASE_ASSIGNMENT');
    if (!needXlsx(t)) return;
    const ox = readWorkbookTables(exportAssignment(oldState, { kind: 'teacher', format: 'xlsx', XLSX }).bytes, { XLSX });
    assert.deepEqual(ox.sheets.map((s) => s.name), ['교사용'], '기초 배정안이 없으면 둘째 시트도 없다');
  });
  it('F6 수식 주입 방지·누출 검사가 새 열·새 시트에도 적용된다 / 변조된 원본으로는 내보내지 않는다', () => {
    const { hostState, moved } = repairedHostState();
    const first = [...moved][0];
    const c = exportChangeList(hostState, { format: 'csv', changeRows: [{ studentId: first, reason: '=HYPERLINK("http://x")' }] });
    const cell = readTable(c.bytes).rows.slice(1).map((r) => r[5]).find((v) => v);
    assert.ok(cell.startsWith("'="), cell);
    const leak = exportChangeList(hostState, { format: 'csv', changeRows: [{ studentId: first, reason: 'SENTINEL-W2-REASON' }], sentinels: ['SENTINEL-W2-REASON'] });
    assert.equal(leak.ok, false); assert.equal(leak.code, 'LEAK_BLOCKED');
    if (XLSX) {
      const lx = exportAssignment(hostState, { kind: 'teacher', format: 'xlsx', XLSX, changeRows: [{ studentId: first, reason: 'SENTINEL-W2-REASON' }], sentinels: ['SENTINEL-W2-REASON'] });
      assert.equal(lx.code, 'LEAK_BLOCKED', '둘째 시트에 표식 값이 있으면 파일을 만들지 않는다');
      const fx = exportAssignment(hostState, { kind: 'teacher', format: 'xlsx', XLSX, changeRows: [{ studentId: first, reason: '+cmd' }] });
      const wb = XLSX.read(fx.bytes, { type: 'array' });
      const vals = XLSX.utils.sheet_to_json(wb.Sheets[CHANGE_LIST_SHEET_NAME], { header: 1, raw: false }).flat();
      assert.ok(vals.includes("'+cmd")); assert.ok(!Object.values(wb.Sheets[CHANGE_LIST_SHEET_NAME]).some((v) => v && v.f), '수식 칸 없음');
    }
    const tampered = deepClone(hostState.project);
    const sid = Object.keys(tampered.baseAssignment.assignment)[0];
    tampered.baseAssignment.assignment[sid] = tampered.baseAssignment.assignment[sid] === 'N1' ? 'N2' : 'N1';
    const bad = { ...hostState, project: tampered };
    assert.equal(exportAssignment(bad, { kind: 'teacher', format: 'csv' }).code, 'BASE_ASSIGNMENT_TAMPERED');
    assert.equal(exportChangeList(bad, {}).code, 'BASE_ASSIGNMENT_TAMPERED');
    // 교사용 누출 검사: 기초 배정안 객체 자체는 교사용에도 금지
    assert.equal(scanForLeaks([{ newClassId: 'N1', baseAssignment: {} }], 'teacherExcel').ok, false);
  });
});

// ===========================================================================
// [G2A F2] 독립 검수 R2 결함 9건 회귀 시험 (docs/specs/gate2a-f2-baseplan-fix.md) — 합성 자료만
// 원칙: 의심스러우면 멈추고 교사에게 묻는다. 조용히 한쪽을 고르지 않는다.
// ===========================================================================
describe('F2 회귀: 기초 배정 가져오기·스키마 검수 결함 9건', () => {
  const H = ['현재 반', '번호', '이름', '성별', '배정 반', '학번', '석차', '성적'];
  // 현재 1반 3명·2반 3명 → 기초 배정 1반 3명·2반 3명 (가상)
  const ROWS = [
    [1, 1, '가상가', '남', 1, '1001', 1, 90], [1, 2, '가상나', '여', 2, '1002', 2, 85], [1, 3, '가상다', '남', 1, '1003', 3, 80],
    [2, 1, '가상라', '여', 2, '2001', 4, 75], [2, 2, '가상마', '남', 1, '2002', 5, 70], [2, 3, '가상바', '여', 2, '2003', 6, 65],
  ];
  const copyRows = () => ROWS.map((r) => [...r]);
  const smallRoster = (rows) => {
    const roster = importRoster([['반', '번호', '이름', '성별', '학번'], ...rows.map((r) => [String(r[0]), String(r[1]), r[2], r[3], r[5]])]);
    assert.equal(roster.ok, true, JSON.stringify(roster.issues));
    const built = buildProjectFromRoster(roster, { projectId: 'proj-f2', rosterVersion: 'roster-f2', targetClassIds: ['T1', 'T2'] });
    assert.equal(built.ok, true, JSON.stringify(built.errors));
    return { project: built.project, studentNoById: roster.studentNoById };
  };
  const build = (parsed, opts = {}) => buildProjectFromBasePlan(parsed, { projectId: 'proj-f2', importedAt: T0, ...opts });
  /** 오류면 아무것도 반영하지 않는다(연결 결과 비움·반영 거부·원래 명단 그대로). */
  const assertBlocked = (m, project, code) => {
    const before = JSON.stringify(project);
    assert.equal(m.ok, false);
    assert.ok(errorCodes(m).includes(code), JSON.stringify(errorCodes(m)));
    assert.deepEqual(m.assignmentByStudentId, {});
    assert.equal(m.scoresByStudentId, null);
    assert.throws(() => applyBasePlan(project, m, { importedAt: T0 }), (e) => e.code === 'BASE_PLAN_NOT_OK');
    assert.equal(JSON.stringify(project), before);
  };

  // --- A1·A2 (치명) 학번과 반·번호가 서로 다른 학생을 가리키면 막는다 ---
  for (const [label, other] of [['같은 반', 2], ['다른 반', 4]]) {
    it(`A1 동명이인(${label}) 두 학생의 학번만 바뀐 파일은 [명단 먼저]에서 ID_SEAT_MISMATCH 로 막힌다`, () => {
      const same = copyRows();
      same[other][2] = same[0][2]; // 같은 성별·같은 이름
      const base = smallRoster(same);
      assert.equal(matchBasePlanToProject(parseBasePlan([H, ...same]), base.project, base).ok, true, '바꾸기 전에는 정상');
      const flipped = same.map((r) => [...r]);
      flipped[0][4] = 2;
      [flipped[0][5], flipped[other][5]] = [flipped[other][5], flipped[0][5]];
      const m = matchBasePlanToProject(parseBasePlan([H, ...flipped]), base.project, base);
      assertBlocked(m, base.project, 'ID_SEAT_MISMATCH');
      const hit = m.issues.find((i) => i.code === 'ID_SEAT_MISMATCH');
      assert.equal(hit.ref.sheet, '시트1');
      assert.ok(hit.fields.includes(label === '같은 반' ? 'number' : 'classNo'), JSON.stringify(hit.fields));
      assert.match(hit.message, /'시트1' 시트 \d+행/);
      assert.match(hit.message, /현재 반|번호/);
    });
  }
  it('A1 [파일로 시작] 한 파일 안에서 학번이 같은데 반·번호가 다르면, 또 반·번호·이름이 같은데 학번이 다르면 ID_SEAT_MISMATCH', () => {
    const sameNo = copyRows();
    sameNo[2][5] = sameNo[0][5]; // 다른 학생(1반 3번)에게 1반 1번 학생의 학번
    const p1 = parseBasePlan([H, ...sameNo]);
    assert.equal(p1.ok, false);
    const hit = p1.issues.find((i) => i.code === 'ID_SEAT_MISMATCH');
    assert.ok(hit && hit.fields.includes('number') && hit.refs.length === 2, JSON.stringify(p1.issues));
    assert.match(hit.message, /'시트1' 시트 2·4행/);
    assert.equal(build(p1).project, null);
    const sameSeat = copyRows();
    sameSeat.push([...sameSeat[0]]);
    sameSeat[6][5] = '9999'; // 같은 반·번호·이름, 다른 학번
    const p2 = parseBasePlan([H, ...sameSeat]);
    assert.deepEqual(errorCodes(p2), ['ID_SEAT_MISMATCH']);
    // 학번·반·번호·이름이 모두 같은 두 줄은 예전처럼 "같은 학생 두 줄"
    const twice = copyRows();
    twice.push([...twice[0]]);
    assert.deepEqual(errorCodes(parseBasePlan([H, ...twice])), ['DUPLICATE_ROW_SAME_TARGET']);
  });
  it('A2 학번은 그대로 두고 현재 반과 배정 반을 바꾼 파일은 경고 없이 결합되지 않고 막힌다', () => {
    const base = smallRoster(ROWS);
    const swapped = copyRows().map((r) => { [r[0], r[4]] = [r[4], r[0]]; return r; });
    const m = matchBasePlanToProject(parseBasePlan([H, ...swapped]), base.project, base);
    assertBlocked(m, base.project, 'ID_SEAT_MISMATCH');
    for (const i of m.issues.filter((x) => x.code === 'ID_SEAT_MISMATCH')) assert.deepEqual(i.fields, ['classNo']);
    assert.equal(m.issues.filter((x) => x.code === 'ID_SEAT_MISMATCH').length, 2, '현재 반이 실제로 바뀐 두 학생');
  });
  it('A 반·번호로 찾았는데 학번 칸이 명단과 다르면 막고, 앞자리 0만 다른 학번은 같은 학생으로 본다', () => {
    const base = smallRoster(ROWS);
    const typo = copyRows();
    typo[1][5] = '7777'; // 명단에 없는 학번 → 반·번호로 찾은 학생(학번 1002)과 다름
    const m = matchBasePlanToProject(parseBasePlan([H, ...typo]), base.project, base);
    assertBlocked(m, base.project, 'ID_SEAT_MISMATCH');
    assert.deepEqual(m.issues.find((i) => i.code === 'ID_SEAT_MISMATCH').fields, ['studentNo']);
    const zero = copyRows();
    zero[1][5] = '01002';
    const ok = matchBasePlanToProject(parseBasePlan([H, ...zero]), base.project, base);
    assert.equal(ok.ok, true, JSON.stringify(errorCodes(ok)));
    assert.deepEqual(ok.matchedBy, { studentNo: 5, seat: 1, name: 0 });
  });

  // --- C (치명) 시트 이름과 표 위 제목의 반이 다르면 멈춘다 ---
  const perSheet = (sheetNo, titleNo) => ({
    name: `${sheetNo}반`,
    rows: [[`${titleNo}반 배정표(가상)`], H.slice(0, 4), ...ROWS.filter((r) => r[4] === sheetNo).map((r) => r.slice(0, 4))],
  });
  it('C 시트 이름(1반)과 제목(2반)이 뒤바뀌면 SHEET_TITLE_CLASS_MISMATCH 로 멈추고 두 위치를 알린다', () => {
    const p = parseBasePlan({ sheets: [perSheet(1, 2), perSheet(2, 1)] });
    assert.equal(p.ok, false);
    assert.deepEqual(errorCodes(p), ['SHEET_TITLE_CLASS_MISMATCH', 'SHEET_TITLE_CLASS_MISMATCH']);
    const i = p.issues.find((x) => x.ref.sheet === '1반');
    assert.deepEqual([i.sheetLabel, i.titleLabel, i.ref.row], ['1반', '2반', 1]);
    assert.match(i.message, /'1반' 시트: 시트 이름은 '1반', 표 위 제목\(1행\)은 '2반'/);
    assert.equal(build(p).project, null);
  });
  it("C 교사가 classLabelFrom:'sheet'|'title' 로 고르면 그쪽을 따른다 / 둘이 같거나 한쪽만 있으면 예전처럼", () => {
    const input = { sheets: [perSheet(1, 2), perSheet(2, 1)] };
    const bySheet = parseBasePlan(input, { classLabelFrom: 'sheet' });
    assert.equal(bySheet.ok, true, JSON.stringify(bySheet.issues));
    assert.deepEqual(bySheet.sheets.map((s) => [s.name, s.targetLabel]), [['1반', '1반'], ['2반', '2반']]);
    const byTitle = parseBasePlan(input, { classLabelFrom: 'title' });
    assert.equal(byTitle.ok, true, JSON.stringify(byTitle.issues));
    assert.deepEqual(byTitle.sheets.map((s) => [s.name, s.targetLabel]), [['1반', '2반'], ['2반', '1반']]);
    assert.equal(parseBasePlan({ sheets: [perSheet(1, 1), perSheet(2, 2)] }).ok, true);
    const titleOnly = [perSheet(1, 1), perSheet(2, 2)].map((s, k) => ({ ...s, name: `Sheet${k + 1}` }));
    assert.deepEqual(parseBasePlan({ sheets: titleOnly }).targetLabels, ['1반', '2반']);
  });

  // --- B (중요) 배정 반으로 볼 수 있는 열이 둘 이상이고 값이 다르면 멈춘다 ---
  it('B 배정 반·새 반 열에 정반대 배정 → TARGET_CLASS_COLUMN_DUPLICATE, 값이 전부 같으면 통과, 교사가 열을 고르면 그 열', () => {
    const conflict = parseBasePlan([[...H, '새 반'], ...ROWS.map((r) => [...r, 3 - r[4]])]);
    assert.equal(conflict.ok, false);
    assert.deepEqual(errorCodes(conflict), ['TARGET_CLASS_COLUMN_DUPLICATE']);
    const i = conflict.issues[0];
    assert.deepEqual([i.columns, i.headers, i.rows.length], [[4, 8], ['배정 반', '새 반'], 6]);
    assert.equal(build(conflict).project, null);
    const same = parseBasePlan([[...H, '새 반'], ...ROWS.map((r) => [...r, `${r[4]}반`])]);
    assert.equal(same.ok, true, JSON.stringify(same.issues));
    assert.equal(same.issues.filter((x) => x.severity !== 'info').length, 0);
    const chosen = parseBasePlan([[...H, '새 반'], ...ROWS.map((r) => [...r, 3 - r[4]])], { mapping: { targetClass: '새 반' } });
    assert.equal(chosen.ok, true, JSON.stringify(chosen.issues));
    assert.deepEqual(chosen.rows.map((r) => r.targetKey), ROWS.map((r) => String(3 - r[4])));
  });

  // --- D (중요) 반 이름이 있고 학생 줄이 있는데 머리글을 못 읽은 시트는 건너뛰지 않는다 ---
  it('D 머리글(이름)이 빠진 3반 시트 → SHEET_HEADER_UNREADABLE, 교사가 skipSheets 로 빼면 통과, 요약·빈 시트는 예전처럼 안내만', () => {
    const odd = { name: '3반', rows: [['현재 반', '번호', '', '성별'], ['3', '1', '가상X', '여']] };
    const summary = { name: '요약', rows: [['반별 인원(가상)'], ['구분', '인원'], ['1반', '3'], ['2반', '3']] };
    const sheets = [perSheet(1, 1), perSheet(2, 2), odd, summary, { name: '빈 시트', rows: [] }];
    const p = parseBasePlan({ sheets });
    assert.equal(p.ok, false);
    assert.deepEqual(errorCodes(p), ['SHEET_HEADER_UNREADABLE']);
    assert.match(p.issues.find((i) => i.code === 'SHEET_HEADER_UNREADABLE').message, /^'3반' 시트: /);
    assert.equal(build(p).project, null);
    const skipped = parseBasePlan({ sheets }, { skipSheets: ['3반'] });
    assert.equal(skipped.ok, true, JSON.stringify(skipped.issues));
    assert.equal(skipped.rows.length, 6);
    assert.ok(skipped.issues.some((i) => i.code === 'SHEET_SKIPPED' && i.ref.sheet === '3반' && i.byTeacher === true));
    assert.deepEqual(skipped.issues.filter((i) => i.code === 'SHEET_SKIPPED').map((i) => i.ref.sheet).sort(), ['3반', '빈 시트', '요약'].sort());
  });

  it("D-2 성별 칸이 없는 3반 시트도 이름 줄이 여러 줄이면 조용히 건너뛰지 않는다", () => {
    const odd = { name: "3반", rows: [["번호", ""], ["1", "가상X"], ["2", "가상Y"], ["3", "가상Z"]] };
    const p = parseBasePlan({ sheets: [perSheet(1, 1), perSheet(2, 2), odd] });
    assert.equal(p.ok, false);
    assert.deepEqual(errorCodes(p), ["SHEET_HEADER_UNREADABLE"]);
    assert.equal(parseBasePlan({ sheets: [perSheet(1, 1), perSheet(2, 2), odd] }, { skipSheets: ["3반"] }).ok, true);
  });

  // --- E (중요) 숫자 칸은 표시 형식이 아니라 실제 값, '1.0' 은 정수 ---
  it("E 엑셀 숫자 1 + 표시 형식 '0.0' 인 현재 반·번호는 반 1·번호 1로 읽는다(INVALID_CLASS 아님)", (t) => {
    if (!needXlsx(t)) return;
    const edit = (ws) => { for (let r = 2; r <= 7; r++) { ws[`A${r}`].z = '0.0'; ws[`B${r}`].z = '0.0'; } };
    const p = parseBasePlan(sheetsToXlsx(XLSX, [{ name: '배정표', rows: [H, ...ROWS], edit }]), { XLSX });
    assert.equal(p.ok, true, JSON.stringify(p.issues));
    assert.deepEqual(p.rows.map((r) => [r.classNo, r.number]), ROWS.map((r) => [r[0], r[1]]));
    assert.equal(build(p).ok, true);
  });
  it("E 배정 반 숫자 한 칸만 표시 형식 '0.0' 이어도 반은 1반·2반 둘(1.0반이 따로 생기지 않음), 1.5 는 반올림하지 않고 오류", (t) => {
    if (!needXlsx(t)) return;
    const p = parseBasePlan(sheetsToXlsx(XLSX, [{ name: '배정표', rows: [H, ...ROWS], edit: (ws) => { ws.E2.z = '0.0'; } }]), { XLSX });
    assert.equal(p.ok, true, JSON.stringify(p.issues));
    assert.deepEqual(p.targetLabels, ['1반', '2반']);
    const half = copyRows();
    half[0][1] = 1.5; // 표시 형식 '0' 이면 화면에는 2 로 보이지만 실제 값은 1.5
    const bad = parseBasePlan(sheetsToXlsx(XLSX, [{ name: '배정표', rows: [H, ...half], edit: (ws) => { ws.B2.z = '0'; } }]), { XLSX });
    assert.deepEqual(errorCodes(bad), ['INVALID_NUMBER']);
  });
  it("E 글자 '1.0'·'3.00' 은 정수로 보고(현재 반·번호·배정 반), 학번 앞자리 0 과 '2-1' 같은 반 이름은 그대로 둔다", () => {
    const rows = copyRows().map((r) => [`${r[0]}.0`, `${r[1]}.00`, r[2], r[3], `${r[4]}.0`, `0${r[5]}`, r[6], r[7]]);
    const p = parseBasePlan([H, ...rows]);
    assert.equal(p.ok, true, JSON.stringify(p.issues));
    assert.deepEqual(p.rows.map((r) => [r.classNo, r.number, r.targetKey]), ROWS.map((r) => [r[0], r[1], String(r[4])]));
    assert.deepEqual(p.targetLabels, ['1반', '2반']);
    assert.deepEqual(p.rows.map((r) => r.studentNo), ROWS.map((r) => `0${r[5]}`));
    const dash = parseBasePlan([H, ...copyRows().map((r) => [...r.slice(0, 4), `2-${r[4]}`, ...r.slice(5)])]);
    assert.deepEqual(dash.targetLabels, ['2-1', '2-2']);
  });

  // --- F (경미) 누락 경고는 실제로 쓰기로 한 열 기준 ---
  it('F 석차·성적 열이 둘 다 있고 성적을 고르면 성적 누락 줄만 알린다(석차 누락 줄은 알리지 않음) — 두 경로 모두', () => {
    const rows = copyRows();
    rows[0][6] = '결시'; // 2행 석차 없음
    rows[1][7] = '-'; // 3행 성적 없음
    const p = parseBasePlan([H, ...rows]);
    const warn = (r) => r.issues.filter((i) => i.code === 'MEASURE_MISSING').map((i) => [i.field, i.ref.row]);
    assert.deepEqual(warn(build(p, { measure: 'score' })), [['score', 3]]);
    assert.deepEqual(warn(build(p, { measure: 'rank' })), [['rank', 2]]);
    assert.deepEqual(warn(build(p)), [['rank', 2]], '자동은 석차');
    assert.deepEqual(warn(build(p, { measure: 'none' })), []);
    const base = smallRoster(ROWS);
    assert.deepEqual(warn(matchBasePlanToProject(p, base.project, { ...base, measure: 'score' })), [['score', 3]]);
    assert.equal(build(p, { measure: 'score' }).project.students.find((s) => s.name === '가상나').score, null);
  });
  it('F 석차는 다 있고 성적만 빠졌을 때 성적을 고르면 경고가 나온다(예전에는 경고 자체가 없었다)', () => {
    const rows = copyRows();
    rows[3][7] = '';
    const p = parseBasePlan([H, ...rows]);
    assert.deepEqual(p.issues.filter((i) => i.code === 'MEASURE_MISSING'), [], '읽기 단계(자동=석차)에는 경고 없음');
    const b = build(p, { measure: 'score' });
    assert.deepEqual(b.issues.filter((i) => i.code === 'MEASURE_MISSING').map((i) => [i.field, i.ref.sheet, i.ref.row]), [['score', '시트1', 5]]);
  });

  // --- G (중요) 잘못된 classIds 에서 예외 대신 오류 목록 ---
  it('G validateProject 는 classIds 가 배열이 아니어도(학급 고정·기초 배정안이 있어도) 던지지 않고 오류를 돌려준다', () => {
    const p0 = build(parseBasePlan([H, ...ROWS])).project;
    const sid = p0.students[0].studentId;
    for (const bad of [{}, 'N1N2', null, 5, true]) {
      const p = deepClone(p0);
      p.targetClassSettings.classIds = bad;
      p.fixedAssignments = [{ studentId: sid, targetClassId: 'N1' }];
      let errors;
      assert.doesNotThrow(() => { errors = validateProject(p); }, String(bad));
      assert.ok(errors.some((e) => e.code === 'SCHEMA_INVALID' && e.path === 'targetClassSettings'), JSON.stringify(errors.slice(0, 3)));
    }
    const p = deepClone(p0);
    p.fixedAssignments = {};
    assert.doesNotThrow(() => validateProject(p));
    assert.ok(validateProject(p).some((e) => e.path === 'fixedAssignments'));
  });

  // --- H (경미) importedAt 은 실제로 있는 ISO 날짜·시각만 ---
  it('H baseAssignment.importedAt: ISO 날짜·시각만 통과(어제·날짜만·없는 날짜·25시는 오류)', () => {
    const p0 = build(parseBasePlan([H, ...ROWS])).project;
    const withAt = (v) => { const p = deepClone(p0); p.baseAssignment.importedAt = v; return validateProject(p).filter((e) => e.path === 'baseAssignment.importedAt'); };
    for (const good of [T0, '2026-12-16T18:00:00+09:00', '2026-12-16T09:00Z', '2028-02-29T00:00:00Z']) assert.deepEqual(withAt(good), [], good);
    for (const bad of ['어제', '2026-12-16', '2026-02-30T00:00:00Z', '2026-12-16T25:00:00Z', '2026-13-01T00:00:00Z', '2026-12-16 09:00:00', '']) {
      assert.equal(withAt(bad).length, 1, bad);
    }
  });

  // --- I (중요) 보정 방식 필수 정원 = 기초 인원 ± REPAIR_CAPACITY_SLACK ---
  it('I 보정 방식에서 반 정원이 기초 인원 ±2 가 아니면 BASE_CAPACITY_MISMATCH(인원 허용 폭과 무관), 전체 자동·옛 자료는 그대로', () => {
    const p0 = build(parseBasePlan([H, ...ROWS]), { sizeTolerance: 1 }).project;
    assert.deepEqual(validateProject(p0), []);
    assert.deepEqual(p0.targetClassSettings.classes.map((c) => [c.minSize, c.maxSize]), [[1, 5], [1, 5]]);
    const wide = deepClone(p0); wide.targetClassSettings.classes[0].maxSize = 99;
    assert.deepEqual(validateProject(wide).map((e) => [e.code, e.path]), [['BASE_CAPACITY_MISMATCH', 'targetClassSettings.classes[0]']]);
    const narrow = deepClone(p0); narrow.targetClassSettings.classes[1].minSize = 3;
    assert.deepEqual(validateProject(narrow).map((e) => e.code), ['BASE_CAPACITY_MISMATCH']);
    for (const tol of [0, 2]) { const q = deepClone(p0); q.repairSettings.sizeTolerance = tol; assert.deepEqual(validateProject(q), [], `sizeTolerance ${tol}`); }
    const full = deepClone(wide); full.assignmentMode = 'full';
    assert.deepEqual(validateProject(full), []);
    const old = deepClone(wide); delete old.assignmentMode; delete old.baseAssignment; delete old.repairSettings;
    assert.deepEqual(validateProject(old), []);
    const noClasses = deepClone(p0); delete noClasses.targetClassSettings.classes;
    assert.deepEqual(validateProject(noClasses).map((e) => e.code), ['BASE_CAPACITY_MISMATCH']);
  });
});
