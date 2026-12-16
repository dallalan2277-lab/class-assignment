// R3 재검수(R1 사본, 새 정의) — 3·7·8: 학급 번호 대칭, 경계·예외, 총괄이 찾은 3건 확인.
// 실행: node test/review/r3_edges.mjs
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { resolveCriteria, compareToBase } from '../../src/core/validator/repairCheck.mjs';
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';
import { diagnoseInfeasible } from '../../src/core/engine/solver_highs.mjs';
import { generate, BALANCE, brute, resolvedCriteria } from './r3_lib.mjs';

const results = [];
const log = (name, value) => { results.push([name, value]); console.log(name.padEnd(34), typeof value === 'string' ? value : JSON.stringify(value)); };
const brief = r => ({ status: r.status, moved: r.movedCount, proven: r.minimality.proven, method: r.minimality.method, lb: r.minimality.lowerBound, code: r.diagnosis?.code });

function make(groups, { genders = '', ranks = null, grades = [], width = 0, minMax = null } = {}) {
  const classes = groups.map((g, i) => ({ classId: 'N' + (i + 1), minSize: minMax ? minMax[i][0] : Math.max(0, g.length - width), maxSize: minMax ? minMax[i][1] : g.length + width }));
  const baseAssignment = {}, students = [];
  groups.forEach((g, c) => { for (let j = 0; j < g.length; j++) {
    const i = students.length, studentId = 'S' + i;
    baseAssignment[studentId] = 'N' + (c + 1);
    students.push({ studentId, name: '가상' + i, gender: genders[i] ?? 'M', gradeReviewed: true, schoolLifeGrade: grades[i] ?? 0, scores: ranks && ranks[i] != null ? { rank: ranks[i] } : {} });
  } });
  return { instance: { synthetic: true, students, classes, relations: [], fixed: [], genderRule: null, balance: BALANCE,
    academic: ranks ? { enabled: true, direction: 'lower_better', subjects: ['rank'], minSubjects: 1 } : { enabled: false } }, baseAssignment, criteria: { softMoveBudget: 0 } };
}
const rel = (d, type, ...idx) => { d.instance.relations.push({ relationId: 'R' + d.instance.relations.length, type, members: idx.map(i => 'S' + i) }); return d; };
const fix = (d, i, c) => d.instance.fixed.push({ studentId: 'S' + i, classId: 'N' + c });

// ---- 3. 학급 번호 대칭 ----
{
  const d = make(['xx', 'xx']);
  [0, 1].forEach(i => fix(d, i, 2)); [2, 3].forEach(i => fix(d, i, 1));
  for (const loadHighs of [false, true]) log('sym.allFixedFlipped highs=' + loadHighs, brief(await runRepair({ ...d, loadHighs })));
  // 학급 번호만 바꾼 같은 사례: 결과도 번호만 바뀌어야 한다
  let same = 0, total = 0;
  for (let seed = 1; seed <= 150; seed++) {
    const a = generate(seed, { k: 3 });
    const perm = { N1: 'N3', N2: 'N1', N3: 'N2' };
    const b = structuredClone(a);
    b.baseAssignment = Object.fromEntries(Object.entries(a.baseAssignment).map(([s, c]) => [s, perm[c]]));
    b.instance.fixed = a.instance.fixed.map(f => ({ ...f, classId: perm[f.classId] }));
    b.instance.classes = a.instance.classes.map(c => ({ ...c, classId: perm[c.classId] }));
    const ra = await runRepair({ ...a, loadHighs: false }), rb = await runRepair({ ...b, loadHighs: false });
    total++;
    const mapped = ra.assignment && Object.fromEntries(Object.entries(ra.assignment).map(([s, c]) => [s, perm[c]]));
    if (ra.status === rb.status && ra.movedCount === rb.movedCount) same++;
    else console.log('  sym diff seed', seed, brief(ra), brief(rb), JSON.stringify(mapped) === JSON.stringify(rb.assignment));
  }
  log('sym.permutedLabels same status/moved', `${same}/${total}`);
}

