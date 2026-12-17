import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, createHmac, randomUUID, randomBytes } from 'node:crypto';
import vm from 'node:vm';

const source = readFileSync(new URL('../../cloud/storage.gs', import.meta.url), 'utf8');

function harness() {
  const props = new Map();
  const state = { rows: [], creates: 0, writes: 0, capacity: 6 };
  const sheet = {
    setName(name) { state.tab = name; },
    getLastRow: () => state.rows.length,
    getMaxRows: () => state.capacity,
    insertRowsAfter(at, n) { assert.equal(at, state.capacity); state.capacity += n; },
    clearContents() { state.rows = []; },
    getRange(r, c, n, m) {
      assert.equal(r, 1);
      assert.equal(c, 1);
      assert.ok(n <= state.capacity);
      return {
        getValues() {
          state.lastRead = [n, m];
          return Array.from({ length: n }, (_, i) =>
            Array.from({ length: m }, (_, j) => state.rows[i]?.[j] ?? ''));
        },
        setValues(rows) {
          assert.equal(rows.length, n);
          assert.ok(rows.every(row => row.length === m));
          state.writes++;
          state.rows.splice(0, n, ...structuredClone(rows));
          while (state.rows.at(-1)?.every(x => x === '')) state.rows.pop();
        }
      };
    }
  };
  const book = {
    getSheets: () => [sheet],
    getSheetByName: name => name === state.tab ? sheet : null,
    getId: () => 'synthetic'
  };
  const api = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => props.get(key),
      setProperty: (key, value) => props.set(key, value),
      deleteProperty: key => props.delete(key)
    }) },
    SpreadsheetApp: {
      create() { state.creates++; return book; },
      openById(id) {
        if (state.inaccessible) throw new Error('private ' + id);
        assert.equal(id, book.getId());
        return book;
      },
      flush() {}
    },
    Utilities: {
      getUuid: randomUUID,
      computeHmacSha256Signature: (text,key) => createHmac('sha256',key).update(text).digest(),
      base64EncodeWebSafe: bytes => Buffer.from(bytes).toString('base64url'),
      Charset: { UTF_8: 'utf8' },
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (algo, text, encoding) => createHash(algo).update(text, encoding).digest(),
      base64Encode: (value, encoding) => Buffer.from(value, encoding).toString('base64'),
      base64Decode: text => Buffer.from(text, 'base64'),
      newBlob: bytes => ({ getDataAsString: encoding => bytes.toString(encoding) })
    }
  });
  vm.runInContext(source, api);
  return { api, state };
}

test('초기 설정은 한 번만 실행되며 파일 접근 오류에 식별자를 노출하지 않는다', () => {
  const { api, state } = harness();
  assert.throws(api.cloudRead_, /초기 설정/);
  assert.equal(api.setupStorage_(), undefined);
  api.setupStorage_();
  assert.equal(api.cloudRevision_(), 0);
  assert.equal(api.cloudRead_(), null);
  state.inaccessible = true;
  assert.throws(api.setupStorage_, e => e.message.includes('권한') && !e.message.includes('synthetic'));
  assert.equal(state.creates, 1);
});

test('긴 한글·기호·추가 필드를 복원하고 변경 확인은 머리글만 읽는다', () => {
  const { api, state } = harness();
  api.setupStorage_();
  const data = {
    rev: 7, extra: [0, false, null],
    workspace: {
      project: { sample: '=1+1' },
      submissions: [{ memo: '가상메모🎵\n한글+@-= '.repeat(9000) }],
      plans: [], changeLog: ['+1'], unknown: { value: '0007' }
    }
  };
  api.cloudWrite_(data);
  assert.equal(state.writes, 1);
  assert.ok(state.rows.length > 6);
  assert.ok(state.rows.slice(1).every(row => row[2].startsWith('b64:') && row[2].length < 50000));
  assert.ok(!JSON.stringify(state.rows).includes('가상메모'));
  assert.deepEqual([...new Set(state.rows.slice(1).map(row => row[0]))],
    ['저장 정보', '기본자료', '담임 입력', '편성안', '수정 이력']);
  assert.deepEqual(structuredClone(api.cloudRead_()), data);
  assert.equal(api.cloudRevision_(), 7);
  assert.deepEqual(state.lastRead, [1, 2]);

  const smaller = { rev: 8, workspace: { plans: null } };
  api.cloudWrite_(smaller);
  assert.equal(state.writes, 2);
  assert.equal(state.rows.length, 6);
  assert.deepEqual(structuredClone(api.cloudRead_()), smaller);
  api.cloudClear_();
  assert.equal(api.cloudRead_(), null);
  assert.equal(api.cloudRevision_(), 0);
  assert.equal(state.rows.length, 0);
});

