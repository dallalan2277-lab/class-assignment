// collab_import_relations.test.mjs — 명단 파일에 함께 든 그룹 시트와 표시 열 읽기. 합성(가상) 자료만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseForSheet } from '../../src/collab/importSheet.mjs';
import { buildRelations, readYesNo } from '../../src/collab/importRelations.mjs';
import { RELATION_LABELS, relationProblem } from '../../src/collab/cells.mjs';
import { convertRelations } from '../../src/collab/toInstance.mjs';
import { runAuto } from '../../src/collab/autoAssign.mjs';
import { createEngineHandler } from '../../src/worker/engine.worker.mjs';

const HEAD = ['학년', '학반', '번호', '성명', '성별', '성적', '다문화', '특수반', '구여친/구남친', '동명이인', '고정 반'];
const GROUP_HEAD = ['그룹명', ...Array.from({ length: 10 }, (_, i) => `학생${i + 1}`)];
const APART = '떨어뜨려야_할_학생_그룹', TOGETHER = '친한친구_같은반';
/** 가상 학생 n명: 한 반에 8명씩, 이름은 가상1·가상2… */
const people = (n, patch = {}) => Array.from({ length: n }, (_, i) => {
  const s = { name: `가상${i + 1}`, gender: i % 2 ? '여' : '남', multi: 'X', special: 'X', ex: '', dup: '', fixed: '', ...patch[i + 1] };
  return [1, Math.floor(i / 8) + 1, (i % 8) + 1, s.name, s.gender, 100 - i, s.multi, s.special, s.ex, s.dup, s.fixed];
});
function workbook(tabs, hidden = []) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of [...tabs, ...hidden]) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  wb.Workbook = { Sheets: wb.SheetNames.map((name) => ({ name, Hidden: hidden.some(([h]) => h === name) ? 1 : 0 })) };
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}
const parse = (tabs, hidden) => parseForSheet(workbook(tabs, hidden), { XLSX });
const roster = (n, patch, head = HEAD) => ['학생명렬', [head, ...people(n, patch)]];
const ids = (p) => p.relations.map((r) => [r.type, r.members.map((i) => p.rows[i].name)]);
const warns = (p) => p.issues.filter((i) => i.severity === 'warn');
/** 엔진이 받는 '꼭 다른 반' 학생 쌍 전부 */
const apartPairs = (relations, n) => {
  const { relations: out } = convertRelations(relations.map((r, i) => ({ ...r, id: `r${i}`, members: r.members.map(String) })), new Set(Array.from({ length: n }, (_, i) => String(i))));
  return new Set(out.filter((r) => r.type === 'MUST_SEPARATE').flatMap((r) => r.members.flatMap((a, i) => r.members.slice(i + 1).map((b) => [a, b].sort((x, y) => x - y).join('-')))));
};

test('반편성 시트 모양 그대로: 명단·표시·그룹을 읽고, 안내 시트와 숨긴 시트는 건너뛴다', async () => {
  const p = await parse([
    roster(12, { 1: { multi: 'O' }, 2: { special: 'o' }, 3: { multi: 'O', special: 'O' }, 4: { ex: '가상9' }, 5: { fixed: 3 } }),
    [APART, [GROUP_HEAD, ['사유(가상)', '가상1', '가상2', '가상10'], []]],
    [TOGETHER, [GROUP_HEAD, ['친구(가상)', '가상3', '가상11']]],
    ['입력 설명서', [['반편성 시스템 사용 설명서'], [], ['다문화', '특수반', '구여친/구남친', '동명이인', '고정 반']]],
  ], [
    ['히스토리(DB)', [['Timestamp', 'Name', 'Summary', 'JSON_Data'], ['2026-12-28', '저장 1', '요약', '{}']]],
    ['편성조건', [['항목', '값'], ['반 개수', 6]]],
  ]);
  assert.equal(p.ok, true, JSON.stringify(p.issues));
  assert.deepEqual([p.kind, p.scoreKind, p.rows.length], ['roster', 'score', 12]);
  assert.deepEqual(p.rows[0], { prevClass: 1, number: 1, name: '가상1', gender: '남', score: 100, baseClass: null, multicultural: true });
  assert.deepEqual(p.rows.map((r) => [r.multicultural ?? false, r.specialClass ?? false]).slice(0, 4), [[true, false], [false, true], [true, true], [false, false]]);
  assert.deepEqual(ids(p), [
    ['must_separate', ['가상1', '가상2', '가상10']], ['must_together', ['가상3', '가상11']], ['couple', ['가상4', '가상9']], ['fixed', ['가상5']],
  ]);
  assert.equal(p.relations.at(-1).classNo, 3);
  assert.deepEqual(warns(p), []);
  assert.deepEqual(p.issues.map((i) => [i.message, i.ref?.sheet]), [
    ["시트 이름을 보고 줄마다 '꼭 다른 반'으로 읽었습니다.", APART], ["시트 이름을 보고 줄마다 '꼭 같은 반'으로 읽었습니다.", TOGETHER],
    ['학생 명단이 아닌 시트는 읽지 않았습니다: 히스토리(DB), 편성조건, 입력 설명서', undefined],
  ]);
  assert.ok(!JSON.stringify(p).includes('사유(가상)'), '그룹명은 가져오지 않는다');
});

