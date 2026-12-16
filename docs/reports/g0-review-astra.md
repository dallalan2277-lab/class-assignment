# Gate 0 독립 재검수 · 2/2 · 2026-12-16

**미통과** — 협의회에서 이전 편성표를 ‘실시간’으로 표시하는 두 경로가 남았다. 두 경우 모두 정상 지문을 가진 메시지의 도착 순서만 바꿨다. 아래 첫 검수 기록은 수정 전 이력이다.

| 점검 항목 | 판정 | 직접 확인한 근거 |
|---|---|---|
| 독립 검증기·필수 조건 | 통과 | 14/14. model의 동반 묶음, solver_highs의 1회 배정·정원·분리 부등식과 고정값, solver_lns의 배치·이동 제한 확인 |
| 균형·성적 누락·복수안·불가 판정 | 통과 | 양·음 인원·P·N·등급 별도 계산, 유효 성적만 평균·분산에 사용. 두 엔진의 이전 반별 겹침 제한과 불가능 증명·시간 부족 구분 확인 |
| 엔진 수치와 02·04 | 통과 | 단축 실행 254/254, 145.8초, 종료 0. 1차의 260건과 검사 수는 달랐다. 기존 전체 JSON의 개별 검사 422/422, 300명 JS 첫 유효안 중앙값 9.3ms·점수 중앙값 54.07, HiGHS 245.963. 전체 시간 설정은 재실행하지 않았다. 02의 12·291행은 Node 측정으로 수정됨 |
| 수합·협의회 기존 시험 | 통과 | 61/61, 26.24초. bench.mjs 종료 0, 마지막 사례 교환 200건·필수 위반 차단 3건·참여자 6명 일치. 종전 시간 수치의 동일성은 판정하지 않음 |
| 타 반 평가·낡은 제출·상충 관계·재제출 | 통과 | 버전 검사와 F6~F8 확인. 아래 1차 그룹 재현을 다시 실행하니 분리 유지, 원클릭 불가 |
| 승인·읽기 전용·종료·출력 | 통과 | 승인 전 차단·수정 거부·종료 정리 및 칠판·게시용 허용 필드 시험 통과. 가상 명단 생성기 확인, 작업 폴더에 CSV·엑셀·classpack·DB 자료 파일 0개. 검토 범위에서 실명 자료 발견 없음 |
| 승인 후 늦은 참여 메시지·지문 오류 | 통과 | 기존 재현에서 대기 false, 오류 false·v1 유지, 정상 v2 뒤 늦은 WELCOME에도 v2 유지. I14~I17 통과 |
| 순서 역전·중복 수신과 03·05의 최신 표시 설명 | **실패** | 아래 두 사례. 1차 결함 3의 직접 재현은 통과했지만 최신 표시 조건은 아직 불충분 |
| 01·04·05·06의 나머지 범위 | 통과 | 브라우저 우선·136명(남67/여69)·추가 규칙 유보·기존 초안 없음, D-004 묶음 교환과 후속 설계 구분. 브라우저·학교망·등급 역추론 방지 실증은 남아 있음 |

## 남은 결함과 수정 기준

1. **높음** — `poc/collect-sync/sync_protocol.mjs:310–320,330–343,454–457`. v3 알림을 받은 뒤 늦은 v2 전체 자료가 알려진 최고 버전을 3에서 2로 낮춘다. v2가 실시간으로 바뀌고 3초 뒤에도 재요청이 0회다. 아직 도착하지 않은 변경을 이미 알고 있어도 무시하므로 05의 ‘다음 변경을 모르는 경우’와 다르다. 같은 세션에서 확인한 상위 버전을 보존하고 그 버전에 도달하기 전까지 최신 표시를 막고 재요청을 유지한다. 잘못된 상위 알림을 정정하려면 현재 요청에 대응하는 호스트 답변인지 구분해야 한다.
2. **높음** — `poc/collect-sync/sync_protocol.mjs:304–308,348–349,396–403`. 재접속 직후 이전에 적용한 v2 변경 묶음이 다시 오면 중복으로 버린 뒤에도 마지막 지문만 보고 최신 확인을 끝낸다. 호스트는 요청 버전보다 높은 변경만 묶어 보내므로 이 묶음은 v2 재접속 요청의 정상 응답일 수 없다. I18은 현재 v2에서 v1 또는 지문이 틀린 v2만 검사한다. 요청 당시 버전보다 진전 없는 묶음은 확인 근거에서 제외하고, 같은 버전의 정상 지문 중복 시험을 추가한다. 03과 05 §2.12의 설명도 시험 범위와 맞춘다.

## 재현 명령

아래 1차 기록의 검증기·수합·엔진 단축 명령과 가상 메시지 두 예제를 다시 실행했다. 추가로 `node poc/collect-sync/bench.mjs`와 다음을 프로젝트 루트 PowerShell에서 실행했다.

