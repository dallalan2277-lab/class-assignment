// 공동 표의 전체 자동편성 전용. 비교 기준은 항상 첫 시드의 원안이다.
// 보통은 종합점수 차이 1점에 기존 균형 벌점 6점만큼의 중요도를 둔다.
const RANGE_WEIGHT = { weak: 1, normal: 6, strong: 16 };

function metrics(model) {
  const { k, feats } = model;
  const offset = name => feats.indexOf(name) * k;
  const net = offset('net'), g3 = offset('g-3'), g4 = offset('g-4');
  const acad = offset('acadDev'), missing = offset('acadMissing');
  const protectedRanges = [
    ['male', 0], ['female', 0], ['g-3', 0], ['g-4', 0], ['acadMissing', 0],
    ['N', 1], ['P', 1], ['neg', 1], ['pos', 1],
    ['acadTop', 1], ['acadMid', 1], ['acadLow', 1],
  ].filter(([name]) => feats.includes(name)).map(([name, slack]) => [offset(name), slack]);

  function range(st, index, extra = -1) {
    let lo = Infinity, hi = -Infinity;
    for (let c = 0; c < k; c++) {
      const x = st.S[index + c] + (extra < 0 ? 0 : st.S[extra + c]);
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    return hi - lo;
  }

  // 표준화한 성적 합계를 실제 성적이 있는 인원으로 나눈다. 성적 '안 봄'은 특징 자체가 없다.
  function academicGap(st) {
    if (acad < 0) return 0;
    let lo = Infinity, hi = -Infinity;
    for (let c = 0; c < k; c++) {
      const count = st.size[c] - (missing < 0 ? 0 : st.S[missing + c]);
      if (!count) continue;
      const mean = st.S[acad + c] / count;
      lo = Math.min(lo, mean);
      hi = Math.max(hi, mean);
    }
    return hi - lo;
  }

  function limits(base) {
    const caps = protectedRanges.map(([index, slack]) => [index, range(base, index) + slack]);
    const focus = g3 >= 0 && g4 >= 0 ? range(base, g3, g4) : null;
    const score = academicGap(base) + 0.04; // 전체 표준편차의 4% (100점 만점이면 최대 2점)
    const pref = base.pref;
    return st => st.pref <= pref && caps.every(([index, cap]) => range(st, index) <= cap)
      && (focus === null || range(st, g3, g4) <= focus) && academicGap(st) <= score;
  }
  return { net, gap: st => range(st, net), limits };
}

export function refineFull(states, level, deadline, cancelled) {
  const base = states[0], model = base.m;
  const { net, gap, limits } = metrics(model);
  const allowed = limits(base);
  const weight = RANGE_WEIGHT[level] ?? RANGE_WEIGHT.normal;
  const cost = (st, spread) => st.obj + weight * spread;
  const initialGap = gap(base);
  let best = base.a.slice(), bestGap = initialGap, bestCost = cost(base, initialGap);
  function consider(st, spread) {
    const value = cost(st, spread);
    if (spread > initialGap || value > bestCost + 1e-8 || !allowed(st)) return;
    if (Math.abs(value - bestCost) < 1e-8 && spread >= bestGap) return;
    best = st.a.slice();
    bestGap = spread;
    bestCost = value;
  }
  for (const st of states) consider(st, gap(st));

  // 동반 학생은 한 묶음으로, 같은 인원끼리만 교환한다. 고정 학생이 든 묶음은 제외한다.
  const free = model.units.filter(u => u.fixedClass < 0);
  const netIndex = model.feats.indexOf('net');
  const points = model.units.map(u => u.fv[u.fi.indexOf(netIndex)] ?? 0);
  let checks = 0;
  for (const st of states) {
    while (gap(st) > 1) {
      let move = null;
      for (const u of free) {
        const a = u.index, x = st.a[a];
        for (const v of free) {
          if ((checks++ & 1023) === 0 && (cancelled() || performance.now() >= deadline)) return best;
          const b = v.index, y = st.a[b];
          if (x === y || u.size !== v.size) continue;
          // 높은 반에서 낮은 반으로 일부를 넘긴다. 동률인 최고·최저 반이 여럿이어도
          // 제곱합은 매번 엄격히 감소하므로 같은 범위 안에서 다음 교환을 찾을 수 있다.
          const delta = points[a] - points[b];
          if (delta <= 0 || delta >= st.S[net + x] - st.S[net + y]) continue;
          if (!st.canMove(a, y, b) || !st.canMove(b, x, a)) continue;
          if (model.gender && (!st.capOk(x, 0, v.males - u.males, v.females - u.females)
            || !st.capOk(y, 0, u.males - v.males, u.females - v.females))) continue;
          st.apply(a, y); st.apply(b, x);
          const spread = gap(st);
          if ((!move || spread < move.spread || (spread === move.spread && st.obj < move.obj - 1e-8)) && allowed(st)) {
            move = { a, b, x, y, spread, obj: st.obj };
          }
          st.apply(b, y); st.apply(a, x);
        }
      }
      if (!move) break;
      st.apply(move.a, move.y); st.apply(move.b, move.x);
      consider(st, move.spread);
    }
  }
  return best;
}
