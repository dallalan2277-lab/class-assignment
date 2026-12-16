# Gate 2A 작업 명세 — W1: 보정 엔진 + 독립 비교·검증기

## 1. 목적
평가 담당자가 만든 기초 반편성안을 최대한 유지하면서, 담임 입력으로 드러난 필수 위반을 **가장 적은 학생 이동**으로 풀고(1단계), 엄격한 한도 안에서만 권장 충돌·지도 부담 집중을 줄이는(2단계) 보정 엔진과, 엔진과 독립된 비교·검증 모듈을 만든다.

## 2. 먼저 읽을 것 (직접 읽는다)
- `C:\Users\JWK\projects\class-assignment\AGENTS.md`
- `C:\Users\JWK\projects\class-assignment\docs\gate2a\00_design_dual_mode.md` — **단일 기준**. 특히 2절(원칙), 4절(단계·판정), 5.1·5.2절(계약), 6절(시나리오)
- 기존 코드(재사용 대상): `app\src\core\engine\model.mjs`(`buildModel`·`UnionFind`·`rng`), `solver_highs.mjs`(`getHighs`·LP 글 만들기 방식·불가능 진단), `preflight.mjs`, `index.mjs`, `app\src\core\validator\validator.mjs`, `app\src\worker\engine.worker.mjs`, `app\test\fixtures\synthetic.mjs`(읽기만)

## 3. 범위 — 아래 파일만 만들거나 고친다
| 파일 | 할 일 |
|---|---|
| `app\src\core\validator\repairCheck.mjs` (새) | 설계 5.2절. `core/engine` import 금지. `validator.mjs`의 `validateHard`·`balanceReport`·`computeAcademic`만 쓴다 |
| `app\src\core\engine\repair\*.mjs` (새 폴더) | 설계 5.1절 `runRepair`. 파일 나누기는 자유(예: `repairModel.mjs`, `repairSearch.mjs`, `repairHighs.mjs`, `repairSoft.mjs`, `index.mjs`) |
| `app\src\worker\engine.worker.mjs` | `RUN_REPAIR` 메시지 추가(기존 메시지 동작은 그대로) |
| `app\test\fixtures\repairScenarios.mjs` (새) | 합성 시나리오 생성기(기초 배정안 포함). 실제 학생 자료 금지 |
| `app\test\unit\repair_engine.test.mjs` (새) | 아래 5절 시험 |
| `app\test\bench\repair_bench.mjs` (새) | 규모 측정 스크립트(`node test/bench/repair_bench.mjs` → JSON·표 출력) |
| `docs\gate2a\01_repair_engine.md` (새) | 알고리즘 설명(쉬운 한국어 요약 + 기술 절), 실측 표 |
| `docs\reports\g2a-w1-repair-engine.md` (새) | 결과 보고 |

**건드리지 않는다**: `core/engine`의 기존 파일(`model.mjs`·`solver_lns.mjs`·`solver_highs.mjs`·`index.mjs`·`preflight.mjs`)의 동작, `core/schema`, `core/importers`, `core/exporters`, `core/projections`, `core/collect`, `src/ui/**`, 기존 시험 파일. 기존 엔진 파일에서 함수를 꼭 export 해야 하면 **동작을 바꾸지 않는 export 추가만** 하고 보고서에 적는다. 다른 워커(W2)가 같은 시간에 `schema.mjs`·`importers`·`exporters`·`projections`를 고치고 있다.