test('보이는 시트에 이름 열만 있으면 여전히 막고, 숨긴 시트라도 학생 명단이면 읽는다', async () => {
  const history = ['기록', [['Timestamp', 'Name', 'Summary'], ['2026-12-28', '저장 1', '요약']]];
  const visible = await parse([roster(2), history]);
  assert.equal(visible.ok, false);
  assert.deepEqual([visible.rows, visible.relations], [[], []]);
  const hidden = await parse([['안내', [['설명'], ['글']]]], [roster(2)]);
  assert.deepEqual([hidden.ok, hidden.rows.length], [true, 2]);
});

test('한 줄에 7명·13명이면 나눠 담아도 모든 쌍을 꼭 다른 반으로 두고, 새 반이 모자랄 수 있다고 알린다', async () => {
  for (const n of [2, 6, 7, 12, 13]) {
    const names = Array.from({ length: n }, (_, i) => `가상${i + 1}`);
    const p = await parse([roster(16), [APART, [GROUP_HEAD, ['', ...names]]]]);
    for (const r of p.relations) assert.equal(relationProblem({ ...r, members: r.members.map(String) }), null, `${n}명: 저장할 수 있는 모양`);
    assert.equal(apartPairs(p.relations, 16).size, n * (n - 1) / 2, `${n}명`);
    assert.equal(warns(p).filter((i) => i.message.includes(`새 반이 ${n}개보다 적으면`)).length, n > 6 ? 1 : 0, `${n}명`);
  }
});

test('같은 반 8명은 고리로 이어 담는다', async () => {
  const p = await parse([roster(16), [TOGETHER, [GROUP_HEAD, ['', ...Array.from({ length: 8 }, (_, i) => `가상${i + 1}`)]]]]);
  assert.deepEqual(p.relations.map((r) => [r.type, r.members]), [['must_together', [0, 1, 2, 3, 4, 5]], ['must_together', [0, 6, 7]]]);
});

test('이름 맞추기: 띄어쓰기·이름(반-번호)·한 칸에 여러 명, 명단에 없는 이름은 시트와 줄을 알린다', async () => {
  const p = await parse([roster(12, { 7: { ex: '-, 가상8, 가상9' }, 10: { ex: '가상11 가상12' } }),
    [APART, [GROUP_HEAD, ['', '가상 1', '가상2(1-2)', '가상3 (이전 1반 3번)', '가상4 1-4', '없는이름', '가상5(2-1)']]]]);
  assert.deepEqual(ids(p), [
    ['must_separate', ['가상1', '가상2', '가상3', '가상4']],
    ['couple', ['가상7', '가상8']], ['couple', ['가상7', '가상9']], ['couple', ['가상10', '가상11']], ['couple', ['가상10', '가상12']],
  ]);
  assert.deepEqual(warns(p).map((i) => [i.message.replace(/ 넣지 않았습니다.*/, ''), i.ref]),
    [["'없는이름' 학생을 명단에서 찾지 못해", { sheet: APART, row: 2 }], ["'가상5(2-1)'에 적힌 반·번호가 명단과 달라", { sheet: APART, row: 2 }]]);
});

