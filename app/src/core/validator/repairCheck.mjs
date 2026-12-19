// 원본과 현재 배정만으로 다시 계산한다. 반 번호와 학생 ID는 바꾸지 않는다.
import { validateHard, balanceReport, computeAcademic } from './validator.mjs';
import { autoMoveBudget, DEFAULT_NET_TOLERANCE, validNetTolerance } from '../schema/schema.mjs';
import { sumBurden } from './repairBurden.mjs';

export function resolveCriteria(instance, settings = {}) {
  const a = computeAcademic(instance);
  // computeAcademic의 sd는 표준화할 때 0으로 나누지 않도록 1로 대체될 수 있다.
  const valid = [...a.byStudent.values()].filter(x => x.valid);
  const variance = valid.reduce((v, x) => v + (x.goodness - a.mean) ** 2, 0) / (valid.length || 1);
  const defaults = {
    sizeTolerance: 0, genderTolerance: 0, limitAcademic: !!a.enabled,
    academicTolerance: a.enabled ? Math.round(Math.sqrt(variance) * 5) / 100 : null,
    softMoveBudget: autoMoveBudget(instance.students.filter(s => !s.excluded).length),
    netTolerance: DEFAULT_NET_TOLERANCE,
    resolvePreferred: true, relieveBurden: true,
  };
  const values = { ...defaults }, invalid = [];
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = settings?.[key];
    if (value == null) continue;
    const wrongType = typeof fallback === 'boolean' ? typeof value !== 'boolean' : !Number.isFinite(value) || value < 0;
    if (wrongType || (key === 'netTolerance' && !validNetTolerance(value))) {
      invalid.push(key);
    } else values[key] = value;
  }
  const requested = { genderTolerance: values.genderTolerance };
  values.genderTolerance = Math.max(values.genderTolerance, values.sizeTolerance);
  if (!a.enabled) {
    values.limitAcademic = false;
    values.academicTolerance = null;
  }
  return { ...values, requested, invalid, academicUnit: !a.enabled ? null : instance.academic.direction === 'lower_better' ? 'rank' : 'score', defaults };
}

export function isBaseComplete(instance, baseAssignment) {
  const base = baseAssignment ?? {};
  const ids = new Set(instance.students.filter(s => !s.excluded).map(s => s.studentId));
  const classes = new Set(instance.classes.map(c => c.classId));
  const missing = [...ids].filter(id => !Object.hasOwn(base, id));
  const unknown = Object.keys(base).filter(id => !ids.has(id));
  const badClass = [...ids].filter(id => Object.hasOwn(base, id) && !classes.has(base[id]));
  return { ok: !!baseAssignment && !Array.isArray(base) && !(missing.length + unknown.length + badClass.length), missing, unknown, badClass };
}

export function diagnoseBase(instance, baseAssignment, criteria) {
  const complete = isBaseComplete(instance, baseAssignment).ok;
  const hard = validateHard(instance, baseAssignment ?? {});
  const { perClass, totals, warnings } = balanceReport(instance, baseAssignment ?? {}, { hard });
  // [D-017] 지도 부담 집중은 고르게 나눴을 때보다 "많은" 반만 센다(적은 반은 부담이 몰린 것이 아니다).
  const burden = warnings.filter(w => w.count > w.expected && ((w.code === 'EXTREME_CONCENTRATION' && (w.grade === -3 || w.grade === -4))
    || (w.code === 'POS_NEG_COUNT_IMBALANCE' && w.key === 'neg')));
  // 공통 균형 경고와 분리한다. 두 기준을 함께 넘어도 반당 한 건이다.
  const n = instance.students.filter(s => !s.excluded).length;
  const sums = { N: totals.N, net: totals.P - totals.N };
  for (const row of perClass) {
    const amount = sumBurden(row, sums, n, criteria?.netTolerance ?? DEFAULT_NET_TOLERANCE);
    if (amount.excess) burden.push({ code: 'BURDEN_SUM', classId: row.classId, ...amount });
  }
  const broken = [];
  for (const { type, members, relationId } of instance.relations) {
    if (type !== 'PREFER_TOGETHER' && type !== 'PREFER_SEPARATE') continue;
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
      const studentIds = [members[i], members[j]];
      const classIds = studentIds.map(id => hard.where.get(id));
      if (!classIds.includes(undefined) && (classIds[0] === classIds[1]) === (type === 'PREFER_SEPARATE')) {
        broken.push({ relationId, type, studentIds, classIds });
      }
    }
  }
  return { complete, hard: { violations: hard.violations }, prefer: { broken }, burden, perClass,
    counts: { hard: hard.violations.length, prefer: broken.length, burden: burden.length } };
}