// ---- 7. 경계 ----
{
  const d = rel(make(['xx', ''], { minMax: [[0, 2], [0, 2]] }), 'MUST_SEPARATE', 0, 1);
  log('edge.n2 tol0', brief(await runRepair(d)));
  log('edge.n2 tol1', brief(await runRepair({ ...d, criteria: { sizeTolerance: 1, softMoveBudget: 0 } })));
  const empty = make([[], []].map(() => ''));
  log('edge.zeroStudents', brief(await runRepair(empty)));
  const one = make(['x', '']);
  log('edge.oneStudent', brief(await runRepair(one)));
  // 반 하나 전원 성적 누락 + 그 반 안의 필수 분리
  const miss = rel(make(['xxx', 'xxx'], { ranks: [null, null, null, 1, 5, 9] }), 'MUST_SEPARATE', 0, 1);
  miss.criteria.academicTolerance = 0.5;
  const rm = await runRepair(miss);
  log('edge.allMissingClass', { ...brief(rm), N1after: rm.comparison?.perClass[0].after.acadMean, N2after: rm.comparison?.perClass[1].after.acadMean });
  // 성적 미사용
  log('edge.academicOff', brief(await runRepair(rel(make(['xx', 'xx']), 'MUST_SEPARATE', 0, 1))));
  // 제외 학생이 기초 배정에 있음
  const ex = make(['xx', 'xx']); ex.instance.students[3].excluded = true;
  const rex = await runRepair(ex);
  log('edge.excludedInBase', { ...brief(rex), conflicts: rex.diagnosis?.conflicts.map(c => c.kind + ':' + c.studentIds) });
  // 모르는 학급
  const uk = make(['xx', 'xx']); uk.baseAssignment.S0 = 'N7';
  const ruk = await runRepair(uk);
  log('edge.unknownClassInBase', { ...brief(ruk), conflicts: ruk.diagnosis?.conflicts.map(c => c.kind + ':' + c.studentIds) });
  // 묶음이 정원보다 큼
  const big = rel(make(['xx', 'xx']), 'MUST_TOGETHER', 0, 1, 2);
  log('edge.groupTooLarge', brief(await runRepair(big)));
  // 고정과 기초 배정이 다름(같은 성별·성적 상대 있음)
  const fx = make(['xx', 'xx'], { ranks: [1, 2, 1, 2] }); fix(fx, 0, 2); fx.criteria.academicTolerance = 0;
  log('edge.fixedDiffersFromBase', brief(await runRepair(fx)));
  // 시간 제한 1ms / 0ms
  let hardSeed = 2046; while ((await runRepair({ ...generate(hardSeed, { n: 15, k: 3 }), loadHighs: false })).status !== 'REPAIRED') hardSeed++;
  const hard = generate(hardSeed, { n: 15, k: 3 });
  for (const t of [0, 1]) log('edge.timeLimit' + t + 'ms', brief(await runRepair({ ...hard, timeLimitMs: t })));
  const clean = make(['xx', 'xx']);
  log('edge.timeLimit1ms noViolation', brief(await runRepair({ ...clean, timeLimitMs: 1 })));
  // 취소: 시작 전, 탐색 뒤
  log('edge.cancelBefore', brief(await runRepair({ ...hard, shouldCancel: () => true })));
  let calls = 0;
  log('edge.cancelLater', brief(await runRepair({ ...hard, shouldCancel: () => ++calls > 3 })));
  // Worker 로 실행 중 취소
  const msgs = [], handle = createEngineHandler(m => msgs.push(m));
  const big136 = generate(1, { n: 60, k: 4 });
  const p = handle({ type: 'RUN_REPAIR', requestId: 'q', ...big136 });
  setTimeout(() => handle({ type: 'CANCEL', requestId: 'q' }), 0);
  await p;
  log('edge.workerCancelMidRun', msgs.filter(m => m.type !== 'PROGRESS').map(m => m.type).join(',') + ' / phases ' + msgs.filter(m => m.type === 'PROGRESS').map(m => m.phase).join(','));
  // 원본 불변
  const snap = structuredClone(hard);
  await runRepair({ ...hard, criteria: { ...hard.criteria, softMoveBudget: 4 } });
  log('edge.inputUnchanged', JSON.stringify(snap) === JSON.stringify(hard));
}

