import * as c from 'file:///C:/Users/USER/projects/class-assignment/poc/collect-sync/collector.mjs'
import {makeProject,teacherFillsAll} from 'file:///C:/Users/USER/projects/class-assignment/poc/collect-sync/fixtures.mjs'
const p=makeProject({total:136,male:67,currentClassCount:5,targetClassCount:5,seed:7}), h=new c.Collector(p)
const d=c.buildAllClassPackages(p).map((x,i)=>teacherFillsAll(c.createDraftSubmission(x),700+i))
for(const [i,relationType,ids] of [[0,'separate_group',[1,2,3]],[1,'must_together',[1,2]],[2,'must_together',[1,3]]]) c.addRelation(d[i],{relationType,studentIds:ids.map(n=>'stu-000'+n)})
for(const x of d){c.markSubmitted(x); if(!h.ingest(x).accepted) throw Error()}
for(const [i,x] of h.merge().conflicts.entries()) console.log(h.resolveConflict(x.conflictKey,{keepRelationKeys:x.relationKeys.filter(k=>k.startsWith(i?'must':'separate')),resolvedBy:'test'}))
console.log(h.dashboard().readyForOneClick,h.merge().relations.map(x=>[x.relationType,x.status]))
