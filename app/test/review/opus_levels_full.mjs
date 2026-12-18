// opus_levels_full.mjs — 공동 표 '전체 자동'의 30만 회 고정이 결과 품질·시간에 주는 영향.
// 지금 코드(30만 회) / 지금 코드에서 그 줄만 끈 사본(%TEMP%\opus_lv_nocap, 10초 시간 기준) / HEAD 사본을 같은 자료로 돌린다.
// 점수는 지금 코드의 가중치(현재 목적값)로 세 결과를 똑같이 다시 매긴다. 실행: OPUS_HIGHS=1 node test/review/opus_levels_full.mjs
import os from 'node:os';
import path from 'node:path';
import { loadFrom, CUR_SRC, demoWithIds } from './opus_classcount_lib.mjs';
import { synth2, rangesOf } from './opus_levels_lib.mjs';
import { buildInstance, classIdOf } from '../../src/collab/toInstance.mjs';
import { validate } from '../../src/core/validator/validator.mjs';

const impls = {
  cur: await loadFrom(CUR_SRC),
  nocap: await loadFrom(path.join(os.tmpdir(), 'opus_lv_nocap', 'app', 'src')),
  head: await loadFrom(path.join(os.tmpdir(), 'opus_lv_head', 'app', 'src')),
};
const base = demoWithIds(impls.cur.cells, 20261216);
const rows = [];
for (const [seed, kind, k] of [[61, 'uniform', 5], [62, 'skewNeg', 5], [63, 'extremes', 6], [64, 'normalish', 7], [65, 'mostlyZero', 5], [66, 'uniform', 4]]) {
  const st = synth2(base.students, seed, kind);
  const sheet = { students: st, relations: base.relations, settings: { classCount: k, mode: 'full', scoreKind: 'score' } };
  const built = buildInstance(sheet);
  const row = { name: `${kind}/k${k}` };
  for (const [nm, impl] of Object.entries(impls)) {
    const t0 = Date.now();
    const r = await impl.runAuto(sheet, { workerFactory: impl.factory, timeLimitMs: 10000 });
    const ms = Date.now() - t0;
    if (!r.ok) { row[nm] = r.status; continue; }
    const asg = Object.fromEntries(Object.entries(r.assignment).map(([id, c]) => [id, classIdOf(c)]));
    const v = validate(built.instance, asg);
    const rg = rangesOf(st, k, (s) => r.assignment[s.id]);
    row[nm] = { ms, score: +v.score.toFixed(3), valid: v.valid, mean: rg.mean, male: rg.male, female: rg.female, neg: rg.neg, pos: rg.pos, total: rg.total, m3: rg.m3, p3: rg.p3, mixing: rg.mixing };
  }
  rows.push(row); console.log(JSON.stringify(row));
}
console.log(JSON.stringify({ DONE: true }));
