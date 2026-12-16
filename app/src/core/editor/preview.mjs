// 미리보기 검사 — 연쇄 검사 (05 §7.3, D-004)
// - 판정은 독립 검증기(validateHard / balanceReport / balanceScore)만 쓴다. 바뀐 학생만 보는 검사를 쓰지 않고 매번 전체를 다시 계산한다.
// - 위반 설명 문장은 학생 이름·반 이름·관계 종류만 넣는다(등급·성적·관계 사유 없음).
// - core/engine 을 import 하지 않는다.
import { validateHard, balanceReport, balanceScore } from '../validator/validator.mjs';
import { applyOp, movesOf } from './editOps.mjs';

const SCORE_EPS = 1e-9;

export function namesOf(instance) {
  const student = new Map(instance.students.map((s) => [s.studentId, s.name || s.studentId]));
  const cls = new Map(instance.classes.map((c) => [c.classId, c.name || c.classId]));
  return { student: (id) => student.get(id) ?? id, cls: (id) => cls.get(id) ?? id };
}

/** 검증기 위반 → 화면 문장 (05 §7.3 표). moves: 이번 동작의 이동 목록, next: 적용 후 배정 */
export function explainViolation(instance, v, { moves = [], next = {} } = {}) {
  const N = namesOf(instance);
  const moved = new Map(moves.map((m) => [m.studentId, m]));
  const rel = v.relationId ? instance.relations.find((r) => r.relationId === v.relationId) : null;
  switch (v.code) {
    case 'MUST_SEPARATE_VIOLATION': {
      const [x, y] = v.studentIds;
      const mover = moved.has(x) ? x : moved.has(y) ? y : x;
      const other = mover === x ? y : x;
      const m = moved.get(mover);
      const toC = m ? m.toClassId : next[mover];
      const kind = rel && (rel.groupKind === 'clique' || rel.members.length > 2) ? '분리 그룹(모두 다른 반)' : '필수 분리';
      const where = m ? `(${N.cls(m.fromClassId)} → ${N.cls(toC)} 예정)` : `(${N.cls(toC)})`;
      return { code: v.code, studentIds: [mover, other], relationId: v.relationId, text: `${N.student(mover)}${where}은 ${N.cls(toC)}의 ${N.student(other)}과 ${kind} 관계입니다.` };
    }
    case 'MUST_TOGETHER_VIOLATION':
      return { code: v.code, studentIds: v.studentIds, relationId: v.relationId, bugSignal: true, text: `${v.studentIds.map(N.student).join('·')}은 필수 동반 묶음인데 서로 다른 반이 됩니다.` };
    case 'FIXED_VIOLATION':
      return { code: v.code, studentIds: v.studentIds, text: `${N.student(v.studentIds[0])}은 ${N.cls(v.fixedClassId)} 고정 학생입니다.` };
    case 'CAPACITY_VIOLATION':
      return { code: v.code, classId: v.classId, text: `${N.cls(v.classId)} 인원이 ${v.count}명이 되어 허용 범위(${v.min}~${v.max}명)를 벗어납니다.` };
    case 'GENDER_RULE_VIOLATION':
      return { code: v.code, classId: v.classId, text: `${N.cls(v.classId)} ${v.gender === 'M' ? '남' : '여'}학생이 ${v.count}명이 되어 필수 성비 범위(${v.min}~${v.max}명)를 벗어납니다.` };
    default:
      return { code: v.code, studentIds: v.studentIds, text: '배정표에 맞지 않는 곳이 있어 적용할 수 없습니다. 화면을 다시 열어 주세요.' };
  }
}

function classMetrics(pc, academicOn) {
  const m = { size: pc.size, M: pc.M, F: pc.F, grade: { ...pc.grade }, pos: pc.pos, neg: pc.neg, P: pc.P, N: pc.N };
  if (academicOn) { m.acadMean = pc.acadMean; m.acadValid = pc.acadValid; m.acadMissing = pc.acadMissing; }
  return m;
}

