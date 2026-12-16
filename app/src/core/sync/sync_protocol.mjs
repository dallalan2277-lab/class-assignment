// sync_protocol.mjs — 학년 협의회 실시간 공동 열람 동기화 상태 머신 (전송 방식과 무관)
// WebRTC DataChannel / 로컬망 WebSocket / BroadcastChannel 어느 것이든 "문자열 메시지를 보내고 받는 send 함수"만 있으면 된다.
// 타이머를 직접 쓰지 않는다: 시각은 now() 로 주입하고, 빠진 이벤트 점검은 tick() 을 불러 진행한다(시험 재현성).
//
// 원칙
// - 호스트 상태가 유일한 기준(source of truth). 참여자는 읽기 전용이며 호스트가 모든 편집 명령을 거부한다.
// - 참여 코드만으로는 들어올 수 없다: 추측하기 어려운 sessionId(128비트) + 만료되는 참여 코드 + 호스트의 명시적 승인 → 개인 토큰(256비트) 발급.
// - 참여자에게는 projections.mjs 의 참여자 화면 자료만 보낸다(개별 등급·성적·관계·사유 없음).
// - 버전은 1씩 단조 증가. 초기 스냅샷 + 변경분(DELTA). 순서 뒤바뀜은 버퍼로, 누락은 스냅샷 재동기화로 복구.
//
// [G1 추가]
// - applyEdit(op): SWAP(1:1·묶음 교환) + MOVE(단순·묶음 이동) + undoOfVersion(되돌리기 = 반대 동작을 "새 버전"으로). 05 §2.11, §7.2, §7.5
// - canApply 는 반드시 밖에서 주입한다(독립 검증기 validateHard 등, 05 §7.4). 주입하지 않으면 모든 편집을 VALIDATOR_REQUIRED 로 거부(fail-closed).
//   PoC 의 checkMustConstraints(관계·고정만, 정원·성비 미검사)에 조용히 기대지 않는다.
// - participantStatsLevel: 'sizeGender'(기본) | 'full' 협의 중 바꿀 수 있음(바꾸면 모든 참여자에게 전체 SNAPSHOT 재전송).
// - 성적 미사용(academicSettings.enabled=false)이면 참여자 자료에 scoreAvg 등이 아예 없다(projections.mjs).
// - 같은 PC 전자칠판(BoardBroadcaster/BoardDisplay)은 app/src/transport/broadcast.mjs 로 옮겼다.
import { fingerprint, deepClone } from '../schema/schema.mjs';
import { participantSnapshot, participantChanges, statsLevelOf } from '../projections/projections.mjs';
import { PARTICIPANT_STATS_LEVELS } from '../schema/schema.mjs';

export const MSG = Object.freeze({
  JOIN_REQUEST: 'JOIN_REQUEST', JOIN_PENDING: 'JOIN_PENDING', JOIN_REJECTED: 'JOIN_REJECTED', WELCOME: 'WELCOME',
  DELTA: 'DELTA', DELTA_BATCH: 'DELTA_BATCH', SNAPSHOT: 'SNAPSHOT', RESYNC_REQUEST: 'RESYNC_REQUEST',
  COMMAND: 'COMMAND', COMMAND_REJECTED: 'COMMAND_REJECTED', HEARTBEAT: 'HEARTBEAT', SESSION_ENDED: 'SESSION_ENDED',
  ERROR: 'ERROR', LEAVE: 'LEAVE',
});

/** 메시지 겉봉투에 쓰이는 항목 이름(누출 검사 때 허용 목록에 더한다). */
export const WIRE_ENVELOPE_KEYS = Object.freeze([
  'type', 'sessionId', 'token', 'clientId', 'displayName', 'joinCode', 'code', 'version', 'baseVersion', 'stateHash',
  'view', 'changes', 'op', 'deltas', 'haveVersion', 'reqId', 'command', 'studentIds', 'toClassIds', 'message',
  'fromClassIds', 'undoOfVersion', // [G1] MOVE·되돌리기
]);

export const EDIT_COMMANDS = Object.freeze(['SWAP', 'MOVE']);

/** canApply 를 주입하지 않았을 때의 판정: 항상 거부(fail-closed). */
const REQUIRE_VALIDATOR = () => ({ ok: false, code: 'VALIDATOR_REQUIRED', violations: [] });

const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0/O/1/I 제외, 32글자

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function randomToken(nBytes) {
  return b64url(crypto.getRandomValues(new Uint8Array(nBytes)));
}
export function makeJoinCode(len = 6) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return [...bytes].map((b) => JOIN_CODE_ALPHABET[b & 31]).join(''); // 256 은 32 의 배수라 치우침 없음
}
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export function assignmentHash(version, assignment) {
  return fingerprint({ version, assignment });
}

// ---------------------------------------------------------------------------
// 호스트(담당 교사) — 유일하게 편집 가능
// ---------------------------------------------------------------------------

