import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getHighs } from '../../src/core/engine/solver_highs.mjs';
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { repairModel, limitsOf } from '../../src/core/engine/repair/model.mjs';
import { optimize } from '../../src/core/engine/repair/highs.mjs';
import { compareToBase, diagnoseBase, isBaseComplete, resolveCriteria } from '../../src/core/validator/repairCheck.mjs';
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';
import { fixture, relate, randomSmall, school } from '../fixtures/repairScenarios.mjs';

const separate = () => relate(fixture(), 'MUST_SEPARATE', 0, 1);
const fix = (d, i, c) => d.instance.fixed.push({ studentId: 'S' + i, classId: 'N' + c });
const verify = r => assert.deepEqual(r.verification, { valid: true, criteriaOk: true, movedCountMatches: true });

test('1. 문제 없는 원본과 점수만 좋아지는 교환은 그대로 둔다', async () => {
  const d = fixture(['xxxx', 'xxxx'], { grades: [3, 3, 3, 3, 0, 0, 0, 0] });
  const r = await runRepair({ ...d, criteria: {} });
  assert.equal(r.status, 'NO_CHANGE_NEEDED');
  assert.deepEqual(r.assignment, d.baseAssignment);
  assert.equal(r.movedCount, 0);
  assert.equal(r.comparison.keptRatio, 1);
  assert.equal(r.comparison.burden.before.length, 0);
  verify(r);
});

test('2. 같은 반 필수 분리는 1:1로 풀고 당사자와 상대를 구분한다', async () => {
  const d = separate(), snapshot = structuredClone(d);
  const r = await runRepair(d);
  assert.equal(r.status, 'REPAIRED');
  assert.equal(r.minimality.method, 'highs');
  assert.equal(r.movedCount, 2);
  assert.deepEqual(d, snapshot);
  assert.equal(r.comparison.hard.resolved.length, 1);
  const [ex] = r.comparison.exchanges;
  assert.equal(ex.kind, 'swap');
  assert.equal(ex.reasons[0].code, 'MUST_SEPARATE_RESOLVED');
  assert.deepEqual(Object.values(ex.roles).sort(), ['counterpart', 'party']);
  verify(r);
});

test('3. 직접 교환에서 새 필수 위반과 기준 이탈을 구분한다', () => {
  const d = relate(separate(), 'MUST_SEPARATE', 0, 5);
  const swap = { ...d.baseAssignment, S0: 'N2', S4: 'N1' };
  const c = compareToBase(d.instance, d.baseAssignment, swap, {});
  assert.equal(c.hard.created[0].relationId, 'R1');
  assert.equal(c.hard.resolved[0].relationId, 'R0');
  const single = compareToBase(d.instance, d.baseAssignment, { ...d.baseAssignment, S0: 'N2' }, {});
  assert.equal(single.exchanges[0].kind, 'move');
  assert.equal(single.criteriaCheck.ok, false);
  assert.equal(single.criteriaCheck.violations.length, 4);
});

test('4. 맞교환으로 풀리지 않는 세 반의 순환 교환', async () => {
  const d = fixture(['xx', 'xx', 'xx']);
  for (const i of [0, 2, 4]) fix(d, i, (i / 2 + 1) % 3 + 1);
  for (const loadHighs of [false, true]) {
    const r = await runRepair({ ...d, loadHighs });
    assert.equal(r.movedCount, 3);
    assert.equal(r.comparison.exchanges[0].kind, 'cycle');
    assert.equal(r.comparison.exchanges[0].reasons.length, 3);
    assert.equal(r.minimality.proven, true);
    verify(r);
  }
});

test('5. 동수 교환은 석차 변화가 가장 작은 상대를 우선한다', async () => {
  const d = fixture(['xx', 'xx'], { ranks: [10, 40, 11, 30] });
  fix(d, 0, 2);
  d.criteria.academicTolerance = 20;
  const r = await runRepair(d);
  assert.deepEqual(r.comparison.movedStudents.map(m => m.studentId), ['S0', 'S2']);
  assert.equal(r.comparison.perClass[0].after.acadMean, 25.5);
  // 더 가까운 상대에게만 추가 충돌이 생기게 한다.
  relate(d, 'PREFER_SEPARATE', 2, 1);
  const b = await runRepair(d);
  assert.equal(b.assignment.S3, 'N1');
});

