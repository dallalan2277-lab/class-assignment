# Gate 2A 수정 명세 — F1: 보정 엔진·독립 비교 검증기 고치기

## 1. 목적
총괄 검토에서 나온 보완 3건(아래 3절)과 독립 검수 R1(`docs\reports\g2a-review-r1-engine.md`)이 찾은 결함(4절)을 고친다.

## 2. 읽을 것
- `C:\Users\JWK\projects\class-assignment\AGENTS.md`
- `docs\gate2a\00_design_dual_mode.md` — 특히 3절의 **[개정 1]**, 4절(단계·판정), 5.1·5.2절
- `docs\reports\g2a-review-r1-engine.md`와 재현 스크립트 `app\test\review\r1_*.mjs`
- 대상: `app\src\core\engine\repair\*.mjs`, `app\src\core\validator\repairCheck.mjs`, `app\test\unit\repair_engine.test.mjs`, `app\test\fixtures\repairScenarios.mjs`

## 3. 총괄 보완 3건
### 3-1. `limitAcademic` (설계 개정 1)
- 지금: `academicTolerance: null`이 "자동 값"과 "제한 없음" 두 뜻으로 쓰인다. `resolveCriteria`는 `settings?.[k] ?? default`라서 저장 설정의 `null`은 자동 값이 되지만, 가정 계산(`whatIf`)의 `{ academicTolerance: null }`은 제한 해제로 쓰인다.
- 고친 뒤: `repairSettings.limitAcademic`(불리언, 기본 `true`. 스키마 `defaultRepairSettings()`에 이미 있음)를 `resolveCriteria`가 읽는다.
  - 돌려주는 기준에 `limitAcademic`(불리언)을 넣는다. 성적 자료가 없으면(`computeAcademic(...).enabled === false`) `limitAcademic:false`, `academicTolerance:null`.
  - `limitAcademic:true`면 `academicTolerance`는 언제나 숫자(설정값 또는 자동 값). `limitAcademic:false`면 반 평균 제한을 걸지 않는다(`limitsOf`·`compareToBase`의 기준 검사 모두). 이때도 `academicTolerance`에는 참고용으로 설정값/자동 값을 그대로 둔다(화면이 스위치를 다시 켤 때 보여 줄 값).
  - `whatIf`의 제한 해제 항목은 `{ limitAcademic: false }`로 바꾼다. `{ academicTolerance: 값×2 }`는 그대로.
  - `defaults`에도 `limitAcademic` 기본값을 넣는다.
- 시험: 저장 설정 `{ academicTolerance: null, limitAcademic: true }`가 자동 값으로 제한되는 것, `{ limitAcademic: false }`가 제한 없이 풀리는 것, `whatIf`에 `{ limitAcademic: false }`가 나오고 `{ academicTolerance: null }`은 더는 나오지 않는 것.

### 3-2. 필수 정원과 인원 허용 폭 분리 (설계 개정 1) — 확인·시험만
- 반 정원(`classes[].minSize/maxSize`)은 가져오기 쪽에서 이미 "기초 인원 ± 2"로 고정된다. `limitsOf`는 정원 ∩ (기초 인원 ± sizeTolerance)이므로 코드 변경은 필요 없을 것으로 본다. 다만 다음을 시험으로 고정한다.
  - `sizeTolerance:0`에서 막히고 `sizeTolerance:1`에서 풀리는 자료 → `BLOCKED_BY_CRITERIA` + `whatIf`의 `{ sizeTolerance: 1 }`이 `REPAIRED`.
  - 정원(±2)까지 써도 안 되는 자료 → `INFEASIBLE`(기준 탓이 아님).
  - `test\fixtures\repairScenarios.mjs`의 합성 자료가 정원을 "기초 인원 ± 2"로 만들고 있는지 확인하고 아니면 맞춘다.