export class HostSession {
  /**
   * @param {object} o
   * @param {object} o.hostState { project, snapshot, plan:{planId,version,assignment} }
   * @param {(clientId:string, raw:string)=>void} o.send
   */
  /**
   * @param {(next:object, ctx:{op, prevAssignment})=>{ok:boolean, code?, violations?, validation?}} [o.canApply]
   *        편집 확정 판정(독립 검증기). 없으면 모든 편집 거부(VALIDATOR_REQUIRED).
   * @param {(assignment)=>{mustViolationCount, preferSatisfiedCount, preferTotalCount}} [o.summarizeConstraints]
   *        참여자 constraintSummary 를 같은 검증기로 채울 때 주입(없으면 PoC checkMustConstraints).
   * @param {'sizeGender'|'full'} [o.participantStatsLevel] 기본: hostState.participantStatsLevel ?? 'sizeGender'
   */
  constructor({ hostState, send, now = () => Date.now(), joinCodeTtlMs = 10 * 60 * 1000, maxFailedJoins = 5, logWindow = 50, canApply = null, onJoinRequest = null, summarizeConstraints = null, participantStatsLevel = undefined }) {
    this.state = deepClone(hostState);
    if (participantStatsLevel !== undefined) this.state.participantStatsLevel = participantStatsLevel;
    statsLevelOf(this.state); // 알 수 없는 수준이면 여기서 오류
    this.summarizeConstraints = summarizeConstraints;
    this.changeLog = []; // ChangeLogEntry (05 §2.7) — 관계 사유 없음
    this._undoStack = [];
    this._redoStack = [];
    this._sendRaw = send;
    this.now = now;
    this.joinCodeTtlMs = joinCodeTtlMs;
    this.maxFailedJoins = maxFailedJoins;
    this.logWindow = logWindow;
    this.hasValidator = typeof canApply === 'function';
    this.canApply = this.hasValidator ? canApply : REQUIRE_VALIDATOR;
    this.onJoinRequest = onJoinRequest;
    this.sessionId = randomToken(16);
    this.status = 'open';
    this.clients = new Map(); // clientId → { status:'pending'|'approved', token, displayName }
    this.log = [];
    this.audit = []; // 학생 자료 없이 사건만 기록
    this.failedJoins = 0;
    this.rotateJoinCode();
  }

  get version() { return this.state.plan.version; }
  get stateHash() { return assignmentHash(this.state.plan.version, this.state.plan.assignment); }

  rotateJoinCode() {
    this.joinCode = makeJoinCode();
    this.joinCodeIssuedAt = this.now();
    this.failedJoins = 0;
  }

  _send(clientId, msg) { this._sendRaw(clientId, JSON.stringify({ sessionId: this.sessionId, ...msg })); }
  _broadcast(msg) { for (const [id, c] of this.clients) if (c.status === 'approved') this._send(id, msg); }
  _audit(event, clientId, code) { this.audit.push({ at: this.now(), event, clientId, code }); }

  /** 전송 계층에서 받은 원시 메시지. fromClientId 는 전송 계층이 알려 주는 연결 식별자. */
  receive(fromClientId, raw) {
    let msg;
    try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { this._audit('BAD_MESSAGE', fromClientId, 'PARSE_ERROR'); return; }
    if (!msg || typeof msg !== 'object') return;
    if (this.status === 'ended') { this._audit('AFTER_END', fromClientId, msg.type); this._send(fromClientId, { type: MSG.SESSION_ENDED }); return; }
    if (!safeEqual(msg.sessionId, this.sessionId)) { this._audit('UNKNOWN_SESSION', fromClientId, msg.type); this._send(fromClientId, { type: MSG.ERROR, code: 'UNKNOWN_SESSION' }); return; }
    if (msg.type === MSG.JOIN_REQUEST) return this._handleJoin(fromClientId, msg);
    const c = this.clients.get(fromClientId);
    if (!c || c.status !== 'approved' || !safeEqual(msg.token, c.token)) {
      this._audit('UNAUTHORIZED', fromClientId, msg.type);
      this._send(fromClientId, { type: MSG.ERROR, code: 'UNAUTHORIZED' });
      return;
    }
    switch (msg.type) {
      case MSG.COMMAND:
        // 참여자는 읽기 전용: 어떤 편집 명령도 호스트가 거부한다(클라이언트 화면 차단과 별개로 서버 측 검증).
        this._audit('COMMAND_REJECTED', fromClientId, 'FORBIDDEN_READ_ONLY');
        this._send(fromClientId, { type: MSG.COMMAND_REJECTED, code: 'FORBIDDEN_READ_ONLY', version: this.version });
        return;
      case MSG.RESYNC_REQUEST:
        return this._handleResync(fromClientId, msg.haveVersion, msg.reqId);
      case MSG.LEAVE:
        this.clients.delete(fromClientId);
        this._audit('LEAVE', fromClientId, null);
        return;
      default:
        this._send(fromClientId, { type: MSG.ERROR, code: 'UNKNOWN_TYPE' });
    }
  }

  _handleJoin(from, msg) {
    if (this.clients.get(from)?.status === 'approved') { this._send(from, { type: MSG.JOIN_REJECTED, code: 'ALREADY_JOINED' }); return; }
    if (this.now() - this.joinCodeIssuedAt > this.joinCodeTtlMs) { this._audit('JOIN_REJECTED', from, 'CODE_EXPIRED'); this._send(from, { type: MSG.JOIN_REJECTED, code: 'CODE_EXPIRED' }); return; }
    if (!safeEqual(String(msg.joinCode ?? '').toUpperCase(), this.joinCode)) {
      this.failedJoins += 1;
      this._audit('JOIN_REJECTED', from, 'WRONG_CODE');
      if (this.failedJoins >= this.maxFailedJoins) { this.rotateJoinCode(); this._audit('CODE_ROTATED', null, 'TOO_MANY_FAILURES'); }
      this._send(from, { type: MSG.JOIN_REJECTED, code: 'WRONG_CODE' });
      return;
    }
    this.clients.set(from, { status: 'pending', token: null, displayName: String(msg.displayName ?? '').slice(0, 40) });
    this._audit('JOIN_PENDING', from, null);
    this._send(from, { type: MSG.JOIN_PENDING }); // 승인 전에는 학생 자료를 한 글자도 보내지 않는다
    this.onJoinRequest?.(from, this.clients.get(from).displayName);
  }

