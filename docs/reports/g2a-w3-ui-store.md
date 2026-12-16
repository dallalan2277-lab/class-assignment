# G2A-W3 보고 — 보정 방식 화면·상태 저장소 연결

작성: 2026-12-16 · 브랜치 `feat/repair-mode` · 커밋하지 않음 · 합성 자료만 사용

## 1. 바꾼 파일

| 파일 | 내용 |
|---|---|
| `app/src/ui/state/appStore.mjs` | `pendingMode`·`baseImport` 상태, 선택자 `mode`·`repairSettings`·`baseDiagnosis`·`baseCompare`·`baseMovedPreview`, 동작 `chooseMode`·`importBasePlanInput`·`clearBaseImport`·`applyBasePlan`·`setRepairSettings`·`applyWhatIf`·`runRepair`(RUN_REPAIR 연결, 결과 → 편성안 `${generationId}-R`). `applyRoster({mode})`, `ctx.baseStale`, 교사용 내보내기에 `changeRows` 전달, 샌드박스 보관 필드 추가, 가이드 `planReady`가 방식에 따라 보정·편성 중 하나를 실행 |
| `app/src/ui/state/teacherText.mjs` | 보정 근거 문장(`repairReasonText`·`changeRowsOf`), 교환 종류·기준 요약·가정 계산·기준 이탈·충돌 문장 |
| `app/src/ui/components/ModeChooser.jsx` (새) | 편성 방식 카드 2개. 편성안이 있으면 고르지 않은 카드를 잠금. 보정 → 전체 자동으로 바꿀 때 확인 창 |
| `app/src/ui/components/BasePlanImport.jsx` (새) | 기초 배정 파일 고르기·붙여넣기, 읽은 결과, 문제 목록(시트·행 위치 포함), 접어 둔 열 맞춤 표, 시작·결합·바꾸기 버튼 |
| `app/src/ui/components/BaseDiagnosis.jsx` (새) | 필수 위반·권장 충돌·지도 부담 진단 |
| `app/src/ui/components/RepairCriteriaPanel.jsx` (새) | 보정 기준 한 줄 요약과 접어 둔 "기준 확인·변경" |
| `app/src/ui/components/RepairDashboard.jsx` (새) | S4 요약·유지/변경 막대·문제 표·교환 묶음·검증·반별 전후 표·학생별 변경 표 |
| `app/src/ui/components/StatusBanner.jsx` | `OneClickStatus`에 `readyText` 추가, `StaleBanner`에 기초 배정안이 바뀐 경우와 보정 문구 추가 |
| `app/src/ui/components/HeaderNav.jsx` | 보정 방식이면 단계 이름을 '② 수합·자동 보정'으로 표시 |
| `app/src/ui/components/MetricsTable.jsx` | `warningText`: 기대값보다 **적은** 반은 "몰려 있습니다" 대신 "…명뿐입니다"로 표시(7절 참고) |
| `app/src/ui/screens/S0Home.jsx` | 담당자 카드 설명 문구만 수정 |
| `app/src/ui/screens/S1Setup.jsx` | 방식별 화면: 보정 = 방식 카드 → 기초 배정 가져오기(명단만 먼저 가져오기는 접어 둠) → 읽기 전용 학급 표 → 배포. 전체 자동 = 기존 화면 위에 방식 카드 |
| `app/src/ui/screens/S3Collect.jsx` | "4. 기초 배정안 점검과 자동 보정" 영역: 진단, 기준, 진행·취소, 결과별 안내와 가정 계산 버튼 |
| `app/src/ui/screens/S4Dashboard.jsx` | REPAIRED·NO_CHANGE_NEEDED 상태 문장, `RepairDashboard`, 보정 방식에서는 [다시 점검·보정] 버튼 |
| `app/src/ui/screens/S5Editor.jsx` | 학생 카드 "· 기초 ○반", 미리보기 "기초 배정과 달라지는 학생 수 a명 → b명" |
| `app/src/ui/screens/S9Finalize.jsx` | "기초 배정안 대비: K명 유지 · M명 변경", 출력 안내 문장 |
| `app/src/ui/styles/components.css` | `.mode-card`·`.keep-bar` (기존 토큰만 사용, `tokens.css` 값은 바꾸지 않음) |
| `app/test/unit/repair_store.test.mjs` (새) | 22건 |