```powershell
@'
import {ParticipantClient,MSG,assignmentHash} from './poc/collect-sync/sync_protocol.mjs'
let t=0
const a=new ParticipantClient({clientId:'test',send:()=>{},now:()=>t})
a.join('s','test')
const msg=(type,version)=>({sessionId:'s',type,version,view:{assignment:{}},stateHash:assignmentHash(version,{})})
a.receive({...msg(MSG.WELCOME,1),token:'fake'})
const d={...msg(MSG.DELTA,2),baseVersion:1,changes:{assignment:{}}}
a.receive(d)
a.disconnect();a.reconnect()
a.receive({sessionId:'s',type:MSG.DELTA_BATCH,deltas:[d]})
console.log('duplicate',a.version,a.stats.duplicates,a.display().isLive)
a.receive(msg(MSG.HEARTBEAT,3))
console.log('v3 known',a.knownHostVersion,a.version,a.display().isLive)
a.receive(msg(MSG.SNAPSHOT,2))
const n=a.stats.resyncRequests
t=3000;a.tick()
console.log('late v2',a.knownHostVersion,a.version,a.display().isLive,a.stats.resyncRequests-n)
'@ | node --input-type=module
```

실제 출력은 `duplicate 2 1 true`, `v3 known 3 2 false`, `late v2 2 2 true 0`이다. 첫째·셋째 줄 모두 최신 표시는 false여야 한다.

---

# Gate 0 1차 독립 검수 결과

2026-12-16 · g0-review-astra · 1/2회 · **불합격**

기존 시험은 통과했지만 추가 시험에서 필수 조건이 누락되고 협의회 화면이 과거 상태로 돌아갔다. 합성 자료만 사용했다. 수정 후 아래 사례를 자동 시험에 추가해 재검수해야 한다.

## 항목별 판정

| 항목 | 판정 | 직접 확인한 근거 |
|---|---|---|
| 독립 검증기 | 통과 | 14/14, 종료 코드 0. validator.mjs가 엔진을 불러오지 않고 배정·정원·성비·관계·고정을 재계산 |
| 엔진 | 통과 | 빠른 설정 재실행 260/260, 146.2초, 종료 코드 0. 기존 전체 결과 개별 검사 422/422 확인. 548.2초 전체 설정은 다시 돌리지 않음 |
| 필수 조건과 균형 | 통과 | model.mjs의 hardOk, solver_highs.mjs의 이진 변수·정원·고정·분리 식, 동반 묶음 확인. 양·음 인원, P, N, ±1~3 별도. 누락은 별도 집계하고 validator.mjs:149에서 유효 인원으로 나눔. 목적식은 표준점수 편차 합을 사용 |
| 불가능·시간 부족·동형 후보 | 통과 | 사전 점검과 솔버 증명, 시간 부족 UNKNOWN 구분. JS와 HiGHS 모두 이전 각 반과 모든 새 반의 겹침을 제한하고 benchmark.mjs:121에서 동형 후보 재검사 |
| 수합 기본 동작 | 통과 | 수합·협의회 전체 53/53, 종료 코드 0. 타 반 평가, 명단·기준·제출 버전, 미검토, 중복 및 반대 요청, 재제출 후 기존안 보존과 최신성 표시 확인 |
| 복합 충돌 해소 | 실패 | 아래 1번 |
| 호스트 권한과 종료 | 조건부 통과 | 승인된 연결과 토큰 확인, 참여자 명령 거절, 종료 통지를 받은 기기 정리 확인. 오프라인 기기 즉시 삭제는 미보장 |
| 유실·역전·중복·재접속 | 실패 | 변경분 복구 시험 I10~I12 등 통과. 제어 메시지 역전과 복구 대기 화면은 2~3번 실패 |
| 개인정보 | 검수 범위 통과 | projections.mjs:91–117 및 J 시험에서 전자칠판은 집계·선택한 이름, 게시용은 새 반·번호·이름만. 자료 생성 코드와 파일 목록에서 실학생 자료 발견 0건. 참여 교사 집계 역추론과 제출자 인증 한계는 별도 잔여 위험 |
| 01·04·05·06과 교사 결정 | 설계 일치 | 설치 없는 정적 웹, 136명 남67·여69, 추가 규칙 보류, 기존 초안 없음, 묶음 교환, 파일 수합과 현장 시험 후 기기 연결. 05 §2.14의 D1~11은 통합 전 차이로 명시됨. 어댑터·묶음 교환·학교망은 실행 검증 전 |
| 02·03 수치 | 표현 수정 필요 | 저장된 300명 첫 후보 3회 중앙값 JS 54.070, HiGHS 245.963, JS 첫 유효안 9.3ms 확인. 03 재실행 300명 첫 화면 35,889바이트, 변경분 779바이트 일치. 일괄 수합 1.739초로 기존 약 1.46초와 차이 있음. 동시 실행 환경의 시간 차이만으로 오류 판정하지 않음 |

## 결함과 수정 기준

