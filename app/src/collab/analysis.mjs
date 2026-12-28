// analysis.mjs — 지금 표(새 반 칸 = 지금의 편성안)를 다시 계산해 "무엇이 문제인가"를 돌려준다. 저장하지 않는다(화면이 스냅샷마다 부른다).
// - 필수 조건은 표 원자료로 다시 검사하고, 권장 관계·지도 부담은 기존 진단을 사용한다.
// - 문장은 옛 교사용 문구(ui/state/teacherText.mjs)를 쓰고, 개인별 등급·성적·메모를 넣지 않는다.
// - core/engine 을 import 하지 않는다(화면 묶음에 엔진을 싣지 않기 위해).
import { diagnoseBase } from '../core/validator/repairCheck.mjs';
import { computeAcademic } from '../core/validator/validator.mjs';
import { verifyPlan, sheetNames } from './verifyPlan.mjs';
export { sheetNames };
import { preferBrokenText, sumBurdenText } from '../ui/state/teacherText.mjs';
import { normalizeSheet, settingsFor, makeInstance, inputBlockers, classNoOf } from './toInstance.mjs';

const GRADES = [-4, -3, -2, -1, 0, 1, 2, 3];
const GRADE_KEYS = GRADES.map(String);
const isInt = (v) => Number.isInteger(v);
const uniq = (list) => [...new Set(list)];

/**
 * @param {{ students:object[], relations:object[], settings:object|null }} sheet
 * @returns 설계 3.2 의 모양 (+ skipped: 건너뛴 관계)
 */
