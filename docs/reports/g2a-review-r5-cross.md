# Gate 2A 최종 전체 교차 리뷰 보고서 (R5)

- 검토 범위: `C:\Users\JWK\projects\class-assignment` (`feat/repair-mode` 미커밋 변경 전체 — 수정 28개 파일 + 신규 모듈·화면·시험)
- 기준 문서: `AGENTS.md`, `docs/gate2a/00_design_dual_mode.md`([개정 1]·[개정 2] 포함), `docs/ORCHESTRATION.md` 6절(D-010~D-017), `docs/specs/gate2a-r3-final-review.md` R5
- 실행 확인: `app` 폴더에서 `node --test "test/unit/*.test.mjs"` 실행 — **355/355 통과 (60개 스위트, 실패 0건, 31.3초)**. 소스·시험 무수정(읽기 전용).

---

## 1. 지적 목록

### [중요 1] 보정 방식 결과 화면(S4)에서 전체 자동용 가중치 기반 `DeviationCard`가 그대로 실행·표시됨
- **위치**: `app/src/ui/screens/S4Dashboard.jsx:115, 171-175`, `app/src/core/explain/deviationCard.mjs:71, 135, 149-157`
- **근거**:
  - `S4Dashboard`는 보정 방식(`repair === true`)에서도 `useEffect`로 `actions.requestCard(planId)`를 자동 실행하고 `<DeviationCard>`를 렌더링한다.
  - `explainDeviations`는 `baseAssignment`와 `repairSettings`를 전혀 보지 않고 전체 자동 방식의 가중치 합산 점수(`balanceScore`)만으로 1:1 이동·교환을 평가한다.
  - 그 결과 기초 배정을 지키기 위해 의도적으로 남긴 반 간 차이를 `"더 고르게 바꿀 수 있는 차이"`(`improvable`)로 분류하고 `[미리보기에서 보기]` 버튼으로 기초 배정을 깨고 보정 기준을 벗어날 수 있는 교환을 추천하거나, 내부 가중치 기준의 `"③ 다른 균형과 맞바꾼 차이"`(`tradeoff`)로 설명한다. 이는 설계 §2 원칙 6(실제 계산 근거만 사용) 및 원칙 8(보정 모드는 가중치 합산 점수를 줄이려는 이동을 하지 않음)과 충돌한다.
  - 부수적으로 `S4Dashboard.jsx:174`의 `disabledReason`도 보정 방식에서 `"다시 자동 편성해 주세요."`로 출력된다.
- **고칠 방향**: 보정 방식(`repair`)에서는 가중치 점수 기반 `DeviationCard` 표시와 `requestCard` 자동 호출을 끄고(전체 자동 방식에만 노출), 추후 보정용 편차 설명이 필요하면 `baseAssignment`·`repairSettings`를 기준으로 별도 설계한다.

### [중요 2] 보정 방식 준비 화면(S1)에 필수 성비(`genderRule`) 확인·해제 UI가 없어 숨은 필수 조건으로 남음
- **위치**: `app/src/ui/screens/S1Setup.jsx:506-525`, `app/src/ui/state/appStore.mjs:480-495`, `app/src/core/importers/basePlan.mjs:784-785`, `app/src/ui/screens/S3Collect.jsx:393`, `app/src/ui/state/teacherText.mjs:390`
- **근거**:
  - 교사가 전체 자동 방식에서 `genderRule(mode: 'hard')`을 켠 뒤 편성안 생성 전에 보정 방식으로 전환하고(`chooseMode('repair')`) 기초 배정안을 결합(`applyBasePlan`)하면, `targetClassSettings.genderRule`이 그대로 유지된다.
  - 그러나 보정 방식의 `RepairSetup`(`S1Setup.jsx:506-525`)에는 `genderRule`을 보여 주거나 끄고 수정할 UI가 전혀 없다.
  - 이 상태에서 필수 성비 때문에 `INFEASIBLE`이 나면 S3 결과 배너가 `"반마다 꼭 지킬 남녀 수 범위를 넓힐지 정해 주세요."`와 `[준비 화면에서 학급 고정·정원 보기]` 버튼을 띄우지만, S1로 이동해도 필수 성비 설정을 찾을 수 없어 기초 배정안을 지우고 전체 자동으로 돌아가지 않는 한 해결할 수 없다. 또한 설계 §2 원칙 1에 포함된 필수 성비를 보정 방식에서 직접 설정·확인할 수단도 없다.
