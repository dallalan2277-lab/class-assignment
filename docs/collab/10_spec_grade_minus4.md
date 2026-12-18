# 10. 학교생활 등급에 −4 단계 추가 (2026-12-18 교사 지시)

교사 지시: "극악의 −4점을 두자. 진짜 문제 행동이 심각하다 싶은 경우에만 쓰는 단계."
등급은 **−4 ~ +3의 8단계**가 된다(+4는 없다). 대상은 공동 편집 표(`?classic` 아닌 기본 화면)와 그 계산 엔진·검증기다.

## 1. 원칙
- **−4가 한 명도 없는 자료의 결과는 한 글자도 달라지면 안 된다.** 기존 시험은 등급 범위·단계 수를 직접 단정한 곳 말고는 고치지 않고 통과해야 한다.
- 화면에서 숨기는 방식이 아니라 엔진·검증기·저장 규칙이 모두 −4를 정식 값으로 안다.
- 가상 명단(`demoGrades`)에는 −4를 넣지 않는다(위 원칙을 지키려고). 시험에서 필요하면 그 자리에서 값을 바꿔 쓴다.
- 옛 단계형 화면(`?classic`: `GradeSlider`, `S2Homeroom`, 현황판 `liveboard`, `collector`, `online`, 튜토리얼)은 −4를 **고르게 하지 않는다.** 공용 상수를 바꾸다 옛 화면이 깨지면 옛 화면 전용 7단계 상수를 따로 둔다. 옛 화면 시험은 그대로 통과해야 한다.

## 2. 값과 글자
| 항목 | 값 |
|---|---|
| 범위 | −4, −3, −2, −1, 0, 1, 2, 3 (정수), 빈칸(null)은 "아직 안 봄" 그대로 |
| 이름 `GRADE_LABELS[-4]` | `특별 지도 필요` |
| 기호 | `▼▼▼▼`, 숫자 `−4`, 클래스 `g-m4` |
| 설명 `desc` | `문제 행동이 매우 심해 학급 전체에 큰 피해를 줍니다. 꼭 필요한 경우에만 고릅니다.` |
| 범위 오류 문구 | `학교생활 등급은 -4부터 +3 사이 정수로 넣어 주세요.` (힌트는 `-4 ~ +3, 아직 안 봤으면 비워 둠`) |
| 점수 | 음의 합계에 −4, 총합 점수에 −4 (지금 식 그대로 자연히 반영) |

## 3. 저장·입력
- `app/firestore.rules`의 `optInt(d.grade, -3, 3)` → `-4, 3`. **이 한 줄만** 고친다(이번에만 허용). 운영 배포는 하지 않는다(교사 승인 뒤 총괄이 한다).
- `app/test/rules/firestore_rules.test.mjs`: −4 허용, −5·+4 거부 시험 추가.
- `collab/cells.mjs`(GRADE_VALUES, parseCell, 줄 검사, 힌트), 붙여 넣기·가져오기(`importSheet`), 내보내기(`exportSheet`)가 −4를 읽고 쓴다.

## 4. 엔진·검증기
−3을 "가장 심한 음의 등급"으로 세던 모든 자리에서, −4를 **−3과 따로 세는 별도 등급**으로 같은 방식(같거나 더 강한 기준)으로 다룬다. −3 처리 자체는 바꾸지 않는다.

- 공용: `core/schema/schema.mjs` GRADES·GRADE_LABELS·오류 문구, `core/validator/validator.mjs` GRADES, `core/engine/preflight.mjs`, `collab/toInstance.mjs`, `collab/analysis.mjs`(GRADE_KEYS·GRADES).
- 전체 자동(LNS·HiGHS 공용 모델 `core/engine/model.mjs`): 특징 `g-4` 추가. 기본 가중치 `'g-4': 6`(`DEFAULT_BALANCE`, −3의 3보다 2배). `toInstance.mjs`의 `EMPHASIS.burden.weights`에 `g-4` 추가.
- 검증기 경고: `EXTREME_CONCENTRATION` 대상 등급에 −4 추가(`[3, -3, -4]`), `NET_SUM_MASKS_IMBALANCE` 판정에 `gradeExcess[-4]` 포함.
- 보정(`core/engine/repair/*`, `core/validator/repairCheck.mjs`): −3 쏠림(`extreme`)과 똑같은 방식으로 −4 쏠림을 **별도 항목**으로 진단·해소한다(같은 반의 −3 쏠림과 −4 쏠림이 서로 다른 문제로 세어져야 한다. `oldProblems` 열쇠가 겹치지 않게).
- 재편성(`core/engine/resize.mjs`, `core/validator/resizeLimits.mjs`): 지표 `worst`(= −4 등급 인원) 추가. 허용 폭은 지도 부담 `weak: 1`, `normal: 0`, `strong: 0`(반마다 평균의 내림~올림 ± 폭). 이름은 `-4 등급 인원`.
- 독립 검증기(`collab/verifyPlan.mjs` `checkCompromise`): `-4 등급 인원` 검사를 엔진 값을 쓰지 않고 표에서 직접 세어 추가.
- 안내문(`collab/autoAssign.mjs`): `worst: '-4 등급 인원'`, "강하게를 보통으로 낮추라" 판정 목록에 `worst` 포함.
- 분석(`analysis.mjs`)의 문제 목록: −4가 한 반에 몰리면 −3과 같은 자리(지도 부담)에 뜨고, 글에 `-4 등급`이 보인다.