// ---- 8. 이미 찾은 3건 확인·보완 ----
{
  const d = make(['xx', 'xx'], { ranks: [1, 2, 3, 4] });
  log('8a.resolve null', resolveCriteria(d.instance, { academicTolerance: null }).academicTolerance);
  log('8a.resolve limitAcademic:false', resolveCriteria(d.instance, { limitAcademic: false }).academicTolerance);
  log('8a.resolve Infinity', resolveCriteria(d.instance, { academicTolerance: Infinity }).academicTolerance);
  // Infinity 로 "해제"를 흉내 내면: 엔진 결과
  const inf = rel(make(['xxx', 'xxx'], { ranks: [1, 2, 3, 4, 5, 6] }), 'MUST_SEPARATE', 0, 1);
  for (const loadHighs of [false, true]) {
    const r = await runRepair({ ...inf, criteria: { academicTolerance: Infinity, softMoveBudget: 0 }, loadHighs });
    log('8a.Infinity highs=' + loadHighs, { ...brief(r), highsFailed: !!r.timings.highsFailed });
  }
  // 해제만이 답인 경우: S0 은 N1 에 남을 수 없고(S1 고정 + 필수 분리) N1 의 유효 성적은 S0 뿐
  const allOut = rel(make(['xx', 'xx'], { ranks: [1, null, 4, 8] }), 'MUST_SEPARATE', 0, 1);
  fix(allOut, 1, 1);
  for (const s of [{ limitAcademic: false }, { academicTolerance: null }, { academicTolerance: Infinity }, { academicTolerance: 1e9 }]) {
    const r = await runRepair({ ...allOut, criteria: { ...s, softMoveBudget: 0, genderTolerance: 0 } });
    log('8a.onlyRelease ' + JSON.stringify(s), { ...brief(r), whatIf: r.diagnosis?.whatIf?.map(w => JSON.stringify(w.change) + '=' + w.status) });
  }
  // (나)+: 개정 1 정원(기초 ±2)에서도 genderTolerance 0 이면 sizeTolerance+1 가정은 언제나 막힌다(인원이 바뀌면 남 또는 여 수가 바뀜)
  const n = rel(make(['xx', 'xx'], { ranks: [5, 5, 1, 9], minMax: [[0, 4], [0, 4]] }), 'MUST_SEPARATE', 0, 1);
  n.criteria.academicTolerance = 0.5;
  const rn = await runRepair(n);
  log('8b.cap±2 gender0 whatIf', { ...brief(rn), whatIf: rn.diagnosis?.whatIf?.map(w => JSON.stringify(w.change) + '=' + w.status + '/' + w.movedCount) });
  log('8b.applied size1 gender0', brief(await runRepair({ ...n, criteria: { ...n.criteria, sizeTolerance: 1 } })));
  log('8b.applied size1 gender1', brief(await runRepair({ ...n, criteria: { ...n.criteria, sizeTolerance: 1, genderTolerance: 1 } })));
  const nb = rel(make(['xx', 'xx'], { ranks: [5, 5, 1, 9] }), 'MUST_SEPARATE', 0, 1);
  nb.criteria = { academicTolerance: 0.5, genderTolerance: 1, softMoveBudget: 0 };
  const rnb = await runRepair(nb);
  log('8b.cap=base±0 gender1 whatIf', rnb.diagnosis?.whatIf?.map(w => JSON.stringify(w.change) + '=' + w.status + '/' + w.movedCount));
  // (다) INFEASIBLE 원인 덩어리
  const inf2 = make(['xxxx', 'xxxx', 'xxxx']);
  rel(inf2, 'MUST_SEPARATE', 0, 4); rel(inf2, 'MUST_SEPARATE', 4, 8); rel(inf2, 'MUST_TOGETHER', 0, 8); // 동반 안 분리는 preflight 가 잡음 → 다른 구조로
  inf2.instance.relations.length = 0;
  // 고정 3명 + 분리 사슬로 preflight 는 통과하지만 실제로는 불가능
  fix(inf2, 0, 1); fix(inf2, 4, 2); fix(inf2, 8, 3);
  rel(inf2, 'MUST_SEPARATE', 1, 0); rel(inf2, 'MUST_SEPARATE', 1, 4); rel(inf2, 'MUST_SEPARATE', 1, 8); // S1 은 갈 반이 없음
  rel(inf2, 'MUST_SEPARATE', 2, 6); rel(inf2, 'MUST_TOGETHER', 3, 7); rel(inf2, 'MUST_TOGETHER', 10, 11); // 무관한 관계
  const ri = await runRepair(inf2);
  log('8c.infeasible', { ...brief(ri), conflicts: ri.diagnosis?.conflicts.map(c => `${c.kind}: students ${c.studentIds.join(',')} relations ${c.relationIds.join(',')}`) });
  try {
    const di = await diagnoseInfeasible(inf2.instance, { perCheckSec: 1, budgetMs: 5000 });
    log('8c.diagnoseInfeasible reuse', JSON.stringify(di).slice(0, 600));
  } catch (e) { log('8c.diagnoseInfeasible reuse', 'THROW ' + e.message); }
}

