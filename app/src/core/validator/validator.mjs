// 독립 검증기 — Gate 1 (poc/synthetic/validator.mjs 이관)
// - 최적화 엔진(core/engine)의 코드를 하나도 가져오지 않는다(import 금지 — 단위 시험이 import 문을 검사해 강제).
// - Gate 1 확장: academic.enabled === false(성적 미사용 모드, 05 §2.2) — 성적 특징·성적 누락 집계를 만들지 않고
//   perClass 의 acadMean/acadValid/acadMissing/bands 는 null(0이 아님). 입력 데이터와 배정표만으로 모든 조건을 다시 계산한다.
// - 결과는 두 부분으로 나눈다.
//     1) hard: 필수 조건 충족 여부(하나라도 위반이면 valid=false, 확정 불가)
//     2) balance: 균형 지표와 경고(필수 조건이 아니므로 valid에 영향 없음)
// - 배정표 형식: { studentId: classId } 객체 또는 [{ studentId, classId }] 목록(중복 배정 검출 가능).

const GRADES = [-4, -3, -2, -1, 0, 1, 2, 3];

function normalizeEntries(assignment) {
  if (Array.isArray(assignment)) return assignment.map((e) => (Array.isArray(e) ? { studentId: e[0], classId: e[1] } : e));
  return Object.entries(assignment).map(([studentId, classId]) => ({ studentId, classId }));
}

// ---------- 성적 기준 점수 (검증기 자체 구현) ----------
// 유효 성적: 응시 과목 수 >= minSubjects. 기준 점수 = 응시 과목 평균. 석차형(lower_better)은 부호를 뒤집어 "높을수록 우수"로 통일.
// 누락 학생은 0점/최하위로 처리하지 않고 "누락"으로 따로 센다.
export function academicEnabled(instance) {
  return !!instance.academic && instance.academic.enabled !== false;
}

export function computeAcademic(instance) {
  const cfg = instance.academic;
  const out = new Map();
  if (!academicEnabled(instance)) return { enabled: false, byStudent: out, validCount: null, mean: null, sd: null };
  const valid = [];
  for (const s of instance.students) {
    if (s.excluded) continue;
    const vals = cfg.subjects.map((k) => s.scores?.[k]).filter((v) => typeof v === 'number' && Number.isFinite(v));
    if (vals.length >= cfg.minSubjects && vals.length > 0) {
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const goodness = cfg.direction === 'lower_better' ? -mean : mean;
      out.set(s.studentId, { valid: true, raw: mean, goodness });
      valid.push(s.studentId);
    } else {
      out.set(s.studentId, { valid: false, raw: null, goodness: null });
    }
  }
  const V = valid.length;
  const mu = V ? valid.reduce((a, id) => a + out.get(id).goodness, 0) / V : 0;
  const sd = V ? Math.sqrt(valid.reduce((a, id) => a + (out.get(id).goodness - mu) ** 2, 0) / V) || 1 : 1;
  // 구간: 우수한 순으로 정렬(동점은 studentId 오름차순), 상위 1/3 = top
  const bands = instance.balance?.bands || 3;
  const sorted = valid.slice().sort((a, b) => out.get(b).goodness - out.get(a).goodness || (a < b ? -1 : a > b ? 1 : 0));
  sorted.forEach((id, r) => {
    const rec = out.get(id);
    rec.band = Math.floor((r * bands) / V); // 0=상, 1=중, 2=하
    rec.z = (rec.goodness - mu) / sd;
  });
  return { enabled: true, byStudent: out, validCount: V, mean: mu, sd };
}