// 같은 쌍이 통째로 다른 반으로 옮겨 가도 충돌이 해결된 것은 아니다.
const key = v => v.code === 'BURDEN_SUM' ? JSON.stringify([v.code, v.classId])
  : JSON.stringify([v.code ?? v.type, v.relationId, v.studentIds, v.gender, v.grade, v.studentIds ? null : v.classId]);
function difference(before, after) {
  const old = new Set(before.map(key)), now = new Set(after.map(key));
  return { before, after, resolved: before.filter(v => !now.has(key(v))),
    created: after.filter(v => !old.has(key(v))), remaining: after.filter(v => old.has(key(v))) };
}

function compare(before, after, criteria) {
  const violations = [];
  const perClass = before.perClass.map((p, i) => {
    const q = after.perClass[i], classId = p.classId;
    function check(field, code, limit) {
      if (limit == null || p[field] == null) return;
      const value = q[field] == null ? null : Math.abs(q[field] - p[field]);
      if (value == null || value > limit + 1e-9) violations.push({ code, classId, value, limit });
    }
    check('size', 'SIZE_TOLERANCE', criteria.sizeTolerance);
    check('M', 'MALE_TOLERANCE', criteria.genderTolerance);
    check('F', 'FEMALE_TOLERANCE', criteria.genderTolerance);
    if (criteria.limitAcademic) check('acadMean', 'ACADEMIC_TOLERANCE', criteria.academicTolerance);
    const academicDrift = p.acadMean == null ? 0 : Math.abs(q.acadSumRaw - p.acadMean * q.acadValid);
    return { classId, before: p, after: q, academicDrift };
  });
  const academicDrift = perClass.reduce((sum, row) => sum + row.academicDrift, 0);
  const drift = perClass.reduce((sum, { before: p, after: q }) =>
    sum + Math.abs(q.size - p.size) + Math.abs(q.M - p.M) + Math.abs(q.F - p.F), academicDrift);
  const burden = difference(before.burden, after.burden);
  burden.reduced = burden.remaining.filter(v => v.code === 'BURDEN_SUM'
    && v.excess < burden.before.find(b => key(b) === key(v)).excess);
  return { academicDrift, drift, hard: difference(before.hard.violations, after.hard.violations),
    prefer: difference(before.prefer.broken, after.prefer.broken),
    burden, perClass, criteriaCheck: { ok: !violations.length, violations } };
}

// 반을 꼭짓점, 학생 이동을 화살표로 본다. 짧은 순환부터 꺼내고 남은 경로를 잇는다.
function splitMoves(moves) {
  const left = new Set(moves), groups = [];
  while (left.size) {
    let path;
    for (const first of left) {
      const queue = [[first]], seen = new Set([first.toClassId]);
      for (const trail of queue) {
        if (path && trail.length + 1 >= path.length) break;
        for (const m of left) {
          if (m.fromClassId !== trail.at(-1).toClassId || seen.has(m.toClassId)) continue;
          if (m.toClassId === first.fromClassId) { path = [...trail, m]; break; }
          seen.add(m.toClassId);
          queue.push([...trail, m]);
        }
      }
      if (path?.length === 2) break;
    }
    if (!path) {
      const rest = [...left], targets = new Set(rest.map(m => m.toClassId));
      path = [rest.find(m => !targets.has(m.fromClassId)) ?? rest[0]];
      for (;;) {
        const next = rest.find(m => m.fromClassId === path.at(-1).toClassId && !path.includes(m));
        if (!next) break;
        path.push(next);
      }
    }
    path.forEach(m => left.delete(m));
    groups.push(path);
  }
  return groups;
}

const reasonsOf = d => [
  ...d.hard.resolved.map(v => ({ code: v.code.replace(/_VIOLATION$/, '') + '_RESOLVED',
    ...(v.relationId && { relationId: v.relationId }), ...(v.studentIds && { studentIds: v.studentIds }),
    ...(v.classId && { classId: v.classId }) })),
  ...d.prefer.resolved.map(v => ({ code: v.type + '_RESOLVED', relationId: v.relationId, studentIds: v.studentIds })),
  ...d.burden.resolved.map(v => ({ code: 'BURDEN_RELIEVED', classId: v.classId })),
  ...d.burden.reduced.map(v => ({ code: 'BURDEN_REDUCED', classId: v.classId })),
];

