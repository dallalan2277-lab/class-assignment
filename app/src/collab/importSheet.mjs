import { readWorkbookTables, findHeaderRow } from '../core/importers/tableParser.mjs';
import { importRoster, normalizeGender, ROSTER_FIELD_LABELS } from '../core/importers/roster.mjs';
import {
  classifyBasePlanHeader, extractClassLabel, integerLikeText, parseBasePlan, matchBasePlanToProject,
} from '../core/importers/basePlan.mjs';
import { parseScoreCell } from '../core/importers/scores.mjs';
import { templateTable } from '../core/exporters/templates.mjs';
import { LIMITS, MARKS, RELATION_LABELS } from './cells.mjs';
import { buildRelations, extraColumn, groupSheetOf, readYesNo } from './importRelations.mjs';

// 원본 위치는 연결 오류를 안내할 때만 쓴다. 표에 저장할 칸에는 섞이지 않는다.
const SOURCE = Symbol('source');
const error = (message, ref) => ({ severity: 'error', message, ...(ref && { ref }) });
const digits = text => text.replace(/[０-９]/g, c => String(c.charCodeAt(0) - 0xff10)).replace(/．/g, '.');
// 학년 열을 따로 두고 반 번호만 적는 열을 '학반'이라고도 한다.
const headerText = text => (/^\s*학\s*반\s*$/.test(text) ? '반' : digits(text));
const numericFields = new Set(['classNo', 'number', 'targetClass', 'score', 'rank']);

function prepareSheet(sheet, issues) {
  const { rows, values, name, rowNumbers } = sheet;
  const { index } = findHeaderRow(rows, c => classifyBasePlanHeader(headerText(c)), { maxScan: 15 });
  const header = (rows[index] ?? []).map(headerText);
  const fields = header.map(h => {
    const c = classifyBasePlanHeader(h);
    if (c?.bare || c?.gradeClass === 1) return 'classNo';
    return c?.gradeClass ? 'targetClass' : c?.field;
  });
  const normalized = rows.map((row, i) => {
    if (i <= index) return row.map(headerText);
    return row.map((v, j) => {
      if (!numericFields.has(fields[j])) return v;
      const raw = values?.[i]?.[j];
      const t = typeof raw === 'number' ? String(raw) : digits(v.trim());
      const value = integerLikeText(t);
      // 옛 반 이름 인식기는 '-1반'의 1이나 '1.5'의 5만 떼어 읽을 수도 있다.
      if (['classNo', 'targetClass'].includes(fields[j]) && value && fields.includes('name')
          && !/^(?:(?:신|새)\s*|\d+\s*(?:학년|-)\s*)?\d+\s*반?$/.test(value)) {
        issues.push(error('반은 정수로 적어 주세요. 예를 들어 3반 또는 2학년 3반으로 적습니다.', { sheet: name, row: rowNumbers[i] }));
      }
      return value;
    });
  });
  return {
    name, rows: normalized, fields, index,
    extras: header.flatMap((h, j) => (extraColumn(h) ? [[extraColumn(h), j]] : [])),
    ref: i => ({ sheet: name, row: rowNumbers[i] ?? i + 1 }),
    label: extractClassLabel(digits(name)) || normalized.slice(0, index).flat().some(extractClassLabel),
  };
}

/** 숨긴 시트의 이름(엑셀만). 명단 양식이 자기 계산에 쓰는 시트라 학생 명단이 아니면 읽지 않는다. */
function hiddenSheets(input, XLSX) {
  const book = XLSX.read(input instanceof ArrayBuffer ? new Uint8Array(input) : input, { type: 'array', sheetRows: 1 });
  return new Set(book.SheetNames.filter((_, i) => book.Workbook?.Sheets?.[i]?.Hidden));
}

/** 그룹 시트의 줄들. 어떤 관계로 읽었는지 알리고, 시트 이름으로 알 수 없으면 읽지 않는다. */
function readGroups(sheet, { index, columns, type }, issues) {
  if (!type) {
    issues.push({ severity: 'warn', message: "시트 이름만으로는 떼어 놓을 학생인지 같은 반이 될 학생인지 알 수 없어 읽지 않았습니다. 시트 이름을 '떨어뜨릴 학생'이나 '같은 반 학생'으로 바꿔 주세요.", ref: sheet.ref(index) });
    return [];
  }
  issues.push({ severity: 'info', message: `시트 이름을 보고 줄마다 '${RELATION_LABELS[type]}'으로 읽었습니다.`, ref: { sheet: sheet.name } });
  return sheet.rows.slice(index + 1).map((row, i) => ({ type, cells: columns.map(j => row[j] ?? ''), ref: sheet.ref(index + 1 + i) }));
}