  pendingClients() { return [...this.clients].filter(([, c]) => c.status === 'pending').map(([id, c]) => ({ clientId: id, displayName: c.displayName })); }
  approvedClients() { return [...this.clients].filter(([, c]) => c.status === 'approved').map(([id]) => id); }

  approve(clientId) {
    const c = this.clients.get(clientId);
    if (this.status !== 'open' || !c || c.status !== 'pending') return { ok: false, code: 'NOT_PENDING' };
    c.status = 'approved';
    c.token = randomToken(32);
    this._audit('APPROVED', clientId, null);
    this._send(clientId, { type: MSG.WELCOME, token: c.token, version: this.version, stateHash: this.stateHash, view: this.participantView() });
    return { ok: true };
  }

  deny(clientId) {
    if (!this.clients.has(clientId)) return { ok: false };
    this.clients.delete(clientId);
    this._audit('DENIED', clientId, null);
    this._send(clientId, { type: MSG.JOIN_REJECTED, code: 'HOST_DENIED' });
    return { ok: true };
  }

  _projOpts() { return { summarizeConstraints: this.summarizeConstraints ?? undefined }; }
  /** 지금 참여자에게 보내는 화면 자료(수준·성적 사용 여부 반영). */
  participantView() { return participantSnapshot(this.state, this._projOpts()); }

  /** 호스트만 쓸 수 있는 1:1 맞교환(PoC 호환 이름). applyEdit 의 SWAP 과 같은 경로·같은 검증기를 쓴다. */
  applySwap(studentA, studentB) {
    if (this.status !== 'open') return { ok: false, code: 'SESSION_ENDED' };
    const asg = this.state.plan.assignment;
    const ca = asg[studentA], cb = asg[studentB];
    if (!ca || !cb) return { ok: false, code: 'UNKNOWN_STUDENT' };
    if (ca === cb) return { ok: false, code: 'SAME_CLASS' };
    return this.applyEdit({ command: 'SWAP', studentIds: [studentA, studentB], toClassIds: [cb, ca] });
  }

  /**
   * 편집 동작을 정규화하고 구조를 검사한다(검증기 호출 전). 두 모양을 받는다.
   *  - 전송 모양: { command, studentIds:[...], toClassIds:[...], undoOfVersion? }
   *  - 편집기 모양(05 §7.2): { command, sideA:{studentIds}, sideB:{studentIds}|null, toClassIdForA?, undoOfVersion? }
   * 규칙: SWAP = 정확히 두 반, 각 학생은 상대 반으로(양쪽 모두 1명 이상). MOVE = 한 반의 학생들이 다른 한 반으로.
   */
  normalizeEdit(op) {
    const bad = (code, extra = {}) => ({ ok: false, code, ...extra });
    if (!op || typeof op !== 'object' || !EDIT_COMMANDS.includes(op.command)) return bad('INVALID_OP');
    const asg = this.state.plan.assignment;
    const classIds = new Set(this.state.project.targetClassSettings.classIds);
    let studentIds, toClassIds;
    if (op.sideA) {
      const a = [...(op.sideA.studentIds ?? [])];
      const b = [...(op.sideB?.studentIds ?? [])];
      const fromA = asg[a[0]], fromB = asg[b[0]];
      if (op.command === 'SWAP') {
        studentIds = [...a, ...b];
        toClassIds = [...a.map(() => fromB), ...b.map(() => fromA)];
      } else {
        if (b.length) return bad('INVALID_OP');
        studentIds = a;
        toClassIds = a.map(() => op.toClassIdForA);
      }
    } else {
      studentIds = Array.isArray(op.studentIds) ? [...op.studentIds] : null;
      toClassIds = Array.isArray(op.toClassIds) ? [...op.toClassIds] : null;
    }
    if (!studentIds || !toClassIds || !studentIds.length || studentIds.length !== toClassIds.length) return bad('INVALID_OP');
    if (new Set(studentIds).size !== studentIds.length) return bad('DUPLICATE_STUDENT');
    const unknown = studentIds.filter((id) => typeof asg[id] !== 'string');
    if (unknown.length) return bad('UNKNOWN_STUDENT', { studentIds: unknown });
    if (!toClassIds.every((c) => classIds.has(c))) return bad('UNKNOWN_CLASS');
    const fromClassIds = studentIds.map((id) => asg[id]);
    if (fromClassIds.some((f, i) => f === toClassIds[i])) return bad('SAME_CLASS');
    const froms = [...new Set(fromClassIds)];
    if (op.command === 'MOVE') {
      if (froms.length !== 1 || new Set(toClassIds).size !== 1) return bad('STRUCTURE_INVALID');
    } else {
      if (froms.length !== 2) return bad(froms.length === 1 ? 'SAME_CLASS' : 'STRUCTURE_INVALID');
      const [x, y] = froms;
      if (!fromClassIds.every((f, i) => toClassIds[i] === (f === x ? y : x))) return bad('STRUCTURE_INVALID');
    }
    const out = { command: op.command, studentIds, toClassIds, fromClassIds };
    if (op.undoOfVersion !== undefined) {
      if (!Number.isInteger(op.undoOfVersion)) return bad('INVALID_OP');
      const entry = this.changeLog.find((e) => e.toVersion === op.undoOfVersion);
      if (!entry) return bad('UNKNOWN_VERSION');
      // 되돌리기는 "그 버전의 학생들을 원래 반(fromClassIds)으로" 보내는 동작이어야 한다
      const want = new Map(entry.op.studentIds.map((id, i) => [id, entry.op.fromClassIds[i]]));
      const same = want.size === studentIds.length && studentIds.every((id, i) => want.get(id) === toClassIds[i]);
      if (!same) return bad('UNDO_MISMATCH');
      out.undoOfVersion = op.undoOfVersion;
    }
    return { ok: true, op: out };
  }

