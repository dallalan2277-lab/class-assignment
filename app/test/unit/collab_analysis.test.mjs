// collab_analysis.test.mjs — 지금 표 분석(analysis.mjs) 단위 시험. 합성(가상) 학생만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeSheet, problemCounts, sheetNames } from '../../src/collab/analysis.mjs';
import { demoSheet } from '../../src/collab/cells.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, '..', '..', 'src');

test('학업 상·중·하: 학년을 석차순으로 3등분한 인원을 반마다 센다(성적이 없으면 null)', () => {
  const { students, classCount } = demoSheet();
  const rows = students.map((s, i) => ({ ...s, id: `s${String(i).padStart(3, '0')}` }));
  const settings = { classCount, mode: 'full', scoreKind: 'rank' };
  const { classes } = analyzeSheet({ students: rows, settings }).plan;
  const total = [0, 1, 2].map(b => classes.reduce((n, c) => n + c.bands[b], 0));
  assert.deepEqual(total, [46, 45, 45]); // 136명: floor(i*3/136)
  for (const c of classes) {
    assert.equal(c.bands[0] + c.bands[1] + c.bands[2], c.size);
    // 석차는 작은 수가 상위: 1~46등이 상
    const top = rows.filter(s => s.newClass === c.classNo && s.score <= 46).length;
    const low = rows.filter(s => s.newClass === c.classNo && s.score > 91).length;
    assert.deepEqual([c.bands[0], c.bands[2]], [top, low]);
  }
  // 성적(높을수록 상위)으로 읽으면 상·하가 뒤집힌다
  const asScore = analyzeSheet({ students: rows, settings: { ...settings, scoreKind: 'score' } }).plan.classes;
  assert.deepEqual(asScore.map(c => c.bands[0]), classes.map(c => rows.filter(s => s.newClass === c.classNo && s.score > 90).length));
  // 성적이 빈 학생은 세지 않고, 한 명도 없으면 null
  const partial = rows.map((s, i) => (i === 0 ? { ...s, score: null } : s));
  const first = analyzeSheet({ students: partial, settings }).plan.classes.find(c => c.classNo === partial[0].newClass);
  assert.equal(first.bands[0] + first.bands[1] + first.bands[2], first.size - 1);
  const none = analyzeSheet({ students: rows.map(s => ({ ...s, score: null })), settings }).plan.classes;
  assert.ok(none.every(c => c.bands === null));
});

test('-4 등급의 음의 합계와 총합, 같은 반에 둘이면 지도 부담 표시', () => {
  const students = small();
  const plan = () => analyzeSheet({ students, settings: { classCount: 3, mode: 'full' } }).plan;
  students[0].grade = -4;
  const c = plan().classes[0];
  assert.deepEqual([c.gradeCounts[-4], c.negSum, c.totalScore], [1, -4, -4]);
  students[3].grade = -4;
  assert.ok(plan().problems.burden.some(p => p.classNos.includes(1) && p.text.includes('-4 등급')));
});