## 4. 요구 사항
1. **학급 번호 고정**: 보정 계산·비교 어디에도 학급 대칭 처리(`interchangeableClasses`, `buildLp(..., {symmetry:true})`, `canonicalPartition`, `partitionDistance`)를 쓰지 않는다. 달라진 학생 수 = `baseAssignment[id] !== assignment[id]`인 학생 수. 이를 지키는지 보는 시험을 넣는다(학급 번호만 뒤바꾼 배정은 "전원 이동"으로 세야 한다).
2. **1단계 목적(사전식)**: 설계 4.2절. 필수 동반 묶음은 단위로 다루고, 묶음이 기초 배정에서 갈라져 있으면 단위-학급 비용 = 그 학급이 기초 반이 아닌 구성원 수.
3. **탐색**: 순수 JS 탐색(1:1 맞교환 → 3개 반 이상 순환 → 연쇄 → 묶음 교환, 이동 수가 작은 것부터 넓혀 가는 방식)과 HiGHS 정수계획(같은 조건, 대칭 깨기 없음)을 함께 쓴다. 보정 기준(인원·남녀 수·반 평균 허용 폭)은 정수계획에서 선형 제약으로 넣을 수 있다. 권장: 정수계획은 ① 이동 수만 최소화해 최솟값을 증명 → ② 이동 수를 그 값으로 묶고 2차 목적 최적화. 큰 계수 하나로 합칠 때는 상대 허용 오차 때문에 증명이 틀어지지 않는지 시험으로 확인한다.
4. **증명 표시**: `minimality.proven`은 HiGHS가 최적을 증명했거나(`method:'highs'`), JS 탐색이 더 작은 이동 수 전부를 빠짐없이 뒤져 없음을 확인했을 때만(`'exhaustive'`) `true`. 그 밖에는 `false`이고 `lowerBound`에 아는 만큼만 적는다. HiGHS를 못 불러와도(`loadHighs:false` 또는 로딩 실패) JS 탐색 결과로 답은 내야 한다.
5. **상태 구분**: `INFEASIBLE`(필수 조건만으로 불가능 — 기존 `preflight` 또는 HiGHS 증명), `BLOCKED_BY_CRITERIA`(필수 조건은 가능, 보정 기준 포함 시 불가능이 증명됨 → `whatIf`에 기준을 한 단계씩 넓힌 가정 계산 결과: sizeTolerance+1, genderTolerance+1, academicTolerance×2·해제), `UNKNOWN`(증명 없이 시간 초과). 엔진은 기준을 스스로 넓혀 적용하지 않는다.
6. **진단(`diagnosis`)**: 불가능·막힘일 때 원인이 된 학생·관계·학급을 구조화해 돌려준다(예: 서로 필수 분리인 학생 6명인데 반이 5개, 고정 학생끼리 필수 분리, 묶음 인원이 정원 초과). `teacherDecisions`에는 교사가 정할 수 있는 선택지를 코드와 사실 문장으로 적는다. 문장에는 이름·반·관계 종류만.
7. **2단계**: 설계 4.3절 그대로. 점수 개선만을 위한 이동 금지. 한도·토글이 0/꺼짐이면 실행하지 않는다.
8. **독립 검증**: `runRepair`는 결과를 내기 전 `compareToBase`로 다시 계산해 유효성·기준 충족·이동 수 일치를 확인한다. 하나라도 어긋나면 그 답을 버리고 `UNKNOWN`(code `VERIFICATION_FAILED`)으로 보고한다.
9. **근거(`exchanges[].reasons`, `roles`)**: 설계 5.2절. 교환 묶음 분해는 결정적이어야 한다(같은 입력 → 같은 묶음). 직접 편집으로 생긴 임의의 편성안에도 동작해야 한다(인원이 달라진 단순 이동 포함).
10. **결정성·성능**: 같은 입력·같은 seed → 같은 결과. 136명 5반에서 필수 위반 3~5건 기준 JS 탐색 답 1초 이내, 전체(증명 포함) 기본 10초 한도 안. 300명 10반도 측정한다. 화면을 막지 않게 취소(`shouldCancel`)를 단계 사이에서 확인한다.
11. 엔진·검증기에 임의 가중치 합산 점수를 들이지 않는다. 사전식 비교에 쓰는 "변화량"은 정의를 문서(`01_repair_engine.md`)에 적는다.

## 5. 시험 (`node --test test/unit/repair_engine.test.mjs`, 작업 폴더 `app`)
- 설계 6절 시나리오 1~8과 10(계산)을 각각 이름 붙여 시험한다.
- **전수 대조**: 8~12명·2~3반 합성 자료 여러 개(seed로 수십 개, 필수 분리·동반·고정·성비·보정 기준 섞어서)에서 가능한 배정을 전부 세는 시험용 참조 풀이로 최소 이동 수와 불가능 여부를 구해 엔진 결과(상태·이동 수)와 대조. JS 탐색 단독(`loadHighs:false`)과 HiGHS 사용 양쪽.
- 순환 교환 전용 사례: 1:1 맞교환 해가 존재하지 않도록 만든 자료에서 3개 반 순환으로 풀리는지(이동 3명).
- 석차: 같은 이동 수의 해가 여럿일 때 석차가 가장 가까운 상대가 뽑히는지.
- 2단계: 권장 충돌 1건을 풀려면 한도를 넘게 옮겨야 하는 자료에서 옮기지 않고 "남은 충돌"로 보고하는지. 한도 안이면 푸는지. 점수만 좋아지는 이동을 안 하는지.
- `BLOCKED_BY_CRITERIA`와 `whatIf`, `INFEASIBLE` 진단, `UNKNOWN`(시간 한도 아주 짧게) 구분.
- `repairCheck.mjs`가 `core/engine`을 import하지 않음을 소스 검사로 확인. `RUN_REPAIR` Worker 메시지(`createEngineHandler`) 왕복.
- 기존 시험 전체 회귀: `node --test "test/unit/*.test.mjs"` (지금 216건 전부 통과 상태).

## 6. 완료 기준
- 위 시험 전부 통과(종료 코드 0), 기존 216건 그대로 통과, `npm.cmd run build` 통과(작업 폴더 `app`, Windows에서는 `npm.cmd`).
- `repair_bench.mjs` 실측 표가 `docs\gate2a\01_repair_engine.md`에 있다(136명 5반·6반, 300명 10반 × 위반 건수 몇 가지: 시간, 상태, 이동 학생 수, 증명 여부, 반 평균 변화 최대값).
- 커밋·푸시 금지. 합성 자료만. 외부 요청 0건.

## 7. 보고
`docs\reports\g2a-w1-repair-engine.md`에: 바꾼 파일 / 검증 명령과 끝 몇 줄 / 설계와 달라진 점(있으면 이유) / 남은 문제. 실패·중단 시에도 어디까지 했고 무엇이 막혔는지 적는다.
