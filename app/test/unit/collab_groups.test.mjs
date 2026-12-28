// collab_groups.test.mjs — '그룹 대 그룹 꼭 다른 반' 관계 단위 시험. 합성(가상) 학생만 쓴다.
// 결과는 변환 함수(convertRelations)나 나누는 자리(splitAt)를 거치지 않고, 시험이 처음 정한 두 그룹 명단으로 직접 다시 센다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runAuto } from '../../src/collab/autoAssign.mjs';
import { analyzeSheet, problemCounts } from '../../src/collab/analysis.mjs';
import { buildInstance } from '../../src/collab/toInstance.mjs';
import { verifyPlan } from '../../src/collab/verifyPlan.mjs';
import { previewMoves, problemKey } from '../../src/collab/swapPreview.mjs';
import { GROUP_SEPARATE, RELATION_LABELS, demoSheet, relationConflict, relationGroups, relationMates, relationProblem } from '../../src/collab/cells.mjs';
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';

const LABEL = RELATION_LABELS[GROUP_SEPARATE];
const groups = (id, left, right, extra = {}) => ({ id, type: GROUP_SEPARATE, members: [...left, ...right], splitAt: left.length, note: '', ...extra });
const plain = (id, type, ...members) => ({ id, type, members, note: '' });
const fixed = (id, member, classNo) => ({ id, type: 'fixed', members: [member], classNo, note: '' });
/** 서로 다른 그룹인데 같은 반인 학생 쌍 */
const clashes = (left, right, classOf) => left.flatMap((a) => right.filter((b) => classOf(a) === classOf(b)).map((b) => `${a}-${b}`));

/** 12명 3반(새 반 = 기초 반 = i%3+1): 1반 s0·s3·s6·s9, 2반 s1·s4·s7·s10, 3반 s2·s5·s8·s11 */
function small(n = 12, k = 3) {
  return Array.from({ length: n }, (_, i) => ({
    id: `s${i}`, prevClass: Math.floor(i / 4) + 1, number: (i % 4) + 1, name: `학생${i}(가상)`, gender: i % 2 ? '여' : '남',
    score: null, grade: 0, note: '', newClass: (i % k) + 1, baseClass: (i % k) + 1,
  }));
}
const FULL3 = { classCount: 3, mode: 'full', scoreKind: 'score' };
const REPAIR3 = { classCount: 3, mode: 'repair', scoreKind: 'score' };
function worker(loadHighs = false) {
  return () => {
    const w = { terminated: false, terminate() { this.terminated = true; } };
    const post = (data) => { if (!w.terminated) w.onmessage?.({ data }); };
    const handle = createEngineHandler(post, { loadHighs });
    w.postMessage = (msg) => handle(msg);
    queueMicrotask(() => post({ type: 'READY' }));
    return w;
  };
}

test('모양 검사: 두 그룹에 1~6명씩, 겹치는 학생·반 번호 없이, 나누는 자리는 이 관계에만', () => {
  const ids = (n, from = 0) => Array.from({ length: n }, (_, i) => `m${from + i}`);
  for (const [left, right] of [[1, 1], [3, 2], [1, 6], [6, 1], [6, 6]]) {
    assert.equal(relationProblem(groups('g', ids(left), ids(right, 10))), null, `${left}:${right}`);
  }
  const ok = groups('g', ['a', 'b'], ['c']);
  for (const bad of [
    { ...ok, splitAt: undefined }, { ...ok, splitAt: 0 }, { ...ok, splitAt: 3 }, { ...ok, splitAt: -1 }, { ...ok, splitAt: 1.5 }, { ...ok, splitAt: '2' },
    { ...ok, classNo: 1 }, { ...ok, note: '가'.repeat(201) },
    groups('g', ids(7), ['x']), groups('g', ['x'], ids(7)), groups('g', ['a', 'b'], ['b']), groups('g', ['a'], []),
    { type: 'must_separate', members: ['a', 'b'], splitAt: 1 }, { type: 'prefer_together', members: ['a', 'b'], splitAt: 1 }, { type: 'fixed', members: ['a'], classNo: 1, splitAt: 1 },
  ]) assert.equal(typeof relationProblem(bad), 'string', JSON.stringify(bad));
  assert.match(relationProblem(groups('g', ['a'], [])), /두 그룹에 학생을 한 명 이상씩/);
  assert.match(relationProblem(groups('g', ids(7), ['x'])), /한 그룹은 6명까지/);
});

