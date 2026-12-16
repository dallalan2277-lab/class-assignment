# Gate 2A 작업 명세 — W3: 화면·상태 통합 (편성 방식 선택 · 기초 배정 가져오기 · 점검·자동 보정 · 보정 결과 현황판)

## 1. 목적
1단계에서 만든 core 모듈(보정 엔진, 독립 비교·검증기, 기초 배정 가져오기, 스키마·내보내기)을 화면과 상태 저장소에 연결해, 교사가 **기존 반편성안 보정(추천)** 과 **전체 자동 반편성** 두 방식을 한 프로그램에서 쓸 수 있게 한다. 담임 입력·수합·직접 고치기·협의회·확정·출력은 두 방식이 같은 화면·같은 코드를 쓴다(두 벌 금지).

## 2. 먼저 읽을 것 (직접 읽는다)
- `C:\Users\JWK\projects\class-assignment\AGENTS.md`
- `C:\Users\JWK\projects\class-assignment\docs\gate2a\00_design_dual_mode.md` — **단일 기준**
- 1단계 산출물과 보고: `docs\gate2a\01_repair_engine.md`, `docs\gate2a\02_baseplan_import.md`, `docs\reports\g2a-w1-repair-engine.md`, `docs\reports\g2a-w2-baseplan-io.md`, 그리고 실제 코드 `app\src\core\engine\repair\index.mjs`, `app\src\core\validator\repairCheck.mjs`, `app\src\core\importers\basePlan.mjs`, `app\src\core\schema\schema.mjs`, `app\src\core\exporters\excel.mjs`, `app\src\worker\engine.worker.mjs`
- 기존 화면·상태: `app\src\ui\state\appStore.mjs`, `teacherText.mjs`, `lookups.mjs`, `app\src\ui\screens\S0Home.jsx`·`S1Setup.jsx`·`S3Collect.jsx`·`S4Dashboard.jsx`·`S5Editor.jsx`·`S9Finalize.jsx`, `app\src\ui\components\*`, `app\src\ui\styles\*`

## 3. 범위 — 아래만 만들거나 고친다
- `app\src\ui\state\appStore.mjs`, `teacherText.mjs`, `lookups.mjs`
- `app\src\ui\screens\S1Setup.jsx`, `S3Collect.jsx`, `S4Dashboard.jsx`, `S5Editor.jsx`, `S9Finalize.jsx`, (문구만) `S0Home.jsx`
- `app\src\ui\components\*` (새 컴포넌트 추가 가능: 예 `ModeChooser.jsx`, `BasePlanImport.jsx`, `RepairCriteriaPanel.jsx`, `BaseDiagnosis.jsx`, `RepairDashboard.jsx`), `HeaderNav.jsx`, `StatusBanner.jsx`
- `app\src\ui\styles\components.css`(기존 토큰만 사용. `tokens.css`의 값은 바꾸지 않는다)
- `app\test\unit\repair_store.test.mjs` (새) — 상태 저장소 시험
- `docs\reports\g2a-w3-ui-store.md` (새)

**건드리지 않는다**: `core/**`·`worker/**`(버그를 찾으면 고치지 말고 보고서 "core 결함"에 재현 방법과 함께 적는다. 화면 연결에 꼭 필요한 작은 export 추가만 예외이고 보고서에 적는다), `src\ui\tutorial\**`·`test\unit\tutorial.test.mjs`·`test\e2e\**`(다음 단계 워커 담당). 기존 `data-tour` 값은 지우거나 이름을 바꾸지 않는다(튜토리얼 계약).

## 4. 디자인 방향 (새 화면 요소를 만들기 전에 Impeccable 스킬로 점검할 것)
- 지금 디자인 시스템(`tokens.css`·`components.css`의 `page`·`section`·`panel`·`banner`·`table`·`btn`·`role-card` 등)과 말투를 그대로 잇는다. 새 색·새 글꼴·새 장식을 들이지 않는다. 그림(아이콘 포함)을 코드로 그리지 않는다.
- 교사에게 알고리즘 용어·내부 가중치를 보이지 않는다(쓰지 않을 말: 목적함수, 휴리스틱, 정수계획, HiGHS, 해밍 거리, 가중치, 벌점). 숫자는 "명", "건", "등"처럼 단위를 붙인다.
- 보정 방식의 화면은 세 질문에 바로 답하도록 짠다: **무엇이 문제인가? / 누구를 바꾸면 풀리는가? / 바꾼 뒤 다른 문제는 없는가?**
- 설정 항목을 늘리지 않는다. 보정 기준은 한 줄 요약 + 접어 둔 "기준 확인·변경"으로 둔다.
- 노트북 화면(1280×720)에서 가로 넘침·겹침이 없어야 하고, 기존 접근성 수준(키보드 조작, `aria-*`, 색만으로 구분하지 않기, 명도 대비)을 지킨다.

