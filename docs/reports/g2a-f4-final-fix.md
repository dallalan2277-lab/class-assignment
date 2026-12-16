# G2A F4 · 최종 교차 리뷰(R4·R5) 화면·상태 결함 수정 보고

- 날짜: 2026-12-16 · 브랜치 `feat/repair-mode`(커밋 안 함)
- 근거: `docs/specs/gate2a-f4-final-fix.md` §3·§4·§5
- 범위: `app/src/ui/**`(tutorial 제외), `app/test/unit/repair_store.test.mjs`, `app/test/e2e/repair_flow.spec.mjs`(문구 1줄). core·worker는 건드리지 않았다.

## 1. 바꾼 파일

| 파일 | 내용 |
|---|---|
| `src/ui/state/appStore.mjs` | 안마다 설정 지문(settingsHash·setupHash·classIds·autoHash·autoChanges), 학급 구성 불일치(incompatible), 계산 입력 지문(inputKey)·늦은 결과 버리기, 내보내기 차단(exportReadyOf), 최종 확정 안 id(finalPlanId)·보던 안 저장·복원(ws.view), 변경 내역 CSV(exportChanges), 처음부터 새로 시작(startOver), 석차/성적 선택(measure) |
| `src/ui/state/teacherText.mjs` | 새 문구 상수·함수(아래 4절), 최소 이동 미증명 문장, 가정 계산 남녀 폭, 평균 전후 칸 |
| `components/StatusBanner.jsx` | `IncompatibleBanner` 추가, 다시 확인 필요 사유(기준·학급 구성), 버려진/낡은 결과 안내 |
| `components/RepairDashboard.jsx` | "처음 자동 보정 때의 설명" + 그 뒤 직접 옮긴 학생 수, 평균 전후 칸 |
| `components/MetricsTable.jsx`, `components/PreviewPanel.jsx` | 석차일 때 "평균 석차", 미리보기 경고를 `warningText`로 |
| `components/BasePlanImport.jsx` | 석차로/성적으로/쓰지 않음 고르기, 계산 중 잠금, 교체 확인 문구 |
| `components/ModeChooser.jsx`, `components/RepairCriteriaPanel.jsx` | 계산 중 잠금 안내, 방식 잠금 문구 |
| `screens/S1Setup.jsx` | 남녀 수 조건 공용 부품(`GenderRuleSettings`)·보정 방식에서 재사용(필수면 펼침), 공용 `StartOverSection` |
| `screens/S3Collect.jsx` | 목표형 문장, 계산 중 문구, 버려진/낡은 결과 숨김, 가정 계산에 현재 기준 전달 |
| `screens/S4Dashboard.jsx`, `S5Editor.jsx`, `S6CouncilHost.jsx`, `S9Finalize.jsx` | 보정 방식 편차 카드 없음, incompatible 화면, 확정(다시 확인 필요) 표시, 내보내기 차단·변경 내역 CSV |
| `test/unit/repair_store.test.mjs` | F4 회귀 15건 추가, 미증명 문장 단언 갱신 |
| `test/e2e/repair_flow.spec.mjs` | 171행 미증명 문장 정규식만 새 문장으로 |

## 2. 지적별 고친 방법