test('반·번호를 틀리게 적었거나 숫자만 적은 칸은 그 자리의 다른 학생으로 읽지 않고 알린다', async () => {
  for (const cell of ['가상5 (2-1)', '가상5 2-1', '가상5(2반 1번)', '가상5(1학년 2반)', '(2-1)', '2-1', '가상1 1-1 가상5 2-1']) {
    const p = await parse([roster(12), [APART, [GROUP_HEAD, ['', cell, '가상3', '가상4']]]]);
    assert.deepEqual([ids(p), warns(p).length], [[['must_separate', ['가상3', '가상4']]], 1], cell);
  }
});

test('이름 옆 숫자: 학년 열과 맞으면 학년-반으로도 읽고, 두 가지로 읽히면 누구인지 정하지 않는다', async () => {
  // 가상가: 1반 1번과 2반 1번, 가상나: 1반 2번과 2반 2번
  const same = { 1: { name: '가상가' }, 9: { name: '가상가' }, 2: { name: '가상나' }, 10: { name: '가상나' } };
  const pick = async (text) => {
    const p = await parse([roster(12, { ...same, 5: { ex: text } })]);
    return p.relations.filter((r) => r.type === 'couple').map((r) => r.members[1]);
  };
  for (const [text, want] of [['가상가(1-2)', [8]], ['가상가(1학년 2반)', [8]], ['가상가(1-2반)', [8]], ['가상가(2-1)', [8]], ['가상가(1반 1번)', [0]],
    ['가상나(1-1)', [1]], ['가상나(1-2)', []], ['가상나(1반 2번)', [1]], ['가상나(2학년 2반)', []], ['가상가(3-2)', []]]) assert.deepEqual(await pick(text), want, text);
});

test('외국인 이름의 가운뎃점은 이름으로 읽고, 두 학생 사이의 가운뎃점은 나눈다', async () => {
  const p = await parse([roster(12, { 1: { name: '마리아·가상' } }), [APART, [GROUP_HEAD, ['', '가상2, 마리아·가상'], ['', '가상3·가상4']]]]);
  assert.deepEqual([ids(p), warns(p)], [[['must_separate', ['가상2', '마리아·가상']], ['must_separate', ['가상3', '가상4']]], []]);
});

test('같은 이름이 둘: 떼어 놓는 줄에는 모두, 같은 반·남친/여친에는 넣지 않고 알린다', async () => {
  const same = { 1: { name: '가상가' }, 9: { name: '가상가' }, 3: { ex: '가상가' }, 4: { ex: '가상가(2-1)' } };
  const p = await parse([roster(12, same, HEAD.map((h) => (h === '동명이인' ? '비고' : h))),
    [APART, [GROUP_HEAD, ['', '가상가', '가상2']]], [TOGETHER, [GROUP_HEAD, ['', '가상가', '가상5']]]]);
  assert.deepEqual(p.relations.map((r) => [r.type, r.members]), [['must_separate', [0, 8, 1]], ['couple', [3, 8]]]);
  const messages = warns(p).filter((i) => i.ref?.sheet).map((i) => i.message);
  assert.equal(messages.filter((m) => /2명이라 모두 넣었습니다/.test(m)).length, 1);
  assert.equal(messages.filter((m) => /2명이라 누구인지 알 수 없어/.test(m)).length, 2);
});

