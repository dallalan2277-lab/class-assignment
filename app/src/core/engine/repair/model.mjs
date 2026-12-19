import { buildModel } from '../model.mjs';
import { computeAcademic } from '../../validator/validator.mjs';
import { DEFAULT_NET_TOLERANCE } from '../../schema/schema.mjs';
import { sumBurden } from '../../validator/repairBurden.mjs';

export const burdenFields = ['extreme', 'worst', 'neg'];
export const burdenKey = (field, c) => field + ':' + c;
export const fields = ['size', 'M', 'F', 'sum', 'valid', ...burdenFields, 'N', 'net'];
export function add(row, values, sign) {
  for (const name of fields) row[name] += sign * values[name];
}

export function repairModel(instance, base, diagnosis, criteria) {
  const m = buildModel(instance);
  m.netTolerance = criteria?.netTolerance ?? DEFAULT_NET_TOLERANCE;
  const academic = computeAcademic(instance).byStudent;
  const byId = new Map(m.students.map(s => [s.studentId, s]));
  m.baseline = diagnosis.perClass.map(p => ({
    size: p.size, M: p.M, F: p.F, sum: p.acadSumRaw ?? 0, valid: p.acadValid ?? 0,
    extreme: p.grade[-3], worst: p.grade[-4], neg: p.neg, N: p.N, net: p.net, mean: p.acadMean,
  }));
  m.totals = { extreme: 0, worst: 0, neg: 0, N: 0, net: 0 };
  for (const row of m.baseline) for (const key of Object.keys(m.totals)) m.totals[key] += row[key];
  m.original = m.units.map(u => {
    const v = u.values = { size: u.size, M: u.males, F: u.females, sum: 0, valid: 0, extreme: 0, worst: 0, neg: 0, N: 0, net: 0 };
    u.cost = m.classes.map(c => u.members.filter(id => base[id] !== c.classId).length);
    for (const id of u.members) {
      const grade = byId.get(id).schoolLifeGrade, rec = academic.get(id);
      if (rec?.valid) { v.sum += rec.raw; v.valid++; }
      if (grade === -3) v.extreme++;
      if (grade === -4) v.worst++;
      if (grade < 0) { v.neg++; v.N -= grade; }
      v.net += grade;
    }
    return u.fixedClass >= 0 ? u.fixedClass : u.cost.indexOf(Math.min(...u.cost));
  });
  // 권장 조건은 기존 가중치가 0이어도 쌍별로 센다.
  m.pairs = [];
  for (const r of instance.relations) {
    if (!['PREFER_SEPARATE', 'PREFER_TOGETHER'].includes(r.type)) continue;
    const sep = r.type === 'PREFER_SEPARATE';
    r.members.forEach((a, i) => {
      for (const b of r.members.slice(i + 1)) m.pairs.push({
        a: m.unitOfStudent.get(a), b: m.unitOfStudent.get(b), sep, broken: (base[a] === base[b]) === sep,
      });
    });
  }
  m.oldProblems = new Set(m.pairs.flatMap((p, i) => p.broken ? [i] : []));
  for (const w of diagnosis.burden) {
    const field = w.code === 'BURDEN_SUM' ? 'sum' : w.grade === -4 ? 'worst' : w.key ?? 'extreme';
    m.oldProblems.add(burdenKey(field, m.cidx.get(w.classId)));
  }
  return m;
}

// 기준을 빼고 확인하는 가정 계산에서도 정원과 필수 성비는 유지한다.
export function limitsOf(m, criteria) {
  return m.classes.map((cl, c) => {
    const p = m.baseline[c], limits = {};
    for (const k of ['size', 'M', 'F']) {
      const rule = k === 'size' ? { min: cl.minSize, max: cl.maxSize } :
        m.instance.genderRule?.mode === 'hard' ? m.instance.genderRule.perClass?.[k] : null;
      const width = (k === 'size' ? criteria?.sizeTolerance : criteria?.genderTolerance) ?? Infinity;
      limits[k] = [Math.max(rule?.min ?? 0, p[k] - width), Math.min(rule?.max ?? m.students.length, p[k] + width)];
    }
    if (criteria?.academicTolerance != null && criteria.limitAcademic !== false && p.mean != null) {
      limits.mean = [p.mean - criteria.academicTolerance, p.mean + criteria.academicTolerance];
    }
    return limits;
  });
}

export function meanWithin(row, mean) {
  return !mean || (row.valid > 0 && row.sum / row.valid >= mean[0] - 1e-9 && row.sum / row.valid <= mean[1] + 1e-9);
}

export function within(row, limits) {
  for (const k of ['size', 'M', 'F']) if (row[k] < limits[k][0] || row[k] > limits[k][1]) return false;
  return meanWithin(row, limits.mean);
}

export function counts(m, x) {
  const rows = m.classes.map(() => Object.fromEntries(fields.map(k => [k, 0])));
  for (const u of m.units) add(rows[x[u.index]], u.values, 1);
  return rows;
}

export function burdenAmounts(m, rows) {
  return rows.map(row => sumBurden(row, m.totals, m.students.length, m.netTolerance));
}

export function problems(m, x, rows, amounts = burdenAmounts(m, rows)) {
  const out = new Set();
  m.pairs.forEach(({ a, b, sep }, i) => { if ((x[a] === x[b]) === sep) out.add(i); });
  // 검증기의 floor~ceil 범위를 벗어나는 첫 정수 경계. 음수 인원은 두 명부터.
  rows.forEach((row, c) => {
    for (const k of burdenFields) {
      const n = m.students.length, delta = n * row[k] - m.totals[k] * row.size; // [D-017] 많은 쪽만 센다
      if (n && delta >= (k === 'neg' ? 2 : 1) * n) out.add(burdenKey(k, c));
    }
    if (amounts[c].excess) out.add(burdenKey('sum', c));
  });
  return out;
}

export function drift(m, rows) {
  let delta = 0;
  rows.forEach((row, c) => {
    const base = m.baseline[c];
    if (base.mean != null) delta += Math.abs(row.sum - base.mean * row.valid);
    for (const k of ['M', 'F', 'size']) delta += Math.abs(row[k] - base[k]);
  });
  return delta;
}

export function candidate(m, x, rows = counts(m, x)) {
  const moved = m.units.reduce((v, u) => v + u.cost[x[u.index]], 0);
  const created = [...problems(m, x, rows)].filter(id => !m.oldProblems.has(id)).length;
  return { x: x.slice(), moved, created, drift: drift(m, rows) };
}

export function better(a, b) {
  if (!b) return true;
  if (a.moved !== b.moved) return a.moved < b.moved;
  if (a.created !== b.created) return a.created < b.created;
  if (Math.abs(a.drift - b.drift) > 1e-8) return a.drift < b.drift;
  for (let i = 0; i < a.x.length; i++) if (a.x[i] !== b.x[i]) return a.x[i] < b.x[i];
  return false;
}
