# 학급 수 변경 재편성 · 독립 검증기 · 반별 점수 3열 — 독립 검증 보고 (Opus)

2026-12-18 · 합성(가상) 자료만 사용 · Firebase 에뮬레이터만 사용(운영 Firebase 접속 없음) · 제품 코드 수정 없음

## 결론

**통과(조건부 아님, 단 경미 4건 + 의견 1건).** 명세 05의 완료 기준(5→7, 7→5, 같은 학급 수 보정, 검증기 음성 사례, 불가능 조건, 점수 3열, 브라우저 갱신)은 구현 검증기와 별개로 만든 오라클로 다시 세어도 모두 맞았다. 치명·중요 결함은 재현되지 않았다. 다만 5→7에서 정원상 최소 38명보다 훨씬 많은 97~114명이 옮겨지는 점(명세 우선순위에는 맞음)은 선생님이 판단할 일로 남긴다(아래 "의견").

검증 순서: 명세(05)만 읽고 오라클(`app/test/review/opus_classcount_lib.mjs`·`opus_classcount_oracle.mjs`)을 먼저 써서 돌린 뒤, 구현 diff·`verifyPlan.mjs`·구현 보고서를 읽었다.

## 지적 목록

### 경미 1 — 새 반이 다 안 채워진 표에서는 빈 반·누락을 "꼭 고칠 문제"로 세지 않고 "꼭 고칠 문제가 없습니다"가 뜬다 (기존 동작, 명세 2.4가 유지하라고 한 부분)
- 입력: 가상 136명(기초 5개 반), 목표 5, 새 5반 학생 28명의 새 반을 모두 비움.
- 재현: `node test/review/opus_classcount_extra.mjs` → `partial/k5 class5 all blank` : `hard 0, plan_ok_shown true` (`opus_classcount_oracle.mjs`의 `analyze/missing whole class5`도 같은 결과).
- 기대(교사 요구 1 "빈 학급·학생 누락을 잡는다")와 실제: 요약 줄에 "새 반 배정 108/136명"은 나오지만 바로 아래 "꼭 고칠 문제가 없습니다"가 함께 뜬다. 명세 2.4는 "다 채우기 전에는 모자란 인원을 문제로 세지 않던 기존 동작 유지"라 결함은 아니다. 원래 버그(7개 반 설정 + 1~5반만 사용)는 한 명을 비워도 1~5반 정원 초과로 hard 5건이 잡혀 다시 숨지 않는다(`partial/k7 newClass1..5 + 1 blank` : hard 5, plan_ok false).
- 관련: `app/src/collab/verifyPlan.mjs:58`, `:60`(편집 중 미배정·하한 보류), `app/src/ui/sheet/PlanTab.jsx:72`(`plan.assigned > 0 && c.hard === 0`).
- 제안: 미배정이 남아 있으면 "꼭 고칠 문제가 없습니다" 대신 "아직 새 반이 없는 학생 N명"을 띄울지 선생님께 여쭙기(화면 문구 결정이라 고치지 않음).

### 경미 2 — 보정 방식인데 기초 반이 일부 비어 있으면 정원 초과도 판정하지 않는다 (기존 동작)
- 입력: 136명 모두 기초 반 없음, 방식 `repair`, 목표 5, 새 1반 18명·새 2반 37명.
- 재현: `opus_classcount_oracle.mjs` → `analyze/no base, uneven 18/37 (k=5 repair)` : `implHard 0`, 오라클은 정원 초과 5건.
- 실행은 `BASE_INCOMPLETE`로 막히고(오라클 `partialBase->5/7` : NOT_READY), 수정 전 코드(`baseReady` 조건)도 같았다. 빈 반은 이 경우에도 잡힌다(`no base, newClass 1..5, k=7` : EMPTY_CLASS 2건).
- 관련: `app/src/collab/verifyPlan.mjs:65`.

