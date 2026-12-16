# Gate 2A 검수 명세 — R1: 보정 엔진·독립 비교 검증기 독립 검수 (알고리즘 검증)

## 1. 목적
W1(Astra 6.3)이 만든 보정 엔진과 독립 비교·검증기를 **다른 모델의 눈으로** 검수한다. 보고서의 주장(전수 대조 일치, 최소 이동 증명, 상태 구분)을 그대로 믿지 말고 직접 반례를 찾는다.

## 2. 읽을 것
- `C:\Users\JWK\projects\class-assignment\AGENTS.md`
- `C:\Users\JWK\projects\class-assignment\docs\gate2a\00_design_dual_mode.md` (단일 기준 — 2절 원칙, 4절, 5.1·5.2절, 6절)
- `C:\Users\JWK\projects\class-assignment\docs\specs\gate2a-w1-repair-engine.md`, `docs\gate2a\01_repair_engine.md`, `docs\reports\g2a-w1-repair-engine.md`
- 검수 대상 코드: `app\src\core\engine\repair\index.mjs`·`model.mjs`·`search.mjs`·`highs.mjs`, `app\src\core\validator\repairCheck.mjs`, `app\src\worker\engine.worker.mjs`(RUN_REPAIR 부분), `app\test\unit\repair_engine.test.mjs`, `app\test\fixtures\repairScenarios.mjs`, `app\test\bench\repair_bench.mjs`

## 3. 범위
- **소스는 고치지 않는다(읽기 전용 검수).** 만들 수 있는 것: 반례·재현 스크립트 `app\test\review\r1_*.mjs`(단위 시험 폴더가 아님 — `node`로 직접 실행), 검수 보고 `docs\reports\g2a-review-r1-engine.md`.
- 다른 워커가 같은 시간에 `core/schema`·`core/importers`·`core/exporters`·`core/projections`를 고치고 있다. 그 파일들은 검수 대상이 아니다.

## 4. 꼭 확인할 것
1. **최소 이동의 정확성**: 직접 만든 전수 계산(가능한 배정 전부)으로 무작위 소규모 자료를 W1보다 넓게 대조한다 — 10~12명·3반, 필수 분리(쌍·그룹)·필수 동반(기초 배정에서 갈라진 묶음 포함)·학급 고정·필수 성비·인원 허용 폭 0/1·남녀 허용 폭 0/1·반 평균 허용 폭·성적 누락 학생·제외 학생을 섞어 최소 300개 이상. 대조 항목: 상태(REPAIRED/NO_CHANGE_NEEDED/INFEASIBLE/BLOCKED_BY_CRITERIA), 1단계 이동 수, `minimality.proven`이 참일 때 그 값이 진짜 최솟값인지. `loadHighs:false`(JS 단독)와 HiGHS 사용 양쪽.
2. **증명 표시의 정직성**: `proven:true`인데 더 적은 이동 해가 있는 경우, `INFEASIBLE`/`BLOCKED_BY_CRITERIA`인데 해가 있는 경우, 해가 없는데 `UNKNOWN`이 아닌 다른 상태가 나오는 경우를 찾는다. HiGHS가 시간 제한으로 멈췄을 때·불러오지 못했을 때 증명을 주장하지 않는지.
3. **학급 번호 대칭**: 보정 경로 어디에도 학급 번호를 바꿔 같은 해로 보는 처리가 섞이지 않았는지(코드 읽기 + 학급 번호만 뒤바꾼 사례 실행).
4. **사전식 동률 규칙**: 같은 이동 수의 해가 여럿일 때 새 문제를 덜 만들고 석차 변화가 작은 해를 고르는지. 석차 차이가 큰 교환을 불필요하게 고르는 반례.
5. **2단계(권장·지도 부담)**: 한도 초과 이동, 문제 수가 줄지 않는데 받아들이는 이동, 새 문제를 만드는 이동, 토글이 꺼졌는데 해소하는 경우, 점수만 좋아지는 이동이 있는지. 엔진 안의 지도 부담 판정(`problems`)이 검증기 경고(`EXTREME_CONCENTRATION` −3, `POS_NEG_COUNT_IMBALANCE` neg)와 모든 경우에 같은지(제외 학생·반 인원이 다른 경우 포함).
6. **독립 검증기**: `compareToBase`의 이동 수·교환 묶음 분해·근거(`reasons`)·역할(`roles`)이 실제와 맞는지 — 근거에 적힌 조건이 정말 그 묶음으로 풀린 것인지, 풀리지 않은 조건을 풀렸다고 하거나 새로 생긴 문제를 빠뜨리지 않는지. 직접 편집으로 생긴 임의 배정(인원이 달라진 단순 이동, 서로 얽힌 여러 교환)에서도 예외 없이 동작하는지. 근거 자료에 등급·성적·관계 메모가 들어가지 않는지.
7. **경계·예외**: 반 2개, 학생이 매우 적음, 성적 미사용, 전원 성적 누락인 반, 제외 학생이 기초 배정에 들어옴, 기초 배정에 모르는 학급, 묶음이 정원보다 큼, 고정과 기초 배정이 다름, 시간 제한 1ms, 취소.
8. **이미 총괄이 찾은 것(아래 3건은 다시 찾을 필요 없이 확인·보완만)**
   - (가) `academicTolerance: null`이 저장 설정에서는 "자동 기본값", `whatIf.change`에서는 "제한 해제"로 뜻이 갈린다 → 설정에 명시적 해제 표현이 필요.
   - (나) `limitsOf`가 학급 최소·최대 인원을 함께 지키므로, 화면이 최소·최대를 "기초 인원 ± 허용 폭"으로 두면 `sizeTolerance+1` 가정 계산이 항상 막힌다.
   - (다) `INFEASIBLE` 진단이 필수 관계·고정 학생 전원을 한 덩어리로 돌려준다(원인을 좁히지 못함). 기존 `solver_highs.mjs`의 불가능 진단(`diagnoseInfeasible`)을 다시 쓸 수 있는지.
9. 성능: `node test/bench/repair_bench.mjs`를 직접 돌려 보고서 표와 견준다(136명·300명). 더 어려운 자료(필수 분리가 촘촘한 경우, 위반 10~15건)에서 시간·상태를 잰다.

## 5. 보고 (`docs\reports\g2a-review-r1-engine.md`)
- 결함마다: 심각도(치명/중요/경미), 재현 방법(스크립트 경로와 명령, 입력 seed), 기대와 실제, 고칠 방향.
- 확인만 하고 문제없던 항목도 무엇을 어떻게 돌렸는지 한 줄씩(대조한 자료 수, 일치 수).
- 마지막 줄에 `판정: 통과` 또는 `판정: 수정 필요(치명 n, 중요 n, 경미 n)`.
- 커밋·푸시 금지. 합성 자료만. 실제 창을 띄우는 실행 금지.