/** 한 줄에서 더 읽는 것: 켜진 학생 표시(marks)와 관계가 되는 칸(extra — buildRelations 가 푼다). */
function readExtras(sheet, i, issues) {
  const extra = { ref: sheet.ref(i), grade: Number(/\d+/.exec(sheet.rows[i][sheet.fields.indexOf('grade')])?.[0]) || null };
  for (const [key, j] of sheet.extras) {
    // 동명이인은 적힌 값이 아니라 이름으로 알아낸다. 열이 있으면 그 관계를 바란다는 뜻으로만 본다.
    extra[key] = key === 'sameName' || [extra[key], sheet.rows[i][j]].filter(Boolean).join(', ');
  }
  const marks = MARKS.filter(({ key, label }) => {
    const on = readYesNo(extra[key] ?? '');
    if (on === null) issues.push({ severity: 'warn', message: `'${label}' 칸이 O인지 X인지 알 수 없어 표시하지 않았습니다.`, ref: extra.ref });
    return on;
  }).map(({ key }) => key);
  return { extra, marks };
}

function countBy(rows, key) {
  const counts = new Map();
  for (const row of rows) {
    const n = row[key];
    if (n != null) counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => a - b).map(([n, count]) => ({ [key]: n, count }));
}

function checkScore(value, field, ref, issues) {
  if (value == null) return;
  const min = field === 'rank' ? 1 : LIMITS.scoreMin;
  if (!Number.isFinite(value) || value < min || value > LIMITS.scoreMax) {
    issues.push(error(`${field === 'rank' ? '석차' : '성적'} 칸에 ${min}~${LIMITS.scoreMax} 사이 숫자를 입력해 주세요.`, ref));
  }
}

function readRoster(sheets, scoreKind, issues) {
  // 시트별 열 순서를 맞춘 뒤 한 번에 검사해야 시트 사이의 번호 중복도 잡힌다.
  const keys = Object.keys(ROSTER_FIELD_LABELS);
  const grid = [keys.map(k => ROSTER_FIELD_LABELS[k])];
  const refs = [null];
  const scores = [];
  const places = []; // 줄마다 [시트, 자리]
  for (const sheet of sheets) {
    const { fields, rows, index } = sheet;
    const missing = ['classNo', 'number', 'name', 'gender'].filter(k => !fields.includes(k));
    if (missing.length) {
      issues.push(error(`${missing.map(k => ROSTER_FIELD_LABELS[k]).join('·')} 열이 없습니다. 머리글을 확인해 주세요.`, sheet.ref(index)));
      continue;
    }
    for (let i = index + 1; i < rows.length; i++) {
      const get = k => rows[i][fields.indexOf(k)] ?? '';
      const ref = sheet.ref(i);
      grid.push(keys.map(get));
      refs.push(ref);
      let score = null;
      for (const field of ['rank', 'score']) {
        if (!fields.includes(field)) continue;
        const cell = parseScoreCell(get(field));
        if (cell.kind !== 'missing') checkScore(cell.value ?? NaN, field, ref, issues);
        if (field === scoreKind) score = cell.value ?? null;
      }
      scores.push(score);
      places.push([sheet, i]);
    }
  }
  const roster = importRoster(grid, {
    headerRowIndex: 0, mapping: Object.fromEntries(keys.map((key, i) => [key, i])), classIdOf: n => n,
  });
  for (const issue of roster.issues) {
    const ref = refs[(issue.rowNumber ?? issue.rowNumbers?.at(-1)) - 1];
    const message = issue.fields ? `${issue.fields.map(k => ROSTER_FIELD_LABELS[k]).join('·')} 칸을 채워 주세요.` : issue.message;
    issues.push({ severity: issue.level === 'warning' ? 'warn' : issue.level, message, ref });
  }
  if (!roster.ok) return [];
  return roster.students.flatMap((s, i) => s.excluded ? [] : [{
    ref: refs[i + 1], classNo: s.currentClassId, number: s.currentNumber, name: s.name,
    gender: s.gender, score: scores[i], baseClass: null, ...readExtras(...places[i], issues),
  }]);
}

