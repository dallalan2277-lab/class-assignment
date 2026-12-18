# 옮기는 정도 3단계 · 균형에서 더 볼 것 · 편성 판 배치 — 독립 검증 보고 (Opus)

2026-12-18 · 합성(가상) 자료만 사용 · Firebase 에뮬레이터만 사용(운영 Firebase 접속 없음) · 제품 코드 수정 없음

## 결론

**조건부 통과.** 06(세 단계)의 핵심인 최소 이동·절충 허용 폭·필수 조건·결정성은 제 독립 정수계획(HiGHS에 제가 따로 세운 식)과 30여 개 자료에서 모두 일치했고, 08 배치는 세 화면 폭에서 모두 맞았다. 다만 **중요 2건**이 재현된다: ① "성적 강하게 + 절충"처럼 폭이 좁아 해가 없을 때 막힘 안내 대신 "자동 편성 중 오류가 났습니다"가 뜬다(브라우저에서도 재현). ② "성적 강하게"가 반 평균 성적 차를 오히려 키우는 자료가 독립 자료 6개 중 4개에서 나온다(07 5절 ③ 기준으로는 실패, 성격은 탐색 한계).

검증 순서: 명세(06·07·08)만 읽고 오라클(`opus_levels_lib.mjs`·`opus_levels_oracle.mjs`)을 먼저 써서 돌린 뒤 구현 diff·`resize.mjs`·`verifyPlan.mjs`·보고서를 읽었다. 첫 실행은 HiGHS를 끈 채 돌았고(제 시험 틀의 기본값), 브라우저와 같게 HiGHS를 켜고(`OPUS_HIGHS=1`) 다시 돌린 결과를 판정에 썼다.

## 지적 목록

### 중요 1 — 절충 기준에 막힐 때 "어느 지표가 막는지" 좁히는 계산이 시간 제한에 걸리면 '오류'로 끝난다
- 입력: 가상 136명(`demoSheet`), 기초 5반 → 목표 7반, 등급 고른 분포(seed 112), 성적 = 앞 6명 1000점·나머지 300+(i%40)점, 절충 + 성적 "강하게".
- 재현: `OPUS_HIGHS=1 node test/review/opus_levels_extra.mjs` → `blocked/acad-strong-agrees-ilp : st ERROR, ilp Infeasible`. 브라우저: `opus_levels_browser.mjs` 마지막 묶음 → 10.1초 뒤 빨간 띠 "자동 편성 중 오류가 났습니다. 다시 시도해 주세요."(스크린샷 `%TEMP%\opus_levels_out\g-acad-strong-1366.png`).
- 기대(07 2절·5절 ⑤): `BLOCKED_BY_CRITERIA` + 막는 지표 + "이 항목을 보통으로 낮추거나 다른 단계를 골라 보라". 실제: Worker가 `{"code":"INTERNAL","message":"getSolution failed with HiGHS status -1"}`를 내고 `ERROR`.
- 원인(제 임시 사본에 상태 기록만 넣어 확인): 첫 계산(폭 전체)이 약 8.3초 걸려 `infeasible`, 필수만 계산은 `optimal`, 그다음 지표를 하나씩 빼 보는 계산이 `timeLimit`으로 끝나는데 해가 없는 상태에서 `getSolution()`을 불러 예외가 난다. `app/src/core/engine/resize.mjs:137`(`solve(subset)`), `app/src/core/engine/repair/highs.mjs:112`(상태가 `infeasible`이 아니면 바로 `getSolution`). 구현 보고서는 "충돌 진단 시간이 모자라면 지표가 여러 개 함께 표시될 수 있다"고 적었으나 실제로는 예외로 끝난다. 같은 줄은 HEAD의 보정 계산에도 있었다(기존 위험). 재편성에서는 첫 `solve(limits)`(`resize.mjs:125`)가 해 없이 시간 제한에 걸려도 같은 예외가 날 수 있다(이 경우는 재현하지 않음).
- 같은 자료에서 성적 "보통"(±10%)은 정상 `BLOCKED_BY_CRITERIA`(평균 성적), "안 봄·약하게"는 정상 편성. 지도 부담 "강하게"만 막히는 자료(−3 학생 7명 중 2명 필수 동반)는 0.2초 안에 올바른 `BLOCKED_BY_CRITERIA` + "보통으로 낮추거나" 안내가 나온다.

