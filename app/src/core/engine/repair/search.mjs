import { add, counts, within, meanWithin, problems, burdenAmounts, candidate, better, drift } from './model.mjs';
import { balancePolicy, balanceSwaps } from './balance.mjs';

const expired = end => performance.now() >= end;
const legal = (m, x, rows, limits) => rows.every((r, c) => within(r, limits[c]))
  && m.sepEdges.every(([a, b]) => x[a] !== x[b]);

// 작은 자료는 기초 반부터 모든 경우를 조사한다. 이미 쓴 이동 수와 남은 묶음의
// 최소 비용으로만 가지를 자른다. 시간 제한에 걸리면 증명을 남기지 않는다.
function enumerate(m, limits, end, visit, cap, origin, nodeLimit = Infinity) {
  if (expired(end)) return false;
  const x = m.units.map(() => -1);
  const rows = counts(m, m.original);
  for (const row of rows) for (const k of Object.keys(row)) row[k] = 0;
  const order = m.units.slice().sort((a, b) => (b.fixedClass >= 0) - (a.fixedClass >= 0)
    || m.sepAdj[b.index].length - m.sepAdj[a.index].length || b.size - a.size);
  const choices = order.map(u => (u.fixedClass >= 0 ? [u.fixedClass] : m.classes.map((_, c) => c))
    .map(c => ({ c, cost: origin ? (origin[u.index] === c ? 0 : u.size) : u.cost[c] }))
    .sort((a, b) => a.cost - b.cost));
  const min = new Array(order.length + 1).fill(0);
  for (let i = order.length - 1; i >= 0; i--) min[i] = min[i + 1] + choices[i][0].cost;
  let nodes = 0, stopped = false;
  function dfs(i, cost) {
    if (++nodes > nodeLimit || ((nodes & 255) === 0 && expired(end))) { stopped = true; return; }
    if (cost + min[i] > cap()) return;
    if (i === order.length) {
      if (rows.every((r, c) => within(r, limits[c])) && visit(x, rows, cost) === true) stopped = true;
      return;
    }
    const u = order[i], a = u.index;
    for (const v of choices[i]) {
      if (stopped || cost + v.cost + min[i + 1] > cap()) break;
      const c = v.c;
      if (m.sepAdj[a].some(b => x[b] === c)) continue;
      const r = rows[c];
      if (r.size + u.size > limits[c].size[1] || r.M + u.males > limits[c].M[1] || r.F + u.females > limits[c].F[1]) continue;
      x[a] = c;
      add(r, u.values, 1);
      dfs(i + 1, cost + v.cost);
      add(r, u.values, -1);
      x[a] = -1;
    }
  }
  dfs(0, 0);
  return !stopped;
}

function move(m, x, rows, a, c) {
  add(rows[x[a]], m.units[a].values, -1);
  add(rows[c], m.units[a].values, 1);
  x[a] = c;
}

function conflicts(m, x, rows, limits, bad) {
  let count = 0;
  for (const [a, b] of m.sepEdges) if (x[a] === x[b]) { bad?.add(a); bad?.add(b); count++; }
  rows.forEach((r, c) => {
    if (within(r, limits[c])) return;
    // 한 반에 여러 명이 넘치면 한 명씩 줄이는 중간 경로도 허용한다.
    for (const field of ['size', 'M', 'F']) {
      const [lo, hi] = limits[c][field];
      count += Math.max(0, lo - r[field], r[field] - hi);
    }
    if (!meanWithin(r, limits[c].mean)) count++;
    if (bad) x.forEach((v, i) => { if (v === c) bad.add(i); });
  });
  return count;
}

