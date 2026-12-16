// R3 검수용 공통 도구(R1 사본을 새 정의로 고침) — 합성 자료 생성기와 독립 전수 계산(엔진·검증기 코드를 쓰지 않는다).
// 직접 실행하지 않는다. r3_*.mjs 스크립트가 가져다 쓴다.

export function rng(seed) {
  let a = (seed * 2654435761) >>> 0 || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  next.pick = arr => arr[Math.floor(next() * arr.length)];
  next.shuffle = arr => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };
  return next;
}

export const BALANCE = {
  weights: { male: 3, pos: 4, neg: 4, P: 2, N: 2, 'g+3': 3, 'g-3': 3, 'g+2': 2, 'g-2': 2, 'g+1': 1, 'g-1': 1, acadDev: 2, acadTop: 1, acadMid: 1, acadLow: 1, acadMissing: 2, from: 0.5 },
  lambdaSum: 0.25, preferSeparatePenalty: 3, preferTogetherPenalty: 3, bands: 3,
};

// 10~12명·2~3반 무작위 소규모 학년. opts 로 크기를 바꿀 수 있다.
export function generate(seed, opts = {}) {
  const R = rng(seed);
  const k = opts.k ?? (R() < 0.8 ? 3 : 2);
  const n = opts.n ?? R.int(10, 12);
  const acadOn = opts.acad ?? R() < 0.75;
  const students = [];
  for (let i = 0; i < n; i++) {
    const r = R();
    const grade = r < 0.15 ? -3 : r < 0.3 ? R.pick([-2, -1]) : r < 0.45 ? R.pick([1, 2, 3]) : 0;
    students.push({ studentId: 'S' + i, name: '가상' + i, gender: R() < 0.5 ? 'M' : 'F', gradeReviewed: true,
      schoolLifeGrade: grade, scores: {} });
  }
  if (acadOn) {
    const ranks = R.shuffle(Array.from({ length: n }, (_, i) => i + 1));
    students.forEach((s, i) => { if (R() >= 0.15) s.scores.rank = ranks[i]; });
  }
  // 기초 배정 — 반 크기는 거의 같게(가끔 ±1)
  const sizes = Array.from({ length: k }, (_, c) => Math.floor(n / k) + (c < n % k ? 1 : 0));
  if (R() < 0.2 && sizes[0] > 2) { sizes[0]--; sizes[k - 1]++; }
  const order = R.shuffle(students.map(s => s.studentId));
  const base = {};
  let p = 0;
  sizes.forEach((sz, c) => { for (let j = 0; j < sz; j++) base[order[p++]] = 'N' + (c + 1); });
  // [개정 1] 보정 방식의 정원은 기초 인원 ± 2. 다른 폭도 가끔 섞어 엔진이 정원을 그대로 읽는지 본다.
  const width = opts.width ?? R.pick([2, 2, 2, 1, 0]);
  const classes = sizes.map((sz, c) => ({ classId: 'N' + (c + 1), minSize: Math.max(0, sz - width), maxSize: sz + width }));
  if (R() < 0.12 && k >= 2) { // 기초 배정이 정원을 어기게(합계는 유지)
    classes[0].maxSize = Math.max(classes[0].minSize, sizes[0] - 1); classes[0].minSize = Math.min(classes[0].minSize, classes[0].maxSize);
    classes[1].maxSize = sizes[1] + 1;
  }
  const byClass = c => students.filter(s => base[s.studentId] === 'N' + (c + 1)).map(s => s.studentId);
  const relations = [];
  const rel = (type, members, extra = {}) => relations.push({ relationId: 'R' + relations.length, type, members, ...extra });
  const two = (same) => {
    if (same) { const c = R.int(0, k - 1), ids = byClass(c); if (ids.length >= 2) { R.shuffle(ids); return ids.slice(0, 2); } }
    const ids = R.shuffle(students.map(s => s.studentId)); return ids.slice(0, 2);
  };
  for (let i = R.int(0, 3); i > 0; i--) rel('MUST_SEPARATE', two(R() < 0.6));
  if (R() < 0.2) rel('MUST_SEPARATE', R.shuffle(students.map(s => s.studentId)).slice(0, Math.min(3, k)), { groupKind: 'clique' });
  for (let i = R.int(0, 2); i > 0; i--) {
    const ids = R() < 0.5 ? two(false) : R.shuffle(students.map(s => s.studentId)).slice(0, R.int(2, 3));
    rel('MUST_TOGETHER', ids);
  }
  for (let i = R.int(0, 3); i > 0; i--) rel(R() < 0.5 ? 'PREFER_SEPARATE' : 'PREFER_TOGETHER', two(R() < 0.5));
  const fixed = [];
  for (let i = R.int(0, 2); i > 0; i--) {
    const s = R.pick(students).studentId;
    if (!fixed.some(f => f.studentId === s)) fixed.push({ studentId: s, classId: 'N' + R.int(1, k) });
  }
  let genderRule = null;
  if (R() < 0.15) {
    const males = students.filter(s => s.gender === 'M').length;
    const lo = Math.floor(males / k), hi = Math.ceil(males / k);
    genderRule = { mode: 'hard', perClass: { M: { min: Math.max(0, lo - (R() < 0.5 ? 0 : 1)), max: hi } } };
  }
  // 제외 학생(기초 배정에는 없음)
  for (let i = R() < 0.3 ? R.int(1, 2) : 0; i > 0; i--) {
    students.push({ studentId: 'X' + i, name: '제외' + i, gender: R() < 0.5 ? 'M' : 'F', gradeReviewed: true,
      schoolLifeGrade: -3, scores: acadOn ? { rank: 1 } : {}, excluded: true });
  }
  const instance = { synthetic: true, students, classes, relations, fixed, genderRule, balance: BALANCE,
    academic: acadOn ? { enabled: true, direction: R() < 0.2 ? 'higher_better' : 'lower_better', subjects: ['rank'], minSubjects: 1 } : { enabled: false } };
  const criteria = { sizeTolerance: R.pick([0, 0, 1, 2]), genderTolerance: R.pick([0, 1, 2]), softMoveBudget: 0 };
  const at = R();
  if (acadOn) {
    if (at < 0.25) { /* 자동 기본값 */ } else criteria.academicTolerance = R.pick([0, 0.25, 0.5, 1 / 3, 2 / 3, 1, 1.5, 2, 3, 100]);
    if (R() < 0.12) criteria.limitAcademic = false; // [개정 1] 해제는 이것으로만
  }
  return { instance, baseAssignment: base, criteria };
}