test('두 그룹과 상대 학생: 같은 그룹 학생은 상대로 세지 않는다', () => {
  const g = groups('g', ['a', 'b'], ['c', 'd', 'e']);
  assert.deepEqual(relationGroups(g), [['a', 'b'], ['c', 'd', 'e']]);
  assert.deepEqual(relationMates(g, 'a'), ['c', 'd', 'e']);
  assert.deepEqual(relationMates(g, 'e'), ['a', 'b']);
  assert.deepEqual(relationMates(g, 'z'), [], '관계에 없는 학생');
  assert.deepEqual(relationMates(plain('p', 'must_separate', 'a', 'b', 'c'), 'b'), ['a', 'c'], '보통 관계는 함께 든 학생 모두');
  assert.equal(relationGroups({ ...g, splitAt: 5 }), null);
  assert.equal(relationGroups({ type: GROUP_SEPARATE }), null);
});

test('넣기 전 확인: 반대 관계는 어느 학생 쌍이든 막고, 일부만 겹치는 그룹은 허용하며, 똑같은 두 그룹은 막는다', () => {
  const nameOf = (id) => id.toUpperCase();
  const check = (rel, ...relations) => relationConflict(rel, relations, nameOf);
  const g = groups('g', ['a', 'b'], ['c', 'd']);
  assert.equal(check(g), null);
  // 넣는 학생(a)이 아닌 b·d 사이의 '같은 반' 관계도 찾는다
  assert.match(check(g, plain('t', 'must_together', 'd', 'b')), new RegExp(`B과\\(와\\) D 사이에는 이미 '꼭 같은 반' 관계가 있어 '${LABEL}'`));
  assert.match(check(g, plain('t', 'prefer_together', 'a', 'c')), /'되도록 같은 반'/);
  // 같은 그룹 안의 관계, 이미 있는 다른 반 관계는 막지 않는다
  for (const type of ['must_together', 'prefer_together', 'must_separate', 'prefer_separate']) assert.equal(check(g, plain('t', type, 'a', 'b')), null, type);
  assert.equal(check(g, plain('t', 'must_separate', 'a', 'c'), plain('u', 'prefer_separate', 'b', 'd'), fixed('f', 'a', 1)), null);
  // 같은 두 그룹(순서·방향이 달라도), 이미 있는 그룹 관계 안에 모두 든 경우는 막는다
  for (const same of [groups('x', ['a', 'b'], ['c', 'd']), groups('x', ['d', 'c'], ['b', 'a']), groups('x', ['b', 'a', 'z'], ['c', 'd'])]) {
    assert.match(check(g, same), new RegExp(`이미 '${LABEL}' 관계로 나뉘어`));
  }
  assert.equal(check(g, groups('x', ['a'], ['c', 'd'])), null, '새로 떼어 놓는 학생(b)이 있으면 넣을 수 있다');
  assert.equal(check(g, groups('x', ['a', 'c'], ['b', 'd'])), null, '그룹 구성이 달라 a·c 는 아직 떨어지지 않았다');
  // 보통 관계 쪽: 상대 그룹 학생과 '같은 반'은 막고, 같은 그룹 학생과는 넣을 수 있다
  assert.match(check(plain('n', 'must_together', 'a', 'c'), g), new RegExp(`이미 '${LABEL}' 관계가 있어 '꼭 같은 반'`));
  assert.match(check(plain('n', 'prefer_together', 'd', 'b'), g), /D과\(와\) B 사이/);
  assert.equal(check(plain('n', 'must_together', 'a', 'b'), g), null);
  assert.equal(check(plain('n', 'must_separate', 'a', 'c'), g), null);
  // 보통 관계끼리의 기존 규칙은 그대로다
  assert.match(check(plain('n', 'must_separate', 'a', 'b'), plain('o', 'must_separate', 'b', 'a')), /이미 '꼭 다른 반' 관계가 있습니다/);
  assert.match(check(plain('n', 'must_together', 'a', 'b'), plain('o', 'prefer_separate', 'a', 'b')), /함께 넣을 수 없습니다/);
  assert.equal(check(plain('n', 'must_separate', 'a', 'b', 'c'), plain('o', 'must_separate', 'b', 'c')), null, '넣는 학생이 들지 않은 같은 종류의 관계는 예전처럼 막지 않는다');
});

