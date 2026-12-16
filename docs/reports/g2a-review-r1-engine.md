# Gate 2A R1 검수 — 보정 엔진·독립 비교 검증기

- 검수자: Claude Opus 5.5 (R1, 읽기 전용 검수). 2026-12-16, 이 PC(Windows, Node v26.13.0)
- 대상(검수 동안 바뀌지 않았음을 줄 수로 확인): `app/src/core/engine/repair/{index,model,search,highs}.mjs`, `app/src/core/validator/repairCheck.mjs`, `app/src/worker/engine.worker.mjs`(RUN_REPAIR), `app/test/unit/repair_engine.test.mjs`
- 소스·기존 시험은 고치지 않았다. 새로 만든 것은 `app/test/review/r1_*.mjs`와 이 보고서뿐이다. 모든 자료는 합성 자료다. 외부 요청 없음, 창을 띄우는 실행 없음. 커밋·푸시 안 함.
- 모든 명령은 `app` 폴더에서 실행한다.

## 1. 결함

### 중요 1. `limitAcademic`(설계 개정 1)을 읽지 않음. 가정 계산이 아직 `{ academicTolerance: null }`을 냄 — 총괄 발견 (가)를 확인·보완
- 재현: `node test/review/r1_edges.mjs` 의 `8a.*` 줄
- 기대: `resolveCriteria(instance, { limitAcademic:false })`는 반 평균 제한을 두지 않는다. 그래서 평균 제한만 풀면 되는 자료는 `REPAIRED`가 된다. `whatIf`의 해제 항목은 `{ limitAcademic:false }`이다.
- 실제: `limitAcademic:false`를 넣어도 `academicTolerance`는 자동값 0.06 그대로다(`8a.resolve limitAcademic:false → 0.06`). 평균 제한만 풀면 되는 자료(`8a.onlyRelease`)가 `BLOCKED_BY_CRITERIA`로 나온다. `whatIf`는 `{"academicTolerance":null}=REPAIRED`라고 알려 주지만, 교사가 이 값을 저장하면 자동값으로 돌아가 다시 막힌다.
- 보완: 화면이 꾀를 내어 `academicTolerance: Infinity`로 "해제"를 흉내 내면 HiGHS 모형 글자에 `Infinity`가 들어가 풀이가 예외로 끝난다(`8a.Infinity highs=true → highsFailed:true`). 작은 자료는 JS 전수 탐색으로 맞게 나오지만, 큰 자료에서는 증명을 잃는다. 게다가 `within()`은 평균 제한이 있으면 유효 성적이 1명 이상이어야 통과하므로 `Infinity`는 제한 해제와 같지 않다.
- 고칠 방향: F1 명세 3-1대로 `resolveCriteria`가 `limitAcademic`을 읽어 `limitsOf`와 `compareToBase`의 평균 검사를 끈다. `whatIf`는 `{ limitAcademic:false }`를 낸다. 시험에 "`limitAcademic:false` → 제한 없이 `REPAIRED`" 사례를 넣는다.

