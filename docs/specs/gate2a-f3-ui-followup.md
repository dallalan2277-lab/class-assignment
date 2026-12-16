# Gate 2A 수정 명세 — F3: 화면·상태 보완 (엔진·가져오기 수정 반영)

## 1. 목적
화면 통합(W3) 뒤에 엔진(F1)·가져오기(F2)가 고쳐지면서 생긴 새 필드·새 문제 코드·새 선택 인자를 화면에 연결하고, 총괄 검수에서 나온 화면 보완점을 고친다.

## 2. 읽을 것
- `C:\Users\JWK\projects\class-assignment\AGENTS.md`
- `docs\gate2a\00_design_dual_mode.md` (특히 [개정 1]·[개정 2])
- `docs\reports\g2a-w3-ui-store.md`(지금 화면 상태), `docs\reports\g2a-f1-engine-fix.md`(엔진 추가 필드), `docs\reports\g2a-f2-baseplan-fix.md`(새 문제 코드·선택 인자), `docs\gate2a\01_repair_engine.md`, `docs\gate2a\02_baseplan_import.md`

## 3. 고칠 것
### 3-1. 기초 배정 가져오기 화면 (`BasePlanImport.jsx`, `appStore.importBasePlanInput`)
- 새 문제 코드가 교사가 **고를 수 있는 단추**와 함께 보여야 한다. 고른 값은 `baseImport`에 기억하고 같은 파일을 다시 읽는다(파일을 다시 고르게 하지 않는다).
  - `SHEET_TITLE_CLASS_MISMATCH` → [시트 이름을 따르기] / [표 제목을 따르기] (`parseBasePlan`의 `classLabelFrom: 'sheet' | 'title'`)
  - `SHEET_HEADER_UNREADABLE` → [이 시트 빼고 읽기] (`skipSheets: [시트 이름]`). 빼기로 한 시트 이름은 읽은 결과에 계속 보이게 한다(어느 반이 빠졌는지 교사가 알 수 있게).
  - `TARGET_CLASS_COLUMN_DUPLICATE` → 열 맞춤 표를 펼쳐 기초 배정 반 열을 고르게 안내.
  - `ID_SEAT_MISMATCH` → 고를 단추 없음. 시트·줄 위치와 함께 "파일이나 명단을 고친 뒤 다시 읽어 주세요".
- 어떤 선택도 프로그램이 대신 하지 않는다(기본값으로 조용히 통과 금지).

### 3-2. 보정 방식의 학급 설정 잠금 (`appStore.mjs`)
- 보정 방식이고 기초 배정안이 있으면 `setTargetClassCount`·`setTargetClass`·`setAllClassSizes`가 자료를 바꾸지 않고 `{ ok:false, code:'REPAIR_CLASS_FIXED' }`와 쉬운 안내("새 학급과 정원은 기초 배정안에서 정해집니다. 바꾸려면 기초 배정 파일을 다시 가져와 주세요.")를 돌려준다. (`validateProject`가 `BASE_CAPACITY_MISMATCH`로 막기 전에 화면에서 먼저 막는다.)

### 3-3. 보정 기준 패널 (`RepairCriteriaPanel.jsx`, `teacherText.mjs`)
- **[D-016]** 실제로 적용되는 남녀 수 허용 폭은 `max(남녀 수 허용 폭, 인원 허용 폭)`이다(`resolveCriteria`가 계산, 교사가 고른 원래 값은 `criteria.requested.genderTolerance`). 둘이 다르면 "반 인원을 ±n명까지 허용하면 남녀 수도 ±n명까지 달라질 수 있어, 남녀 수 허용 폭도 ±n명으로 적용합니다."를 보여 주고, 한 줄 요약에도 실제 적용 값을 쓴다.
- **[D-017]** '지도 부담이 몰린 반'은 고르게 나눴을 때보다 **많은** 반만 센다(core는 총괄이 이미 고침). 설명 문구를 "−3 학생 수가 고르게 나눴을 때보다 많을 때 / 음(−) 등급 학생 수가 고르게 나눴을 때보다 2명 이상 많을 때"로 되돌린다. `BaseDiagnosis`·`RepairDashboard`의 관련 문장도 같은 뜻으로 맞춘다. (전체 자동의 균형표 경고 `warningText`가 적은 쪽을 "…명뿐입니다"로 쓰는 것은 그대로 둔다.)
- 접어 둔 "기준 확인·변경" 안에 두 가지 켜고 끄기를 넣는다(교사가 확인·결정할 항목이다): "되도록 떨어뜨리기·함께 두기 요청 풀기"(`resolvePreferred`), "지도 부담 쏠림 줄이기"(`relieveBurden`). 둘 다 끄면 '더 옮기기' 인원 설정은 흐리게.
- `criteria.invalid`에 키가 있으면 "저장된 기준 값이 올바르지 않아 기본값으로 계산했습니다"를 보여 준다.

