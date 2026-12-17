// Run only against a fresh demo-class-assignment emulator. No real credentials.
import assert from 'node:assert/strict';
import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {setLogLevel, doc, collection, collectionGroup, query, where, getDocFromServer as read,
  getDocsFromServer as list, setDoc, updateDoc, deleteDoc, serverTimestamp as now, writeBatch} from 'firebase/firestore';
import {emptyStudent} from '../../src/collab/cells.mjs';
import {serveDist, launchBrowser} from '../e2e/helpers.mjs';
const projectId='demo-class-assignment', host='127.0.0.1:8080';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,host);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
setLogLevel('silent');
const env=await initializeTestEnvironment({projectId});
const a='a@example.test', b='b@example.test', c='c@example.test';
const room='rooms/main', members=room+'/members', students=room+'/students', row=students+'/r';
const auth=(email,verified=true)=>env.authenticatedContext('test-'+email,{email,email_verified:verified}).firestore();
const A=auth(a), B=auth(b), C=auth(c), mixed=auth('B@EXAMPLE.TEST'), unverified=auth(b,false);
const makeRoom=owner=>({title:'가상',owner,createdAt:now()});
const member=()=>({name:'가상담임',addedAt:now()});
const patch=email=>({updatedBy:email,updatedAt:now(),updatedField:'note',note:'test'});
const student=(name='가상',n=1)=>({...emptyStudent(),...patch(a),name,prevClass:1,number:n,note:''});
let denied=0;
const reject=async p=>{await assert.rejects(p,e=>e.code==='permission-denied'); denied++};
async function forbidden(db,email) {
  for(const path of [room,members+'/'+b,row]) await reject(read(doc(db,path)));
  for(const path of ['rooms',members,students]) await reject(list(collection(db,path)));
  await reject(list(query(collection(db,students),where('number','==',1))));
  for (const key of ['members','students']) await reject(list(collectionGroup(db,key)));
  await reject(setDoc(doc(db,members+'/'+email),member()));
  await reject(updateDoc(doc(db,row),patch(email)));
}
async function rules(){
  await reject(read(doc(C,row)));
  await reject(setDoc(doc(C,'rooms/other'),makeRoom(c)));
  await reject(setDoc(doc(unverified,room),makeRoom(b)));
  await setDoc(doc(C,room),makeRoom(c));
  await reject(setDoc(doc(A,room),makeRoom(a)));
  await setDoc(doc(C,members+'/'+b),member());
  console.log('FIRST: first verified account gets owner rights, intended owner rejected');
  await env.clearFirestore();
  await setDoc(doc(A,room),makeRoom(a));
  await setDoc(doc(A,members+'/'+b),member());
  await setDoc(doc(A,row),student('가상A'));
  await forbidden(C,c); await forbidden(unverified,b);
  await forbidden(env.unauthenticatedContext().firestore(),c);
  await forbidden(auth('C@EXAMPLE.TEST'),c);
  await reject(setDoc(doc(C,room),makeRoom(c)));
  await reject(updateDoc(doc(A,room),{owner:b}));
  await reject(deleteDoc(doc(A,room)));
  const batch=writeBatch(C);
  batch.set(doc(C,members+'/'+c),member()); batch.update(doc(C,row),patch(c)); await reject(batch.commit());
  await reject(setDoc(doc(B,students+'/other'),{...student(),updatedBy:b}));
  await reject(deleteDoc(doc(B,row)));
  await reject(deleteDoc(doc(B,members+'/'+b)));
  await reject(setDoc(doc(B,members+'/'+c),member()));
  await reject(updateDoc(doc(B,row),{...patch(b),hidden:true}));
  await reject(updateDoc(doc(B,row),patch(a)));
  await reject(updateDoc(doc(B,row),{...patch(b),updatedAt:new Date(0)}));
  await reject(updateDoc(doc(B,row),{...patch(b),grade:4}));
  await reject(list(collectionGroup(B,'students')));
  assert.equal((await read(doc(mixed,row))).data().name,'가상A');
  await updateDoc(doc(mixed,row),patch(b));
  await updateDoc(doc(A,row),{...patch(a),score:85});
  await setDoc(doc(B,row),{...student(),...patch(b),updatedField:'bogus'});
  assert.equal((await read(doc(A,row))).data().score,null);
  console.log('WHOLE: member full replace erased score, bogus field accepted');
  await deleteDoc(doc(A,members+'/'+b));
  await forbidden(B,b);
  await env.withSecurityRulesDisabled(async ctx=>{await setDoc(doc(ctx.firestore(),'rooms/missing/members/'+b),member())});
  console.log('ORPHAN: absent parent + seeded member allows list:',(await list(collection(B,'rooms/missing/students'))).size);
  console.log('DENIED:',denied);
  await setDoc(doc(A,members+'/'+b),member());
  await setDoc(doc(A,row),student('가상A'));
  await setDoc(doc(A,students+'/s'),student('가상B',2));
}
async function ui(){
  const server=await serveDist(undefined,{extraConnectSrc:['http://127.0.0.1:9099','http://'+host]});
  const {browser}=await launchBrowser();
  try{
    // Non-loopback address served entirely from the local build.
    const prod=await browser.newPage();
    await prod.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!=='https://review.invalid')return route.abort();
      const r=await fetch(server.origin+url.pathname);
      await route.fulfill({status:r.status,contentType:r.headers.get('content-type'),body:Buffer.from(await r.arrayBuffer())});
    });
    await prod.goto('https://review.invalid/?emu&as='+encodeURIComponent(c));
    await prod.locator('[data-screen=not-connected]').waitFor();
    assert.equal(await prod.evaluate(()=>typeof window.__collabProbe),'undefined');
    console.log('PROD: not connected, probe absent');
    await prod.close();
    let logged=false;
    const open=async (email,ctx=undefined)=>{
      const p=await (ctx??await browser.newContext()).newPage();
      p.setDefaultTimeout(15000);
      p.on('console',msg=>{if(msg.text().includes('sentinelReview'))logged=true});
      await p.goto(server.origin+'/?emu&as='+encodeURIComponent(email));
      await p.locator('[data-testid=me]').filter({hasText:email}).waitFor();
      return p;
    };
    const cell=(p,f,id='r')=>p.locator('[data-cell="'+id+':'+f+'"]');
    const waitVal=(p,f,val,id='r')=>p.waitForFunction(([f,val,id])=>document.querySelector('[data-cell="'+id+':'+f+'"]')?.value===val,[f,val,id]);
    const put=async(loc,value)=>{await loc.fill(value);await loc.press('Enter')};
    const state=p=>p.locator('[data-save-state]').getAttribute('data-save-state');
    const synced=p=>p.locator('[data-save-state=synced]').waitFor({timeout:45000});
    const [pa,pb]=await Promise.all([open(a),open(b)]);
    await waitVal(pa,'name','가상A');await waitVal(pb,'name','가상A');
    await cell(pb,'note').fill('draftReview');
    console.log('DRAFT: badge',await state(pb),'server empty:',(await read(doc(A,row))).data().note==='');
    await put(cell(pa,'prevClass'),'2');
    await waitVal(pb,'prevClass','2');await pb.waitForTimeout(350);
    console.log('REGROUP: draft kept:',await cell(pb,'note').inputValue()==='draftReview','focused:',await cell(pb,'note').evaluate(el=>el===document.activeElement),'server empty:',(await read(doc(A,row))).data().note==='');
    await cell(pb,'score').fill('8.');
    await put(cell(pa,'prevClass'),'3');
    await waitVal(pb,'prevClass','3');await pb.waitForTimeout(350);
    console.log('PARTIAL: partial decimal kept:',await cell(pb,'score').inputValue()==='8.','focused:',await cell(pb,'score').evaluate(el=>el===document.activeElement));
    await put(cell(pb,'note'),'sentinelReview');
    await waitVal(pa,'note','sentinelReview');await synced(pb);
    console.log('STORAGE: marker on URL/localStorage/sessionStorage:',await pb.evaluate(()=>[location.href,JSON.stringify(localStorage),JSON.stringify(sessionStorage)].map(s=>s.includes('sentinelReview'))));
    await pb.context().setOffline(true);
    await put(cell(pb,'note'),'old');
    await pb.locator('[data-save-state=offline]').waitFor();
    await put(cell(pa,'note'),'new');
    await put(cell(pa,'score'),'78');
    await synced(pa);
    await pb.context().setOffline(false);
    await synced(pb);await pb.waitForTimeout(700);
    const result=(await read(doc(A,row))).data();
    console.log('LATE: old value won:',result.note==='old','other field kept:',result.score===78);
    await pb.context().setOffline(true);
    await put(cell(pb,'note','s'),'editedOffline');
    await deleteDoc(doc(A,students+'/s'));
    await pb.context().setOffline(false);
    await pb.getByText('저장하지 못한 칸이 있습니다').waitFor({timeout:45000});
    await pb.waitForTimeout(600);
    console.log('DELETE: failed write badge',await state(pb),'exists:',(await read(doc(A,students+'/s'))).exists());
    await cell(pb,'name').waitFor();
    await pb.evaluate((c)=>{
      window.audit={wrong:false,cache:false};
      new MutationObserver(()=>{
        if(document.querySelector('[data-testid=me]')?.textContent===c && document.querySelector('[data-cell="r:name"]')?.value==='가상A'){
          window.audit.wrong=true;
          if(!navigator.onLine)window.audit.cache=true;
        }
      }).observe(document.body,{childList:true,subtree:true,characterData:true});
    },c);
    const cd=await pb.context().newCDPSession(pb);
    await cd.send('Network.enable');
    const offline=async v=>cd.send('Network.emulateNetworkConditions',{offline:v,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await pb.getByRole('button',{name:'로그아웃'}).click();
    await pb.locator('[data-screen=signed-out]').waitFor();
    assert.equal(await pb.locator('[data-cell]').count(),0);
    await pb.waitForTimeout(600);
    await offline(true);
    const pc=await open(c,pb.context());
    await pc.locator('[data-screen=forbidden]').waitFor();
    await pb.waitForTimeout(12000);
    console.log('SWITCH: after logout, offline',await pb.evaluate(c=>({...window.audit,external:document.querySelector('[data-testid=me]')?.textContent===c,screen:document.querySelector('[data-screen]')?.dataset.screen,visible:document.querySelector('[data-cell="r:name"]')?.value==='가상A'}),c));
    await offline(false);
    await pb.waitForTimeout(3000);
    console.log('SWITCH: online',await pb.evaluate(()=>document.querySelector('[data-screen]')?.dataset.screen));
    const fresh=await open(b);
    await waitVal(fresh,'name','가상A');
    await put(cell(fresh,'note'),'kept');
    await waitVal(pa,'note','kept');
    await fresh.context().setOffline(true);
    await put(cell(fresh,'note'),'unsent');
    await fresh.locator('[data-save-state=offline]').waitFor();
    const reloadWarn=await fresh.evaluate(()=>{
      const e=new Event('beforeunload',{cancelable:true});
      window.dispatchEvent(e);
      return e.defaultPrevented;
    });
    console.log('CLOSE: unload prevented:',reloadWarn);
    await fresh.context().close();
    const again=await open(b);
    await waitVal(again,'name','가상A');
    console.log('CLOSE: unsent missing:',await cell(again,'note').inputValue()==='kept');
    await deleteDoc(doc(A,members+'/'+b));
    await again.locator('[data-screen=forbidden]').waitFor();
    assert.equal(await again.locator('[data-cell]').count(),0);
    console.log('REVOKE: live cells removed, marker logged:',logged);
  }finally{await browser.close();await server.close()}
}
try{await rules();await ui()}finally{await env.cleanup()}