// ---------- 필수 조건 검증 ----------
export function validateHard(instance, assignment) {
  const violations = [];
  const add = (code, message, detail = {}) => violations.push({ code, message, ...detail });
  const active = new Map();
  const excluded = new Set();
  for (const s of instance.students) {
    if (s.excluded) excluded.add(s.studentId);
    else active.set(s.studentId, s);
  }
  const classIds = new Set(instance.classes.map((c) => c.classId));
  const entries = normalizeEntries(assignment);
  const where = new Map();
  for (const { studentId, classId } of entries) {
    if (excluded.has(studentId)) { add('EXCLUDED_ASSIGNED', `제외(전출 등) 학생 ${studentId}가 배정됨`, { studentIds: [studentId] }); continue; }
    if (!active.has(studentId)) { add('UNKNOWN_STUDENT', `명단에 없는 학생 ${studentId}`, { studentIds: [studentId] }); continue; }
    if (!classIds.has(classId)) { add('UNKNOWN_CLASS', `존재하지 않는 학급 ${classId} (학생 ${studentId})`, { studentIds: [studentId], classId }); continue; }
    if (where.has(studentId)) {
      add('DUPLICATE_ASSIGNMENT', `학생 ${studentId} 중복 배정 (${where.get(studentId)}, ${classId})`, { studentIds: [studentId] });
      continue;
    }
    where.set(studentId, classId);
  }
  for (const id of active.keys()) if (!where.has(id)) add('MISSING_ASSIGNMENT', `학생 ${id} 미배정`, { studentIds: [id] });

  // 정원
  const size = new Map(instance.classes.map((c) => [c.classId, 0]));
  const genderCount = new Map(instance.classes.map((c) => [c.classId, { M: 0, F: 0 }]));
  for (const [sid, cid] of where) {
    size.set(cid, size.get(cid) + 1);
    const g = active.get(sid).gender;
    if (g === 'M' || g === 'F') genderCount.get(cid)[g]++;
  }
  for (const c of instance.classes) {
    const n = size.get(c.classId);
    if (n < c.minSize || n > c.maxSize) add('CAPACITY_VIOLATION', `${c.classId} 인원 ${n}명 (허용 ${c.minSize}~${c.maxSize})`, { classId: c.classId, count: n, min: c.minSize, max: c.maxSize });
  }
  // 성비 (필수로 설정된 경우만)
  if (instance.genderRule?.mode === 'hard') {
    for (const c of instance.classes) {
      for (const g of ['M', 'F']) {
        const rule = instance.genderRule.perClass?.[g];
        if (!rule) continue;
        const v = genderCount.get(c.classId)[g];
        if (v < rule.min || v > rule.max) add('GENDER_RULE_VIOLATION', `${c.classId} ${g === 'M' ? '남' : '여'} ${v}명 (허용 ${rule.min}~${rule.max})`, { classId: c.classId, gender: g, count: v, min: rule.min, max: rule.max });
      }
    }
  }
  // 관계
  for (const r of instance.relations) {
    const ms = r.members;
    if (r.type === 'MUST_SEPARATE') {
      // 쌍이든 그룹이든 "구성원 전원이 서로 다른 반" (쌍 관계는 그 두 명만 구속; A-B, B-C가 A-C를 뜻하지 않음)
      for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
        const a = where.get(ms[i]), b = where.get(ms[j]);
        if (a !== undefined && a === b) add('MUST_SEPARATE_VIOLATION', `필수 분리 ${r.relationId}: ${ms[i]}·${ms[j]} 같은 반(${a})`, { relationId: r.relationId, studentIds: [ms[i], ms[j]], classId: a });
      }
    } else if (r.type === 'MUST_TOGETHER') {
      const cls = new Set(ms.map((m) => where.get(m)).filter((x) => x !== undefined));
      if (cls.size > 1) add('MUST_TOGETHER_VIOLATION', `필수 동반 ${r.relationId}: ${ms.join('·')} 서로 다른 반(${[...cls].join(',')})`, { relationId: r.relationId, studentIds: ms.slice(), classIds: [...cls] });
    }
  }
  for (const f of instance.fixed) {
    const c = where.get(f.studentId);
    if (c !== undefined && c !== f.classId) add('FIXED_VIOLATION', `학급 고정 위반: ${f.studentId}는 ${f.classId} 고정인데 ${c} 배정`, { studentIds: [f.studentId], fixedClassId: f.classId, classId: c });
  }
  return { valid: violations.length === 0, violations, where, size };
}

