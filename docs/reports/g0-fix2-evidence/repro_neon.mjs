// Neon 2차 검수 결함 1·2 재현 스크립트 (합성 메시지만 사용). 사용: node repro_neon.mjs <sync_protocol.mjs 경로>
// 출력 형식은 검수 보고서와 같다: 'duplicate <version> <duplicates> <isLive>', 'v3 known <known> <version> <isLive>', 'late v2 <version> <known> <isLive> <tick 재요청 수>'
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const mod = await import(pathToFileURL(resolve(process.argv[2] ?? '../../../poc/collect-sync/sync_protocol.mjs')).href);
const { ParticipantClient, MSG, assignmentHash } = mod;
let clock = 0;
const mk = () => { const sent = []; const c = new ParticipantClient({ clientId: 't', send: (raw) => sent.push(JSON.parse(raw)), now: () => clock }); c.join('s', 'x'); return { c, sent }; };
const v = (version, asg) => ({ sessionId: 's', version, view: { assignment: asg }, stateHash: assignmentHash(version, asg) });
const A1 = { a: '1', b: '2' }, A2 = { a: '2', b: '1' }, A3 = { a: '1', b: '1' };
const delta = (version, asg, changes) => ({ sessionId: 's', type: MSG.DELTA, version, baseVersion: version - 1, changes: { assignment: changes }, stateHash: assignmentHash(version, asg) });

// 결함 2: v2 적용 → 끊김·재접속(haveVersion=2) → 이미 받은 v2 묶음이 중복 도착
{
  const { c } = mk();
  c.receive({ ...v(1, A1), type: MSG.WELCOME, token: 'tk' });
  const d2 = delta(2, A2, { a: '2', b: '1' });
  c.receive(d2);
  c.disconnect(); c.reconnect();
  c.receive({ sessionId: 's', type: MSG.DELTA_BATCH, deltas: [d2] });
  console.log('duplicate', c.version, c.stats.duplicates, c.display().isLive);
}
// 결함 1: v2 화면에서 HEARTBEAT(v3)로 더 새 버전을 안 뒤, 늦게 온 v2 SNAPSHOT
{
  const { c } = mk();
  c.receive({ ...v(1, A1), type: MSG.WELCOME, token: 'tk' });
  c.receive(delta(2, A2, { a: '2', b: '1' }));
  c.receive({ sessionId: 's', type: MSG.HEARTBEAT, version: 3, stateHash: assignmentHash(3, A3) });
  console.log('v3 known', c.knownHostVersion, c.version, c.display().isLive);
  c.receive({ ...v(2, A2), type: MSG.SNAPSHOT });
  const before = c.stats.resyncRequests;
  clock += 3000; c.tick();
  console.log('late v2', c.version, c.knownHostVersion, c.display().isLive, c.stats.resyncRequests - before);
}