test('6. 갈라진 필수 동반 묶음의 실제 이동 수와 얽힌 맞교환 근거', async () => {
  const d = relate(fixture(), 'MUST_TOGETHER', 0, 4, 5);
  const r = await runRepair(d);
  assert.equal(r.movedCount, 2);
  assert.equal(r.assignment.S0, r.assignment.S4);
  assert.equal(r.assignment.S5, r.assignment.S4);
  fix(d, 0, 1);
  const b = await runRepair(d);
  assert.equal(b.movedCount, 4);
  assert.equal(b.comparison.exchanges.length, 1);
  assert.equal(b.comparison.exchanges[0].reasons[0].code, 'MUST_TOGETHER_RESOLVED');
  verify(b);
});

test('7. 추가 한도·토글을 지키고 새 권장 충돌을 만들지 않는다', async () => {
  const d = relate(fixture(), 'PREFER_SEPARATE', 0, 1);
  for (const criteria of [{ softMoveBudget: 1 }, { softMoveBudget: 0 }, { resolvePreferred: false }]) {
    const r = await runRepair({ ...d, criteria });
    assert.equal(r.movedCount, 0);
    assert.equal(r.comparison.prefer.remaining.length, 1);
  }
  const r = await runRepair({ ...d, criteria: { softMoveBudget: 2 } });
  assert.equal(r.stages.hard.movedCount, 0);
  assert.equal(r.stages.soft.movedCount, 2);
  assert.equal(r.stages.soft.resolvedCount, 1);
  assert.equal(r.comparison.prefer.after.length, 0);
  relate(d, 'PREFER_TOGETHER', 0, 1);
  assert.equal((await runRepair({ ...d, criteria: {} })).movedCount, 0);
});

test('7. 지도 부담 경고만 완화하며 근거에 등급·성적·메모가 없다', async () => {
  const d = fixture(['xxxx', 'xxxx'], { grades: [-3, -3, -1, -1] });
  const r = await runRepair({ ...d, criteria: { softMoveBudget: 2 } });
  assert.equal(r.movedCount, 2);
  assert.equal(r.comparison.burden.resolved.length, 2); // [D-017] 많은 쪽(N1의 −3·음수 등급)만 센다
  assert.equal(r.comparison.burden.created.length, 0);
  const { reasons } = r.comparison.exchanges[0];
  assert.ok(reasons.every(v => v.code === 'BURDEN_RELIEVED'));
  assert.doesNotMatch(JSON.stringify(reasons), /grade|score|memo|-3/);
  assert.equal((await runRepair({ ...d, criteria: { relieveBurden: false } })).movedCount, 0);
});

test('-4 두 명을 갈라 놓고 같은 반의 -3 쏠림과 따로 센다', async () => {
  const d = fixture(['xxxx', 'xxxx'], { grades: [-4, -4, -3, -3] });
  const before = diagnoseBase(d.instance, d.baseAssignment);
  assert.deepEqual(before.burden.map(w => w.grade).filter(Boolean).sort(), [-3, -4]);
  const r = await runRepair({ ...d, criteria: { softMoveBudget: 4 } });
  assert.deepEqual(r.comparison.burden.resolved.map(w => w.grade).filter(Boolean).sort(), [-3, -4]);
  assert.equal(r.comparison.burden.after.length, 0);
  assert.deepEqual(r.comparison.perClass.map(c => c.after.grade[-4]), [1, 1]);
});

