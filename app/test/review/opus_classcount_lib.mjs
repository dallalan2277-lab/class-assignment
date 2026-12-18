// opus_classcount_lib.mjs — 독립 오라클(Opus 검증용). 구현의 verifyPlan·analysis 를 쓰지 않는다.
// 표 원자료(id·gender·grade·score·baseClass·newClass, 관계, 목표 학급 수)만으로 직접 센다. 합성 자료만.
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function prng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** 명세 2.2 정원을 스스로 계산. */
export function oracleCapacity(students, k, mode) {
  const n = students.length;
  const allBase = students.every((s) => Number.isInteger(s.baseClass));
  const baseSet = new Set(students.map((s) => s.baseClass).filter((x) => x != null));
  const exact = baseSet.size === k && [...baseSet].every((c) => c >= 1 && c <= k);
  const mismatch = mode === 'repair' && allBase && !exact;
  const cap = {};
  for (let c = 1; c <= k; c++) {
    if (mode === 'full' || mismatch) cap[c] = { min: Math.floor(n / k), max: Math.ceil(n / k) };
    else {
      const b = students.filter((s) => s.baseClass === c).length;
      cap[c] = { min: Math.max(1, b - 2), max: Math.max(1, b + 2) };
    }
  }
  return { cap, mismatch, minMoves: mismatch ? minForcedMoves(students, k) : 0 };
}

/** 학급 수 변경 때 정원 때문에 반드시 옮겨야 하는 최소 인원(기초 반 → 같은 번호 새 반 유지가 최대일 때). */
export function minForcedMoves(students, k) {
  const n = students.length;
  const lo = Math.floor(n / k), hi = Math.ceil(n / k), nHi = n - lo * k; // 정원 hi 인 반 수
  // 새 반 c 에 남을 수 있는 기초 학생 = min(기초 c 인원, 정원 c). 큰 기초 반에 큰 정원을 준다.
  const baseCounts = [];
  for (let c = 1; c <= k; c++) baseCounts.push(students.filter((s) => s.baseClass === c).length);
  baseCounts.sort((a, b) => b - a);
  let keep = 0;
  baseCounts.forEach((b, i) => { keep += Math.min(b, i < nHi ? hi : lo); });
  return n - keep;
}

/** 판정. newClassOf(id) 를 주면 그걸 쓴다(엔진 결과). */
export function oracleJudge({ students, relations = [], k, mode = 'repair', newClassOf = null, cap = null }) {
  const nc = (s) => (newClassOf ? newClassOf(s.id) : s.newClass);
  const v = [];
  const ids = new Map();
  for (const s of students) ids.set(s.id, (ids.get(s.id) ?? 0) + 1);
  for (const [id, c] of ids) if (c > 1) v.push({ code: 'DUP', id });
  const byClass = new Map();
  let missing = 0;
  for (const s of students) {
    const c = nc(s);
    if (c == null) { missing++; v.push({ code: 'MISSING', id: s.id }); continue; }
    if (!Number.isInteger(c) || c < 1 || c > k) v.push({ code: 'OUT_OF_RANGE', id: s.id, c });
    if (!byClass.has(c)) byClass.set(c, []);
    byClass.get(c).push(s);
  }
  const capInfo = cap ?? oracleCapacity(students, k, mode).cap;
  for (let c = 1; c <= k; c++) {
    const m = byClass.get(c)?.length ?? 0;
    if (m === 0) v.push({ code: 'EMPTY', c });
    if (m > capInfo[c].max) v.push({ code: 'OVER', c, m });
    if (missing === 0 && m < capInfo[c].min && m > 0) v.push({ code: 'UNDER', c, m });
  }
  const cls = (id) => { const s = students.find((x) => x.id === id); return s ? nc(s) : undefined; };
  for (const r of relations) {
    const cs = r.members.map(cls);
    if (cs.some((x) => x == null)) continue;
    if (r.type === 'must_separate' && new Set(cs).size !== cs.length) v.push({ code: 'SEP', rel: r.id });
    if (r.type === 'must_together' && new Set(cs).size !== 1) v.push({ code: 'TOG', rel: r.id });
    if (r.type === 'fixed' && cs[0] !== r.classNo) v.push({ code: 'FIXED', rel: r.id });
  }
  return { violations: v, hard: v.length, classesUsed: [...byClass.keys()].sort((a, b) => a - b) };
}

