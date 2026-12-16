// R3 재검수(R1 사본, 새 정의) 4절 6: compareToBase 를 직접 편집으로 생긴 임의 배정(단순 이동·맞교환·순환·얽힌 여러 교환)에 넣어
// 이동 수·묶음 분해·근거·역할·새 문제를 독립 계산과 대조한다.
// 실행: node test/review/r3_compare.mjs [시작seed] [개수]
import { compareToBase, diagnoseBase } from '../../src/core/validator/repairCheck.mjs';
import { generate, rng, problemSet, stats } from './r3_lib.mjs';

const [from = 1, count = 1500] = process.argv.slice(2).map(Number);
const out = { cases: 0, exchanges: 0, withReasons: 0, fail: [], counts: {} };
const note = (tag, msg) => out.fail.push(tag + ' ' + msg);

// 독립 필수 위반 키
function hardKeys(ins, x) {
  const keys = new Set();
  for (const r of ins.relations) {
    if (r.type === 'MUST_SEPARATE') for (let i = 0; i < r.members.length; i++) for (let j = i + 1; j < r.members.length; j++)
      if (x[r.members[i]] === x[r.members[j]]) keys.add(`SEP:${r.relationId}:${r.members[i]}:${r.members[j]}`);
    if (r.type === 'MUST_TOGETHER' && new Set(r.members.map(id => x[id])).size > 1) keys.add(`TOG:${r.relationId}`);
  }
  for (const f of ins.fixed) if (x[f.studentId] !== f.classId) keys.add(`FIX:${f.studentId}`);
  const rows = stats(ins, x);
  for (const c of ins.classes) {
    const r = rows.get(c.classId);
    if (r.size < c.minSize || r.size > c.maxSize) keys.add(`CAP:${c.classId}`);
    const gr = ins.genderRule?.mode === 'hard' ? ins.genderRule.perClass : null;
    if (gr) for (const g of ['M', 'F']) if (gr[g] && (r[g] < gr[g].min || r[g] > gr[g].max)) keys.add(`GEN:${c.classId}:${g}`);
  }
  return keys;
}
const vKey = v => ({ MUST_SEPARATE_VIOLATION: () => `SEP:${v.relationId}:${v.studentIds[0]}:${v.studentIds[1]}`,
  MUST_TOGETHER_VIOLATION: () => `TOG:${v.relationId}`, FIXED_VIOLATION: () => `FIX:${v.studentIds[0]}`,
  CAPACITY_VIOLATION: () => `CAP:${v.classId}`, GENDER_RULE_VIOLATION: () => `GEN:${v.classId}:${v.gender}` }[v.code]?.() ?? v.code);
const rKey = r => ({ MUST_SEPARATE_RESOLVED: () => `SEP:${r.relationId}:${r.studentIds[0]}:${r.studentIds[1]}`,
  MUST_TOGETHER_RESOLVED: () => `TOG:${r.relationId}`, FIXED_RESOLVED: () => `FIX:${r.studentIds[0]}`,
  CAPACITY_RESOLVED: () => `CAP:${r.classId}`, GENDER_RULE_RESOLVED: () => `GEN:${r.classId}`,
  PREFER_SEPARATE_RESOLVED: () => `pair:${r.relationId}:${r.studentIds[0]}:${r.studentIds[1]}`,
  PREFER_TOGETHER_RESOLVED: () => `pair:${r.relationId}:${r.studentIds[0]}:${r.studentIds[1]}`,
  BURDEN_RELIEVED: () => `burden:${r.classId}` }[r.code]?.() ?? r.code);
const setDiff = (a, b) => [...a].filter(v => !b.has(v));