test('남친/여친: 서로 적어도 한 번만 넣고, 이미 꼭 다른 반이어도 남기며, 꼭 같은 반이면 넣지 않고 알린다', async () => {
  const p = await parse([roster(12, { 1: { ex: '가상2' }, 2: { ex: '가상1' }, 3: { ex: '가상4' }, 5: { ex: '가상6' }, 7: { ex: '가상7' }, 8: { ex: 'X' } }),
    [APART, [GROUP_HEAD, ['', '가상3', '가상4']]], [TOGETHER, [GROUP_HEAD, ['', '가상5', '가상6']]]]);
  assert.deepEqual(ids(p), [
    ['must_separate', ['가상3', '가상4']], ['must_together', ['가상5', '가상6']], ['couple', ['가상1', '가상2']], ['couple', ['가상3', '가상4']],
  ]);
  assert.deepEqual(warns(p).map((i) => i.message), [`가상5(1반 5번)과(와) 가상6(1반 6번)은(는) '꼭 같은 반'이라 '${RELATION_LABELS.couple}' 관계는 넣지 않았습니다.`]);
});

test('동명이인 열이 있으면 이름이 같은 학생끼리 되도록 다른 반으로 두고, 이미 꼭 다른 반인 쌍은 또 넣지 않는다', async () => {
  const same = { 1: { name: '가상가', dup: 'O' }, 9: { name: '가상 가', dup: 'O' }, 10: { name: '가상가' } };
  const p = await parse([roster(12, same), [APART, [GROUP_HEAD, ['', '가상가(1-1)', '가상 가(2-1)']]]]);
  assert.deepEqual(p.relations, [
    { type: 'must_separate', members: [0, 8] },
    { type: 'prefer_separate', members: [0, 9], note: '동명이인' }, { type: 'prefer_separate', members: [8, 9], note: '동명이인' },
  ]);
  const couple = await parse([roster(12, { ...same, 1: { ...same[1], ex: '가상가(2-1)' } })]);
  assert.deepEqual(couple.relations.map((r) => [r.type, r.members]), [['couple', [0, 8]], ['prefer_separate', [0, 9]], ['prefer_separate', [8, 9]]], '남친/여친인 쌍에 겹쳐 넣지 않는다');
  const without = await parse([roster(12, same, HEAD.filter((h) => h !== '동명이인'))]);
  assert.deepEqual(without.relations.filter((r) => r.type === 'prefer_separate'), []);
});

test('고정 반: 숫자와 N반을 읽고, 없는 반 번호는 알린다. 같은 반이면서 다른 반인 두 학생도 알린다', async () => {
  const p = await parse([roster(12, { 1: { fixed: '2반' }, 2: { fixed: '99' }, 3: { fixed: 'X' } }),
    [APART, [GROUP_HEAD, ['', '가상5', '가상6']]], [TOGETHER, [GROUP_HEAD, ['', '가상5', '가상6', '가상7']]]]);
  assert.deepEqual(p.relations.filter((r) => r.type === 'fixed'), [{ type: 'fixed', members: [0], classNo: 2 }]);
  assert.deepEqual(warns(p).map((i) => [i.ref.sheet, i.ref.row]), [['학생명렬', 3], [TOGETHER, 2]]);
  assert.match(warns(p)[1].message, /'꼭 같은 반'이면서 '꼭 다른 반'/);
});

test('시트 이름으로 뜻을 알 수 없는 그룹 시트는 추측하지 않고, 학생이 한 명뿐인 줄은 관계를 만들지 않는다', async () => {
  for (const name of ['학생 그룹', '같은반 안되는 학생', '분리·같은반', '같은반 불가', '같은반_X', '같은반(X)', '같은반 제외', '같은반 피할 학생', '분리 불가']) {
    const p = await parse([roster(4), [name, [GROUP_HEAD, ['', '가상1', '가상2']]]]);
    assert.deepEqual([p.ok, p.relations, warns(p).length, warns(p)[0].ref], [true, [], 1, { sheet: name, row: 1 }], name);
  }
  for (const [name, type] of [['피해학생 분리', 'must_separate'], ['다른 반 대상 학생', 'must_separate'], ['같은 반 학생', 'must_together'], ['친한친구', 'must_together']]) {
    const p = await parse([roster(4), [name, [GROUP_HEAD, ['', '가상1', '가상2']]]]);
    assert.deepEqual([p.relations.map((r) => r.type), warns(p)], [[type], []], name);
  }
  const p = await parse([roster(4), [APART, [GROUP_HEAD, ['', '가상1'], ['', '-', '없음'], ['', '가상1', '가상1']]]]);
  assert.deepEqual([p.relations, warns(p).map((i) => i.ref.row)], [[], [2, 4]]);
});

