// collab_instance.test.mjs — 표 → 엔진 입력(toInstance.mjs) 단위 시험. 합성(가상) 학생만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classIdOf, classNoOf, effectiveSettings, buildInstance, normalizeSheet, REPAIR_CAPACITY_SLACK,
} from '../../src/collab/toInstance.mjs';
import { demoSheet, demoStudents, relationProblem, isValidStudent, BASE_FIELD } from '../../src/collab/cells.mjs';
import { DEFAULT_BALANCE, ENGINE_SCHEMA_VERSION } from '../../src/core/adapter/toEngineInstance.mjs';
import { validateHard } from '../../src/core/validator/validator.mjs';

/** 연습용 표에 저장 시 생기는 학생·관계 식별자를 붙인다. */
function demo({ base = true } = {}) {
  const d = demoSheet();
  const students = d.students.map((s, i) => ({
    id: `d${i}`, ...s,
    ...(base ? {} : { baseClass: undefined, newClass: null }),
  }));
  const relations = d.relations.map((r, j) => ({ id: `r${j}`, type: r.type, members: r.memberIdx.map((i) => `d${i}`), ...(r.classNo ? { classNo: r.classNo } : {}), note: r.note }));
  return { students, relations };
}
/** 손으로 만든 12명 3반(이전 반 1~3, 반마다 남2·여2, 기초 반 = 새 반 = i%3+1). */
function small(n = 12, k = 3) {
  return Array.from({ length: n }, (_, i) => ({
    id: `s${i}`, prevClass: Math.floor(i / 4) + 1, number: (i % 4) + 1, name: `학생${i}(가상)`, gender: i % 2 ? '여' : '남',
    score: null, grade: 0, note: '', newClass: (i % k) + 1, baseClass: (i % k) + 1,
  }));
}

test('학급 ID ↔ 번호', () => {
  assert.equal(classIdOf(3), 'N3');
  assert.equal(classNoOf('N12'), 12);
  assert.equal(classNoOf(classIdOf(7)), 7);
});

test('effectiveSettings: 설정이 없으면 기초 반이 다 있을 때 보정·없을 때 전체 자동, 틀린 값은 기본값으로', () => {
  const { students } = demo({ base: false });
  const e = effectiveSettings(students, null);
  assert.deepEqual([e.classCount, e.mode, e.scoreKind, e.configured], [5, 'full', 'score', false]);
  // 기초 반이 모두 있으면: 보정 방식 + 학급 수 = 가장 큰 기초 반 번호(가져온 기초 배정안을 그대로 쓸 수 있게)
  const based = effectiveSettings(small(12, 4), null);
  assert.deepEqual([based.classCount, based.mode, based.configured], [4, 'repair', false]);
  const partBase = small(); partBase[5].baseClass = null;
  assert.deepEqual([effectiveSettings(partBase, null).classCount, effectiveSettings(partBase, null).mode], [3, 'full'], '기초 반이 한 명이라도 비면 전체 자동');
  assert.deepEqual(e.repair, { sizeTolerance: 0, genderTolerance: 0, limitAcademic: true, softMoveBudget: null, netTolerance: 5, resolvePreferred: true, relieveBurden: true });
  for (const netTolerance of [undefined, null, 0, 16, 3.5, '7']) {
    assert.equal(effectiveSettings(students, { repair: { netTolerance } }).repair.netTolerance, 5);
  }
  const bad = effectiveSettings(students, { classCount: 25, mode: 'mix', scoreKind: 'x', repair: { sizeTolerance: 5, softMoveBudget: -1, limitAcademic: 'yes' } });
  assert.deepEqual([bad.classCount, bad.mode, bad.scoreKind], [5, 'full', 'score']);
  assert.equal(bad.repair.sizeTolerance, 0);
  assert.equal(bad.repair.softMoveBudget, null);
  assert.equal(bad.repair.limitAcademic, true);
  const ok = effectiveSettings(students, { classCount: 6, mode: 'repair', scoreKind: 'rank', repair: { genderTolerance: 1, softMoveBudget: 0 } });
  assert.deepEqual([ok.classCount, ok.mode, ok.scoreKind, ok.repair.genderTolerance, ok.repair.softMoveBudget], [6, 'repair', 'rank', 1, 0]);
});

