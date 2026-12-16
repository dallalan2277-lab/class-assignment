# Gate 2A 작업 명세 — W4-T: 튜토리얼을 두 편성 방식에 맞게 고치기

## 1. 목적
`▶ 가이드`(실습형 코치)와 `? 설명 보기`(화면별 설명)가 "기존 반편성안 보정(추천)"과 "전체 자동 반편성" 두 방식을 모두 안내하게 한다. 지금 가이드는 전체 자동 흐름만 안다.

## 2. 읽을 것
- `C:\Users\JWK\projects\class-assignment\AGENTS.md`
- `docs\gate2a\00_design_dual_mode.md`(목표·원칙·5.5 화면, [개정 1]·[개정 2]), `docs\reports\g2a-w3-ui-store.md`(새 화면·새 `data-tour` 11개·가이드 관련 변경), `docs\specs\gate2a-f3-ui-followup.md`(같은 시간에 진행 중인 화면 보완 — 문구가 조금 바뀔 수 있다)
- 대상: `app\src\ui\tutorial\{tourSteps,tourSandbox,tourLogic,index}.mjs`, `TourOverlay.jsx`, `tutorial.css`, `app\src\ui\state\demoData.mjs`, `app\src\ui\screens\S0Home.jsx`(가이드 시작 단추), `app\test\unit\tutorial.test.mjs`, 참고 `app\test\e2e\full_flow.spec.mjs`의 T1·T2·SEL 시나리오

## 3. 요구 사항
### 3-1. 코치 트랙 3개
| 트랙 | 내용 |
|---|---|
| `repair` (새로, **추천·첫 번째**) | "기존 반편성안 보정" 담당자 실습. 가상 학생 136명 + 가상의 기초 반편성안 + 담임 제출이 모두 모인 샌드박스에서 시작한다. |
| `coordinator` (기존) | "전체 자동 반편성" 담당자 실습. 지금 10단계 그대로 동작해야 한다. 샌드박스 프로젝트는 전체 자동 방식임을 분명히 한다(`assignmentMode:'full'` 또는 `pendingMode:'full'`) — 방식 선택 화면이 생겨도 기존 단계의 대상 요소가 모두 보여야 한다. |
| `homeroom` (기존) | 담임 실습. 그대로. 두 방식 모두 담임 입력은 같다는 한 문장만 인트로에 더한다. |

`repair` 트랙의 흐름(단계 수는 10~12개 안에서 조정):
1. 인트로 — 평가 담당자가 석차로 만든 기초 반편성안을 **최대한 그대로 두고**, 담임 입력으로 드러난 문제만 가장 적은 학생 이동으로 푼다는 것. 순서 목록.
2. S1 방식 카드(`s1-mode-chooser`, `s1-mode-repair`) — 두 방식의 차이. 카드 문구는 화면에 있는 그대로를 가리킨다.
3. S1 기초 배정 가져오기(`s1-import-baseplan`) — 어떤 엑셀을 넣는지(한 시트에 배정 반 열 / 배정 반마다 시트), 이름이 같거나 빠진 학생이 있으면 프로그램이 멈추고 묻는다는 것. 샌드박스에는 이미 들어 있다.
4. S3 수합 표(`s3-collect-table`) — 담임 입력이 모여야 점검할 수 있다.
5. S3 **"무엇이 문제인가"**(`s3-base-diagnosis`) — 꼭 고쳐야 할 문제 / 되도록 풀 요청 / 지도 부담이 몰린 반.
6. S3 보정 기준(`s3-repair-criteria`) — 반 인원·남녀 수·반 평균을 얼마나 지킬지는 선생님이 정하고, 프로그램은 스스로 넓히지 않는다.
7. S3 [자동 보정] 누르기(`s3-btn-repair`, 실습 `click`) → 결과 화면으로.
8. S4 요약(`s4-repair-summary`) — 전체·그대로 둔 학생·바뀐 학생 수와 비율.
9. S4 **"누구를 교환하면 해결되는가"**(`s4-repair-exchanges`) — 교환 묶음과 근거.
10. S4 **"교환 이후 다른 문제는 없는가"**(`s4-repair-verify`, 이어서 `s4-repair-class-table`) — 필수 위반 0건, 반별 전후.
11. S5 직접 고치기 — 학생 카드의 "기초 ○반" 표시와 미리보기의 "기초 배정과 달라지는 학생 수".
12. S9 내보내기(`s9-export-panel`) — 교사용 엑셀의 기초 배정 반·변경 표시·변경 내역. 되짚기·마침.
- 필요한 준비(`requires`/`provides`)는 기존 구조(`conflictsResolved`, `planReady`)를 그대로 쓴다. 사용자가 실습을 건너뛰면 통합 쪽(`appStore`)이 대신 채운다 — W3가 `planReady`를 방식에 따라 보정 실행으로 바꿔 두었다.
- 문구 규칙: 쉬운 한국어, 알고리즘 용어 금지. **"최적", "가장 좋은 배정"이라고 단정하지 않는다.** 최소 이동이 확인됐는지는 "화면의 안내 문장을 확인하세요"처럼 화면이 실제로 보여 주는 문장을 가리킨다. 교육적 판단은 선생님이 한다는 점을 한 번 넣는다.