## 5. 요구 사항
### 5.1 편성 방식 선택 (S1 첫 화면)
- 프로젝트가 아직 없을 때 S1 맨 위에서 두 방식을 고른다. 문구는 그대로 쓴다.
  - **기존 반편성안 보정 (추천)** — "평가 담당자가 작성한 반편성 엑셀을 바탕으로 문제 조합을 해결하고 기존 배정을 최대한 유지합니다."
  - **전체 자동 반편성** — "학생 명단과 성적, 담임교사 입력 정보를 바탕으로 새로운 반편성안을 자동으로 생성합니다."
- 고른 방식은 `project.assignmentMode`에 저장한다. 편성안을 아직 만들지 않았으면 방식을 바꿀 수 있다(바꾸면 어떻게 되는지 한 줄 안내). 편성안이 있으면 바꾸지 못한다(이유 안내).
- 옛 작업 파일(필드 없음)은 전체 자동 반편성으로 열린다.
- **전체 자동 반편성을 고르면 그 뒤 화면·동작은 지금과 완전히 같다.**

### 5.2 보정 방식의 준비 (S1)
- ① **기초 반편성 엑셀 가져오기**: 파일 고르기/붙여넣기 → 읽은 결과(양식: 한 시트 / 반별 시트, 열 맞춤 표와 수동 변경, 학생 수, 새 반별 인원·남녀 수, 석차 또는 성적 중 무엇을 읽었는지, 문제 목록) → 오류가 없을 때만 [이 내용으로 시작]. 이 한 번으로 명단·현재 학급·석차/성적·새 학급·기초 배정안이 만들어진다.
- "기초 반편성안이 아직 없어요 — 명단만 먼저 가져오기": 기존 명단 가져오기로 시작해 배포·수합을 먼저 진행하고, 기초 배정안은 나중에(S1 또는 S3에서) 결합한다. 이때 `rosterVersion`·학생 ID가 바뀌지 않아 이미 받은 제출이 그대로 유효해야 한다.
- 문제(동명이인·중복·누락·이름 불일치 등)는 줄 위치와 함께 보여 주고, 오류가 있으면 반영하지 않는다. 알아서 고치지 않는다.
- 새 학급 설정은 기초 배정안에서 온 반 이름·인원을 읽기 전용 표로 보여 준다(반 수·정원 직접 입력란 대신). 학급 고정·배포 파일 만들기는 지금 그대로.
- **기초 배정안 다시 가져오기**는 확인을 받은 뒤에만 원본을 바꾸고, 이미 만든 보정안이 있으면 "예전 기초 배정안으로 만든 안"임을 표시한다(기존 `settingsChanged`/stale 표시 재사용).

### 5.3 점검과 자동 보정 (S3)
- 제출 받기·수합 현황·관계 충돌 검토는 두 방식 공통(지금 그대로).
- 보정 방식에서는 넷째 구역이 **"기초 배정안 점검과 자동 보정"** 이 된다.
  - 기초 배정안이 없으면 여기서 가져올 수 있다(5.2와 같은 컴포넌트).
  - 수합이 끝나면(`createSnapshot` 가능) `diagnoseBase` 결과를 보여 준다 — **무엇이 문제인가?**: 꼭 고쳐야 할 문제(필수 위반) N건의 목록(학생 이름·반·관계 종류), 권장 조건 충돌 M건, 지도 부담이 몰린 반. 문제가 없으면 "기초 배정안에 꼭 고쳐야 할 문제가 없습니다".
  - **보정 기준** 한 줄 요약과 접힌 변경 패널: 반별 인원(그대로 / ±1명 / ±2명), 반별 남녀 수(그대로 / ±1명 / ±2명), 반 평균 석차(성적) 허용 폭(자동 기본값의 실제 숫자 표시, 직접 입력), 권장 조건·지도 부담 완화를 위한 추가 이동(하지 않음 / 최대 N명), 지도 부담 집중의 기준 설명(읽기 전용). 값은 `project.repairSettings`에 저장한다. **설계 [개정 1]**: 인원 허용 폭을 바꿔도 새 학급의 최소·최대 인원(필수 정원 = 기초 인원 ± 2명, `REPAIR_CAPACITY_SLACK`)은 바꾸지 않는다. 반 평균 제한을 끄는 것은 `limitAcademic: false`로만 저장한다(`academicTolerance: null`은 언제나 "자동"). 엔진 쪽 `limitAcademic` 처리와 `whatIf.change`의 `{ limitAcademic: false }`는 지금 다른 워커가 고치는 중이니, 화면은 설계 문서의 모양대로 만들고 `whatIf.change`를 `repairSettings`에 그대로 합쳐 넣으면 되게 한다(옛 표현 `{ academicTolerance: null }`이 오면 `{ limitAcademic: false }`로 읽는 방어 코드 한 줄 허용).
  - **[자동 보정]** 버튼 → Worker `RUN_REPAIR` → 진행 표시·취소 → 결과.
