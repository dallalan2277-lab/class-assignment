// lookups.mjs — 학생·학급 이름 찾기(화면에는 내부 ID 대신 이름을 쓴다). 프로젝트 객체마다 한 번만 만든다.
const cache = new WeakMap();

export function lookupsOf(project) {
  if (!project) {
    const id = (x) => x;
    return { byId: new Map(), student: id, studentFull: id, current: id, target: id, classNo: () => '' };
  }
  let l = cache.get(project);
  if (l) return l;
  const byId = new Map(project.students.map((s) => [s.studentId, s]));
  const cur = new Map((project.currentClasses ?? []).map((c) => [c.currentClassId, c.label]));
  const tgt = new Map((project.targetClassSettings?.classes ?? []).map((c) => [c.classId, c.name || c.classId]));
  const current = (id) => cur.get(id) ?? id;
  const short = (id) => (String(current(id)).match(/(\d+)\s*반/) ?? [])[0]?.replace(/\s+/g, '') ?? current(id);
  l = {
    byId,
    student: (id) => byId.get(id)?.name ?? '(명단에 없는 학생)',
    /** "3반 12번 김가상" — 동명이인이 있어도 구분되게 기존 반·번호를 붙인다. */
    studentFull: (id) => { const s = byId.get(id); return s ? `${short(s.currentClassId)} ${s.currentNumber}번 ${s.name}` : '(명단에 없는 학생)'; },
    current,
    currentShort: short,
    target: (id) => tgt.get(id) ?? id,
  };
  cache.set(project, l);
  return l;
}

/** 배포 패키지(담임 화면)용: 자기 반 + 다른 반 4항목 목록에서 이름 찾기 */
const pkgCache = new WeakMap();
export function pkgLookups(pkg) {
  let l = pkgCache.get(pkg);
  if (l) return l;
  const byId = new Map([...pkg.ownStudents, ...pkg.otherStudents].map((s) => [s.studentId, s]));
  const classNo = (cid) => { const n = String(cid).match(/\d+/); return n ? `${n[0]}반` : cid; };
  l = {
    byId,
    classNo,
    student: (id) => byId.get(id)?.name ?? '(명단에 없는 학생)',
    studentFull: (id) => { const s = byId.get(id); return s ? `${classNo(s.currentClassId)} ${s.currentNumber}번 ${s.name}` : '(명단에 없는 학생)'; },
  };
  pkgCache.set(pkg, l);
  return l;
}
