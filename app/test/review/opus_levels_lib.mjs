// opus_levels_lib.mjs — 06·07 명세만 보고 만든 독립 오라클(Opus 검증용).
// 구현의 resizeLimits·verifyPlan·analysis 를 import 하지 않는다. 숫자 폭은 명세 표를 그대로 옮겨 적었다.
// 최소 이동 수는 HiGHS(npm 'highs')에 직접 세운 정수계획으로 따로 구한다(엔진의 모형과 무관한 내 식).
import { prng } from './opus_classcount_lib.mjs';

// 06 §2 / 07 §2 표 (명세 그대로)
export const SPEC_TOL = { gender: 1, neg: 3, pos: 3, total: 3, m3: 1, p3: 1, acadSdFrac: 0.10 };
export function specTol(emphasis = {}) {
  const t = { ...SPEC_TOL };
  const a = emphasis.academic ?? 'normal', b = emphasis.burden ?? 'normal';
  t.acadSdFrac = { weak: 0.20, normal: 0.10, strong: 0.05, off: null }[a];
  if (b === 'weak') { t.neg = 6; t.m3 = 2; }
  if (b === 'strong') { t.neg = 2; t.m3 = 0; }
  return t;
}

/** 반마다 지켜야 할 [하한, 상한]. sdKind: 'pop' | 'sample'. */
export function oracleBounds(students, k, emphasis = {}, sdKind = 'pop') {
  const t = specTol(emphasis);
  const sum = (f) => students.reduce((a, s) => a + f(s), 0);
  const even = (T, tol) => [Math.floor(T / k) - tol, Math.ceil(T / k) + tol];
  const g = (s) => (typeof s.grade === 'number' ? s.grade : 0);
  const b = {
    male: even(sum((s) => (s.gender === '남' ? 1 : 0)), t.gender),
    female: even(sum((s) => (s.gender === '여' ? 1 : 0)), t.gender),
    neg: even(sum((s) => Math.min(0, g(s))), t.neg),
    pos: even(sum((s) => Math.max(0, g(s))), t.pos),
    total: even(sum(g), t.total),
    m3: even(sum((s) => (g(s) === -3 ? 1 : 0)), t.m3),
    p3: even(sum((s) => (g(s) === 3 ? 1 : 0)), t.p3),
  };
  const sc = students.map((s) => s.score).filter((x) => typeof x === 'number');
  if (sc.length && t.acadSdFrac != null) {
    const mu = sc.reduce((a, x) => a + x, 0) / sc.length;
    const v = sc.reduce((a, x) => a + (x - mu) ** 2, 0) / (sdKind === 'pop' ? sc.length : Math.max(1, sc.length - 1));
    const d = Math.sqrt(v) * t.acadSdFrac;
    b.mean = [mu - d, mu + d];
  }
  return b;
}

export function classRows(students, k, nc) {
  const rows = [];
  for (let c = 1; c <= k; c++) {
    const ss = students.filter((s) => nc(s) === c);
    const g = (s) => (typeof s.grade === 'number' ? s.grade : 0);
    const sc = ss.map((s) => s.score).filter((x) => typeof x === 'number');
    rows.push({
      c, size: ss.length,
      male: ss.filter((s) => s.gender === '남').length, female: ss.filter((s) => s.gender === '여').length,
      neg: ss.reduce((a, s) => a + Math.min(0, g(s)), 0), pos: ss.reduce((a, s) => a + Math.max(0, g(s)), 0),
      total: ss.reduce((a, s) => a + g(s), 0), m3: ss.filter((s) => g(s) === -3).length, p3: ss.filter((s) => g(s) === 3).length,
      mean: sc.length ? sc.reduce((a, x) => a + x, 0) / sc.length : null,
    });
  }
  return rows;
}

/** 폭 위반 목록. */
export function tolViolations(students, k, nc, emphasis = {}, sdKind = 'pop') {
  const b = oracleBounds(students, k, emphasis, sdKind);
  const out = [];
  for (const r of classRows(students, k, nc)) {
    for (const [key, [lo, hi]] of Object.entries(b)) {
      const v = r[key];
      if (v == null) continue;
      const eps = key === 'mean' ? 1e-9 : 0;
      if (v < lo - eps || v > hi + eps) out.push({ c: r.c, key, v: +(+v).toFixed(3), lo: +lo.toFixed(3), hi: +hi.toFixed(3) });
    }
  }
  return out;
}