| 지적 | 고친 방법 |
|---|---|
| R5 중요1 | S4에서 보정 방식이면 DeviationCard를 그리지 않고 `requestCard`도 부르지 않는다. 스토어 `requestCard`도 보정 안·incompatible 안이면 바로 돌아간다(엔진에 EXPLAIN_DEVIATIONS 0건). |
| R5 중요2 | 전체 방식의 "남녀 수" 블록을 `GenderRuleSettings`로 떼어 두 방식이 같이 쓴다. 보정 S1은 접힌 패널로 넣고 `genderRule.mode==='hard'`이면 펼친다. |
| R5 중요3(가)·R4-1 | `exportReadyOf`: 확정 안이 stale(제출·기준·설정·기초안·학급 구성 중 하나라도 바뀜)이면 `STALE`. S9 단추 비활성 + `exportResult`/`exportChanges` 안에서도 다시 검사. 저장·불러오기 뒤에도 같은 지문으로 판단하므로 유지. 확정 표시는 남기고 "(최종 확정 · 다시 확인 필요)"로 보인다. |
| R5 중요3(나) | `incompatibleOf`: 안이 지금 없는 반을 쓰거나 만들 때 학급 구성(classIds)과 다르면 true. S4/S5/S9는 안내 한 줄 + [수합 화면으로]만 보이고 비교·미리보기·카드·복제·협의회·최종 점검을 만들지 않는다. 기초안 교체 확인 창에 "이미 만든 안 n개는 다시 보정해야 합니다(새 학급 구성이 다르면 열어 볼 수 없게 됩니다)". |
| R5 중요4·R4-2 | 보정 안마다 meta에 `settingsHash`(보정 기준)·`setupHash`(남녀 규칙·고정 배정 등 그 밖의 설정)를 넣는다. 복제본은 meta를 그대로 물려받고, 작업 파일에 meta가 저장되므로 왕복 뒤에도 유지. 기준을 되돌리면 지문이 같아져 stale이 풀린다. |
| R5 중요5 | S1 맨 아래 공용 `StartOverSection`(접힘) → 확인 창 "지금까지의 명단·제출·편성안이 이 화면에서 지워집니다. 먼저 작업 파일로 저장해 두세요." → `actions.startOver()`(엔진·협의회 정리, 쓰던 방식을 기본으로 S1). |
| R5 경미2 | 석차·성적 열이 둘 다 있으면 `needMeasureChoice`: 반영 단추 비활성 + 스토어 `applyBasePlan`도 `MEASURE_CHOICE_NEEDED`로 거절. 한 열만 있으면 그 열이 눌린 채로 보이고 '쓰지 않음'으로 바꿀 수 있다. 고른 값은 `measure`로 build/match에 넘긴다. |
| R5 경미3 (1)~(6) | (1) S4 요약 `repairPlanSummaryText` (2) 계산 중 "보정하는 중입니다…" (3) 석차면 "평균 석차" (4) 미리보기 경고 `warningText` (5) 가정 계산에 실제 남녀 폭 (6) S9 "변경 내역만 CSV로 내려받기"(교사용 CSV를 고르고 기초안이 있을 때만). |
| R4-3 | `ws.view={activePlanId, finalPlanId}` 저장·복원. 없는 옛 파일은 가장 최근의 유효한 확정 안(없으면 최근 확정 안, 없으면 마지막 안)을 연다. |
| R4-4 | 방식·기초안·기준 단추를 계산 중 비활성 + "계산이 끝나거나 [취소]한 뒤에 바꿀 수 있습니다." 스토어는 계산 시작 때 입력 지문을 기억하고, 결과가 왔을 때 다르면 버린다: "계산하는 동안 자료가 바뀌어 결과를 쓰지 않았습니다. 다시 보정해 주세요." |
| R4-5 | 끝난 결과의 입력 지문이 지금과 다르면 run을 `outdated`로 바꾸고 S3는 결과·진단·가정 계산 대신 "자료가 바뀌었습니다. 다시 보정해 주세요."만 보인다(`selectors.runFresh`). |
| R4-6 | 자동 보정 직후 배정 지문(`autoHash`)과 보정으로 옮긴 학생(`autoChanges`)을 meta에 둔다. 지금 배정이 다르면 edited, 자동 보정 직후와 반이 달라진 학생 수를 `autoDiff`로. 대시보드: 소제목 "처음 자동 보정 때의 설명" + "그 뒤 직접 n명을 더 옮겼습니다…". |
| R4-7 | S4 위 문장이 꼭 고쳐야 할 문제로 옮긴 수와 권장 조건으로 더 옮긴 수를 나눠 말한다. S3는 목표형("되도록 적은 학생만"). '가장 적은/최소'는 증명된 결과에만 쓴다. |
| R4-8 | 평균 칸: 소수 첫째 자리가 같아 보이면 둘째 자리까지("71.68 → 71.72"), 그래도 같으면 "71.7 (거의 같음, 0.1 미만)". |

## 3. 지키는 것 확인

- 방식 카드 문구(`MODE_TEXT`) 한 글자도 안 바꿈. 새 색·글꼴·장식·그림 없음(기존 `banner`·`seg`·`panel--muted`·`btn--danger`만 씀). `data-tour` 값 그대로.
- `teacherText`의 `stages.soft.skipped`는 문자열·`{code}` 둘 다 받는다(`skippedCode`).
- 전체 자동 방식: full_flow 14/14로 회귀 없음.

## 4. 바뀐 글자 전후