test('8. 필수 조건 불가능, 기준에 막힘, 시간 초과를 구분하고 가정만 보고한다', async () => {
  const d = separate();
  fix(d, 0, 1); fix(d, 1, 1);
  const r = await runRepair(d);
  assert.equal(r.status, 'INFEASIBLE');
  assert.deepEqual(r.diagnosis.conflicts[0].relationIds, ['R0']);
  assert.deepEqual(r.diagnosis.conflicts[0].classIds, ['N1']);
  const clique = await runRepair(relate(fixture(), 'MUST_SEPARATE', 0, 1, 2));
  assert.equal(clique.diagnosis.code, 'SEPARATION_GROUP_EXCEEDS_CLASSES');
  assert.deepEqual(clique.diagnosis.conflicts[0].relationIds, ['R0']);
  const block = fixture(['xx', 'xx'], { genders: 'MMFF', ranks: [1, 2, 3, 4] });
  fix(block, 0, 2);
  block.criteria.academicTolerance = 10;
  const b = await runRepair(block);
  assert.equal(b.status, 'BLOCKED_BY_CRITERIA');
  assert.equal(b.assignment, null);
  assert.equal(b.diagnosis.whatIf.find(v => v.change.genderTolerance === 1).movedCount, 2);
  assert.equal(b.diagnosis.whatIf.length, 4);
  assert.equal(block.baseAssignment.S0, 'N1');
  const t = await runRepair({ ...separate(), timeLimitMs: 0 });
  assert.equal(t.status, 'UNKNOWN');
  assert.equal(t.minimality.proven, false);
});

test('8. 성적 기준만 해제하는 가정과 미입력 진단', async () => {
  const d = fixture(['xx', 'xx'], { ranks: [1, 2, 10, 11] });
  fix(d, 0, 2);
  const b = await runRepair(d);
  assert.equal(b.status, 'BLOCKED_BY_CRITERIA');
  assert.equal(b.diagnosis.whatIf.at(-1).movedCount, 2);
  delete d.baseAssignment.S3;
  Object.assign(d.baseAssignment, { S1: 'N9', S9: 'N1' });
  assert.deepEqual(isBaseComplete(d.instance, d.baseAssignment), { ok: false, missing: ['S3'], badClass: ['S1'], unknown: ['S9'] });
  assert.equal((await runRepair(d)).status, 'NOT_READY');
  assert.equal(diagnoseBase(d.instance, d.baseAssignment).complete, false);
});

test('10. 학급 이름표만 바뀌어도 전원 이동이며 원본과 직접 편집 결과를 재계산한다', () => {
  const d = fixture();
  const flipped = Object.fromEntries(Object.entries(d.baseAssignment).map(([id, c]) => [id, c === 'N1' ? 'N2' : 'N1']));
  const c = compareToBase(d.instance, d.baseAssignment, flipped);
  assert.equal(c.moved, 8);
  assert.equal(c.kept, 0);
  assert.equal(c.exchanges.length, 4);
  assert.ok(c.exchanges.every(e => !e.reasons.length));
  assert.deepEqual(c, compareToBase(d.instance, d.baseAssignment, flipped));
});

test('자동 기준은 유효 석차의 실제 표준편차와 배정 인원을 사용한다', () => {
  const d = fixture(['xx', 'xx'], { ranks: [10, null, 20, 100] });
  d.instance.students[3].excluded = true;
  const c = resolveCriteria(d.instance);
  assert.equal(c.academicUnit, 'rank');
  assert.equal(c.academicTolerance, 0.25);
  d.instance.students[2].scores.rank = 10;
  assert.equal(resolveCriteria(d.instance).academicTolerance, 0);
  assert.equal(resolveCriteria(fixture().instance).academicUnit, null);
  assert.equal(resolveCriteria(school(136, 5, 3).instance).softMoveBudget, 4);
  assert.equal(resolveCriteria(school(300, 10, 3).instance).softMoveBudget, 10);
});

