# Gate 2A R3 재검수 — 보정 엔진·독립 비교 검증기 (새 정의 기준)

- 검수자: Claude Opus 5.5 (R3, 읽기 전용). 2026-12-16, 이 PC(Windows, Node v26.13.0)
- 기준: `docs/gate2a/00_design_dual_mode.md` [개정 1]·[개정 2], `docs/ORCHESTRATION.md` D-015~D-017
- 대상: `app/src/core/engine/repair/{index,model,search,highs,diagnosis}.mjs`, `app/src/core/validator/repairCheck.mjs`, `app/src/worker/engine.worker.mjs`(RUN_REPAIR), `app/test/unit/repair_engine.test.mjs`
- 소스·기존 시험·`r1_*`·`r2_*`는 고치지 않았다. 새로 만든 것은 `app/test/review/r3_*.mjs`와 이 보고서뿐이다. 합성 자료만 썼고 외부 요청·창 띄우기·커밋은 없다. 다른 워커가 같은 폴더에서 화면 쪽을 고치는 중이라 시간 수치는 부하가 섞인 값이다(이동 수·상태는 결정적).
- 모든 명령은 `app` 폴더에서 실행한다.

## 0. 새 정의로 고친 독립 계산 (`test/review/r3_lib.mjs`)

R1의 `r1_lib.mjs`를 복사해 아래만 바꿨다. 엔진·검증기 코드는 가져오지 않는다.

| 정의 | R1(옛) | R3(새) |
|---|---|---|
| 남녀 수 허용 폭 (D-016) | `genderTolerance` 그대로 | `max(genderTolerance, sizeTolerance)` |
| 성적 변화량 (개정 2) | 반별 석차 합의 차이 | 반마다 `\|새 성적 합 − 기초 평균 × 새 유효 인원\|`, 기초 평균이 없던 반은 0 |
| 지도 부담 집중 (D-017) | floor~ceil 밖이면 많든 적든 | 많은 반만: −3은 `n·t − T·s ≥ n`, 음수 등급은 `≥ 2n` (정수 계산) |
| 평균 제한 해제 (개정 1) | `academicTolerance` 생략 = 해제처럼 취급 | `limitAcademic:false`일 때만 해제, `null`은 자동값 |
| 정원 (개정 1) | 기초 ±0~1 | 대부분 기초 ±2(가끔 ±0·±1, 정원을 어기는 기초도 섞음) |
| 생성기 | 인원 허용 폭 0·1 | 인원 허용 폭 0·1·2, 12%는 `limitAcademic:false`, 20%는 `higher_better` |

## 1. 결함

### 중요 1. HiGHS 동률 단계가 시작 해(warm start)를 받으면 "최적"이라 하면서 시작 해를 그대로 돌려주는 경우가 있고, 엔진이 이를 확인하지 않아 `tieBreakProven:true`를 거짓으로 단다
- 재현:
  - `node test/review/r3_tiewarm.mjs 1 600` → `falseTie 2` (seed 43, 79), 맨 끝 줄 `seed 234: 이동 수 단계 답 created 1 → 동률 단계 뒤 created 1 tieBreakProven true / 실제 최소 created 0`
  - `node test/review/r3_tiewarm.mjs 1001 120 17 2` → `falseTie 2` (seed 1005: 새 문제 수는 맞지만 변화량 4 / 실제 최소 2, seed 1099: 새 문제 1 / 실제 0)
  - `node test/review/r3_exhaustive.mjs 1 1500` 의 `fail` 2줄(234, 513), `... 3001 300 15 3` 의 3153, `... 1001 150 17 2` 의 1099: 모두 `optimize()`(엔진이 쓰는 HiGHS 경로)를 시작 해 없이 불렀을 때다.