- 결과 처리
  - `REPAIRED`: 보정안을 기존 `PlanVersion`으로 만들고(`createPlan`, 라벨 "보정안" / 다시 하면 "보정안(2차)") 결과 화면(S4)으로. 생성 기록(`generations`)에 방식·상태·증명 여부·기준을 남겨 작업 파일 저장·불러오기 뒤에도 보이게 한다.
  - `NO_CHANGE_NEEDED`: 기초 배정안과 같은 편성안(라벨 "기초 배정안 그대로")을 만들고 "옮길 학생이 없습니다"를 알린다.
  - `INFEASIBLE` / `BLOCKED_BY_CRITERIA` / `UNKNOWN` / `NOT_READY`: 편성안을 만들지 않는다. 엔진 `diagnosis`의 충돌 원인과 교사가 정할 일을 쉬운 문장으로 보여 준다. 세 상태를 서로 다른 문장으로 구분한다(불가능이 확인됨 / 정한 기준 안에서는 불가능 — 기준을 넓히면 어떻게 되는지(`whatIf`) / 시간 안에 못 찾음 — 불가능이 확인된 것은 아님). `whatIf` 항목마다 "이 기준으로 바꾸고 다시 보정" 버튼을 두되, **교사가 눌러야만** 기준이 바뀐다.
- 필수 조건은 어떤 경우에도 스스로 풀지 않는다는 안내를 유지한다.

### 5.4 보정 결과 현황판 (S4, 보정 방식)
현황판은 언제나 `compareToBase(기초 배정안, 지금 편성안)`을 다시 계산해 그린다(직접 고친 뒤에도 그대로 맞아야 한다). 맨 위에 둔다.
- 한눈 요약: "전체 140명 중 134명은 기초 배정 그대로, 6명을 바꿨습니다(유지 95.7%)" + 유지/변경 비율 막대.
- **무엇이 문제였나**: 기초 배정안의 필수 위반·권장 충돌·지도 부담 집중 건수 → 해결된 건수 / 남은 건수.
- **누구를 바꿨나**: 교환 묶음별 목록(맞교환·순환·연쇄·이동). 각 학생의 기초 반 → 지금 반, 근거(검증기가 계산한 `reasons`만), 함께 바꾼 상대(`counterpart`)는 "인원·남녀 수·석차 균형을 맞추려고 함께 바꾼 학생"으로 표시. 등급·석차 값은 문장에 넣지 않는다.
- **바꾼 뒤 다른 문제는 없나**: 독립 검증 결과(필수 조건 위반 0건 / 새로 생긴 문제 0건 / 남아 있는 권장 조건 충돌 목록 / 보정 기준 이탈 여부).
- 최소 이동 표시: 증명됐으면 "이보다 적게 옮겨서는 풀 수 없음이 확인됐습니다", 아니면 "찾은 방법 중 가장 적게 옮긴 안입니다(더 적은 방법이 없다는 확인은 아닙니다)". 직접 고친 뒤에는 이 문장을 보정 직후 상태에만 해당한다고 밝힌다.
- 반별 전후 표: 인원, 남/여, 평균 석차(또는 성적), 등급 −3~+3 분포 — 기초 → 지금, 달라진 칸 표시.
- 학생별 변경 표: 이름, 이전 반·번호, 기초 배정 반, 지금 반, 근거.
- 기존 등급 분포 막대·지표 표는 그대로 쓴다. 보정 방식에서는 [비교할 안 더 만들기(2~3안)] 대신 [다시 점검·보정](S3로)을 둔다. [직접 고치기]·[협의회 열기]·[최종 확정으로]는 공통.