### 3-2. 샌드박스 가상 자료 (`demoData.mjs`, `tourSandbox.mjs`)
- `repair` 트랙용 가상 자료를 결정적으로(같은 seed면 같은 결과) 만든다: 가상 학생 136명, 가상 석차, 석차 순으로 고르게 나눈 기초 반편성안(새 학급 5개), 담임 제출 전부 모임.
- 기초 배정안에는 담임 입력으로 드러나는 문제가 **조금만** 들어 있어야 한다(가이드가 읽기 좋게): 필수 분리 위반 2쌍, 갈라진 필수 동반 1쌍, 되도록 떨어뜨리기 충돌 1~2쌍 정도. 자동 보정 결과가 `REPAIRED`이고 바뀌는 학생이 10명 이하가 되게 한다(단위 시험으로 고정: 샌드박스 자료를 `runRepair`에 넣어 상태·이동 수·필수 위반 0 확인. HiGHS 없이도(`loadHighs:false`) 같은 상태가 나오는지 확인).
- 기초 배정안은 core의 정식 함수(`makeBaseAssignment` 등, `core\importers\basePlan.mjs`·`core\schema\schema.mjs`)로 만들어 `validateProject`를 통과해야 한다(정원 = 기초 인원 ± 2).
- 이름은 지금처럼 `가상학생NNN`만. 실제 학생 정보 금지.
- 기존 원칙 유지: 가이드를 시작하면 실제 작업 자료를 보관하고, 끝내면 그대로 되돌린다.

### 3-3. 시작 단추와 설명 보기
- S0의 가이드 시작 단추: `repair` 트랙 단추를 새로 두고(`data-tour="btn-start-repair-tour"`, 추천 표시는 글자로만) 첫 번째에 놓는다. 기존 `btn-start-coordinator-tour`는 글자를 "전체 자동 반편성 연습"처럼 방식이 드러나게 바꾼다. 가이드 목차(트랙 고르는 곳)가 따로 있으면 거기도 3개.
- `? 설명 보기`(`SCREEN_HELP_TOURS`): S1·S3·S4·S5·S9에 보정 방식 요소 설명을 더한다. 화면에 없는 요소는 지금처럼 자동으로 건너뛰므로, 방식에 따라 보이는 것만 설명된다. S1에는 두 방식 카드 설명이 두 방식 모두에서 나온다.
- 첫 진입 환영 카드에 두 방식이 있다는 한 문장.
- `TOUR_CONTRACT_IDS`(20개)는 그대로 두고, 보정 방식 화면에 반드시 있어야 하는 값 목록 `TOUR_REPAIR_CONTRACT_IDS`를 새로 만든다(W3의 11개 + `btn-start-repair-tour`). `TOUR_OPTIONAL_IDS`도 필요하면 넓힌다.

## 4. 범위
- 고칠 파일: `app\src\ui\tutorial\**`, `app\src\ui\state\demoData.mjs`, `app\src\ui\screens\S0Home.jsx`, `app\test\unit\tutorial.test.mjs`, 새 E2E `app\test\e2e\tutorial_repair.spec.mjs`(기존 `helpers.mjs`를 import만).
- `app\src\ui\state\appStore.mjs`는 **튜토리얼 함수만**(`sandboxState`, `enterTutorialSandbox`, `requestTour`, 가이드 준비(`planReady`·`conflictsResolved`) 처리, 관련 export) 필요한 만큼만 고친다. 같은 시간에 다른 워커가 이 파일의 다른 부분을 고치고 있으니, 고치기 직전에 파일을 다시 읽고 좁은 범위만 바꾼다. 바꾼 함수는 보고서에 적는다.
- 건드리지 않는 곳: `core\**`, `worker\**`, `src\ui\components\**`, `S0Home.jsx` 외의 `screens\**`, `test\e2e\full_flow.spec.mjs`·`helpers.mjs`·`data.mjs`(다른 워커 담당), 다른 시험 파일. 화면에 `data-tour`가 더 필요하면 직접 붙이지 말고 보고서에 "어느 요소에 어떤 값"을 적는다.
- 디자인: 기존 가이드 모양(tutorial.css) 그대로. 그림·아이콘을 CSS·SVG 코드로 그리지 않는다. 화면을 눈에 띄게 바꾸는 곳(S0 단추 묶음)은 Impeccable로 점검한다.
- 커밋·푸시 금지. 합성 자료만. 외부 요청 금지. Windows에서는 `npm.cmd`. 실제 창 금지(headless만). 브라우저 확인용 빌드는 **자기 출력 폴더**로: `npm.cmd run build -- --outDir test/e2e/.out/dist-tour --emptyOutDir` 후 `serveDist(그 폴더)`.

## 5. 완료 기준 (작업 폴더 `C:\Users\JWK\projects\class-assignment\app`)
- `node --test test/unit/tutorial.test.mjs` 전부 통과(새 트랙 구조·문구 규칙·`TOUR_REPAIR_CONTRACT_IDS`·샌드박스 자료의 보정 결과 시험 포함. 기존 시험은 3개 트랙에 맞게 고쳐도 되지만 검사를 약하게 만들지 않는다).
- `node --test "test/unit/*.test.mjs"` 전부 통과(`repair_store.test.mjs`는 다른 워커가 작업 중이라 그 파일만 실패하면 원인만 적는다).
- `node test/e2e/tutorial_repair.spec.mjs`(headless): `repair` 트랙을 처음부터 끝까지(실습 단계는 실제 요소를 눌러서) 진행, 종료 뒤 실제 작업 자료가 되돌아오는지, 보정 방식 화면에서 `TOUR_REPAIR_CONTRACT_IDS`가 모두 보이는지, 외부 요청 0·콘솔 오류 0. 단계마다 1280×720 화면을 `test/e2e/.out/tour-repair/NN.png`로 저장한다(총괄 검수용).
- `npm.cmd run build` 통과.
- 결과 보고 `docs\reports\g2a-w4-tutorial.md`: 바꾼 파일, 트랙별 단계 목록, 바꾼 `appStore` 함수, 검증 결과, 남은 문제.