function describe(instance, base, before, all, moves, criteria) {
  const parts = splitMoves(moves);
  const changes = d => ['hard', 'prefer', 'burden'].flatMap(k =>
    ['created', 'resolved'].flatMap(op => d[k][op].map(v => op + key(v))));
  const expected = new Set(changes(all));
  // 1개 묶음만 적용했을 때 새로 생기거나 사라지는 조건이 최종 결과와 다르면
  // 그 조건에 영향을 준 묶음끼리 합친 뒤 다시 검증한다.
  const partsWithDiff = parts.map(group => ({ moves: group }));
  while (partsWithDiff.length > 1) {
    const owners = new Map();
    for (const part of partsWithDiff) {
      if (!part.diff) {
        const trial = { ...base };
        for (const m of part.moves) trial[m.studentId] = m.toClassId;
        part.diff = compare(before, diagnoseBase(instance, trial, criteria), criteria);
      }
      for (const change of changes(part.diff)) {
        if (!owners.has(change)) owners.set(change, []);
        owners.get(change).push(part);
      }
    }
    const affected = new Set();
    for (const part of partsWithDiff) {
      const diff = part.diff;
      for (const k of ['hard', 'prefer', 'burden']) for (const op of ['resolved', 'created']) {
        for (const v of diff[k][op]) {
          const id = op + key(v);
          if (!expected.has(id) || owners.get(id).length > 1) {
            for (const p of related(v)) affected.add(p);
          }
        }
        for (const v of all[k][op]) if (!owners.has(op + key(v))) for (const p of related(v)) affected.add(p);
      }
      for (const v of diff.criteriaCheck.violations) {
        if (!all.criteriaCheck.violations.some(w => w.classId === v.classId && w.code === v.code)) {
          for (const p of related(v)) affected.add(p);
        }
      }
      if (affected.size > 1) break;
    }
    function related(v) {
      return partsWithDiff.filter(p => p.moves.some(m => v.studentIds ? v.studentIds.includes(m.studentId)
        : [m.fromClassId, m.toClassId].includes(v.classId)));
    }
    if (affected.size < 2) break;
    const first = [...affected][0];
    first.moves = [...affected].flatMap(p => p.moves);
    first.diff = null;
    for (const p of affected) if (p !== first) partsWithDiff.splice(partsWithDiff.indexOf(p), 1);
  }
  return partsWithDiff.map(part => {
    const group = part.moves, diff = part.diff ?? all;
    const studentIds = group.map(m => m.studentId);
    const classIds = [...new Set(group.flatMap(m => [m.fromClassId, m.toClassId]))];
    const closed = group.every((m, i) => m.toClassId === group[(i + 1) % group.length].fromClassId);
    const kind = group.length === 1 ? 'move' : !closed || classIds.length !== group.length ? 'chain'
      : group.length === 2 ? 'swap' : 'cycle';
    const reasons = reasonsOf(diff);
    const relieved = [...diff.burden.resolved, ...diff.burden.reduced];
    const roles = Object.fromEntries(group.map(m => {
      const party = reasons.some(r => r.studentIds?.includes(m.studentId))
        || diff.hard.resolved.some(v => !v.studentIds && (v.count > v.max ? m.fromClassId : m.toClassId) === v.classId
          && (!v.gender || instance.students.find(s => s.studentId === m.studentId)?.gender === v.gender))
        || relieved.some(v => {
          const grade = instance.students.find(s => s.studentId === m.studentId)?.schoolLifeGrade;
          if (v.code === 'BURDEN_SUM') return (grade < 0 && m.fromClassId === v.classId) || (grade > 0 && m.toClassId === v.classId);
          return (v.count > v.expected ? m.fromClassId : m.toClassId) === v.classId
            && (v.key === 'neg' ? grade < 0 : grade === v.grade);
        });
      return [m.studentId, party ? 'party' : 'counterpart'];
    }));
    return { kind, classIds, studentIds, moves: group, reasons, roles };
  });
}

export function compareToBase(instance, baseAssignment, assignment, criteria) {
  const limits = resolveCriteria(instance, criteria);
  const before = diagnoseBase(instance, baseAssignment, limits), after = diagnoseBase(instance, assignment, limits);
  const diff = compare(before, after, limits);
  const active = instance.students.filter(s => !s.excluded);
  const target = Array.isArray(assignment) ? Object.fromEntries(validateHard(instance, assignment).where) : assignment;
  const movedStudents = active.map(({ studentId }) => ({ studentId, fromClassId: baseAssignment?.[studentId], toClassId: target?.[studentId] }))
    .filter(m => m.fromClassId !== m.toClassId);
  const total = active.length, moved = movedStudents.length, kept = total - moved;
  return { total, moved, kept, keptRatio: total ? kept / total : 1, movedStudents,
    exchanges: describe(instance, baseAssignment, before, diff, movedStudents, limits), ...diff };
}