test('넣기 전 확인: 세 명 이상이면 넣는 학생이 들지 않은 쌍의 반대 관계도 막는다', () => {
  const check = (rel, ...relations) => relationConflict(rel, relations, (id) => id.toUpperCase());
  const g = groups('g', ['b', 'b2'], ['c', 'c2']);
  assert.match(check(plain('n', 'must_together', 'a', 'b', 'c'), g), new RegExp(`B과\\(와\\) C 사이에는 이미 '${LABEL}' 관계가 있어 '꼭 같은 반'`));
  assert.equal(check(plain('n', 'must_together', 'a', 'b', 'b2'), g), null, '같은 그룹 두 명과는 같은 반이 될 수 있다');
  assert.match(check(plain('n', 'must_together', 'a', 'b', 'c'), plain('o', 'must_separate', 'c', 'b')), /B과\(와\) C 사이에는 이미 '꼭 다른 반'/);
  assert.match(check(plain('n', 'must_separate', 'a', 'b', 'c', 'd'), plain('o', 'must_together', 'c', 'd')), /C과\(와\) D 사이에는 이미 '꼭 같은 반'/);
  // 넣는 학생의 쌍을 먼저 알린다
  assert.match(check(plain('n', 'must_together', 'a', 'b', 'c'), plain('o', 'must_separate', 'b', 'c'), plain('p', 'must_separate', 'a', 'c')), /^A과\(와\) C/);
});

test('계산 입력: 서로 다른 그룹의 쌍만 만들고, 지워진 학생은 빼며, 한 그룹이 비거나 모양이 틀리면 건너뛰고 알린다', () => {
  const relations = [
    groups('g', ['s0', 's1', 's2'], ['s3', 's4']),
    groups('cut', ['gone1', 's5'], ['s6', 'gone2', 's7']),
    groups('oneSide', ['s8', 's9'], ['gone3']),
    groups('dup', ['s0', 's1'], ['s0']),
    { ...groups('noSplit', ['s0'], ['s1']), splitAt: undefined },
    { ...groups('allLeft', ['s0'], ['s1']), splitAt: 2 },
    { ...groups('notText', ['s0'], ['s1']), members: ['s0', 7, 's1'] },
  ];
  const r = buildInstance({ students: small(), relations });
  assert.equal(r.ok, true, r.message);
  const pairs = (id) => r.instance.relations.filter((x) => x.relationId === id).map((x) => x.members.join('-')).sort();
  assert.deepEqual(pairs('g'), ['s0-s3', 's0-s4', 's1-s3', 's1-s4', 's2-s3', 's2-s4'], '같은 그룹(s0-s1, s3-s4 등)은 묶지 않는다');
  assert.deepEqual(pairs('cut'), ['s5-s6', 's5-s7'], '앞 그룹에서 한 명이 지워져도 나누는 자리가 밀리지 않는다');
  assert.ok(r.instance.relations.every((x) => x.type === 'MUST_SEPARATE' && x.groupKind === 'pair'));
  assert.deepEqual(r.skipped.reducedRelations, ['cut']);
  assert.deepEqual(r.skipped.danglingRelations, ['oneSide'], '남은 두 명은 같은 그룹이라 지킬 조건이 없다');
  assert.deepEqual(r.skipped.invalidRelations.sort(), ['allLeft', 'dup', 'noSplit', 'notText']);
});

test('지금 표의 문제: 서로 다른 그룹의 학생이 같은 반일 때만 쌍마다 한 건, 문장에 관계 종류가 보인다', () => {
  const students = small();
  const a = analyzeSheet({ students, relations: [groups('g', ['s0', 's3', 's1'], ['s6', 's2'])], settings: FULL3 });
  assert.deepEqual(a.plan.problems.hard.map((p) => p.studentIds.join('-')), ['s0-s6', 's3-s6'], '같은 그룹인 s0·s3 이 1반에 함께 있는 것은 문제가 아니다');
  assert.deepEqual(a.plan.problems.hard.map((p) => [p.code, p.relationId, p.classNos]), [['MUST_SEPARATE_VIOLATION', 'g', [1]], ['MUST_SEPARATE_VIOLATION', 'g', [1]]]);
  assert.equal(a.plan.problems.hard[0].text, '학생0(가상)(이전 1반 1번) · 학생6(가상)(이전 2반 3번): 그룹 대 그룹으로 꼭 다른 반이어야 하는데 같은 반(새 1반)에 있습니다.');
  assert.equal(new Set(a.plan.problems.hard.map(problemKey)).size, 2, '쌍마다 다른 문제로 센다');
  assert.equal(problemCounts(a).hard, 2);
  assert.deepEqual(a.input.classes.map((c) => c.relationCount), [1, 1, 0], '이전 반마다 관계 1건으로 센다');
  // 보통 '꼭 다른 반'의 문장은 그대로다
  const b = analyzeSheet({ students, relations: [plain('p', 'must_separate', 's0', 's3')], settings: FULL3 });
  assert.match(b.plan.problems.hard[0].text, /꼭 다른 반이어야 하는데\(필수 분리\) 같은 반/);
});