### 중요 2. 남녀 허용 폭이 0(기본값)이면 인원 허용 폭 +1 가정 계산은 늘 막힌다
- 재현: `node test/review/r1_edges.mjs` 의 `8b.*` 줄. 정원은 개정 1대로 기초 ±2이고, 남녀 허용 폭은 0이다.
- 기대: "인원 ±1명을 허용하면 풀리는가"가 뜻을 가져야 한다(개정 1의 목적).
- 실제: 한 반의 인원이 바뀌면 그 반의 남학생 수나 여학생 수도 반드시 바뀐다. 그런데 `whatIf`는 한 번에 기준 하나만 넓힌다(`index.mjs:134`). 그래서 `genderTolerance:0`일 때 `{sizeTolerance:1}`은 언제나 `BLOCKED_BY_CRITERIA`다. 재현 자료는 인원·남녀 허용 폭을 함께 1로 넓히면 **1명 이동**으로 풀린다(`8b.applied size1 gender1 → REPAIRED 1`). 그런데 가정 계산이 알려 주는 해결책은 "성적 제한 해제(2명 이동, 평균 변화 큼)"뿐이다. 교사가 더 나쁜 선택으로 이끌린다.
- 고칠 방향: 인원 허용 폭 가정에서는 남녀 허용 폭도 같은 만큼 함께 넓힌다(`{ sizeTolerance:s+1, genderTolerance:max(g, s+1) }`). 또는 두 기준을 함께 넓힌 항목을 따로 낸다. 화면 문장도 "인원·남녀 수 ±1명"으로 맞춘다.
- 참고(총괄 (나)): 정원이 "기초 ±0"이면 `limitsOf`가 정원과 허용 폭이 겹치는 범위만 쓰므로 인원 가정은 막힌다(`8b.cap=base±0 gender1 whatIf`). 개정 1(정원 = 기초 ±2) 뒤에는 엔진을 고칠 필요가 없다. 가져오기 쪽에서 ±2를 지키는지만 확인하면 된다.

### 중요 3. 큰 자료에서 HiGHS 동률 단계가 시간을 다 써 2단계가 돌지 못하고, 그 이유도 남지 않음
- 재현: `node test/review/r1_softtime.mjs` (자료 생성기 `test/review/r1_hard_data.mjs`, seed = 100×s + n + k + 위반 수)
- 기대: 1단계 뒤 남은 시간에 2단계(한도 10명)를 해 본다. 못 했으면 `stages.soft.skipped`에 이유(`TIME_LIMIT`)를 남긴다.
- 실제: 300명·10반·위반 15건 seed 2(기본 10초)는 `highsMs 9262`, `softMs 0`, `soft.movedCount 0`, `skipped: []`이다. 권장 충돌 7건과 지도 부담 9건이 그대로 남았다. 위반 10건 seed 2도 같다. `highs.mjs`의 `optimize`는 이동 수 증명 뒤 `issues`·`drift` 단계를 마감 시각까지 돈다. `soften`은 `while (... && !expired(end))` 조건 때문에 반복에 한 번도 들어가지 못한다. 이때 `skipped`에 아무것도 넣지 않는다(`search.mjs:144, 224`).
- 고칠 방향: (1) 동률 단계(`issues`·`drift`)에 남은 시간의 일부만 쓰게 하고 2단계 몫을 따로 둔다. (2) 2단계가 한 번도 돌지 못했는데 켜 둔 종류의 문제가 남아 있으면 `skipped`에 `TIME_LIMIT`를 넣는다. 화면은 이것을 "시간이 모자라 권장 조건 완화를 하지 못했습니다"로 보여 준다.

### 중요 4. HiGHS를 못 쓸 때(불러오기 실패·`loadHighs:false`) 큰 자료가 0.75초 만에 `UNKNOWN`으로 끝남
- 재현: `node test/review/r1_hard.mjs` (`jsOnly` 열), `node test/review/r1_softtime.mjs` (`JS-only 10s` 줄)
- 기대: JS 탐색은 "언제나 동작하는 빠른 답"이다(설계 4.2). HiGHS가 없으면 남은 시간을 써서라도 답을 찾는다.
- 실제: `find()`가 큰 자료의 JS 탐색 시간을 HiGHS 유무와 상관없이 `min(deadline, t+750ms)`로 자른다(`index.mjs:89`). 300명·10반·위반 10~15건 4개 모두 제한 10초·30초에서 `UNKNOWN`(752ms)이 나왔다. 136명·5반·위반 15건 seed 1도 `UNKNOWN`이었다. 같은 자료를 HiGHS를 써서 풀면 13~17명 이동이 증명된다. 거짓 주장은 아니다(`UNKNOWN`은 정직하다). 하지만 Worker에서 wasm을 불러오지 못하는 환경에서는 보정 기능을 쓸 수 없다.
- 고칠 방향: `loadHighs === false`이거나 HiGHS 불러오기에 실패하면 JS 탐색에 남은 시간을 모두 준다. `improve()`의 탐색 지점 한도(30000)도 시간에 맞춰 늘린다. 필요하면 실패 뒤 JS를 한 번 더 돌린다.

