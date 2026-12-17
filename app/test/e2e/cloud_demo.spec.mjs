// 로컬 가상 저장소 또는 전용 연습 배포에서만 실행한다. 주소와 접속 암호는 출력하지 않는다.
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { launchBrowser, serveDist } from './helpers.mjs';
import { request } from '../../cloud/service.mjs';

const server=await serveDist();
const {browser}=await launchBrowser();
const live=!!process.env.DEMO_CREDENTIAL && !!process.env.DEMO_ID;
const codes=Array.from({length:6},()=>randomBytes(16).toString('base64url'));
let data=null;
const db={read:()=>structuredClone(data),write:d=>{data=structuredClone(d);},clear:()=>{data=null;},revision:()=>data?.rev};
const endpoint=process.env.DEMO_ID || 'mock'.repeat(10);
const errors=[];
const click=(page,name)=>page.getByRole('button',{name,exact:true}).first().click();
async function login(n,width=1366) {
  const page=await browser.newPage({viewport:{width,height:920}});
  page.setDefaultTimeout(live?50000:18000);
  page.on('pageerror',e=>errors.push(e.name));
  await page.route('**/*',async route=>{
    const req=route.request();
    if (req.url().startsWith(server.origin)) return route.continue();
    const u=new URL(req.url());
    if(live && ['script.google.com','script.googleusercontent.com'].includes(u.hostname)) return route.continue();
    if(live || !req.url().endsWith('/'+endpoint+'/exec')) { errors.push('unexpected request'); return route.abort(); }
    const msg=req.postDataJSON();
    const result=codes[msg.role]===msg.code ? request(msg,msg.role,db) : {error:'denied'};
    if (msg.role===0 && result.rev) result.codes=codes.slice(1);
    await route.fulfill({headers:{'access-control-allow-origin':'*'},json:result});
  });
  await page.goto(server.origin+'/#drive-demo='+endpoint+'.'+(n||'admin'));
  await page.locator('input[type=password]').fill(n?codes[n]:process.env.DEMO_CREDENTIAL||codes[0]);
  await click(page,n?'우리 반 열기':'담당자 화면 열기');
  await page.locator(n?'#s2-rel-q':'.room-list').waitFor();
  return page;
}

try {
  const manager=await login(0);
  if(live) {
    const list=await manager.locator('.room-list code').allTextContents();
    codes.splice(1,list.length,...list);
  }
  assert.equal(await manager.locator('.room-list code').count(),5);
  await click(manager,'자동 보정');
  await manager.getByRole('heading',{name:/학년 현황판 · 자동 보정 결과/}).waitFor();
  await manager.close();
  const a=await login(1), b=await login(2,390);
  await click(b,'학년 현황판 보기');
  await b.getByRole('tab',{name:/^관계/}).click();
  const memo='가상 연습 '+Date.now();
  await a.fill('#s2-rel-q','가상학생059');
  await a.locator('ul[aria-label="찾은 학생"] button').first().click();
  await a.fill('#s2-rel-reason',memo);
  await click(a,'관계 등록');
  await b.locator('.live-rel-note').filter({hasText:memo}).waitFor();
  assert.ok(await b.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await a.close();
  const reopened=await login(1);
  const row=reopened.locator('li.dev-line').filter({hasText:memo});
  await row.waitFor();
  await row.getByRole('button',{name:'지우기'}).click();
  await b.locator('.live-rel-note').filter({hasText:memo}).waitFor({state:'detached'});
  await reopened.close(); await b.close();
  const again=await login(0);
  await click(again,'담임 입력 잠그기');
  await again.getByRole('button',{name:'입력 잠금 해제'}).waitFor();
  await click(again,'입력 잠금 해제');
  await again.getByRole('button',{name:'담임 입력 잠그기'}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('가상 연습 자동 보정, 담당자 종료, 담임 간 자동 갱신, 재접속과 잠금 확인');
} catch (e) {
  console.log('테스트 실패',e.name, e.stack?.split('\n').filter(l=>l.includes('cloud_demo.spec.mjs:')).map(l=>l.match(/mjs:(\d+)/)?.[1]), errors);
  process.exitCode=1;
} finally {
  await browser.close();
  await server.close();
}