// ---- R3 추가: 새 정의 확인 ----
import { createdOf as r3Created, driftOf as r3Drift } from './r3_lib.mjs';
{
  // D-016: 실제 남녀 수 허용 폭 = max(genderTolerance, sizeTolerance)
  const d = make(['xx', 'xx'], { ranks: [1, 2, 3, 4] });
  for (const s of [{ sizeTolerance: 1, genderTolerance: 0 }, { sizeTolerance: 2, genderTolerance: 1 }, { sizeTolerance: 0, genderTolerance: 2 }, {}]) {
    const r = resolveCriteria(d.instance, s);
    log('R3.D016 ' + JSON.stringify(s), { genderTolerance: r.genderTolerance, requested: r.requested.genderTolerance, size: r.sizeTolerance });
  }
  // 개정 1: null = 자동값, limitAcademic:false 만 해제, 잘못된 값은 기본값 + invalid
  for (const s of [{ academicTolerance: null }, { limitAcademic: false }, { academicTolerance: Infinity }, { academicTolerance: -1 }, { academicTolerance: 'x' }, { limitAcademic: 'no' }, { sizeTolerance: -1 }, { softMoveBudget: NaN }]) {
    const r = resolveCriteria(d.instance, s);
    log('R3.criteria ' + JSON.stringify(s, (k, v) => Number.isNaN(v) ? 'NaN' : v === Infinity ? 'Infinity' : v), { limitAcademic: r.limitAcademic, academicTolerance: r.academicTolerance, invalid: r.invalid });
  }
  // compareToBase 도 limitAcademic:false 를 따름(평균이 크게 바뀐 배정이 기준 이탈로 잡히지 않아야 함)
  const big = make(['xx', 'xx'], { ranks: [1, 2, 99, 100] });
  const swapped = { S0: 'N2', S1: 'N1', S2: 'N1', S3: 'N2' };
  log('R3.compare limitAcademic', { on: compareToBase(big.instance, big.baseAssignment, swapped, { academicTolerance: 1 }).criteriaCheck.ok,
    off: compareToBase(big.instance, big.baseAssignment, swapped, { academicTolerance: 1, limitAcademic: false }).criteriaCheck.ok });
  // 가정 계산: 성적 허용 폭 0이면 자동값으로 넓혀 보고, 자동값도 0이면 그 항목이 없다
  const zero = rel(make(['xx', 'xx'], { ranks: [1, 9, 2, 9] }), 'MUST_SEPARATE', 0, 1);
  fix(zero, 1, 1);
  const rz = await runRepair({ ...zero, criteria: { academicTolerance: 0, softMoveBudget: 0 } });
  log('R3.whatIf tol0', { ...brief(rz), whatIf: rz.diagnosis?.whatIf?.map(w => JSON.stringify(w.change) + '=' + w.status + '/' + w.movedCount) });
  const same = rel(make(['xx', 'xx'], { ranks: [5, 5, 5, 5], genders: 'MFFF' }), 'MUST_SEPARATE', 0, 1);
  fix(same, 1, 1);
  const rs = await runRepair({ ...same, criteria: { academicTolerance: 0, softMoveBudget: 0 } });
  log('R3.whatIf autoZero', { ...brief(rs), whatIf: rs.diagnosis?.whatIf?.map(w => JSON.stringify(w.change) + '=' + w.status) });
}
{
  // 학급 번호 대칭(HiGHS 포함): 번호만 돌린 자료에서 상태·이동 수·새 문제 수·변화량이 같은가
  let same = 0, total = 0;
  const diffs = [];
  for (let seed = 1; seed <= 200; seed++) {
    const a = generate(seed, { k: 3 });
    const perm = { N1: 'N3', N2: 'N1', N3: 'N2' };
    const b = structuredClone(a);
    b.baseAssignment = Object.fromEntries(Object.entries(a.baseAssignment).map(([s, c]) => [s, perm[c]]));
    b.instance.fixed = a.instance.fixed.map(f => ({ ...f, classId: perm[f.classId] }));
    b.instance.classes = [...a.instance.classes].reverse().map(c => ({ ...c, classId: perm[c.classId] })); // 순서도 바꿈
    for (const loadHighs of [false, true]) {
      const ra = await runRepair({ ...a, loadHighs }), rb = await runRepair({ ...b, loadHighs });
      total++;
      const key = (r, d) => r.status + '/' + r.movedCount + (r.assignment ? '/' + r3Created(d.instance, d.baseAssignment, r.assignment) + '/' + r3Drift(d.instance, d.baseAssignment, r.assignment).toFixed(6) : '');
      if (key(ra, a) === key(rb, b)) same++; else diffs.push(`seed ${seed} highs=${loadHighs} ${key(ra, a)} vs ${key(rb, b)}`);
    }
  }
  log('R3.sym permuted+reordered', `${same}/${total}`);
  for (const d of diffs.slice(0, 5)) console.log('  ' + d);
}
{
  // 증명 표시: 큰 자료를 아주 짧은 시간으로 — proven 없이 답이 있으면 lowerBound 가 이동 수를 넘지 않는지, UNKNOWN 은 증명 없음
  const data = generate(11, { n: 40, k: 4 });
  for (const t of [5, 30, 100, 400]) {
    const r = await runRepair({ ...data, timeLimitMs: t });
    log('R3.short ' + t + 'ms', { ...brief(r), tie: r.minimality.tieBreakProven, skipped: r.stages.soft.skipped });
  }
}
