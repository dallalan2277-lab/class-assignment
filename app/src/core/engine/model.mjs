// (Gate 1: poc/engine/model.mjs 이관 + academic.enabled === false 성적 미사용 모드)
// 엔진 공통 모델 — 학생을 "단위(unit)"로 묶고(필수 동반 = 한 단위), 균형 특징과 목적함수를 엔진 쪽에서 계산한다.
// 주의: 검증기(poc/synthetic/validator.mjs)와 코드를 공유하지 않는다. 같은 정의(instance.balance)를 독립 구현해
//       벤치마크에서 "엔진 목적값 = 검증기 재계산 점수"를 대조한다.

export const FEATURE_BASE = ['male', 'female', 'pos', 'neg', 'P', 'N', 'net', 'g+3', 'g-3', 'g-4', 'g+2', 'g-2', 'g+1', 'g-1', 'acadDev', 'acadTop', 'acadMid', 'acadLow', 'acadMissing'];

export class UnionFind {
  constructor(n) { this.p = Array.from({ length: n }, (_, i) => i); }
  find(x) { while (this.p[x] !== x) { this.p[x] = this.p[this.p[x]]; x = this.p[x]; } return x; }
  union(a, b) { a = this.find(a); b = this.find(b); if (a !== b) this.p[Math.max(a, b)] = Math.min(a, b); }
}

// 엔진 쪽 성적 계산 (검증기와 별도 구현)
export function academicOn(instance) {
  return !!instance.academic && instance.academic.enabled !== false;
}