  /**
   * 호스트만 쓸 수 있는 편집 확정(SWAP·MOVE·되돌리기). 주입된 검증기(canApply)가 통과시킨 경우에만 새 버전(version+1)으로 확정하고
   * 참여자에게 DELTA 를 보낸다. 실패하면 상태·버전은 그대로다.
   * @returns {{ok:true, version, delta, entry} | {ok:false, code, violations?, version?}}
   */
  applyEdit(op, { at = undefined, _mode = 'edit' } = {}) {
    if (this.status !== 'open') return { ok: false, code: 'SESSION_ENDED' };
    const n = this.normalizeEdit(op);
    if (!n.ok) return { ...n, version: this.version };
    const norm = n.op;
    const asg = this.state.plan.assignment;
    const next = { ...asg };
    norm.studentIds.forEach((id, i) => { next[id] = norm.toClassIds[i]; });
    let check;
    try { check = this.canApply(next, { op: deepClone(norm), prevAssignment: { ...asg } }); } catch (e) { check = { ok: false, code: 'VALIDATOR_ERROR', violations: [], message: String(e?.message ?? e) }; }
    if (!check?.ok) return { ok: false, code: check?.code ?? 'VALIDATION_FAILED', violations: check?.violations ?? [], version: this.version };
    const baseVersion = this.version;
    this.state.plan.assignment = next;
    this.state.plan.version = baseVersion + 1;
    const wireOp = { command: norm.command, studentIds: norm.studentIds, toClassIds: norm.toClassIds, fromClassIds: norm.fromClassIds };
    if (norm.undoOfVersion !== undefined) wireOp.undoOfVersion = norm.undoOfVersion;
    const delta = {
      type: MSG.DELTA,
      baseVersion,
      version: this.version,
      op: wireOp,
      changes: participantChanges(this.state, norm.studentIds, [...norm.fromClassIds, ...norm.toClassIds], this._projOpts()),
      stateHash: this.stateHash,
    };
    const entry = {
      planId: this.state.plan.planId, fromVersion: baseVersion, toVersion: this.version, at: at ?? new Date(this.now()).toISOString(), actor: 'host',
      op: deepClone(wireOp), validation: { valid: true, ...(check.validation ? deepClone(check.validation) : {}) },
    };
    this.changeLog.push(entry);
    if (norm.undoOfVersion !== undefined) {
      const i = this._undoStack.findIndex((e) => e.toVersion === norm.undoOfVersion);
      if (i >= 0) this._undoStack.splice(i, 1);
      if (_mode !== 'undo') this._redoStack = [];
    } else {
      this._undoStack.push(entry);
      if (_mode !== 'redo') this._redoStack = [];
    }
    this.log.push(delta);
    if (this.log.length > this.logWindow) this.log.shift();
    this._broadcast(delta);
    return { ok: true, version: this.version, delta, entry };
  }

  /** 직전 편집 되돌리기: 반대 동작을 새 버전으로(undoOfVersion 표시). 검증기를 다시 거친다. */
  undo() {
    const entry = this._undoStack[this._undoStack.length - 1];
    if (!entry) return { ok: false, code: 'NOTHING_TO_UNDO' };
    const r = this.applyEdit({ command: entry.op.command, studentIds: entry.op.studentIds, toClassIds: entry.op.fromClassIds, undoOfVersion: entry.toVersion }, { _mode: 'undo' });
    if (r.ok) this._redoStack.push(entry);
    return r;
  }

  /** 되돌린 편집 다시 하기: 원래 동작을 새 버전으로 다시 적용(검증기 재검사). */
  redo() {
    const entry = this._redoStack[this._redoStack.length - 1];
    if (!entry) return { ok: false, code: 'NOTHING_TO_REDO' };
    const r = this.applyEdit({ command: entry.op.command, studentIds: entry.op.studentIds, toClassIds: entry.op.toClassIds }, { _mode: 'redo' });
    if (r.ok) this._redoStack.pop();
    return r;
  }

  /**
   * 참여자 집계 수준을 협의 중에 바꾼다. 모든 참여자에게 전체 SNAPSHOT 을 다시 보낸다
   * (변경분 병합으로는 바뀌지 않은 반의 옛 gradeCounts 가 남으므로).
   */
  setParticipantStatsLevel(level) {
    if (!PARTICIPANT_STATS_LEVELS.includes(level)) return { ok: false, code: 'INVALID_LEVEL' };
    if (this.status !== 'open') return { ok: false, code: 'SESSION_ENDED' };
    this.state.participantStatsLevel = level;
    this._broadcast({ type: MSG.SNAPSHOT, version: this.version, stateHash: this.stateHash, view: this.participantView() });
    return { ok: true, level };
  }

  heartbeat() {
    if (this.status === 'open') this._broadcast({ type: MSG.HEARTBEAT, version: this.version, stateHash: this.stateHash });
  }