function readPlan(sheets, scoreKind, issues) {
  // 배열로 다시 읽는 옛 모듈은 빈 줄을 빼고 센다. 오류 위치를 실제 엑셀 줄로 되돌린다.
  const byName = new Map(sheets.map(s => [digits(s.name), s]));
  const original = ref => {
    const sheet = byName.get(ref?.sheet);
    if (!sheet) return ref;
    return ref.row ? sheet.ref(ref.row - 1) : sheet.ref(sheet.index);
  };
  const plan = parseBasePlan({ sheets: sheets.map(s => ({ name: digits(s.name), rows: s.rows })) });
  // 합계로 판단해 건너뛴 줄 중 일부만 채운 학생 줄이 있으면 파일 전체를 막는다.
  for (const { name, headerRowIndex, mapping } of plan.sheets) {
    const sheet = byName.get(name);
    const seen = new Set(plan.rows.filter(r => r.ref.sheet === name).map(r => r.ref.row));
    for (let i = headerRowIndex + 1; i < sheet.rows.length; i++) {
      if (seen.has(i + 1)) continue;
      const cells = sheet.rows[i];
      if (cells.some(c => /^(합계|계|소계|총계|평균|인원|총원)$/.test(c.trim()))) continue;
      if (['name', 'gender', 'classNo', 'number', 'targetClass', 'studentNo'].some(k => cells[mapping[k]]?.trim())) {
        issues.push(error('학생 줄을 읽지 못했습니다. 반·번호·이름·성별이 모두 있는지 확인해 주세요.', sheet.ref(i)));
      }
    }
  }
  for (const issue of plan.issues) {
    const ref = original(issue.ref ?? issue.refs?.at(-1) ?? plan.rows[0]?.ref);
    issues.push({ severity: issue.severity, message: issue.message, ref });
  }
  const rows = [];
  for (const r of plan.rows) {
    const ref = original(r.ref);
    if (r.excluded) {
      issues.push({ severity: 'info', message: '제외 표시가 있어 명단에서 뺐습니다.', ref });
      continue;
    }
    const missing = ['classNo', 'number', 'gender'].filter(k => r[k] == null);
    if (missing.length) issues.push(error(`${missing.map(k => ROSTER_FIELD_LABELS[k]).join('·')} 칸을 채워 주세요.`, ref));
    checkScore(r.rank, 'rank', ref, issues);
    checkScore(r.score, 'score', ref, issues);
    const baseClass = Number(r.targetKey);
    if (!Number.isInteger(baseClass) || baseClass < 1 || baseClass > LIMITS.classMax) {
      issues.push(error(`기초 반은 1~${LIMITS.classMax} 사이 정수로 입력해 주세요.`, ref));
    }
    rows.push({ ...r, ref, baseClass, score: scoreKind ? r[scoreKind] : null, ...readExtras(byName.get(r.ref.sheet), r.ref.row - 1, issues) });
  }
  return rows;
}

/**
 * 명단·기초 배정안 읽기. 돌려주는 모양은 docs/collab/03_design_assign_on_sheet.md 3.5.
 * relations 의 members 는 rows 의 자리 번호다(저장할 때 학생 문서 번호로 바꾼다).
 * 표시가 있는 학생의 줄에만 그 표시의 key 가 true 로 들어 있다(다문화 multicultural·특수반 specialClass).
 */