test('독립 검증기는 엔진을 가져오지 않으며 Worker는 진행·결과·취소를 보낸다', async () => {
  const source = await readFile(new URL('../../src/core/validator/repairCheck.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /(?:from\s*|import\s*\()?['"][^'"]*engine\//);
  const messages = [], handle = createEngineHandler(m => messages.push(m));
  const msg = { type: 'RUN_REPAIR', requestId: 'repair', ...separate() };
  await handle(msg);
  assert.equal(messages.at(-1).type, 'RESULT');
  assert.deepEqual(messages.filter(m => m.type === 'PROGRESS').map(m => m.phase),
    ['diagnose', 'search', 'highs_loading', 'highs_done', 'validated']);
  assert.ok(messages.every(m => m.requestId === msg.requestId));
  verify(messages.at(-1).result);
  const cancel = { type: 'CANCEL', requestId: msg.requestId };
  await handle(cancel); // 끝난 뒤 늦게 도착
  await handle(msg);
  assert.equal(messages.at(-1).type, 'RESULT');
  const active = handle(msg);
  await handle(cancel);
  await active;
  assert.equal(messages.at(-1).type, 'CANCELLED');
  await handle(msg);
  assert.equal(messages.at(-1).type, 'RESULT');
  await handle({ ...msg, instance: null });
  assert.equal(messages.at(-1).type, 'ERROR');
  await handle(cancel);
  await handle(msg);
  assert.equal(messages.at(-1).type, 'RESULT');
});

// 독립 참조 풀이. 학생별 k진수로 모든 배정을 세며 실제 엔진·검증기를 호출하지 않는다.
function reference({ instance: ins, baseAssignment: base, criteria: limits }) {
  const { classes, students, relations, fixed, genderRule } = ins;
  const k = classes.length, n = students.length;
  const perClass = (x, c) => {
    const group = students.filter(s => x[s.studentId] === c.classId);
    const scores = group.map(s => s.scores.rank).filter(Number.isFinite);
    const mean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
    const M = group.filter(s => s.gender === 'M').length;
    return { size: group.length, M, F: group.length - M, mean };
  };
  const old = classes.map(c => perClass(base, c));
  const x = {};
  let feasible = false, min = Infinity;
  for (let value = 0; value < k ** n; value++) {
    let digits = value;
    for (const s of students) {
      x[s.studentId] = classes[digits % k].classId;
      digits = Math.floor(digits / k);
    }
    if (fixed.some(f => x[f.studentId] !== f.classId)) continue;
    if (relations.some(r => {
      const unique = new Set(r.members.map(id => x[id])).size;
      return r.type === 'MUST_SEPARATE' ? unique < r.members.length : r.type === 'MUST_TOGETHER' && unique !== 1;
    })) continue;
    const now = classes.map(c => perClass(x, c));
    if (now.some((p, i) => p.size < classes[i].minSize || p.size > classes[i].maxSize ||
      (genderRule && (p.M < genderRule.perClass.M.min || p.M > genderRule.perClass.M.max)))) continue;
    feasible = true;
    if (now.some((p, i) => Math.abs(p.size - old[i].size) > limits.sizeTolerance ||
      Math.max(Math.abs(p.M - old[i].M), Math.abs(p.F - old[i].F)) > Math.max(limits.genderTolerance, limits.sizeTolerance) ||
      (old[i].mean != null && (p.mean == null || Math.abs(p.mean - old[i].mean) > limits.academicTolerance + 1e-9)))) continue;
    min = Math.min(min, students.filter(s => x[s.studentId] !== base[s.studentId]).length);
  }
  if (!feasible) return ['INFEASIBLE', null];
  if (min === Infinity) return ['BLOCKED_BY_CRITERIA', null];
  return [min ? 'REPAIRED' : 'NO_CHANGE_NEEDED', min];
}

test('8~9명·2~3반 40개 가상 학년의 전수 계산과 JS 단독·HiGHS 결과 대조', async () => {
  const statuses = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const data = randomSmall(seed), expected = reference(data);
    statuses.add(expected[0]);
    for (const loadHighs of [false, true]) {
      const r = await runRepair({ ...data, seed, loadHighs });
      const note = 'seed=' + seed + ' highs=' + loadHighs;
      assert.deepEqual([r.status, r.movedCount], expected, note);
      assert.ok(!r.timings.highsFailed, note);
      if (r.assignment) {
        verify(r);
        assert.equal(r.minimality.proven, true, note);
        assert.equal(r.minimality.lowerBound, expected[1], note);
        if (r.movedCount) assert.equal(r.minimality.method, loadHighs ? 'highs' : 'exhaustive', note);
      }
    }
  }
  for (const status of ['INFEASIBLE', 'BLOCKED_BY_CRITERIA', 'REPAIRED']) assert.ok(statuses.has(status));
});

test('학년 규모 JS 단독 탐색은 원본을 보존하고 같은 입력에 같은 답을 내며 증명 범위를 구분한다', async () => {
  const input = school(136, 5, 5);
  const options = { ...input, loadHighs: false, seed: 32 };
  const a = await runRepair(options), b = await runRepair(options);
  verify(a);
  assert.deepEqual(a.assignment, b.assignment);
  assert.equal(a.minimality.proven, false);
  assert.equal(a.minimality.method, null);
  assert.equal(a.stages.hard.movedCount, 5);
  assert.ok(a.stages.soft.movedCount <= 4);
});

