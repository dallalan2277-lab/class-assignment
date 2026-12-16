# Gate 2A 최종 교차 검수 명세 — R3(엔진 재검증) · R4(화면·상태 통합) · R5(전체 교차 리뷰)

세 검수는 서로 다른 모델이 맡고, 모두 **소스를 고치지 않는다**. 만들 수 있는 것은 `app\test\review\rN_*.mjs`(재현 스크립트)와 자기 보고서뿐이다. 커밋·푸시 금지, 합성 자료만, 외부 요청 금지, Windows에서는 `npm.cmd`, 브라우저는 headless만(빌드는 자기 출력 폴더 `test/e2e/.out/dist-rN`).

공통으로 읽을 것: `AGENTS.md`, `docs\gate2a\00_design_dual_mode.md`(끝의 [개정 1]·[개정 2] 포함 — 이것이 기준), `docs\ORCHESTRATION.md` 6절(결정 D-010~D-017).

## R3 — 보정 엔진·독립 비교 검증기 재검증 (엔진을 만들지 않은 모델)
R1 검수 뒤에 정의 세 가지가 바뀌었다. R1의 독립 전수 계산(`app\test\review\r1_lib.mjs`)은 옛 정의라서 지금은 어긋난다. 새 정의로 독립 계산을 다시 맞추고 전체를 다시 대조한다.
1. **바뀐 정의**
   - D-016: 실제 남녀 수 허용 폭 = `max(genderTolerance, sizeTolerance)`.
   - 개정 2: 성적 변화량 = 반마다 `|새 성적 합 − 기초 평균 × 새 유효 학생 수|`의 합(기초에 유효 성적이 없던 반은 0).
   - D-017: 지도 부담 집중은 고르게 나눴을 때보다 **많은** 반만(−3: `n·t − T·s ≥ n`, 음수 등급: `≥ 2n`. n=전체 인원, s=반 인원, T=전체 해당 학생, t=반 해당 학생).
   - 개정 1: 반 평균 제한 해제는 `limitAcademic:false`로만. 정원은 기초 인원 ± 2.
2. **할 일**: `r1_lib.mjs`를 새 정의로 고친 사본(`r3_lib.mjs`)을 만들고 `r1_exhaustive`·`r1_soft`·`r1_compare`·`r1_edges`·`r1_tiebreak`·`r1_hard`·`r1_softtime`·`r1_worker`에 해당하는 대조를 다시 돌린다(스크립트는 `r3_*.mjs`로 복사해 고쳐도 된다). 확인할 것:
   - 소규모 전수 대조: 상태, 이동 수, `proven`일 때 실제 최솟값과 같은지, 사전식 동률(새 문제 수 → 변화량)까지. JS 단독과 HiGHS 양쪽.
   - 거짓 증명·거짓 불가능 0건인지. `tieBreakProven`·`TIME_LIMIT`·`partial` 표시가 정직한지.
   - 2단계: 한도 초과, 문제 수가 줄지 않는 이동, 새 문제를 만드는 이동, 꺼 둔 종류를 푸는 이동이 없는지.
   - `compareToBase`의 수치·교환 묶음·근거가 실제와 같은지, 근거에 등급·성적·메모가 없는지.
   - F1에서 새로 생긴 `app\src\core\engine\repair\diagnosis.mjs`: 불가능 원인 묶음이 정말 "함께 지킬 수 없는 묶음"인지(그 조건들만 남겨도 불가능하고, 하나를 빼면 가능해지는지) 소규모 전수로 확인. `partial` 처리.
   - 학급 번호 대칭 처리를 쓰지 않는지(번호만 돌린 자료에서 같은 결과).
   - 필수 시나리오 1~8(설계 6절)이 단위 시험 `app\test\unit\repair_engine.test.mjs`에 실제로 고정돼 있는지 대조표로.
   - 학년 규모 시간: `node test/bench/repair_bench.mjs` + 어려운 자료(`r1_hard`류) 기본 10초에서의 상태·증명 여부.
3. 보고: `docs\reports\g2a-review-r3-engine.md` — 결함(심각도·재현 명령·기대/실제·고칠 방향), 확인 내역 표, 마지막 줄 `판정: 통과` 또는 `판정: 수정 필요(치명 n, 중요 n, 경미 n)`.