test('옮기기 미리 보기: 상대 그룹이 있는 반으로는 막고, 같은 그룹이 있는 반으로는 옮길 수 있다', () => {
  const students = small();
  const swap = (relations) => previewMoves({ students, relations, settings: FULL3, moves: [{ studentId: 's0', from: 1, to: 2 }, { studentId: 's1', from: 2, to: 1 }] });
  const blocked = swap([groups('g', ['s0'], ['s4', 's7'])]);
  assert.deepEqual([blocked.ok, blocked.verdict], [false, 'BLOCKED']);
  assert.deepEqual(blocked.hard.introduced.map(problemKey), ['MUST_SEPARATE_VIOLATION|g|s0,s4', 'MUST_SEPARATE_VIOLATION|g|s0,s7']);
  const free = swap([groups('g', ['s0', 's4', 's7'], ['s2'])]);
  assert.deepEqual([free.ok, free.verdict], [true, 'OK']);
});

test('자동 편성: 그룹 4명과 1명을 3개 반에서 나눈다(네 명 모두 서로 떼어 놓는 관계였다면 불가능한 인원)', async () => {
  const left = ['s0', 's1', 's2', 's3'], right = ['s4'];
  for (const [settings, loadHighs] of [[{ ...FULL3 }, false], [{ ...REPAIR3 }, false], [{ ...REPAIR3 }, true]]) {
    const students = small();
    const relations = [groups('g', left, right)];
    assert.deepEqual(clashes(left, right, (id) => students.find((s) => s.id === id).newClass), ['s1-s4'], '처음에는 어긋나 있다');
    const r = await runAuto({ students, relations, settings }, { workerFactory: worker(loadHighs), timeLimitMs: 2000 });
    assert.equal(r.ok, true, `${settings.mode}: ${r.message}`);
    assert.deepEqual(clashes(left, right, (id) => r.assignment[id]), [], settings.mode);
    assert.equal(r.summary.hardAfter, 0);
  }
});

test('자동 편성(가상 136명 5반): 전체·보정·학급 수 변경에서 6명 대 6명 그룹을 다른 관계와 함께 지킨다', async () => {
  const d = demoSheet();
  const students = d.students.map((s, i) => ({ id: `d${i}`, ...s }));
  const relations = d.relations.map((r, j) => ({ id: `r${j}`, type: r.type, members: r.memberIdx.map((i) => `d${i}`), ...(r.classNo ? { classNo: r.classNo } : {}), note: '' }));
  const used = new Set(relations.flatMap((r) => r.members));
  const free = students.map((s) => s.id).filter((id) => !used.has(id)).filter((_, i) => i % 9 === 0);
  const left = free.slice(0, 6), right = free.slice(6, 12);
  assert.equal(right.length, 6);
  assert.ok(clashes(left, right, (id) => students.find((s) => s.id === id).newClass).length > 0, '처음에는 어긋나 있어야 시험이 뜻을 가진다');
  relations.push(groups('g', left, right));
  for (const settings of [
    { classCount: 5, mode: 'full', scoreKind: 'rank' }, { classCount: 5, mode: 'repair', scoreKind: 'rank' }, { classCount: 7, mode: 'repair', scoreKind: 'rank' },
  ]) {
    const r = await runAuto({ students, relations, settings }, { workerFactory: worker(true), timeLimitMs: 6000 });
    assert.equal(r.ok, true, `${settings.mode} ${settings.classCount}: ${r.message}`);
    assert.deepEqual(clashes(left, right, (id) => r.assignment[id]), [], `${settings.mode} ${settings.classCount}`);
    assert.equal(r.summary.hardAfter, 0);
  }
});

test('독립 검증: 상대 그룹과 같은 반인 결과는 쓰지 않는다', () => {
  const students = small();
  const relations = [groups('g', ['s0', 's1'], ['s5', 's4'])];
  const hard = verifyPlan({ students, relations, settings: FULL3 }).hard;
  assert.deepEqual(hard.map((p) => p.studentIds), [['s1', 's4']]);
});