- **고칠 방향**: 보정 방식 S1에서도 필수 성비(`genderRule`)가 설정돼 있거나 교사가 필요할 때 현재 범위를 보고 켜기·끄기·수정할 수 있게 노출한다(무단 자동 해제는 금지).

### [중요 3] 기초 배정안 재가져오기 시 확정된 기존 안의 내보내기 혼합 및 반 수 변경 시 편집 보드 학생 누락
- **위치**: `app/src/ui/screens/S9Finalize.jsx:147`, `app/src/ui/state/appStore.mjs:544-578, 1426-1439`, `app/src/core/collect/collector.mjs:453-460`, `app/src/ui/screens/S5Editor.jsx:49-55`
- **근거**:
  - (가) 보정안을 최종 확정(`status: 'confirmed'`)한 뒤 S1에서 기초 배정안을 새 파일로 교체하면 `ctx.baseStale`·`ctx.stale`이 `true`가 되지만, `S9Finalize.jsx:147`은 `<ExportPanel ready={confirmed} ... />`로 `ctx.stale`을 막지 않는다. 따라서 교사용 내보내기를 누르면 **예전 기초안으로 확정한 편성안**에 **새 기초 배정안**이 결합되어 잘못된 `'기초 배정 반'`·`'변경'`·`'변경 내역'` 시트가 출력된다.
  - (나) 편성안이 있는 상태에서 새 학급 수가 다른 기초 배정안(예: 6반 → 5반)으로 교체하면 `Collector.registerPlan`이 기존 편성안의 학급 ID가 새 `targetClassSettings.classIds`에 있는지 검사하지 않아 교체는 통과한다. 이후 기존 안을 `S5Editor`에서 열면 `by.get(ctx.plan.assignment[s.studentId])?.push(s)`(`S5Editor.jsx:52`)에서 사라진 반(`N6`) 소속 학생이 편집 보드에서 조용히 빠진다.
- **고칠 방향**: (가) `S9Finalize`의 `ExportPanel`은 `ctx.stale`일 때 내보내기를 차단하고 다시 보정·확정하도록 안내한다. (나) 기초 배정안 교체로 새 학급 목록이 기존 편성안과 어긋나면 해당 예전 안의 편집·비교 진입을 막고 새 학급 구성으로 다시 보정하도록 안내한다.

### [중요 4] 보정 기준 변경 뒤 작업 파일 저장 → 불러오기 하면 `stale` 표시가 사라져 예전 기준 안을 확정할 수 있음
- **위치**: `app/src/ui/state/appStore.mjs:174-179, 386, 1450-1452, 1488-1495`, `app/src/ui/components/RepairCriteriaPanel.jsx:74`
- **근거**:
  - `RepairCriteriaPanel.jsx:74`는 `"기준을 바꾸면 이미 만든 안은 다시 보정해야 확정할 수 있습니다."`라고 안내하며, 실제로 기준을 바꾸면 `commitProject`가 `settingsChanged: true`를 켜서 `ctx.stale = true`로 확정을 막는다.
  - 그러나 `settingsChanged`는 작업 파일에 저장되지 않고 `loadWorkspace`가 `blankState()`에서 `false`로 초기화한다. `ctxOf`도 `baseHash`만 비교할 뿐 생성 시점의 `repairSettings`(`generation.settings`)와 현재 `project.repairSettings`를 비교하지 않는다.
  - 결과적으로 기준을 더 엄격하게 바꾼 뒤 작업 파일을 저장했다가 다시 열면, 예전 느슨한 기준으로 만든 보정안이 `"최신 제출 자료로 만든 안 ✔"`으로 바뀌어 그대로 확정할 수 있다.
- **고칠 방향**: `planMeta`(또는 `generation`)에 편성 시점의 `repairSettings` 지문(`settingsHash`)을 함께 저장하고, `ctxOf`에서 `baseStale`과 동일하게 현재 `project.repairSettings`와 대조해 `settingsStale`을 계산한다(작업 파일 왕복 후에도 유지되고, 원래 기준값으로 되돌리면 불필요한 stale도 해소된다).