### 경미 3 — 재편성 결과가 아주 짧은 시간 제한에서는 달라진다
- 재현: `opus_classcount_extra.mjs` → `determinism/TL150-vs-TL10000 : same false`. 같은 제한 시간끼리는 매번 같다(TL 150·400·1500·10000 각각 2회 동일).
- 이 PC에서 고정 반복 30만 회가 약 0.3초에 끝나고(TL 300~10000 결과 모두 같음), 화면은 기본 10초를 쓴다. 30배 이상 느린 기기에서만 결과가 달라질 수 있다. 구현 보고서도 한계로 적었다.
- 관련: `app/src/core/engine/solver_lns.mjs:236`.

### 경미 4 — 재편성을 반영한 뒤에도 안내 띠가 "누르면 다시 나눕니다 … 적어도 38명이 옮겨집니다"로 남는다
- 재현: `opus_classcount_browser.mjs` "재편성 → … 다시 반영" 묶음. 반영 뒤 7개 반 19~20명·문제 0인데 안내 띠와 "학급 수 변경 재편성" 단추가 그대로이고, 다시 누르면 변경 0명.
- 학급 수 불일치는 기초 반 기준이라 계속 참인 것이 명세 2.1과 맞지만, 이미 끝난 표에서 "누르면 다시 나눕니다"는 혼동을 줄 수 있다. 관련: `app/src/ui/sheet/PlanOwner.jsx:171`~`:183`.
- (덧붙임) 390px 화면에서 표가 깨지지는 않지만, 새 3열은 표 안 가로 스크롤 1064px 중 오른쪽 끝에 있어 밀어야 보인다(스크린샷 3).

### 의견 — 5→7에서 옮겨지는 학생 수 (결함 아님, 명세 우선순위 ①필수 > ②균형 > ③기초 유지에 맞음)
- 엔진은 균형 점수가 **정확히 같을 때만** 기초 반 유지를 따진다(`refineResize`). 성적이 연속값이라 동점이 드물어 실제 이동은 97~114명(정원상 최소 38명).
- 오라클 쪽 간단한 지역 탐색(이동 38명 고정, 맞교환만)과 비교(관계 없음, 같은 자료):

| 자료 | 이동(엔진 / 38명안) | 인원·남·여 차 | 음·양·총합 차(엔진 / 38명안) | -3·+3 차(엔진 / 38명안) | 반 평균 성적 차(엔진 / 38명안) |
|---|---|---|---|---|---|
| uniform | 103 / 38 | 1·1·1 / 1·1·1 | 2·1·1 / 2·2·1 | 1·1 / 2·2 | 2.6 / 5.5점 |
| skewNeg | 106 / 38 | 같음 | 1·1·1 / 2·2·1 | 1·0 / 1·0 | 1.0 / 6.4점 |
| extremes | 97 / 38 | 같음 | 3·3·3 / 6·6·9 | 1·1 / 2·2 | 0.6 / 4.9점 |
| mostlyZero | 103 / 38 | 같음 | 3·3·3 / 3·6·3 | 1·1 / 1·2 | 0.2 / 3.6점 |

- 해석: 38명만 옮겨도 인원·성비는 똑같이 맞고, 총합 점수는 등급이 고르게 퍼진 자료에서는 거의 같다. 극단 등급이 많은 자료에서 음·양 합계 차가 2~3배, -3·+3 인원 차가 1명 더 벌어진다(제 탐색은 2만 번짜리 단순한 것이라 실제 가능한 최선보다 나쁜 쪽 추정이다). "균형을 조금(예: 정해 둔 허용 폭 안에서) 양보하고 기초 반을 더 지키는" 방식이 가능해 보이며, 이는 우선순위 해석의 문제라 선생님 결정 사항이다.

## 확인한 것