## 5. 화면 (공동 편집 표)
난잡하지 않게, 지금 틀에 한 칸만 더하는 방식으로 한다.
- 색(`tokens.css`): `--g-m4-bg: #5c1010; --g-m4-fg: #ffffff; --g-m4-soft: #f4d5d2; --g-m4-ink: #6b0f0a;` −3(붉은색)보다 한 단계 더 어두운 검붉은색. 색만으로 구분하지 않게 기호·숫자가 늘 함께 보인다. `g-m3`가 쓰이는 모든 규칙(`components.css`, `sheet.css`의 `.sheet-grade`, `:is(.grade-pill …)`, `.div-seg`)에 `g-m4`를 짝지어 넣는다.
- 학생 상세 패널(`StudentPanel.jsx`, `.sp-grades`): 한 줄 8칸(`repeat(8, …)`), −4가 맨 왼쪽. "아직 안 봄" 단추는 그대로 아래 한 줄. 390px에서 글자가 잘리거나 넘치지 않아야 한다.
- 표 칸(`Cell.jsx` select·GradePill): 선택 목록에 −4.
- 반별 균형 표(`PlanBoard.jsx`): 분포 막대 음수 쪽 맨 바깥(왼쪽)에 −4 조각, 펼친 등급별 인원 열에 `−4` 열(맨 왼쪽). `NEG = [-4, -3, -2, -1]`. 음의 합계·총합 점수는 −4를 4점으로 센다.
- `PlanSidePanel.jsx`의 `signs`(음/양 인원 수)에 −4 포함.
- `common.jsx` `GRADE_META[-4]`, `GRADES_ASC`·`GRADES_DESC`(옛 화면이 깨지면 1절대로 분리), `MiniGradeBar`.
- 공동 편집 표에 보이는 "7단계", "-3 ~ +3" 글자는 "8단계", "-4 ~ +3"으로.

## 6. 완료 기준 (`app\`에서, PowerShell)
```
$env:PATH = "$HOME\tools\jre-21\bin;" + $env:PATH
npm.cmd test
npm.cmd run build
npm.cmd run test:rules
npm.cmd run test:sheet
```
에뮬레이터는 한 번에 하나만. 더할 시험:
1. 칸 입력: `-4` 통과, `-5`·`4` 거부와 문구.
2. 규칙: −4 저장 허용, −5·4 거부.
3. 분석: −4 학생 1명이 든 반의 음의 합계 −4, `gradeCounts['-4']` 1.
4. 엔진(가상 136명에서 시험 안에서만 7명을 −4로 바꿈): 전체 자동 7개 반, 5→7 재편성 절충·균형 먼저 모두 반마다 −4가 정확히 1명. 3명만 −4면 어느 반도 2명 이상이 아님.
5. 보정: 기초 배정에서 한 반에 −4가 2명, 다른 반에 0명이면 지도 부담으로 진단되고 보정 결과에서 갈라진다(−3의 같은 시험과 같은 방식).
6. 독립 검증기: 절충 결과를 손으로 고쳐 한 반에 −4 2명·다른 반 0명으로 만들면 `RESIZE_CRITERIA`(`-4 등급 인원`).
7. 회귀: −4가 없는 가상 자료에서 기존 시험의 이동 수·배정이 그대로(기존 단정문을 고치지 않고 통과).
8. 브라우저(`shared_sheet.spec.mjs`에 묶음 1개): 학생 상세 패널에서 −4를 고르면 칸에 `−4`가 보이고, 그 학생 반의 음의 합계·총합 점수가 4만큼 내려가며, 새로 고쳐도 남는다.
9. 화면 찍기(`test/e2e/plan_layout.mjs`): −4 학생이 있는 상태로 학생 상세 패널(390·768·1366)과 반별 균형 표를 찍어 가로 넘침·글자 잘림 0.

## 7. 구현·독립 검증 뒤 덧붙임 (2026-12-18)
- 3절의 "가져오기에서 등급 읽기"는 넣지 않았다. 다른 뜻의 `등급` 열(성취도 등)을 학교생활 등급으로 잘못 읽을 수 있어서다. 가져오기는 예전처럼 등급을 읽지 않는다.
- `core/schema/schema.mjs`의 `GRADES`·제출 파일 검사는 옛 `?classic` 전용이라 7단계로 둔다(Opus 지적). 공동 편집 표의 범위는 `collab/cells.mjs`의 `GRADE_VALUES`.
- 문제 목록에서 −4 쏠림은 `BURDEN_WORST`로 따로 한 건이다(Opus 지적: 이미 쏠린 반에 −4가 더해져도 맞교환 미리 보기가 새 문제로 세도록). "지도 부담 쏠림 N개 반" 숫자는 반 수로 센다.
- 같은 날 함께 넣은 것: 반편성 탭 정렬(`planComparator`), 보드 카드 둘째 줄·표 보기의 석차(성적) 표시, 가상 명단 석차 1~136(`demoRanks`, 채우기 때 `scoreKind: 'rank'`), 반별 균형 표의 학업 상·중·하 인원과 막대(`plan.classes[].bands`, 기준은 `computeAcademic`의 3등분).
- Opus 독립 검증: −4가 없는 입력 32종에서 HEAD(`d189c38`)와 배정이 한 명도 다르지 않음. 정렬·상·중·하는 무작위 표 200개에서 어긋남 0.