### [중요 5] 보정 방식에서 프로젝트 생성 후 S1에 "명단부터 새로 시작" 경로가 없음
- **위치**: `app/src/ui/components/ModeChooser.jsx:22-23`, `app/src/ui/screens/S1Setup.jsx:470-504`
- **근거**:
  - 편성안이 생성되면 `ModeChooser`가 방식 전환을 잠그고 `"다른 방식으로 하려면 명단부터 새로 시작해 주세요."`라고 안내한다.
  - 전체 자동 방식 S1에는 `RosterSection`(이 명단으로 바꾸기)이 항상 있어 새로 시작할 수 있지만, 보정 방식의 `BasePlanSection`(`S1Setup.jsx:470-504`)은 `project`가 한 번 생기면 `"명단만 먼저 가져오기"`와 새 프로젝트 생성 경로를 모두 숨기고 기존 명단에 결합하는 `BasePlanImport(kind:'attach')`만 남긴다.
  - 따라서 보정 방식에서 편성안을 만든 뒤 다른 방식으로 전환하거나, 명단을 잘못 가져와 처음부터 다시 시작하려는 교사는 S1에 안내된 경로를 실행할 수 없고 S9의 `[세션 끝내기]`나 새로고침에 의존해야 한다.
- **고칠 방향**: 보정 방식 S1에도 접힌 영역(`<details>`)으로 "새 기초 배정 파일/명단으로 처음부터 다시 시작" 경로(확인 모달 포함)를 두거나, `ModeChooser` 안내를 실제 가능한 경로(S9 세션 끝내기)와 일치시킨다.

### [경미 1] 2단계(`soften`) `skipped` 원소 형식 혼용 및 꺼 둔 문제 종류의 비율·건수 혼입
- **위치**: `app/src/core/engine/repair/search.mjs:153, 159-166, 230-238`, `app/src/ui/state/teacherText.mjs:337-340`
- **근거**:
  - `stages.soft.skipped`에 시간 초과는 객체 `{ code: 'TIME_LIMIT' }`로, 나머지는 문자열 `'NO_SAFE_EXCHANGE'`·`'BUDGET'`·`'DISABLED'`로 섞어 넣고 있어 UI(`teacherText.mjs:338-339`)가 두 형태를 모두 분기 처리한다.
  - `search.mjs:159-166`에서 `resolvePreferred`와 `relieveBurden` 중 하나만 켠 경우에도 `solved`가 꺼 둔 종류의 문제 해소까지 포함해 `ratio = solved.length / cost`와 `stages.soft.resolvedCount`를 계산한다. 이로 인해 꺼 둔 문제를 부수적으로 푸는 이동이 성적 변화가 더 작은 이동보다 우선 선택될 수 있다.
  - 또한 `search.mjs:237`은 `movedCount === budget`만 검사하므로, 한도 4명 중 3명을 쓴 뒤 남은 문제가 2명 맞교환을 요구해 한도에 막힌 경우 `'BUDGET'` 대신 `'NO_SAFE_EXCHANGE'`로 보고된다.
- **고칠 방향**: `skipped` 원소 형식을 하나로 통일하고, `soften`의 `solved`·`ratio`·`resolvedCount`는 `active(p)`인 문제만 기준으로 계산한다.

### [경미 2] 석차·성적 열이 함께 있는 기초 파일에서 교사에게 선택을 묻지 않고 자동으로 석차를 선택함
- **위치**: `app/src/ui/state/appStore.mjs:513, 516`, `app/src/core/importers/basePlan.mjs:542-550`, `app/src/ui/components/BasePlanImport.jsx:185-191`
- **근거**:
  - `basePlan.mjs`는 `measure: 'auto' | 'rank' | 'score' | 'none'` 옵션을 지원하지만, `appStore.importBasePlanInput`은 `measure`를 넘기지 않아 항상 `'auto'`로 동작한다.
  - 파일에 `석차`와 `총점(성적)` 열이 둘 다 있으면 화면에서 선택지 없이 자동으로 `석차`를 쓰며, 교사가 성적(점수)으로 바꾸거나 성적 미사용으로 하려면 접힌 `열 맞춤 확인·바꾸기`에서 `석차` 열을 `(이 항목은 쓰지 않음)`으로 수동 해제해야 한다.
- **고칠 방향**: `parsed.measures.rankColumn && parsed.measures.scoreColumn`이거나 교사가 성적을 안 쓰고 싶을 때 `BasePlanImport` 요약 아래에 간단한 `석차 / 성적 / 쓰지 않음` 선택을 제공한다.

### [경미 3] 공통 화면 문구·미연결 내보내기 함수의 미세 불일치
- **위치**:
  - `app/src/ui/screens/S4Dashboard.jsx:16, 183`
  - `app/src/ui/components/MetricsTable.jsx:52`, `app/src/ui/screens/S4Dashboard.jsx:51`, `app/src/ui/components/PreviewPanel.jsx:91-93, 118`
  - `app/src/ui/state/teacherText.mjs:302`
  - `app/src/core/exporters/excel.mjs:116`