/** 이전 반 섞기 차: 이전 반마다 새 반별 인원 최대−최소, 그 가운데 가장 큰 값. */
export function mixingRange(students, k, nc) {
  const prevs = [...new Set(students.map((s) => s.prevClass).filter((x) => x != null))];
  let worst = 0;
  for (const p of prevs) {
    const cnt = [];
    for (let c = 1; c <= k; c++) cnt.push(students.filter((s) => s.prevClass === p && nc(s) === c).length);
    worst = Math.max(worst, Math.max(...cnt) - Math.min(...cnt));
  }
  return worst;
}

export function rangesOf(students, k, nc) {
  const rows = classRows(students, k, nc);
  const r = {};
  for (const key of ['size', 'male', 'female', 'neg', 'pos', 'total', 'm3', 'p3', 'mean']) {
    const xs = rows.map((x) => x[key]).filter((x) => x != null);
    r[key] = xs.length ? +(Math.max(...xs) - Math.min(...xs)).toFixed(3) : null;
  }
  r.mixing = mixingRange(students, k, nc);
  return r;
}

let highsP = null;
export function getHighs() { highsP ??= import('highs').then((m) => m.default()); return highsP; }

/**
 * 내 정수계획: 정원 floor..ceil, 필수 분리·동반·고정, (withTol 이면) 절충 폭. 목적 = 기초 반 그대로인 학생 수 최대.
 * 반환 { status, minMoves|null }. status: 'Optimal' | 'Infeasible' | 기타.
 */
export async function ilpMinMoves(students, relations, k, { withTol = false, emphasis = {}, sdKind = 'pop', timeLimit = 120 } = {}) {
  const highs = await getHighs();
  const n = students.length;
  const lo = Math.floor(n / k), hi = Math.ceil(n / k);
  const idx = new Map(students.map((s, i) => [s.id, i]));
  const X = (i, c) => `x${i}_${c}`;
  const obj = [];
  students.forEach((s, i) => { if (Number.isInteger(s.baseClass) && s.baseClass >= 1 && s.baseClass <= k) obj.push(`+ 1 ${X(i, s.baseClass)}`); });
  const cons = [];
  let cn = 0;
  const add = (expr, op, rhs) => cons.push(` c${cn++}: ${expr} ${op} ${rhs}`);
  students.forEach((s, i) => add(Array.from({ length: k }, (_, c) => `+ 1 ${X(i, c + 1)}`).join(' '), '=', 1));
  for (let c = 1; c <= k; c++) {
    const e = students.map((_, i) => `+ 1 ${X(i, c)}`).join(' ');
    add(e, '>=', lo); add(e, '<=', hi);
  }
  for (const r of relations) {
    const m = r.members.map((id) => idx.get(id)).filter((x) => x != null);
    if (r.type === 'must_together') for (let j = 1; j < m.length; j++) for (let c = 1; c <= k; c++) add(`+ 1 ${X(m[0], c)} - 1 ${X(m[j], c)}`, '=', 0);
    if (r.type === 'must_separate') for (let c = 1; c <= k; c++) add(m.map((i) => `+ 1 ${X(i, c)}`).join(' '), '<=', 1);
    if (r.type === 'fixed') { if (r.classNo >= 1 && r.classNo <= k) add(`+ 1 ${X(m[0], r.classNo)}`, '=', 1); else return { status: 'Infeasible', minMoves: null }; }
  }
  if (withTol) {
    const b = oracleBounds(students, k, emphasis, sdKind);
    const g = (s) => (typeof s.grade === 'number' ? s.grade : 0);
    const W = {
      male: (s) => (s.gender === '남' ? 1 : 0), female: (s) => (s.gender === '여' ? 1 : 0),
      neg: (s) => Math.min(0, g(s)), pos: (s) => Math.max(0, g(s)), total: g,
      m3: (s) => (g(s) === -3 ? 1 : 0), p3: (s) => (g(s) === 3 ? 1 : 0),
    };
    const lin = (w, c) => {
      const t = students.map((s, i) => [w(s), i]).filter(([v]) => v !== 0).map(([v, i]) => `${v >= 0 ? '+' : '-'} ${Math.abs(v)} ${X(i, c)}`);
      return t.length ? t.join(' ') : null;
    };
    for (let c = 1; c <= k; c++) {
      for (const [key, w] of Object.entries(W)) {
        const e = lin(w, c);
        const [L, U] = b[key];
        if (e == null) { if (L > 0 || U < 0) return { status: 'Infeasible', minMoves: null }; continue; }
        add(e, '>=', L); add(e, '<=', U);
      }
      if (b.mean) {
        const [L, U] = b.mean;
        const sc = students.map((s, i) => [s.score, i]).filter(([v]) => typeof v === 'number');
        // sum (score - U) x <= 0  /  sum (score - L) x >= 0
        const e1 = sc.map(([v, i]) => { const w = v - U; return `${w >= 0 ? '+' : '-'} ${Math.abs(w).toFixed(6)} ${X(i, c)}`; }).join(' ');
        const e2 = sc.map(([v, i]) => { const w = v - L; return `${w >= 0 ? '+' : '-'} ${Math.abs(w).toFixed(6)} ${X(i, c)}`; }).join(' ');
        add(e1, '<=', 0); add(e2, '>=', 0);
      }
    }
  }
  const bins = [];
  students.forEach((_, i) => { for (let c = 1; c <= k; c++) bins.push(X(i, c)); });
  const lp = ['Maximize', ` obj: ${obj.length ? obj.join(' ') : '0 ' + X(0, 1)}`, 'Subject To', ...cons, 'Binary', ...bins.map((b) => ` ${b}`), 'End'].join('\n');
  let res;
  try { res = highs.solve(lp, { time_limit: timeLimit, mip_rel_gap: 0, output_flag: false }); } catch (e) { return { status: 'ERROR ' + String(e).slice(0, 80), minMoves: null }; }
  if (res.Status !== 'Optimal') return { status: res.Status, minMoves: null };
  const keep = Math.round(res.ObjectiveValue);
  return { status: 'Optimal', minMoves: n - keep };
}