### 중요 5. 동률 규칙 ③이 성적 누락 학생 앞에서 석차 차이를 보지 못함 (필수 시나리오 5 위반 반례)
- 재현: `node test/review/r1_tiebreak.mjs`
- 기대: 같은 이동 수라면 반 평균을 적게 바꾸는 교환을 고른다(설계 4.2 ③, 시나리오 5 "석차 차이가 큰 학생을 불필요하게 바꾸지 않음"). 재현 자료에는 S1(60등)↔S5(62등) 교환이 있고, 이 교환은 반 평균을 +0.67 / −0.5만 바꾼다.
- 실제: 반 평균 허용 폭이 넉넉하면(20, 또는 고친 뒤의 `limitAcademic:false`) JS와 HiGHS 모두 **S0(성적 누락)↔S4(1등)**을 고른다. 반 평균이 −15.25 / +15.58 바뀐다. 변화량이 반별 **석차 합**의 차이라서, 누락 학생과 1등을 맞바꾸면 합이 1만 변해 "가장 싸게" 보이기 때문이다(`model.mjs` `drift`, `highs.mjs`의 `dsum`). 허용 폭이 1이면 올바른 교환을 고른다.
- 고칠 방향: 성적 항목을 "기초 평균에서 벗어난 양" `|Δ(sum − μ_c·valid)|`(μ_c = 그 반의 기초 평균, 선형이라 HiGHS에도 그대로 들어감)로 바꾼다. 또는 `|Δvalid|`에 기초 평균을 곱한 항을 더한다. 2단계의 `drift`도 같은 정의를 쓴다. 이 반례를 단위 시험으로 고정한다.

### 중요 6. `INFEASIBLE` 진단이 원인을 좁히지 못함 — 총괄 발견 (다)를 확인·보완
- 재현: `node test/review/r1_edges.mjs` 의 `8c.*` 줄
- 실제: 실제 원인은 "S1이 고정된 S0·S4·S8과 모두 분리여야 하는데 반이 3개뿐"(관계 R0·R1·R2 + 고정 3건)이다. 그런데 `HARD_CONFLICT`에 상관없는 R3·R4·R5와 학생 10명이 함께 들어간다. 기초 배정의 상관없는 위반(`MUST_TOGETHER_VIOLATION S3,S7`)까지 충돌 목록에 섞인다.
- 재사용 가능성: 기존 `solver_highs.mjs`의 `diagnoseInfeasible(instance)`를 보정용 `instance` 그대로 불러 보았다. **R0·R1·R2 + 고정 S0·S4·S8만** 정확히 돌려줬다(`partial:false`, 약 30ms). 필수 조건만 보는 계산이라 기초 배정과 무관하므로 그대로 쓸 수 있다. 다만 HiGHS가 필요하므로, 불러오기 실패 때는 지금 방식으로 돌아가고 "원인을 좁히지 못함"이라고 표시해야 한다.
- 고칠 방향: `INFEASIBLE`이 증명되면 `diagnoseInfeasible`의 `conflict`를 `diagnosis.conflicts`로 바꿔 싣는다. 기초 배정 위반은 별도 칸(예: `baseViolations`)으로 나눈다.

### 경미 1. Worker에 늦게 도착한 `CANCEL`이 남아 같은 `requestId`의 다음 요청을 바로 취소함
- 재현: `node test/review/r1_worker.mjs` → `RESULT,CANCELLED` (두 번째 요청은 취소한 적 없음)
- 고칠 방향: RUN_REPAIR가 끝나면 `cancelled.delete(requestId)`를 언제나 실행한다(결과와 상관없이). 또는 요청마다 새 ID를 쓰도록 화면 쪽 규칙을 문서에 적는다. 참고로 HiGHS 풀이(최대 제한 시간 전체) 도중의 취소는 단계 사이에서만 반영된다. 이것은 W1 문서에 적힌 한계와 같으므로, 화면의 [취소]는 `worker.terminate()`로 해야 한다.

