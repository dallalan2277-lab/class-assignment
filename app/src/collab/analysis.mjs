// analysis.mjs — 지금 표(새 반 칸 = 지금의 편성안)를 다시 계산해 "무엇이 문제인가"를 돌려준다. 저장하지 않는다(화면이 스냅샷마다 부른다).
// - 판정은 옛 독립 검증기(validateHard·balanceReport, repairCheck.diagnoseBase)만 쓴다. 정의를 새로 만들지 않는다.
// - 문장은 옛 교사용 문구(ui/state/teacherText.mjs)를 쓰고, 학생 이름·반·관계 종류만 넣는다(등급·성적·메모를 넣지 않는다).
// - core/engine 을 import 하지 않는다(화면 묶음에 엔진을 싣지 않기 위해).
import { diagnoseBase } from '../core/validator/repairCheck.mjs';
import { violationText, preferBrokenText } from '../ui/state/teacherText.mjs';
import { normalizeSheet, settingsFor, makeInstance, inputBlockers, classNoOf } from './toInstance.mjs';

const GRADE_KEYS = ['-3', '-2', '-1', '0', '1', '2', '3'];
const GRADES = [-3, -2, -1, 0, 1, 2, 3];
const isInt = (v) => Number.isInteger(v);
const uniq = (list) => [...new Set(list)];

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

function hardProblem(raw, names, assignedIds) {
  // 일부만 배정된 표: 아직 새 반이 없는 학생은 "다른 반에 있다"고 말하지 않는다(그 학생은 미배정 목록에만 나온다).
  const v = raw.studentIds ? { ...raw, studentIds: raw.studentIds.filter((id) => assignedIds.has(id)) } : raw;
  return {
    code: v.code, text: violationText(v, names), studentIds: (v.studentIds ?? []).slice(),
    ...(v.relationId ? { relationId: v.relationId } : {}), classNos: classNosOf(v), raw: v,
  };
}

/**
 * @param {{ students:object[], relations:object[], settings:object|null }} sheet
 * @returns 설계 3.2 의 모양 (+ skipped: 건너뛴 관계)
 */