function demo() {
  const d = demoSheet();
  const students = d.students.map((s, i) => ({ id: `d${i}`, ...s }));
  const relations = d.relations.map((r, j) => ({ id: `r${j}`, type: r.type, members: r.memberIdx.map((i) => `d${i}`), ...(r.classNo ? { classNo: r.classNo } : {}), note: r.note }));
  return { students, relations };
}
function small(n = 12, k = 3) {
  return Array.from({ length: n }, (_, i) => ({
    id: `s${i}`, prevClass: Math.floor(i / 4) + 1, number: (i % 4) + 1, name: `학생${i}(가상)`, gender: i % 2 ? '여' : '남',
    score: null, grade: 0, note: '', newClass: (i % k) + 1, baseClass: (i % k) + 1,
  }));
}
const FULL3 = { classCount: 3, mode: 'full', scoreKind: 'score' };
/** 가상 300명 10반 + 관계 60건(학년 규모 성능 시험용). */
function big() {
  const students = Array.from({ length: 300 }, (_, i) => ({
    id: `b${i}`, prevClass: Math.floor(i / 30) + 1, number: (i % 30) + 1, name: `가상학생${String(i + 1).padStart(3, '0')}`,
    gender: (i * 7) % 2 ? '여' : '남', score: 40 + ((i * 37) % 60), grade: ((i * 5) % 7) - 3, note: '', newClass: ((i * 3) % 10) + 1, baseClass: ((i * 3) % 10) + 1,
  }));
  const relations = [];
  for (let j = 0; j < 30; j++) relations.push({ id: `ms${j}`, type: 'must_separate', members: [`b${j * 7}`, `b${(j * 7 + 10) % 300}`], note: '' });
  for (let j = 0; j < 10; j++) relations.push({ id: `mt${j}`, type: 'must_together', members: [`b${j * 11 + 1}`, `b${j * 11 + 2}`, `b${j * 11 + 3}`], note: '' });
  for (let j = 0; j < 20; j++) relations.push({ id: `p${j}`, type: j % 2 ? 'prefer_separate' : 'prefer_together', members: [`b${j * 13 + 5}`, `b${j * 13 + 9}`], note: '' });
  return { students, relations, settings: { classCount: 10, mode: 'repair', scoreKind: 'score' } };
}

test('analysis 는 core/engine 을 (간접으로도) import 하지 않는다', () => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+['"](\.[^'"]+)['"]/gm)) walk(path.resolve(path.dirname(file), m[1]));
  };
  walk(path.join(SRC, 'collab', 'analysis.mjs'));
  const files = [...seen].map((f) => path.relative(SRC, f).replaceAll('\\', '/'));
  assert.ok(files.includes('core/validator/repairCheck.mjs'));
  assert.deepEqual(files.filter((f) => f.startsWith('core/engine') || f.startsWith('worker/') || /xlsx/i.test(f)), [], files.join(', '));
});

test('가상 136명 보정 연습 표: 꼭 고칠 문제·되도록 조건·반별 현황·기초 대비', () => {
  const sheet = { ...demo(), settings: { classCount: 5, mode: 'repair', scoreKind: 'rank' } };
  const a = analyzeSheet(sheet);
  assert.equal(a.total, 136);
  assert.equal(a.plan.assigned, 136);
  assert.deepEqual(a.plan.problems.hard.map((p) => p.code).sort(), ['MUST_SEPARATE_VIOLATION', 'MUST_TOGETHER_VIOLATION']);
  assert.deepEqual(a.plan.problems.prefer.map((p) => p.code), ['PREFER_SEPARATE_BROKEN']);
  const sep = a.plan.problems.hard.find((p) => p.code === 'MUST_SEPARATE_VIOLATION');
  assert.equal(sep.studentIds.length, 2);
  assert.equal(sep.relationId, 'r0');
  assert.equal(sep.classNos.length, 1);
  assert.match(sep.text, /꼭 다른 반이어야 하는데\(필수 분리\) 같은 반\(새 \d반\)에 있습니다/);
  assert.deepEqual(a.plan.classes.map((c) => c.size), [28, 27, 27, 27, 27]);
  assert.equal(a.plan.classes.reduce((s, c) => s + c.M, 0), 67);
  assert.ok(a.plan.classes.every((c) => c.unreviewed === 0));
  // 기초 배정은 석차까지 고르게 나눈 것이라 다섯 반 평균 석차가 모두 68.5등 안팎이다.
  assert.deepEqual(a.plan.classes.map(c => c.scoreMean), [1918 / 28, 1849 / 27, 1850 / 27, 1849 / 27, 1850 / 27]);
  assert.equal(Object.values(a.plan.classes[0].gradeCounts).reduce((x, y) => x + y, 0), 28);
  assert.deepEqual(a.plan.compare, { total: 136, kept: 136, moved: 0, movedStudents: [] });
  assert.equal(a.canRun.ok, true);
  assert.deepEqual(a.input.classes.map((c) => [c.prevClass, c.total, c.gradeDone]), [[1, 28, 28], [2, 27, 27], [3, 27, 27], [4, 27, 27], [5, 27, 27]]);
  assert.ok(a.input.classes.some((c) => c.relationCount > 0));
  assert.deepEqual(problemCounts(a), { hard: 2, prefer: 1, burden: a.plan.problems.burden.length });
});