// ---------- 독립 계산 ----------
export function independentDefaults(instance) {
  const act = instance.students.filter(s => !s.excluded);
  if (instance.academic?.enabled === false || !instance.academic) return { academicTolerance: null };
  const v = act.map(s => s.scores?.rank).filter(x => Number.isFinite(x));
  const mu = v.reduce((a, b) => a + b, 0) / (v.length || 1);
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mu) ** 2, 0) / (v.length || 1));
  return { academicTolerance: Math.round(sd * 5) / 100, softMoveBudget: 2 * Math.ceil(act.length / 70) };
}

// 배정(학생ID→반ID)의 반별 통계와 문제 목록을 직접 계산한다.
export function stats(instance, x) {
  const act = instance.students.filter(s => !s.excluded);
  const acad = instance.academic && instance.academic.enabled !== false;
  const rows = new Map(instance.classes.map(c => [c.classId, { size: 0, M: 0, F: 0, sum: 0, valid: 0, ex: 0, neg: 0 }]));
  for (const s of act) {
    const r = rows.get(x[s.studentId]);
    r.size++; if (s.gender === 'M') r.M++; else if (s.gender === 'F') r.F++;
    if (acad && Number.isFinite(s.scores?.rank)) { r.sum += s.scores.rank; r.valid++; }
    if (s.schoolLifeGrade === -3) r.ex++;
    if (s.schoolLifeGrade < 0) r.neg++;
  }
  for (const r of rows.values()) r.mean = acad && r.valid ? r.sum / r.valid : null;
  return rows;
}