export function analyzeSheet({ students = [], relations = [], settings = null } = {}) {
  const norm = normalizeSheet(students);
  const eff = settingsFor(norm, settings);
  const k = eff.classCount;
  const rows = norm.rows;
  const names = sheetNames(rows);

  // ── 입력 현황(이전 반별) ──
  const idsByPrev = new Map();
  for (const s of rows) {
    const key = isInt(s.prevClass) ? s.prevClass : null;
    if (!idsByPrev.has(key)) idsByPrev.set(key, []);
    idsByPrev.get(key).push(s);
  }
  const prevOf = new Map(rows.map((s) => [s.id, isInt(s.prevClass) ? s.prevClass : null]));
  const relCount = new Map();
  for (const r of relations ?? []) {
    const classes = uniq((Array.isArray(r?.members) ? r.members : []).filter((m) => prevOf.has(m)).map((m) => prevOf.get(m)));
    for (const c of classes) relCount.set(c, (relCount.get(c) ?? 0) + 1);
  }
  const inputClasses = [...idsByPrev.keys()].sort((a, b) => (a == null) - (b == null) || a - b).map((prevClass) => {
    const list = idsByPrev.get(prevClass);
    return { prevClass, total: list.length, gradeDone: list.filter((s) => GRADES.includes(s.grade)).length, relationCount: relCount.get(prevClass) ?? 0 };
  });
  const unreviewedIds = rows.filter((s) => !GRADES.includes(s.grade)).map((s) => s.id);

  // ── 지금의 편성안(새 반 칸) ──
  const inRange = (n) => isInt(n) && n >= 1 && n <= k;
  const unassignedIds = rows.filter((s) => s.newClass == null).map((s) => s.id);
  const outOfRangeIds = rows.filter((s) => s.newClass != null && !inRange(s.newClass)).map((s) => s.id);
  const assignedRows = rows.filter((s) => inRange(s.newClass));
  const complete = rows.length > 0 && assignedRows.length === rows.length;

  const planClasses = Array.from({ length: isInt(k) && k > 0 ? k : 0 }, (_, i) => ({
    classNo: i + 1, size: 0, M: 0, F: 0, gradeCounts: Object.fromEntries(GRADE_KEYS.map((g) => [g, 0])), unreviewed: 0, scoreMean: null, _sum: 0, _n: 0,
  }));
  for (const s of assignedRows) {
    const c = planClasses[s.newClass - 1];
    c.size += 1;
    if (s.gender === '남') c.M += 1; else if (s.gender === '여') c.F += 1;
    if (GRADES.includes(s.grade)) c.gradeCounts[String(s.grade)] += 1; else c.unreviewed += 1;
    if (typeof s.score === 'number' && Number.isFinite(s.score)) { c._sum += s.score; c._n += 1; }
  }
  for (const c of planClasses) { c.scoreMean = c._n ? c._sum / c._n : null; delete c._sum; delete c._n; }

  const problems = { hard: [], prefer: [], burden: [] };
  let conv = { danglingRelations: [], reducedRelations: [], invalidRelations: [] };
  if (rows.length && isInt(k) && k >= 1) {
    const built = makeInstance(norm, relations, eff);
    conv = built.conv;
    if (assignedRows.length) {
      const diag = diagnoseBase(built.instance, built.assignment, null);
      const assignedIds = new Set(assignedRows.map((s) => s.id));
      // 보정 방식의 정원은 "기초 인원 ± 2"다. 기초 반이 덜 채워졌으면 그 기준 자체가 없으므로 정원 판정을 보류한다(실행은 BASE_INCOMPLETE 로 막힌다).
      const baseReady = eff.mode !== 'repair' || rows.every((s) => inRange(s.baseClass));
      for (const v of diag.hard.violations) {
        if (v.code === 'MISSING_ASSIGNMENT') continue; // 미배정은 unassignedIds 로만
        if (v.code === 'CAPACITY_VIOLATION' && !baseReady) continue;
        if (v.code === 'CAPACITY_VIOLATION' && !complete && !(v.count > v.max)) continue; // 다 채우기 전에는 모자란 인원을 문제로 세지 않는다
        problems.hard.push(hardProblem(v, names, assignedIds));
      }
      for (const b of diag.prefer.broken) {
        problems.prefer.push({
          code: `${b.type}_BROKEN`, text: preferBrokenText(b, names), studentIds: b.studentIds.slice(), relationId: b.relationId, classNos: uniq(b.classIds.map(classNoOf)),
        });
      }
      if (complete) {
        // 지도 부담이 고르게 나눴을 때보다 몰린 반(D-017). 등급·인원 숫자와 학생 이름은 문장에 넣지 않는다.
        for (const classNo of uniq(diag.burden.map((w) => classNoOf(w.classId))).sort((a, b) => a - b)) {
          problems.burden.push({ code: 'BURDEN', text: `새 ${classNo}반에 지도 부담이 고르게 나눴을 때보다 몰려 있습니다.`, studentIds: [], classNos: [classNo] });
        }
      }
    }
  }

  // ── 기초 배정안과 비교(보정 방식 + 기초 반이 모두 있을 때) ──
  let compare = null;
  if (eff.mode === 'repair' && rows.length && rows.every((s) => inRange(s.baseClass))) {
    const movedStudents = rows.filter((s) => s.newClass !== s.baseClass)
      .map((s) => ({ studentId: s.id, from: s.baseClass, to: inRange(s.newClass) ? s.newClass : null }));
    compare = { total: rows.length, kept: rows.length - movedStudents.length, moved: movedStudents.length, movedStudents };
  }

  const blockers = inputBlockers(norm, relations, eff).map((b) => ({ code: b.code, text: b.message, studentIds: b.studentIds }));
  const skipText = [];
  if (conv.danglingRelations.length) skipText.push(`지워진 학생이 들어 있는 관계 ${conv.danglingRelations.length}건은 계산에서 뺐습니다.`);
  if (conv.reducedRelations.length) skipText.push(`지워진 학생이 빠진 관계 ${conv.reducedRelations.length}건은 남은 학생끼리만 지킵니다.`);
  if (conv.invalidRelations.length) skipText.push(`모양이 맞지 않는 관계 ${conv.invalidRelations.length}건은 계산에서 뺐습니다.`);

  return {
    settings: eff,
    total: rows.length,
    blankRows: norm.blankRows,
    input: { classes: inputClasses, unreviewedIds, missingFieldIds: norm.missingFieldIds },
    plan: { assigned: assignedRows.length, unassignedIds, outOfRangeIds, classes: planClasses, problems, compare },
    canRun: { ok: blockers.length === 0, blockers },
    skipped: { danglingRelations: conv.danglingRelations, reducedRelations: conv.reducedRelations, invalidRelations: conv.invalidRelations, texts: skipText },
  };
}

/** 문제 수 한 줄 요약용 숫자(화면 배지·자동 편성 요약 공용). */
export function problemCounts(analysis) {
  const p = analysis?.plan?.problems ?? { hard: [], prefer: [], burden: [] };
  return { hard: p.hard.length, prefer: p.prefer.length, burden: p.burden.length };
}
