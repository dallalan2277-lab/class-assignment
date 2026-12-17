// 브라우저끼리 암호화된 데이터 채널로 통신한다. 연결 중개에는 명단이나 암호를 보내지 않는다.
import { boardUrlOf } from './liveBoard.mjs';

const utf = new TextEncoder();
const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const decode = s => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
const random = n => crypto.getRandomValues(new Uint8Array(n));
export const newCode = () => encode(random(16));
export function parseRoom(hash) {
  const m = /^#join=([\w-]{20,200})\.([1-9]\d?|100)$/.exec(hash);
  return m ? { id: m[1], count: Number(m[2]) } : null;
}
export async function mailbox(code, number) {
  if (!/^[\w-]{22}$/.test(code) || encode(decode(code)) !== code) throw Error('CODE');
  const key = await crypto.subtle.importKey('raw', decode(code), 'AES-GCM', false, ['encrypt','decrypt']);
  const slot = async tag => 'rtc-' + encode(new Uint8Array(await crypto.subtle.digest('SHA-256', utf.encode([tag, number, code].join('.')))));
  const options = (iv, tag) => ({ name:'AES-GCM', iv, additionalData:utf.encode(tag + '.' + number) });
  return {
    inbox: await slot('offer'), reply: slot,
    async seal(tag, msg) {
      const iv = random(12);
      const cipher = await crypto.subtle.encrypt(options(iv,tag), key, utf.encode(JSON.stringify(msg)));
      return encode([...iv, ...new Uint8Array(cipher)]);
    },
    async open(tag, packet) {
      const data = decode(packet);
      const plain = await crypto.subtle.decrypt(options(data.slice(0,12),tag), key, data.slice(12));
      return JSON.parse(new TextDecoder().decode(plain));
    },
  };
}

async function exchange(id, slots, packet) {
  const response = await fetch(boardUrlOf(id), {
    method:'POST', credentials:'omit', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(16000),
    body:JSON.stringify({action:'signal', slots, packet}),
  });
  const result = await response.json();
  if (result.rtc !== 1) throw Error('SCRIPT');
  return result.packets;
}
export const checkServer = id => exchange(id, []);
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
function connection() {
  const pc = new RTCPeerConnection({ iceServers:[{ urls:'stun:stun.l.google.com:19302' }] });
  const timeout = setTimeout(() => pc.close(), 55000);
  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'connected') clearTimeout(timeout);
    if (pc.connectionState === 'failed') pc.close();
  });
  return pc;
}
async function describe(pc, desc) {
  await pc.setLocalDescription(desc);
  if (pc.iceGatheringState !== 'complete') await Promise.race([
    new Promise(resolve => { pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve(); }; }),
    pause(3500),
  ]);
  return pc.localDescription.toJSON();
}

// 한 학년 명단도 브라우저의 단일 메시지 크기 제한을 넘지 않게 나눈다.
function wire(pc, ch, ready) {
  let buffer = '', closed = false;
  const peer = {
    send(value) {
      const bytes = utf.encode(JSON.stringify(value));
      if (bytes.length > 2000000 || ch.bufferedAmount > 4000000) return peer.close();
      try {
        for (let i=0; i<bytes.length; i+=16000) ch.send(bytes.slice(i,i+16000));
        ch.send('end');
      } catch { peer.close(); }
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      pc.close();
      peer.onclose?.();
    },
  };
  let seen = Date.now();
  const decoder = new TextDecoder();
  ch.binaryType = 'arraybuffer';
  ch.onmessage = e => {
    seen = Date.now();
    try {
      if (e.data === 'ping') return;
      if (e.data === 'end') {
        const message = JSON.parse(buffer + decoder.decode());
        buffer = '';
        peer.onmessage?.(message);
      } else {
        buffer += decoder.decode(e.data,{stream:true});
        if (buffer.length > 2000000) peer.close();
      }
    } catch { peer.close(); }
  };
  const timer = setInterval(() => {
    if (Date.now()-seen > 95000 || ch.readyState !== 'open') peer.close();
    else ch.send('ping');
  },20000);
  ch.onclose = ch.onerror = () => peer.close();
  if (ch.readyState === 'open') ready(peer);
  else ch.onopen = () => ready(peer);
  return peer;
}

export function listen(id, boxes, accept, health) {
  let done = false;
  const seen = new Set(), pending = new Set();
  async function answer(box, index, packet) {
    const { description, nonce } = await box.open('offer',packet);
    if (done || seen.has(nonce)) return;
    seen.add(nonce);
    const pc = connection();
    pending.add(pc);
    setTimeout(() => pending.delete(pc),60000);
    pc.ondatachannel = event => wire(pc,event.channel,peer => {
      pending.delete(pc);
      if (done) peer.close(); else accept(index,peer);
    });
    try {
      await pc.setRemoteDescription(description);
      const desc = await describe(pc,await pc.createAnswer());
      if (!done) await exchange(id,[await box.reply(nonce)],await box.seal(nonce,desc));
    } catch { pc.close(); }
  }
  const last = [];
  async function poll() {
    while (!done) {
      try {
        const values = await exchange(id,boxes.map(b => b.inbox));
        if (done) return;
        boxes.forEach((box,i) => {
          const packet = values[box.inbox];
          if (packet && last[i] !== packet) {
            last[i] = packet;
            answer(box,i,packet).catch(() => {});
          }
        });
        health(true);
      } catch { if (!done) health(false); }
      await pause(4000);
    }
  }
  poll();
  return () => { done = true; pending.forEach(pc => pc.close()); };
}

export async function join(id, number, code) {
  const box = await mailbox(code.trim(),number);
  const pc = connection();
  const ch = pc.createDataChannel('class');
  const nonce = newCode(), slot = await box.reply(nonce);
  try {
    const description = await describe(pc,await pc.createOffer());
    await exchange(id,[box.inbox],await box.seal('offer',{description,nonce}));
    const end = Date.now()+32000;
    while (Date.now()<end) {
      await pause(2000);
      const data = await exchange(id,[slot]);
      if (!data[slot]) continue;
      await pc.setRemoteDescription(await box.open(nonce,data[slot]));
      return await new Promise((resolve,reject) => {
        const timeout = setTimeout(() => reject(Error('NETWORK')),12000);
        wire(pc,ch,peer => { clearTimeout(timeout); resolve(peer); });
      });
    }
    throw Error('NO_HOST');
  } catch (e) { pc.close(); throw e; }
}
