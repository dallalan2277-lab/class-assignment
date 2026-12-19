import { burdenAmounts, candidate, counts, problems, within, add } from './model.mjs';

const strength = { off: 0, weak: 0.25, normal: 1, strong: 4 };
const gap = values => values.length ? Math.max(...values) - Math.min(...values) : 0;

// 최소 이동을 먼저 확정한다. 별도 중요도는 그 뒤의 추가 이동 단계에서만 쓴다.
export function balancePolicy(m, criteria) {
  const emphasis = m.instance.repairBalance;
  if (!emphasis || (!criteria.resolvePreferred && !criteria.relieveBurden) || !criteria.softMoveBudget) return null;
  const weight = key => strength[emphasis[key]] ?? 1;
  const academic = weight('academic'), burden = criteria.relieveBurden ? weight('burden') : 0;
  const mixing = weight('mixing'), net = weight('net');
  const scale = Math.max(0.01, criteria.defaults.academicTolerance ?? 1);
  const origins = new Map([...new Set(m.students.map(s => s.currentClassId))].map((id, i) => [id, i]));
  const source = m.students.map(s => [m.unitOfStudent.get(s.studentId), origins.get(s.currentClassId)]);
  const byClass = Array.from(origins, () => new Int32Array(m.k));
  function mixGap(x) {
    for (const group of byClass) group.fill(0);
    for (const [i, from] of source) byClass[from][x[i]]++;
    return byClass.reduce((sum, group) => sum + gap(group), 0);
  }
  function measure(rows) {
    const range = key => gap(rows.map(r => r[key]));
    return {
      net: range('net'), N: range('N'), P: gap(rows.map(r => r.net + r.N)), neg: range('neg'),
      extreme: range('extreme'), worst: range('worst'), focus: gap(rows.map(r => r.extreme + r.worst)),
      male: range('M'), female: range('F'),
      mean: academic ? gap(rows.filter(r => r.valid).map(r => r.sum / r.valid)) / scale : 0,
    };
  }
  function score(x, r) {
    // 반 평균은 전체 표준편차의 5%를 한 단위로 삼아 점수와 석차에 똑같이 적용한다.
    return net * 2 * r.net + burden * (r.N + r.neg + 2 * r.focus + r.worst)
      + academic * r.mean + mixing * 0.25 * mixGap(x);
  }
  return { measure, score, burden };
}

export function balanceSwaps(m, limits, hard, current, criteria, policy, end, cancelled) {
  const { measure, score } = policy;
  const x = current.x.slice(), rows = counts(m, x);
  const base = measure(rows);
  const free = m.units.filter(u => u.fixedClass < 0);
  const budget = criteria.softMoveBudget;
  let moved = free.reduce((n, u) => n + (x[u.index] === hard.x[u.index] ? 0 : u.size), 0);
  const start = moved;
  let checks = 0;
  // 보호 폭은 첫 보정 결과를 기준으로 고정해 여러 번 교환해도 누적되지 않는다.
  const safe = r => r.net <= base.net && r.N <= base.N + 1 && r.P <= base.P + 1 && r.neg <= base.neg + 1
    && r.extreme <= base.extreme && r.worst <= base.worst && r.focus <= base.focus
    && r.male <= base.male && r.female <= base.female && r.mean <= base.mean + 1;
  function swap(a, b) {
    const i = a.index, j = b.index, A = rows[x[i]], B = rows[x[j]];
    add(A, a.values, -1); add(B, b.values, -1);
    add(A, b.values, 1); add(B, a.values, 1);
    [x[i], x[j]] = [x[j], x[i]];
  }
  // 필수 보정안에서 아직 바뀌지 않은 묶음만 맞교환해 한도를 정확히 센다.
  while (moved + 2 <= budget) {
    const before = burdenAmounts(m, rows), old = problems(m, x, rows, before);
    const cost = score(x, measure(rows));
    let best = null;
    for (let i = 0; i < free.length; i++) {
      const a = free[i], A = x[a.index];
      if (A !== hard.x[a.index] || moved + 2 * a.size > budget) continue;
      for (let j = i + 1; j < free.length; j++) {
        if ((checks++ & 255) === 0 && (performance.now() >= end || cancelled?.())) {
          return { current: candidate(m, x), moved, timedOut: true };
        }
        const b = free[j], B = x[b.index];
        if (A === B || B !== hard.x[b.index] || a.size !== b.size) continue;
        swap(a, b);
        if (within(rows[A], limits[A]) && within(rows[B], limits[B])
          && m.sepAdj[a.index].every(t => x[t] !== B) && m.sepAdj[b.index].every(t => x[t] !== A)) {
          const r = measure(rows);
          if (safe(r)) {
            // 한 명당 1.5점의 이동 비용을 빼서 작은 개선 때문에 한도를 다 쓰지 않는다.
            const gain = cost - score(x, r) - 2 * a.size * 1.5;
            if (gain > (best?.gain ?? 0) + 1e-8) {
              const after = burdenAmounts(m, rows);
              if ([A, B].every(c => after[c].negativeExcess <= before[c].negativeExcess && after[c].excess <= before[c].excess)
                && [...problems(m, x, rows, after)].every(p => old.has(p))) best = { a, b, gain };
            }
          }
        }
        swap(a, b);
      }
    }
    if (!best) break;
    swap(best.a, best.b);
    moved += 2 * best.a.size;
  }
  return { current: start === moved ? current : candidate(m, x), moved };
}