// ---------- 균형 지표 ----------
function rangeOf(arr) { return arr.length ? Math.max(...arr) - Math.min(...arr) : 0; }

export function balanceReport(instance, assignment, opts = {}) {
  const hard = opts.hard || validateHard(instance, assignment);
  const where = hard.where;
  const acad = computeAcademic(instance);
  const studentById = new Map(instance.students.filter((s) => !s.excluded).map((s) => [s.studentId, s]));
  const total = studentById.size;
  const perClass = instance.classes.map((c) => ({
    classId: c.classId, size: 0, M: 0, F: 0,
    grade: Object.fromEntries(GRADES.map((g) => [g, 0])),
    pos: 0, neg: 0, P: 0, N: 0, net: 0,
    ...(acad.enabled
      ? { acadValid: 0, acadSumRaw: 0, acadSumZ: 0, acadMean: null, bands: [0, 0, 0], acadMissing: 0 }
      : { acadValid: null, acadSumRaw: null, acadSumZ: null, acadMean: null, bands: null, acadMissing: null }),
    from: Object.fromEntries((instance.currentClasses || []).map((x) => [x, 0])),
  }));
  const idx = new Map(instance.classes.map((c, i) => [c.classId, i]));
  for (const [sid, cid] of where) {
    const s = studentById.get(sid);
    const pc = perClass[idx.get(cid)];
    pc.size++;
    if (s.gender === 'M') pc.M++; else if (s.gender === 'F') pc.F++;
    const g = s.schoolLifeGrade;
    pc.grade[g]++;
    if (g > 0) { pc.pos++; pc.P += g; }
    if (g < 0) { pc.neg++; pc.N += -g; }
    pc.net += g;
    if (acad.enabled) {
      const a = acad.byStudent.get(sid);
      if (a.valid) { pc.acadValid++; pc.acadSumRaw += a.raw; pc.acadSumZ += a.z; pc.bands[a.band]++; }
      else pc.acadMissing++;
    }
    if (pc.from[s.currentClassId] !== undefined) pc.from[s.currentClassId]++;
  }
  if (acad.enabled) for (const pc of perClass) pc.acadMean = pc.acadValid ? pc.acadSumRaw / pc.acadValid : null; // 분모 = 유효 성적 인원

  // 정원 비례 기대값(실제 반 인원 기준)과 극단 편중 판정
  const totals = { M: 0, F: 0, size: 0, pos: 0, neg: 0, P: 0, N: 0, grade: Object.fromEntries(GRADES.map((g) => [g, 0])), missing: acad.enabled ? 0 : null };
  for (const pc of perClass) {
    totals.M += pc.M; totals.F += pc.F; totals.size += pc.size; totals.pos += pc.pos; totals.neg += pc.neg; totals.P += pc.P; totals.N += pc.N; if (acad.enabled) totals.missing += pc.acadMissing;
    for (const g of GRADES) totals.grade[g] += pc.grade[g];
  }
  const expectedOf = (tot, pc) => (total ? (tot * pc.size) / total : 0);
  // 바닥/천장 기준 초과: 비례 기대값 e에 대해 floor(e)~ceil(e) 밖이면 초과분
  const excessOf = (count, e) => Math.max(0, count - Math.ceil(e - 1e-9), Math.floor(e + 1e-9) - count);

  const warnings = [];
  const summary = {
    sizeRange: rangeOf(perClass.map((p) => p.size)),
    maleRange: rangeOf(perClass.map((p) => p.M)),
    femaleRange: rangeOf(perClass.map((p) => p.F)),
    posRange: rangeOf(perClass.map((p) => p.pos)),
    negRange: rangeOf(perClass.map((p) => p.neg)),
    PRange: rangeOf(perClass.map((p) => p.P)),
    NRange: rangeOf(perClass.map((p) => p.N)),
    netRange: rangeOf(perClass.map((p) => p.net)), // 참고용(최적화·판정 기준 아님)
    gradeRange: Object.fromEntries(GRADES.map((g) => [g, rangeOf(perClass.map((p) => p.grade[g]))])),
    gradeExcess: Object.fromEntries(GRADES.map((g) => [g, Math.max(0, ...perClass.map((p) => excessOf(p.grade[g], expectedOf(totals.grade[g], p))))])),
    acadMeanRange: !acad.enabled ? null : (() => { const m = perClass.map((p) => p.acadMean).filter((x) => x != null); return m.length ? +(Math.max(...m) - Math.min(...m)).toFixed(3) : null; })(),
    acadBandRange: acad.enabled ? [0, 1, 2].map((b) => rangeOf(perClass.map((p) => p.bands[b]))) : null,
    acadMissingRange: acad.enabled ? rangeOf(perClass.map((p) => p.acadMissing)) : null,
    acadValidTotal: acad.validCount,
    fromMaxRange: Math.max(0, ...(instance.currentClasses || []).map((cc) => rangeOf(perClass.map((p) => p.from[cc])))),
  };
  // 극단(+3, -3, -4) 편중: 바닥/천장 기대값 밖
  for (const g of [3, -3, -4]) {
    perClass.forEach((p) => {
      const ex = excessOf(p.grade[g], expectedOf(totals.grade[g], p));
      if (ex > 0) warnings.push({ code: 'EXTREME_CONCENTRATION', grade: g, classId: p.classId, count: p.grade[g], expected: +expectedOf(totals.grade[g], p).toFixed(2), message: `${p.classId}: ${g > 0 ? '+' : ''}${g} 학생 ${p.grade[g]}명 (비례 기대 ${expectedOf(totals.grade[g], p).toFixed(2)}명) — 극단 등급 편중` });
    });
  }
  for (const [key, label] of [['pos', '양의 학생 수'], ['neg', '음의 학생 수']]) {
    perClass.forEach((p) => {
      const ex = excessOf(p[key], expectedOf(totals[key], p));
      if (ex > 1) warnings.push({ code: 'POS_NEG_COUNT_IMBALANCE', key, classId: p.classId, count: p[key], expected: +expectedOf(totals[key], p).toFixed(2), message: `${p.classId}: ${label} ${p[key]}명 (비례 기대 ${expectedOf(totals[key], p).toFixed(2)}) — 편차 2명 이상` });
    });
  }
  // 순합(P-N)은 고른데 실제 구성은 다른 경우를 명시적으로 표시
  const nonNetImbalance = summary.PRange > 2 || summary.NRange > 2 || summary.gradeExcess[3] > 0 || summary.gradeExcess[-3] > 0 || summary.gradeExcess[-4] > 0 || summary.posRange > 2 || summary.negRange > 2;
  if (summary.netRange <= 1 && nonNetImbalance) warnings.push({ code: 'NET_SUM_MASKS_IMBALANCE', message: `반별 P-N 순합 차이는 ${summary.netRange}로 고르지만, P 범위 ${summary.PRange}·N 범위 ${summary.NRange}·양/음 학생 수 범위 ${summary.posRange}/${summary.negRange}로 실제 구성은 불균형` });

  // 권장 관계 충족
  const soft = { preferSeparate: { total: 0, satisfied: 0 }, preferTogether: { total: 0, satisfied: 0 } };
  for (const r of instance.relations) {
    if (r.type !== 'PREFER_SEPARATE' && r.type !== 'PREFER_TOGETHER') continue;
    const ms = r.members;
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
      const a = where.get(ms[i]), b = where.get(ms[j]);
      if (a === undefined || b === undefined) continue;
      if (r.type === 'PREFER_SEPARATE') { soft.preferSeparate.total++; if (a !== b) soft.preferSeparate.satisfied++; }
      else { soft.preferTogether.total++; if (a === b) soft.preferTogether.satisfied++; }
    }
  }
  return { perClass, totals, summary, warnings, soft, academic: { enabled: acad.enabled, validCount: acad.validCount, mean: acad.mean, sd: acad.sd } };
}