### 중요 2 — "성적 강하게"가 반 평균 성적 차를 줄이지 못하고 거꾸로 가는 자료가 있다 (07 5절 ③ 기준 실패, 성격은 탐색 한계)
- 재현: `OPUS_HIGHS=1 node test/review/opus_levels_oracle.mjs emph` → `mono/*/academic` 줄의 `REVERSED`/`monotone:false`. 수치는 반 평균 성적의 최대−최소(점, 성적 0~1000·표준편차 약 150~200).

| 자료(구현자가 쓰지 않은 합성 자료) | 강하게 | 보통 | 약하게 | 판정 |
|---|---:|---:|---:|---|
| 136명·전체 자동 5반·normalish(seed 40) | 0.216 | 0.187 | 0.119 | 완전히 거꾸로 |
| 97명·전체 자동 4반·extremes(seed 42) | 0.572 | 0.230 | 0.263 | 강하게 > 보통 |
| 136명·5→7 균형 먼저·uniform(seed 43) | 1.493 | 0.907 | 0.235 | 완전히 거꾸로 |
| 136명·5→7 가장 적게·normalish(seed 45) | 36.83 | 33.62 | 37.41 | 강하게 > 보통 |
| 136명·전체 자동 6반·skewNeg(seed 41) | 0.588 | 0.713 | 1.340 | 맞음 |
| 136명·5→7 절충·baseCorr(seed 44) | 11.12 | 22.76 | 44.21 | 맞음 |

- 지도 부담(음의 합계 차·−3 인원 차)과 이전 반 섞기(이전 반 출신 차)는 같은 6개 자료에서 모두 순서가 맞았다(같은 값 포함).
- 해석: 결함이라기보다 한계다. 같은 입력이면 늘 같은 결과(결정적)이므로 우연이 아니다. "성적" 배율은 평균 편차(`acadDev`)와 상·중·하 분포 가중치를 함께 올리고(`toInstance.mjs:131`), 담금질은 30만 회 고정이라 평균 차가 이미 1점 안팎인 자료에서는 다른 성적 지표 쪽으로 움직인다(추정). 앞의 세 줄은 차이가 1.5점 이하(표준편차의 1% 미만)라 화면에서 실감하기 어렵지만, "가장 적게"(36.8 대 33.6점)는 이전 반 출신 차도 2→4명으로 함께 나빠졌다. 선생님께 "강하게는 그 지표를 늘 줄인다"고 안내하면 틀릴 수 있다.

### 경미 1 — 공동 표 '전체 자동'의 30만 회 고정: HEAD보다 목적값은 좋지만 반 평균 성적 차는 조금 커졌다
- 재현: `OPUS_HIGHS=1 node test/review/opus_levels_full.mjs` (지금 코드 / 그 줄만 끈 임시 사본 `%TEMP%\opus_lv_nocap`(10초 시간 기준) / HEAD 사본). 세 결과를 지금 가중치의 검증기 점수로 똑같이 다시 매겼다(낮을수록 좋음).

| 자료 | 지금(점수·평균 차·시간) | 30만 회 제한 끔 | HEAD |
|---|---|---|---|
| uniform 5반 | 39.485 · 0.263 · 0.25초 | 39.412 · 0.030 · 10초 | 42.643 · 0.100 · 10초 |
| skewNeg 5반 | 34.209 · 0.304 · 0.48초 | 34.153 · 0.141 | 36.519 · 0.063 |
| extremes 6반 | 34.567 · 0.215 · 0.44초 | 34.530 · 0.100 | 34.531 · 0.105 |
| normalish 7반 | 51.453 · 0.911 · 0.54초(이전 반 출신 차 2) | 50.258 · 0.655(1) | 53.638 · 0.565(1) |
| mostlyZero 5반 | 46.242 · 0.111 · 0.33초 | 46.205 · 0.013 | 48.615 · 0.037 |
| uniform 4반 | 40.219 · 0.235 · 0.42초 | 40.153 · 0.082 | 41.635 · 0.029 |

- 지금 목적값은 6개 모두 HEAD보다 좋고(HEAD는 여학생·총합 가중치가 없어 여 차 2명이 3곳), 시간은 10초 → 0.5초 안팎이다. 다만 같은 코드에서 10초를 다 쓰는 것보다 목적값이 0.1~2.3% 나쁘고, 반 평균 성적 차는 6곳 모두 HEAD보다 크다(최대 0.91 대 0.57점). 남·여·음·양·총합·−3·+3 차는 HEAD와 같거나 좋다. 브라우저 전체 자동 0.55초.
- 관련: `app/src/core/engine/solver_lns.mjs:236`.