/** 반별 지표(확인된 등급만). */
export function oracleMetrics(students, k, newClassOf = null) {
  const nc = (s) => (newClassOf ? newClassOf(s.id) : s.newClass);
  const rows = [];
  for (let c = 1; c <= k; c++) {
    const ss = students.filter((s) => nc(s) === c);
    let neg = 0, pos = 0, m3 = 0, p3 = 0, male = 0, scSum = 0, scN = 0;
    for (const s of ss) {
      if (s.gender === '남') male++;
      if (typeof s.score === 'number') { scSum += s.score; scN++; }
      const g = s.grade;
      if (g == null) continue;
      if (g < 0) neg += g; else pos += g;
      if (g === -3) m3++;
      if (g === 3) p3++;
    }
    rows.push({ c, size: ss.length, male, female: ss.filter((s) => s.gender === '여').length, neg, pos, total: neg + pos, m3, p3, scoreMean: scN ? scSum / scN : null });
  }
  return rows;
}
export function ranges(rows) {
  const r = {};
  for (const key of ['size', 'male', 'female', 'neg', 'pos', 'total', 'm3', 'p3', 'scoreMean']) {
    const xs = rows.map((x) => x[key]).filter((x) => x != null);
    r[key] = xs.length ? +(Math.max(...xs) - Math.min(...xs)).toFixed(2) : null;
  }
  return r;
}

/** 등급·성적 합성: 여러 seed·분포. */
export function synth(students, seed, kind = 'uniform') {
  const rnd = prng(seed);
  return students.map((s, i) => {
    let grade;
    const u = rnd();
    if (kind === 'uniform') grade = Math.floor(u * 7) - 3;
    else if (kind === 'skewNeg') grade = u < 0.35 ? -3 : u < 0.5 ? -2 : u < 0.6 ? -1 : u < 0.8 ? 0 : u < 0.9 ? 1 : 2;
    else if (kind === 'extremes') grade = u < 0.25 ? -3 : u < 0.5 ? 3 : 0;
    else if (kind === 'withNull') grade = u < 0.3 ? null : Math.floor(rnd() * 7) - 3;
    else if (kind === 'mostlyZero') grade = u < 0.85 ? 0 : (u < 0.93 ? -3 : 3);
    else grade = 0;
    const score = Math.round((500 + (rnd() + rnd() + rnd() - 1.5) * 300) * 10) / 10;
    return { ...s, grade, score: Math.min(1000, Math.max(0, score)) };
  });
}

/** 기초 반을 목표 집합으로(남녀 번갈아 돌려 나눔). */
export function assignBase(students, classes) {
  const out = students.map((s) => ({ ...s }));
  let t = 0;
  for (const g of ['남', '여', '']) for (const s of out) if ((s.gender ?? '') === g) { s.baseClass = classes[t % classes.length]; s.newClass = s.baseClass; t++; }
  return out;
}

export async function loadFrom(root) {
  const u = (p) => pathToFileURL(path.join(root, p)).href;
  const [{ runAuto }, { analyzeSheet }, { createEngineHandler }, cells] = await Promise.all([
    import(u('collab/autoAssign.mjs')), import(u('collab/analysis.mjs')), import(u('worker/engine.worker.mjs')), import(u('collab/cells.mjs')),
  ]);
  const factory = () => {
    const w = { terminated: false, terminate() { this.terminated = true; } };
    const post = (data) => { if (!w.terminated) w.onmessage?.({ data }); };
    const handle = createEngineHandler(post, { loadHighs: process.env.OPUS_HIGHS === '1' });
    w.postMessage = (msg) => handle(msg);
    queueMicrotask(() => post({ type: 'READY' }));
    return w;
  };
  return { runAuto, analyzeSheet, factory, cells };
}
export const CUR_SRC = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../src');
export const HEAD_SRC = path.join(os.tmpdir(), 'opus_cc_head', 'app', 'src');

/** 시드 고정 demo 자료를 id·관계 id 로. */
export function demoWithIds(cells, seed) {
  const d = cells.demoSheet(seed);
  const students = d.students.map((s, i) => ({ id: `d${i}`, ...s }));
  const relations = d.relations.map((r, j) => ({ id: `r${j}`, type: r.type, members: r.memberIdx.map((i) => `d${i}`), ...(r.classNo ? { classNo: r.classNo } : {}), note: r.note }));
  return { students, relations, classCount: d.classCount };
}
