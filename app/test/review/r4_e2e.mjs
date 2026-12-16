// 기존 시험의 출력물만 R4 빌드 폴더 안에 분리한다. 네트워크는 로컬만 허용.
import path from 'node:path';
import {chromium} from 'playwright-core';
process.env.E2E_DIST = 'test/e2e/.out/dist-r4';
const out = path.resolve('test/e2e/.out'), join = path.join;
path.join = (...args) => {
  const result = join(...args);
  return (result === out || result === join(out, 'repair')) ?
    join(out, 'dist-r4', 'evidence', path.relative(out, result)) : result;
};
const launch = chromium.launch.bind(chromium);
chromium.launch = async opts => {
  const browser = await launch({...opts,headless:true,args:[...opts.args,'--disable-background-networking']});
  const create = browser.newContext.bind(browser);
  browser.newContext = async options => {
    const c = await create(options);
    await c.route('**/*',r=> /^http:\/\/127\.0\.0\.1:\d+\//.test(r.request().url())?r.continue():r.abort());
    await audit(c);
    return c;
  };
  return browser;
};
import {compareToBase} from '../../src/core/validator/repairCheck.mjs';
let checked=0,bad=0;
async function audit(context){
  await context.exposeBinding('r4check',(_,m,r,rows,students,summary,heading)=>{
    const b=compareToBase(m.instance,m.baseAssignment,r.assignment,m.criteria);
    const label=id=>m.instance.classes.find(c=>c.classId===id).name;
    const want=b.perClass.map(({classId,before,after})=>[label(classId),...['size','M','F','acadMean',-3,-2,-1,0,1,2,3].map(k=>{
      const get=x=>typeof k==='number'?x.grade[k]:x[k];
      const fmt=x=>k==='acadMean'?(x?.toFixed(1)??'—'):String(x);
      return get(before)===get(after)?fmt(get(before)):fmt(get(before))+' → '+fmt(get(after));
    })]);
    const mismatch=want.filter((row,i)=>JSON.stringify(row)!==JSON.stringify(rows[i])).length;
    const missed=b.movedStudents.filter(s=>!students.some(t=>t[0]===m.instance.students.find(x=>x.studentId===s.studentId).name && t[2]===label(s.fromClassId) && t[3]===label(s.toClassId))).length;
    const counts=summary.includes('전체 '+b.total+'명 중 '+b.kept+'명은 기초 배정 그대로, '+b.moved+'명을 바꿨습니다(유지 '+(Math.round(b.keptRatio*1000)/10).toFixed(1)+'%)');
    console.log('R4 DOM rounded unchanged cells',want.flat().filter(x=>x.includes(' → ')&&x.split(' → ')[0]===x.split(' → ')[1]).length);
    if(mismatch||!counts)console.log('R4 DOM debug',summary.match(/전체\s*\d+명 중[^\n]+/)?.[0],JSON.stringify(want.map((row,i)=>row.map((v,j)=>v===rows[i]?.[j]?null:[v,rows[i]?.[j]]).filter(Boolean))));
    checked++;if(mismatch||missed||!counts||students.length!==b.moved)bad++;
    console.log('R4 DOM',b.total,b.moved,'rowsMismatch',mismatch,'missing',missed,'totals',counts,'hard',r.stages?.hard?.movedCount,'onlyHardClaim',heading.includes('꼭 고쳐야 할 문제만'));
  });
  await context.addInitScript(()=>{
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(m,...a){
      if(m.type==='RUN_REPAIR'){
        const ready=({data})=>{
          if(data.type!=='RESULT'||data.requestId!==m.requestId)return;
          this.removeEventListener('message',ready,true);
          if(!data.result.assignment)return;
          const inspect=()=>{
            const panel=document.querySelector('[data-tour="s4-repair-class-table"]');
            if(!panel)return;
            observer.disconnect();
            const rows=t=>[...(t?.querySelectorAll('tbody tr')??[])].map(r=>[...r.cells].map(c=>c.textContent.replace(' (달라짐)','').trim()));
            const tables=panel.querySelectorAll('table');
            window.r4check(m,data.result,rows(tables[0]),rows(tables[1]),document.querySelector('[data-tour="s4-repair-summary"]').innerText,document.body.innerText);
          };
          const observer=new MutationObserver(inspect);
          observer.observe(document,{childList:true,subtree:true});
          inspect();
        };
        this.addEventListener('message',ready,true);
      }
      return post.call(this,m,...a);
    };
  });
}
process.on('exit',()=>{console.log('R4 DOM checked',checked,'failed',bad);if(bad)process.exitCode=1;});