test('문장에는 학생 이름·반·관계 종류만: 등급·성적·메모·낙인 표현 없음', () => {
  const { students, relations } = demo();
  for (const [i, s] of students.entries()) { s.score = 900 + (i % 7) / 10; s.note = `비밀메모${i}`; s.grade = i % 9 === 0 ? -3 : 0; }
  const a = analyzeSheet({ students, relations, settings: { classCount: 5, mode: 'repair', scoreKind: 'score' } });
  const all = [...a.plan.problems.hard, ...a.plan.problems.prefer, ...a.plan.problems.burden, ...a.canRun.blockers];
  assert.ok(a.plan.problems.burden.length > 0, '-3 학생이 몰린 반이 있어야 시험이 뜻을 가진다');
  const text = all.map((p) => p.text).join('\n');
  assert.doesNotMatch(text, /비밀메모|90\d|[+-]?3등급|등급|성적|석차|점/);
  assert.doesNotMatch(text, /문제 ?학생|문제아|요주의/);
  for (const p of a.plan.problems.burden) assert.deepEqual(p.studentIds, [], '지도 부담 문장은 학생을 가리키지 않는다');
  assert.equal(sheetNames(students).student('d0'), `${students[0].name}(이전 ${students[0].prevClass}반 ${students[0].number}번)`);
});

test('아직 아무도 새 반이 없으면 문제 목록은 비고 배정 0', () => {
  const students = small().map((s) => ({ ...s, newClass: null }));
  const a = analyzeSheet({ students, relations: [{ id: 'x', type: 'must_separate', members: ['s0', 's1'], note: '' }], settings: FULL3 });
  assert.equal(a.plan.assigned, 0);
  assert.equal(a.plan.unassignedIds.length, 12);
  assert.deepEqual(a.plan.problems, { hard: [], prefer: [], burden: [] });
  assert.equal(a.plan.compare, null, '전체 자동 방식에서는 기초 대비가 없다');
});

test('새 반이 일부만 채워진 표: 배정된 학생끼리만 관계를 보고, 모자란 인원은 문제로 세지 않는다', () => {
  const students = small();
  for (const id of ['s6', 's9', 's1']) students.find((s) => s.id === id).newClass = null;
  students.find((s) => s.id === 's11').newClass = 7; // 학급 수(3)보다 큰 값
  const relations = [
    { id: 'both', type: 'must_separate', members: ['s0', 's3'], note: '' },           // 둘 다 1반 → 문제
    { id: 'half', type: 'must_separate', members: ['s6', 's0'], note: '' },           // s6 미배정 → 안 봄
    { id: 'tog', type: 'must_together', members: ['s2', 's9', 's5'], note: '' },      // s9 미배정, s2(3반)·s5(3반) → 문제 없음
    { id: 'pref', type: 'prefer_together', members: ['s4', 's1'], note: '' },         // s1 미배정 → 안 봄
  ];
  const a = analyzeSheet({ students, relations, settings: FULL3 });
  assert.equal(a.plan.assigned, 8);
  assert.deepEqual(a.plan.unassignedIds.sort(), ['s1', 's6', 's9']);
  assert.deepEqual(a.plan.outOfRangeIds, ['s11']);
  assert.deepEqual(a.plan.problems.hard.map((p) => p.relationId ?? p.code), ['UNKNOWN_CLASS', 'both']);
  assert.deepEqual(a.plan.problems.prefer, []);
  assert.deepEqual(a.plan.problems.burden, [], '다 채우기 전에는 지도 부담을 세지 않는다');
  assert.ok(!a.plan.problems.hard.some((p) => p.code === 'CAPACITY_VIOLATION' || p.code === 'MISSING_ASSIGNMENT'));
  // 한 반이 정원을 넘으면 일부만 채워졌어도 알린다
  const crowd = small().map((s, i) => ({ ...s, newClass: i < 8 ? 1 : null }));
  const c = analyzeSheet({ students: crowd, relations: [], settings: FULL3 });
  assert.deepEqual(c.plan.problems.hard.map((p) => [p.code, p.classNos]), [['CAPACITY_VIOLATION', [1]]]);
  assert.match(c.plan.problems.hard[0].text, /1반 인원이 8명으로, 허용 범위\(4~4명\)를 벗어납니다/);
});

