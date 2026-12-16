# G2A-F3 보고 — 보정 화면·상태 보완(엔진·가져오기 수정 반영)

작성: 2026-12-16 · 브랜치 `feat/repair-mode` · 커밋하지 않음 · 합성 자료만 사용 · 명세 `docs/specs/gate2a-f3-ui-followup.md`

## 1. 바꾼 파일

| 파일 | 내용 |
|---|---|
| `app/src/ui/state/appStore.mjs` | `importBasePlanInput`에 `classLabelFrom`·`skipSheets` 인자 추가, `baseImport`에 기억. 새 동작 `rereadBaseImport(patch)`(같은 입력을 고른 값으로 다시 읽음). `repairClassLocked()`로 `setTargetClassCount`·`setTargetClass`·`setAllClassSizes` 잠금. `acceptRepairResult`의 편성안 기록(`planMeta`)에 `tieBreakProven`·`softTimeLimited` 추가. 튜토리얼 함수는 건드리지 않음 |
| `app/src/ui/state/teacherText.mjs` | 새 함수 `genderToleranceNote`·`criteriaInvalidText`·`softTimeLimited`·`repairMinimalityLines`·`repairConditionText`·`infeasibleView`·`whatIfLineText`, 상수 `SOFT_TIME_LIMIT_TEXT`·`INFEASIBLE_PARTIAL_TEXT`·`CRITERIA_INVALID_TEXT`. `whatIfChangeText`·`whatIfResultText` 문장 변경. 설정 오류 `BASE_CAPACITY_MISMATCH` 문장 추가 |
| `app/src/ui/components/BasePlanImport.jsx` | `TeacherChoices` 구역(새 문제 코드별 안내·단추), 열 맞춤 다시 읽기를 `rereadBaseImport`로 바꿈(고른 값 유지), 교사가 뺀 시트 안내 문장 |
| `app/src/ui/components/RepairCriteriaPanel.jsx` | 남녀 수 허용 폭 안내, 잘못 저장된 기준 안내, 켜고 끄기 2개, 지도 부담 설명 문구 |
| `app/src/ui/components/BaseDiagnosis.jsx` | '지도 부담이 몰린 반' 아래 기준 한 줄 |
| `app/src/ui/components/RepairDashboard.jsx` | 이동 인원 문장(세 가지 구분), TIME_LIMIT 안내와 단추, 세 질문 소제목 |
| `app/src/ui/screens/S3Collect.jsx` | REPAIRED·NO_CHANGE_NEEDED 문장, TIME_LIMIT 단추, INFEASIBLE 묶음, 가정 계산 문장 |
| `app/test/unit/repair_store.test.mjs` | F3 시험 14건 추가(22 → 36건) |

`StatusBanner.jsx`·`S4Dashboard.jsx`·`components.css`는 바꿀 필요가 없어 그대로 두었다. core·worker·tutorial·demoData·S0Home·e2e는 건드리지 않았다. 새 색·글꼴·장식·그림은 없다(기존 `banner`·`badge`·`btn`·`seg`·`dev-line`만 씀).

## 2. 항목별

**3-1 가져오기**
- `SHEET_TITLE_CLASS_MISMATCH`: 다른 시트를 모두 보여 주고 [시트 이름을 따르기] / [표 제목을 따르기]를 둔다. 고른 뒤에는 "반 이름: 시트 이름을 따르기로 했습니다. [다시 고르기]"가 보인다.
- `SHEET_HEADER_UNREADABLE`: 시트마다 [이 시트 빼고 읽기]를 둔다. 뺀 시트는 "빼고 읽음 · '3반' 시트는 선생님이 빼기로 해…" 줄로 계속 보이고 [뺀 시트 다시 넣기]가 있다. 문제 목록의 `SHEET_SKIPPED(byTeacher)` 문장은 "선생님이 빼기로 한 시트라 읽지 않았습니다."로 바꿔 보인다(core 기본 문장은 '요약·합계 시트'라고 해 틀림).
- `TARGET_CLASS_COLUMN_DUPLICATE`: 후보 열 이름과 함께 '열 맞춤 확인·바꾸기'에서 '기초 배정 반'을 고르라고 안내한다. 열 맞춤 표는 펼쳐져 있다(기존 규칙).
- `ID_SEAT_MISMATCH`: 단추 없이 빨간 안내만 둔다. 내용은 건수와 "파일이나 명단을 고친 뒤 다시 읽어 주세요"이고, 위치는 문제 목록에 나온다.
- 고를 일만 남았으면 맨 위 안내가 노란 "선생님이 골라 주셔야 이 파일을 읽을 수 있습니다…"로 바뀐다. 기본값으로 조용히 통과시키지 않는다.

**3-2 잠금**: 보정 방식이고 기초 배정안이 있으면 세 함수가 자료를 바꾸지 않는다. 대신 `{ ok:false, code:'REPAIR_CLASS_FIXED', message }`를 돌려주고 노란 알림을 띄운다. 반 이름 바꾸기도 막힌다(`setTargetClass` 전체). 전체 자동 방식은 예전처럼 바뀐다.

**3-3 기준 패널**
- 실제 적용 값이 다르면 "반 인원을 ±n명까지 허용하면 남녀 수도 ±n명까지 달라질 수 있어, 남녀 수 허용 폭도 ±n명으로 적용합니다."가 보인다. 한 줄 요약에도 실제 값을 쓴다. 수합 전(criteria 없음)에도 같은 규칙으로 계산한다.
- 지도 부담 설명은 "−3 학생 수가 고르게 나눴을 때보다 많을 때 / 음(−) 등급 학생 수가 고르게 나눴을 때보다 2명 이상 많을 때"로 되돌렸다. BaseDiagnosis와 S4에도 같은 뜻의 한 줄을 넣었다. `warningText`는 그대로다.
- 켜고 끄기 두 개를 넣었다. "되도록 떨어뜨리기·함께 두기 요청 풀기"는 [풀기/풀지 않음], "지도 부담 쏠림 줄이기"는 [줄이기/줄이지 않음]이다. 둘 다 끄면 '더 옮기기'와 인원 칸이 비활성(disabled)이 된다.
- `criteria.invalid`가 있으면 노란 안내가 나온다.