  /**
   * 재동기화 요청에 응답한다. 참여자가 보낸 요청 번호(reqId)를 응답에 그대로 붙여 돌려준다:
   * 참여자는 "지금 기다리는 요청에 대한 응답"만 최신 확인 근거로 쓴다(늦게·중복으로 온 옛 응답·방송과 구별).
   */
  _handleResync(from, haveVersion, reqId) {
    const hv = Number.isInteger(haveVersion) ? haveVersion : -1;
    const echo = Number.isInteger(reqId) ? { reqId } : {};
    if (hv === this.version) { this._send(from, { type: MSG.HEARTBEAT, version: this.version, stateHash: this.stateHash, ...echo }); return; }
    const oldestBase = this.log.length ? this.log[0].baseVersion : this.version;
    if (hv >= oldestBase && hv < this.version) {
      this._send(from, { type: MSG.DELTA_BATCH, deltas: this.log.filter((d) => d.version > hv), ...echo });
    } else {
      this._send(from, { type: MSG.SNAPSHOT, version: this.version, stateHash: this.stateHash, view: this.participantView(), ...echo });
    }
  }

  /** 협의회 종료: 모든 참여자에게 종료 통보 → 토큰·참여 코드 폐기 → 이후 접근 모두 거부. */
  end() {
    if (this.status === 'ended') return;
    for (const id of this.clients.keys()) this._send(id, { type: MSG.SESSION_ENDED });
    this.status = 'ended';
    this.clients.clear();
    this.log = [];
    this.joinCode = null;
    this._audit('SESSION_ENDED', null, null);
  }
}

// ---------------------------------------------------------------------------
// 참여 교사 화면 — 읽기 전용
// ---------------------------------------------------------------------------

export class ParticipantClient {
  /**
   * 상태(status)
   * - idle → joining(참여 요청 보냄) → pending(호스트 승인 대기) → synced(검증된 최신 화면) / rejected
   * - resyncing: 화면이 최신인지 아직 확인되지 않음(재접속 직후, 상태 지문 불일치, 빈 버전 시간 초과, 하트비트가 더 새 버전을 알림).
   *              "지금 기다리는 재동기화 요청"(요청 번호 reqId 일치)에 대한 응답(SNAPSHOT·DELTA_BATCH·HEARTBEAT)이
   *              상태 지문까지 맞고, 알려진 더 새 버전이 없어야 synced 로 돌아간다(_tryVerify 한 곳에서 판정).
   *              늦게·중복으로 온 옛 응답, 방송 하트비트, 요청 당시 버전보다 진전 없는 묶음은 확인 근거가 아니다.
   * - disconnected: 연결 끊김. ended: 세션 종료(자료 정리 완료).
   * 화면의 "실시간" 표시(isLive)는 synced + 연결됨 + 알려진 빈 버전 없음일 때만 참이다.
   * 상태 지문이 맞지 않는 자료는 화면에 올리지도, 임시 저장하지도 않는다.
   *
   * @param {object} o
   * @param {(raw:string)=>void} o.send  호스트로 보내기
   * @param {{getItem,setItem,removeItem}} [o.storage]  sessionStorage 같은 임시 저장(선택)
   */
  constructor({ clientId, send, now = () => Date.now(), storage = null, persist = false, storageKey = 'classAssign.meeting', onPurge = null, gapTimeoutMs = 1500, maxAutoMismatchRetries = 3 }) {
    this.clientId = clientId;
    this._sendRaw = send;
    this.now = now;
    this.storage = storage;
    this.persist = persist;
    this.storageKey = storageKey;
    this.onPurge = onPurge;
    this.gapTimeoutMs = gapTimeoutMs;
    this.maxAutoMismatchRetries = maxAutoMismatchRetries;
    this.status = 'idle';
    this.sessionId = null;
    this.token = null;
    this.view = null;
    this.version = -1;
    this.knownHostVersion = -1; // 호스트가 알려 준 가장 높은 버전(하트비트·변경분·스냅샷). 화면 버전보다 크면 "뒤처짐". 낮은 버전 자료로 덮어쓰지 않는다
    this.reqSeq = 0; // 재동기화 요청 번호(연결마다 1씩 증가)
    this.pendingResync = null; // 지금 기다리는 재동기화 요청 { reqId, haveVersion, knownAtSend, maxSeenAfter }
    this.buffer = new Map();
    this.gapSince = null;
    this.resyncSince = null;
    this.mismatchStreak = 0;
    this.mismatchPending = false; // 지문 불일치를 겪고 아직 검증된 화면으로 복구하지 못함
    this.lastSyncAt = null;
    this.lastChange = null;
    this.lastError = null;
    this.stats = { applied: 0, duplicates: 0, buffered: 0, resyncRequests: 0, snapshots: 0, staleSnapshotsIgnored: 0, hashMismatches: 0, ignoredAfterEnd: 0, ignoredControl: 0, unconfirmedResponses: 0 };
    this.connected = true;
  }

  _send(msg) { this._sendRaw(JSON.stringify({ sessionId: this.sessionId, ...msg })); }

  join(sessionId, joinCode, displayName = '') {
    this.sessionId = sessionId;
    this.status = 'joining';
    this._send({ type: MSG.JOIN_REQUEST, joinCode, clientId: this.clientId, displayName });
  }

  /** 화면에서 교환 버튼을 눌러도 참여자는 읽기 전용이라 보내지 않는다(호스트도 별도로 거부). */
  requestSwap() { return { ok: false, code: 'FORBIDDEN_READ_ONLY' }; }