test('등급을 안 본 학생이 있으면 canRun.ok=false 와 어느 학생인지, 분석 자체는 그대로', () => {
  const students = small();
  students[2].grade = null; students[10].grade = null;
  const a = analyzeSheet({ students, relations: [] });
  assert.equal(a.canRun.ok, false);
  const b = a.canRun.blockers.find((x) => x.code === 'UNREVIEWED_GRADES');
  assert.deepEqual(b.studentIds, ['s2', 's10']);
  assert.match(b.text, /안 본 학생이 2명/);
  assert.deepEqual(a.input.unreviewedIds, ['s2', 's10']);
  assert.deepEqual(a.input.classes.map((c) => c.gradeDone), [3, 4, 3]);
  assert.equal(a.plan.classes.reduce((s, c) => s + c.unreviewed, 0), 2);
  assert.equal(a.plan.assigned, 12);
});

test('지워진 학생을 가리키는 관계는 건너뛰고 알린다', () => {
  const students = small();
  const relations = [
    { id: 'gone', type: 'must_separate', members: ['s0', 'deleted-1'], note: '' },
    { id: 'trio', type: 'must_separate', members: ['s0', 's3', 'deleted-2'], note: '' },
  ];
  const a = analyzeSheet({ students, relations });
  assert.deepEqual(a.skipped.danglingRelations, ['gone']);
  assert.deepEqual(a.skipped.reducedRelations, ['trio']);
  assert.equal(a.skipped.texts.length, 2);
  assert.deepEqual(a.plan.problems.hard.map((p) => p.relationId), ['trio'], '남은 두 학생(같은 반)끼리는 그대로 지킨다');
});

test('엣지: 빈 표·빈 줄·성별 빈 칸·이전 반 번호 중복·성적 없는 표·관계 members 중복', () => {
  const empty = analyzeSheet({});
  assert.equal(empty.total, 0);
  assert.equal(empty.canRun.ok, false);
  assert.equal(empty.canRun.blockers[0].code, 'NO_STUDENTS');
  assert.deepEqual(empty.plan.classes, []);

  const students = small();
  students.push({ id: 'blank', prevClass: null, number: null, name: '', gender: '', score: null, grade: null, note: '', newClass: null });
  students[3].gender = '';
  students[4].number = 1; students[4].prevClass = 1; // s0 과 같은 1반 1번
  const a = analyzeSheet({ students, relations: [{ id: 'dup', type: 'must_separate', members: ['s0', 's0', 's3'], note: '' }] });
  assert.deepEqual(a.blankRows, ['blank']);
  assert.equal(a.total, 12);
  assert.deepEqual(a.input.missingFieldIds, ['s3']);
  assert.deepEqual(a.canRun.blockers.map((b) => b.code), ['MISSING_FIELDS', 'DUPLICATE_SEAT']);
  assert.deepEqual(a.canRun.blockers[1].studentIds.sort(), ['s0', 's4']);
  assert.ok(a.plan.classes.every((c) => c.scoreMean === null));
  assert.deepEqual(a.plan.problems.hard.map((p) => p.relationId), ['dup'], '중복 학생은 한 번만 세고 나머지끼리 본다');

  const scored = small(); scored[0].score = 80; scored[3].score = 90;
  assert.equal(analyzeSheet({ students: scored }).plan.classes[0].scoreMean, 85);
});