| 항목 | 결과 | 근거 |
|---|---|---|
| 5→7 (5가지 합성 자료 중 등급 확인된 4가지) 7개 반 19~20명·빈 반 0·누락/중복 0·필수 위반 0 | 통과 | oracle `5to7/*` oracleHard 0 |
| 7→5 (기초 7개 반, 4가지 자료) 27~28명, 6·7반 학생 모두 1~5반 | 통과 | `7to5/*`, `class6-7-moved all true` |
| 같은 학급 수 보정 5→5: 이동 인원 수정 전(HEAD 사본)과 비교 | 통과(4자료 모두 동일 5·7·6·5명, 배정도 같음) | `5to5/*/moved-compare notWorse true` |
| 6→4(97명)·4→9(31명)·3→8(97명)·구멍 기초 {1,2,4,5,7}→5/7·새 반 일부만 채움→5/7·전체 자동 6반 | 통과(정원·필수 위반 0) | oracle D·E 절 |
| 기초 반 일부 비어 있음 | 통과(NOT_READY, 원인 안내) | `partialBase->5/7` |
| 등급 미확인(null) 자료 | 해당 사항(자동 편성은 기존 규칙대로 NOT_READY, 점수 3열 계산만 확인) | `*/withNull`, `metrics/withNull` |
| 결정성(같은 입력 2회)·반영 뒤 재실행 추가 변경 0 | 통과 | `5to7/deterministic true`, `rerun-after-apply movedCount 0`, 브라우저 동일 |
| 불가능: 학생<학급(보정·전체), 동반 6명>정원 5(재편성·전체), 분리 6명>5반, 고정 9반>k(5·7), 한 반 고정 21명>20, 31명>30, 동반 학생 다른 반 고정(5·7), 동반+분리 모순 | 통과(모두 INFEASIBLE + 원인 문장, UNKNOWN·정상으로 새지 않음) | oracle F, extra 4 |
| 동반 6명·기초 5명씩 4반(정원 3~7, 불가능 아님) | 해당 사항 아님(BLOCKED_BY_CRITERIA, 보정 기준 때문이며 정상) | `together6>cap5 (4->4)` |
| 고정 29·30명을 1반에(정원 최대 30) | 해당 사항 아님(UNKNOWN, 수정 전 코드도 같음) | /tmp 비교 스크립트 |
| analyzeSheet vs 오라클: 빈 반(보정 6·7, 전체 6, 일치 기초에서 5반 비움)·초과·미달·범위 밖(6·30)·중복 id·기초 7반/목표 5 | 통과(모두 hard로 잡음, "문제 없음" 0건) | `analyze/*` MISSED false |
| analyzeSheet: 누락(미배정)·기초 없는 보정의 초과 | 실패 아님·기존 동작(경미 1·2) | `analyze/missing*`, `no base, uneven` |
| 가짜 엔진 결과(빈 반·명단 밖 학생·누락·없는 반 8·정원 21·잘못된 반 id·보정 경로 빈 반) → VERIFY_FAILED + 사유 | 통과 | extra 1 |
| 화면 안내 "적어도 N명" = 오라클 최소 이동(무작위 363건) | 통과(불일치 0) | `minimumMoves/random` |
| 반별 negSum·posSum·totalScore(5가지 자료, null 제외) | 통과 | `metrics/*` mismatches [] |
| verifyPlan 독립성: 엔진·어댑터의 instance.classes를 받지 않고 원자료에서 기초 인원·학급 수를 다시 셈 | 통과. 정원 공식 `capacity()`만 공유(명세 2.2가 허용) — 오라클이 공식을 따로 구현해 대조했고 차이 없음 | `verifyPlan.mjs`, `toInstance.mjs:124` |
| 옛 화면·같은 학급 수 보정 영향 | 통과. 새 가중치(여 3·총합 1)는 `resize || !repair`일 때만(`toInstance.mjs:188`), 옛 화면 `toEngineInstance`의 가중치엔 없음 → 0 처리. 고정 반복·refineResize는 resize에만. 보정 결과 HEAD와 동일 | 코드 읽기 + 5to5 비교 |
| 공동 편집 표의 "전체 자동" 결과는 가중치 추가로 바뀜 | 해당 사항(구현 보고서에 적힘, 시험 기대값 변경 1건) | `collab_instance.test.mjs` diff |
| -3·+3 쏠림: 재편성 결과 반별 -3·+3 인원 차 0~1 | 통과 | oracle ranges m3/p3 |
| 문제 문장에 등급·성적·메모 없음 | 통과(이름·반·관계만) | 브라우저 + diag 출력 |
| 브라우저: 가상 136명 → 학급 수 7 → 안내 띠(5→7, 19~20명, 적어도 38명)·꼭 고칠 문제 9건·"문제 없음" 없음 | 통과 | browser 묶음 2 |
| 브라우저: 재편성 → 미리 보기(113명) → 반영 → 7행 19~20명·문제 0 → 되돌리기(6·7반 0명) → 다시 실행 같은 113명 → 반영 뒤 재실행 0명 | 통과 | browser 묶음 3 |
| 브라우저: 점수 3열(글자·data-*)을 화면 학생 표(입력 표 등급 + 새 반 보기의 새 반 칸)에서 다시 센 값과 대조 | 통과(7개 반, 편집 4회 뒤마다, 5개 반에서도) | browser 묶음 4·5·7 |
| 브라우저: 등급 수정(-3→+3 총합 +6 즉시)·새 반 칸 이동·맞교환·+3→-3 | 통과 | browser 묶음 5 |
| 총합 굵게(700)·음수 `--err-fg` rgb(180,35,24)·양수 `--ok-fg` rgb(13,104,50)·0 기본색, 음·양 합계 칸 색 | 통과(음수 총합 반 포함) | getComputedStyle |
| 390px: 페이지 가로 넘침 없음, 표 안에서만 가로 스크롤 | 통과(경미 4 덧붙임 참고) | 스크린샷 3 |
| 학급 수 5로 → 자동 보정 → 27~28명·문제 0 | 통과 | browser 묶음 7 |
| 바깥 요청(에뮬레이터 외)·페이지 오류·콘솔 오류 | 통과(0건) | recordContext |
| 실제 두 대 PC·운영 Firebase·느린 태블릿에서 재편성 시간 | 미확인 | 돌려 보지 않음 |
| 스크린샷을 `app\test\review\out\`에 저장 | 미확인(이 폴더가 .gitignore에 없어 저장소 밖 `%TEMP%\opus_classcount_out\`에 저장: 1_before_resize_7.png·2_after_resize_7.png·3_mobile_390.png) | — |

## 실행한 명령과 결과 끝 줄 (모두 `app\`)

| 명령 | 끝 줄 |
|---|---|
| `git archive HEAD app/src \| tar -x -C %TEMP%\opus_cc_head` (수정 전 코드 사본, stash·checkout 없이) | 정상 |
| `node test/review/opus_classcount_oracle.mjs --head` | `DONE 76` · 종료 0 |
| `node test/review/opus_classcount_extra.mjs` | `DONE` · 종료 0 |
| `npm.cmd test` | `tests 477 · pass 477 · fail 0` · 종료 0 |
| `npm.cmd run test:sheet` (빌드 포함) | `묶음 21개 중 통과 21, 실패 0` · `Script exited successfully (code 0)` |
| `npx.cmd -y firebase-tools@15.40.0 emulators:exec --project demo-class-assignment --only auth,firestore "node test/review/opus_classcount_browser.mjs"` | `묶음 7개 중 통과 7, 실패 0` · `Script exited successfully (code 0)` (앞의 두 번은 내 스크립트의 선택자 실수로 실패, 고친 뒤 통과) |

새로 만든 파일: `app/test/review/opus_classcount_lib.mjs`, `opus_classcount_oracle.mjs`, `opus_classcount_extra.mjs`, `opus_classcount_browser.mjs`, 이 보고서. 제품 코드·기존 시험·`app/cloud/*`·루트 제안서는 건드리지 않았다(`web.gs`·`login.gs`의 변경 시각은 12-17로 이번 작업 전).
