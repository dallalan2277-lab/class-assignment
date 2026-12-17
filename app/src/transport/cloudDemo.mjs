import { boardUrlOf } from './liveBoard.mjs';

export function demoEndpoint(hash) {
  const match = /^#drive-demo=([\w-]{20,200})(?:\.(admin|[1-5]))?$/.exec(hash);
  return match && { id:match[1], role:match[2]==='admin' ? 0 : Number(match[2] || 1) };
}

// 접속 암호는 이 창의 메모리에만 두며 링크나 저장소에는 넣지 않는다.
export function cloudClient(id,role,code) {
  let epoch;
  return async (op, data={}) => {
    const cancel = new AbortController();
    const timer = setTimeout(()=>cancel.abort(),35000);
    try {
      const res = await fetch(boardUrlOf(id), {
        method:'POST', headers:{'Content-Type':'text/plain;charset=utf-8'},
        credentials:'omit', redirect:'follow', referrerPolicy:'no-referrer',
        body:JSON.stringify({...data,op,role,code,epoch}),signal:cancel.signal
      });
      if (!res.ok) throw Error();
      const result = await res.json();
      if (result.epoch) epoch = result.epoch;
      return result;
    } catch { return {error:'network'}; }
    finally { clearTimeout(timer); }
  };
}

// 담당자 PC가 꺼져도 각 담임이 직접 저장하고 새 버전을 받는다. 읽기와 저장 응답 순서를 보장한다.
export function cloudPeer(call, first, notify, interval=8000) {
  let closed=false, revision=0, timer, retry, queue=Promise.resolve(), error=false;
  const peer = {
    cloud:true,
    close() {
      if (closed) return;
      closed=true;
      clearTimeout(timer);
      clearTimeout(retry);
      document.removeEventListener('visibilitychange', wake);
      peer.onclose?.();
    },
    send(m) { enqueue(m); },
    start() {
      deliver(first);
      document.addEventListener('visibilitychange',wake);
      schedule();
    }
  };
  function deliver(result,reply) {
    revision=result.rev;
    peer.onmessage({kind:'board',board:result.board,pending:result.pending});
    peer.onmessage({kind:'data',pkg:result.pkg,draft:result.draft,base:result.base,
      locked:result.locked,final:false,reply});
  }
  function wake() { if (!document.hidden && !retry) enqueue({kind:'poll'}); }
  function schedule() {
    clearTimeout(timer);
    if (!closed) timer=setTimeout(()=>{ if (!document.hidden) wake(); else schedule(); },interval);
  }
  function enqueue(msg) {
    clearTimeout(timer);
    queue=queue.then(async()=>{
      if (closed || retry) return;
      const save=msg.kind==='save', poll=msg.kind==='poll';
      const result=await call(save?'save':'read', save ? msg : poll ? {rev:revision} : {});
      if (closed) return;
      if (result.error) {
        if (['denied','empty'].includes(result.error)) { notify('종료된 연습입니다. 담당자에게 새 접속 암호를 받아 주세요.'); peer.close(); return; }
        if (save && ['locked','invalid','conflict','incomplete'].includes(result.error)) {
          error=true;
          peer.onmessage({kind:'data',locked:true,reply:{error:result.error}});
        } else {
          notify('연결이 원활하지 않습니다. 창을 열어 두면 자동으로 다시 시도합니다.');
          if (save || !poll) {
            clearTimeout(timer);
            retry=setTimeout(()=>{retry=null;enqueue(msg);},5000);
            return;
          }
        }
      } else {
        notify('');
        if (!result.unchanged) {
          if (!poll) error=false;
          if (!error) deliver(result,save?{ok:true}:poll?undefined:{reload:true});
        }
      }
      schedule();
    });
  }
  return peer;
}