### 5.5 직접 고치기·확정·출력 (공통 화면에 최소 추가)
- S5: 기초 배정과 반이 달라진 학생 카드에 "기초 ○반" 표시(글자 포함, 색만으로 구분하지 않기). 미리보기에 "기초 배정과 달라지는 학생 수 a명 → b명" 한 줄.
- S9: 확정 전 검증 요약에 기초 배정 대비 유지/변경 수. 교사용 내보내기에 `기초 배정 반`·`변경` 열과 `변경 내역` 시트(근거 문장은 현황판과 같은 내용)를 넣는다. 게시용은 그대로.
- 협의회(S6~S8)·참여자 화면에는 기초 배정안·근거를 보내지 않는다(기존 프로젝션 그대로).

### 5.6 상태 저장소
- 새 동작(이름은 조정 가능): `chooseMode`, `importBasePlanInput`, `applyBasePlan`(파일로 시작 / 기존 프로젝트에 결합), `setRepairSettings`, `runRepair`, `cancelRun` 재사용. 새 선택자: `selectors.mode(state)`, `selectors.baseDiagnosis(state)`, `selectors.baseCompare(state, planId)`(캐시).
- `generate`(전체 자동)는 그대로 두고, 보정 방식에서는 화면이 `runRepair`를 부른다. 두 방식이 편성안 등록(`putPlans`)·기록·저장 경로를 같이 쓴다.
- 작업 파일 저장 → 불러오기 뒤에도 방식·기초 배정안·보정 기준·보정안·보정 기록이 그대로여야 한다.
- 튜토리얼 샌드박스(`enterTutorialSandbox`/`exitTutorialSandbox`)가 새 상태 필드까지 통째로 보관·복원해야 한다. `sandboxState`는 `project.assignmentMode`·`baseAssignment`가 든 가상 자료도 받을 수 있어야 한다(다음 단계에서 보정 방식 체험 자료를 넣는다).

## 6. 시험
- `app\test\unit\repair_store.test.mjs`: 방식 선택 → 기초 배정 파일로 시작 → 가상 제출 수합 → 진단 → 자동 보정(가짜 Worker: `setEngineFactory`로 `createEngineHandler` 연결) → 편성안 등록 → `baseCompare` 수치 = `compareToBase` 직접 계산 → 직접 맞교환 뒤 수치 갱신 → 확정 → 교사용 내보내기 내용이 편성안·기초 배정과 일치 → 작업 파일 저장·불러오기 왕복. 명단 먼저 경로(제출을 받은 뒤 기초 배정 결합 — 제출 유지). 상태 3종(INFEASIBLE·BLOCKED_BY_CRITERIA·UNKNOWN)에서 편성안이 만들어지지 않음. 전체 자동 방식 회귀(기존 `generate` 흐름).
- 기존 단위 시험 전체: `node --test "test/unit/*.test.mjs"` 전부 통과. (기존 시험이 새 방식 선택 화면 때문에 깨지면 화면 쪽을 맞추는 것이 원칙이다. 기존 시험 파일은 고치지 않는다 — 꼭 고쳐야 하면 이유를 보고서에 적는다.)
- `npm.cmd run build` 통과.
- 기존 E2E(`node test/e2e/full_flow.spec.mjs`, 화면 없이 실행)는 다음 단계 워커가 새 선택 화면에 맞춰 고친다. 이번에는 **돌려 보고 어떤 시나리오가 왜 깨지는지**만 보고서에 적는다(실제 창을 띄우는 실행 금지 — 화면 없는(headless) 실행만).

## 7. 완료 기준
- 6절 시험 통과(종료 코드 0), 빌드 통과, 기존 `data-tour` 계약 유지.
- 새로 붙인 `data-tour` 값 목록을 보고서에 적는다(다음 단계 튜토리얼 워커가 쓴다). 권장 이름: `s1-mode-chooser`, `s1-mode-repair`, `s1-mode-full`, `s1-import-baseplan`, `s3-base-diagnosis`, `s3-repair-criteria`, `s3-btn-repair`, `s4-repair-summary`, `s4-repair-exchanges`, `s4-repair-verify`, `s4-repair-class-table`.
- 커밋·푸시 금지. 합성 자료만. 외부 요청 0건.

## 8. 보고
`docs\reports\g2a-w3-ui-store.md`에: 바꾼 파일 / 검증 명령과 끝 몇 줄 / 새 `data-tour` 목록 / E2E에서 깨지는 시나리오와 원인 / 설계와 달라진 점 / core 결함(있으면) / 남은 문제.
