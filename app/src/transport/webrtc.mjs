// webrtc.mjs — 다른 기기(교사 노트북) 협의회 연결용 WebRTC DataChannel 전송 어댑터 + 수동/QR 시그널링 [미검증: 학교망 현장 시험 전]
//
// 구조: 신호 서버가 없다. 호스트가 만든 "제안(Offer) 문자열"을 참여자 기기에 옮기고(QR 코드 또는 복사·붙여넣기),
// 참여자가 만든 "응답(Answer) 문자열"을 호스트에 옮기면 DataChannel 이 열린다. 열린 뒤에는 sync_protocol.mjs 의
// HostSession.receive / ParticipantClient.receive 에 문자열 메시지를 그대로 넘긴다(전송 방식과 무관한 동기화).
//
// 외부 요청 0건(기본): iceServers 기본값은 [] — STUN/TURN 서버에 묻지 않으므로 같은 학교망 안의 직접 연결만 시도한다.
// 학교가 외부 STUN 사용을 승인한 경우에만 iceServers 를 넘긴다.
// 제안·응답은 ICE 후보 수집이 끝난 뒤(또는 시간 초과 시 그때까지 모은 후보로) 한 번에 만든다(trickle 없음 — 수동 전달이므로).
//
// 정직한 상태 표시: 이 어댑터는 학교망에서 시험하지 않았다(WEBRTC_FIELD_STATUS.fieldTested=false).
// ICE 실패·시간 초과 시 status='failed' + 오류 코드 + 임시 대안 안내(같은 PC 전자칠판 / 암호화 파일)를 낸다.
// [현장 시험 위험] 참여자 브라우저는 응답을 만든 직후부터 연결 확인을 시작한다. 호스트가 응답을 늦게 넣는 동안 브라우저가
// 스스로 'failed' 로 끝내면 되살리지 않는다(이 경우 제안 QR 부터 다시). 실제 학교망·브라우저에서 확인 필요.
// 순수 ESM: RTCPeerConnection 구현은 주입 가능(기본 globalThis.RTCPeerConnection). Node 시험은 가짜 구현으로 한다.

export const WEBRTC_FIELD_STATUS = Object.freeze({
  fieldTested: false,
  label: '학교망 현장 시험 전',
  fallbackAdvice: '다른 기기 연결이 안 되면 같은 PC 전자칠판 모드(보조 모니터 창)로 협의를 진행하거나, 담임 입력은 암호화 파일(.classpack)로 모아 주세요.',
  banner: '⚠ 각 선생님 기기에서 실시간 열람 기능은 이 학교망에서 아직 시험하지 않았습니다(임시 대안 안내 표시).',
});

export const RTC_STATUS = Object.freeze({
  IDLE: 'idle', GATHERING: 'gathering', WAITING_ANSWER: 'waiting_answer', CONNECTING: 'connecting',
  CONNECTED: 'connected', FAILED: 'failed', CLOSED: 'closed',
});

export const RTC_ERRORS = Object.freeze({
  WEBRTC_UNSUPPORTED: '이 브라우저에서는 다른 기기 직접 연결 기능을 쓸 수 없습니다. 최신 크롬이나 엣지에서 열어 주세요.',
  BAD_SIGNAL: '연결 문자열(QR) 형식이 올바르지 않습니다. 다시 복사하거나 다시 찍어 주세요.',
  WRONG_SIGNAL_TYPE: '제안/응답 문자열이 뒤바뀌었습니다(호스트에는 응답, 참여자에게는 제안을 넣어 주세요).',
  SESSION_MISMATCH: '다른 협의회의 연결 문자열입니다.',
  ICE_FAILED: '네트워크 경로를 찾지 못해 연결하지 못했습니다(학교망 방화벽 가능성).',
  CONNECT_TIMEOUT: '정해진 시간 안에 연결되지 않았습니다.',
  ANSWER_WAIT_TIMEOUT: '호스트가 응답 문자열을 넣을 때까지 너무 오래 기다렸습니다. 제안 QR 부터 다시 해 주세요.',
  SIGNALING_FAILED: '브라우저가 연결 정보를 만들거나 받아들이지 못했습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
  CHANNEL_CLOSED: '연결이 끊어졌습니다.',
  NOT_CONNECTED: '아직 연결되지 않았습니다.',
  INVALID_STATE: '지금 단계에서는 할 수 없는 동작입니다.',
});

