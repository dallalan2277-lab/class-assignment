// 사전 점검(Pre-flight): 솔버를 돌리기 전에 명백한 충돌과 준비 미완료를 원인 목록과 함께 즉시 진단한다.
// 상태: OK | NOT_READY(입력 미완료: 미검토 등) | INFEASIBLE(수학적으로 명백히 불가능)
// 필수 조건을 완화하거나 자동으로 고치지 않는다. 원인만 보고한다.
import { UnionFind, activeStudents } from './model.mjs';

export function preflight(instance, { requireReviewed = true } = {}) {
  const t0 = performance.now();
  const issues = [];
  const err = (code, message, detail = {}) => issues.push({ severity: 'error', code, message, ...detail });
  const block = (code, message, detail = {}) => issues.push({ severity: 'not_ready', code, message, ...detail });
  const students = activeStudents(instance);
  const n = students.length;
  const sidx = new Map(students.map((s, i) => [s.studentId, i]));
  const classes = instance.classes;
  const k = classes.length;
  const cidx = new Map(classes.map((c, i) => [c.classId, i]));

  // 0) 입력 준비 상태
  const unreviewed = students.filter((s) => !s.gradeReviewed).map((s) => s.studentId);
  if (requireReviewed && unreviewed.length) block('UNREVIEWED_GRADES', `종합 등급 미검토 학생 ${unreviewed.length}명 (미검토 0을 확정 0으로 처리하지 않음)`, { studentIds: unreviewed });
  const badGrade = students.filter((s) => ![-4, -3, -2, -1, 0, 1, 2, 3].includes(s.schoolLifeGrade)).map((s) => s.studentId);
  if (badGrade.length) err('INVALID_GRADE', `허용되지 않은 등급 값 ${badGrade.length}명`, { studentIds: badGrade });

  // 1) 참조 오류
  for (const r of instance.relations) {
    const missing = r.members.filter((m) => !sidx.has(m));
    if (missing.length) err('INVALID_REFERENCE', `관계 ${r.relationId}: 명단에 없는 학생 ${missing.join(',')}`, { reason: 'RELATION_STUDENT', relationId: r.relationId, studentIds: missing, memberIds: r.members.filter((m) => sidx.has(m)) });
    if (new Set(r.members).size !== r.members.length) err('SELF_RELATION', `관계 ${r.relationId}: 같은 학생이 중복(자기 자신과의 관계)`, { relationId: r.relationId, studentIds: [...new Set(r.members)].filter((m) => sidx.has(m)) });
  }
  const fixedOf = new Map();
  for (const f of instance.fixed) {
    if (!sidx.has(f.studentId)) err('INVALID_REFERENCE', `학급 고정: 명단에 없는 학생 ${f.studentId}`, { reason: 'FIXED_STUDENT', studentIds: [f.studentId] });
    if (!cidx.has(f.classId)) err('INVALID_REFERENCE', `학급 고정: 없는 학급 ${f.classId}`, { reason: 'FIXED_CLASS', studentIds: [f.studentId] });
    if (fixedOf.has(f.studentId) && fixedOf.get(f.studentId) !== f.classId) err('FIXED_CONFLICT', `${f.studentId}가 ${fixedOf.get(f.studentId)}와 ${f.classId}에 동시에 고정`, { reason: 'DOUBLE_FIXED', studentIds: [f.studentId], classIds: [fixedOf.get(f.studentId), f.classId] });
    fixedOf.set(f.studentId, f.classId);
  }
  if (issues.some((i) => i.severity === 'error')) return finish();

  // 2) 정원 합계
  for (const c of classes) if (c.minSize > c.maxSize) err('CAPACITY_MISMATCH', `${c.classId} 최소 인원(${c.minSize}) > 최대 인원(${c.maxSize})`, { reason: 'MIN_OVER_MAX', classId: c.classId, min: c.minSize, max: c.maxSize });
  const sumMin = classes.reduce((a, c) => a + c.minSize, 0), sumMax = classes.reduce((a, c) => a + c.maxSize, 0);
  if (n < sumMin || n > sumMax) err('CAPACITY_MISMATCH', `학생 ${n}명이 정원 합계 범위(${sumMin}~${sumMax}명)를 벗어남`, { reason: 'TOTAL', students: n, sumMin, sumMax });

  // 3) 필수 동반 묶음과 그 안의 필수 분리
  const uf = new UnionFind(n);
  for (const r of instance.relations) if (r.type === 'MUST_TOGETHER') {
    const ids = r.members.map((m) => sidx.get(m));
    for (let i = 1; i < ids.length; i++) uf.union(ids[0], ids[i]);
  }
  const comp = new Map();
  students.forEach((s, i) => { const r = uf.find(i); if (!comp.has(r)) comp.set(r, []); comp.get(r).push(s.studentId); });
  const compOf = (sid) => uf.find(sidx.get(sid));
  for (const r of instance.relations) if (r.type === 'MUST_SEPARATE') {
    const ms = r.members;
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
      if (compOf(ms[i]) === compOf(ms[j])) err('TOGETHER_SEPARATE_CONFLICT', `필수 분리 ${r.relationId}(${ms[i]}·${ms[j]})가 같은 필수 동반 묶음(${comp.get(compOf(ms[i])).join('·')}) 안에 있음`, { relationId: r.relationId, pair: [ms[i], ms[j]], studentIds: comp.get(compOf(ms[i])) });
    }
  }
  // 4) 고정 충돌: 같은 동반 묶음이 서로 다른 반에 고정 / 분리 관계 둘이 같은 반에 고정 / 고정 인원이 정원 초과
  const compFixed = new Map();
  for (const [sid, cid] of fixedOf) {
    const r = compOf(sid);
    if (compFixed.has(r) && compFixed.get(r).classId !== cid) err('FIXED_CONFLICT', `필수 동반 묶음(${comp.get(r).join('·')})이 ${compFixed.get(r).classId}(${compFixed.get(r).studentId})와 ${cid}(${sid})에 서로 다르게 고정`, { reason: 'BUNDLE_SPLIT', studentIds: comp.get(r), classIds: [compFixed.get(r).classId, cid], fixedStudentIds: [compFixed.get(r).studentId, sid] });
    else compFixed.set(r, { classId: cid, studentId: sid });
  }
  for (const r of instance.relations) if (r.type === 'MUST_SEPARATE') {
    const ms = r.members;
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
      const a = compFixed.get(compOf(ms[i])), b = compFixed.get(compOf(ms[j]));
      if (a && b && a.classId === b.classId && compOf(ms[i]) !== compOf(ms[j])) err('FIXED_CONFLICT', `필수 분리 ${r.relationId}(${ms[i]}·${ms[j]})인데 둘 다 ${a.classId}에 고정`, { reason: 'SEPARATE_SAME_CLASS', relationId: r.relationId, studentIds: [ms[i], ms[j]], classId: a.classId });
    }
  }
  const fixedLoad = new Map();
  for (const [r, f] of compFixed) fixedLoad.set(f.classId, (fixedLoad.get(f.classId) || 0) + comp.get(r).length);
  for (const [cid, load] of fixedLoad) {
    const c = classes[cidx.get(cid)];
    if (load > c.maxSize) err('FIXED_OVER_CAPACITY', `${cid}에 고정된 인원 ${load}명이 최대 ${c.maxSize}명 초과`, { classId: cid, count: load, max: c.maxSize });
  }
  // 5) 동반 묶음이 어느 반에도 못 들어갈 만큼 큼
  const maxCap = Math.max(...classes.map((c) => c.maxSize));
  for (const [r, members] of comp) {
    const lim = compFixed.has(r) ? classes[cidx.get(compFixed.get(r).classId)].maxSize : maxCap;
    if (members.length > lim) err('GROUP_TOO_LARGE', `필수 동반 묶음 ${members.length}명이 학급 최대 인원 ${lim}명 초과`, { studentIds: members, count: members.length, max: lim });
  }
  // 6) 분리 그룹(클리크) > 학급 수: 명시적 그룹 + 쌍 관계에서 생기는 최대 클리크(단위 수준)
  const units = [...comp.keys()];
  const uIndex = new Map(units.map((r, i) => [r, i]));
  const adj = units.map(() => new Set());
  for (const r of instance.relations) if (r.type === 'MUST_SEPARATE') {
    const us = [...new Set(r.members.map((m) => uIndex.get(compOf(m))))];
    if (r.groupKind === 'clique' && us.length > k) err('SEPARATION_GROUP_EXCEEDS_CLASSES', `분리 그룹 ${r.relationId}: ${us.length}개 단위가 모두 다른 반이어야 하는데 학급은 ${k}개`, { reason: 'ONE_GROUP', relationId: r.relationId, studentIds: r.members.slice(), need: us.length, classCount: k });
    for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) if (us[i] !== us[j]) { adj[us[i]].add(us[j]); adj[us[j]].add(us[i]); }
  }
  if (!issues.some((i) => i.code === 'SEPARATION_GROUP_EXCEEDS_CLASSES')) {
    const clique = maxClique(adj, k + 1);
    if (clique.length > k) {
      const members = clique.flatMap((u) => comp.get(units[u]));
      err('SEPARATION_GROUP_EXCEEDS_CLASSES', `필수 분리 관계들이 ${clique.length}개 단위의 상호 분리(클리크)를 만듦 — 학급 ${k}개로 불가능`, { reason: 'CHAINED_PAIRS', studentIds: members, need: clique.length, classCount: k });
    }
  }
  // 7) 성비 필수 범위 합계
  if (instance.genderRule?.mode === 'hard') {
    for (const g of ['M', 'F']) {
      const rule = instance.genderRule.perClass?.[g];
      if (!rule) continue;
      const tot = students.filter((s) => s.gender === g).length;
      if (tot < rule.min * k || tot > rule.max * k) err('GENDER_RULE_MISMATCH', `${g === 'M' ? '남' : '여'}학생 ${tot}명은 반별 ${rule.min}~${rule.max}명 × ${k}반 범위 밖`, { gender: g, total: tot, min: rule.min, max: rule.max, classCount: k });
    }
  }
  return finish();

  function finish() {
    const hasErr = issues.some((i) => i.severity === 'error');
    const hasBlock = issues.some((i) => i.severity === 'not_ready');
    return { status: hasErr ? 'INFEASIBLE' : hasBlock ? 'NOT_READY' : 'OK', issues, ms: performance.now() - t0 };
  }
}

// 최대 클리크(피벗 Bron–Kerbosch). stopAt 크기 이상 찾으면 조기 종료.
function maxClique(adj, stopAt) {
  let best = [];
  const n = adj.length;
  const nodes = [];
  for (let i = 0; i < n; i++) if (adj[i].size) nodes.push(i);
  const bk = (R, P, X) => {
    if (best.length >= stopAt) return;
    if (!P.length && !X.length) { if (R.length > best.length) best = R.slice(); return; }
    if (R.length + P.length <= best.length) return;
    let pivot = P.length ? P[0] : X[0], pd = -1;
    for (const u of [...P, ...X]) { let d = 0; for (const v of P) if (adj[u].has(v)) d++; if (d > pd) { pd = d; pivot = u; } }
    for (const v of P.filter((x) => !adj[pivot].has(x))) {
      bk([...R, v], P.filter((x) => adj[v].has(x)), X.filter((x) => adj[v].has(x)));
      P = P.filter((x) => x !== v);
      X = [...X, v];
    }
  };
  bk([], nodes, []);
  return best;
}
