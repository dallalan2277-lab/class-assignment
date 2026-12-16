// bench.mjs — 수합·암호화·동기화 실측 (합성 데이터). 실행: node poc/collect-sync/bench.mjs
// 결과는 JSON 으로 출력한다. 문서(03_collect_sync_poc.md)의 수치는 이 출력에서 옮겨 적는다.
import { makeProject, teacherFillsAll, mulberry32 } from './fixtures.mjs';
import { Collector, buildAllClassPackages, createDraftSubmission, markSubmitted, addRelation, importEncryptedSubmissions } from './collector.mjs';
import { packClasspack, unpackClasspack } from './crypto_pack.mjs';
import { HostSession, ParticipantClient } from './sync_protocol.mjs';
import { participantSnapshot, checkMustConstraints } from './projections.mjs';

const PW = 'bench-password-2026';
const ms = (t0) => Math.round((performance.now() - t0) * 10) / 10;
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

async function scenario(total, male, cc, tc) {
  const project = makeProject({ total, male, currentClassCount: cc, targetClassCount: tc, seed: total });
  const drafts = buildAllClassPackages(project).map((pkg, i) => {
    const d = teacherFillsAll(createDraftSubmission(pkg), i + 1);
    addRelation(d, { relationType: 'must_separate', studentIds: [pkg.ownStudents[0].studentId, pkg.otherStudents[i].studentId] });
    addRelation(d, { relationType: 'prefer_together', studentIds: [pkg.ownStudents[1].studentId, pkg.ownStudents[2].studentId] });
    markSubmitted(d);
    return d;
  });
  return { project, drafts };
}

function greedyAssign(project, snapshot) {
  const ids = project.targetClassSettings.classIds;
  const sep = snapshot.relations.filter((r) => r.strength === 'must' && r.family === 'separate');
  const asg = {}; const cnt = Object.fromEntries(ids.map((c) => [c, 0]));
  for (const s of project.students) {
    const c = [...ids].sort((a, b) => cnt[a] - cnt[b]).find((k) => sep.every((r) => !(r.studentIds.includes(s.studentId) && r.studentIds.some((o) => o !== s.studentId && asg[o] === k))));
    asg[s.studentId] = c; cnt[c]++;
  }
  return asg;
}

const out = { node: globalThis.navigator?.userAgent ?? 'node', date: new Date().toISOString(), results: [] };

// 1) PBKDF2 600,000회 키 유도 + 암복호 (파일 1개당)
{
  const { drafts } = await scenario(136, 67, 5, 5);
  const packT = [], unpackT = [];
  for (let i = 0; i < 5; i++) {
    let t0 = performance.now(); const b = await packClasspack(drafts[0], PW); packT.push(ms(t0));
    t0 = performance.now(); await unpackClasspack(b, PW); unpackT.push(ms(t0));
  }
  out.results.push({ name: 'classpack 1개 암호화/복호화 (PBKDF2 600k, 27~28명 학급)', packMedianMs: median(packT), unpackMedianMs: median(unpackT), packMs: packT, unpackMs: unpackT });
}

for (const [total, male, cc, tc] of [[136, 67, 5, 5], [136, 67, 5, 6], [300, 152, 10, 10]]) {
  const { project, drafts } = await scenario(total, male, cc, tc);
  const files = [];
  let t0 = performance.now();
  for (const d of drafts) files.push({ name: `${d.currentClassId}.classpack`, bytes: await packClasspack(d, PW) });
  const packAll = ms(t0);
  const fileSizes = files.map((f) => f.bytes.length);
  const c = new Collector(project);
  t0 = performance.now();
  await importEncryptedSubmissions(c, files, PW);
  const importAll = ms(t0);
  const mergeT = [];
  for (let i = 0; i < 20; i++) { const t = performance.now(); c.dashboard(); mergeT.push(ms(t)); }
  t0 = performance.now(); const snap = c.createSnapshot().snapshot; const snapMs = ms(t0);
  const plan = { kind: 'PlanVersion', planId: 'b', snapshotId: snap.snapshotId, version: 0, assignment: greedyAssign(project, snap), status: 'draft', createdAt: new Date().toISOString() };
  const hostState = { project, snapshot: snap, plan };
  // 동기화: 호스트 1 + 참여자 6, 교환 200회
  const sent = [];
  const clients = {};
  const host = new HostSession({ hostState, send: (to, raw) => { sent.push(raw.length); clients[to]?.receive(raw); } });
  for (let i = 1; i <= 6; i++) {
    const id = `T${i}`;
    clients[id] = new ParticipantClient({ clientId: id, send: (raw) => host.receive(id, raw) });
    clients[id].join(host.sessionId, host.joinCode);
    host.approve(id);
  }
  const welcomeBytes = JSON.stringify(participantSnapshot(host.state)).length;
  const rand = mulberry32(1);
  const ids = Object.keys(plan.assignment);
  const swapT = []; let swaps = 0, blocked = 0;
  const before = sent.length;
  while (swaps < 200) {
    const a = ids[Math.floor(rand() * ids.length)], b = ids[Math.floor(rand() * ids.length)];
    if (host.state.plan.assignment[a] === host.state.plan.assignment[b]) continue;
    const t = performance.now(); const r = host.applySwap(a, b); swapT.push(performance.now() - t);
    if (r.ok) swaps++; else blocked++;
  }
  const deltaSizes = sent.slice(before);
  const converged = Object.values(clients).every((cl) => cl.version === host.version && JSON.stringify(cl.view.assignment) === JSON.stringify(host.state.plan.assignment));
  out.results.push({
    name: `${total}명 (현재 ${cc}반 → 새 ${tc}반)`,
    classpackFileBytes: { min: Math.min(...fileSizes), max: Math.max(...fileSizes) },
    packAllMs: packAll,
    importAllDecryptValidateMergeMs: importAll,
    dashboardMergeMedianMs: median(mergeT),
    snapshotMs: snapMs,
    participantSnapshotBytes: welcomeBytes,
    deltaBytesMedian: median(deltaSizes),
    swapApplyBroadcastMedianMs: Math.round(median(swapT) * 1000) / 1000,
    swapsAccepted: swaps,
    swapsBlockedByMust: blocked,
    participants: 6,
    allParticipantsConverged: converged,
    mustOk: checkMustConstraints(snap, host.state.plan.assignment).ok,
  });
}

console.log(JSON.stringify(out, null, 2));