  /** 참여 단계(승인 전)인가: 이 단계에서만 JOIN_PENDING·JOIN_REJECTED·WELCOME 을 받는다. */
  _inJoinPhase() { return this.status === 'joining' || this.status === 'pending'; }
  /** 승인을 받아 화면 자료를 다루는 단계인가. */
  _inSessionPhase() { return this.status === 'synced' || this.status === 'resyncing' || this.status === 'disconnected'; }

  receive(raw) {
    if (this.status === 'ended') { this.stats.ignoredAfterEnd += 1; return; }
    let msg;
    try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (this.sessionId && msg.sessionId !== this.sessionId) return;
    switch (msg.type) {
      // 참여 단계 메시지: 뒤늦게 오거나 중복으로 와도 승인 뒤 상태·버전을 되돌리지 못하게 단계부터 확인한다.
      case MSG.JOIN_PENDING:
        if (this.status !== 'joining') { this.stats.ignoredControl += 1; return; }
        this.status = 'pending'; return;
      case MSG.JOIN_REJECTED:
        if (!this._inJoinPhase()) { this.stats.ignoredControl += 1; this.lastError = msg.code; return; }
        this.status = 'rejected'; this.lastError = msg.code; return;
      case MSG.WELCOME:
        if (!this._inJoinPhase() || typeof msg.token !== 'string') { this.stats.ignoredControl += 1; return; }
        this.token = msg.token;
        this.status = 'resyncing';
        this.resyncSince = this.now();
        if (msg.version < this.version) { this.stats.staleSnapshotsIgnored += 1; this.requestResync({ full: true }); return; }
        this._loadSnapshot(msg, { confirm: true }); return; // 참여 승인 응답: 첫 화면 확인 근거
      case MSG.SNAPSHOT: {
        if (!this.token || !this._inSessionPhase()) { this.stats.ignoredControl += 1; return; }
        if (msg.version < this.version) { this.stats.staleSnapshotsIgnored += 1; this._raiseKnown(msg.version); return; }
        const isResp = this._isCurrentResponse(msg);
        if (!isResp) this.stats.unconfirmedResponses += 1;
        this._loadSnapshot(msg, { confirm: isResp }); return;
      }
      case MSG.DELTA: this._onDelta(msg); return; // 일반 변경분 하나만으로는 재동기화 확인으로 보지 않는다
      case MSG.DELTA_BATCH:
        if (!Array.isArray(msg.deltas)) return;
        for (const d of msg.deltas) this._onDelta(d);
        // 적용 도중 지문 불일치로 새 요청을 보냈다면 이 묶음은 더 이상 "지금 기다리는 요청의 응답"이 아니다(아래에서 다시 확인)
        if (this._isCurrentResponse(msg)) this._confirmBatch(msg.deltas);
        else this.stats.unconfirmedResponses += 1;
        return;
      case MSG.HEARTBEAT: {
        if (!this.view || !this._inSessionPhase() || !Number.isInteger(msg.version)) return;
        const isResp = this._isCurrentResponse(msg);
        if (isResp) this._noteResponseVersion(msg.version); else this._raiseKnown(msg.version);
        if (msg.version > this.version) {
          // 호스트가 더 새 버전: 보관 중인 변경분이 없으면 바로 재동기화, 있으면 빈 버전 대기(tick 이 시간 초과 처리)
          if (!this.buffer.size) this.requestResync(); else this.gapSince ??= this.now();
        } else if (msg.version === this.version && msg.stateHash !== assignmentHash(this.version, this.view.assignment)) {
          this._onMismatch();
        } else if (msg.version === this.version) {
          // 같은 버전·같은 지문. 단, 재동기화 대기는 "지금 기다리는 요청의 응답"일 때만 푼다
          // (늦게·중복으로 온 옛 방송 하트비트로는 확인하지 않음 → tick() 이 다시 요청)
          this.lastSyncAt = this.now();
          if (this.status === 'resyncing') { if (isResp) this._tryVerify(); else this.stats.unconfirmedResponses += 1; }
        }
        return;
      }
      case MSG.COMMAND_REJECTED: case MSG.ERROR: this.lastError = msg.code; return;
      case MSG.SESSION_ENDED: this.purge(); return;
      default: return;
    }
  }

  /**
   * 상태 지문이 맞는 스냅샷만 화면에 올린다. 틀리면 이전 화면·버전을 그대로 두고 전체 재동기화.
   * confirm=true(참여 승인 응답, 또는 지금 기다리는 요청의 응답)일 때만 최신 확인(_tryVerify)을 시도한다.
   * 알려진 최신 버전(knownHostVersion)은 낮은 버전 스냅샷으로 낮추지 않는다(결함 1: 늦은 구버전 스냅샷의 '실시간' 오표시 방지).
   */
  _loadSnapshot(msg, { confirm = false } = {}) {
    if (!msg.view || typeof msg.view !== 'object' || !Number.isInteger(msg.version)) { this._onMismatch(); return; }
    if (assignmentHash(msg.version, msg.view.assignment) !== msg.stateHash) { this._onMismatch(); return; }
    this.view = deepClone(msg.view);
    this.version = msg.version;
    if (confirm && this.pendingResync) this._noteResponseVersion(msg.version); else this._raiseKnown(msg.version);
    this.stats.snapshots += 1;
    this.mismatchPending = false; // 검증된 스냅샷으로 이전 불일치는 해소
    for (const v of [...this.buffer.keys()]) if (v <= this.version) this.buffer.delete(v);
    this._drain();
    if (this.mismatchPending) return; // 보관해 둔 변경분을 잇는 중 지문 불일치 → 이미 전체 재요청함
    this.lastSyncAt = this.now();
    this._persist();
    if (confirm || this.status === 'synced') this._tryVerify(); // synced 인데 뒤처짐이 드러나면 _tryVerify 가 resyncing 으로 내린다
  }

