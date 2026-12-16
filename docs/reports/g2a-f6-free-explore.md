# G2A-F6 보고 — 가이드 없이 연습 자료로 자유롭게 살펴보기

작성: 2026-12-16 · 브랜치 `feat/repair-mode` · 커밋하지 않음 · 합성 자료만(가상학생001~136, 보관확인학생01~20)

## 1. 동작

- **들어가는 길 두 곳**
  - 처음 화면(S0) 연습 구역 아래 "가이드 없이 자유롭게 살펴보기" 묶음의 [보정 연습]·[전체 자동 연습]·[담임 입력 연습] → `requestTour(track, { view:'free' })`. 언제 눌러도 **새 연습**(가상 자료를 처음 상태로)이다.
  - 가이드 바(모든 장면, 마침 장면 포함)의 [가이드 끄고 자유롭게 살펴보기] → **같은 연습 안에서** 바꾼다. 그때까지 만든 상태(보정안·화면)를 그대로 이어 쓴다.
- **자유롭게 살펴보는 동안**: 노란 테두리·어둡게 가리기·누르기 막기·단계 강제 이동·Esc 가로채기가 전혀 없다(`FreeExploreBar`는 이벤트를 하나도 붙이지 않는다). 실제 화면을 그대로 쓴다. 보정 연습 자료에는 기초 배정안 + 5개 반 제출이 들어 있어 [자동 보정]을 바로 누를 수 있고, 결과(S4)·직접 고치기(S5)·최종 확정(S9)까지 직접 간다. 전체 자동 연습은 명단·제출(충돌 1건은 선생님이 직접 정함), 담임 연습은 담임 화면(S2)이다.
- **위쪽 안내 띠**: `[보정 연습] 연습 자료로 살펴보는 중입니다. 여기서 한 일은 선생님 자료에 남지 않습니다. [가이드 따라가기] [연습 끝내기]`. 창 맨 위에 붙고 화면 전체를 띠 높이만큼 내려(가이드 위쪽 띠와 같은 `--tour-ribbon-height` 방식) 머리 줄·본문을 가리지 않는다. 1024·1280 폭에서 한 줄(높이 49px). `<body>` 맨 앞에 넣어 Tab 한 번에 띠 단추에 닿는다. 기존 `.ribbon`·`.btn`·`.role-tag` 부품과 색 변수만 썼다.
- **[가이드 따라가기]** (또는 자유롭게 살펴보는 중의 머리 줄 [▶ 가이드]): 멈췄던 장면이 지금 연습 자료와 맞으면 그 장면부터("살펴보던 연습 자료 그대로, 멈췄던 단계부터 이어서 안내해요."). 맞지 않거나(역할을 내려놓음, 처음부터 새로 시작해 명단이 없음, 방식이 바뀜, 결과가 필요한데 만들 수 없음), 멈춘 장면이 없거나(S0에서 바로 시작) 첫 장면이면 **연습 자료를 처음 상태로 되돌리고 처음부터**("연습 자료를 처음 상태로 되돌리고 가이드를 처음부터 안내해요."). 판단은 순수 함수 `tourLogic.practiceFits`·`resumePoint` + `store.practiceFacts()`.
- **[연습 끝내기]**: 기존 가이드 끝내기와 같다(`exitTutorialSandbox` 한 번). 연습 중 저장·불러오기 막기:
  - 머리 줄 [작업 파일 저장·불러오기]: 연습 중에는 창을 열지 않고 이유를 알림 줄에 보여 준다(전에는 말없이 꺼져 있었다).
  - `saveWorkspace`·`loadWorkspace`(S0 "하던 작업 이어 하기" 포함)·`wipeAll`(S9 "모두 지우기"): 연습 중이면 `code:'IN_PRACTICE'` + 이유 알림, 아무것도 바꾸지 않는다. 엑셀·변경 내역 내려받기는 가상 자료 파일만 내려받고 메모리의 원래 자료는 건드리지 않는다(지금처럼 둠).
  - 연습 중에 창을 닫으려 하면, 보관해 둔 선생님 자료에 저장하지 않은 작업이 있을 때만 확인을 묻는다(`TourHost`, 전에는 연습 중에 확인이 없었다).
- **[← 처음 화면]·[▶ 가이드]·[? 설명 보기] (항목 6)**: [← 처음 화면]은 **연습을 유지**한다(띠가 남고, S0 안내가 "연습 자료로 살펴보는 중입니다…"·[담당자 연습 화면으로 돌아가기]로 바뀜). [▶ 가이드]는 [가이드 따라가기]와 같다. [? 설명 보기]는 연습을 그대로 두고 설명만 겹쳐 연다(전에는 설명 보기가 가이드 모드를 바꿔 연습을 끝낼 수 있는 구조였다). S0 연습 단추는 새 연습으로 깨끗하게 다시 시작한다.
- 구조: 가상 자료 넣기·되돌리기를 `CoachOverlay`에서 새 `PracticeSession`으로 옮겼다(연습 한 번 = 넣기 1회·되돌리기 1회, 안에서 가이드 ↔ 자유 전환). `CoachOverlay`를 따로 쓰면(`managed` 없이) 예전처럼 스스로 넣고 되돌린다. 기존 단계·문구·`data-tour`·`TOUR_CONTRACT_IDS`(20)·`TOUR_REPAIR_CONTRACT_IDS`(12)는 그대로.