### 경미 2. 성적 허용 폭이 0일 때 가정 계산 "두 배"가 현재와 같은 0이 됨
- 근거(코드 읽기): `index.mjs:135` `{ academicTolerance: criteria.academicTolerance * 2 }`. 자동값이 0(모든 유효 석차가 같음)이거나 교사가 0을 고르면 같은 조건을 한 번 더 계산해 같은 "막힘"을 보여 준다.
- 고칠 방향: 0이면 두 배 대신 자동값이나 정해진 작은 값(예: 표준편차의 5%)을 쓴다. 그래도 0이면 그 항목을 뺀다.

## 2. 확인했고 문제가 없던 것

| 항목 | 무엇을 어떻게 돌렸나 | 결과 |
|---|---|---|
| 1. 최소 이동(소규모) | `node test/review/r1_exhaustive.mjs 1 400` (10~12명·2~3반 혼합), `... 5001 300 12 3`, `... 6001 200 11 2`. 자료마다 필수 분리 쌍·3인 분리 그룹·필수 동반(기초에서 갈라진 묶음 포함)·학급 고정(기초와 다름 포함)·필수 성비·정원 위반 기초·인원 허용 폭 0/1·남녀 허용 폭 0/1/2·반 평균 허용 폭(0, 0.25, 1/3, 0.5, 2/3, 1, 1.5, 2, 3, 100, 자동값)·성적 누락·성적 미사용·제외 학생을 섞음. 독립 전수 계산(`r1_lib.mjs`, 엔진·검증기 코드 안 씀)과 `runRepair`의 JS 단독·HiGHS 사용 양쪽, 그리고 내부 `search()`·`optimize()` 직접 호출을 대조 | 900건 모두 상태·이동 수 일치(REPAIRED 526, NO_CHANGE_NEEDED 57, BLOCKED_BY_CRITERIA 256, INFEASIBLE 61). `proven:true`일 때 `lowerBound` = 실제 최솟값 900/900. 자동값 `academicTolerance` 독립 계산과 일치 900/900 |
| 1. 최소 이동(14묶음 초과 경로) | `... 1001 120 17 2`, `... 2001 60 15 3`, `... 3001 300 15 3`, `... 4001 200 18 2` | 680건 중 HiGHS 사용은 모두 일치. JS 단독은 7건(정답 BLOCKED)이 `UNKNOWN`, 1건은 이동 수는 맞지만 증명 없음. 거짓 증명이나 거짓 불가능 판정은 0건 |
| 2. 증명 표시의 정직성 | 위 1,580건 + `r1_hard.mjs`(136명 5·6반, 300명 10반, 위반 10·15건, 촘촘한 분리 40쌍, 갈라진 동반 3, 고정 5. 12개 자료 × 제한 200ms·1s·3s·30s) | 더 적은 해가 있는데 `proven:true`인 경우 0. 해가 있는데 INFEASIBLE/BLOCKED인 경우 0. 해가 없는데 REPAIRED인 경우 0. 짧은 제한의 증명값은 30초 증명값과 모두 같음. 200ms는 `UNKNOWN`(증명 없음). HiGHS 예외(`highsFailed`) 때 `method`는 `highs`가 아님(`8a.Infinity`). 내부 `optimize()`의 `impossible`는 해가 없을 때만 나옴 |
| 3. 학급 번호 대칭 | 코드 읽기: repair/·repairCheck에 `interchangeableClasses`·`buildLp`·`symmetry`·`canonicalPartition`·`partitionDistance` 사용 없음(grep). `r1_edges.mjs`: 두 반 전원이 서로 상대 반에 고정된 사례, 학급 번호만 돌린 150개 자료 | 전원 고정 사례는 JS·HiGHS 모두 4명 이동(번호 바꾸기로 0명 처리하지 않음). 번호만 돌린 150건 모두 상태·이동 수 같음 |
| 4. 사전식 동률 | `r1_exhaustive.mjs`의 tie 검사(최소 이동 해들 중 새 문제 수 최소 → 변화량 최소를 독립 계산) | 1,580건 모두 일치(동률 위반 0). 단 변화량 정의 자체의 약점은 중요 5 |
| 5. 2단계 | `node test/review/r1_soft.mjs 1 300`: 한도 1~4, 두 토글 무작위, −3·음수 학생을 한 반에 몰아 둔 자료. 188회(이 중 추가 이동 44회) | 한도 초과 0, 문제 수가 줄지 않는데 받아들인 이동 0, 새 문제를 만든 이동 0, 꺼 둔 종류만 푼 이동 0, `soft.movedCount`·`resolvedCount`가 실제와 다른 경우 0. 한도 안에 더 풀 수 있는데 멈춘 경우 0(전수 확인) |
| 5. 지도 부담 판정 일치 | 같은 스크립트: 8~30명·2~6반, 반 인원 제각각, 제외 학생 포함, 무작위 배정 8,000개에서 엔진 `problems()` · 검증기 `diagnoseBase().burden` · 독립 계산 비교 | 8,000/8,000 일치 |
| 6. 독립 비교 검증기 | `node test/review/r1_compare.mjs 1 1500`: 8~24명·2~5반 기초에 단순 이동(인원 변화)·맞교환·순환·연쇄를 1~5개 겹쳐 적용(묶음 2,042개: 맞교환 866, 연쇄 736, 이동 289, 순환 151) | 1,500건 예외 0. 이동 수, 묶음이 모든 이동을 정확히 한 번 덮는지, 필수·권장·지도 부담의 생김/풀림 목록(독립 계산과 대조), 근거가 최종 결과에서 실제로 풀린 것인지, 그 묶음만 기초에 적용해도 풀리는지, 최종적으로 풀린 것이 모두 근거에 실리는지, 묶음 종류, 역할, 결정성 모두 위반 0. 근거에 등급·성적·석차·메모 없음. 일부 학생 누락·모르는 반·목록형·`null` 배정·기준 생략에도 예외 없음 |
| 7. 경계·예외 | `node test/review/r1_edges.mjs` | 학생 0명·1명 → NO_CHANGE_NEEDED. 반 2개, 전원 성적 누락 반(기초 평균 없음 → 비교 생략), 성적 미사용 → 정상. 제외 학생이 기초에 있음 → NOT_READY(`unknown`). 모르는 학급 → NOT_READY(`badClass`). 묶음이 정원보다 큼 → INFEASIBLE(`GROUP_TOO_LARGE`). 고정과 기초가 다름 → REPAIRED 2명. 제한 0·1ms → UNKNOWN(증명 없음). 위반 없는 기초 + 1ms → NO_CHANGE_NEEDED(0명은 언제나 최소라 증명이 맞음). 취소(시작 전·도중) → UNKNOWN/CANCELLED. 입력 객체 불변 |
| 9. 성능(보고서 표 대조) | `node test/bench/repair_bench.mjs` | 6행 모두 상태·이동 수·증명·검증이 W1 표와 같음. 시간도 비슷함(136명·6반·위반 5: 541ms, W1 523ms. 300명·위반 5: 1043ms, W1 1042ms) |
| 9. 어려운 자료 | `node test/review/r1_hard.mjs` | 136명(5·6반, 위반 10·15): 0.8~1.7초, 모두 REPAIRED·증명, 1단계 12~16명. 300명·10반(위반 10·15): 제한 30초에서 2.7~30초, 모두 REPAIRED·증명, 1단계 13~17명. 기본 10초에서는 동률 단계가 시간을 다 씀(중요 3). JS 단독 결과는 중요 4 |
| 단위 시험 | `node --test test/unit/repair_engine.test.mjs` | 17/17 통과 |

판정: 수정 필요(치명 0, 중요 6, 경미 2)