test('필수 성비와 학급 정원은 가정 계산에서도 완화하지 않는다', async () => {
  const d = fixture(['xx', 'xx'], { genders: 'MMFF' });
  d.instance.genderRule = { mode: 'hard', perClass: { M: { min: 1, max: 1 }, F: { min: 1, max: 1 } } };
  const r = await runRepair(d);
  assert.equal(r.status, 'BLOCKED_BY_CRITERIA');
  assert.equal(r.diagnosis.whatIf.find(v => v.change.sizeTolerance === 1).status, 'REPAIRED');
  assert.equal(r.diagnosis.whatIf.find(v => v.change.genderTolerance === 1).status, 'REPAIRED');
  d.criteria.genderTolerance = 1;
  const applied = await runRepair(d);
  verify(applied);
  assert.equal(applied.comparison.hard.resolved.length, 4);
  assert.equal(applied.comparison.exchanges[0].reasons[0].code, 'GENDER_RULE_RESOLVED');
});

test('학년 규모에서 권장 분리는 세 학급 순환이 허용될 때만 해결된다', async () => {
  const d = fixture(['xxxxx', 'xxxxx', 'xxxxx']);
  for (let i = 0; i < 15; i++) if (i % 5) fix(d, i, Math.floor(i / 5) + 1);
  // 각 반의 유일한 이동 가능 학생은 현재 반 또는 다음 반만 허용
  relate(d, 'MUST_SEPARATE', 0, 11);
  relate(d, 'MUST_SEPARATE', 5, 1);
  relate(d, 'MUST_SEPARATE', 10, 6);
  relate(d, 'PREFER_SEPARATE', 0, 1);
  const a = await runRepair({ ...d, criteria: { softMoveBudget: 2 } });
  assert.equal(a.movedCount, 0);
  assert.equal(a.comparison.prefer.remaining.length, 1);
  const b = await runRepair({ ...d, criteria: { softMoveBudget: 3 } });
  verify(b);
  assert.equal(b.movedCount, 3);
  assert.equal(b.comparison.exchanges[0].kind, 'cycle');
  assert.equal(b.stages.soft.resolvedCount, 1);
});

test('평균 제한은 null이면 자동값, 해제 시에는 유효 성적이 없는 반도 허용한다', async () => {
  const d = fixture(['xx', 'xx'], { ranks: [1, null, null, 10] });
  fix(d, 0, 2);
  fix(d, 3, 2);
  const settings = { ...d.criteria, limitAcademic: true, academicTolerance: null };
  const c = resolveCriteria(d.instance, settings);
  assert.equal(c.limitAcademic, true);
  assert.equal(c.defaults.limitAcademic, true);
  assert.equal(c.academicTolerance, 0.23);
  const blocked = await runRepair({ ...d, criteria: settings });
  assert.equal(blocked.status, 'BLOCKED_BY_CRITERIA');
  const trials = blocked.diagnosis.whatIf;
  assert.ok(!trials.some(t => t.change.academicTolerance === null));
  assert.deepEqual(trials.at(-1), { change: { limitAcademic: false }, status: 'REPAIRED', movedCount: 2 });
  const off = resolveCriteria(d.instance, { ...settings, limitAcademic: false });
  assert.equal(off.academicTolerance, c.academicTolerance);
  for (const loadHighs of [false, true]) {
    const r = await runRepair({ ...d, criteria: off, loadHighs });
    verify(r);
    assert.equal(r.comparison.perClass[0].after.acadValid, 0);
    assert.equal(compareToBase(d.instance, d.baseAssignment, r.assignment, c).criteriaCheck.ok, false);
  }
  const none = resolveCriteria(fixture().instance, { limitAcademic: true, academicTolerance: 2 });
  assert.equal(none.limitAcademic, false);
  assert.equal(none.academicTolerance, null);
});