## 2. 바꾼 파일

| 파일 | 내용 |
|---|---|
| `tutorial/tourSteps.mjs` | `FREE_*` 문구 상수 |
| `tutorial/tourLogic.mjs` | `practiceFits`, `resumePoint` |
| `tutorial/TourOverlay.jsx` | `FreeExploreBar`, `PracticeSession`, `CoachOverlay`(managed·startIndex·startNote·resetSandbox·onFree, 전환 단추), `TourOverlay`(mode 'free'·run·help), `useTourState`(startFree·switchView·followGuide·closeHelp) |
| `tutorial/index.mjs` | 새 이름 내보내기 |
| `TourHost.jsx` | 처리기(free 요청·[▶ 가이드]·설명 보기), `getFacts`·`onView` 연결, 창 닫기 확인 |
| `screens/S0Home.jsx` | 자유롭게 살펴보기 단추 3개, 연습 중 안내 문구 |
| `components/HeaderNav.jsx` | 연습 중 작업 파일 단추 → 이유 알림, [▶ 가이드] 도움말 |
| `state/appStore.mjs` | `sandboxState`(tutorial.view), `requestTour(kind, {view})`, 새 `setTutorialView`·`practiceFacts`·`practiceHidesUnsaved`, `saveWorkspace`·`loadWorkspace`·`wipeAll` 첫 줄에 연습 중 막기 |
| `styles/components.css` | `.practice-bar` 한 가지 |
| `test/unit/tutorial.test.mjs` | F1~F5 (65 → 70건) |
| `test/e2e/tutorial_repair.spec.mjs` | F1~F4 (7 → 11 시나리오) |

`demoData.mjs`는 바꿀 필요가 없었다(기존 연습 자료가 화면을 열기에 충분).

## 3. 바뀐 글자

- S0: 소제목 "가이드 없이 자유롭게 살펴보기", 설명 "노란 테두리 안내 없이, 연습 자료가 들어 있는 화면을 선생님이 직접 눌러 봅니다. 위쪽 띠의 [가이드 따라가기]로 언제든 가이드를 켤 수 있습니다.", 단추 [보정 연습] [전체 자동 연습] [담임 입력 연습](화면 읽기 이름 "… 연습 자료로 자유롭게 살펴보기").
- S0(연습 중): "연습 자료로 살펴보는 중입니다. 선생님 원래 자료는 연습을 끝내면 그대로 돌아옵니다." / [담당자 연습 화면으로 돌아가기] / [담임 연습 화면으로 돌아가기].
- 가이드 바: [가이드 끄고 자유롭게 살펴보기]. 띠와 두 알림 문장은 1절.
- 알림: "연습 중에는 작업 파일을 저장하거나 불러오지 않습니다. 연습 자료가 선생님 작업 파일과 섞이지 않게 하려는 것입니다. 연습을 끝내면 다시 쓸 수 있습니다." / "연습 중에는 자료 지우기를 하지 않습니다. 연습을 끝내면 연습 자료는 모두 버려지고 선생님 원래 자료가 그대로 돌아옵니다."

## 4. 검증 (작업 폴더 `app`)

- `node --test test/unit/tutorial.test.mjs` → tests 70 · pass 70 · fail 0
- `node --test "test/unit/*.test.mjs"` → tests 383 · pass 383 · fail 0 (종료 코드 0)
- `npm.cmd run build` → ✓ built (기존 500kB 청크 경고만)
- `npm.cmd run build -- --outDir test/e2e/.out/dist-free --emptyOutDir` 후 `E2E_DIST=test/e2e/.out/dist-free`:
  - `tutorial_repair.spec.mjs` → 11/11 · 화면 21장(18~21번이 자유 모드) · 외부 요청 0 · 콘솔 오류 0 · 예외 0
  - `full_flow.spec.mjs` → 14/14 · 확인 218개 · 외부 0 · 콘솔 오류 0
  - `repair_flow.spec.mjs` → 8/8
- Impeccable(PRODUCT.md 없음 → 기존 화면 체계 기준 좁은 점검): `detect --json`(TourOverlay·S0Home·HeaderNav·components.css) → `[]`. 1024 폭 화면으로 띠 한 줄·S0 단추 배치 확인. 새 색·글꼴·그림 없음.

## 5. 남은 문제

1. 연습 중 [작업 파일 저장·불러오기] 단추는 눌리지만 이유만 알린다(겉모양은 보통 단추). 흐리게 보이게 하려면 `components.css`에 `aria-disabled` 모양이 하나 더 필요하다(이번 범위는 띠 한 가지라 넣지 않음).
2. 연습 중 엑셀·변경 내역 내려받기는 가상 자료 파일을 내려받는다(파일 이름은 실제와 같은 형식). 원래 자료는 바뀌지 않지만, 내려받기 폴더에서 헷갈릴 수 있다. 막을지는 총괄 판단.
3. 연습 중 담임 역할로 실제 배포 파일을 열면 그 자료는 연습 안에만 있다가 [연습 끝내기] 때 버려진다(원래 자료와 섞이지 않음).