for (let seed = from; seed < from + count; seed++) {
  const R = rng(seed + 4242);
  const data = generate(seed, { n: R.int(8, 24), k: R.int(2, 5) });
  const ins = data.instance, base = data.baseAssignment;
  for (const s of ins.students) if (R() < 0.3) s.schoolLifeGrade = R.pick([-3, -1]);
  const ids = ins.students.filter(s => !s.excluded).map(s => s.studentId), cls = ins.classes.map(c => c.classId);
  const x = { ...base };
  const ops = R.int(1, 5);
  for (let o = 0; o < ops; o++) {
    const kind = R.pick(['move', 'swap', 'swap', 'cycle', 'chain']);
    if (kind === 'move') { const a = R.pick(ids); x[a] = R.pick(cls); }
    if (kind === 'swap') { const a = R.pick(ids), b = R.pick(ids); [x[a], x[b]] = [x[b], x[a]]; }
    if (kind === 'cycle' || kind === 'chain') {
      const picks = R.shuffle(ids.slice()).slice(0, R.int(3, 4));
      const first = x[picks[0]];
      for (let i = 0; i < picks.length - 1; i++) x[picks[i]] = x[picks[i + 1]];
      x[picks.at(-1)] = kind === 'cycle' ? first : R.pick(cls);
    }
  }
  const tag = `seed ${seed}`;
  let c;
  try { c = compareToBase(ins, base, x, data.criteria); } catch (e) { note(tag, 'THROW ' + e.message); continue; }
  out.cases++;
  // 1. 이동 수
  const moved = ids.filter(id => base[id] !== x[id]);
  if (c.moved !== moved.length || c.kept + c.moved !== ids.length) note(tag, `moved ${c.moved} vs ${moved.length}`);
  // 2. 묶음 분해: 모든 이동을 정확히 한 번
  const seen = c.exchanges.flatMap(e => e.moves.map(m => m.studentId));
  if (seen.length !== moved.length || new Set(seen).size !== seen.length || !moved.every(id => seen.includes(id))) note(tag, 'exchange partition broken');
  // 3. 새 문제·해소 목록을 독립 계산과 대조
  const hb = hardKeys(ins, base), ha = hardKeys(ins, x);
  const got = (list) => new Set(list.map(vKey));
  if (JSON.stringify([...got(c.hard.created)].sort()) !== JSON.stringify(setDiff(ha, hb).sort())) note(tag, `hard.created ${[...got(c.hard.created)]} vs ${setDiff(ha, hb)}`);
  if (JSON.stringify([...got(c.hard.resolved)].sort()) !== JSON.stringify(setDiff(hb, ha).sort())) note(tag, `hard.resolved ${[...got(c.hard.resolved)]} vs ${setDiff(hb, ha)}`);
  const pb = problemSet(ins, base), pa = problemSet(ins, x);
  const prefKey = v => `pair:${v.relationId}:${v.studentIds[0]}:${v.studentIds[1]}`;
  const burdenKey = w => (w.code === 'EXTREME_CONCENTRATION' ? 'extreme' : 'neg') + ':' + w.classId;
  const myCreated = setDiff(pa, pb), myResolved = setDiff(pb, pa);
  const theirCreated = [...c.prefer.created.map(prefKey), ...c.burden.created.map(burdenKey)];
  const theirResolved = [...c.prefer.resolved.map(prefKey), ...c.burden.resolved.map(burdenKey)];
  if (JSON.stringify(theirCreated.sort()) !== JSON.stringify(myCreated.sort())) note(tag, `soft created ${theirCreated} vs ${myCreated}`);
  if (JSON.stringify(theirResolved.sort()) !== JSON.stringify(myResolved.sort())) note(tag, `soft resolved ${theirResolved} vs ${myResolved}`);
  // 4. 근거: (a) 최종적으로 해소된 조건만, (b) 그 묶음만 기초에 적용해도 해소, (c) 모든 해소가 어느 묶음엔가 실림
  const finalResolved = new Set([...setDiff(hb, ha), ...myResolved.filter(p => p.startsWith('pair:')),
    ...myResolved.filter(p => !p.startsWith('pair:')).map(p => 'burden:' + p.split(':')[1])]);
  const finalResolvedGen = new Set([...finalResolved].map(k => k.startsWith('GEN:') ? k.split(':').slice(0, 2).join(':') : k));
  const covered = new Set();
  for (const e of c.exchanges) {
    out.exchanges++;
    out.counts[e.kind] = (out.counts[e.kind] ?? 0) + 1;
    if (e.reasons.length) out.withReasons++;
    // kind 검사
    const closed = e.moves.every((m, i) => m.toClassId === e.moves[(i + 1) % e.moves.length].fromClassId);
    if (e.kind === 'move' && e.moves.length !== 1) note(tag, 'move kind with ' + e.moves.length);
    if (e.kind === 'swap' && !(e.moves.length === 2 && closed)) note(tag, 'swap not closed');
    if (e.kind === 'cycle' && !(closed && new Set(e.moves.map(m => m.fromClassId)).size === e.moves.length)) note(tag, 'cycle not a cycle');
    // 역할
    if (Object.keys(e.roles).sort().join() !== e.moves.map(m => m.studentId).sort().join() || !Object.values(e.roles).every(v => v === 'party' || v === 'counterpart')) note(tag, 'roles mismatch');
    // 금지 정보
    const text = JSON.stringify(e.reasons);
    if (/grade|score|rank|memo|note|-3/i.test(text)) note(tag, 'reason leaks ' + text);
    const trial = { ...base };
    for (const m of e.moves) trial[m.studentId] = m.toClassId;
    const tb = hardKeys(ins, trial), tp = problemSet(ins, trial);
    for (const r of e.reasons) {
      const k = rKey(r);
      covered.add(k);
      const kk = k.startsWith('GEN:') ? k : k;
      if (!finalResolvedGen.has(kk) && !finalResolved.has(kk)) note(tag, `reason ${k} not resolved in final (${e.kind} ${e.studentIds})`);
      // 그 묶음만 적용했을 때
      if (k.startsWith('SEP:') || k.startsWith('TOG:') || k.startsWith('FIX:') || k.startsWith('CAP:')) { if (tb.has(k)) note(tag, `reason ${k} not resolved by its group alone`); }
      else if (k.startsWith('pair:')) { if (tp.has(k)) note(tag, `reason ${k} not resolved by its group alone`); }
      else if (k.startsWith('burden:')) { const cid = k.split(':')[1]; if (![...pb].some(p => !p.startsWith('pair:') && p.endsWith(':' + cid) && !tp.has(p))) note(tag, `reason ${k} not relieved by its group alone`); }
    }
  }
  for (const k of finalResolvedGen) if (!covered.has(k)) note(tag, `final resolved ${k} missing from reasons`);
  // 결정성
  if (JSON.stringify(c) !== JSON.stringify(compareToBase(ins, base, x, data.criteria))) note(tag, 'non-deterministic');
}