- 기대: `optimize()`가 `tieBreakProven:true`를 돌려주면 같은 이동 수의 해 가운데 새 문제 수가 가장 적고, 그중 변화량이 가장 작은 해여야 한다(설계 4.2 ②③, 개정 2 "동률 단계를 다 못 돌았으면 `tieBreakProven:false`").
- 실제: 시작 해를 준 `issues`(또는 `drift`) 단계에서 HiGHS가 상태 `optimal`, 목적값 0을 보고하면서 `getSolution().colValue`로는 시작 해(새 문제 1건)를 그대로 돌려준다. 같은 모형 글자를 시작 해 없이 풀면 새 문제 0건 해가 나온다(원인 확인은 `r3_tiewarm.mjs` 끝 줄, 직접 풀이 확인은 같은 방식으로 seed 234에서 `warm false → obj 0, x 0010021122(created 0)`, `warm true → obj 0, x 0010021221(created 1, p2=1)`). `highs.mjs`의 `solve()`는 이동 수 단계에서만 `getObjectiveValue()`와 돌려받은 해를 대조하고(`phase !== 'moves' || ...`), `issues`·`drift` 단계는 상태만 보고 `optimal:true`로 받아들인다. 그래서 `optimize()`가 `tieBreakProven:true`를 낸다. 최소인 시작 해보다 나쁜 시작 해 167건 중 4건(2.4%)에서 일어났다.
- 엔진 전체(`runRepair`)에서의 영향: 소규모(14묶음 이하)는 JS 전수 탐색 답이 함께 비교되어 결과가 늘 맞았다(`r3_exhaustive` 2,830건에서 `runRepair` 거짓 동률 증명 0건). 14묶음을 넘으면 JS 탐색이 끝나지 않으므로 HiGHS 동률 단계 답이 그대로 쓰인다. JS가 750ms 안에 첫 답을 못 찾으면 위 재현과 똑같이 시작 해 없이 `optimize()`가 불린다. 학년 규모 12개 자료(`r3_hard.mjs`, HiGHS 풀이 54회)에서는 불일치가 0건이었다. 그래서 실제 화면에서 일어날 수 있는 거짓 표시이지만, 이번 자료에서 엔진 전체로 재현한 사례는 없다. 이동 수 증명(`proven`)은 이동 수 단계의 대조 덕분에 영향을 받지 않는다.
- 결과: 교사 화면은 `tieBreakProven === false`일 때만 "같은 인원을 옮기는 여러 방법 가운데 가장 좋은 것인지는 시간 안에 다 비교하지 못했습니다"를 붙인다(`teacherText.mjs:361`). 거짓 `true`이면 이 안내가 빠지고, 새 권장 충돌·지도 부담이 하나 더 생기는(또는 성적·남녀 변화가 더 큰) 안이 "다 비교한 결과"처럼 보인다.
- 고칠 방향: (1) `solve()`가 모든 단계에서 돌려받은 해로 목적값을 다시 계산해(`issues`: 새 문제 수 − forced, `drift`: `drift()`) `getObjectiveValue()`와 다르면 `optimal:false`로 본다. (2) 다르면 시작 해 없이 한 번 더 풀거나, 동률 단계에는 시작 해를 넘기지 않는다(시작 해는 이미 `row(moves,'=',best.moved)`·`issues <= best.created` 로 상한이 걸려 있어 꼭 필요하지 않다). (3) 위 seed 234 자료(10명·3반)를 단위 시험으로 고정한다 — `optimize(highs, m, limits, null, …)`의 결과가 새 문제 0건이어야 한다.

### 경미 1. `docs/gate2a/01_repair_engine.md`의 예시 문장과 실측 표가 D-017 이후 값과 다르다
- 재현: `node test/bench/repair_bench.mjs`
- 기대: 문서의 "136명·6반·위반 3건 … 추가 교환까지 반영한 결과는 7명"과 표(136·6·3 → 최종 7, 136·6·5 → 최종 9)가 지금 엔진 결과와 같다.
- 실제: 지금은 136·6·3 → 최종 3명, 136·6·5 → 최종 5명이다(지도 부담을 많은 반만 세게 되어 2단계가 옮기지 않음). 300·10 두 줄(5·7명)과 136·5 두 줄은 같다. 시간 열도 다르다(136·6 JS 단독 309·293ms → 14·15ms).
- 고칠 방향: 문서의 예시 문장과 실측 표를 지금 벤치 결과로 다시 적는다(교사에게 보여 줄 문장의 예시라 숫자가 어긋나면 혼란을 준다).

## 2. 확인했고 문제가 없던 것