/** 합성 등급·성적(이번 검증용 새 분포 포함). */
export function synth2(students, seed, kind) {
  const rnd = prng(seed);
  return students.map((s) => {
    const u = rnd();
    let grade;
    if (kind === 'uniform') grade = Math.floor(u * 7) - 3;
    else if (kind === 'skewNeg') grade = u < 0.35 ? -3 : u < 0.5 ? -2 : u < 0.6 ? -1 : u < 0.8 ? 0 : u < 0.9 ? 1 : 2;
    else if (kind === 'extremes') grade = u < 0.25 ? -3 : u < 0.5 ? 3 : 0;
    else if (kind === 'mostlyZero') grade = u < 0.85 ? 0 : (u < 0.93 ? -3 : 3);
    else if (kind === 'baseCorr') grade = Math.max(-3, Math.min(3, Math.round((s.baseClass ?? 3) - 3 + (u - 0.5) * 2))); // 기초 반과 등급이 엮임
    else if (kind === 'normalish') grade = Math.max(-3, Math.min(3, Math.round((u + rnd() + rnd() - 1.5) * 3)));
    else grade = Math.floor(u * 7) - 3; // skewScore 등: 등급은 고르게
    let score = Math.round((500 + (rnd() + rnd() + rnd() - 1.5) * 300) * 10) / 10;
    if (kind === 'baseCorr') score = Math.round((300 + (s.baseClass ?? 3) * 80 + (rnd() - 0.5) * 120) * 10) / 10; // 기초 반별 성적 차
    if (kind === 'skewScore') score = rnd() < 0.15 ? Math.round(950 + rnd() * 50) : Math.round(200 + rnd() * 100); // 성적이 극단적으로 치우침
    return { ...s, grade, score: Math.min(1000, Math.max(0, score)) };
  });
}