// ---------- 균형 점수 (가중치 데이터 instance.balance 기반, 검증기 자체 구현) ----------
// 특징값 f, 반 c: dev = 반 합계 - 목표, 목표 = 전체 합계 × 명목 정원 비율(명목 정원 = (min+max)/2 비례)
// 점수 = Σ_f w_f × (max_c |dev| + lambda × Σ_c |dev|) + 권장 분리/동반 미충족 쌍 × 벌점
export function balanceScore(instance, assignment) {
  const cfg = instance.balance;
  const { where } = validateHard(instance, assignment);
  const acad = computeAcademic(instance);
  const cls = instance.classes;
  const k = cls.length;
  const idx = new Map(cls.map((c, i) => [c.classId, i]));
  const mids = cls.map((c) => (c.minSize + c.maxSize) / 2);
  const midSum = mids.reduce((a, b) => a + b, 0);
  const share = mids.map((m) => m / midSum);
  const featureSums = new Map(); // name -> Float64Array(k)
  const totals = new Map();
  const bump = (name, ci, v) => {
    if (!v) return;
    if (!featureSums.has(name)) { featureSums.set(name, new Float64Array(k)); totals.set(name, 0); }
    if (ci !== null) featureSums.get(name)[ci] += v;
    totals.set(name, totals.get(name) + v);
  };
  for (const s of instance.students) {
    if (s.excluded) continue;
    const cid = where.get(s.studentId);
    const ci = cid === undefined ? null : idx.get(cid);
    const g = s.schoolLifeGrade;
    bump('female', ci, s.gender === 'F' ? 1 : 0);
    bump('male', ci, s.gender === 'M' ? 1 : 0);
    bump('pos', ci, g > 0 ? 1 : 0);
    bump('neg', ci, g < 0 ? 1 : 0);
    bump('net', ci, g);
    bump('P', ci, Math.max(g, 0));
    bump('N', ci, Math.max(-g, 0));
    if (g !== 0) bump(`g${g > 0 ? '+' : ''}${g}`, ci, 1);
    if (acad.enabled) { // 성적 미사용이면 성적 특징 5종을 아예 만들지 않음(가중치 0이 아니라 특징 없음)
      const a = acad.byStudent.get(s.studentId);
      if (a.valid) {
        bump('acadDev', ci, a.z);
        bump(['acadTop', 'acadMid', 'acadLow'][a.band], ci, 1);
      } else bump('acadMissing', ci, 1);
    }
    bump(`from:${s.currentClassId}`, ci, 1);
  }
  let score = 0;
  const parts = {};
  for (const [name, sums] of featureSums) {
    const w = name.startsWith('from:') ? cfg.weights.from : cfg.weights[name];
    if (!w) continue;
    const tot = totals.get(name);
    let mx = 0, sm = 0;
    for (let c = 0; c < k; c++) {
      const d = Math.abs(sums[c] - tot * share[c]);
      if (d > mx) mx = d;
      sm += d;
    }
    const term = w * (mx + cfg.lambdaSum * sm);
    parts[name] = term;
    score += term;
  }
  let softPenalty = 0;
  for (const r of instance.relations) {
    if (r.type !== 'PREFER_SEPARATE' && r.type !== 'PREFER_TOGETHER') continue;
    const ms = r.members;
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
      const a = where.get(ms[i]), b = where.get(ms[j]);
      if (r.type === 'PREFER_SEPARATE' && a === b) softPenalty += cfg.preferSeparatePenalty;
      if (r.type === 'PREFER_TOGETHER' && a !== b) softPenalty += cfg.preferTogetherPenalty;
    }
  }
  parts.soft = softPenalty;
  score += softPenalty;
  return { score, parts };
}