test('보정 방식 기초 대비: 바뀐 학생과 미배정(to:null)', () => {
  const students = small();
  students[0].newClass = 2; students[1].newClass = 1; students[2].newClass = null;
  const a = analyzeSheet({ students, relations: [], settings: { classCount: 3, mode: 'repair', scoreKind: 'score' } });
  assert.equal(a.plan.compare.moved, 3);
  assert.equal(a.plan.compare.kept, 9);
  assert.deepEqual(a.plan.compare.movedStudents, [{ studentId: 's0', from: 1, to: 2 }, { studentId: 's1', from: 2, to: 1 }, { studentId: 's2', from: 3, to: null }]);
  const noBase = small(); noBase[5].baseClass = null;
  const b = analyzeSheet({ students: noBase, settings: { classCount: 3, mode: 'repair', scoreKind: 'score' } });
  assert.equal(b.plan.compare, null);
  assert.equal(b.canRun.blockers[0].code, 'BASE_INCOMPLETE');
});

test('남친/여친이 같은 반이면 되도록 지킬 조건으로 까닭과 함께 알리고, 학생 표시는 계산을 바꾸지 않는다', () => {
  const students = small(); // 1반 s0·s3
  const relations = [{ id: 'c', type: 'couple', members: ['s0', 's3'], note: '' }, { id: 'p', type: 'prefer_separate', members: ['s1', 's4'], note: '' }];
  const { problems } = analyzeSheet({ students, relations, settings: FULL3 }).plan;
  assert.deepEqual(problems.hard, []);
  assert.deepEqual(problems.prefer.map((p) => [p.relationId, p.studentIds, p.text.includes('남친/여친이라 되도록 떨어뜨려')]), [['c', ['s0', 's3'], true], ['p', ['s1', 's4'], false]]);
  const marked = students.map((s, i) => ({ ...s, multicultural: i % 2 === 0, specialClass: i < 3 }));
  assert.deepEqual(analyzeSheet({ students: marked, relations, settings: FULL3 }), analyzeSheet({ students, relations, settings: FULL3 }));
});

test('성능: 가상 300명 10반 + 관계 60건 분석 한 번이 50ms 안팎', () => {
  const sheet = big();
  analyzeSheet(sheet); analyzeSheet(sheet); // 데우기
  const times = [];
  for (let i = 0; i < 9; i++) { const t0 = performance.now(); analyzeSheet(sheet); times.push(performance.now() - t0); }
  times.sort((x, y) => x - y);
  const median = times[4];
  console.log(`# analyzeSheet 300명: 중앙값 ${median.toFixed(2)}ms, 최대 ${times.at(-1).toFixed(2)}ms`);
  const a = analyzeSheet(sheet);
  assert.equal(a.total, 300);
  assert.equal(a.plan.classes.length, 10);
  assert.ok(median < 50, `중앙값 ${median}ms`);
});

test('반별 점수는 확인한 등급만 부호별로 더하고 이동·등급 수정에 따라 갱신된다', () => {
  const students = small().map((s, i) => ({ ...s, newClass: Math.floor(i / 4) + 1, grade: [-3,-2,-1,null,0,1,2,3,-3,3,0,null][i] }));
  const values = () => analyzeSheet({ students, settings: FULL3 }).plan.classes.map(c => [c.negSum,c.posSum,c.totalScore,c.unreviewed]);
  assert.deepEqual(values(), [[-6,0,-6,1],[0,6,6,0],[-3,3,0,1]]);
  students[0].newClass = 2;
  students[3].grade = 2;
  assert.deepEqual(values(), [[-3,2,-1,0],[-3,6,3,0],[-3,3,0,1]]);
});
