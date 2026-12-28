import { MARKS, nameKey } from './cells.mjs';

/** 학생 표의 표시용 정보. 원래 행과 정렬 순서는 그대로 둔다. */
export function practiceSummary(students) {
  const total = students.length;
  const practiceCount = students.filter((s) => /\(가상\)$/.test(String(s?.name ?? ''))).length;
  const realCount = total - practiceCount;
  return { total, practiceCount, realCount, isPracticeOnly: total > 0 && realCount === 0, isMixed: practiceCount > 0 && realCount > 0 };
}

export function recentEditors(students, { me, who = (email) => email, now = Date.now(), windowMs = 10 * 60 * 1000 } = {}) {
  const latest = new Map();
  for (const { updatedBy: email, updatedField, updatedAt } of students) {
    if (!email || email === me || updatedField === 'create') continue;
    const at = updatedAt instanceof Date ? updatedAt.getTime() : updatedAt?.toMillis?.() ?? updatedAt;
    if (!Number.isFinite(at) || at > now || now - at > windowMs) continue;
    if (!latest.has(email) || latest.get(email) < at) latest.set(email, at);
  }
  return [...latest].sort((a, b) => b[1] - a[1]).map(([email, at]) => ({ email, name: who(email), at }));
}

export function duplicateNameSet(students) {
  const seen = new Set(), duplicates = new Set();
  for (const student of students) {
    const name = nameKey(student.name);
    if (!name) continue;
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  return duplicates;
}

/** 그 학생에게 붙일 표시 글자들: 다문화·특수반, 그리고 이름이 같은 학생이 더 있으면 동명이인. */
export function markLabels(student, duplicates) {
  return [
    ...MARKS.filter(({ key }) => student[key] === true).map(({ label }) => label),
    ...(duplicates?.has(nameKey(student.name)) ? ['동명이인'] : []),
  ];
}

function progress(total, done) {
  return { total, done, remaining: total - done, pct: total ? Math.round(done * 100 / total) : 0 };
}

export function classProgressSummary(analysis) {
  const classes = analysis.input.classes.map(({ prevClass, total, gradeDone, relationCount }) => ({
    prevClass, ...progress(total, gradeDone), complete: total > 0 && gradeDone === total, relationCount,
  }));
  const done = classes.reduce((n, c) => n + c.done, 0);
  return { ...progress(analysis.total, done), classes };
}

export function filterInputStudents(students, { range = 'all', unseenOnly, unseenIds, unseenSnap, query } = {}) {
  const search = nameKey(query);
  const seat = /^(\d+)(?:반|-)(\d+)번?$/.exec(search);
  const cls = /^(\d+)반$/.exec(search);
  const unseen = unseenOnly ? new Set(unseenIds) : null;
  // 필터를 켠 뒤 등급을 입력한 행도 끌 때까지 화면에 남긴다.
  if (unseen && unseenSnap) for (const id of unseenSnap) unseen.add(id);
  let outsideMatchCount = 0;
  const items = [];
  for (const s of students) {
    if (seat) {
      if (s.prevClass !== Number(seat[1]) || s.number !== Number(seat[2])) continue;
    } else if (cls) {
      if (s.prevClass !== Number(cls[1])) continue;
    } else if (search && !nameKey(s.name).includes(search)) continue;

    const inside = range === 'all' || (range === 'none' ? s.prevClass == null : s.prevClass === Number(range));
    if (!inside) {
      if (search) outsideMatchCount++;
    } else if (!unseen || unseen.has(s.id)) items.push(s);
  }
  return { items, outsideMatchCount };
}

export function findNextUnreviewed(students, currentId, unseenSet) {
  const start = students.findIndex((s) => s.id === currentId);
  for (let offset = 1; offset <= students.length; offset++) {
    const { id } = students[(start + offset) % students.length];
    if (id !== currentId && unseenSet.has(id)) return id;
  }
  return null;
}