// ---------- 동형(학급 번호만 바뀐 같은 해) 판별 ----------
export function canonicalPartition(assignment) {
  const groups = new Map();
  for (const { studentId, classId } of normalizeEntries(assignment)) {
    if (!groups.has(classId)) groups.set(classId, []);
    groups.get(classId).push(studentId);
  }
  const sets = [...groups.values()].map((g) => g.slice().sort());
  sets.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify(sets);
}

export function isIsomorphic(a, b) {
  return canonicalPartition(a) === canonicalPartition(b);
}

// 최소 이동 학생 수: 학급 대응(순열)을 최적으로 맞춘 뒤 다른 반에 있는 학생 수 (헝가리안 알고리즘, 최대 겹침)
export function partitionDistance(a, b) {
  const ea = normalizeEntries(a), eb = new Map(normalizeEntries(b).map((e) => [e.studentId, e.classId]));
  const la = [...new Set(ea.map((e) => e.classId))].sort();
  const lb = [...new Set([...eb.values()])].sort();
  const n = Math.max(la.length, lb.length);
  const ia = new Map(la.map((x, i) => [x, i])), ib = new Map(lb.map((x, i) => [x, i]));
  const overlap = Array.from({ length: n }, () => new Array(n).fill(0));
  let total = 0;
  for (const { studentId, classId } of ea) {
    const cb = eb.get(studentId);
    total++;
    if (cb === undefined) continue;
    overlap[ia.get(classId)][ib.get(cb)]++;
  }
  const maxOverlap = hungarianMax(overlap);
  return total - maxOverlap;
}