test('잘못된 기준은 기본값으로 돌리고 평균 허용 폭 0은 자동값으로만 넓힌다', async () => {
  const d = fixture(['xx', 'xx'], { ranks: [1, 2, 10, 11] });
  fix(d, 0, 2);
  const bad = { sizeTolerance: -1, genderTolerance: NaN, academicTolerance: Infinity, softMoveBudget: -1 };
  const c = resolveCriteria(d.instance, bad);
  assert.deepEqual(c.invalid.sort(), Object.keys(bad).sort());
  for (const k of c.invalid) assert.equal(c[k], c.defaults[k]);
  const safe = await runRepair({ ...d, criteria: bad });
  assert.equal(safe.status, 'BLOCKED_BY_CRITERIA');
  assert.ok(!safe.timings.highsFailed);
  d.criteria.academicTolerance = 0;
  const trials = (await runRepair(d)).diagnosis.whatIf;
  assert.deepEqual(trials.filter(t => 'academicTolerance' in t.change).map(t => t.change.academicTolerance), [c.defaults.academicTolerance]);
  d.instance.students.forEach((s, i) => { s.scores.rank = i ? null : 1; });
  const zero = await runRepair(d);
  assert.ok(!zero.diagnosis.whatIf.some(t => 'academicTolerance' in t.change));
  assert.equal(zero.diagnosis.whatIf.at(-1).change.limitAcademic, false);
});

test('인원 1명 허용 가정과 실제 적용에서 남녀 수 허용 폭과 필수 정원은 같다', async () => {
  const d = fixture(['xxx', 'xxx'], { genders: 'MMMFFF' });
  fix(d, 0, 2);
  assert.deepEqual(d.instance.classes.map(c => [c.minSize, c.maxSize]), [[1, 5], [1, 5]]);
  const r = await runRepair(d);
  assert.equal(r.status, 'BLOCKED_BY_CRITERIA');
  assert.deepEqual(r.diagnosis.whatIf[0], { change: { sizeTolerance: 1 }, status: 'REPAIRED', movedCount: 1 });
  d.criteria.sizeTolerance = 1;
  const c = resolveCriteria(d.instance, d.criteria);
  assert.equal(c.requested.genderTolerance, 0);
  assert.equal(c.genderTolerance, 1);
  const fixed = await runRepair(d);
  verify(fixed);
  assert.equal(fixed.movedCount, 1);
  assert.ok(compareToBase(d.instance, d.baseAssignment, fixed.assignment, d.criteria).criteriaCheck.ok);
  for (let i = 1; i < 6; i++) fix(d, i, 2);
  const impossible = await runRepair({ ...d, criteria: { sizeTolerance: 2 } });
  assert.equal(impossible.status, 'INFEASIBLE');
  assert.ok(impossible.diagnosis.conflicts.some(i => i.code === 'CAPACITY'));
  assert.equal(impossible.diagnosis.partial, false);
});

test('두 반의 상호 분리 세 쌍만 원인으로 남기고 기초 위반과 분리한다', async () => {
  const d = separate();
  relate(d, 'MUST_SEPARATE', 1, 2);
  relate(d, 'MUST_SEPARATE', 2, 0);
  relate(d, 'MUST_TOGETHER', 3, 7);
  fix(d, 5, 2);
  for (const loadHighs of [false, true]) {
    const { diagnosis: diag, assignment } = await runRepair({ ...d, loadHighs });
    assert.equal(assignment, null);
    assert.equal(diag.partial, false);
    assert.deepEqual(diag.conflicts.map(c => c.relationId), ['R0', 'R1', 'R2']);
    assert.ok(diag.conflicts.every(c => c.code === 'MUST_SEPARATE' && c.studentIds.length === 2));
    assert.ok(diag.baseViolations.some(v => v.relationId === 'R3'));
    assert.equal(diag.teacherDecisions.length, 3);
    assert.ok(diag.teacherDecisions.every(c => c.text.includes('권장 분리')));
  }
  const partial = await runRepair({ ...d, timeLimitMs: 0 });
  assert.equal(partial.diagnosis.partial, true);
});