| # | 항목 | 무엇을 어떻게 돌렸나 | 결과 |
|---|---|---|---|
| 1 | 소규모 전수 대조(14묶음 이하) | `node test/review/r3_exhaustive.mjs 1 1500`, `... 5001 300 12 3`, `... 6001 300 11 2`. 10~12명·2~3반, 정원 대부분 기초 ±2, 인원 허용 0~2, 남녀 0~2, 평균 허용 0~100·자동값·해제, 성적 누락·미사용·`higher_better`, 고정·필수 분리(3인 묶음 포함)·필수 동반(기초에서 갈라진 묶음 포함)·필수 성비·정원 위반 기초·제외 학생. `runRepair` JS 단독·HiGHS 양쪽과 내부 `search()`·`optimize()` 직접 호출을 독립 전수(`r3_lib.mjs`)와 대조 | 2,100건(REPAIRED 1,300, NO_CHANGE_NEEDED 131, BLOCKED_BY_CRITERIA 516, INFEASIBLE 153): `runRepair` 상태·이동 수·`lowerBound`·배정 유효성·사전식 동률(새 문제 수 → 변화량) 모두 일치, 미증명 0. 자동 평균 허용 폭·실제 남녀 폭·`limitAcademic` 해석 일치 2,100/2,100. 비교 검증기 `drift`·`academicDrift`가 독립 정의와 일치. 내부 `optimize()` 직접 호출 2건만 중요 1 |
| 1 | 소규모 전수 대조(14묶음 초과) | `... 1001 150 17 2`, `... 2001 80 15 3`, `... 3001 300 15 3`, `... 4001 200 18 2` | 730건(REPAIRED 570, NO_CHANGE_NEEDED 45, BLOCKED 91, INFEASIBLE 24): HiGHS 사용은 상태·이동 수·증명·동률 모두 일치. JS 단독은 4건이 증명 없이 끝났고 그중 1건(3271)은 9명(실제 최소 7명), 1건(3064)은 같은 이동 수에서 변화량이 더 큼 — 모두 `proven:false`·`tieBreakProven:false`로 정직하게 표시. 내부 `optimize()` 직접 호출 2건만 중요 1 |
| 2 | 거짓 증명·거짓 불가능 | 위 2,830건 + `r3_hard.mjs` 12개 자료 × (기본 10초, 30초, JS 단독 10초) + `r3_softtime.mjs` 4개 자료 × 300ms~10초 6단계 | 더 적은 해가 있는데 `proven:true` 0건, 해가 있는데 INFEASIBLE/BLOCKED 0건, 해가 없는데 REPAIRED 0건, `UNKNOWN`에 증명 0건. 짧은 제한의 증명 이동 수는 30초 값과 모두 같음 |
| 2 | 가정 계산(`whatIf`) | `r3_exhaustive.mjs`가 BLOCKED마다 `whatIf` 항목을 그 기준을 넣은 독립 전수로 다시 계산 | 1,913개 항목 모두 상태와 이동 수(최소)가 일치. 인원 +1 가정이 남녀 폭도 함께 넓혀 계산됨(D-016). 성적 허용 폭 0이면 자동값으로 넓혀 보고, 자동값도 0이면 그 항목이 없음(`r3_edges` `R3.whatIf tol0`·`autoZero`). 해제 항목은 `{ limitAcademic:false }` |
| 2 | `tieBreakProven`·`TIME_LIMIT`·`partial` 정직성 | `r3_softtime.mjs`, `r3_hard.mjs`, `r3_edges.mjs`(`R3.short`), `r3_diagnosis.mjs` | 300명 자료에서 1단계 뒤 시간이 모자라면 `soft.skipped`에 `{code:'TIME_LIMIT'}`(300ms~6초 모든 단계), 10초에서 한도를 다 쓰면 `BUDGET`. 2단계가 굶었는데 이유가 빠진 경우 0. 300명 기본 10초 4건 중 3건은 동률 단계를 다 못 돌아 `tieBreakProven:false`(정직). 이 경로에서 거짓 `true`는 엔진 전체로는 재현 0(중요 1 참조) |
| 3 | 2단계 규칙 | `node test/review/r3_soft.mjs 1 600`: 한도 1~4, 두 토글 무작위, −3·음수 학생을 한 반에 몰아 둔 자료 414회(추가 이동 114회) | 한도 초과 0, 문제 수가 줄지 않는 이동 0, 새 문제를 만든 이동 0, 꺼 둔 종류만 푼 이동 0, `soft.movedCount`·`resolvedCount` 불일치 0, 한도 안에 더 풀 수 있는데 멈춤 0(전수) |
| 3 | 지도 부담 판정(D-017) 세 곳 일치 | 같은 스크립트: 8~30명·2~6반, 반 인원 제각각, 제외 학생 포함, 무작위 배정 8,000개에서 엔진 `problems()`·검증기 `diagnoseBase().burden`·독립 계산(많은 반만) | 8,000/8,000 일치. HiGHS 모형의 부담 행도 `n·t − T·s ≤ k·n − 1 + n²·b` 한쪽만(코드 읽기) |
| 4 | `compareToBase` | `node test/review/r3_compare.mjs 1 2000`: 8~24명·2~5반 기초에 이동·맞교환·순환·연쇄를 1~5개 겹쳐 적용(묶음 2,928개: 맞교환 1,276, 연쇄 934, 이동 495, 순환 223) | 예외 0, 이동 수·묶음이 모든 이동을 정확히 한 번 덮음·필수/권장/지도 부담(새 정의)의 생김·풀림 목록·근거가 최종에서 실제로 풀린 것·그 묶음만 적용해도 풀림·최종 해소가 모두 근거에 실림·묶음 종류·역할·결정성 위반 0. 근거에 등급·성적·석차·메모 없음. 일부 누락·모르는 반·목록형·`null` 배정·기준 생략에도 예외 없음. `limitAcademic:false`면 평균 이탈을 기준 위반으로 세지 않음(`R3.compare limitAcademic {on:false, off:true}`) |
| 4 | 성적 변화량(개정 2) | `node test/review/r3_tiebreak.mjs` | 허용 폭 20·1·해제 모두, JS·HiGHS 모두 S1(60)↔S5(62)를 고름(R1 중요 5 해소). `academicDrift` 4 = 손 계산 2+2 |
| 5 | 불가능 진단(`diagnosis.mjs`) | `node test/review/r3_diagnosis.mjs 1 3000`(10~12명·2~3반), `... 8001 800 17 2`, `... 9001 200 15 3`. INFEASIBLE마다 `conflicts`의 조건만 남긴 자료(나머지 관계·고정·성비 제거, 목록에 없는 반은 정원 0~n)를 독립 전수로 풀고, `partial:false`이면 하나씩 뺀 자료가 모두 가능한지 확인 | 소규모 244건×2방식 = 488회 모두 `partial:false`이고 "그 조건만으로 불가능 + 하나 빼면 가능"(최소 묶음) 488/488. 묶음 크기 2~6. 17명·2반 22건×2: `partial:false` 22회는 최소 묶음, `partial:true` 22회(JS 단독, 14묶음 초과라 좁히지 못함을 정직하게 표시)도 그 조건만으로 불가능함은 성립. 15명·3반은 표 아래. 기초 배정 위반은 `baseViolations`에만 있고 `conflicts`에 섞이지 않음, 진단 문장에 등급·성적 없음, `teacherDecisions` 수 = 원인 수 |
| 6 | 학급 번호 대칭 | `grep`(repair/·repairCheck에 `interchangeableClasses`·`symmetry`·`canonicalPartition`·`partitionDistance` 없음), `r3_edges.mjs` | 두 반 전원이 상대 반에 고정 → JS·HiGHS 모두 4명 이동. 번호만 돌린 150건(JS) 같음, 번호를 돌리고 학급 순서까지 뒤집은 200자료×2방식 = 400건에서 상태·이동 수·새 문제 수·변화량 모두 같음 |
| 7 | 기준 해석 | `r3_edges.mjs` `R3.D016`·`R3.criteria` | `{size 1, gender 0}` → 적용 남녀 폭 1(요청값 0은 `requested`에 남음). `null` → 자동값 0.06, `limitAcademic:false`만 해제. `Infinity`·음수·문자열·`NaN` → 기본값 + `invalid`에 기록. 인원 ±1 적용(`8b.applied size1 gender0`)이 1명 이동으로 풀림 |
| 7 | 경계·예외 | `node test/review/r3_edges.mjs` | 0명·1명 → NO_CHANGE_NEEDED, 제외 학생이 기초에 있음·모르는 반 → NOT_READY, 묶음이 정원보다 큼 → INFEASIBLE, 제한 0ms → UNKNOWN(증명 없음), 1ms → 찾은 답에 증명 없음, 취소(시작 전·도중) → UNKNOWN/CANCELLED, Worker 도중 취소 → CANCELLED, 입력 불변. R1 지적 8a(해제)·8b(인원 가정)·8c(원인 좁히기) 모두 해소 |
| 7 | Worker | `node test/review/r3_worker.mjs`, 코드 읽기 | 결과 뒤 늦게 온 취소가 다음 같은 번호 요청을 취소하지 않음(`RESULT,RESULT`, R1 경미 1 해소). 시작 전 취소는 RUN_REPAIR에 넘어가지 않음 |
| 8 | 필수 시나리오 1~8 단위 시험 | `test/unit/repair_engine.test.mjs` 읽기 + `node --test test/unit/repair_engine.test.mjs` | 아래 대조표. 26/26 통과 |
| 9 | 학년 규모 시간 | `node test/bench/repair_bench.mjs`, `node test/review/r3_hard.mjs` | 벤치 6행 모두 REPAIRED·증명·검증 통과, 105~762ms(경미 1의 문서 수치 차이 말고는 정상). 어려운 자료 12개: 136명(5·6반, 위반 10·15)은 기본 10초에서 0.7~2.3초, 모두 REPAIRED·이동 수 증명·동률 증명. 300명·10반: 기본 10초에서 4.1~9.2초, 모두 REPAIRED·이동 수 증명(13·13·17·17명), 동률 증명은 1/4(나머지는 `false`로 정직). JS 단독 10초도 12개 모두 REPAIRED(증명 없음, 1단계 12~17명, 증명값보다 0~2명 많음) — R1 중요 4 해소 |

