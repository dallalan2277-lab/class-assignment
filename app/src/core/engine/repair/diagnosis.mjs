import { preflight } from '../preflight.mjs';
import { diagnoseInfeasible, getHighs } from '../solver_highs.mjs';
import { repairModel, limitsOf } from './model.mjs';
import { search } from './search.mjs';
import { optimize } from './highs.mjs';

// 정원은 반마다 한 조건이다. 조건을 뺀 복사본은 원인 확인에만 쓰고 배정은 반환하지 않는다.
function conditions(instance) {
  const items = instance.relations.filter(r => r.type.startsWith('MUST_')).map(r =>
    ({ code: r.type, relationId: r.relationId, studentIds: r.members, source: r }));
  for (const f of instance.fixed) items.push({ code: 'FIXED', classId: f.classId, studentIds: [f.studentId], source: f });
  if (instance.genderRule?.mode === 'hard') items.push({ code: 'GENDER_RULE', studentIds: [], source: instance.genderRule });
  for (const c of instance.classes) items.push({ code: 'CAPACITY', classId: c.classId, studentIds: [], source: c });
  return items;
}

function present(instance, items, partial) {
  const names = new Map(instance.students.map(s => [s.studentId, s.name || s.studentId]));
  const labels = new Map(instance.classes.map((c, i) => [c.classId, c.name || (i + 1) + '반']));
  const fixed = new Map(items.filter(i => i.code === 'FIXED').map(i => [i.studentIds[0], i.classId]));
  const conflicts = [], teacherDecisions = [];
  for (const { source, ...item } of items) {
    const { code, relationId, classId, studentIds } = item;
    const who = studentIds.map(id => names.get(id)).join('·'), where = labels.get(classId);
    const classIds = classId ? [classId] : [...new Set(studentIds.map(id => fixed.get(id)).filter(Boolean))];
    let text, choice;
    if (relationId != null) {
      const kind = code === 'MUST_SEPARATE' ? '분리' : '동반';
      text = who + ' 필수 ' + kind;
      choice = who + ' 학생의 관계를 권장 ' + kind + (code === 'MUST_SEPARATE' ? '로' : '으로') + ' 바꿀지 정해 주세요.';
    } else if (code === 'FIXED') {
      text = who + ' 학생의 ' + where + ' 고정';
      choice = text + '을 풀지 정해 주세요.';
    } else if (code === 'CAPACITY') {
      text = where + ' 정원 ' + source.minSize + '∼' + source.maxSize + '명';
      choice = where + '의 최소 인원을 낮추거나 최대 인원을 늘릴지 정해 주세요.';
    } else {
      text = '학급별 남녀 인원 필수 범위';
      choice = '필수로 정한 남녀 인원 범위를 넓힐지 정해 주세요.';
    }
    conflicts.push({ ...item, kind: code, classIds, relationIds: relationId == null ? [] : [relationId], text });
    teacherDecisions.push({ code: 'REVIEW_' + code, text: choice });
  }
  return { conflicts, teacherDecisions, partial };
}

export async function narrowConflict(instance, base, before, { end, loadHighs, shouldCancel, seed }) {
  const all = conditions(instance), remaining = () => end - performance.now();
  const stopped = () => remaining() <= 0 || shouldCancel?.();
  const n = instance.students.length;
  function make(items) {
    const kept = new Set(items.map(i => i.source));
    return { ...instance, relations: instance.relations.filter(r => kept.has(r)),
      fixed: instance.fixed.filter(f => kept.has(f)), genderRule: kept.has(instance.genderRule) ? instance.genderRule : null,
      // 정원을 뺀 반은 모두 전교생을 수용한다. 상한을 서로 다르게 두어 공용 진단기도 반을 묶지 않는다.
      classes: instance.classes.map((c, i) => kept.has(c) ? c : { ...c, minSize: 0, maxSize: n + i }) };
  }
  const loaderOpts = loadHighs === true ? undefined : loadHighs;
  async function impossible(trial) {
    if (stopped()) return null;
    if (preflight(trial, { requireReviewed: false }).status === 'INFEASIBLE') return true;
    const m = repairModel(trial, base, before), limits = limitsOf(m, null);
    if (m.units.length <= 14) {
      const js = search(m, limits, end, true);
      return js.best ? false : js.complete ? true : null;
    }
    if (!loadHighs) return null;
    const highs = await getHighs(loaderOpts);
    const result = optimize(highs, m, limits, null, Math.min(end, performance.now() + 500), seed, shouldCancel, true);
    return result.best ? false : result.impossible ? true : null;
  }

  let items = all;
  try {
    const other = all.filter(i => i.code !== 'CAPACITY');
    const uncapped = make(other);
    if (await impossible(uncapped)) {
      items = other;
      // 사전 검사에서 걸린 모순(동반 묶음 안의 분리 등)은 모형을 만들기 전에 직접 확인한다.
      if (loadHighs && !stopped() && preflight(uncapped).status === 'OK') {
        await getHighs(loaderOpts);
        if (remaining() > 10) {
          const result = await diagnoseInfeasible(uncapped, { loaderOpts, maxItems: items.length,
            perCheckSec: Math.min(0.5, remaining() / 4000), budgetMs: remaining() * 0.75 });
          if (!result.partial && result.conflict.length) {
            const ids = new Set(result.conflict.map(i => i.id));
            items = items.filter(i => ids.has(i.relationId ?? (i.code === 'FIXED' ? 'FIX:' + i.studentIds[0] : 'GENDER_RULE')));
            return present(instance, items, false);
          }
        }
      }
    }
    // 조건 하나를 제외하고도 불가능함이 확인될 때에만 그 조건을 원인에서 뺀다.
    let partial = false;
    for (let i = 0; i < items.length;) {
      if (stopped()) { partial = true; break; }
      const rest = items.filter((_, j) => j !== i);
      const blocked = await impossible(make(rest));
      if (blocked) items = rest;
      else { if (blocked == null) partial = true; i++; }
    }
    return present(instance, items, partial);
  } catch {
    return present(instance, items, true);
  }
}