test('사전 검사 이후의 불가능 진단에서도 무관한 반 고정과 필수 관계를 뺀다', async () => {
  const d = fixture(['xxxx', 'xxxx', 'xxxx']);
  for (const i of [0, 4, 8]) {
    fix(d, i, 1 + i / 4);
    relate(d, 'MUST_SEPARATE', 1, i);
  }
  relate(d, 'MUST_TOGETHER', 3, 7);
  fix(d, 10, 3);
  for (const loadHighs of [false, true]) {
    const { diagnosis: diag } = await runRepair({ ...d, loadHighs });
    assert.equal(diag.partial, false);
    assert.deepEqual(diag.conflicts.flatMap(c => c.relationIds), ['R0', 'R1', 'R2']);
    assert.deepEqual(diag.conflicts.filter(c => c.code === 'FIXED').flatMap(c => c.studentIds), ['S0', 'S4', 'S8']);
    assert.ok(diag.teacherDecisions.some(c => c.text.includes('고정')));
  }
});

test('성적 누락과 1등의 교환보다 60등과 62등의 교환을 두 단계 모두 우선한다', async () => {
  for (const type of ['MUST_SEPARATE', 'PREFER_SEPARATE']) {
    const d = fixture(undefined, { ranks: [null, 60, 62, 64, 1, 62, 63, 65] });
    relate(d, type, 0, 1);
    const bad = compareToBase(d.instance, d.baseAssignment, { ...d.baseAssignment, S0: 'N2', S4: 'N1' });
    assert.equal(bad.academicDrift, 107.75);
    for (const loadHighs of [false, true]) {
      const r = await runRepair({ ...d, loadHighs, criteria: { softMoveBudget: 2, limitAcademic: false } });
      verify(r);
      assert.equal(r.minimality.tieBreakProven, true);
      assert.deepEqual(r.comparison.movedStudents.map(v => v.studentId), ['S1', 'S5']);
      assert.deepEqual(r.comparison.perClass.map(c => c.academicDrift), [2, 2]);
      assert.equal(r.comparison.academicDrift, 4);
      assert.equal(r.comparison.drift, 4);
    }
  }
});

test('2단계 시간이 없을 때 켜 둔 문제가 남았으면 이유를 표시한다', async () => {
  const d = relate(fixture(), 'PREFER_SEPARATE', 0, 1);
  const run = criteria => runRepair({ ...d, criteria, timeLimitMs: 0 });
  const r = await run({});
  assert.deepEqual(r.stages.soft.skipped, [{ code: 'TIME_LIMIT' }]);
  assert.equal(r.minimality.proven, true);
  assert.deepEqual((await run({ resolvePreferred: false })).stages.soft.skipped, []);
});

test('HiGHS 실패 시 JS 답을 보존하고 이동 수 증명과 동률 증명을 구분한다', async t => {
  const highs = await getHighs(), create = highs.createModel;
  const d = school(136, 5, 5);
  d.criteria.softMoveBudget = 0;
  const fail = t.mock.method(highs, 'createModel', () => { throw new Error('가상 풀이 실패'); });
  const js = await runRepair(d);
  verify(js);
  assert.equal(js.timings.highsFailed, true);
  assert.equal(js.minimality.proven, false);
  assert.equal(js.minimality.tieBreakProven, false);
  fail.mock.restore();
  let calls = 0;
  t.mock.method(highs, 'createModel', function (...args) {
    if (++calls > 1) throw new Error('가상 동률 풀이 실패');
    return create.apply(this, args);
  });
  const tie = await runRepair(d);
  verify(tie);
  assert.equal(tie.minimality.proven, true);
  assert.equal(tie.minimality.tieBreakProven, false);
});

test('HiGHS가 없거나 실패하면 첫 750ms가 지난 뒤에도 JS 탐색을 계속한다', async t => {
  const highs = await getHighs();
  t.mock.method(highs, 'createModel', () => { throw new Error('가상 풀이 실패'); });
  const d = school(136, 5, 5);
  d.criteria.softMoveBudget = 0;
  for (const loadHighs of [false, true]) {
    let ticks = 0;
    // 탐색 시작 시각을 읽은 뒤 첫 후보를 검사하기 전에 800ms가 지났다고 가정한다.
    const clock = t.mock.method(performance, 'now', () => ++ticks <= 3 ? 0 : 800);
    const r = await runRepair({ ...d, loadHighs, timeLimitMs: 5000 });
    clock.mock.restore();
    verify(r);
    assert.equal(r.status, 'REPAIRED');
    assert.equal(r.minimality.proven, false);
    assert.equal(!!r.timings.highsFailed, loadHighs);
  }
});