// 큰 자료의 첫 답. 위반에 걸린 학생을 출발점으로 맞교환, 순환, 연쇄 이동을 넓힌다.
// 학급이 달라질 때마다 묶음 전체를 옮기므로 동반 관계가 갈라지지 않는다.
function improve(m, limits, end) {
  const x = m.original.slice(), rows = counts(m, x);
  for (let round = 0; round < m.units.length && !expired(end); round++) {
    const bad = new Set(), count = conflicts(m, x, rows, limits, bad);
    if (!count) return candidate(m, x, rows);
    let best, left = count;
    function check() {
      const n = conflicts(m, x, rows, limits);
      if (n >= count || n > left) return;
      const next = candidate(m, x, rows);
      if (n < left || better(next, best)) { left = n; best = next; }
    }
    const free = m.units.filter(u => u.fixedClass < 0).map(u => u.index);
    const anchors = free.filter(a => bad.has(a));
    for (const a of anchors.length ? anchors : free) {
      if (expired(end)) break;
      const source = x[a];
      for (let c = 0; c < m.k; c++) if (c !== source) {
        move(m, x, rows, a, c);
        check();
        for (const b of free) if (b !== a && x[b] === c) {
          move(m, x, rows, b, source);
          check();
          move(m, x, rows, b, c);
        }
        move(m, x, rows, a, source);
      }
    }
    if (!best) {
      // 열린 경로의 끝 반에서 다음 학생을 고른다. 여러 명을 한 묶음과
      // 맞바꾸는 경우에는 처음 반으로 돌아와서도 경로를 이어 갈 수 있다.
      const used = new Set();
      function extend(a, depth) {
        if (expired(end)) return;
        const from = x[a];
        used.add(a);
        for (let c = 0; c < m.k; c++) if (c !== from) {
          move(m, x, rows, a, c);
          if (used.size > 1) check();
          if (depth > 1 && !best) for (const b of free) {
            if (expired(end) || best) break;
            if (x[b] === c && !used.has(b)) extend(b, depth - 1);
          }
          move(m, x, rows, a, from);
        }
        used.delete(a);
      }
      for (let depth = 2; depth <= 5 && !best && !expired(end); depth++) {
        for (const a of anchors.length ? anchors : free) {
          extend(a, depth);
          if (best || expired(end)) break;
        }
      }
    }
    if (!best) return null;
    best.x.forEach((c, i) => { if (x[i] !== c) move(m, x, rows, i, c); });
    if (!left) return best;
  }
  return null;
}

export function search(m, limits, end, firstOnly = false) {
  const small = m.units.length <= 14;
  let best = small ? null : improve(m, limits, end);
  if (expired(end)) return { best, complete: false };
  const complete = enumerate(m, limits, end, (x, rows) => {
    const choice = candidate(m, x, rows);
    if (better(choice, best)) best = choice;
    return firstOnly;
  }, () => best?.moved ?? Infinity, null, small || !best ? Infinity : 24000);
  return { best, complete };
}