  /** 호스트가 알려 준 버전을 기억한다(높은 쪽만 남김). 지금 기다리는 요청이 있으면 "요청 뒤에 알게 된 최고 버전"도 따로 기억. */
  _raiseKnown(v) {
    if (!Number.isInteger(v)) return;
    this.knownHostVersion = Math.max(this.knownHostVersion, v);
    if (this.pendingResync) this.pendingResync.maxSeenAfter = Math.max(this.pendingResync.maxSeenAfter, v);
  }

  /**
   * 지금 기다리는 요청에 대한 응답이 알려 준 호스트 현재 버전 hv 를 반영한다.
   * 호스트 버전은 한 세션 안에서 줄지 않으므로, 요청을 보내기 "전"에 알던 버전은 진짜라면 hv 이하다.
   * 따라서 요청 전에 알던 버전 중 hv 보다 큰 값은 위조·오류 하트비트로 보고 잊는다.
   * 요청을 보낸 "뒤"에 알게 된 버전(maxSeenAfter)은 응답보다 새 것일 수 있어 그대로 둔다(경합 방지).
   */
  _noteResponseVersion(hv) {
    const after = this.pendingResync ? this.pendingResync.maxSeenAfter : this.knownHostVersion;
    this.knownHostVersion = Math.max(hv, after);
  }

  /** 이 메시지가 지금 기다리는 재동기화 요청(요청 번호 일치)에 대한 응답인가. */
  _isCurrentResponse(msg) {
    return !!this.pendingResync && Number.isInteger(msg?.reqId) && msg.reqId === this.pendingResync.reqId;
  }

  /**
   * 최신 확인의 유일한 관문. 화면이 있고, 지문 불일치가 해소됐고, 보관 중인 변경분이 없고,
   * 알려진 더 새 버전이 없을 때만 synced(실시간)로 올린다. 아니면 resyncing 을 유지하고 tick() 이 다시 요청하게 둔다.
   */
  _tryVerify() {
    if (!this.view || this.mismatchPending || this.buffer.size || this.version < this.knownHostVersion) {
      if (this.status === 'synced') this.status = 'resyncing';
      this.resyncSince ??= this.now();
      return false;
    }
    this._markVerified();
    return true;
  }

  _onDelta(d) {
    if (!this.view || !this._inSessionPhase() || !d || !Number.isInteger(d.version)) return; // 승인 전에는 무시
    this._raiseKnown(d.version);
    if (d.version <= this.version) { this.stats.duplicates += 1; return; }
    if (d.baseVersion === this.version) { if (this._apply(d)) this._drain(); return; }
    this.buffer.set(d.version, d); // 순서 뒤바뀜: 앞 버전이 올 때까지 잠시 보관
    this.stats.buffered += 1;
    this.gapSince ??= this.now();
  }

  /** 변경분을 사본에 먼저 적용해 상태 지문을 확인한 뒤에만 화면에 반영한다. 틀리면 버리고 전체 재동기화. */
  _apply(d) {
    // 바뀌는 부분(배정·학급 집계)만 얕게 복사해 적용한다. 학생 목록 등 나머지는 바꾸지 않으므로 그대로 공유(전체 깊은 복사 비용 회피).
    const next = {
      ...this.view,
      assignment: { ...this.view.assignment, ...d.changes?.assignment },
      classStats: { ...this.view.classStats, ...d.changes?.classStats },
      constraintSummary: d.changes?.constraintSummary,
      planVersion: d.version,
    };
    if (assignmentHash(d.version, next.assignment) !== d.stateHash) {
      this.buffer.delete(d.version);
      this._onMismatch();
      return false;
    }
    this.view = next;
    this.version = d.version;
    this.lastChange = d.op;
    this.stats.applied += 1;
    this.lastSyncAt = this.now();
    this.mismatchStreak = 0;
    this._persist();
    return true;
  }

  _drain() {
    for (const v of [...this.buffer.keys()]) if (v <= this.version) this.buffer.delete(v);
    let next = this.buffer.get(this.version + 1);
    while (next && next.baseVersion === this.version) {
      this.buffer.delete(next.version);
      if (!this._apply(next)) return;
      next = this.buffer.get(this.version + 1);
    }
    if (!this.buffer.size) this.gapSince = null;
  }