| 위치 | 전 | 후 |
|---|---|---|
| 최소 이동 미증명(S4) | "…찾은 방법 중 가장 적은…" | "꼭 고쳐야 할 문제를 푸는 데 n명을 옮겼습니다. 이보다 적게 옮기는 방법이 없는지는 확인하지 못했습니다." |
| S4 요약 | (없음/일반 문장) | "꼭 고쳐야 할 문제를 풀고(n명), 권장 조건·지도 부담을 덜려고 m명을 더 옮긴 보정안입니다. 나머지 배정은 그대로입니다." 등 3가지 |
| S3 머리 | "…꼭 고쳐야 할 문제만 가장 적게 옮겨 풉니다." | "…꼭 고쳐야 할 문제를 되도록 적은 학생만 옮겨 풉니다." |
| S3 보정 안내 | "…꼭 고쳐야 할 문제만 가장 적은 학생을 옮겨 풉니다." | "…꼭 고쳐야 할 문제를 되도록 적은 학생만 옮겨 풀고, 정해 둔 한도 안에서 권장 조건도 덜어 봅니다." |
| S3 계산 단계 | "가장 적게 옮기는 방법을 찾는 중입니다…" | "되도록 적게 옮기는 방법을 찾는 중입니다…" |
| S4 계산 중 | (전체 방식 문구) | "보정하는 중입니다…" |
| 방식 잠금 | "…다른 방식으로 하려면 명단부터 새로 시작해 주세요." | "…준비 화면 아래 '처음부터 새로 시작'에서 명단부터 새로 시작해 주세요." |
| 기초안 교체 확인 | "이미 만든 편성안은 '예전 기초 배정안으로 만든 안'으로 표시되고, 다시 보정해야 확정할 수 있습니다." | "이미 만든 안 n개는 다시 보정해야 합니다(새 학급 구성이 다르면 열어 볼 수 없게 됩니다)." |
| 평균 이름(석차) | "성적 평균" | "평균 석차"(성적이면 그대로 "성적 평균") |
| 가정 계산 | "반 인원·남녀 수를 ±1명까지 허용하면" | 남녀 폭이 더 넓을 때 "반 인원을 ±1명까지 허용하면(남녀 수는 지금처럼 ±2명)" |
| 평균 칸 | "71.7 → 71.7" | "71.68 → 71.72" / "71.7 (거의 같음, 0.1 미만)" |
| 새 문구 | — | incompatible 안내, 내보내기 차단, 계산 중 잠금, 늦은 결과 버림, 낡은 결과, 석차·성적 고르기, 처음부터 새로 시작 확인·완료, "처음 자동 보정 때의 설명" |

## 5. 검증 결과 (app 폴더, 마지막 변경 뒤)

- `node --test test/unit/repair_store.test.mjs`: 51/51 통과(F4 회귀 15건 포함).
- `node --test "test/unit/*.test.mjs"`: 370/370 통과(repair_engine 포함).
- `npm.cmd run build`: 통과. 내 출력 폴더 `test/e2e/.out/dist-f4`로도 빌드.
- E2E(headless, `E2E_DIST=test/e2e/.out/dist-f4`): full_flow 14/14, repair_flow 8/8, tutorial_repair 7/7. 외부 요청·콘솔 오류·예외 0.
- `node test/review/r4_state.mjs`(고치지 않음) 관찰:
  - mid-run switch → `count: 0`(늦은 결과로 안을 만들지 않음) ✔
  - criteria reload / criteria rerun old → `stale: true` ✔
  - result after reimport → `undefined`(낡은 결과를 `outdated`로 바꿔 옛 요약을 더 보이지 않음) ✔
  - reimport confirmed / 왕복 뒤 → `stale: true, teacherExport: false` ✔
  - after second confirmation and reload → `restoredLast: true` ✔, restore active clone → `true` ✔
  - clone 줄은 `repairMinimalityLines(meta)` 원문을 그대로 찍는다(자동 보정 때 설명이라 의도대로 그대로). 화면은 그 위에 "처음 자동 보정 때의 설명 / 그 뒤 직접 2명을 더 옮겼습니다"를 붙인다.
  - **차이**: 마지막 시나리오 "new base while running"은 `B()`에서 `baseCompare(...)`가 null이라 TypeError로 끝난다. 계산 중 기초안을 바꾸면 늦은 결과를 버려(사양 R4-4) 편성안이 하나도 없기 때문이다. 스크립트가 옛 결함(늦은 결과로 안이 생김)을 전제로 쓰여 있어 생기는 차이이며, 같은 상황은 단위 시험 `[R4-4] … 기초 배정안을 바꿔도 결과를 쓰지 않는다`가 `planOrder.length === 0`, `run.status === 'discarded'`로 확인한다.

## 6. 남은 문제

- 보정 방식 미리보기의 판정('나빠짐'/BALANCE_WORSE)은 여전히 core `preview.mjs`의 가중 점수로 정한다. 화면에 가중치는 보이지 않지만 판정 기준이 보정 기준과 완전히 같지는 않다(core 범위라 손대지 않음).
- core `preview.mjs`의 경고에 count/expected가 없어 `PreviewPanel`이 `preview.report.warnings`에서 보충하고, 없으면 중립 문장으로 쓴다.
- 스토어는 계산 중 변경을 거절하지 않고(화면 단추만 잠금) 결과 도착 때 지문으로 버린다. 머리글의 작업 파일 불러오기 단추는 계산 중에도 잠그지 않았다(사양상 선택 항목, 따로 시험하지 않음).
- 반별 시트·석차/성적 고르기 E2E(선택 항목)는 추가하지 않았다. 스토어 단위 시험으로만 확인.