// 경계 입력: 일부 학생 누락·모르는 반·목록형 배정·null 배정
const d = generate(5, { n: 10, k: 3 });
const edge = {};
const tryIt = (name, fn) => { try { const r = fn(); edge[name] = `ok moved=${r.moved} ex=${r.exchanges.length} hardAfter=${r.hard.after.length}`; } catch (e) { edge[name] = 'THROW ' + e.message; } };
const partial = { ...d.baseAssignment }; delete partial.S0; partial.S1 = 'N3' === partial.S1 ? 'N1' : 'N3';
tryIt('missingStudent', () => compareToBase(d.instance, d.baseAssignment, partial, {}));
tryIt('unknownClass', () => compareToBase(d.instance, d.baseAssignment, { ...d.baseAssignment, S0: 'N9' }, {}));
tryIt('arrayForm', () => compareToBase(d.instance, d.baseAssignment, Object.entries({ ...d.baseAssignment, S0: 'N2', S1: 'N1' }).map(([studentId, classId]) => ({ studentId, classId })), {}));
tryIt('nullAssignment', () => compareToBase(d.instance, d.baseAssignment, null, {}));
tryIt('emptyCriteria', () => compareToBase(d.instance, d.baseAssignment, d.baseAssignment));

console.log(JSON.stringify({ cases: out.cases, exchanges: out.exchanges, withReasons: out.withReasons, kinds: out.counts, fail: out.fail.length }));
console.log(JSON.stringify(edge, null, 1));
for (const line of out.fail.slice(0, 25)) console.log('fail: ' + line);
process.exitCode = out.fail.length ? 1 : 0;