export async function parseForSheet(input, { XLSX = null, fileName = '' } = {}) {
  const book = readWorkbookTables(input, { XLSX, defaultSheetName: fileName || '시트1' });
  const issues = [];
  if (!book.ok) issues.push(error(book.message));
  const hidden = book.source === 'xlsx' ? hiddenSheets(input, XLSX) : new Set();
  const skipped = [];
  const groups = [];
  const sheets = (book.sheets ?? []).flatMap(s => {
    const found = [];
    const sheet = prepareSheet(s, found);
    const isRoster = ['name', 'number', 'gender'].every(k => sheet.fields.includes(k));
    if (hidden.has(s.name) && !isRoster) { skipped.push(s.name); return []; }
    const group = sheet.fields.includes('name') ? null : groupSheetOf(sheet);
    if (group) { groups.push(...readGroups(sheet, group, issues)); return []; }
    issues.push(...found);
    return [sheet];
  });
  const tables = sheets.filter(s => s.fields.includes('name'));
  const isPlan = sheets.some(s => s.fields.includes('targetClass'))
    || (tables.length > 1 && tables.some(s => s.label));
  const kind = isPlan ? 'basePlan' : 'roster';
  const has = key => tables.some(s => s.fields.includes(key));
  const scoreKind = has('rank') ? 'rank' : has('score') ? 'score' : null;
  if (has('rank') && has('score')) {
    issues.push({ severity: 'warn', message: '석차와 성적 열이 모두 있어 석차를 사용합니다.' });
  }
  for (const s of sheets) {
    if (!s.rows.length) continue;
    if (s.fields.includes('name')) {
      const repeated = s.fields.some((k, i) => k && k !== 'targetClass' && s.fields.indexOf(k) !== i);
      if (repeated) issues.push(error('같은 항목을 뜻하는 열이 두 개 이상입니다. 머리글을 확인해 주세요.', s.ref(s.index)));
      if (scoreKind === 'rank' && !s.fields.includes('rank') && s.fields.includes('score')) {
        issues.push(error('다른 시트는 석차를 사용합니다. 성적과 석차 중 한 가지로 맞춰 주세요.', s.ref(s.index)));
      }
    }
    if (!s.fields.includes('name')) {
      if (s.fields.includes('number') || s.fields.includes('gender') || !tables.length
          || s.rows.some(row => row.some(c => normalizeGender(c)) && row.filter(c => /^\d+$/.test(c)).length >= 2
            && row.some(c => /^[가-힣a-z]{2,}$/i.test(c.trim()) && !normalizeGender(c)))) {
        issues.push(error('이름 열을 찾지 못했습니다. 머리글을 확인해 주세요.', s.ref(s.index)));
      } else if (!isPlan) skipped.push(s.name);
    } else if (s.rows.length === s.index + 1) {
      issues.push(error('머리글 아래에 학생 명단이 없습니다.', s.ref(s.index)));
    }
  }
  const records = isPlan ? readPlan(sheets, scoreKind, issues) : readRoster(tables, scoreKind, issues);
  const rows = records.map(({ classNo: prevClass, number, name, gender, score, baseClass, marks, ref }) => {
    if (prevClass > LIMITS.classMax) issues.push(error(`이전 반은 1~${LIMITS.classMax} 사이로 입력해 주세요.`, ref));
    if (number > LIMITS.numberMax) issues.push(error(`번호는 1~${LIMITS.numberMax} 사이로 입력해 주세요.`, ref));
    if (name.length > LIMITS.nameMax) issues.push(error(`이름은 ${LIMITS.nameMax}자까지 입력할 수 있습니다.`, ref));
    const row = { prevClass, number, name, gender: gender === 'M' ? '남' : '여', score, baseClass, ...Object.fromEntries(marks.map(key => [key, true])) };
    return Object.defineProperty(row, SOURCE, { value: ref });
  });
  if (!rows.length && !issues.some(i => i.severity === 'error')) issues.push(error('가져올 학생이 없습니다.'));
  const ok = !issues.some(i => i.severity === 'error');
  const linked = ok ? buildRelations(rows, groups, records.map(r => r.extra)) : { relations: [], issues: [] };
  issues.push(...linked.issues);
  if (skipped.length) issues.push({ severity: 'info', message: `학생 명단이 아닌 시트는 읽지 않았습니다: ${skipped.join(', ')}` });
  const summary = { students: rows.length, classes: countBy(rows, 'prevClass'), baseClasses: countBy(rows, 'baseClass') };
  return { ok, kind, rows: ok ? rows : [], relations: linked.relations, scoreKind, classCount: isPlan ? summary.baseClasses.length : null, summary, issues };
}