**3-4 결과**
- TIME_LIMIT이면 S3 결과 배너와 S4 요약에 "시간이 모자라…"와 새 단추 [시간을 더 주고 다시 보정(30초)]이 나온다. S4 단추는 수합 화면으로 가서 다시 보정한다.
- 이동 인원 문장은 proven / 확인 못 함 / tieBreakProven:false 덧붙임을 명세 문장 그대로 구분한다. 옛 기록(`tieBreakProven` 없음)에는 덧붙이지 않는다.
- INFEASIBLE은 네 묶음으로 보여 준다: "서로 함께 지킬 수 없는 조건"(한 줄에 조건 하나: 이름·필수 분리/동반·학급 고정·정원·필수 성비), "선생님이 결정할 일", "기초 배정안의 다른 문제", `partial`이면 "원인을 더 좁히지 못했습니다…". 반 고정·정원 조건이 있으면 새 단추 [준비 화면에서 학급 고정·정원 보기]가 나오고, 관계는 담임과 상의하라고만 쓴다.
- 가정 계산 예: "반 인원·남녀 수를 ±1명까지 허용하면 학생 4명을 옮겨 풀 수 있습니다." / "반 평균 제한을 두지 않으면 …". 단추는 결과가 REPAIRED인 것만 준다.
- UNKNOWN은 노랑(`warn`)에 "불가능이 확인된 것은 아님", INFEASIBLE은 빨강(`error`)에 "불가능이 확인됨"이다. 확인 결과 문장과 색이 서로 다르다.

**3-5 세 질문**: S3에는 "무엇이 문제인가"가 이미 있다(확인). S4 소제목은 아래처럼 바꿨다. 근거 문장은 여전히 `reasons`로만 만든다.

## 3. 보이는 글자 전후(E2E 참고)
- 기존 단추 글자는 하나도 바꾸지 않았다. data-tour도 지우거나 바꾸지 않았다(새로 붙인 것 없음).
- 새 단추: [시트 이름을 따르기] [표 제목을 따르기] [다시 고르기] [이 시트 빼고 읽기] [뺀 시트 다시 넣기] [시간을 더 주고 다시 보정(30초)] [준비 화면에서 학급 고정·정원 보기]. 켜고 끄기 단추는 [풀기]/[풀지 않음], [줄이기]/[줄이지 않음]이다.
- S4 제목을 바꿨다.
  - "무엇이 문제였나" → "무엇이 문제인가"
  - "누구를 바꿨나" → "누구를 교환하면 해결되는가"
  - "바꾼 뒤 다른 문제는 없나" → "교환 이후 다른 문제는 없는가"
- 가정 계산 줄의 형식을 바꿨다.
  - 전: "**반별 인원 ±1명 허용** — 4명을 옮겨 풀 수 있습니다."
  - 후: "반 인원·남녀 수를 ±1명까지 허용하면 학생 4명을 옮겨 풀 수 있습니다."

## 4. 검증(작업 폴더 `app`)
- `node --test test/unit/repair_store.test.mjs` → `tests 36 · pass 36 · fail 0`
- `node --test "test/unit/*.test.mjs"` → `tests 341 · pass 337 · fail 4`. 실패 4건은 모두 `tutorial.test.mjs`(A5, D1, F1, F2)다. 원인은 튜토리얼 워커가 작업 중인 새 가이드 단계 수와 새 data-tour(`btn-start-repair-tour`, `repair-02-mode` 단계)이고, 이번 변경 파일과는 관계없다.
- `npm.cmd run build` → `✓ built`(종료 0). 경고는 500kB 청크 하나로, 전부터 있던 것이다. `--outDir test/e2e/.out/dist-f3` 빌드도 통과했다.
- Impeccable `detect --json`(바꾼 컴포넌트 4개 + S3Collect) → `[]`
- headless 1280×900(dist-f3, 합성 xlsx: 시트·제목 불일치 + 머리글 없는 3반)으로 확인했다. 고르기 단추가 나왔고, [이 시트 빼고 읽기] → [시트 이름을 따르기] 뒤 [이 내용으로 시작]이 켜졌다. 콘솔 오류 0, 가로 넘침 없음(scrollWidth 1280). 임시 스크립트는 지웠다.

## 5. 남은 문제
- S3·S4의 보정 결과 화면(TIME_LIMIT, INFEASIBLE 묶음, S4 소제목)은 촬영하지 않았다. 문장 고르기 시험·빌드·detect로만 확인했다.
- core의 `SHEET_HEADER_UNREADABLE` 문장은 '"이 시트 빼기"를 골라 주세요'라고 한다. 명세의 단추 이름은 [이 시트 빼고 읽기]라 글자가 조금 다르다(core는 범위 밖).
- INFEASIBLE의 "선생님이 결정할 일"은 엔진 문장을 그대로 쓴다. 이 문장의 학생 이름은 반·번호 없이 이름만 나온다.
- `setTargetClass` 잠금은 반 이름 바꾸기까지 막는다(명세대로). 지금 보정 방식 S1은 읽기 전용 표라 화면에서 부르는 곳은 없다.