### 경미 2 — "가장 적게"가 정원상 최소보다 많을 때 화면이 그 이유를 말하지 않는다
- 예: 7→5(기초 7반, 고정 1명·필수 동반 포함) "가장 적게" 39명, 정원상 최소 38명. 제 정수계획도 39명이라 "가장 적게 옮기는 방법임을 확인했습니다"는 맞다. 하지만 미리 보기는 "정원 때문에 적어도 38명 … 가장 적게 옮기는 방법임을 확인했습니다"만 있어, 왜 1명 더인지(필수 관계·고정) 알 수 없다. 06 5절은 단위 시험 항목으로 "이유가 설명됨"을 요구했고 구현 보고서에는 이유가 적혀 있다. 관련: `app/src/collab/autoAssign.mjs:176`.

### 경미 3 — 좁은 화면 다듬기(눈으로 본 것)
- 390px `옮기는 정도`: "가장 적게 옮기기" 칸의 좌우 안쪽 여백이 0이라 글자가 칸 끝에 붙는다(잘리지는 않음, `scrollWidth ≤ clientWidth`). 389px 이하는 세로로 쌓이게 되어 있어 390px이 가장 빡빡한 폭이다(`b-390x800.png`, `c-390x800.png`).
- 390px 미리 보기 3번째 줄(꼭 고칠 문제 → … → 기초 배정에서 38명 변경)이 네 줄로 접히며 줄 끝마다 "·"가 매달린다(`d-390x800.png`). 읽는 데 문제는 없다.
- 전체 자동으로 방식을 바꾼 뒤에도 앞서 재편성 반영 때의 초록 띠 "새 반 38명을 표에 반영했습니다"가 남아 있다(`f-1024x768.png`). 이번 범위 밖 기존 동작으로 보인다.

## 확인한 것