### 필수 시나리오 1~8 대조표 (`app/test/unit/repair_engine.test.mjs`)

| # | 설계 6절 시나리오 | 고정한 시험(줄) | 무엇을 단언하나 | 판단 |
|---|---|---|---|---|
| 1 | 문제 없는 기초 → 0명 | `1. 문제 없는 원본과 점수만 좋아지는 교환은 그대로 둔다`(14) | NO_CHANGE_NEEDED, 배정 동일, 이동 0, 유지율 1, 검증 통과 | 고정됨 |
| 2 | 필수 분리 → 최소 맞교환 | `2. 같은 반 필수 분리는 1:1로…`(25) | REPAIRED, 2명(최소), `swap`, 근거 `MUST_SEPARATE_RESOLVED`, 당사자/상대 역할, 입력 불변 | 고정됨(`proven`을 직접 단언하지는 않고 `method:'highs'`로 대신함) |
| 3 | 교환 뒤 새 위반을 찾음 | `3. 직접 교환에서 새 필수 위반과 기준 이탈을 구분한다`(40) | `hard.created`·`resolved`의 관계 ID, 단순 이동의 기준 이탈 4건 | 고정됨 |
| 4 | 순환 교환 | `4. 맞교환으로 풀리지 않는 세 반의 순환 교환`(52) | JS·HiGHS 모두 3명, `cycle`, 근거 3, 증명 | 고정됨 |
| 5 | 석차 차이 큰 학생을 불필요하게 바꾸지 않음 | `5. 동수 교환은 석차 변화가 가장 작은 상대를…`(65), `성적 누락과 1등의 교환보다 60등과 62등의 교환을…`(418) | 가까운 석차 상대 선택, 누락↔1등 반례에서 60↔62 | 고정됨 |
| 6 | 필수 동반이 갈라지지 않음 | `6. 갈라진 필수 동반 묶음의…`(78) | 묶음이 한 반, 이동 2·4명, 근거 `MUST_TOGETHER_RESOLVED` | 고정됨 |
| 7 | 작은 개선을 위해 크게 옮기지 않음 | `7. 추가 한도·토글을…`(92), `7. 지도 부담 경고만 완화하며…`(108), `1.`(14)의 "점수만 좋아지는 교환" | 한도 0·1·토글 끔 → 0명, 한도 2 → 2명·1건 해소, 새 충돌 없음, D-017 많은 쪽만, 근거에 등급 없음 | 고정됨 |
| 8 | INFEASIBLE / BLOCKED / UNKNOWN 구분 | `8. 필수 조건 불가능, 기준에 막힘, 시간 초과를…`(120), `8. 성적 기준만 해제하는 가정과 미입력 진단`(144), 원인 좁히기(381·401) | 세 상태와 NOT_READY, 원인 관계·학급, 가정 4항목, 0ms → UNKNOWN·증명 없음 | 고정됨. 단 중요 1(HiGHS 동률 거짓 증명)을 막는 시험은 없음 |

### 진단 추가 결과(14묶음 안팎)
- `node test/review/r3_diagnosis.mjs 9001 200 15 3`: INFEASIBLE 12건×2방식 = 24회. `partial:false` 16회는 모두 최소 묶음(그 조건만으로 불가능 + 하나 빼면 가능), `partial:true` 8회(JS 단독, 14묶음 초과)도 그 조건만으로 불가능함은 성립. 묶음 크기 2~3. 오류 0.
- 참고: 전체 단위 시험 `node --test test/unit/` 355/355 통과(다른 워커의 화면 작업이 섞인 작업 폴더 상태 그대로).

판정: 수정 필요(치명 0, 중요 1, 경미 1)
