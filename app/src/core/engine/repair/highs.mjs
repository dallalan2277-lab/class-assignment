import { hardOk } from '../model.mjs';
import { burdenFields, burdenKey, counts, within, candidate, better } from './model.mjs';
import { negativeDelta, netDeficit, NEGATIVE_TOLERANCE } from '../../validator/repairBurden.mjs';

const X = (a, c) => 'x' + a + '_' + c;
const term = (v, name) => v ? (v < 0 ? '- ' : '+ ') + Math.abs(v) + ' ' + name : '';
function join(terms) {
  return terms.filter(Boolean).map((s, i) => i && !(i % 10) ? '\n  ' + s : s).join(' ') || '0 x0_0';
}

// 이동 수, 새 문제 수, 반별 변화량은 각각 별도 문제로 푼다. 먼저 증명한 값을 등식으로 고정한다.
function lp(m, limits, phase, best) {
  const rows = [], binary = [], moves = [], issues = [], deviation = [];
  const row = (terms, op, rhs) => rows.push(' r' + rows.length + ': ' + join(terms) + ' ' + op + ' ' + rhs);
  const n = m.students.length;
  for (const u of m.units) {
    const choices = m.classes.map((_, c) => X(u.index, c));
    binary.push(...choices);
    choices.forEach((name, c) => moves.push(term(u.cost[c], name)));
    row(choices.map(name => term(1, name)), '=', 1);
    if (u.fixedClass >= 0) row([term(1, choices[u.fixedClass])], '=', 1);
  }
  for (let c = 0; c < m.k; c++) {
    const col = fn => m.units.map(u => term(fn(u.values), X(u.index, c)));
    for (const group of [...m.sepGroups, ...m.pairEdges]) row(group.map(a => term(1, X(a, c))), '<=', 1);
    for (const field of Object.keys(limits[c])) {
      if (field === 'mean') continue;
      const [lo, hi] = limits[c][field], terms = col(v => v[field]);
      if (lo === hi) row(terms, '=', lo);
      else {
        if (lo || field === 'net') row(terms, '>=', lo);
        row(terms, '<=', hi);
      }
    }
    const mean = limits[c].mean;
    if (mean) {
      row(col(v => v.valid), '>=', 1);
      row(col(v => v.sum - mean[0] * v.valid), '>=', 0);
      row(col(v => v.sum - mean[1] * v.valid), '<=', 0);
    }
    if (phase === 'moves') continue;
    for (const field of burdenFields) {
      if (!m.totals[field] || m.oldProblems.has(burdenKey(field, c))) continue;
      const flag = 'b' + field + c;
      binary.push(flag);
      issues.push(term(1, flag));
      // |전체 인원 × 해당 인원 - 전체 해당 인원 × 반 인원|의 정수 경계.
      for (const sign of [1]) { // [D-017] 많은 쪽만 센다
        const expr = col(v => sign * (n * v[field] - m.totals[field] * v.size));
        row([...expr, term(-n * n, flag)], '<=', (field === 'neg' ? 2 : 1) * n - 1);
      }
    }
    if (!m.oldProblems.has(burdenKey('sum', c))) {
      // 두 부등식이 한 반의 문제 표시를 공유한다. 각 식에서 양수 계수를 다 더한 값이 가능한 최댓값의 상계다.
      const flag = 'bsum' + c, hasNeg = 'hasNeg' + c;
      binary.push(flag);
      issues.push(term(1, flag));
      for (const [delta, width] of [[negativeDelta, NEGATIVE_TOLERANCE], [netDeficit, m.netTolerance]]) {
        const coeff = v => delta(v, m.totals, n);
        const limit = width * n;
        const bigM = m.units.reduce((a, u) => a + Math.max(0, coeff(u.values)), 0) - limit;
        if (bigM <= 0) continue; // 어떤 배정도 이 폭을 넘을 수 없다.
        const expr = [...col(coeff), term(-bigM, flag)];
        if (delta === netDeficit) {
          // 음 등급 학생이 없는 반만 종합 하한에서 제외한다. 전체 종합이 0이어도 검사한다.
          binary.push(hasNeg);
          row([...col(v => v.neg), term(-m.totals.neg, hasNeg)], '<=', 0);
          row([...col(v => v.neg), term(-1, hasNeg)], '>=', 0);
          row([...expr, term(bigM, hasNeg)], '<=', limit + bigM);
        } else row(expr, '<=', limit);
      }
    }
    if (phase === 'drift') for (const field of ['sum', 'M', 'F', 'size']) {
      if (field !== 'sum' && limits[c][field][0] === limits[c][field][1]) continue;
      const base = m.baseline[c];
      if (field === 'sum' && base.mean == null) continue;
      const name = 'd' + field + c;
      deviation.push(term(1, name));
      const value = field === 'sum' ? v => v.sum - base.mean * v.valid : v => v[field];
      const target = field === 'sum' ? 0 : base[field];
      for (const sign of [1, -1]) row([...col(v => sign * value(v)), term(-1, name)], '<=', sign * target);
    }
  }
  if (phase !== 'moves') {
    row(moves, '=', best.moved);
    let forced = 0;
    m.pairs.forEach(({ a, b, sep, broken }, i) => {
      if (broken) return;
      if (a === b) { if (sep) forced++; return; }
      const flag = 'p' + i;
      issues.push(term(1, flag));
      binary.push(flag);
      for (let c = 0; c < m.k; c++) {
        row([term(1, X(a, c)), term(sep ? 1 : -1, X(b, c)), term(-1, flag)], '<=', sep ? 1 : 0);
      }
    });
    if (phase === 'drift' && issues.length) row(issues, '<=', best.created - forced);
  }
  const objective = { moves, issues, drift: deviation }[phase];
  const names = binary.map((s, i) => i % 12 ? s : '\n ' + s).join(' ');
  return ['Minimize', ' obj: ' + join(objective), 'Subject To', ...rows, 'Binary', names, 'End'].join('\n');
}

