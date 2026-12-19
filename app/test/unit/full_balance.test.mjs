import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInstance } from '../../src/collab/toInstance.mjs';
import { buildModel, hardOk } from '../../src/core/engine/model.mjs';
import { State } from '../../src/core/engine/solver_lns.mjs';
import { refineFull } from '../../src/core/engine/fullBalance.mjs';

// 1반 +1, 2반 -1. 한 명씩 맞바꾸면 종합은 같아지지만 이전 반은 덜 섞인다.
function fixture({ net, relations = [], scores = [], genders = ['남', '여', '여', '남'] } = {}) {
  const students = [1, 0, -1, 0].map((grade, i) => ({
    id: 's' + i, name: '가상' + i, gender: genders[i], grade, score: scores[i] ?? null,
    prevClass: i % 2 + 1, number: Math.floor(i / 2) + 1,
  }));
  const { instance } = buildInstance({ students, relations, settings: { classCount: 2, mode: 'full' } },
    { emphasis: { net, mixing: 'strong' } });
  const model = buildModel(instance);
  const start = [0, 0, 1, 1];
  const best = refineFull([new State(model, start)], instance.fullBalance.net, Infinity, () => false);
  assert.ok(hardOk(model, best));
  return [...best];
}

test('전체 자동 · 종합 중요도와 기본값, 맞교환 전후 정원', () => {
  assert.deepEqual(fixture({ net: 'weak' }), [0, 0, 1, 1]);
  for (const net of [undefined, 'normal', 'strong']) {
    const best = fixture({ net });
    assert.equal(best[0], best[2]);
    assert.equal(best.filter(x => x === 0).length, 2);
  }
});

test('목표에 도달할 수 없어도 필수 분리·고정, 성비와 평균 성적을 보호한다', () => {
  const blocked = [
    { relations: [{ id: 'r', type: 'must_separate', members: ['s0', 's2'] }] },
    { relations: [0, 2].map(i => ({ id: 'r' + i, type: 'fixed', members: ['s' + i], classNo: i / 2 + 1 })) },
    { genders: ['남', '여', '남', '여'] },
    { scores: [100, 0, 100, 0] },
  ];
  for (const options of blocked) assert.deepEqual(fixture({ net: 'strong', ...options }), [0, 0, 1, 1]);
});