function academicOf(instance, students) {
  const cfg = instance.academic;
  if (!academicOn(instance)) return null; // 성적 미사용: 성적 특징을 만들지 않음
  const recs = students.map((s) => {
    let sum = 0, cnt = 0;
    for (const subj of cfg.subjects) {
      const v = s.scores ? s.scores[subj] : undefined;
      if (typeof v === 'number' && Number.isFinite(v)) { sum += v; cnt++; }
    }
    const ok = cnt > 0 && cnt >= cfg.minSubjects;
    const mean = ok ? sum / cnt : null;
    return { id: s.studentId, ok, good: ok ? (cfg.direction === 'lower_better' ? -mean : mean) : null };
  });
  const valid = recs.filter((r) => r.ok);
  const V = valid.length;
  let mu = 0;
  for (const r of valid) mu += r.good;
  mu = V ? mu / V : 0;
  let varsum = 0;
  for (const r of valid) varsum += (r.good - mu) * (r.good - mu);
  const sd = V ? Math.sqrt(varsum / V) || 1 : 1;
  const bands = instance.balance?.bands || 3;
  valid.sort((a, b) => b.good - a.good || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  valid.forEach((r, i) => { r.band = Math.floor((i * bands) / V); r.z = (r.good - mu) / sd; });
  return new Map(recs.map((r) => [r.id, r]));
}

export function activeStudents(instance) {
  return instance.students.filter((s) => !s.excluded);
}

// 모델 구성. preflight 통과를 전제로 한다(충돌이 있으면 buildModel 결과는 의미 없음).
export function buildModel(instance) {
  const students = activeStudents(instance);
  const sidx = new Map(students.map((s, i) => [s.studentId, i]));
  const classes = instance.classes;
  const k = classes.length;
  const cidx = new Map(classes.map((c, i) => [c.classId, i]));
  const uf = new UnionFind(students.length);
  for (const r of instance.relations) {
    if (r.type !== 'MUST_TOGETHER') continue;
    const ids = r.members.map((m) => sidx.get(m)).filter((x) => x !== undefined);
    for (let i = 1; i < ids.length; i++) uf.union(ids[0], ids[i]);
  }
  const rootToUnit = new Map();
  const units = [];
  students.forEach((s, i) => {
    const root = uf.find(i);
    if (!rootToUnit.has(root)) {
      rootToUnit.set(root, units.length);
      units.push({ index: units.length, members: [], size: 0, males: 0, females: 0, fixedClass: -1, featMap: new Map() });
    }
    const u = units[rootToUnit.get(root)];
    u.members.push(s.studentId);
    u.size++;
    if (s.gender === 'M') u.males++; else if (s.gender === 'F') u.females++;
  });
  const unitOfStudent = new Map();
  units.forEach((u) => u.members.forEach((m) => unitOfStudent.set(m, u.index)));
  for (const f of instance.fixed) {
    const u = unitOfStudent.get(f.studentId);
    if (u !== undefined) units[u].fixedClass = cidx.get(f.classId);
  }
  // 특징
  const acad = academicOf(instance, students);
  const featureNames = [...FEATURE_BASE, ...(instance.currentClasses || []).map((c) => `from:${c}`)];
  const W = instance.balance.weights;
  const weightOf = (name) => (name.startsWith('from:') ? W.from || 0 : W[name] || 0);
  const fIndex = new Map(featureNames.map((n, i) => [n, i]));
  const add = (u, name, v) => { if (!v) return; const fi = fIndex.get(name); u.featMap.set(fi, (u.featMap.get(fi) || 0) + v); };
  for (const s of students) {
    const u = units[unitOfStudent.get(s.studentId)];
    const g = s.schoolLifeGrade;
    add(u, 'female', s.gender === 'F' ? 1 : 0);
    add(u, 'male', s.gender === 'M' ? 1 : 0);
    add(u, 'pos', g > 0 ? 1 : 0);
    add(u, 'neg', g < 0 ? 1 : 0);
    add(u, 'net', g);
    add(u, 'P', g > 0 ? g : 0);
    add(u, 'N', g < 0 ? -g : 0);
    if (g !== 0) add(u, (g > 0 ? 'g+' : 'g') + g, 1);
    if (acad) {
      const a = acad.get(s.studentId);
      if (a.ok) { add(u, 'acadDev', a.z); add(u, ['acadTop', 'acadMid', 'acadLow'][a.band], 1); }
      else add(u, 'acadMissing', 1);
    }
    add(u, `from:${s.currentClassId}`, 1);
  }
  // 가중치 0이거나 값이 전부 0인 특징은 제거
  const F0 = featureNames.length;
  const totals0 = new Float64Array(F0);
  const nonzero = new Uint8Array(F0);
  for (const u of units) for (const [fi, v] of u.featMap) { totals0[fi] += v; if (v) nonzero[fi] = 1; }
  const keep = [];
  for (let f = 0; f < F0; f++) if (weightOf(featureNames[f]) > 0 && nonzero[f]) keep.push(f);
  const remap = new Map(keep.map((f, i) => [f, i]));
  const feats = keep.map((f) => featureNames[f]);
  const weights = Float64Array.from(keep.map((f) => weightOf(featureNames[f])));
  const totals = Float64Array.from(keep.map((f) => totals0[f]));
  for (const u of units) {
    const fi = [], fv = [];
    for (const [f, v] of u.featMap) if (remap.has(f) && v) { fi.push(remap.get(f)); fv.push(v); }
    u.fi = Int32Array.from(fi);
    u.fv = Float64Array.from(fv);
    delete u.featMap;
  }
  const mids = classes.map((c) => (c.minSize + c.maxSize) / 2);
  const midSum = mids.reduce((a, b) => a + b, 0);
  const share = Float64Array.from(mids.map((m) => m / midSum));
  const F = feats.length;
  const targets = new Float64Array(F * k);
  for (let f = 0; f < F; f++) for (let c = 0; c < k; c++) targets[f * k + c] = totals[f] * share[c];

  // 필수 분리 (단위 수준). 그룹(클리크)은 그대로 보존(MILP 행 1개/반), 쌍은 간선.
  const sepGroups = [];
  const edgeSet = new Set();
  const sepEdges = [];
  const addEdge = (a, b) => {
    if (a === b) return;
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    sepEdges.push(a < b ? [a, b] : [b, a]);
  };
  for (const r of instance.relations) {
    if (r.type !== 'MUST_SEPARATE') continue;
    const us = [...new Set(r.members.map((m) => unitOfStudent.get(m)).filter((x) => x !== undefined))];
    if (us.length > 2) sepGroups.push(us);
    for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) addEdge(us[i], us[j]);
  }
  const groupEdgeKeys = new Set();
  for (const g of sepGroups) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
    const a = Math.min(g[i], g[j]), b = Math.max(g[i], g[j]);
    groupEdgeKeys.add(`${a},${b}`);
  }
  const pairEdges = sepEdges.filter(([a, b]) => !groupEdgeKeys.has(`${a},${b}`)); // 그룹에 포함되지 않은 쌍
  const sepAdj = units.map(() => []);
  for (const [a, b] of sepEdges) { sepAdj[a].push(b); sepAdj[b].push(a); }

  // 권장 관계 (단위 수준 쌍)
  const prefer = [];
  let softConst = 0;
  const B = instance.balance;
  for (const r of instance.relations) {
    if (r.type !== 'PREFER_SEPARATE' && r.type !== 'PREFER_TOGETHER') continue;
    const ms = r.members;
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
      const a = unitOfStudent.get(ms[i]), b = unitOfStudent.get(ms[j]);
      if (a === undefined || b === undefined) continue;
      const sep = r.type === 'PREFER_SEPARATE';
      const pen = sep ? B.preferSeparatePenalty : B.preferTogetherPenalty;
      if (!pen) continue;
      if (a === b) { if (sep) softConst += pen; continue; }
      prefer.push({ a, b, sep, pen, relationId: r.relationId });
    }
  }
  const preferAdj = units.map(() => []);
  prefer.forEach((p, i) => { preferAdj[p.a].push(i); preferAdj[p.b].push(i); });

  const gr = instance.genderRule?.mode === 'hard' ? instance.genderRule.perClass : null;
  return {
    instance, students, k, classes, cidx, units, unitOfStudent,
    feats, weights, totals, targets, share, F, lambda: B.lambdaSum,
    sepGroups, sepEdges, pairEdges, sepAdj, prefer, preferAdj, softConst,
    minSize: Int32Array.from(classes.map((c) => c.minSize)),
    maxSize: Int32Array.from(classes.map((c) => c.maxSize)),
    gender: gr ? { Mmin: gr.M?.min ?? 0, Mmax: gr.M?.max ?? 1e9, Fmin: gr.F?.min ?? 0, Fmax: gr.F?.max ?? 1e9 } : null,
  };
}