test('전체 자동: 가상 136명 → ca-instance/0.1, 정원 floor~ceil, 기본 가중치와 총합, 성적 없으면 성적 미사용', () => {
  const sheet = { ...demo(), settings: { classCount: 5, mode: 'full', scoreKind: 'score' } };
  for (const s of sheet.students) s.score = null;
  const snapshot = JSON.stringify(sheet);
  const r = buildInstance(sheet);
  assert.equal(r.ok, true, r.message);
  assert.equal(JSON.stringify(sheet), snapshot, '입력을 바꾸지 않는다');
  const inst = r.instance;
  assert.equal(inst.schemaVersion, ENGINE_SCHEMA_VERSION);
  assert.deepEqual(inst.classes.map((c) => [c.classId, c.name, c.minSize, c.maxSize]), [1, 2, 3, 4, 5].map((n) => [`N${n}`, `${n}반`, 27, 28]));
  assert.equal(inst.students.length, 136);
  assert.equal(inst.students.filter((s) => s.gender === 'M').length, 67);
  assert.equal(inst.students.filter((s) => s.gender === 'F').length, 69);
  assert.ok(inst.students.every((s) => s.gradeReviewed && s.currentClassId === `C${sheet.students.find((x) => x.id === s.studentId).prevClass}`));
  assert.deepEqual(inst.academic, { enabled: false });
  assert.deepEqual(inst.balance.weights, { ...DEFAULT_BALANCE.weights, female: 3, net: 1 });
  assert.equal(inst.balance.lambdaSum, DEFAULT_BALANCE.lambdaSum);
  assert.deepEqual(inst.currentClasses, ['C1', 'C2', 'C3', 'C4', 'C5']);
  assert.equal(r.baseAssignment, null);
  assert.equal(r.criteria, null);
  assert.equal(Object.keys(r.assignment).length, 136);
  // 관계 변환: 꼭 다른 반·꼭 같은 반·되도록 다른 반 → 엔진 4종, 새 반 고정 → fixed
  assert.deepEqual(inst.relations.map((x) => x.type).sort(), ['MUST_SEPARATE', 'MUST_TOGETHER', 'MUST_TOGETHER', 'PREFER_SEPARATE']);
  assert.equal(inst.fixed.length, 1);
  assert.match(inst.fixed[0].classId, /^N[1-5]$/);
});

test('성적 종류: 성적(높을수록 좋음)·석차(낮을수록 좋음)는 옛 academicSettingsFor 와 같은 모양', () => {
  const sheet = demo();
  sheet.students[0].score = 88; sheet.students[1].score = 71.5;
  sheet.students[2].score = null;
  const s = buildInstance(sheet);
  assert.deepEqual(s.instance.academic, { enabled: true, subjects: ['성적'], direction: 'higher_better', aggregate: 'mean_of_available', minSubjects: 1 });
  assert.deepEqual(s.instance.students[0].scores, { 성적: 88 });
  assert.deepEqual(s.instance.students[2].scores, {});
  const r = buildInstance({ ...sheet, settings: { classCount: 5, mode: 'full', scoreKind: 'rank' } });
  assert.deepEqual(r.instance.academic.subjects, ['석차']);
  assert.equal(r.instance.academic.direction, 'lower_better');
  assert.deepEqual(r.instance.students[1].scores, { 석차: 71.5 });
});

test('보정 방식: 학급 = 기초 반 번호, 필수 정원 = 기초 인원 ± 2, criteria = resolveCriteria', () => {
  const sheet = { ...demo(), settings: { classCount: 5, mode: 'repair', scoreKind: 'score', repair: { genderTolerance: 1, softMoveBudget: 3, netTolerance: 7 } } };
  const r = buildInstance(sheet);
  assert.equal(r.ok, true, r.message);
  const counts = [1, 2, 3, 4, 5].map((n) => sheet.students.filter((s) => s.baseClass === n).length);
  assert.deepEqual(counts, [28, 27, 27, 27, 27]);
  assert.deepEqual(r.instance.classes.map((c) => [c.minSize, c.maxSize]), counts.map((n) => [n - REPAIR_CAPACITY_SLACK, n + REPAIR_CAPACITY_SLACK]));
  assert.equal(Object.keys(r.baseAssignment).length, 136);
  assert.equal(r.baseAssignment.d0, `N${sheet.students[0].baseClass}`);
  assert.equal(r.criteria.genderTolerance, 1);
  assert.equal(r.criteria.softMoveBudget, 3);
  assert.equal(r.criteria.netTolerance, 7);
  assert.equal(r.criteria.limitAcademic, true, '성적이 있으면 반 평균 제한을 적용한다');
  for (const s of sheet.students) s.score = null;
  assert.equal(buildInstance(sheet).criteria.limitAcademic, false, '성적이 없으면 반 평균 제한도 없다');
});