test('보정 기준에 막혔을 때: 어긋난 그룹 관계를 한 줄로, 지금 같은 반인 학생만 알린다', async () => {
  // 1반 남학생 s0·s6 이 서로 다른 그룹인데, 다른 반 남학생이 모두 고정이라 남녀 수를 그대로 둔 채로는 옮길 수 없다. s2·s1 은 그룹에 들었지만 어긋나지 않았다.
  const locked = [['s4', 2], ['s10', 2], ['s2', 3], ['s8', 3]].map(([id, c]) => fixed(`f${id}`, id, c));
  const run = (...relations) => runAuto({ students: small(), relations: [...relations, ...locked], settings: REPAIR3 }, { workerFactory: worker(), timeLimitMs: 3000 });
  const about = (r) => { assert.equal(r.status, 'BLOCKED_BY_CRITERIA', r.message); return r.diagnosis.lines.filter((l) => l.includes('같은 반')); };
  const line = '학생0(가상)(이전 1반 1번) ↔ 학생6(가상)(이전 2반 3번): 그룹 대 그룹으로 꼭 다른 반이어야 하는데 같은 반인 학생이 있습니다.';
  assert.deepEqual(about(await run(groups('g', ['s0', 's2'], ['s6', 's1']))), [line]);
  // 같은 두 학생에게 보통 관계도 있으면 그 줄도 남는다
  const both = about(await run(groups('g', ['s0', 's2'], ['s6', 's1']), plain('p', 'must_separate', 's0', 's6')));
  assert.deepEqual([both.length, both.filter((l) => l === line).length, both.filter((l) => l.includes('필수 분리 학생이 같은 반입니다')).length], [2, 1, 1], both.join('\n'));
});

test('불가능한 조건: 원인을 학생 쌍이 아니라 그룹 관계 한 줄로 알리고, 함께 걸린 반 고정도 모두 보인다', async () => {
  // 앞 그룹 세 명이 3개 반에 한 명씩 고정 → 상대 그룹은 갈 반이 없다
  const relations = [
    groups('g', ['s0', 's1', 's2'], ['s3', 's4']),
    fixed('f0', 's0', 1), fixed('f1', 's1', 2), fixed('f2', 's2', 3),
  ];
  for (const loadHighs of [false, true]) {
    const r = await runAuto({ students: small(), relations, settings: REPAIR3 }, { workerFactory: worker(loadHighs), timeLimitMs: 4000 });
    assert.deepEqual([r.ok, r.status], [false, 'INFEASIBLE'], r.message);
    const lines = r.diagnosis.lines;
    const about = lines.filter((l) => l.includes('그룹 대 그룹'));
    assert.equal(about.length, 2, `조건 한 줄 + 결정할 일 한 줄\n${lines.join('\n')}`);
    assert.equal(about[0], '학생0(가상)(이전 1반 1번) · 학생1(가상)(이전 1반 2번) · 학생2(가상)(이전 1반 3번) ↔ 학생3(가상)(이전 1반 4번) · 학생4(가상)(이전 2반 1번): 그룹 대 그룹으로 꼭 다른 반이어야 함');
    assert.match(about[1], /'그룹 대 그룹 꼭 다른 반' 관계를 지우거나 그룹의 학생을 줄일지 정해 주세요/);
    assert.ok(!lines.some((l) => l.includes('되도록')), '그룹 관계에는 되도록이 없다');
    for (const [name, cls] of [['학생0', 1], ['학생1', 2], ['학생2', 3]]) {
      assert.ok(lines.some((l) => l.startsWith(name) && l.includes(`새 ${cls}반에 고정`)), `${name} 고정 조건\n${lines.join('\n')}`);
    }
    assert.equal(lines.length, 8, lines.join('\n'));
  }
  // 전체 자동에서도 불가능으로 끝난다
  const full = await runAuto({ students: small(), relations, settings: FULL3 }, { workerFactory: worker(true), timeLimitMs: 800 });
  assert.deepEqual([full.ok, full.status], [false, 'INFEASIBLE']);
  // 두 그룹의 학생을 같은 반에 고정하면 어느 두 학생인지 알린다
  const same = await runAuto({ students: small(), relations: [groups('g', ['s0', 's1'], ['s2', 's3']), fixed('a', 's1', 2), fixed('b', 's3', 2)], settings: FULL3 }, { workerFactory: worker(), timeLimitMs: 800 });
  assert.equal(same.status, 'INFEASIBLE');
  assert.match(same.diagnosis.lines.join('\n'), /학생1\(가상\).*학생3\(가상\).*꼭 다른 반이어야 하는데.*둘 다 새 2반에 고정/);
});