| 항목 | 결과 | 근거 |
|---|---|---|
| 세 단계 · 필수 위반 0 · 정원(19~20, 27~28, 24~25, 3~4, 34, 13~14) — 136명 5→7(7자료)·7→5(5자료)·6→4, 97명 6→4(3)·5→7, 31명 4→9(3) | 통과(자료 24개, 정상 결과 70개 모두) | `levels.jsonl` oracleHard 0 |
| 이동 수 가장 적게 ≤ 절충 ≤ 균형 먼저 | 통과(22개 자료) | 예: 5→7 baseCorr 38 / 63 / 108 |
| "가장 적게 옮기는 방법임을 확인" 주장 = 제 정수계획 최솟값(가장 적게·절충) | 통과(주장 46건 + 균형 선택별 절충 28건 모두 일치, 틀린 주장 0) | `ilpMin`·`ilpCmp` 열 |
| 증명 못 했을 때 "더 적게 옮기는 방법이 있을 수 있습니다" | 통과(HiGHS 켬: 24건 모두 균형 먼저, HiGHS 끔: 하한에 못 미친 결과 모두) | `saysMaybe` |
| 절충 결과가 06·07 폭을 지킴(구현 `resizeLimits` 안 읽고 계산, 모집단·표본 표준편차 둘 다) | 통과(위반 0, 균형 선택 7종 × 4자료 + 석차 1건 포함) | `tolViolations`, `extra.jsonl tol/*` |
| 폭 안에 해가 없음 → `BLOCKED_BY_CRITERIA` + 막는 지표 문장, 폭을 몰래 넓힌 ok:true 없음 | 통과(−3 6명 동반 → "-3 등급 인원", 성적 3명 극단 → "평균 성적(석차)", 지도 부담 강하게만 막히는 자료) / **실패 1건**(중요 1) | `blocked/*` |
| 필수 자체가 불가능(동반 21명 > 정원 20) → 세 단계 모두 `INFEASIBLE` | 통과 | `infeasible/together21/*` |
| HiGHS를 못 불러올 때 폭 막힘 | 해당 사항(`UNKNOWN`, 폭을 넓히지 않음) | `levels_nohighs.jsonl` |
| 모두 "보통" = 옵션 없음(전체 자동, 세 단계) | 통과(2자료 × 4경로, 배정 동일) | `emph/allNormal=none/*` |
| 성적 "안 봄": 성적만 다른 자료(다른 seed, 1000−성적 뒤집기)의 배정 같음 | 통과(2자료 × 4경로 × 3쌍) | `emph/acadOff/*` |
| 강하게 ≤ 보통 ≤ 약하게: 지도 부담·이전 반 섞기 | 통과(6자료) | `mono/*/burden`, `mono/*/mixing` |
| 강하게 ≤ 보통 ≤ 약하게: 성적 | **실패(6자료 중 4)** | 중요 2 |
| 같은 학급 수 보정: 옵션(강하게·안 봄 등, 단계 값까지)을 줘도 결과 = 옵션 없음 = HEAD | 통과(3자료, 이동 8·7·6명, 배정 동일) | `repair5/*` |
| 전체 자동 품질·시간 | 경미 1(목적값은 HEAD보다 좋음, 평균 성적 차는 조금 큼, 0.25~0.54초) | `full.jsonl` |
| 결정성 2회 동일, 반영 뒤 같은 단계·선택 재실행 추가 변경 0 | 통과(단계 3 × 선택 조합 5) | `det/*` |
| 가짜 Worker: 절충 폭 위반(남녀 맞교환) → `VERIFY_FAILED` + "새 1반의 남학생 수 지표가 절충 기준을 벗어났습니다" | 통과 | `fake/compromise-tol-broken` |
| 가짜 Worker: 지도 부담 강하게의 좁은 폭(±2)만 어긴 결과 → `VERIFY_FAILED` | 통과(검증기가 바뀐 폭을 씀) | `fake/burdenStrong-tight-break` |
| 가짜 Worker: 빈 반(세 단계 모두) → `VERIFY_FAILED` + "새 7반에 배정된 학생이 없습니다" | 통과 | `fake/*-emptyClass` |
| 독립 검증기: 엔진의 묶음·합계·경계 없이 표에서 다시 셈, 숫자 상수(`resizeLimits`)만 공유 | 통과(코드 읽기) | `verifyPlan.mjs` `checkCompromise` |
| 선택이 방 설정·Firestore에 저장 안 됨 | 통과: `firestore.rules`·`backend.mjs`·설정 패치 파일 변화 없음, 값은 화면 상태(`auto.resizeLevel`·`auto.emphasis`)만. 브라우저 새로 고침 뒤 절충·모두 보통 | git status, 브라우저 |
| 옛 화면(?classic) 영향 | 통과(코드 읽기): 새 가중치·배율은 `makeInstance`(공동 표)에만, 30만 회 고정은 `resize` 또는 `source.kind === 'collab-sheet'`일 때만 | `toInstance.mjs`, `solver_lns.mjs:236` |
| 문제·결과 문장에 등급·성적·메모 없음 | 통과(메모 "비밀메모XYZ"·성적 777.7 넣고 세 단계 문장 검사) | `text/no-memo-score` |
| 브라우저: 학급 수 7 → 기본 "절충", 균형 선택 모두 보통·요약 "모두 보통", 보정 기준 상자 없음 | 통과 | browser 묶음 2 |
| 브라우저: 세 단계 미리 보기 반별 차이 표 8칸·"기초 배정에서 N명 변경" = 반영 뒤 화면 표(새 반 칸·등급 칸)에서 다시 센 값 | 통과(절충 38 / 가장 적게 38 / 균형 먼저 107, 8칸 모두 글자까지 일치) | browser 묶음 3~5 |
| 브라우저: 돌려 본 결과 줄 "가장 적게 옮기기 38명 · 절충 38명 · 균형 먼저 107명" | 통과 | browser 묶음 6 |
| 브라우저: 단계를 바꾸면 미리 보기 사라짐 / 균형 선택 하나 바꾸면 미리 보기·돌려 본 결과 사라짐, 다시 돌릴 수 있음 | 통과 | browser 묶음 3, 7 |
| 브라우저: 계산 중 고르기(설정 줄·옮기는 정도·균형 상자)·학급 수 잠김 | 통과(계산 중 활성 단추 0) | browser 묶음 5 |
| 브라우저: 새로 고침 → 절충·모두 보통·돌려 본 결과 없음 | 통과 | browser 묶음 8 |
| 브라우저: 같은 학급 수(5)는 보정 기준만, 전체 자동은 균형 상자만 | 통과 | browser 묶음 1, 10, 11 |
| 브라우저: 절충 반영 → 7행 19~20명, 점수 3열 = 화면 표에서 다시 센 값, 등급 수정·이동·맞교환 뒤 즉시 갱신 | 통과 | browser 묶음 9 |
| 08 배치(1366×768·1024×768·390×800, 상태 a·b·c·d·e·f): 안내 띠 안에 고르기·단추 없음 | 통과 | 18장 측정 |
| 접힌 상자 높이 | 통과(모두 52px) | 측정 |
| 쪽 가로 넘침 | 통과(0px), 반별 현황·차이 표는 표 안에서만 가로 스크롤 | 측정 |
| 좁은 화면 고르기: 한 줄에 같은 폭(차이 0px), 글자 넘침 없음 | 통과(경미 3의 여백 제외) | 측정 + 스크린샷 |
| 키보드: Tab으로 편성 방식·성적 종류·옮기는 정도·성적·지도 부담·이전 반 섞기 모두 닿음, `:focus-visible` 외곽선 3px, 방향키로 값 바뀜 | 통과 | browser 묶음 7 |
| 브라우저 시간: 절충 0.29초·가장 적게 0.40초·균형 먼저 0.52초·전체 자동 0.55초 | 통과(10초 안) / 중요 1 자료는 10.1초 뒤 오류 | browser |
| 바깥 요청·페이지 오류·콘솔 오류 | 통과(0건) | recordContext |
| 실제 두 대 PC·운영 Firebase·느린 태블릿(wasm HiGHS 시간) | 미확인 | 돌려 보지 않음 |
| 대비 4.5:1 수치 측정 | 미확인(구현 보고서 값만 있음, 저는 재지 않음) | — |
| 첫 `solve(limits)`가 해 없이 시간 제한에 걸리는 경우 | 미확인(같은 예외 경로로 보이나 재현 자료를 만들지 않음) | — |

