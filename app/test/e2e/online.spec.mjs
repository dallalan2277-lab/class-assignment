// 가상 명단, 로컬 중개 모의 서버, 독립된 두 브라우저 세션과 실제 WebRTC 연결.
import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { launchBrowser } from './helpers.mjs';

const cache = new Map();
const signal = runInNewContext(readFileSync('src/core/liveboard/Code.gs','utf8')+'; doPost', {
  CacheService:{getScriptCache:()=>({put:(k,v)=>cache.set(k,v),getAll:keys=>Object.fromEntries(keys.filter(k=>cache.has(k)).map(k=>[k,cache.get(k)]))})},
  ContentService:{MimeType:{JSON:'json'},createTextOutput:s=>({setMimeType:()=>s})},
});
const server = await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error'});
await server.listen();
const origin = server.resolvedUrls.local[0];
const {browser} = await launchBrowser();
const errors = [];
async function page(width) {
  const p = await browser.newPage({viewport:{width,height:850}});
  p.setDefaultTimeout(11000);
  p.on('pageerror',e=>errors.push(e.name));
  await p.route('**/*', async route => {
    const req = route.request();
    if (req.url().startsWith(origin)) return route.continue();
    if (!req.url().startsWith('https://script.google.com/')) return route.abort();
    const raw = req.postData();
    const body = JSON.parse(raw);
    assert.equal(body.action,'signal');
    assert.ok(Object.keys(body).every(k=>['action','slots','packet'].includes(k)));
    assert.ok(!raw.includes('가상학생'));
    await route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',
      body:signal({postData:{contents:raw}})});
  });
  await p.addInitScript(()=>{
    const RTC = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends RTC { constructor(){super({iceServers:[]});} };
  });
  return p;
}
const btn = (p,name) => p.getByRole('button',{name,exact:true}).first();
async function checkWidth(p) {
  assert.ok(await p.evaluate(()=> document.documentElement.scrollWidth <= window.innerWidth+1));
}
try {
  const host = await page(1320), teacher = await page(390);
  await host.goto(origin);
  await btn(host,'바로 시작하기').click();
  await host.evaluate(async()=>{
    const {store,actions} = await import('/src/ui/state/appStore.mjs');
    const {createRepairDemoData} = await import('/src/ui/state/demoData.mjs');
    const {Collector} = await import('/src/core/collect/collector.mjs');
    const {packWorkspace} = await import('/src/core/crypto/crypto_pack.mjs');
    const {liveActions} = await import('/src/ui/state/liveShare.mjs');
    const {project,submissions} = createRepairDemoData();
    const c = new Collector(project);
    c.ingestMany(submissions.slice(1));
    const secret = crypto.randomUUID();
    await actions.loadWorkspace(await packWorkspace(c.toWorkspace(),secret),secret);
    liveActions.connect('mock'.repeat(10));
    window.testStore = store;
  });
  await btn(host,'공동 입력 시작').click();
  const link = await host.getByLabel('공통 접속 링크').inputValue();
  const code = await host.locator('.room-list code').first().textContent();
  const otherCode = await host.locator('.room-list code').nth(1).textContent();
  await checkWidth(host);
  if (process.env.CAPTURE_ROOM) await host.screenshot({path:process.env.CAPTURE_ROOM+'-host.png', mask:[host.getByLabel('공통 접속 링크')]});
  await teacher.goto(link);
  await checkWidth(teacher);
  if (process.env.CAPTURE_ROOM) await teacher.screenshot({path:process.env.CAPTURE_ROOM+'-join.png'});
  await teacher.locator('input[type=password]').fill(code);
  await btn(teacher,'우리 반 열기').click();
  await teacher.getByText('담당자 PC에 자동 저장',{exact:true}).waitFor({timeout:25000});
  await btn(host,'▶ 가이드').click();
  await host.getByText(/담임 연결을 유지하려면/).waitFor();
  assert.equal(await host.evaluate(()=>window.testStore.get().roomOpen),true);
  await checkWidth(teacher);
  const edit = async grade => teacher.evaluate(async grade=>{
    const {actions,store} = await import('/src/ui/state/appStore.mjs');
    actions.confirmAllUnreviewed();
    actions.setGrade(store.get().homeroom.selectedId,grade);
  },grade);
  if (process.env.CAPTURE_ROOM) await teacher.screenshot({path:process.env.CAPTURE_ROOM+'-teacher.png'});
  await edit(-1);
  await host.waitForFunction(()=>window.testStore.get().collector.latest.size===5);
  await btn(teacher,'검토 완료 · 담당자에게 제출').click();
  await host.waitForFunction(()=>window.testStore.get().collector.dashboard().readyForOneClick);
  await host.evaluate(async()=>window.testStore.actions.runRepair({timeLimitMs:4000}));
  await btn(teacher,'학년 현황판 보기').click({timeout:20000});
  await checkWidth(teacher);
  await btn(teacher,'우리 반 입력으로').click();
  await edit(-3);
  await host.waitForFunction(()=>window.testStore.get().changeLog.at(-1)?.changes[0]?.to===-3);
  assert.equal(await host.evaluate(()=>window.testStore.selectors.ctx().stale),false);
  const other = await page(390);
  await other.goto(link);
  await other.getByLabel('접속 번호').selectOption('2');
  await other.locator('input[type=password]').fill(otherCode);
  await btn(other,'우리 반 열기').click();
  await btn(other,'학년 현황판 보기').click({timeout:25000});
  const candidate = await teacher.evaluate(async()=>{
    const {store} = await import('/src/ui/state/appStore.mjs');
    const {pkg,selectedId} = store.get().homeroom;
    return pkg.ownStudents.find(s=>s.studentId!==selectedId).name;
  });
  await teacher.fill('#s2-rel-q',candidate);
  await teacher.locator('ul[aria-label="찾은 학생"] button').first().click();
  const note = '가상 협의 메모'.padEnd(100,'가');
  await teacher.getByLabel(/메모\(사유\)/).fill(note);
  await teacher.getByText(/같은 학년 담임 전원과 담당자/).waitFor();
  await btn(teacher,'관계 등록').click();
  await host.waitForFunction(()=>window.testStore.get().changeLog.at(-1)?.added.length===1);
  await host.evaluate(()=>window.testStore.actions.go('S6'));
  for (const p of [other,host]) {
    await p.getByRole('tab',{name:/^관계/}).click();
    await p.locator('.live-rel-note').filter({hasText:note}).waitFor();
    await checkWidth(p);
  }
  await teacher.evaluate(async()=>{
    const {actions,store} = await import('/src/ui/state/appStore.mjs');
    actions.removeHomeroomRelation(store.get().homeroom.draft.relations.at(-1).relationId);
  });
  await host.waitForFunction(()=>window.testStore.get().changeLog.at(-1)?.removed.length===1);
  await other.locator('.live-rel-note').filter({hasText:note}).waitFor({state:'detached'});
  await host.evaluate(()=>window.testStore.actions.go('S3'));
  await btn(host,'담임 입력 잠그기').click();
  await teacher.getByText('입력 잠김 · 읽기 전용',{exact:true}).waitFor();
  await btn(host,'입력 잠금 해제').click();
  await teacher.getByText('검토 완료 · 변경 시 자동 반영',{exact:true}).waitFor();
  await host.evaluate(()=>window.testStore.actions.go('S3'));
  await host.locator('.room-list button').filter({hasText:'직접 입력'}).first().click();
  await btn(host,'담당자 화면으로').click();
  assert.deepEqual(errors,[]);
  console.log('공동 입력, 검토 완료, 보정 후 수정, 현황판, 잠금, 담당자 입력 확인');
} finally {
  await browser.close();
  await server.close();
}