  /**
   * 지금 기다리는 요청에 대한 DELTA_BATCH 응답으로 재동기화 대기를 풀 수 있는가. 다음을 모두 만족할 때만 확인한다.
   * - 묶음이 비어 있지 않다.
   * - 묶음의 마지막 변경분 버전이 요청 당시 버전(haveVersion)보다 크다: 호스트는 요청 버전보다 큰 변경분만 묶어 보내므로,
   *   요청 당시 버전 이하만 든 묶음은 정상 응답일 수 없다(결함 2: 재접속 직후 이미 적용한 같은 버전 묶음의 중복 도착).
   * - 마지막 변경분 버전이 지금 화면 버전과 같고, 그 상태 지문이 지금 화면 지문과 같다.
   * - _tryVerify 의 공통 조건(빈 버전·알려진 더 새 버전 없음)을 통과한다.
   * 어느 하나라도 아니면 확인하지 않는다 → tick() 이 다시 요청한다.
   */
  _confirmBatch(deltas) {
    if (this.status !== 'resyncing' || this.mismatchPending || !this.view || !this.pendingResync) return;
    const last = deltas.filter((d) => d && Number.isInteger(d.version)).reduce((m, d) => (!m || d.version > m.version ? d : m), null);
    if (!last) return;
    this._noteResponseVersion(last.version);
    if (last.version <= this.pendingResync.haveVersion) { this.stats.unconfirmedResponses += 1; return; }
    if (last.version !== this.version) return;
    if (last.stateHash !== assignmentHash(this.version, this.view.assignment)) return;
    this._tryVerify();
  }

  _markVerified() {
    this.status = this.connected ? 'synced' : 'disconnected';
    this.resyncSince = null;
    this.pendingResync = null; // 확인이 끝났으므로 같은 응답이 중복으로 와도 다시 확인 근거가 되지 않는다
    this.mismatchPending = false;
    this.mismatchStreak = 0;
    this.lastError = this.lastError === 'STATE_HASH_MISMATCH' ? null : this.lastError;
  }

  /** 상태 지문 불일치: 화면을 최신으로 표시하지 않고, 버전 번호를 믿지 않는 전체 스냅샷(haveVersion=-1)을 요청한다. */
  _onMismatch() {
    this.stats.hashMismatches += 1;
    this.mismatchStreak += 1;
    this.mismatchPending = true;
    this.lastError = 'STATE_HASH_MISMATCH';
    if (this.status === 'synced') this.status = 'resyncing';
    this.resyncSince = this.now();
    // 같은 호스트가 계속 틀린 지문을 보내면 즉시 재요청을 멈추고, tick() 의 느린 재시도로 넘긴다(무한 왕복 방지).
    if (this.mismatchStreak <= this.maxAutoMismatchRetries) this.requestResync({ full: true });
  }

  /** 주기적으로 불러 준다(브라우저에서는 setInterval). 빈 버전이 너무 오래 안 오거나 재동기화 응답이 안 오면 다시 요청. */
  tick() {
    if (!this.connected) return;
    if (this.status === 'synced' && this.buffer.size && this.gapSince !== null && this.now() - this.gapSince >= this.gapTimeoutMs) this.requestResync();
    else if (this.status === 'resyncing' && this.resyncSince !== null && this.now() - this.resyncSince >= this.gapTimeoutMs) this.requestResync({ full: this.mismatchPending });
  }

  requestResync({ full = false } = {}) {
    if (!this.token) return;
    this.stats.resyncRequests += 1;
    if (this.status === 'synced' || this.status === 'disconnected') this.status = 'resyncing';
    this.resyncSince = this.now();
    this.gapSince = this.buffer.size ? this.now() : null;
    const haveVersion = full ? -1 : this.version;
    this.reqSeq += 1;
    // 요청마다 번호를 붙인다. 가장 최근 요청의 응답만 최신 확인 근거가 된다(옛 요청의 늦은 응답은 자료만 반영).
    this.pendingResync = { reqId: this.reqSeq, haveVersion, knownAtSend: this.knownHostVersion, maxSeenAfter: -1 };
    this._send({ type: MSG.RESYNC_REQUEST, token: this.token, haveVersion, reqId: this.reqSeq });
  }

  disconnect() {
    this.connected = false;
    this.pendingResync = null; // 끊기기 전 요청의 응답은 재접속 뒤 확인 근거로 쓰지 않는다
    if (this.status === 'synced' || this.status === 'resyncing') this.status = 'disconnected';
  }
  /** 재접속: 응답으로 화면이 확인될 때까지 resyncing(실시간 아님). 지문 불일치가 남아 있었으면 전체 스냅샷을 요청. */
  reconnect() {
    this.connected = true;
    if (this.status === 'disconnected') { this.status = 'resyncing'; this.requestResync({ full: !!this.mismatchPending }); }
  }

  /**
   * 화면에 보여 줄 상태. isLive 는 검증된 최신 화면일 때만 참이다.
   * 거짓이면 화면은 마지막으로 검증된 버전·시각과 함께 "최신이 아닐 수 있음"으로 표시한다.
   */
  display() {
    const behind = this.buffer.size > 0 || this.knownHostVersion > this.version;
    return {
      status: this.status,
      isLive: this.status === 'synced' && this.connected && !behind,
      verifying: this.status === 'resyncing',
      behind,
      version: this.version,
      lastSyncAt: this.lastSyncAt,
      lastChange: this.lastChange,
      lastError: this.lastError,
      view: this.view ? deepClone(this.view) : null,
    };
  }

  _persist() {
    if (this.persist && this.storage && this.view) this.storage.setItem(this.storageKey, JSON.stringify({ sessionId: this.sessionId, version: this.version, view: this.view }));
  }

  /** 세션 종료: 메모리의 학생 자료·토큰·임시 저장 정리. (다른 사람의 화면 캡처까지 막는다고 주장하지 않음) */
  purge() {
    this.view = null;
    this.buffer.clear();
    this.token = null;
    this.version = -1;
    this.knownHostVersion = -1;
    this.lastChange = null;
    this.mismatchPending = false;
    this.status = 'ended';
    if (this.storage) this.storage.removeItem(this.storageKey);
    this.onPurge?.();
  }
}