export function soften(m, limits, hard, criteria, end, shouldCancel) {
  const budget = criteria.softMoveBudget;
  const policy = balancePolicy(m, criteria);
  const active = p => typeof p === 'number' ? criteria.resolvePreferred : criteria.relieveBurden;
  const skipped = [];
  let current = hard, resolvedCount = 0, movedCount = 0;
  while (movedCount < budget && !shouldCancel?.()) {
    const x = current.x.slice(), rows = counts(m, x);
    const amounts = burdenAmounts(m, rows);
    const old = problems(m, x, rows, amounts);
    const targetsToSolve = [...old].filter(active);
    if (!targetsToSolve.length) break;
    if (expired(end)) { skipped.push({ code: 'TIME_LIMIT' }); break; }
    let best, blockedByBudget = false;
    function visit(trial, totals, moved) {
      if (moved > budget && (best || blockedByBudget)) return;
      const after = burdenAmounts(m, totals);
      let reduction = 0;
      if (criteria.relieveBurden) for (let c = 0; c < m.k; c++) {
        const prev = amounts[c], now = after[c];
        if (now.negativeExcess > prev.negativeExcess) return;
        // 음의 합계가 한도를 넘은 반은 양수만 보태 종합을 맞춘 것을 부담 감소로 치지 않는다.
        // (교환 자체는 막지 않는다: 같은 교환이 권장 조건을 풀 수도 있다.)
        if (prev.negativeExcess && now.negativeExcess === prev.negativeExcess && now.netShortfall < prev.netShortfall) continue;
        reduction += prev.excess - now.excess;
      }
      const next = problems(m, trial, totals, after);
      for (const p of next) if (!old.has(p)) return;
      // 켜 둔 종류의 문제만 센다(꺼 둔 종류가 덤으로 풀려도 순위·건수에 넣지 않는다).
      const solved = targetsToSolve.filter(p => !next.has(p)).length;
      if (!solved && reduction <= 0) return;
      // 한도 밖의 교환도 위와 같은 해소·부분 감소·안전 기준으로 판정한다.
      if (moved > budget) { blockedByBudget = true; return; }
      const cost = m.units.reduce((n, u) => n + (trial[u.index] !== current.x[u.index] ? u.size : 0), 0);
      const priority = policy ? targetsToSolve.reduce((sum, p) => {
        if (next.has(p)) return sum;
        return sum + (typeof p === 'number' ? 1 : policy.burden);
      }, 0) : solved;
      const ratio = priority / cost, relief = reduction / cost;
      if (best && (ratio < best.ratio || (ratio === best.ratio && relief < best.relief))) return;
      const delta = policy ? policy.score(trial, policy.measure(totals)) : drift(m, totals);
      if (best && ratio === best.ratio && relief === best.relief && delta >= best.delta - 1e-8) return;
      best = { x: trial.slice(), moved, ratio, relief, delta, solved };
    }
    if (m.units.length <= 14) {
      enumerate(m, limits, end, visit, () => budget + 3, hard.x); // 한도를 조금 넘는 교환까지 보아야 '한도 때문에 멈춤'을 구분한다
    } else {
      const free = m.units.filter(u => u.fixedClass < 0);
      const targets = new Set();
      for (const id of targetsToSolve) {
        if (typeof id === 'number') {
          targets.add(m.pairs[id].a);
          targets.add(m.pairs[id].b);
        } else {
          const c = Number(id.split(':')[1]);
          for (const u of free) if (x[u.index] === c) targets.add(u.index);
        }
      }
      function check() {
        if (!legal(m, x, rows, limits)) return;
        visit(x, rows, m.units.reduce((n, u) => n + (x[u.index] !== hard.x[u.index] ? u.size : 0), 0));
      }
      const groups = m.classes.map((_, c) => free.filter(u => x[u.index] === c));
      for (const a of targets) {
        if (expired(end)) break;
        if (m.units[a].fixedClass >= 0) continue;
        const from = x[a];
        for (let c = 0; c < m.k; c++) if (c !== from) {
          move(m, x, rows, a, c);
          check();
          for (const { index: b } of groups[c]) {
            move(m, x, rows, b, from);
            check();
            move(m, x, rows, b, c);
          }
          move(m, x, rows, a, from);
        }
      }
      // 맞교환보다 효율이 높을 수 있는 경우 세 반 순환도 비교한다.
      // 한 번의 순환이라도 이미 바꾼 학생은 추가 한도에서 중복 계산하지 않는다.
      const maxPriority = targetsToSolve.reduce((sum, p) =>
        sum + (policy && typeof p !== 'number' ? policy.burden : 1), 0);
      if (!best || (budget >= 3 && best.ratio * 3 <= maxPriority)) {
        let checked = 0;
        outer: for (const a of targets) {
          if (m.units[a].fixedClass >= 0) continue;
          const from = x[a];
          for (const { index: b } of free) {
            const second = x[b];
            if (second === from) continue;
            for (let third = 0; third < m.k; third++) {
              if (third === from || third === second) continue;
              if (expired(end) || checked >= 150000 || (budget < 3 && blockedByBudget)) break outer;
              move(m, x, rows, a, second);
              move(m, x, rows, b, third);
              if (within(rows[second], limits[second])) for (const { index: c } of groups[third]) {
                checked++;
                move(m, x, rows, c, from);
                check();
                move(m, x, rows, c, third);
              }
              move(m, x, rows, b, second);
              move(m, x, rows, a, from);
            }
          }
        }
      }
    }
    if (expired(end)) skipped.push({ code: 'TIME_LIMIT' });
    if (!best) { if (!skipped.length) skipped.push({ code: blockedByBudget ? 'BUDGET' : 'NO_SAFE_EXCHANGE' }); break; }
    current = candidate(m, best.x);
    resolvedCount += best.solved;
    movedCount = best.moved;
    if (skipped.length) break;
  }
  if (policy && movedCount + 2 <= budget && !expired(end) && !shouldCancel?.()) {
    const result = balanceSwaps(m, limits, hard, current, criteria, policy, end, shouldCancel);
    current = result.current;
    movedCount = result.moved;
    if (result.timedOut) skipped.push({ code: 'TIME_LIMIT' });
  }
  const has = code => skipped.some(s => s.code === code);
  if (!has('BUDGET') && (!budget || (movedCount === budget && [...problems(m, current.x, counts(m, current.x))].some(active)))) skipped.push({ code: 'BUDGET' });
  if (!criteria.resolvePreferred && !criteria.relieveBurden) skipped.push({ code: 'DISABLED' });
  return { current, stage: { movedCount, resolvedCount, budget, skipped } };
}