### 3-3. 불가능 원인 좁히기
- 지금: `INFEASIBLE`일 때 필수 관계에 걸린 학생·고정 학생 **전원**을 한 덩어리(`HARD_CONFLICT`)로 돌려주고, `teacherDecisions`는 일반 문구 하나뿐이다. 교사는 무엇을 판단해야 할지 알 수 없다.
- 고친 뒤:
  - 기존 `app\src\core\engine\solver_highs.mjs`의 `diagnoseInfeasible(instance, { perCheckSec, maxItems, budgetMs, loaderOpts })`(서로 부딪치는 조건의 작은 묶음을 찾아 준다)를 재사용해, 남은 시간 안에서 **서로 함께 지킬 수 없는 조건 묶음**(관계·고정·정원·필수 성비)을 `diagnosis.conflicts`에 조건 단위로 넣는다. 조건마다 `{ code, text(쉬운 한국어), studentIds, relationId? , classId? }`.
  - 시간이 모자라 좁히지 못했으면 `diagnosis.partial: true`로 표시하고 지금처럼 넓은 목록을 준다(좁혔다고 주장하지 않는다).
  - `teacherDecisions`는 찾은 묶음에 맞춰 실제 선택지를 만든다. 예: "A와 B 필수 분리를 권장으로 낮출지", "C의 반 고정을 풀지", "2반 정원을 늘릴지". **엔진이 스스로 조건을 풀어 배정하지 않는다**(선택지만 제시).
  - 전수 탐색으로 불가능이 증명된 작은 자료에서는 HiGHS 없이도 같은 형태의 진단을 준다(조건을 하나씩 빼 보며 전수 탐색해도 된다).
- 시험: 세 학생 서로 필수 분리 + 두 반(불가능) 자료에서 `conflicts`가 그 세 관계만 가리키는 것, 무관한 다른 필수 관계 학생이 들어가지 않는 것.

## 4. R1 검수 결함
총괄이 재현 스크립트(`r1_tiebreak`, `r1_edges` 8a·8b·8c, `r1_worker`)를 직접 돌려 확인했다. R1 보고서의 "고칠 방향"은 참고이고 아래가 기준이다.

| R1 번호 | 고친 뒤 동작 |
|---|---|
| 중요 1 | 3-1절과 같다. 추가: 기준 값에 `Infinity`·`NaN`·음수가 들어오면 HiGHS 모형에 그대로 쓰지 말고 `resolveCriteria`에서 거른다(잘못된 값은 기본값으로 되돌리고 `invalid: [키]`에 표시). `limitAcademic:false`일 때 `within()`이 "유효 성적 1명 이상"을 요구하지 않는다. |
| 중요 2 | **[결정 D-016]** 반 인원이 달라지면 그 반의 남학생 수나 여학생 수도 반드시 달라지므로, `resolveCriteria`가 돌려주는 실제 남녀 수 허용 폭은 `max(genderTolerance, sizeTolerance)`다(설정 원래 값은 `defaults` 옆에 `requested: { genderTolerance }`처럼 남겨 화면이 "인원 허용 폭에 맞춰 남녀 수 허용 폭도 ±n명으로 적용했습니다"라고 보여 줄 수 있게 한다). `compareToBase`의 기준 검사도 같은 값을 쓴다. `whatIf`의 인원 항목은 `{ sizeTolerance: s+1 }` 하나로 두되 계산은 이 규칙으로 한다(즉 남녀도 함께 넓어진 것으로 계산). 필수 성비(`genderRule.mode === 'hard'`)는 지금처럼 언제나 지킨다. |
| 중요 3 | 이동 수가 증명된 뒤의 동률 단계(`issues`·`drift`)에는 남은 시간의 일부만 쓴다(권장: 남은 시간의 절반, 2단계 몫으로 최소 `min(남은 시간의 30%, 3초)`를 남김). 동률 단계가 시간 안에 끝나지 않으면 그때까지의 가장 좋은 해를 쓰고 `minimality`에 `tieBreakProven: false`(추가 필드)를 남긴다 — 이동 수 증명(`proven`)과는 별개다. 2단계가 켜져 있고 풀 대상이 남았는데 시간 때문에 한 번도 못 돌았거나 도중에 끊겼으면 `stages.soft.skipped`에 `{ code: 'TIME_LIMIT' }`를 넣는다. |
| 중요 4 | HiGHS를 쓰지 않거나(`loadHighs === false`) 불러오기·풀이에 실패하면 JS 탐색에 남은 시간을 모두 준다(750ms 상한은 HiGHS가 뒤에 올 때만). `improve()`의 탐색 지점 한도도 시간 기준으로 바꾼다. HiGHS 실패 뒤에는 남은 시간으로 JS를 한 번 더 돌린다. 이 경로의 결과는 지금처럼 증명 없음(`proven:false`)으로 정직하게 표시한다. `r1_hard.mjs`의 `jsOnly` 자료(300명·위반 10~15건)가 제한 10초에서 `REPAIRED`가 되는지 보고에 적는다(안 되면 몇 건이 남는지 그대로 적는다). |
| 중요 5 | 동률 규칙 ③과 2단계의 성적 변화량을 "기초 반 평균에서 벗어난 양"으로 바꾼다: 반마다 `|S′ − μ_c · v′|`의 합(`S′`=새 성적 합, `v′`=새 유효 학생 수, `μ_c`=그 반의 기초 평균. 기초에 유효 성적이 없던 반은 이 항 0). 선형이라 HiGHS에도 그대로 넣는다. JS(`drift`)·HiGHS(`dsum`)·`compareToBase`가 보여 주는 값이 서로 같은 정의여야 한다. `r1_tiebreak.mjs` 반례(누락 학생↔1등 대신 60등↔62등)를 단위 시험으로 고정한다. 설계 문서 4.2 ③ 문구도 이 정의로 고친다(총괄이 확인). |
| 중요 6 | 3-3절과 같다. 추가: `diagnosis.conflicts`에는 **불가능의 원인 묶음만** 넣고, 기초 배정의 다른 위반은 `diagnosis.baseViolations`(추가 필드)로 나눈다. HiGHS를 못 써서 좁히지 못했으면 `partial: true`. |
| 경미 1 | RUN_REPAIR가 끝나면(결과·오류·취소 모두) 그 `requestId`의 취소 표시를 지운다. 이미 끝난 요청에 온 CANCEL은 무시한다. |
| 경미 2 | 반 평균 허용 폭이 0이면 "두 배" 대신 자동 값(자동 값도 0이면 그 항목을 뺀다)으로 가정 계산한다. 현재 조건과 같은 가정 항목은 내지 않는다. |

