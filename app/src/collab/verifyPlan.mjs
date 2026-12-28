// 엔진 입력이나 계산 결과의 정원은 받지 않는다. 표의 원자료에서 반별 인원을 다시 센다.
import { validateHard } from '../core/validator/validator.mjs';
import { resizeLimits } from '../core/validator/resizeLimits.mjs';
import { violationText } from '../ui/state/teacherText.mjs';
import { GROUP_SEPARATE } from './cells.mjs';
import { capacity, normalizeSheet, settingsFor, convertRelations, classIdOf, classNoOf } from './toInstance.mjs';

const isInt = Number.isInteger;
const uniq = list => [...new Set(list)];

/** 문장에 쓸 이름: 학생 = "김가람(이전 1반 3번)", 반 = "새 3반". 이름이 비면 반·번호만. */
export function sheetNames(rows) {
  const byId = new Map(rows.map((s) => [s.id, s]));
  return {
    student(id) {
      const s = byId.get(id);
      if (!s) return '(지워진 학생)';
      const seat = [isInt(s.prevClass) ? `${s.prevClass}반` : '', isInt(s.number) ? `${s.number}번` : ''].filter(Boolean).join(' ');
      const name = String(s.name ?? '').trim();
      // 새 반 번호와 헷갈리지 않게 이전 반·번호는 괄호 안에 "이전"을 붙여 쓴다.
      if (name) return seat ? `${name}(이전 ${seat})` : name;
      return seat ? `이전 ${seat} 학생` : '(이름 없음)';
    },
    cls(id) { const n = classNoOf(id); return Number.isFinite(n) && n > 0 ? `새 ${n}반` : '정하지 않은 반'; },
  };
}

const classNosOf = (v) => uniq([v.classId, ...(v.classIds ?? []), v.fixedClassId].filter(Boolean).map(classNoOf));


// 기본은 완성된 편성안 검사. 편집 중에는 빈칸을 별도 집계하고 정원 하한 검사를 보류한다.
export function verifyPlan({ students = [], relations = [], settings = null }, { engineAssignment, editing = false, resizeLevel, emphasis } = {}) {
  const norm = normalizeSheet(students);
  const { rows } = norm;
  const { classCount: k, mode } = settingsFor(norm, settings);
  const names = sheetNames(rows);
  const completeBase = rows.every(s => isInt(s.baseClass) && s.baseClass > 0);
  const counts = Array.from({ length: k }, (_, i) => rows.filter(s => s.baseClass === i + 1).length);
  const same = mode === 'repair' && completeBase && counts.every(n => n > 0)
    && counts.reduce((sum, n) => sum + n, 0) === rows.length;
  const classes = counts.map((n, i) => ({
    classId: classIdOf(i + 1), ...capacity(rows.length, k, same ? n : null),
  }));
  const ids = new Set();
  const hard = [];
  for (const { id } of rows) {
    if (ids.has(id)) hard.push({ code: 'DUPLICATE_STUDENT', text: `${names.student(id)} 학생이 명단에 두 번 들어 있습니다.`, studentIds: [id], classNos: [] });
    ids.add(id);
  }
  const conv = convertRelations(relations, ids);
  const groupIds = new Set(conv.relations.filter(r => r.relationType === GROUP_SEPARATE).map(r => r.relationId));
  const entries = engineAssignment === undefined
    ? rows.filter(s => s.newClass != null).map(s => [s.id, isInt(s.newClass) ? classIdOf(s.newClass) : null])
    : engineAssignment;
  const { violations, where } = validateHard({
    classes, students: rows.map(s => ({ studentId: s.id })), relations: conv.relations, fixed: conv.fixed,
  }, entries);
  const incomplete = editing && where.size < rows.length;
  const outside = new Set(violations.filter(v => v.code === 'UNKNOWN_CLASS').flatMap(v => v.studentIds));
  for (const v of violations) {
    if (v.code === 'MISSING_ASSIGNMENT' && (editing || outside.has(v.studentIds[0]))) continue;
    if (v.code === 'CAPACITY_VIOLATION') {
      if (incomplete && v.count < v.min) continue;
      if (!v.count) {
        hard.push({ code: 'EMPTY_CLASS', text: `${names.cls(v.classId)}에 배정된 학생이 없습니다.`, studentIds: [], classNos: [classNoOf(v.classId)], raw: v });
        continue;
      }
      if (editing && mode === 'repair' && !completeBase) continue;
    }
    const studentIds = (v.studentIds ?? []).filter(id => v.code !== 'MUST_TOGETHER_VIOLATION' || where.has(id));
    hard.push({
      code: v.code, text: violationText({ ...v, studentIds, betweenGroups: groupIds.has(v.relationId) }, names), studentIds,
      ...(v.relationId ? { relationId: v.relationId } : {}),
      classNos: v.code === 'UNKNOWN_CLASS' ? [] : classNosOf(v),
      ...(v.code === 'CAPACITY_VIOLATION' ? { direction: v.count > v.max ? 'over' : 'under' } : {}),
      raw: v, // 맞교환 미리 보기가 정원 초과·미달의 크기를 견줄 때 쓴다
    });
  }
  if (resizeLevel === 'compromise' && mode === 'repair' && completeBase && !same && !hard.length) {
    checkCompromise(rows, where, classes, hard, emphasis);
  }
  return { valid: hard.length === 0, hard };
}

// 엔진의 묶음·합계·경계값은 쓰지 않는다. 표에서 학생을 직접 모아 다시 계산한다.
function checkCompromise(rows, where, classes, hard, emphasis) {
  const { gender, points, extreme, negative, low, worst, academic } = resizeLimits(emphasis);
  const k = classes.length;
  const sum = list => list.reduce((a, b) => a + b, 0);
  const scores = list => list.map(s => s.score).filter(Number.isFinite);
  const all = academic == null ? [] : scores(rows);
  const mean = sum(all) / all.length;
  const margin = academic * Math.sqrt(sum(all.map(v => (v - mean) ** 2)) / all.length);
  const checks = [
    ['남학생 수', gender, s => Number(s.gender === '남')], ['여학생 수', gender, s => Number(s.gender === '여')],
    ['음의 합계', negative, s => Math.min(0, s.grade)], ['양의 합계', points, s => Math.max(0, s.grade)],
    ['총합 점수', points, s => s.grade], ['-3 등급 인원', low, s => Number(s.grade === -3)],
    ['-4 등급 인원', worst, s => Number(s.grade === -4)],
    ['+3 등급 인원', extreme, s => Number(s.grade === 3)],
  ];
  for (const { classId } of classes) {
    const group = rows.filter(s => where.get(s.id) === classId);
    const fail = label => hard.push({ code: 'RESIZE_CRITERIA', classNos: [classNoOf(classId)], studentIds: [],
      text: `새 ${classNoOf(classId)}반의 ${label} 지표가 절충 기준을 벗어났습니다.` });
    for (const [label, tolerance, value] of checks) {
      const target = sum(rows.map(value)) / k, actual = sum(group.map(value));
      if (actual < Math.floor(target) - tolerance || actual > Math.ceil(target) + tolerance) fail(label);
    }
    const values = scores(group);
    if (all.length && (!values.length || Math.abs(sum(values) / values.length - mean) > margin + 1e-9)) fail('평균 성적(석차)');
  }
}