// [R3 중요 1] 합성 10명·3반. 이동 수 단계의 답(새 권장 충돌 1건)을 시작 해로 받은 동률 단계가
// '최적'이라면서 시작 해를 그대로 돌려주던 자료다. 같은 이동 수로 새 문제 0건인 답이 있다.
const tieWarm = () => ({
  instance: {
    synthetic: true,
    students: [['M', 0], ['M', 0], ['F', -1, 3], ['F', -2, 1], ['F', -1, 7], ['F', -2, 10], ['M', 0, 5], ['F', 2, 2], ['M', 0], ['F', -3, 6]]
      .map(([gender, schoolLifeGrade, rank], i) => ({ studentId: 'S' + i, name: '가상' + i, gender, gradeReviewed: true, schoolLifeGrade, scores: rank ? { rank } : {} })),
    classes: [{ classId: 'N1', minSize: 1, maxSize: 5 }, { classId: 'N2', minSize: 1, maxSize: 5 }, { classId: 'N3', minSize: 2, maxSize: 6 }],
    relations: [
      { relationId: 'R0', type: 'MUST_SEPARATE', members: ['S9', 'S7'] },
      { relationId: 'R1', type: 'PREFER_SEPARATE', members: ['S2', 'S8'] },
      { relationId: 'R2', type: 'PREFER_TOGETHER', members: ['S3', 'S1'] },
      { relationId: 'R3', type: 'PREFER_TOGETHER', members: ['S9', 'S5'] },
    ],
    fixed: [{ studentId: 'S3', classId: 'N1' }, { studentId: 'S0', classId: 'N1' }],
    genderRule: null,
    balance: fixture().instance.balance,
    academic: { enabled: true, direction: 'lower_better', subjects: ['rank'], minSubjects: 1 },
  },
  baseAssignment: { S1: 'N1', S4: 'N1', S2: 'N1', S0: 'N2', S6: 'N2', S3: 'N2', S8: 'N3', S5: 'N3', S9: 'N3', S7: 'N3' },
  criteria: { sizeTolerance: 1, genderTolerance: 0, softMoveBudget: 0, limitAcademic: false },
});

test('HiGHS 동률 단계는 돌려받은 배정으로 목적값을 다시 확인한 뒤에만 증명으로 표시한다', async () => {
  const d = tieWarm(), highs = await getHighs();
  const criteria = resolveCriteria(d.instance, d.criteria);
  const m = repairModel(d.instance, d.baseAssignment, diagnoseBase(d.instance, d.baseAssignment, criteria));
  const limits = limitsOf(m, criteria);
  const first = optimize(highs, m, limits, null, performance.now() + 5000, 1, null, true).best; // 이동 수 단계만
  const r = optimize(highs, m, limits, first, performance.now() + 5000, 1, null, false);
  assert.equal(r.proven, true);
  assert.equal(r.best.moved, first.moved);
  assert.equal(r.tieBreakProven, true);
  assert.equal(r.best.created, 0, '같은 이동 수에서 새 문제 0건인 답이 있다');
  const whole = await runRepair({ ...d, loadHighs: getHighs });
  verify(whole);
  assert.equal(whole.comparison.prefer.created.length + whole.comparison.burden.created.length, 0);
});

test('2단계를 멈춘 이유는 모두 { code } 꼴이고 켜 둔 종류의 문제만 센다', async () => {
  const d = relate(fixture(), 'PREFER_SEPARATE', 0, 1);
  const run = criteria => runRepair({ ...d, criteria });
  const codes = r => r.stages.soft.skipped.map(s => { assert.equal(typeof s, 'object'); return s.code; });
  assert.deepEqual(codes(await run({ softMoveBudget: 0 })), ['BUDGET']);
  assert.ok(codes(await run({ resolvePreferred: false, relieveBurden: false })).includes('DISABLED'));
  const off = await run({ resolvePreferred: false });
  assert.equal(off.stages.soft.resolvedCount, 0);
  assert.equal(off.comparison.movedStudents.length, 0);
});