회귀 확인: R1이 문제없다고 한 항목이 고친 뒤에도 그대로인지 `node test/review/r1_exhaustive.mjs 1 400`, `node test/review/r1_soft.mjs 1 300`, `node test/review/r1_compare.mjs 1 1500`을 다시 돌려 위반 0건인지 본다. 단, 중요 5(변화량 정의)와 중요 2(남녀 허용 폭 규칙) 때문에 `r1_lib.mjs`의 독립 계산과 **정의가 달라져서** 생기는 불일치는 결함이 아니다 — 검수자 파일은 고치지 말고, 불일치 건수와 "정의 변경 때문"임을 보인 근거(예: 새 정의로 직접 다시 계산한 값)를 보고에 적는다.

## 5. 범위
- 고칠 파일: `app\src\core\engine\repair\*.mjs`, `app\src\core\validator\repairCheck.mjs`, `app\src\worker\engine.worker.mjs`(RUN_REPAIR 부분만, 필요 시), `app\test\unit\repair_engine.test.mjs`, `app\test\fixtures\repairScenarios.mjs`, `app\test\bench\repair_bench.mjs`, 문서 `docs\gate2a\01_repair_engine.md`.
- **`runRepair`의 입력·반환 모양과 `compareToBase`·`diagnoseBase`·`resolveCriteria`의 기존 필드는 바꾸지 않는다**(화면 워커가 쓰고 있다). 필드는 추가만 한다. 추가한 필드는 보고서에 목록으로 적는다.
- 독립성 유지: `core\validator\**`는 `core\engine\**`를 import하지 않는다. 보정 경로에서 학급 번호 대칭 처리(`interchangeableClasses`, `buildLp`의 `symmetry`, `canonicalPartition`, `partitionDistance`)를 쓰지 않는다.
- 건드리지 않는 곳: 기존 전체 자동 엔진(`core\engine\*.mjs` — `solver_highs.mjs`는 import만), `core\importers\**`, `core\schema\**`, `src\ui\**`, `test\e2e\**`, `test\review\**`, 다른 시험 파일.
- 커밋·푸시 금지. 합성 자료만. 외부 요청 금지. Windows에서는 `npm.cmd`. 실제 창 금지.

## 6. 완료 기준 (작업 폴더 `C:\Users\JWK\projects\class-assignment\app`)
- `node --test test/unit/repair_engine.test.mjs` 전부 통과(3절·4절 회귀 시험 포함).
- `node --test "test/unit/*.test.mjs"` 전부 통과(다른 워커가 작업 중인 `repair_store.test.mjs`만 실패하면 원인만 적는다).
- R1 재현 스크립트(`node test/review/r1_*.mjs`)의 결함 관측값이 고친 뒤 동작으로 바뀌는지 확인.
- `node test/bench/repair_bench.mjs`로 학년 규모(136명·300명) 시간을 다시 재서 보고서에 적는다.
- `npm.cmd run build` 통과.
- 결과 보고 `docs\reports\g2a-f1-engine-fix.md`: 항목별 고친 방법, 추가한 필드 목록, 검증 결과, 남은 문제. "최소 이동 증명"은 실제로 증명된 경우에만 그렇게 쓴다.