const SIGNAL_PREFIX = 'CA1.';   // 압축 없음
const SIGNAL_PREFIX_Z = 'CA1Z.'; // deflate-raw 압축 (브라우저 CompressionStream 이 있을 때)
const CHANNEL_LABEL = 'class-assign';

function b64urlEncode(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(text) {
  const t = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function streamThrough(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}
const canCompress = () => typeof globalThis.CompressionStream === 'function' && typeof globalThis.DecompressionStream === 'function'
  && typeof globalThis.Response === 'function' && typeof globalThis.Blob === 'function';

/**
 * 제안/응답을 옮기기 쉬운 한 줄 문자열로 만든다(QR 코드·복사용). 학생 정보는 들어가지 않는다(SDP: 네트워크 주소·암호 지문만).
 * @param {{t:'offer'|'answer', sdp:string, sid?:string}} signal
 */
export async function encodeSignal(signal, { compress = true } = {}) {
  const json = new TextEncoder().encode(JSON.stringify({ t: signal.t, sdp: signal.sdp, sid: signal.sid ?? null }));
  if (compress && canCompress()) return SIGNAL_PREFIX_Z + b64urlEncode(await streamThrough(json, new CompressionStream('deflate-raw')));
  return SIGNAL_PREFIX + b64urlEncode(json);
}

/** encodeSignal 의 반대. 형식이 틀리면 { ok:false, code:'BAD_SIGNAL' } (예외 없음). */
export async function decodeSignal(text) {
  try {
    const s = String(text ?? '').trim().replace(/\s+/g, '');
    let bytes;
    if (s.startsWith(SIGNAL_PREFIX_Z)) {
      if (!canCompress()) return { ok: false, code: 'BAD_SIGNAL' };
      bytes = await streamThrough(b64urlDecode(s.slice(SIGNAL_PREFIX_Z.length)), new DecompressionStream('deflate-raw'));
    } else if (s.startsWith(SIGNAL_PREFIX)) bytes = b64urlDecode(s.slice(SIGNAL_PREFIX.length));
    else return { ok: false, code: 'BAD_SIGNAL' };
    const obj = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!['offer', 'answer'].includes(obj?.t) || typeof obj.sdp !== 'string' || !obj.sdp.startsWith('v=')) return { ok: false, code: 'BAD_SIGNAL' };
    return { ok: true, signal: { t: obj.t, sdp: obj.sdp, sid: obj.sid ?? null } };
  } catch {
    return { ok: false, code: 'BAD_SIGNAL' };
  }
}

/**
 * 연결 하나(호스트 ↔ 참여자 1명). 호스트: createOffer() → (참여자 응답) acceptAnswer(text). 참여자: acceptOffer(text) → 응답 문자열.
 * 열리면 send(str) / onMessage(str). 상태 변화는 onStatus({status, code, message, field}).
 */
export class RtcPeerLink {
  /**
   * @param {object} o
   * @param {'host'|'guest'} o.role
   * @param {Function} [o.RTCPeerConnectionImpl]
   * @param {Array} [o.iceServers] 기본 [] (외부 서버 요청 0건)
   * @param {number} [o.iceGatheringTimeoutMs] 후보 수집 최대 대기(넘으면 그때까지 모은 후보로 문자열을 만든다)
   * @param {number} [o.connectTimeoutMs] 호스트: 응답 문자열 반영 뒤 연결 완료까지 최대 대기
   * @param {number} [o.answerWaitTimeoutMs] 참여자: 응답 문자열을 만든 뒤 호스트가 그것을 넣고 연결될 때까지 최대 대기
   *   (사람이 문자열·QR 을 옮기는 시간이므로 길게, 기본 10분)
   * @param {string} [o.sessionId] 협의회 세션 ID(문자열에 넣어 다른 협의회 문자열을 거부)
   */
  constructor({
    role, RTCPeerConnectionImpl = globalThis.RTCPeerConnection, iceServers = [], iceGatheringTimeoutMs = 5000, connectTimeoutMs = 20000, answerWaitTimeoutMs = 10 * 60 * 1000,
    sessionId = null, onMessage = null, onStatus = null, setTimeoutImpl = globalThis.setTimeout, clearTimeoutImpl = globalThis.clearTimeout,
  }) {
    if (role !== 'host' && role !== 'guest') throw new Error('role 은 host 또는 guest 입니다.');
    this.role = role;
    this.Impl = RTCPeerConnectionImpl;
    this.iceServers = iceServers;
    this.iceGatheringTimeoutMs = iceGatheringTimeoutMs;
    this.connectTimeoutMs = connectTimeoutMs;
    this.answerWaitTimeoutMs = answerWaitTimeoutMs;
    this.sessionId = sessionId;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this._setTimeout = (fn, ms) => setTimeoutImpl(fn, ms); // 브라우저 타이머를 this 에 묶어 부르면 Illegal invocation
    this._clearTimeout = (t) => clearTimeoutImpl(t);
    this.status = RTC_STATUS.IDLE;
    this.errorCode = null;
    this.pc = null;
    this.channel = null;
    this._timers = new Set();
    this.field = WEBRTC_FIELD_STATUS;
    if (!this.Impl) this._fail('WEBRTC_UNSUPPORTED');
  }

  /** 외부 서버 요청이 없는 설정인가(iceServers 비어 있음). 화면 배지용. */
  get noExternalRequests() { return !this.iceServers || this.iceServers.length === 0; }

  _setStatus(status, code = null) {
    this.status = status;
    this.errorCode = code;
    this.onStatus?.({ status, code, message: code ? RTC_ERRORS[code] : null, field: WEBRTC_FIELD_STATUS, fallbackAdvice: status === RTC_STATUS.FAILED ? WEBRTC_FIELD_STATUS.fallbackAdvice : null });
  }

  _fail(code) {
    if (this.status === RTC_STATUS.CLOSED) return;
    this._clearTimers();
    this._setStatus(RTC_STATUS.FAILED, code);
    try { this.channel?.close?.(); } catch { /* 이미 닫힘 */ }
    try { this.pc?.close?.(); } catch { /* 이미 닫힘 */ }
  }

  _timer(ms, fn) {
    const t = this._setTimeout(() => { this._timers.delete(t); fn(); }, ms);
    this._timers.add(t);
    return t;
  }
  _clearTimers() { for (const t of this._timers) this._clearTimeout(t); this._timers.clear(); }

  _createPc() {
    const pc = new this.Impl({ iceServers: this.iceServers });
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'failed') this._fail('ICE_FAILED');
      else if ((st === 'disconnected' || st === 'closed') && this.status === RTC_STATUS.CONNECTED) this._fail('CHANNEL_CLOSED');
    };
    pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState === 'failed') this._fail('ICE_FAILED'); };
    this.pc = pc;
    return pc;
  }

  _bindChannel(ch) {
    this.channel = ch;
    ch.onopen = () => {
      if (this.status === RTC_STATUS.FAILED || this.status === RTC_STATUS.CLOSED) return;
      this._clearTimers();
      this._setStatus(RTC_STATUS.CONNECTED);
    };
    ch.onclose = () => { if (this.status === RTC_STATUS.CONNECTED) this._fail('CHANNEL_CLOSED'); };
    ch.onmessage = (ev) => { if (typeof ev.data === 'string') this.onMessage?.(ev.data); };
  }

  /** ICE 후보 수집이 끝날 때까지(또는 시간 초과) 기다린 뒤의 설명(SDP). */
  _waitGathering(pc) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      const prev = pc.onicegatheringstatechange;
      pc.onicegatheringstatechange = (ev) => { prev?.(ev); if (pc.iceGatheringState === 'complete') finish(); };
      const prevCand = pc.onicecandidate;
      pc.onicecandidate = (ev) => { prevCand?.(ev); if (ev && ev.candidate === null) finish(); };
      this._timer(this.iceGatheringTimeoutMs, finish); // 시간 초과: 모은 후보까지로 만든다(실패로 보지 않음)
    });
  }

  _armConnectTimeout(ms = this.connectTimeoutMs, code = 'CONNECT_TIMEOUT') {
    this._timer(ms, () => { if (this.status !== RTC_STATUS.CONNECTED) this._fail(code); });
  }

  /** 브라우저 SDP 함수가 예외를 내면 멈춘 상태로 두지 않고 failed + SIGNALING_FAILED 로 바꾼다. */
  async _guard(fn) {
    try { return await fn(); } catch { this._fail('SIGNALING_FAILED'); return null; }
  }
  _stopped() { return this.status === RTC_STATUS.FAILED || this.status === RTC_STATUS.CLOSED; }

  /** 호스트: 제안 문자열 만들기. */
  async createOffer() {
    if (this.role !== 'host' || this.status !== RTC_STATUS.IDLE) return { ok: false, code: this.errorCode ?? 'INVALID_STATE' };
    this._setStatus(RTC_STATUS.GATHERING);
    const pc = await this._guard(async () => {
      const p = this._createPc();
      this._bindChannel(p.createDataChannel(CHANNEL_LABEL, { ordered: true }));
      await p.setLocalDescription(await p.createOffer());
      return p;
    });
    if (!pc || this._stopped()) return { ok: false, code: this.errorCode ?? 'INVALID_STATE' };
    await this._waitGathering(pc);
    if (this._stopped()) return { ok: false, code: this.errorCode ?? 'INVALID_STATE' };
    const text = await encodeSignal({ t: 'offer', sdp: pc.localDescription.sdp, sid: this.sessionId });
    this._setStatus(RTC_STATUS.WAITING_ANSWER);
    return { ok: true, text };
  }

  /** 호스트: 참여자의 응답 문자열 반영. 그 뒤 connectTimeoutMs 안에 열리지 않으면 CONNECT_TIMEOUT. */
  async acceptAnswer(text) {
    if (this.role !== 'host' || this.status !== RTC_STATUS.WAITING_ANSWER) return { ok: false, code: 'INVALID_STATE' };
    const d = await decodeSignal(text);
    if (!d.ok) return d; // 잘못 붙여 넣은 문자열은 상태를 바꾸지 않는다(다시 넣을 수 있음)
    if (d.signal.t !== 'answer') return { ok: false, code: 'WRONG_SIGNAL_TYPE' };
    if (this.sessionId && d.signal.sid !== this.sessionId) return { ok: false, code: 'SESSION_MISMATCH' };
    this._setStatus(RTC_STATUS.CONNECTING);
    this._armConnectTimeout();
    const done = await this._guard(async () => { await this.pc.setRemoteDescription({ type: 'answer', sdp: d.signal.sdp }); return true; });
    return done ? { ok: true } : { ok: false, code: this.errorCode };
  }

  /** 참여자: 호스트의 제안 문자열을 받아 응답 문자열 만들기. */
  async acceptOffer(text) {
    if (this.role !== 'guest' || this.status !== RTC_STATUS.IDLE) return { ok: false, code: this.errorCode ?? 'INVALID_STATE' };
    const d = await decodeSignal(text);
    if (!d.ok) return d;
    if (d.signal.t !== 'offer') return { ok: false, code: 'WRONG_SIGNAL_TYPE' };
    if (this.sessionId && d.signal.sid !== this.sessionId) return { ok: false, code: 'SESSION_MISMATCH' };
    this._setStatus(RTC_STATUS.GATHERING);
    const pc = await this._guard(async () => {
      const p = this._createPc();
      p.ondatachannel = (ev) => this._bindChannel(ev.channel);
      await p.setRemoteDescription({ type: 'offer', sdp: d.signal.sdp });
      await p.setLocalDescription(await p.createAnswer());
      return p;
    });
    if (!pc || this._stopped()) return { ok: false, code: this.errorCode ?? 'INVALID_STATE' };
    await this._waitGathering(pc);
    if (this._stopped()) return { ok: false, code: this.errorCode ?? 'INVALID_STATE' };
    const answer = await encodeSignal({ t: 'answer', sdp: pc.localDescription.sdp, sid: d.signal.sid });
    // 응답 문자열은 사람이 호스트 기기로 옮겨야 하므로(QR·복사) 짧은 연결 시간 제한을 걸지 않고 긴 대기 시간만 둔다
    if (this.status !== RTC_STATUS.CONNECTED) { this._setStatus(RTC_STATUS.CONNECTING); this._armConnectTimeout(this.answerWaitTimeoutMs, 'ANSWER_WAIT_TIMEOUT'); }
    return { ok: true, text: answer };
  }

  /** 문자열 메시지 보내기(sync_protocol 의 send 자리에 넣는다). */
  send(raw) {
    if (this.status !== RTC_STATUS.CONNECTED || this.channel?.readyState !== 'open') return { ok: false, code: 'NOT_CONNECTED' };
    this.channel.send(String(raw));
    return { ok: true };
  }

  /** 연결·타이머 정리(협의 종료·화면 닫기). */
  close() {
    if (this.status === RTC_STATUS.CLOSED) return;
    this._clearTimers();
    try { this.channel?.close?.(); } catch { /* 이미 닫힘 */ }
    try { this.pc?.close?.(); } catch { /* 이미 닫힘 */ }
    this.channel = null;
    this.pc = null;
    this._setStatus(RTC_STATUS.CLOSED);
  }
}