export function problemSet(instance, x) {
  const act = instance.students.filter(s => !s.excluded), n = act.length;
  const rows = stats(instance, x), out = new Set();
  let TE = 0, TN = 0;
  for (const r of rows.values()) { TE += r.ex; TN += r.neg; }
  for (const [cid, r] of rows) {
    // [D-017] 고르게 나눴을 때보다 "많은" 반만: -3은 n·t − T·s ≥ n, 음수 등급은 ≥ 2n (정수 계산)
    for (const [key, t, T, k] of [['extreme', r.ex, TE, 1], ['neg', r.neg, TN, 2]]) {
      if (n && n * t - T * r.size >= k * n) out.add(key + ':' + cid);
    }
  }
  for (const r of instance.relations) {
    if (r.type !== 'PREFER_SEPARATE' && r.type !== 'PREFER_TOGETHER') continue;
    for (let i = 0; i < r.members.length; i++) for (let j = i + 1; j < r.members.length; j++) {
      const same = x[r.members[i]] === x[r.members[j]];
      if (same === (r.type === 'PREFER_SEPARATE')) out.add('pair:' + r.relationId + ':' + r.members[i] + ':' + r.members[j]);
    }
  }
  return out;
}

export function hardOkIndep(instance, x) {
  for (const f of instance.fixed) if (x[f.studentId] !== f.classId) return false;
  for (const r of instance.relations) {
    const cls = r.members.map(id => x[id]);
    if (r.type === 'MUST_SEPARATE' && new Set(cls).size < cls.length) return false;
    if (r.type === 'MUST_TOGETHER' && new Set(cls).size > 1) return false;
  }
  const rows = stats(instance, x);
  for (const c of instance.classes) {
    const r = rows.get(c.classId);
    if (r.size < c.minSize || r.size > c.maxSize) return false;
    const gr = instance.genderRule?.mode === 'hard' ? instance.genderRule.perClass : null;
    if (gr) for (const g of ['M', 'F']) if (gr[g] && (r[g] < gr[g].min || r[g] > gr[g].max)) return false;
  }
  return true;
}

export function criteriaOkIndep(instance, base, x, cr) {
  const b = stats(instance, base), a = stats(instance, x);
  for (const c of instance.classes) {
    const p = b.get(c.classId), q = a.get(c.classId);
    // [D-016] 실제 남녀 수 허용 폭 = max(genderTolerance, sizeTolerance)
    const gTol = Math.max(cr.genderTolerance, cr.sizeTolerance);
    if (Math.abs(q.size - p.size) > cr.sizeTolerance) return false;
    if (Math.abs(q.M - p.M) > gTol || Math.abs(q.F - p.F) > gTol) return false;
    // [개정 1] 해제는 limitAcademic:false 로만
    if (cr.limitAcademic !== false && cr.academicTolerance != null && p.mean != null && (q.mean == null || Math.abs(q.mean - p.mean) > cr.academicTolerance + 1e-9)) return false;
  }
  return true;
}

export function movedOf(instance, base, x) {
  return instance.students.filter(s => !s.excluded && base[s.studentId] !== x[s.studentId]).length;
}

export function createdOf(instance, base, x) {
  const old = problemSet(instance, base);
  return [...problemSet(instance, x)].filter(p => !old.has(p)).length;
}

export function driftOf(instance, base, x) {
  const b = stats(instance, base), a = stats(instance, x);
  let d = 0;
  for (const c of instance.classes) {
    const p = b.get(c.classId), q = a.get(c.classId);
    for (const k of ['M', 'F', 'size']) d += Math.abs(q[k] - p[k]);
    d += academicDriftClass(p, q);
  }
  return d;
}