function hungarianMax(w) {
  // 최대 가중 완전 매칭 (n ≤ 수십). 비용 = max - w 로 최소화.
  const n = w.length;
  let mx = 0;
  for (const row of w) for (const v of row) if (v > mx) mx = v;
  const cost = w.map((row) => row.map((v) => mx - v));
  const INF = 1e18;
  const u = new Array(n + 1).fill(0), v = new Array(n + 1).fill(0), p = new Array(n + 1).fill(0), way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(INF), used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = INF, j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  let sum = 0;
  for (let j = 1; j <= n; j++) if (p[j]) sum += w[p[j] - 1][j - 1];
  return sum;
}

// 후보 목록 진단: 동형 쌍, 최소 거리
export function candidateDiversity(assignments) {
  const pairs = [];
  let isomorphicPairs = 0, minDistance = null;
  for (let i = 0; i < assignments.length; i++) for (let j = i + 1; j < assignments.length; j++) {
    const iso = isIsomorphic(assignments[i], assignments[j]);
    const d = partitionDistance(assignments[i], assignments[j]);
    if (iso) isomorphicPairs++;
    minDistance = minDistance === null ? d : Math.min(minDistance, d);
    pairs.push({ i, j, isomorphic: iso, distance: d });
  }
  return { count: assignments.length, isomorphicPairs, minDistance, pairs };
}

// ---------- 입력 준비 상태(원클릭 전) ----------
// 미검토 0과 확인된 0을 구분: gradeReviewed=false 학생이 있으면 준비 미완료.
export function inputReadiness(instance) {
  const unreviewed = instance.students.filter((s) => !s.excluded && !s.gradeReviewed).map((s) => s.studentId);
  const badGrade = instance.students.filter((s) => !s.excluded && !GRADES.includes(s.schoolLifeGrade)).map((s) => s.studentId);
  return { ready: unreviewed.length === 0 && badGrade.length === 0, unreviewed, badGrade };
}

// ---------- 전체 검증 ----------
export function validate(instance, assignment) {
  const t0 = performance.now();
  const hard = validateHard(instance, assignment);
  const balance = balanceReport(instance, assignment, { hard });
  const score = balanceScore(instance, assignment);
  return {
    valid: hard.valid,
    violations: hard.violations,
    balance,
    score: score.score,
    scoreParts: score.parts,
    ms: performance.now() - t0,
  };
}