// 엔진 쪽 목적값 (단위 배정 → 점수)
export function evaluate(model, unitClass) {
  const { F, k, units, targets, weights, lambda } = model;
  const S = new Float64Array(F * k);
  for (const u of units) {
    const c = unitClass[u.index];
    for (let t = 0; t < u.fi.length; t++) S[u.fi[t] * k + c] += u.fv[t];
  }
  let obj = 0;
  for (let f = 0; f < F; f++) {
    let mx = 0, sm = 0;
    for (let c = 0; c < k; c++) {
      const d = Math.abs(S[f * k + c] - targets[f * k + c]);
      if (d > mx) mx = d;
      sm += d;
    }
    obj += weights[f] * (mx + lambda * sm);
  }
  let soft = model.softConst;
  for (const p of model.prefer) {
    const same = unitClass[p.a] === unitClass[p.b];
    if (p.sep ? same : !same) soft += p.pen;
  }
  return obj + soft;
}

// 엔진 쪽 필수 조건 자체 점검(검증기와 별개; 엔진이 내놓기 전 안전장치)
export function hardOk(model, unitClass) {
  const { k, units } = model;
  const size = new Int32Array(k), M = new Int32Array(k), Fm = new Int32Array(k);
  for (const u of units) {
    const c = unitClass[u.index];
    if (c < 0 || c >= k) return false;
    if (u.fixedClass >= 0 && u.fixedClass !== c) return false;
    size[c] += u.size; M[c] += u.males; Fm[c] += u.females;
  }
  for (let c = 0; c < k; c++) {
    if (size[c] < model.minSize[c] || size[c] > model.maxSize[c]) return false;
    if (model.gender && (M[c] < model.gender.Mmin || M[c] > model.gender.Mmax || Fm[c] < model.gender.Fmin || Fm[c] > model.gender.Fmax)) return false;
  }
  for (const [a, b] of model.sepEdges) if (unitClass[a] === unitClass[b]) return false;
  return true;
}

export function toStudentAssignment(model, unitClass) {
  const out = {};
  for (const u of model.units) for (const m of u.members) out[m] = model.classes[unitClass[u.index]].classId;
  return out;
}

// 서로 바꿔도 되는(대칭) 학급: 정원 범위 같고 고정 학생 없는 학급
export function interchangeableClasses(model) {
  const hasFixed = new Set(model.units.filter((u) => u.fixedClass >= 0).map((u) => u.fixedClass));
  const groups = new Map();
  model.classes.forEach((c, i) => {
    if (hasFixed.has(i)) return;
    const key = `${c.minSize}-${c.maxSize}-${model.share[i]}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  return [...groups.values()].filter((g) => g.length > 1);
}

// 시드 난수
export function rng(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