- **근거**:
  - `S4Dashboard.jsx:16`: `REPAIRED` 상단 설명이 2단계 추가 이동이 있을 때(특히 1단계 0명 + 2단계 2명)도 `"꼭 고쳐야 할 문제만 풀고"`로 고정되어 바로 아래 `RepairDashboard`의 2단계 설명과 어긋난다.
  - `S4Dashboard.jsx:183`: 보정 계산 실행 중에 S4로 이동하면 `"비교할 안을 만드는 중입니다…"`라고 표시된다(`state.run.kind === 'repair'` 미분기).
  - `MetricsTable.jsx:52`·`S4Dashboard.jsx:51`·`PreviewPanel.jsx:118`: 석차(`lower_better`)를 쓸 때 `RepairDashboard`는 `"평균 석차"`로 표시하지만 같은 화면의 표·미리보기는 `"성적 평균"`으로 표시된다.
  - `PreviewPanel.jsx:91-93`: `MetricsTable`의 `warningText`는 기대값보다 적은 쪽 경고를 구분하도록 고쳤으나, `preview.mjs:95`가 `count`/`expected`를 넘기지 않고 `PreviewPanel` 폴백이 여전히 적은 쪽에도 `"학생이 몰립니다."`를 출력한다.
  - `teacherText.mjs:302`: 교사가 이미 `genderTolerance: 2`를 선택한 상태에서 `{ sizeTolerance: 1 }` 가정이 나오면 실제로는 남녀 수 ±2명이 유지되는데도 `"반 인원·남녀 수를 ±1명까지 허용하면"`으로 축소된 듯 표시된다.
  - `excel.mjs:116`: CSV용 별도 변경 내역 내보내기 `exportChangeList`가 core에는 구현돼 있으나 UI(`S9Finalize`·`appStore`)에 연결되지 않아 미사용 상태로 남아 있다.
- **고칠 방향**: 각 문구의 방식·단위·방향 분기를 맞추고, `exportChangeList`는 S9 CSV 선택 시 `"변경 내역만 CSV로 내려받기"` 버튼으로 연결하거나 불필요하면 정리한다.

### [경미 4] 통합·경계 시나리오 시험 빈틈
- **위치**: `app/test/unit/repair_store.test.mjs`, `app/test/unit/repair_engine.test.mjs`, `app/test/e2e/repair_flow.spec.mjs`
- **근거**:
  - 위 중요 1~4, 경미 1에 해당하는 경로(보정 기준 변경 후 작업 파일 왕복, 반 수가 다른 기초 배정안 재가져오기·확정 후 재가져오기, `full(genderRule)`→`repair` 전환, `soften` 한쪽 토글만 켜기, 보정 S4의 `DeviationCard` 미노출)가 단위·E2E 시험에 없다.
  - 브라우저 E2E(`repair_flow.spec.mjs`)는 한 시트 양식과 오류 차단(RD)을 잘 검증하지만, 반별 시트(`perSheet`) 가져오기·수동 열 맞춤(`MappingTable`)·교사 선택 버튼(`시트 이름을 따르기`, `이 시트 빼고 읽기`) 실제 클릭 흐름은 단위 시험(`repair_store.test.mjs`)에만 있고 E2E에는 없다.
- **고칠 방향**: 중요 1~4 수정 시 회귀 단위 시험을 `repair_store.test.mjs`·`repair_engine.test.mjs`에 추가하고, E2E에 반별 시트 및 교사 선택 버튼 흐름 1건을 보강한다.

---

## 2. 문제없다고 확인한 항목

