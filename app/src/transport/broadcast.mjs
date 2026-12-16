// broadcast.mjs — 같은 PC 전자칠판/보조 모니터 창용 BroadcastChannel 전송 어댑터 (네트워크 불필요, 외부 요청 0건)
// Gate 0 PoC(sync_protocol.mjs 의 BoardBroadcaster/BoardDisplay)를 옮기고 [G1] 보강:
//  - 보내기 전·받은 뒤 양쪽에서 누출 검사(scanForLeaks 'board')를 강제한다. 실패하면 보내지도 화면에 올리지도 않는다.
//  - 늦게 연 창은 BOARD_HELLO 로 현재 화면을 자동 요청한다(호스트가 이미 끝났으면 BOARD_END 를 받는다).
//  - 종료(BOARD_END) 시 전자칠판 창의 화면 자료를 지우고, close() 로 채널을 정리한다.
// 순수 ESM — 브라우저 BroadcastChannel(같은 출처 창끼리만)을 쓴다. Node 18+ 에도 같은 이름의 전역이 있어 시험 가능.
import { boardView, scanForLeaks } from '../core/projections/projections.mjs';

export const BOARD_MSG = Object.freeze({ HELLO: 'BOARD_HELLO', VIEW: 'BOARD_VIEW', END: 'BOARD_END' });
export const BOARD_LEVELS = Object.freeze(['aggregate', 'names']);

/** 협의회 세션마다 다른 채널 이름(다른 협의 창과 섞이지 않게). 학생 정보는 넣지 않는다. */
export function makeBoardChannelName(sessionId) {
  return `classAssign.board.${String(sessionId ?? 'local')}`;
}

function leakError(violations) {
  const e = new Error('전자칠판 화면 자료에 공개하면 안 되는 항목이 있어 보내지 않았습니다.');
  e.code = 'LEAK_BLOCKED';
  e.violations = violations;
  return e;
}

/** 호스트 창 쪽: 전자칠판 창에 공개용 화면 자료(boardView)만 보낸다. */
export class BoardBroadcaster {
  /**
   * @param {object} o
   * @param {string} o.channelName
   * @param {'aggregate'|'names'} [o.level] 기본 'aggregate'(인원·성비만). 'names' 는 교사 승인 시에만.
   * @param {Array} [o.sentinels] 시험용 표식 값(보이면 차단)
   */
  constructor({ channelName, BroadcastChannelImpl = globalThis.BroadcastChannel, level = 'aggregate', sentinels = [] }) {
    if (!BroadcastChannelImpl) { const e = new Error('이 브라우저에서는 전자칠판 창과 내용을 주고받는 기능을 쓸 수 없습니다. 최신 크롬·엣지·웨일로 열어 주세요.'); e.code = 'BROADCAST_UNSUPPORTED'; throw e; }
    if (!BOARD_LEVELS.includes(level)) throw new Error(`알 수 없는 공개 범위: ${level}`);
    this.ch = new BroadcastChannelImpl(channelName);
    this.level = level;
    this.sentinels = sentinels;
    this.lastView = null;
    this.lastState = null;
    this.lastChange = null;
    this.ended = false;
    this.closed = false;
    this.ch.onmessage = (ev) => {
      if (ev.data?.type !== BOARD_MSG.HELLO) return;
      if (this.ended) this.ch.postMessage({ type: BOARD_MSG.END });
      else if (this.lastView) this.ch.postMessage({ type: BOARD_MSG.VIEW, view: this.lastView });
    };
  }

  /** 화면 자료를 만들어 누출 검사 뒤 보낸다. 검사 실패 시 LEAK_BLOCKED 오류(보내지 않음). */
  publish(hostState, lastChange = null) {
    if (this.ended || this.closed) return null;
    const view = boardView(hostState, { level: this.level, lastChange });
    const res = scanForLeaks(view, 'board', { sentinels: this.sentinels });
    if (!res.ok) throw leakError(res.violations);
    this.lastState = hostState;
    this.lastChange = lastChange;
    this.lastView = view;
    this.ch.postMessage({ type: BOARD_MSG.VIEW, view });
    return view;
  }

  /** 공개 범위를 바꾸고 마지막 상태로 다시 보낸다. */
  setLevel(level) {
    if (!BOARD_LEVELS.includes(level)) throw new Error(`알 수 없는 공개 범위: ${level}`);
    this.level = level;
    return this.lastState ? this.publish(this.lastState, this.lastChange) : null;
  }

  /** 협의 종료: 전자칠판 창에 지우라고 알린다. */
  end() {
    if (this.closed) return;
    this.ended = true;
    this.lastView = null;
    this.lastState = null;
    this.ch.postMessage({ type: BOARD_MSG.END });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.lastView = null;
    this.lastState = null;
    this.ch.onmessage = null;
    this.ch.close();
  }
}

/** 전자칠판 창 쪽: 받은 화면 자료만 들고 있고, 종료 신호를 받으면 지운다. 받은 자료도 누출 검사를 통과해야 화면에 올린다. */
export class BoardDisplay {
  constructor({ channelName, BroadcastChannelImpl = globalThis.BroadcastChannel, onUpdate = null, onEnd = null, onRejected = null }) {
    if (!BroadcastChannelImpl) { const e = new Error('이 브라우저에서는 전자칠판 창과 내용을 주고받는 기능을 쓸 수 없습니다. 최신 크롬·엣지·웨일로 열어 주세요.'); e.code = 'BROADCAST_UNSUPPORTED'; throw e; }
    this.ch = new BroadcastChannelImpl(channelName);
    this.view = null;
    this.ended = false;
    this.closed = false;
    this.rejected = 0;
    this.ch.onmessage = (ev) => {
      const m = ev.data;
      if (this.ended || this.closed) return;
      if (m?.type === BOARD_MSG.VIEW && m.view && typeof m.view === 'object') {
        if (!scanForLeaks(m.view, 'board').ok) { this.rejected += 1; onRejected?.(); return; } // 받은 쪽에서도 한 번 더 막는다
        if (!this.view || m.view.planVersion >= this.view.planVersion) { this.view = m.view; onUpdate?.(this.view); }
      }
      if (m?.type === BOARD_MSG.END) { this.view = null; this.ended = true; onEnd?.(); }
    };
    this.requestSnapshot(); // 늦게 연 전자칠판 창도 현재 화면을 받는다
  }

  requestSnapshot() {
    if (!this.closed && !this.ended) this.ch.postMessage({ type: BOARD_MSG.HELLO });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.view = null;
    this.ch.onmessage = null;
    this.ch.close();
  }
}