## 실행한 명령과 결과 끝 줄 (모두 `app\`)

| 명령 | 끝 줄 |
|---|---|
| `git archive HEAD app/src \| tar -x -C %TEMP%\opus_lv_head` (수정 전 사본, stash·checkout 없이) | 정상 |
| `node test/review/opus_levels_oracle.mjs levels blocked` (HiGHS 끔, 첫 실행) | `{"DONE":true,"fails":[]}` |
| `OPUS_HIGHS=1 node test/review/opus_levels_oracle.mjs levels blocked det` | `{"DONE":true,"fails":[]}` |
| `OPUS_HIGHS=1 node test/review/opus_levels_oracle.mjs repair full` | `{"DONE":true,"fails":[]}` |
| `OPUS_HIGHS=1 node test/review/opus_levels_oracle.mjs emph` | `{"DONE":true,"fails":[]}` (단조성은 기록만 — `REVERSED` 2줄·`monotone:false` 2줄) |
| `OPUS_HIGHS=1 node test/review/opus_levels_full.mjs` | `{"DONE":true}` |
| `OPUS_HIGHS=1 node test/review/opus_levels_extra.mjs` | `{"DONE":true,"fails":["blocked/acad-strong-agrees-ilp"]}` |
| `npm.cmd test` | `tests 495 · pass 495 · fail 0` · 종료 0 |
| `npm.cmd run build` | `✓ built in 339ms` · 종료 0 |
| `npm.cmd run test:sheet` | `묶음 22개 중 통과 22, 실패 0` · `Script exited successfully (code 0)` |
| `npx.cmd -y firebase-tools@15.40.0 emulators:exec --project demo-class-assignment --only auth,firestore "node test/review/opus_levels_browser.mjs"` | `묶음 12개 중 통과 11, 실패 1`(중요 1) · `Script exited unsuccessfully (code 1)`. 앞의 세 번은 제 스크립트 실수(대기 조건이 안내 띠를 결과로 착각, 새로 고침 대기 선택자, 정규식 이스케이프)로 실패, 고친 뒤 위 결과 |

- 결과 파일·스크린샷: `%TEMP%\opus_levels_out\`(levels·levels_nohighs·repairfull·emph·full·extra `.jsonl`, `browser.log`, `a~f-{1366x768,1024x768,390x800}.png`, `g-acad-strong-1366.png`). 원인 확인용 임시 사본 `%TEMP%\opus_lv_nocap`(상수 한 줄과 상태 기록 한 줄만 바꾼 복사본, 저장소 밖). 임시로 만든 node_modules 연결은 지웠다.
- 새로 만든 파일: `app/test/review/opus_levels_lib.mjs`, `opus_levels_oracle.mjs`, `opus_levels_extra.mjs`, `opus_levels_full.mjs`, `opus_levels_browser.mjs`, 이 보고서. 고친 파일: `app/test/review/opus_classcount_lib.mjs`(`OPUS_HIGHS=1`이면 HiGHS를 켜는 한 줄). 제품 코드·기존 시험·`app/cloud/*`·루트 제안서는 건드리지 않았다.