/**
 * 호스트 쪽 여러 참여자 연결 묶음. HostSession 의 send(clientId, raw) 와 receive(clientId, raw) 를 이어 준다.
 * 사용: const hub = new RtcHostHub({ onMessage: (id, raw) => host.receive(id, raw), ... });
 *       const host = new HostSession({ send: (id, raw) => hub.sendTo(id, raw), ... });
 *       const { text } = await hub.addPeer('T1') 로 제안 문자열(QR) → 응답 문자열을 hub.acceptAnswer('T1', text)
 */
export class RtcHostHub {
  constructor({ onMessage = null, onStatus = null, ...linkOptions } = {}) {
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.linkOptions = linkOptions;
    this.links = new Map();
  }

  async addPeer(clientId) {
    if (this.links.has(clientId)) return { ok: false, code: 'DUPLICATE_PEER' };
    const link = new RtcPeerLink({
      ...this.linkOptions, role: 'host',
      onMessage: (raw) => this.onMessage?.(clientId, raw),
      onStatus: (st) => this.onStatus?.(clientId, st),
    });
    this.links.set(clientId, link);
    if (link.status === RTC_STATUS.FAILED) return { ok: false, code: link.errorCode };
    return link.createOffer();
  }

  acceptAnswer(clientId, text) {
    const link = this.links.get(clientId);
    return link ? link.acceptAnswer(text) : Promise.resolve({ ok: false, code: 'UNKNOWN_PEER' });
  }

  sendTo(clientId, raw) {
    const link = this.links.get(clientId);
    return link ? link.send(raw) : { ok: false, code: 'UNKNOWN_PEER' };
  }

  statuses() {
    return Object.fromEntries([...this.links].map(([id, l]) => [id, { status: l.status, code: l.errorCode }]));
  }

  removePeer(clientId) {
    this.links.get(clientId)?.close();
    this.links.delete(clientId);
  }

  closeAll() {
    for (const l of this.links.values()) l.close();
    this.links.clear();
  }
}