test('잘못된 버전의 저장을 거부하고 누락·손상을 빈 저장소와 구별한다', () => {
  const { api, state } = harness();
  api.setupStorage_();
  api.cloudWrite_({ rev: 1, workspace: {} });
  assert.throws(() => api.cloudWrite_({ rev: 0, workspace: {} }));
  assert.equal(state.writes, 1);
  state.rows[0][1] = 2;
  assert.throws(api.cloudRead_, /손상/);
  state.rows[0][1] = 1;
  state.rows.pop();
  assert.throws(api.cloudRead_, /손상/);
  state.rows[0] = ['', '', ''];
  assert.throws(api.cloudRevision_, /손상/);
});

test('가상 연습용 웹 앱의 인증, 타 반 차단, 동시 변경, 잠금과 초기화', async () => {
  const {api} = harness();
  const code = randomBytes(32).toString('base64url');
  api.ownerHash_ = () => createHash('sha256').update(code).digest('base64');
  api.ContentService = {MimeType:{},createTextOutput:s=>({setMimeType:()=>JSON.parse(s)})};
  api.LockService = {getScriptLock:()=>({tryLock:()=>true,hasLock:()=>true,releaseLock(){}})};
  if (process.env.CLOUD_BUNDLE) vm.runInContext(readFileSync(process.env.CLOUD_BUNDLE,'utf8'),api);
  else api.DemoService = await import('../../cloud/service.mjs');
  vm.runInContext(readFileSync(new URL('../../cloud/web.gs',import.meta.url),'utf8'),api);
  const send = (role,code,op,extra={}) => api.doPost({postData:{contents:JSON.stringify({role,code,op,...extra})}});
  assert.equal(send(0,'','init').error,'denied');
  const start = send(0,code,'init');
  assert.equal(start.board?.students.length,136);
  const [a,b] = start.codes;
  const admin = (op,params) => send(0,code,op,{epoch:start.epoch,...params});
  assert.equal(send(2,a,'read').error,'denied');
  assert.equal(send(1,a,'clear').error,'denied');
  const one = send(1,a,'read'), two = send(2,b,'read');
  assert.ok(!one.workspace && !one.codes && !one.epoch);
  assert.ok(send(2,b,'read',{rev:1}).unchanged);
  const packet = {base:one.base,input:one.draft};
  one.draft.evaluations[0].schoolLifeGrade = -2;
  one.draft.relations[0].relationReason = '가상 연습';
  one.draft.relations[0].shareReasonWithGrade = true;
  assert.equal(send(2,b,'save',packet).error,'conflict');
  assert.equal(send(1,a,'save',packet).rev,2);
  assert.equal(send(1,a,'save',packet).error,'conflict');
  const other = send(2,b,'save',{base:two.base,input:two.draft});
  assert.equal(other.rev,3);
  assert.ok(JSON.stringify(other.board.relations).includes('가상 연습'));
  assert.equal(admin('clear',{rev:1}).error,'conflict');
  assert.equal(admin('lock',{rev:3,locked:true}).rev,4);
  assert.equal(send(1,a,'save',packet).error,'locked');
  assert.ok(admin('clear',{rev:4}).cleared);
  assert.equal(send(1,a,'read').error,'denied');
  assert.equal(send(0,code,'init').rev,1);
  assert.equal(send(1,a,'read').error,'denied');
});