- **기초 배정 최대한 유지 및 최소 이동 우선**: `repair/model.mjs`·`search.mjs`·`highs.mjs`가 사전식 목적(이동 학생 수 → 새 문제 수 → 기초 대비 변화량 → 결정적 동률)을 일관되게 따르며, 문제가 없으면 이동 0명(`NO_CHANGE_NEEDED`)으로 원본을 그대로 유지함.
- **필수 조건 무단 완화 금지**: `limitsOf`·`search.mjs`·`highs.mjs`·`whatIf`·`S5Editor`·`S9Finalize` 어느 경로에서도 필수 분리·필수 동반·학급 고정·필수 정원(기초 ±2)·필수 성비를 자동 완화하지 않으며, `whatIf`는 교사가 버튼을 누르기 전까지 `repairSettings`를 변경하지 않음.
- **가중치 대규모 재편성 방지(보정 엔진)**: `repair/` 모듈은 `instance.balance.weights`와 `evaluate()`를 전혀 사용하지 않으며, 2단계도 `softMoveBudget` 한도 내에서 문제 수가 실제로 줄고 새 문제가 0건인 이동만 허용함(단, S4 `DeviationCard`는 위 중요 1 참조).
- **상태 구분 정직성(`INFEASIBLE`/`BLOCKED_BY_CRITERIA`/`UNKNOWN`/`NO_CHANGE_NEEDED`/`REPAIRED`/`NOT_READY`)**: 엔진(`repair/index.mjs`·`diagnosis.mjs`), 저장소(`appStore.mjs`), 화면(`S3Collect.jsx`·`teacherText.mjs`) 모두 6개 상태를 명확히 구분하고, 불가능 원인 축소 실패 시 `partial: true`를 정직하게 표시함.
- **최소성 증명 문구 정직성**: `minimality.proven`이 `true`일 때만 `"확인되었습니다"`를 표시하고, `tieBreakProven === false`와 미증명(`proven === false`)을 `repairMinimalityLines`로 정확히 구분함.
- **근거 문장의 실제 계산 기반성**: `compareToBase`가 묶음별 적용 전후 검증기 차이를 재계산해 `reasons`와 `roles(party/counterpart)`를 만들고, 현황판과 교사용 엑셀 `'변경 내역'`이 동일한 `changeRowsOf` 문장을 쓰며 등급·석차·관계 메모가 들어가지 않음.
- **공통 기능 단일 코드 재사용**: 담임 입력(`S2`), 수합(`S3` 1~3구역), 직접 편집(`S5`), 협의회(`S6`~`S8`), 확정·출력(`S9`)이 두 방식에서 한 코드를 공유하며, 보정안도 기존 `PlanVersion`으로 관리됨.
- **전체 자동 방식 회귀 없음**: 옛 작업 파일(`assignmentMode` 없음)이 `'full'`로 열리고, `full` 방식의 `generate`·`acceptResult`·내보내기(기초 배정안 없을 때 단일 시트·기존 열)·균형표·단위 시험 355건이 모두 정상 동작함(`webrtc.mjs`의 `Illegal invocation` 버그도 함께 수정됨).
- **학급 번호 대칭 처리 미혼입**: 전체 소스 스캔 결과 `interchangeableClasses`·`symmetry`·`canonicalPartition`·`partitionDistance`·`relabelForSymmetry`가 `repair/` 및 `repairCheck.mjs`에 사용되지 않음(`diagnosis.mjs`는 공용 `diagnoseInfeasible` 호출 전에도 `maxSize: n + i`로 대칭 묶임을 차단함).
- **개인정보 보호·외부 요청 0건·독립 검증기 경계**: 전체 `app/src` 스캔 결과 외부 네트워크 요청·`console.*` 0건, 저장소 사용은 `ca_seen_welcome` 1개뿐이며, `BASE_PLAN_KEYS`가 `participant`·`board`·`publicExcel` 누출 검사 금지 목록에 추가되어 있음. `repairCheck.mjs`는 `core/engine`을 import하지 않음.
- **교사 화면 알고리즘 용어·가중치 비노출**: 전체 `app/src/ui` 스캔 결과 주석·내부 상수명을 제외하고 교사에게 노출되는 문자열에 `HiGHS`·`MILP`·`LNS`·`가중치`·`목적 함수`·`최적` 등의 표현이 없음.
- **기초 배정 원본 불변성 및 가져오기 안전성**: `makeBaseAssignment`가 `deepFreeze` + `fingerprint` 지문을 부여하고 `validateBaseAssignment`·`baseAssignmentOf`가 변조(`BASE_ASSIGNMENT_TAMPERED`)를 차단함. `basePlan.mjs`는 동명이인·중복·누락·식별 충돌(`ID_SEAT_MISMATCH`)·시트/제목 반 불일치·중복 배정 반 열·읽지 못한 학생 시트를 모두 오류로 멈추고 부분 반영을 금지함.
- **보정 튜토리얼 샌드박스 및 원복**: 보정 트랙(12단계)이 결정적 합성 자료(`가상학생001~136`)와 `validateProject` 통과 구조를 사용하며, 종료 시 실제 작업 상태(`pendingMode`·`baseImport` 포함)를 100% 원복함.

---

판정: 수정 필요(치명 0, 중요 5, 경미 4)