### 3-4. 보정 결과 표시 (`S3Collect.jsx`, `S4Dashboard.jsx`, `RepairDashboard.jsx`, `StatusBanner.jsx`, `teacherText.mjs`)
- `stages.soft.skipped`에 `TIME_LIMIT`가 있으면 "시간이 모자라 권장 조건·지도 부담 완화는 끝까지 해 보지 못했습니다."와 [시간을 더 주고 다시 보정](예: 30초) 단추.
- 최소 이동 문장은 세 가지를 구분한다: ① `minimality.proven === true` → "꼭 고쳐야 할 문제를 푸는 데 필요한 가장 적은 이동(n명)임이 계산으로 확인되었습니다." ② `proven === false` → "찾은 방법 중 가장 적은 이동입니다. 더 적은 방법이 없다는 것까지는 확인하지 못했습니다." ③ `tieBreakProven === false`는 ①과 함께 "같은 인원을 옮기는 여러 방법 가운데 가장 좋은 것인지는 시간 안에 다 비교하지 못했습니다."를 덧붙인다. **확인되지 않은 것을 '최적'·'최소'라고 쓰지 않는다.**
- `INFEASIBLE`: `diagnosis.conflicts`(서로 함께 지킬 수 없는 조건 묶음)를 조건 하나씩 줄로 보여 주고(학생 이름·관계 종류·반 고정·정원), `diagnosis.teacherDecisions`를 "선생님이 결정할 일" 목록으로 보여 준다. `diagnosis.baseViolations`는 "기초 배정안의 다른 문제"로 따로 묶는다. `partial === true`면 "원인을 더 좁히지 못했습니다. 아래 조건들 가운데 일부가 서로 부딪칩니다." 프로그램이 조건을 대신 풀지 않는다(해당 설정 화면으로 가는 단추까지만).
- `BLOCKED_BY_CRITERIA`의 가정 계산: `{ sizeTolerance: n }` 문장은 "반 인원·남녀 수를 ±n명까지 허용하면"으로, `{ limitAcademic:false }`는 "반 평균 제한을 두지 않으면"으로. 가정 결과가 `REPAIRED`인 것만 [이 기준으로 바꾸고 다시 보정] 단추를 주고, 몇 명이 움직이는지 함께 쓴다. 옛 표현 `{ academicTolerance:null }` 변환 코드는 남겨 둬도 된다.
- `UNKNOWN`(시간 초과)과 `INFEASIBLE`(불가능 확인)의 문장·색이 뚜렷이 다른지 확인한다.

### 3-5. 세 질문이 화면에서 바로 읽히는지 점검
보정 방식의 S3·S4에서 다음 소제목(또는 같은 뜻의 문장)이 그대로 보이게 한다: "무엇이 문제인가"(기초 배정안 점검) / "누구를 교환하면 해결되는가"(교환 묶음: 학생·전 반→새 반·근거) / "교환 이후 다른 문제는 없는가"(검증: 필수 위반 0건, 새로 생긴 문제, 기준 이탈 여부). 근거 문장은 계산 결과(`comparison.exchanges[].reasons`)만으로 만들고, 교육적 사유를 지어 쓰지 않는다. 이미 되어 있으면 그대로 두고 보고서에 "확인"이라고 적는다.

## 4. 범위
- 고칠 파일: `app\src\ui\components\**`, `app\src\ui\screens\**`(단 `S0Home.jsx`는 제외 — 튜토리얼 워커 담당), `app\src\ui\state\appStore.mjs`(단 튜토리얼 함수 `sandboxState`·`enterTutorialSandbox`·`requestTour`·가이드 준비 처리 부분은 건드리지 않는다 — 튜토리얼 워커가 같은 시간에 고칠 수 있다), `app\src\ui\state\teacherText.mjs`, `app\src\ui\styles\components.css`, `app\test\unit\repair_store.test.mjs`.
- 건드리지 않는 곳: `core\**`, `worker\**`, `src\ui\tutorial\**`, `src\ui\state\demoData.mjs`, `test\e2e\**`, 다른 시험 파일. **기존·새 `data-tour` 값은 지우거나 이름을 바꾸지 않는다**(튜토리얼·E2E 워커가 쓰고 있다). 단추의 보이는 글자를 바꿀 때는 보고서에 전후를 적는다(E2E가 글자로 찾는다).
- 디자인: 기존 디자인 시스템(tokens.css·components.css)과 말투 그대로. 새 색·글꼴·장식 금지. 그림·아이콘을 CSS·SVG 코드로 그리지 않는다. 알고리즘 용어(HiGHS, MILP, LNS, 목적 함수, 가중치 등)를 교사에게 보이지 않는다. 고친 화면은 Impeccable로 점검한다.
- 커밋·푸시 금지. 합성 자료만. 외부 요청 금지. Windows에서는 `npm.cmd`. 실제 창 금지(headless만). 같은 시간에 다른 워커가 `dist`를 쓰므로 브라우저로 확인할 때는 `npm.cmd run build -- --outDir test/e2e/.out/dist-f3 --emptyOutDir`처럼 **자기 출력 폴더**로 빌드한다(`test/e2e/.out/`은 gitignore).

## 5. 완료 기준 (작업 폴더 `C:\Users\JWK\projects\class-assignment\app`)
- `node --test test/unit/repair_store.test.mjs` 전부 통과(3-1~3-4 시험 추가: 새 코드 선택 → 다시 읽기, 정원 잠금, 남녀 허용 폭 안내 값, TIME_LIMIT·proven·tieBreakProven 문장 선택, INFEASIBLE 묶음 문장).
- `node --test "test/unit/*.test.mjs"` 전부 통과(`tutorial.test.mjs`는 다른 워커가 작업 중이라 그 파일만 실패하면 원인만 적는다).
- `npm.cmd run build` 통과.
- 결과 보고 `docs\reports\g2a-f3-ui-followup.md`: 항목별 고친 것, 바뀐 단추 글자 전후, 검증 결과, 남은 문제.
