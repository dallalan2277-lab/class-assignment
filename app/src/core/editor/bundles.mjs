// 필수 동반 묶음 (05 §7.1, D-004)
// 묶음 = MUST_TOGETHER(쌍 must_together · 그룹 together_group) 관계로 이어진 학생들의 연결 요소(Union-Find).
// - A-B 동반, B-C 동반이면 [A+B+C] 하나의 묶음. 권장 동반(PREFER_TOGETHER)은 묶음을 만들지 않는다.
// - core/engine 을 import 하지 않는다(explain 이 이 모듈을 쓰므로 엔진 import 금지 규칙이 이어진다). Union-Find 를 따로 둔다.
// - 제외(excluded) 학생은 묶음에 넣지 않는다.

class DisjointSet {
  constructor() { this.parent = new Map(); }
  add(x) { if (!this.parent.has(x)) this.parent.set(x, x); }
  find(x) {
    let r = x;
    while (this.parent.get(r) !== r) r = this.parent.get(r);
    while (this.parent.get(x) !== r) { const n = this.parent.get(x); this.parent.set(x, r); x = n; }
    return r;
  }
  union(a, b) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb); }
}

/**
 * @returns {{ bundleOf: Map<string,string>, bundles: Map<string,{bundleId:string, members:string[], size:number}>,
 *            membersOf:(id:string)=>string[], isBundled:(id:string)=>boolean, expand:(ids:string[])=>string[] }}
 */
export function computeBundles(instance) {
  const ds = new DisjointSet();
  const active = instance.students.filter((s) => !s.excluded).map((s) => s.studentId);
  const activeSet = new Set(active);
  for (const id of active) ds.add(id);
  for (const r of instance.relations || []) {
    if (r.type !== 'MUST_TOGETHER') continue;
    const ms = r.members.filter((m) => activeSet.has(m));
    for (let i = 1; i < ms.length; i++) ds.union(ms[0], ms[i]);
  }
  const groups = new Map();
  for (const id of active) {
    const root = ds.find(id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(id);
  }
  const bundles = new Map();
  const bundleOf = new Map();
  for (const members of groups.values()) {
    members.sort();
    const bundleId = members.join('+');
    bundles.set(bundleId, { bundleId, members, size: members.length });
    for (const m of members) bundleOf.set(m, bundleId);
  }
  const membersOf = (id) => (bundleOf.has(id) ? bundles.get(bundleOf.get(id)).members.slice() : [id]);
  return {
    bundleOf, bundles, membersOf,
    isBundled: (id) => (bundleOf.has(id) ? bundles.get(bundleOf.get(id)).size > 1 : false),
    expand(ids) {
      const out = [];
      const seen = new Set();
      for (const id of ids) for (const m of membersOf(id)) if (!seen.has(m)) { seen.add(m); out.push(m); }
      return out;
    },
  };
}

/** 각 반에 있는 묶음 목록: Map<classId, bundleId[]> (묶음의 반 = 첫 구성원의 반) */
export function bundlesByClass(bundleInfo, assignment) {
  const out = new Map();
  for (const b of bundleInfo.bundles.values()) {
    const cid = assignment[b.members[0]];
    if (cid === undefined) continue;
    if (!out.has(cid)) out.set(cid, []);
    out.get(cid).push(b.bundleId);
  }
  return out;
}