core/**, worker/**, tutorial/**, test/e2e/**, 기존 시험 파일은 바꾸지 않았다.

## 2. 검증 (작업 폴더 `app`)

- `node --test test/unit/repair_store.test.mjs` → `ℹ tests 22 · pass 22 · fail 0`
- `node --test "test/unit/*.test.mjs"` → `ℹ tests 327 · pass 327 · fail 0` (종료 코드 0). 작업 도중에는 `repair_engine.test.mjs` 2건이 실패했다. 다른 워커가 core를 고친 뒤 모두 통과했다.
- `npm.cmd run build` → `✓ built`. 경고는 index 청크가 500kB를 넘는다는 것 하나뿐이다(전부터 있던 것).
- Impeccable `detect --json`(새 컴포넌트 5개 + S1·S3·S4 + components.css) → `[]`
- 1280×720 headless 촬영(S1 3가지 상태, S3, S4, S5, S9): 가로 넘침 없음(scrollWidth = 1280), 콘솔 오류 0건. 합성 136명 자료에서 결과는 REPAIRED, 8명 이동이었다.
- 기존 E2E `node test/e2e/full_flow.spec.mjs`(headless) → `시나리오 3/14 통과 · 외부 요청 0 · 콘솔 오류 0 · 예외 0` (3절)

## 3. E2E에서 깨지는 시나리오와 원인 (고치지 않음, 다음 워커 몫)

| 시나리오 | 원인 | 고치는 방법 |
|---|---|---|
| E1·E2, FN, HX | 방식을 고르기 전 기본 화면이 **보정**이 되었다. 명단 가져오기가 접힌 `<details>`("기초 반편성안이 아직 없어요") 안으로 들어가, '학생 N명을 읽었습니다'가 숨겨진 채 기다린다. | 시나리오 시작에서 `[data-tour="s1-mode-full"]`을 누른다. |
| E3, T1, E5, E6, FX | 앞 시나리오에서 만든 프로젝트에 기대므로 연쇄로 실패한다. | 위와 같다. |
| E4 | 보정 방식 프로젝트에서는 S3에 `s3-btn-oneclick`이 없다(`s3-btn-repair`가 대신 있다). | 위와 같다(전체 자동을 고르면 그대로 있다). |
| SEL | '담당자 작업으로 돌아가기' 버튼을 못 찾는다. 앞 실패로 프로젝트가 없어서다. | 위와 같다. 계약 목록에 새 data-tour(4절)를 더할지는 다음 워커가 정한다. |
| T2(담임 가이드) | `s2-first-unreviewed`가 "not stable"이라 눌리지 않는다. S2와 담임 화면은 바꾸지 않았다. | 이번 변경 전에도 실패했는지는 확인하지 못했다(다른 워커가 같은 작업 폴더를 쓰고 있어 stash로 되돌려 볼 수 없었다). |

## 4. data-tour

새로 붙인 것: `s1-mode-chooser`, `s1-mode-repair`, `s1-mode-full`, `s1-import-baseplan`, `s3-base-diagnosis`, `s3-repair-criteria`, `s3-btn-repair`, `s4-repair-summary`, `s4-repair-exchanges`, `s4-repair-verify`, `s4-repair-class-table`

- 보정 방식에서는 기존 `s1-class-settings`를 읽기 전용 학급 표에 다시 쓴다.
- 기존 값은 지우거나 이름을 바꾸지 않았다. 다만 보정 방식 화면에서 보이지 않는 것이 있다: `s1-import-scores`, `s3-btn-oneclick`, `s4-btn-more-candidates`. "명단 먼저" 경로에서는 `s1-import-roster`가 접힌 `<details>` 안에 있다. 전체 자동에서는 모두 그대로 보인다.
- 기초 배정안을 아직 진단할 수 없을 때도 빈 자리에 `s3-base-diagnosis`를 두어, 가이드가 가리킬 대상이 사라지지 않게 했다.

## 5. 설계와 달라진 점

1. **`pendingMode`**: 프로젝트를 만들기 전에 고른 방식을 기억해 두는 상태를 더했다. 아직 고르지 않았을 때 화면은 보정 방식을 보여 준다. 저장된 값이 없는 옛 작업 파일은 설계대로 전체 자동(`'full'`)으로 열린다.
2. 보정 → 전체 자동으로 바꾸면 `baseAssignment`를 지운다(확인 창을 거친다). 편성안이 하나라도 있으면 방식을 바꿀 수 없다(`HAS_PLANS`).
3. 기초 배정안을 다시 가져오면, 예전 안은 `planMeta.baseHash`가 지금 기초 배정안의 지문과 다른지로 알아본다(`ctx.baseStale`). 설정 변경으로 생기는 stale과 같은 배너를 쓰고, 이유만 다르게 적는다.
4. 보정 기준을 바꾸면 이미 만든 보정안이 stale이 된다. 전체 자동에서 설정을 바꿨을 때와 같은 규칙이다.
5. 보정 방식에서는 성적 구역, 우선순위, 남녀 수 규칙 설정을 감췄다. 기초 배정안이 이미 정해 둔 것이기 때문이다.
6. `resolvePreferred`·`relieveBurden` 토글은 화면에 두지 않았다. 기본값(켜짐)을 그대로 쓰고, 설정 항목을 늘리지 않으려고 뺐다.
7. 반 평균 "제한 없음"은 [개정 1]대로 `limitAcademic:false`로만 저장한다. 가정 계산의 `{academicTolerance:null}` 제안도 `{limitAcademic:false}`로 바꿔 적용한다.
8. 두 번째 보정안부터 라벨에 붙는 차수 "(N차)"는 **편성안을 만든 보정 기록 수**로 센다. 막힌 시도는 세지 않는다.
9. `OneClickStatus`에 `readyText`를 더했고, `StaleBanner`의 설정 문장을 "학급 수·정원·성비·우선순위·보정 기준 같은 설정이…"로 넓혔다.
10. Impeccable: PRODUCT.md가 없어 init은 하지 않았다. 기존 디자인 시스템(page/section/panel/banner/table/btn/role-card/seg/badge)을 기준으로 방향만 점검했다. 그림과 아이콘은 쓰지 않았다.

## 6. core 결함 (core는 고치지 않음)

1. **지도 부담 집중이 '적은 쪽'까지 센다.** 설계 4.1과 9절은 "−3 학생이 고른 배분보다 **많을** 때, 음수 등급 학생이 2명 이상 **많을** 때"라고 적는다. 그런데 `repairCheck.mjs`의 `diagnoseBase`가 그대로 가져다 쓰는 `validator.mjs`의 `excessOf`(170행)는 `Math.max(0, count − ceil(e), floor(e) − count)`로 양쪽 차이를 잰다. 그래서 −3 학생이 0명인 반도 '지도 부담 집중' 1건으로 세어지고, 2단계 완화와 BURDEN_RELIEVED 근거에도 이 값이 들어간다.
   - 재현: 합성 136명, 4반. 등급을 차례로 돌려 배치하고 필수 분리 2쌍을 넣은 기초 배정안을 가져온다. S3 진단에 "4반에 −3 학생이 0명…"이 '지도 부담이 몰린 반'으로 나온다.
   - 화면 쪽 대응: `warningText`가 적은 쪽은 "…명뿐입니다"로 쓰고, 기준 설명도 "많거나 적을 때"로 바꿨다. 다만 묶음 제목 '지도 부담이 몰린 반'과 건수는 core 값을 따른다. 설계대로 많은 쪽만 셀지, 지금처럼 양쪽을 셀지는 총괄이 정해야 한다.
   - 같은 문장 오류("0명 몰려 있습니다")는 전체 자동의 기존 S4 균형표 경고에도 있었고, 이번 `warningText` 수정으로 함께 고쳐졌다.

## 7. 남은 문제

- E2E 3/14. 원인과 고치는 방법은 3절에 있다. T2의 원인은 확인하지 못했다.
- 촬영과 `repair_store` 시험은 HiGHS 없이(`loadHighs:false`) 돌렸다. 그래서 S4의 "최소 이동이 증명되었습니다" 문장이 실제로 나오는 경우는 화면에서 확인하지 못했다(`minimality.proven` 값에 따라 문장을 고르는 코드만 있다).
- index 청크 500kB 경고는 전부터 있던 것이다. 보정 UI 코드를 따로 불러오는 청크로 나눌지는 정하지 않았다.
- 6절의 지도 부담 정의를 어느 쪽으로 정하느냐에 따라 '지도 부담이 몰린 반' 제목과 기준 설명 문구를 다시 맞춰야 한다.