// [개정 2] 반마다 |새 성적 합 − 기초 평균 × 새 유효 학생 수| (기초 유효 성적이 없던 반은 0)
export function academicDriftClass(p, q) {
  return p.mean == null ? 0 : Math.abs(q.sum - p.mean * q.valid);
}
export function academicDriftOf(instance, base, x) {
  const b = stats(instance, base), a = stats(instance, x);
  return instance.classes.reduce((s, c) => s + academicDriftClass(b.get(c.classId), a.get(c.classId)), 0);
}

// 모든 배정을 돈다(필수 조건·정원 상한으로만 가지치기). visit(x) 가 true 를 돌려주면 멈춘다.
export function enumerateAll(instance, visit, { capOf = null } = {}) {
  const act = instance.students.filter(s => !s.excluded).map(s => s.studentId);
  const ids = instance.classes.map(c => c.classId);
  const fixedOf = new Map(instance.fixed.map(f => [f.studentId, f.classId]));
  const sep = new Map(act.map(id => [id, []])), tog = new Map(act.map(id => [id, []]));
  for (const r of instance.relations) for (const a of r.members) for (const b of r.members) if (a !== b && sep.has(a) && sep.has(b)) {
    if (r.type === 'MUST_SEPARATE') sep.get(a).push(b);
    if (r.type === 'MUST_TOGETHER') tog.get(a).push(b);
  }
  const cap = new Map(instance.classes.map(c => [c.classId, capOf ? capOf(c) : c.maxSize]));
  const size = new Map(ids.map(c => [c, 0]));
  const x = {};
  let stop = false;
  function dfs(i) {
    if (stop) return;
    if (i === act.length) { if (visit(x)) stop = true; return; }
    const id = act[i];
    for (const c of fixedOf.has(id) ? [fixedOf.get(id)] : ids) {
      if (size.get(c) >= cap.get(c)) continue;
      if (sep.get(id).some(o => x[o] === c)) continue;
      if (tog.get(id).some(o => x[o] !== undefined && x[o] !== c)) continue;
      x[id] = c; size.set(c, size.get(c) + 1);
      dfs(i + 1);
      size.set(c, size.get(c) - 1); delete x[id];
      if (stop) return;
    }
  }
  dfs(0);
}

// 전수 기준값: 상태, 최소 이동 수, 최소 이동 해들 중 최소 새 문제 수와 최소 변화량.
export function brute(data, cr) {
  const { instance, baseAssignment: base } = data;
  let min = Infinity, created = Infinity, drift = Infinity, solutions = 0;
  const minSol = [];
  enumerateAll(instance, x => {
    if (!hardOkIndep(instance, x) || !criteriaOkIndep(instance, base, x, cr)) return false;
    const mv = movedOf(instance, base, x);
    if (mv > min) return false;
    const cv = createdOf(instance, base, x), dv = driftOf(instance, base, x);
    if (mv < min) { min = mv; created = Infinity; drift = Infinity; minSol.length = 0; }
    solutions++;
    minSol.push({ ...x });
    if (cv < created) { created = cv; drift = dv; } else if (cv === created && dv < drift) drift = dv;
    return false;
  });
  if (min < Infinity) return { status: min ? 'REPAIRED' : 'NO_CHANGE_NEEDED', min, created, drift, minSol };
  let feasible = false;
  enumerateAll(instance, x => (feasible = hardOkIndep(instance, x)));
  return { status: feasible ? 'BLOCKED_BY_CRITERIA' : 'INFEASIBLE', min: null };
}

export function resolvedCriteria(data) {
  const d = independentDefaults(data.instance);
  const c = { sizeTolerance: 0, genderTolerance: 0, limitAcademic: true, ...data.criteria };
  if (c.academicTolerance == null) c.academicTolerance = d.academicTolerance; // null = 자동값(해제 아님)
  if (data.instance.academic?.enabled === false) { c.academicTolerance = null; c.limitAcademic = false; }
  return c;
}

// 필수 조건만(보정 기준 없이) 가능한가
export function hardFeasible(instance) {
  let ok = false;
  enumerateAll(instance, x => (ok = hardOkIndep(instance, x)));
  return ok;
}