function preferPairs(instance, assignment) {
  const out = new Map();
  for (const r of instance.relations) {
    if (r.type !== 'PREFER_SEPARATE' && r.type !== 'PREFER_TOGETHER') continue;
    for (let i = 0; i < r.members.length; i++) for (let j = i + 1; j < r.members.length; j++) {
      const a = assignment[r.members[i]], b = assignment[r.members[j]];
      if (a === undefined || b === undefined) continue;
      const broken = r.type === 'PREFER_SEPARATE' ? a === b : a !== b;
      if (broken) {
        const key = JSON.stringify([r.relationId, r.members[i], r.members[j], r.type]);
        out.set(key, { x: r.members[i], y: r.members[j], type: r.type });
      }
    }
  }
  return out;
}

/**
 * @returns {{ ok:boolean, verdict:'OK'|'BLOCKED'|'WORSE', blocking:object[], blockingByStudent:object, deltas:object,
 *            warnings:object[], scoreBefore:number, scoreAfter:number, next:object, moves:object[], soft:{before,after} }}
 */
export function previewOp(instance, assignment, op) {
  const moves = movesOf(op);
  const next = applyOp(assignment, op);
  const hardBefore = validateHard(instance, assignment);
  const hard = validateHard(instance, next);
  const before = balanceReport(instance, assignment, { hard: hardBefore });
  const rep = balanceReport(instance, next, { hard });
  const scoreBefore = balanceScore(instance, assignment).score;
  const scoreAfter = balanceScore(instance, next).score;
  const blocking = hard.violations.map((v) => explainViolation(instance, v, { moves, next }));
  const blockingByStudent = {};
  for (const b of blocking) for (const id of b.studentIds || []) (blockingByStudent[id] ||= []).push(b.text);
  const academicOn = rep.academic.enabled;
  const touched = [...new Set(moves.flatMap((m) => [m.fromClassId, m.toClassId]))];
  const deltas = {};
  for (const cid of touched) {
    const b = before.perClass.find((p) => p.classId === cid), a = rep.perClass.find((p) => p.classId === cid);
    const eb = before.warnings.filter((w) => w.code === 'EXTREME_CONCENTRATION' && w.classId === cid).map((w) => w.grade);
    const ea = rep.warnings.filter((w) => w.code === 'EXTREME_CONCENTRATION' && w.classId === cid).map((w) => w.grade);
    deltas[cid] = { before: classMetrics(b, academicOn), after: classMetrics(a, academicOn), extremeAppeared: ea.filter((g) => !eb.includes(g)), extremeGone: eb.filter((g) => !ea.includes(g)) };
  }
  const key = (w) => `${w.code}|${w.classId ?? ''}|${w.grade ?? ''}|${w.key ?? ''}`;
  const beforeKeys = new Set(before.warnings.map(key));
  const warnings = rep.warnings.filter((w) => !beforeKeys.has(key(w))).map((w) => ({ code: w.code, classId: w.classId, grade: w.grade, key: w.key }));
  const pb = preferPairs(instance, assignment), pa = preferPairs(instance, next);
  const N = namesOf(instance);
  for (const [k, { x, y, type }] of pa) if (!pb.has(k)) {
    warnings.push({ code: type === 'PREFER_TOGETHER' ? 'PREFER_TOGETHER_BROKEN' : 'PREFER_SEPARATE_BROKEN', studentIds: [x, y], text: type === 'PREFER_TOGETHER' ? `${N.student(x)}·${N.student(y)}의 동반 배정 권장이 깨집니다.` : `${N.student(x)}·${N.student(y)}의 분리 권장이 깨집니다.` });
  }
  if (scoreAfter > scoreBefore + SCORE_EPS) warnings.push({ code: 'BALANCE_WORSE', scoreBefore, scoreAfter, text: '균형이 나빠지는 교환입니다.' });
  const ok = blocking.length === 0;
  return {
    ok, verdict: !ok ? 'BLOCKED' : scoreAfter > scoreBefore + SCORE_EPS ? 'WORSE' : 'OK',
    blocking, blockingByStudent, deltas, warnings, scoreBefore, scoreAfter, next, moves,
    soft: { before: before.soft, after: rep.soft }, report: rep,
  };
}
