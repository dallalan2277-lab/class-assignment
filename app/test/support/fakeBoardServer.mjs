// fakeBoardServer.mjs — 현황판 저장소(Code.gs)를 Node 안에서 그대로 돌리는 시험용 가짜 서버.
// 실제 Apps Script 대신 메모리에 담고, fetch 와 같은 모양의 함수로 부를 수 있게 한다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const CODE = fileURLToPath(new URL('../../src/core/liveboard/Code.gs', import.meta.url));

export function createFakeBoardServer() {
  const props = new Map();
  const cache = new Map();
  const clock = 1_700_000_000_000;
  const sandbox = {
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        getProperties: () => Object.fromEntries(props),
        setProperties: (obj, deleteOthers) => {
          for (const v of Object.values(obj)) { if (String(v).length > 9000) throw new Error('속성 값이 너무 큽니다'); }
          if (deleteOthers) props.clear();
          for (const [k, v] of Object.entries(obj)) props.set(k, String(v));
        },
        deleteAllProperties: () => props.clear(),
      }),
    },
    CacheService: {
      getScriptCache: () => ({ get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => { cache.set(k, String(v)); } }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    // 시계는 멈춰 둔다: 같은 순간에 두 번 올려도 판 번호가 겹치지 않는지 볼 수 있게.
    Date: class extends Date { constructor(...a) { if (a.length) super(...a); else super(clock); } },
    JSON, Math, Number, String,
  };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(CODE, 'utf8'), sandbox, { filename: 'Code.gs' });

  /** 요청 하나를 처리해 응답 글자(JSON)를 돌려준다. */
  function handle(method, url, body) {
    const u = new URL(url);
    if (method === 'POST') return sandbox.doPost({ postData: { contents: body ?? '' } }).text;
    return sandbox.doGet({ parameter: Object.fromEntries(u.searchParams) }).text;
  }

  const calls = [];
  /** fetch 대신 넘기는 함수. */
  async function fetchLike(url, init = {}) {
    const method = (init.method ?? 'GET').toUpperCase();
    calls.push({ method, url: String(url) });
    const text = handle(method, String(url), init.body);
    return { ok: true, status: 200, json: async () => JSON.parse(text) };
  }

  return { handle, fetch: fetchLike, calls, props, cache, dropCache: () => cache.clear() };
}