export function matchBaseToStudents(parsed, students) {
  const issues = [...(parsed?.issues ?? [])];
  const fail = () => ({ ok: false, updates: [], issues });
  if (!parsed?.ok || parsed.kind !== 'basePlan' || !parsed.rows.length || issues.some(i => i.severity === 'error')) {
    if (!issues.some(i => i.severity === 'error')) issues.push(error('새 반 열이 있는 기초 배정안을 먼저 읽어 주세요.'));
    return fail();
  }

  const seats = new Set();
  const ids = new Set();
  const roster = students.map((s, i) => {
    if (!s.id || ids.has(s.id)) issues.push(error('기존 명단의 학생 식별 번호가 비었거나 겹칩니다.', { sheet: '기존 명단', row: i + 1 }));
    ids.add(s.id);
    if (s.prevClass != null && s.number != null) {
      const seat = `${s.prevClass}반 ${s.number}번`;
      if (seats.has(seat)) issues.push(error(`기존 명단에 ${seat} 학생이 두 명 이상입니다.`, { sheet: '기존 명단', row: i + 1 }));
      seats.add(seat);
    }
    return { studentId: `s${i}`, currentClassId: `C${s.prevClass}`, currentNumber: s.number, name: s.name, gender: normalizeGender(s.gender) };
  });
  const rows = parsed.rows.map((r, i) => {
    const ref = r[SOURCE] ?? { sheet: '기초 배정안', row: i + 2 };
    if (!Number.isInteger(r.baseClass) || r.baseClass < 1 || r.baseClass > LIMITS.classMax) {
      issues.push(error(`기초 반은 1~${LIMITS.classMax} 사이 정수로 입력해 주세요.`, ref));
    }
    return { ref, classNo: r.prevClass, number: r.number, name: r.name, gender: normalizeGender(r.gender),
      targetKey: String(r.baseClass), [parsed.scoreKind ?? 'score']: r.score };
  });
  if (issues.some(i => i.severity === 'error')) return fail();

  // 옛 모듈이 붙이는 N1, N2…는 임시 번호다. 실제 반 번호가 띄엄띄엄 있어도 원래 값으로 돌린다.
  const targetClasses = countBy(parsed.rows, 'baseClass').map(({ baseClass, count }) => ({
    key: String(baseClass), label: `${baseClass}반`, count,
  }));
  const match = matchBasePlanToProject({
    ok: true, rows, targetClasses, issues: [],
    measures: { rankColumn: parsed.scoreKind === 'rank', scoreColumn: parsed.scoreKind === 'score' },
  }, { students: roster, currentClasses: [...new Set(students.map(s => s.prevClass))].map(n => ({
    currentClassId: `C${n}`, label: `${n}반`,
  })) });
  for (const issue of match.issues) {
    const i = roster.findIndex(s => s.studentId === issue.studentId);
    const ref = issue.ref ?? issue.refs?.at(-1) ?? (i >= 0 ? { sheet: '기존 명단', row: i + 1 } : undefined);
    const message = issue.code === 'MISSING_FROM_PLAN'
      ? `기초 배정안에 ${students[i].prevClass}반 ${students[i].number}번 학생이 빠졌습니다.` : issue.message;
    issues.push({ severity: issue.severity, message, ref });
  }
  if (!match.ok) return fail();
  const classById = new Map(match.targetClasses.map(t => [t.classId, Number(t.key)]));
  const updates = students.map(({ id }, i) => {
    const key = roster[i].studentId;
    const baseClass = classById.get(match.assignmentByStudentId[key]);
    const score = match.scoresByStudentId?.[key]?.[parsed.scoreKind === 'rank' ? '석차' : '성적'];
    return { id, baseClass, newClass: baseClass, ...(score != null && { score }) };
  });
  return { ok: true, updates, issues };
}

export function templateFor(kind, { XLSX = null } = {}) {
  if (!['roster', 'basePlan'].includes(kind)) return { ok: false, code: 'UNKNOWN_TEMPLATE', message: '알 수 없는 양식입니다.' };
  if (!XLSX?.utils?.aoa_to_sheet || !XLSX.write) {
    return { ok: false, code: 'XLSX_ADAPTER_REQUIRED', message: '엑셀 양식을 만드는 기능을 불러오지 못했습니다.' };
  }
  const { header, sheetName, fileName } = templateTable(kind);
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([header]);
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  const bytes = new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }));
  return { ok: true, bytes, fileName, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
}