export function analyzeSheet({ students = [], relations = [], settings = null } = {}) {
  const norm = normalizeSheet(students);
  const eff = settingsFor(norm, settings);
  const k = eff.classCount;
  const rows = norm.rows;


  // ── 입력 현황(이전 반별) ──
  const names = sheetNames(rows);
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
    classNo: i + 1, size: 0, M: 0, F: 0, negSum: 0, posSum: 0, totalScore: 0, gradeCounts: Object.fromEntries(GRADE_KEYS.map((g) => [g, 0])), unreviewed: 0, scoreMean: null, bands: null, _sum: 0, _n: 0,
  }));
  for (const s of assignedRows) {
    const c = planClasses[s.newClass - 1];
    c.size += 1;
    if (s.gender === '남') c.M += 1; else if (s.gender === '여') c.F += 1;
    if (GRADES.includes(s.grade)) {
      c.gradeCounts[String(s.grade)] += 1;
      c.negSum += Math.min(0, s.grade);
      c.posSum += Math.max(0, s.grade);
      c.totalScore = c.negSum + c.posSum;
    } else c.unreviewed += 1;
    if (typeof s.score === 'number' && Number.isFinite(s.score)) { c._sum += s.score; c._n += 1; }
  }
  for (const c of planClasses) { c.scoreMean = c._n ? c._sum / c._n : null; delete c._sum; delete c._n; }

  const problems = { hard: [], prefer: [], burden: [] };
  let resize = null;
  let conv = { danglingRelations: [], reducedRelations: [], invalidRelations: [] };
  if (rows.length && isInt(k) && k >= 1) {
    const built = makeInstance(norm, relations, eff);
    conv = built.conv;
    resize = built.resize;
    // 학업 상·중·하: 엔진·검증기가 반마다 맞추는 3등분(computeAcademic)을 그대로 쓴다. 성적이 없으면 null.
    const acad = computeAcademic(built.instance);
    if (acad.enabled && acad.validCount) {
      for (const c of planClasses) c.bands = [0, 0, 0];
      for (const s of assignedRows) {
        const rec = acad.byStudent.get(s.id);
        if (rec?.valid) planClasses[s.newClass - 1].bands[rec.band] += 1;
      }
    }
    problems.hard = verifyPlan({ students, relations, settings }, { editing: true }).hard;
    if (assignedRows.length) {
      const diag = diagnoseBase(built.instance, built.assignment, eff.repair);
      const typeOf = new Map((relations ?? []).map((r) => [r?.id, r?.type]));
      for (const b of diag.prefer.broken) {
        problems.prefer.push({
          code: `${b.type}_BROKEN`, text: preferBrokenText({ ...b, relationType: typeOf.get(b.relationId) }, names), studentIds: b.studentIds.slice(), relationId: b.relationId, classNos: uniq(b.classIds.map(classNoOf)),
        });
      }
      if (complete) {
        // 목록은 반마다 한 줄이다. 맞교환 때는 이미 다른 쏠림이 있던 반의 새 문제도 구별한다.
        for (const { classNo } of planClasses) {
          const warnings = diag.burden.filter(w => classNoOf(w.classId) === classNo);
          const items = [];
          const add = (code, text) => items.push({ code, text, studentIds: [], classNos: [classNo] });
          if (warnings.some(w => w.grade === -3 || w.key === 'neg')) add('BURDEN', `새 ${classNo}반에 지도 부담이 고르게 나눴을 때보다 몰려 있습니다.`);
          if (warnings.some(w => w.grade === -4)) add('BURDEN_WORST', `새 ${classNo}반에 -4 등급 학생이 고르게 나눴을 때보다 몰려 있습니다.`);
          const sum = warnings.find(w => w.code === 'BURDEN_SUM');
          if (sum && eff.mode === 'repair' && !resize) add('BURDEN_SUM', sumBurdenText(sum, `새 ${classNo}반`));
          if (items.length) problems.burden.push(items.length === 1 ? items[0] : { ...items[0], items, text: items.map(p => p.text).join(' ') });
        }
      }
    }
  }

  // ── 기초 배정안과 비교(보정 방식 + 기초 반이 모두 있을 때) ──
  let compare = null;
  if (eff.mode === 'repair' && rows.length && rows.every((s) => isInt(s.baseClass) && s.baseClass > 0)) {
    const movedStudents = rows.filter((s) => s.newClass !== s.baseClass)
      .map((s) => ({ studentId: s.id, from: s.baseClass, to: inRange(s.newClass) ? s.newClass : null }));
    compare = { total: rows.length, kept: rows.length - movedStudents.length, moved: movedStudents.length, movedStudents };
  }

  const blockers = inputBlockers(norm, relations, eff).map((b) => ({ code: b.code, text: b.message, studentIds: b.studentIds, ...(b.infeasible ? { infeasible: true } : {}) }));
  const skipText = [];
  if (conv.danglingRelations.length) skipText.push(`지워진 학생이 들어 있는 관계 ${conv.danglingRelations.length}건은 계산에서 뺐습니다.`);
  if (conv.reducedRelations.length) skipText.push(`지워진 학생이 빠진 관계 ${conv.reducedRelations.length}건은 남은 학생끼리만 지킵니다.`);
  if (conv.invalidRelations.length) skipText.push(`모양이 맞지 않는 관계 ${conv.invalidRelations.length}건은 계산에서 뺐습니다.`);

  return {
    settings: eff,
    total: rows.length,
    blankRows: norm.blankRows,
    input: { classes: inputClasses, unreviewedIds, missingFieldIds: norm.missingFieldIds },
    plan: { assigned: assignedRows.length, unassignedIds, outOfRangeIds, classes: planClasses, problems, compare, resize },
    canRun: { ok: blockers.length === 0, blockers },
    skipped: { danglingRelations: conv.danglingRelations, reducedRelations: conv.reducedRelations, invalidRelations: conv.invalidRelations, texts: skipText },
  };
}

/** 문제 수 한 줄 요약용 숫자(화면 배지·자동 편성 요약 공용). */
export function problemCounts(analysis) {
  const p = analysis?.plan?.problems ?? { hard: [], prefer: [], burden: [] };
  // 지도 부담은 같은 반에 여러 종류가 함께 있어도 한 반으로 센다.
  return { hard: p.hard.length, prefer: p.prefer.length, burden: new Set(p.burden.flatMap((x) => x.classNos)).size };
}