test('빈 줄은 건너뛰고, 새 반이 학급 수보다 크거나 빈 학생은 배정에서 뺀다', () => {
  const students = small();
  students.push({ id: 'blank1', prevClass: null, number: null, name: '  ', gender: '', score: null, grade: null, note: '메모만', newClass: null });
  students[0].newClass = 9;  // 학급 수(3)보다 큰 값
  students[1].newClass = null;
  const r = buildInstance({ students, relations: [] });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.skipped.blankRows, ['blank1']);
  assert.equal(r.instance.students.length, 12);
  assert.equal(r.assignment.s0, undefined);
  assert.equal(r.assignment.s1, undefined);
  assert.equal(r.assignment.s2, 'N3');
});

test('막는 입력: 학생 없음·빈 칸·이전 반 번호 중복·학급 수·안 본 등급·기초 반 빔', () => {
  assert.equal(buildInstance({ students: [] }).code, 'NO_STUDENTS');
  assert.equal(buildInstance({ students: [{ id: 'b', prevClass: null, number: null, name: '', gender: '', grade: null }] }).code, 'NO_STUDENTS');

  const noGender = small(); noGender[4].gender = '';
  const g = buildInstance({ students: noGender });
  assert.deepEqual([g.ok, g.code, g.studentIds], [false, 'MISSING_FIELDS', ['s4']]);
  const noName = small(); noName[5].name = ''; noName[6].number = null;
  assert.deepEqual(buildInstance({ students: noName }).studentIds, ['s5', 's6']);

  const dup = small(); dup[1].number = 1; // s0 과 같은 1반 1번
  const d = buildInstance({ students: dup });
  assert.deepEqual([d.code, d.studentIds.sort()], ['DUPLICATE_SEAT', ['s0', 's1']]);

  const one = small().map((s) => ({ ...s, prevClass: 1, number: Number(s.id.slice(1)) + 1, baseClass: null }));
  assert.equal(buildInstance({ students: one }).code, 'CLASS_COUNT', '이전 반이 하나뿐이고 설정이 없으면 새 학급 수를 정해야 한다');
  assert.equal(buildInstance({ students: one, settings: { classCount: 3, mode: 'full', scoreKind: 'score' } }).ok, true);

  const unrev = small(); unrev[2].grade = null; unrev[7].grade = null;
  const u = buildInstance({ students: unrev });
  assert.deepEqual([u.ok, u.code, u.studentIds], [false, 'UNREVIEWED_GRADES', ['s2', 's7']]);
  const allowed = buildInstance({ students: unrev }, { allowUnreviewed: true });
  assert.equal(allowed.ok, true);
  const st = allowed.instance.students.find((s) => s.studentId === 's2');
  assert.deepEqual([st.schoolLifeGrade, st.gradeReviewed], [0, false]);

  const repair = { classCount: 3, mode: 'repair', scoreKind: 'score' };
  const noBase = small(); noBase[3].baseClass = null; delete noBase[8].baseClass;
  const nb = buildInstance({ students: noBase, settings: repair });
  assert.deepEqual([nb.code, nb.studentIds], ['BASE_INCOMPLETE', ['s3', 's8']]);
  const bigBase = small(); bigBase[0].baseClass = 4;
  const reduced = buildInstance({ students: bigBase, settings: repair });
  assert.equal(reduced.ok, true);
  assert.equal(reduced.resize.baseCount, 4);
  assert.equal(reduced.criteria, null);
  assert.equal(buildInstance({ students: bigBase, settings: { ...repair, mode: 'full' } }).ok, true, '전체 자동 방식에서는 기초 반을 보지 않는다');
});

test('관계: 지워진 학생은 건너뛰고, 꼭 관계는 남은 학생끼리 지키며, 중복·자기 자신·모양 틀림은 뺀다', () => {
  const students = small();
  const relations = [
    { id: 'ok', type: 'must_separate', members: ['s0', 's1'], note: '' },
    { id: 'gone', type: 'must_separate', members: ['s0', 'deleted-x'], note: '' },
    { id: 'gonePrefer', type: 'prefer_together', members: ['deleted-y', 's2'], note: '' },
    { id: 'trio', type: 'must_together', members: ['s3', 's4', 'deleted-z'], note: '' },
    { id: 'self', type: 'must_separate', members: ['s5', 's5'], note: '' },
    { id: 'dupe', type: 'must_together', members: ['s6', 's7', 's6'], note: '' },
    { id: 'odd', type: 'friends', members: ['s0', 's1'], note: '' },
    { id: 'fixGone', type: 'fixed', members: ['deleted-w'], classNo: 2, note: '' },
    { id: 'fixBad', type: 'fixed', members: ['s9'], note: '' },
    { id: 'fix', type: 'fixed', members: ['s9'], classNo: 2, note: '' },
    { id: 'blankMember', type: 'must_separate', members: ['s10', 'blank1'], note: '' },
  ];
  students.push({ id: 'blank1', prevClass: null, number: null, name: '', gender: '', score: null, grade: null, note: '', newClass: null });
  const r = buildInstance({ students, relations });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.skipped.danglingRelations.sort(), ['blankMember', 'fixGone', 'gone', 'gonePrefer']);
  assert.deepEqual(r.skipped.reducedRelations, ['trio']);
  assert.deepEqual(r.skipped.invalidRelations.sort(), ['fixBad', 'odd', 'self']);
  const byId = Object.fromEntries(r.instance.relations.map((x) => [x.relationId, x]));
  assert.deepEqual(Object.keys(byId).sort(), ['dupe', 'ok', 'trio']);
  assert.deepEqual(byId.trio.members, ['s3', 's4']);
  assert.deepEqual(byId.dupe.members, ['s6', 's7']);
  assert.equal(byId.ok.groupKind, 'pair');
  assert.deepEqual(r.instance.fixed, [{ studentId: 's9', classId: 'N2' }]);
  // 엔진 입력이 검증기에서 바로 돌아간다: 남은 두 학생(s3 1반·s4 2반)의 '꼭 같은 반'이 위반으로 잡히고, 같은 반으로 옮기면 사라진다
  const viol = (assignment) => validateHard(r.instance, assignment).violations.filter((v) => v.relationId === 'trio').map((v) => v.code);
  assert.deepEqual(viol(r.assignment), ['MUST_TOGETHER_VIOLATION']);
  assert.deepEqual(viol({ ...r.assignment, s4: r.assignment.s3 }), []);
});