test('O/X 칸: 여러 표기를 읽고, 알 수 없는 글자는 표시하지 않고 알린다', async () => {
  for (const v of ['O', 'o', '○', 'ㅇ', '예', 'TRUE', true, 1, ' v ']) assert.equal(readYesNo(v), true, String(v));
  for (const v of ['X', 'x', '×', '', null, undefined, '-', '아니오', 'FALSE', false, 0, '해당 없음']) assert.equal(readYesNo(v), false, String(v));
  for (const v of ['OX', '?', '베트남', 2]) assert.equal(readYesNo(v), null, String(v));
  const p = await parse([roster(3, { 2: { multi: '?' } })]);
  assert.equal(p.ok, true);
  assert.deepEqual([p.rows.some((r) => r.multicultural), warns(p).map((i) => i.ref)], [false, [{ sheet: '학생명렬', row: 3 }]]);
});

test('새 반까지 정해진 명단에서도 표시와 관계 열을 읽고, 제외한 학생의 표시는 보지 않는다', async () => {
  const plan = await parseForSheet('반,번호,이름,성별,새 반,다문화,남친/여친\n1,1,가상가,남,2,O,가상나\n1,2,가상나,여,1,,');
  assert.deepEqual([plan.kind, plan.rows[0].multicultural, plan.rows[1].multicultural, ids(plan)], ['basePlan', true, undefined, [['couple', ['가상가', '가상나']]]]);
  const left = await parseForSheet('반,번호,이름,성별,제외,특수반\n1,1,가상가,남,O,?\n1,2,가상나,여,,O');
  assert.deepEqual([left.ok, left.rows.length, left.rows[0].specialClass, warns(left)], [true, 1, true, []]);
});

test('관계로 바꾸기: 그룹도 표시도 없으면 아무것도 만들지 않는다', () => {
  assert.deepEqual(buildRelations([{ name: '가상가', prevClass: 1, number: 1 }], []), { relations: [], issues: [] });
});

test('가져온 명단으로 자동 편성하면 꼭 지킬 관계를 모두 지키고 남친/여친도 갈라 놓는다', async () => {
  const p = await parse([roster(24, { 1: { ex: '가상2', multi: 'O' }, 3: { ex: '가상12' }, 5: { fixed: 2 } }),
    [APART, [GROUP_HEAD, ['', '가상1', '가상3', '가상9'], ['', '가상2', '가상4']]], [TOGETHER, [GROUP_HEAD, ['', '가상6', '가상14']]]]);
  assert.deepEqual(warns(p), []);
  const students = p.rows.map((r, i) => ({ id: `s${i}`, grade: 0, note: '', newClass: null, ...r }));
  const relations = p.relations.map((r, i) => ({ ...r, id: `r${i}`, members: r.members.map((m) => `s${m}`) }));
  const workerFactory = () => {
    const w = { terminated: false, terminate() { this.terminated = true; } };
    const post = (data) => { if (!w.terminated) w.onmessage?.({ data }); };
    w.postMessage = createEngineHandler(post, { loadHighs: false });
    queueMicrotask(() => post({ type: 'READY' }));
    return w;
  };
  const r = await runAuto({ students, relations, settings: { classCount: 3, mode: 'full', scoreKind: 'score' } }, { workerFactory, timeLimitMs: 2000 });
  assert.equal(r.ok, true, r.message);
  const at = (i) => r.assignment[`s${i}`];
  for (const rel of p.relations) {
    if (rel.type === 'fixed') assert.equal(at(rel.members[0]), rel.classNo);
    else assert.equal(new Set(rel.members.map(at)).size, rel.type === 'must_together' ? 1 : rel.members.length, rel.type);
  }
  assert.deepEqual([r.summary.hardAfter, r.summary.preferAfter], [0, 0]);
});
