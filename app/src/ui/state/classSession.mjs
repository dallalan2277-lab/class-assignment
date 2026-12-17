import { store, actions, selectors } from './appStore.mjs';
import { classData } from '../../core/collect/online.mjs';
import { newCode, mailbox, checkServer, listen } from '../../transport/classRoom.mjs';
import { previewClassBoard } from './liveShare.mjs';
import { boardKey, readBoard } from '../../core/liveboard/snapshot.mjs';

const listeners = new Set();
let status = { active:false }, stopSignal, session;
const clients = new Set();
function publish(patch) {
  status = {...status,...patch};
  listeners.forEach(fn => fn(status));
}
export const roomStatus = { get:() => status, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
function count() {
  publish({connected:[...clients].filter(c => !c.local).map(c => c.id)});
}
function stop() {
  session = null;
  actions.setRoomOpen(false);
  stopSignal?.();
  stopSignal = null;
  for (const client of [...clients]) if (!client.local) client.peer.close();
  status = {};
  publish({active:false});
}
export function endRoom() { stop(); }
function compatible(s, ref) {
  return !s.tutorial?.active && s.collector && s.sessionTag === ref;
}
export async function startRoom(id) {
  const initial = store.get();
  if (!initial.collector || initial.tutorial?.active || initial.projectErrors.length || session) return;
  const tag = initial.sessionTag;
  session = tag;
  actions.setRoomOpen(true);
  publish({starting:true,error:null});
  try {
    const ids = initial.collector.classIds;
    if (!ids.length || ids.length > 100 || typeof RTCPeerConnection === 'undefined') throw Error();
    const codes = ids.map(() => newCode());
    const boxes = await Promise.all(codes.map((code,i) => mailbox(code,i+1)));
    await checkServer(id);
    if (session !== tag || !compatible(store.get(),tag)) return;
    stopSignal = listen(id,boxes,(index,peer) => attach(peer,ids[index],false),healthy => publish({healthy}));
    const url = new URL(location.href);
    url.search = '';
    url.hash = 'join='+id+'.'+ids.length;
    publish({active:true,starting:false,healthy:true,codes,link:url.href});
  } catch {
    if (session !== tag) return;
    session = null;
    actions.setRoomOpen(false);
    publish({starting:false,error:'연결할 수 없습니다. 최신 저장소 코드를 웹 앱에 배포했는지, 주소와 인터넷 연결이 맞는지 확인해 주세요.'});
  }
}

function attach(peer,id,local) {
  const ref = store.get().sessionTag;
  const client = {id,peer,local};
  clients.add(client);
  count();
  let sending = false, signature, lastBoard;
  function sync(reply) {
    const s = store.get();
    if (!compatible(s,ref) || !s.collector.classIds.includes(id)) { peer.close(); return; }
    const locked = actions.inputsLocked(s), final = !!selectors.finalPlanId(s);
    const hash = s.collector.latest.get(id)?.contentHash ?? null;
    const key = JSON.stringify([hash,locked,final]);
    if (reply || key !== signature) {
      signature = key;
      peer.send({kind:'data',...classData(s.collector,id),locked,final,reply});
    }
    const board = previewClassBoard(s);
    const pending = !!selectors.ctx(s)?.stale;
    const version = JSON.stringify([pending,boardKey(board)]);
    if (lastBoard !== version) {
      lastBoard = version;
      peer.send({kind:'board',board,pending});
    }
  }
  const unsubscribe = store.subscribe(() => { if (!sending) sync(); });
  peer.onclose = () => { unsubscribe(); clients.delete(client); count(); };
  peer.onmessage = msg => {
    if (!compatible(store.get(),ref)) return peer.close();
    if (msg.kind === 'reload') return sync({reload:true});
    if (msg.kind !== 'save') return peer.close();
    sending = true;
    try { sync(actions.saveInput(id,msg,local ? 'host' : 'teacher')); }
    finally { sending = false; }
  };
  sync({reload:true});
}
store.subscribe(s => {
  if (session && (!compatible(s,session) || s.role !== 'coordinator')) stop();
});

const errors = {
  conflict:'다른 화면에서 먼저 고쳤습니다. 내 변경은 저장되지 않았습니다.',
  invalid:'입력 형식이 맞지 않아 저장하지 못했습니다.',
  incomplete:'모든 학생을 검토한 뒤 제출해 주세요.',
  busy:'담당자가 파일 작업 중이라 저장하지 못했습니다.',
  locked:'입력이 잠겨 변경을 저장하지 못했습니다.',
};
let exit, submit, reload;

export function leaveClass() { exit?.(); }
export function submitClass() { submit?.(); }
export function reloadClass() { reload?.(); }

export function usePeer(peer,local=false) {
  let pending = null, timer, received = false, board = null, warning = false, closed = false;
  const hr = () => store.get().homeroom;
  function flush(done=false) {
    clearTimeout(timer);
    const h = hr();
    if (!h?.online || h.online.locked || closed || pending || !(h.dirty || done)) return;
    pending = h.draft;
    const {evaluations,relations} = pending;
    peer.send({kind:'save',base:h.online.base,input:{evaluations,relations},submit:done});
    actions.updateOnline({sending:true});
  }
  submit = () => flush(true);
  reload = () => { if (!closed) peer.send({kind:'reload'}); };
  let previous;
  const unsubscribe = store.subscribe(s => {
    const h = s.homeroom;
    if (!h?.online || h.draft === previous) return;
    previous = h.draft;
    if (h.dirty && !pending) {
      clearTimeout(timer);
      timer = setTimeout(flush,220);
    }
  });
  peer.onmessage = msg => {
    if (closed) return;
    if (msg.kind === 'board') {
      board = msg.board ? readBoard(msg.board, { classRoom: true }) : null;
      warning = msg.pending;
      actions.updateOnline({board,warning});
      return;
    }
    if (msg.kind !== 'data') return;
    received = true;
    const h = hr(), sent = pending;
    if (msg.reply) pending = null;
    const flags = {local,cloud:!!peer.cloud,board,warning,locked:msg.locked,final:msg.final,sending:false};
    if (msg.reply?.error === 'busy' && !msg.locked) {
      clearTimeout(timer);
      timer = setTimeout(() => flush(!h.dirty),1200);
    } else if (msg.reply?.reload || !h?.online) {
      actions.openOnline(msg,flags);
    } else if (msg.reply?.error || (h.dirty && !msg.reply && h.online.base !== msg.base)) {
      actions.updateOnline({...flags,locked:true,error:errors[msg.reply?.error] ?? errors.conflict});
    } else if (msg.reply?.ok && sent !== h.draft) {
      actions.updateOnline({...flags,base:msg.base});
      flush();
    } else if (msg.reply?.ok || !h.dirty) {
      actions.openOnline(msg,flags);
    } else if (!msg.locked && h.online.base === msg.base && h.online.error === errors.locked) {
      // 잠금 직전 작성 중이던 내용은 같은 버전일 때만 다시 저장한다.
      actions.updateOnline({...flags,error:null});
      flush();
    } else {
      actions.updateOnline({...flags,locked:true,error:h.online.error ?? errors.locked});
    }
  };
  peer.onclose = () => {
    closed = true;
    clearTimeout(timer);
    unsubscribe();
    if (received && hr()?.online) actions.updateOnline({locked:true,disconnected:true,sending:false});
    else actions.closeHomeroom();
  };
  exit = () => {
    peer.close();
    actions.closeHomeroom();
    exit = submit = reload = null;
  };
}

// 담당자가 직접 고칠 때도 같은 검증과 버전 충돌 검사를 거친다.
export function editClass(id) {
  const host = {}, guest = {};
  let closed = false;
  for (const [from,to] of [[host,guest],[guest,host]]) {
    from.send = obj => queueMicrotask(() => { if (!closed) to.onmessage?.(structuredClone(obj)); });
    from.close = () => { if (!closed) { closed = true; host.onclose?.(); guest.onclose?.(); } };
  }
  usePeer(guest,true);
  attach(host,id,true);
}
