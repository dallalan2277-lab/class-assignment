// R3: F1에서 새로 생긴 불가능 진단(diagnosis.mjs narrowConflict)을 소규모 전수로 확인한다.
// INFEASIBLE 인 자료마다 diagnosis.conflicts 의 조건만 남긴 자료가 정말 불가능한지(필수),
// partial:false 이면 조건을 하나씩 뺀 자료가 모두 가능해지는지(최소성)를 독립 전수로 본다.
// 실행: node test/review/r3_diagnosis.mjs [시작seed] [개수] [n] [k]
import { runRepair } from '../../src/core/engine/repair/index.mjs';
import { generate, brute, resolvedCriteria, hardFeasible } from './r3_lib.mjs';

const [from = 1, count = 3000, nArg, kArg] = process.argv.slice(2).map(Number);
const opts = {};
if (nArg) opts.n = nArg;
if (kArg) opts.k = kArg;
const out = { infeasible: 0, runs: 0, partial: 0, exact: 0, notInfeasibleAlone: [], notMinimal: [], baseMixed: [], other: [], sizes: {} };

function keep(instance, items) {
  const n = instance.students.length;
  const rel = new Set(items.filter(i => i.relationIds.length).flatMap(i => i.relationIds));
  const fix = new Set(items.filter(i => i.kind === 'FIXED').map(i => i.studentIds[0]));
  const cap = new Set(items.filter(i => i.kind === 'CAPACITY').map(i => i.classId ?? i.classIds[0]));
  const gender = items.some(i => i.kind === 'GENDER_RULE');
  return { ...instance, relations: instance.relations.filter(r => rel.has(r.relationId)),
    fixed: instance.fixed.filter(f => fix.has(f.studentId)), genderRule: gender ? instance.genderRule : null,
    classes: instance.classes.map(c => cap.has(c.classId) ? c : { ...c, minSize: 0, maxSize: n }) };
}

for (let seed = from; seed < from + count; seed++) {
  const data = generate(seed, opts);
  // 필수 조건만 보면 되므로 보정 기준은 brute 로 상태만 확인
  const ref = brute(data, resolvedCriteria(data));
  if (ref.status !== 'INFEASIBLE') continue;
  out.infeasible++;
  for (const loadHighs of [false, true]) {
    const r = await runRepair({ ...data, loadHighs, timeLimitMs: 20000 });
    const tag = `seed ${seed} highs=${loadHighs}`;
    out.runs++;
    if (r.status !== 'INFEASIBLE') { out.other.push(tag + ' status ' + r.status); continue; }
    const d = r.diagnosis, items = d.conflicts;
    out.sizes[items.length] = (out.sizes[items.length] ?? 0) + 1;
    if (d.partial) out.partial++; else out.exact++;
    if (!Array.isArray(d.baseViolations)) out.baseMixed.push(tag + ' baseViolations 없음');
    if (items.some(i => /_VIOLATION$/.test(i.kind))) out.baseMixed.push(tag + ' 기초 배정 위반이 conflicts 에 섞임');
    if (!items.every(i => ['MUST_SEPARATE', 'MUST_TOGETHER', 'FIXED', 'GENDER_RULE', 'CAPACITY'].includes(i.kind))) {
      out.other.push(tag + ' 알 수 없는 kind ' + items.map(i => i.kind)); continue;
    }
    if (d.teacherDecisions.length !== items.length) out.other.push(tag + ' teacherDecisions 수 다름');
    const text = JSON.stringify(d);
    if (/schoolLifeGrade|rank|score|성적|등급|메모/.test(text)) out.other.push(tag + ' 진단에 등급·성적 표현');
    if (hardFeasible(keep(data.instance, items))) { out.notInfeasibleAlone.push(`${tag} 조건 ${items.map(i => i.kind + ':' + (i.relationIds[0] ?? i.studentIds[0] ?? i.classId ?? '')).join(',')} 만 남기면 가능함 (partial=${d.partial})`); continue; }
    if (!d.partial) for (let j = 0; j < items.length; j++) {
      if (!hardFeasible(keep(data.instance, items.filter((_, t) => t !== j)))) {
        out.notMinimal.push(`${tag} ${items[j].kind} 를 빼도 불가능(최소 묶음이 아님)`); break;
      }
    }
  }
}
console.log(JSON.stringify({ range: [from, from + count - 1], opts, infeasible: out.infeasible, runs: out.runs, exact: out.exact, partial: out.partial, sizes: out.sizes,
  notInfeasibleAlone: out.notInfeasibleAlone.length, notMinimal: out.notMinimal.length, baseMixed: out.baseMixed.length, other: out.other.length }));
for (const k of ['notInfeasibleAlone', 'notMinimal', 'baseMixed', 'other']) for (const l of out[k].slice(0, 10)) console.log(k + ': ' + l);
process.exitCode = out.notInfeasibleAlone.length || out.notMinimal.length || out.baseMixed.length || out.other.length ? 1 : 0;