test('새 반 고정의 반 번호가 학급 수보다 크면 CLASS_COUNT', () => {
  const r = buildInstance({ students: small(), relations: [{ id: 'f', type: 'fixed', members: ['s1'], classNo: 7, note: '' }] });
  assert.deepEqual([r.ok, r.code, r.studentIds], [false, 'CLASS_COUNT', ['s1']]);
});

test('성적이 전혀 없는 표, 성별 빈 칸, normalizeSheet 의 빈 줄 판정', () => {
  const n = normalizeSheet([
    { id: 'a', prevClass: 1, number: 1, name: '가(가상)', gender: '' },
    { id: 'b', prevClass: null, number: null, name: '', gender: '남' },
    { id: 'c', prevClass: 1, number: 2, name: '', gender: '여' },
  ]);
  assert.deepEqual(n.blankRows, ['b'], '성별만 있는 줄도 빈 줄(이름·이전 반·번호가 모두 빔)');
  assert.deepEqual(n.missingFieldIds, ['a', 'c']);
  const r = buildInstance({ students: small() });
  assert.deepEqual(r.instance.academic, { enabled: false });
});

test('cells: 기초 반 필드·관계 모양 검사·보정 연습용 가상 표', () => {
  assert.equal(BASE_FIELD.key, 'baseClass');
  const s = { ...demoStudents()[0] };
  assert.equal(isValidStudent(s), true, '기초 반이 없는 예전 문서');
  assert.equal(isValidStudent({ ...s, baseClass: 3 }), true);
  assert.equal(isValidStudent({ ...s, baseClass: null }), true);
  assert.equal(isValidStudent({ ...s, baseClass: 31 }), false);
  assert.equal(relationProblem({ type: 'must_separate', members: ['a', 'b'], note: '' }), null);
  assert.equal(relationProblem({ type: 'fixed', members: ['a'], classNo: 2 }), null);
  for (const bad of [
    { type: 'x', members: ['a', 'b'] }, { type: 'must_separate', members: ['a'] }, { type: 'must_separate', members: ['a', 'a'] },
    { type: 'prefer_together', members: ['a', 'b', 'c'] }, { type: 'fixed', members: ['a'] }, { type: 'fixed', members: ['a', 'b'], classNo: 1 },
    { type: 'must_together', members: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }, { type: 'must_separate', members: ['a', 'b'], classNo: 1 },
    { type: 'must_separate', members: ['a', 'b'], note: '가'.repeat(201) },
  ]) assert.equal(typeof relationProblem(bad), 'string', JSON.stringify(bad));
  const d = demoSheet();
  assert.equal(d.students.length, 136);
  assert.equal(d.classCount, 5);
  assert.ok(d.students.every((x) => x.name.endsWith('(가상)') && x.baseClass === x.newClass && Number.isInteger(x.grade) && isValidStudent(x)));
  assert.deepEqual(d.students.map((x) => x.grade), demoStudents().map((x) => x.grade), '기초 반과 관계를 넣어도 학생별 등급 유지');
  assert.ok(d.relations.length >= 4);
  for (const r of d.relations) assert.equal(relationProblem({ ...r, members: r.memberIdx.map(String) }), null);
  assert.equal(JSON.stringify(demoSheet()), JSON.stringify(d), '같은 씨앗이면 같은 자료');
});