## R4 — 화면·상태 통합 검수 (화면을 만들지 않은 모델)
대상: `app\src\ui\state\{appStore,teacherText,demoData}.mjs`, `app\src\ui\components\{ModeChooser,BasePlanImport,BaseDiagnosis,RepairCriteriaPanel,RepairDashboard,StatusBanner}.jsx`, `app\src\ui\screens\{S0Home,S1Setup,S3Collect,S4Dashboard,S5Editor,S9Finalize}.jsx`, `app\src\ui\tutorial\**`, 시험 `repair_store.test.mjs`·`tutorial.test.mjs`·`test\e2e\**`. 보고서 `docs\reports\g2a-w3-ui-store.md`, `g2a-f3-ui-followup.md`, `g2a-w4-tutorial.md`, `g2a-w4-e2e.md`의 주장을 믿지 말고 확인한다.
1. **화면 문장이 계산 결과와 어긋나는 곳**: "확인되었습니다"는 `proven`일 때만, 유지/변경 수·비율·반별 전후·학생별 전후가 `compareToBase`와 같은지, 근거 문장이 `reasons`에서만 나오는지(교육적 사유를 지어내지 않는지), `UNKNOWN`과 `INFEASIBLE`이 섞이지 않는지, 알고리즘 용어 노출.
2. **상태 전이**: 방식 선택·변경(편성안이 있을 때 잠금, 보정→전체 자동 시 기초 배정안 처리), 기초 배정안 다시 가져오기(예전 안 stale), 보정 기준 변경(stale), 직접 고친 뒤 현황판 재계산, 실행 취소, 계산 중 취소(Worker 종료), 협의회 중 동작, 확정·확정 해제.
3. **저장·복원**: 작업 파일 저장→불러오기 뒤 방식·기초 배정안·보정안 메타(`proven`·`tieBreakProven` 등)·현황판 수치가 같은지. 옛 작업 파일(새 필드 없음)이 전체 자동으로 그대로 열리는지.
4. **전체 자동 회귀**: 방식이 `full`일 때 `generate`·`acceptResult`·내보내기·균형표가 이번 변경 전과 같게 동작하는지(`git diff`로 공통 경로 변경을 읽고, 위험한 곳은 스크립트로). `MetricsTable`의 `warningText` 변경이 뜻을 바꾸지 않았는지.
5. **개인정보**: 담임 배포 파일·담임 화면·참여자 화면·전자칠판·게시용 출력·기록(log)·오류 문장에 기초 배정 반·석차·관계·등급이 새는 곳. 외부 요청 0. 튜토리얼 샌드박스가 실제 작업 자료를 건드리지 않고 되돌리는지.
6. **튜토리얼**: 세 트랙이 실제 화면 요소와 맞는지, 문구가 과장하지 않는지("최적" 단정 금지), 보정 트랙 샌드박스 자료가 결정적이고 `validateProject`를 통과하는지.
7. **E2E의 빈틈**: 필수 시나리오 9~12(설계 6절) 가운데 E2E·단위 시험 어디에도 고정되지 않은 것.
8. 보고: `docs\reports\g2a-review-r4-ui.md` — 형식은 R3과 같다.

## R5 — 전체 교차 리뷰 (제3의 모델)
이번 변경 전체(`git -C C:\Users\JWK\projects\class-assignment diff` + 새 파일 `git status --short`)를 작업 지시서 관점에서 읽는다. 세부 재현보다 **놓친 것**을 찾는다.
- 지시서 요구: 보정 방식은 기초 배정을 최대한 유지하고 변경 학생 수를 가장 먼저 줄인다 / 필수 조건을 스스로 풀지 않는다 / 임의 가중치로 대규모 재편성하지 않는다 / 불가능·시간 초과·기준에 막힘을 구분한다 / 증명되지 않으면 최적이라 하지 않는다 / 근거는 실제 계산에서만 / 두 방식이 공통 기능을 한 코드로 쓴다 / 전체 자동은 회귀 없음 / 학급 번호 대칭 처리가 보정에서 잘못 쓰이지 않는다 / 개인정보는 외부로 나가지 않는다 / 교사에게 알고리즘 용어·가중치를 보이지 않는다.
- 설계 문서와 코드가 어긋난 곳, 죽은 코드·중복 구현(두 방식이 두 벌로 갈라진 곳), 위험한 기본값, 문서에 없는 가정, 시험이 약한 곳.
- 교사가 직접 결정해야 하는데 프로그램이 정해 버린 것.
- 보고: `docs\reports\g2a-review-r5-cross.md` — 지적마다 심각도(치명/중요/경미)·파일과 줄·근거·고칠 방향. 마지막 줄에 판정.