1. [높음] poc/collect-sync/collector.mjs:239–285에서 한 분리 그룹에 대한 상반된 두 해소 결정을 모두 승인해 유지하기로 한 필수 조건까지 제외하고 편성을 허용합니다. 그룹 전체의 결정 일관성을 검증하고 충돌 시 편성과 스냅샷 생성을 차단하세요.

2. [높음] poc/collect-sync/sync_protocol.mjs:266–293에서 뒤늦은 WELCOME이 v2를 v1로 되돌리고 JOIN_PENDING이 승인 상태를 덮어씁니다. 참여 단계와 버전을 확인해 중복·역전된 응답을 무시하세요.

3. [높음] poc/collect-sync/sync_protocol.mjs:286–316,343–348에서 재접속 응답 전과 지문 불일치 때도 isLive가 참입니다. 검증 전까지 최신 표시와 저장을 보류하고 불일치 시 재동기화하세요. docs/gate0/05_architecture_and_ux_spec.md의 상태표에도 반영하세요.

4. [중간] docs/gate0/02_engine_benchmark.md:12가 Node 측정으로 브라우저 성능까지 실측했다고 표현합니다. 23행과 같이 Node 결과로 한정하고 브라우저 성능은 미측정으로 구분하세요.

## 재현 명령

프로젝트 루트 PowerShell에서 실행한다. 기존 결과 파일을 덮어쓰지 않도록 엔진 시험 프로세스에서만 파일 쓰기를 가로챘다.

```powershell
node poc/synthetic/validator.test.mjs
node --test poc/collect-sync/poc.test.mjs
node poc/collect-sync/bench.mjs
node -e "const r=require('./poc/engine/benchmark_results.json');console.log(r.checks.filter(x=>x.pass).length,r.checks.length,r.main.filter(x=>x.scenario.startsWith('stress')).map(x=>[x.engine,x.candidates[0]?.objective,x.timings.firstFeasibleMs]))"
$env:BENCH_QUICK='1'
node -e "require('node:fs').writeFileSync=(p,s)=>{if(p.endsWith('.json'))console.log(JSON.parse(s).summary)};import('./poc/engine/benchmark.mjs')" | Select-Object -Last 8
$LASTEXITCODE
```

### 1. 분리 그룹 ABC, 동반 AB와 AC

AB는 그룹 분리를 유지하고 AC는 동반을 유지한다. 두 결정이 모두 성공하고 자동 편성 가능 값은 true였다. 그룹 전체와 AB 동반이 제외되어 AB 분리도 사라졌다. 그룹 전체를 제외하는 결정의 영향을 보여 주고 앞선 결정과 충돌하면 다시 확인해야 한다.

```powershell
@'
import * as c from './poc/collect-sync/collector.mjs'
import {makeProject,teacherFillsAll} from './poc/collect-sync/fixtures.mjs'
const p=makeProject({total:136,male:67,currentClassCount:5,targetClassCount:5,seed:7}), h=new c.Collector(p)
const d=c.buildAllClassPackages(p).map((x,i)=>teacherFillsAll(c.createDraftSubmission(x),700+i))
for(const [i,relationType,ids] of [[0,'separate_group',[1,2,3]],[1,'must_together',[1,2]],[2,'must_together',[1,3]]]) c.addRelation(d[i],{relationType,studentIds:ids.map(n=>'stu-000'+n)})
for(const x of d){c.markSubmitted(x); if(!h.ingest(x).accepted) throw Error()}
for(const [i,x] of h.merge().conflicts.entries()) console.log(h.resolveConflict(x.conflictKey,{keepRelationKeys:x.relationKeys.filter(k=>k.startsWith(i?'must':'separate')),resolvedBy:'test'}))
console.log(h.dashboard().readyForOneClick,h.merge().relations.map(x=>[x.relationType,x.status]))
'@ | node --input-type=module
```

### 2~3. 참여자 수신 순서와 최신 표시

합성 메시지를 수신 함수에 직접 전달했다. waiting true, bad true 2 1, old 1, late pending 순으로 확인했다. stateHash 덮어쓰기를 빼고 정상 v2로 반복해도 v1로 돌아갔다. 실제 네트워크 침입 시험은 수행하지 않았다.

```powershell
@'
import {ParticipantClient,MSG,assignmentHash} from './poc/collect-sync/sync_protocol.mjs'
const a=new ParticipantClient({clientId:'test',send:()=>{}})
a.join('s','test')
const snap=(version)=>({sessionId:'s',version,view:{assignment:{}},stateHash:assignmentHash(version,{})})
a.receive({...snap(1),type:MSG.WELCOME,token:'fake'})
a.disconnect();a.reconnect();console.log('waiting',a.display().isLive)
a.receive({...snap(2),type:MSG.SNAPSHOT,stateHash:'bad'})
console.log('bad',a.display().isLive,a.version,a.stats.hashMismatches)
a.receive({...snap(1),type:MSG.WELCOME,token:'fake'})
console.log('old',a.version)
a.receive({type:MSG.JOIN_PENDING,sessionId:'s'})
console.log('late',a.status)
'@ | node --input-type=module
```