// 모형의 목적식을 돌려받은 배정으로 다시 계산한다(모형이 세는 항만). HiGHS 가 보고한 목적값과 대조하는 데 쓴다.
function objectiveOf(m, limits, phase, found, rows) {
  if (phase === 'moves') return found.moved;
  if (phase === 'issues') return found.created - m.pairs.filter(p => !p.broken && p.a === p.b && p.sep).length;
  let delta = 0;
  rows.forEach((row, c) => {
    const base = m.baseline[c];
    if (base.mean != null) delta += Math.abs(row.sum - base.mean * row.valid);
    for (const k of ['M', 'F', 'size']) if (limits[c][k][0] !== limits[c][k][1]) delta += Math.abs(row[k] - base[k]);
  });
  return delta;
}

// start 는 탐색을 빨리 시작하게 돕는 시작 해, fixed 는 앞 단계에서 확정해 등식으로 묶을 값이다.
function solve(highs, m, limits, phase, fixed, start, end, seed, checkMoves = null) {
  const warm = start;
  const data = lp(m, limits, phase, fixed);
  const solver = highs.createModel({ format: 'lp', data });
  try {
    const idx = m.units.map(u => m.classes.map((_, c) => solver.getColByName(X(u.index, c))));
    solver.options.set({ output_flag: false });
    if (warm) solver.setSolution({ indices: Int32Array.from(idx.flat()),
      values: Float64Array.from(idx.flatMap((cols, i) => cols.map((_, c) => Number(warm.x[i] === c)))) });
    const seconds = (end - performance.now()) / 1000;
    if (seconds <= 0) return {};
    solver.options.set({ output_flag: false, time_limit: seconds, mip_rel_gap: 0, mip_abs_gap: 0, random_seed: seed });
    solver.run();
    const code = solver.getModelStatus(), status = highs.constants.modelStatus;
    if (code === status.infeasible) return { impossible: true };
    // 시간 제한 등으로 해를 하나도 못 찾았으면 읽을 값이 없다. '불가능'이 아니라 '모름'으로 돌려준다.
    let values;
    try { values = solver.getSolution().colValue; } catch { return {}; }
    if (!values) return {};
    const x = idx.map(cols => cols.findIndex(i => values[i] > 0.99999));
    if (!hardOk(m, x)) return {};
    if (checkMoves) {
      if (!checkMoves(x)) return {};
      const moved = m.units.reduce((sum, u) => sum + u.cost[x[u.index]], 0);
      return { x, moved, optimal: code === status.optimal && Math.abs(solver.getObjectiveValue() - moved) < 1e-6 };
    }
    const rows = counts(m, x);
    if (!rows.every((r, c) => within(r, limits[c]))) return {};
    const found = candidate(m, x, rows);
    // [R3 중요 1] 상태가 '최적'이어도 돌려받은 배정의 실제 목적값이 보고된 값과 다르면 증명으로 쓰지 않는다.
    const reported = solver.getObjectiveValue(), actual = objectiveOf(m, limits, phase, found, rows);
    const consistent = Math.abs(reported - actual) <= 1e-6 * Math.max(1, Math.abs(actual));
    const optimal = code === status.optimal && consistent;
    return { found, optimal, mismatch: code === status.optimal && !consistent };
  } finally {
    solver.dispose();
  }
}

// 재편성에서는 반별 기준과 이동 수만 공유하고, 동점 비교는 전체 균형 점수를 쓴다.
export function solveMoves(highs, m, limits, end, seed, checkMoves) {
  return solve(highs, m, limits, 'moves', null, null, end, seed, checkMoves);
}

export function optimize(highs, m, limits, initial, end, seed, shouldCancel, firstOnly = false) {
  let best = initial, proven = false, tieBreakProven = false;
  for (const phase of ['moves', 'issues', 'drift']) {
    if (phase === 'issues' && !best.created) continue;
    if (phase === 'drift' && best.drift < 1e-8) { tieBreakProven = true; break; }
    if (performance.now() >= end || shouldCancel?.()) break;
    let result;
    try {
      result = solve(highs, m, limits, phase, best, best, end, seed);
      // 시작 해를 준 풀이가 '최적'이라면서 시작 해를 그대로 돌려준 경우: 시작 해 없이 한 번 더 푼다.
      if (result.mismatch && performance.now() < end && !shouldCancel?.()) {
        const kept = result.found;
        result = solve(highs, m, limits, phase, best, null, end, seed);
        if (kept && (!result.found || better(kept, result.found))) result = { ...result, found: kept, optimal: false };
      }
    } catch {
      // 동률 풀이만 실패해도 앞 단계에서 확인한 답과 이동 수 증명은 보존한다.
      return { best, proven, tieBreakProven, failed: true };
    }
    if (phase === 'moves' && result.impossible && !best) return { impossible: true };
    if (result.found && better(result.found, best)) best = result.found;
    if (!result.optimal) return { best, proven, tieBreakProven, failed: !result.found && performance.now() < end };
    if (phase === 'moves') {
      proven = best.moved === result.found.moved;
      if (firstOnly || !proven) break;
      const now = performance.now();
      end = now + (end - now) / 2; // 남은 시간의 절반은 2단계에 남긴다.
    } else if (phase === 'drift') tieBreakProven = true;
  }
  return { best, proven, tieBreakProven };
}
