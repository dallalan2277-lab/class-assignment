# 작업 보고 — g1-tutorial (Gate 1 Stage 2: 스포트라이트 인터랙티브 튜토리얼)

- 작성: 2026-12-16, Claude Fable 5.2 High (workerId `g1-tutorial`)
- 명세: `docs/specs/gate1-w4-tutorial.md` (D-007)
- 상태: **완료(done)**. 완료 기준 명령 EXIT 0. 단, 실제 W3 화면 위에서의 동작은 화면이 아직 다 올라오지 않아 확인하지 못했다(아래 6절).

## 1. 한눈에 보기

두 가지 도움말과 첫 진입 환영 카드를 만들었다.

| 이름 | 하는 일 |
|---|---|
| **▶ 가이드** (CoachOverlay) | 가상 학생 136명으로 직접 눌러 보며 배운다. 담당자 10단계 / 담임 6단계. 화면을 어둡게 덮고 눌러야 할 곳만 구멍을 뚫어 준다. |
| **? 설명 보기** (HelpSpotlight) | 지금 화면의 버튼·영역을 노란 테두리와 말풍선으로 하나씩 짚어 준다. 작업 자료는 건드리지 않는다. |
| **환영 카드** (WelcomeModal) | 처음 들어오면 "🌱 처음이에요 — 가이드와 함께 시작(담당자 / 담임)" 또는 "바로 시작하기"를 고른다. |

## 2. 만든 파일 (이 목록 밖의 파일은 고치지 않았다)

| 파일 | 줄 | 내용 |
|---|---|---|
| `app/src/ui/tutorial/TourOverlay.jsx` | 847 | `CoachOverlay`, `HelpSpotlight`, `WelcomeModal`, 꽂이 `TourOverlay`, 상태 훅 `useTourState` |
| `app/src/ui/tutorial/tourSteps.mjs` | 509 | `COACH_TRACKS`(담당자 10·담임 6단계), `SCREEN_HELP_TOURS`(S0~S7, S9), `data-tour` ID 목록 |
| `app/src/ui/tutorial/tourSandbox.mjs` | 301 | `createTutorialSandbox(track)` — 가상 학생 136명(남 67·여 69), 5개 반 |
| `app/src/ui/tutorial/tourLogic.mjs` | 200 | **명세에 없는 추가 파일.** 구멍 좌표·말풍선 자리·실습 판정·환영 기억 같은 계산만 모은 순수 함수. 화면 파일(.jsx)은 Node 로 시험할 수 없어서, 시험할 수 있게 계산을 떼어 냈다. |
| `app/src/ui/tutorial/tutorial.css` | 609 | 모양 전체. 바깥 CSS·웹폰트·그림 파일 0건 |
| `app/src/ui/tutorial/index.mjs` | 16 | 묶음 내보내기 |
| `app/test/unit/tutorial.test.mjs` | 676 | 단위 시험 51개 |
| `docs/reports/g1-tutorial.md` | — | 이 보고서 |

## 3. 실행 증거

### 3.1 완료 기준 명령

```
> node --test C:\Users\USER\projects\class-assignment\app\test\unit\tutorial.test.mjs
✔ A. 가상 샌드박스 — 담당자 트랙
✔ B. 가상 샌드박스 — 담당자 흐름을 실제 코어 모듈로 끝까지 (1593ms)
✔ C. 가상 샌드박스 — 담임 트랙
✔ D. ▶ 가이드 단계 정의(COACH_TRACKS)
✔ E. ? 설명 보기 정의(SCREEN_HELP_TOURS)
✔ F. data-tour 계약(W3 명세 §4)
✔ G. 화면 계산(tourLogic)
✔ H. 환영 카드 기억 — 불리언 1개(ca_seen_welcome=1)만
✔ I. 소스 검사 — 브라우저 전용·외부 요청 0건·저장 금지 사항
✔ J. 스타일(tutorial.css) — 명세 고정 값 · 움직임 줄이기 · 명도 대비
ℹ tests 51 / pass 51 / fail 0      EXIT=0
```

전체 단위 시험(`node --test "test/unit/*.test.mjs"`, W1·W2 포함): **186 tests / 186 pass / 0 fail, EXIT 0** — 기존 시험에 영향 없음.

시험 B는 가상 자료를 실제 코어 모듈에 그대로 넣어 끝까지 돌린다:
`Collector.ingestMany`(5개 반 모두 수락) → 열린 충돌 1건 때문에 원클릭 꺼짐 → `resolveConflict` 뒤 켜짐 → `toEngineInstance` → `runAssignment`(FEASIBLE) → 듀엣↔듀엣 맞교환은 필수 조건 통과 → **듀엣↔묶음 아닌 학생 교환은 상대 104명 누구를 골라도 `BLOCKED` + `MUST_SEPARATE_VIOLATION`**. 즉 "일부러 위반 시도" 단계는 엔진이 어떻게 배정하든 항상 막힌다.

### 3.2 실제 브라우저 확인 (Edge, 화면 없이 실행)

W3 화면이 아직 다 없어서, `data-tour` 계약 ID 만 붙인 **가짜 화면**을 임시 폴더에 만들고 Vite 로 빌드한 뒤 playwright-core 로 마우스·키보드를 직접 움직여 확인했다. 저장소에는 넣지 않았다(임시 폴더: `C:\Users\USER\AppData\Local\Temp\claude\b055d0fb8c628441\a4ce7f16-0595-4e8e-a416-390f143fe940\scratchpad` 의 `harness\`, `build.mjs`, `drive.mjs`. 재부팅하면 지워질 수 있다).

- Vite 빌드: `BUILD_OK` → `TourOverlay.jsx` 와 `tutorial.css` 가 실제로 컴파일된다.
- 브라우저 점검: **103개 확인 / 실패 0**. 주요 항목:

| 묶음 | 확인한 것 |
|---|---|
| 환영 카드 | 첫 진입에 뜸 · 초점이 카드 안에 머묾 · 뒤 화면 안 눌림 · 고르면 `sessionStorage` 에 `ca_seen_welcome=1` 하나만 · "다음부터 보지 않기"를 고른 때만 `localStorage` 에 같은 값 하나 · 새로 고쳐도 다시 안 뜸 |
| ▶ 가이드(담임 6단계 끝까지) | 위쪽 띠 문구 · 노란 테두리가 대상 둘레에 놓임(#FFD23F) · 어두운 막에 `clip-path: polygon(evenodd …)` 구멍 · **구멍 안은 클릭 통과, 바깥은 차단** · 설명 단계는 대상을 눌러도(마우스·Enter 모두) 반응 없고 "이 단계는 설명이에요…" 알림 · 해내면 칭찬 · 슬라이더가 실제로 움직임 · 화면 아래 멀리 있는 대상은 자동 스크롤 후 테두리가 따라감 · 코치 바가 대상을 가리지 않음 · 끝내면 샌드박스 종료 콜백이 **정확히 한 번** |
| ▶ 가이드(담당자 10단계 끝까지) | 화면 이동 요청(S1→S3→S4→S5→S6→S9) · 충돌을 정해 버튼이 켜지면 자동 진행 · 자동 반편성 결과를 기다리는 안내 · 듀엣 교환 "교환 가능" → 일부러 위반 "교환 불가" 확인 · 목차로 건너뛰기(이때 `onEnsure('planReady')` 호출) · [◂ 이전] · Esc 두 번 · 띠의 [종료하고 돌아가기] · [건너뛰기] |
| ? 설명 보기 | `1 / N` · ←/→ 로 넘기기 · 말풍선이 항상 화면 안, 대상과 안 겹침 · 선택자 2개를 한 덩어리로 강조 · `box-shadow: 0 0 0 9999px rgba(18,12,48,.62)` · **보는 동안 키를 눌러도 슬라이더 값이 안 바뀜, 화면 클릭도 안 됨** · 화면에 없는(숨은) 항목은 세지 않고 건너뜀 · Esc 로 닫으면 초점이 원래 버튼으로 |
| 기타 | 움직임 줄이기 설정에서 깜빡임 꺼짐 · 폭 390px 에서 가로 스크롤 없음 · 콘솔 오류 0 · **외부 네트워크 요청 0건** |

### 3.3 W3 실제 상태 저장소와 맞물림 (Node 에서 확인)

`appStore.enterTutorialSandbox(createTutorialSandbox(track))` 를 그대로 불러 봤다.

```
enter coord {"ok":true}  screen S1 role coordinator students 136 projectErrors 0 rejected 0
ready false [ 'OPEN_CONFLICTS' ] conflicts 1  →  resolveConflict 뒤 ready true
exit {"ok":true}  (이전 화면·프로젝트 객체 그대로 복원, isTutorialActive false)
enter home {"ok":true}  screen S2 role homeroom own 28 reviewed 26 selected TUT-S006 relations 1
```

샌드박스 객체를 **바꾸지 않고 그대로** 넘기면 된다(이를 위해 `screen`·`pkg`·`draft` 이름을 함께 넣었다).

## 4. 통합 담당자(W5)에게 — 연결 방법

```jsx
import { TourOverlay, useTourState } from './tutorial/index.mjs';

const tour = useTourState();                      // 첫 진입이면 mode 가 'welcome'
useEffect(() => {
  store.setTourHandler((req) => {                 // HeaderNav·S0 의 actions.requestTour(kind) 를 받는다
    if (req.kind === 'help') tour.openHelp();
    else tour.startCoach(req.kind === 'tutorial' ? (req.role === 'homeroom' ? 'homeroom' : 'coordinator') : req.kind);
    return true;
  });
  return () => store.setTourHandler(null);
}, []);

<TourOverlay
  {...tour.overlayProps}                          // mode, track, onStartCoach, onClose
  screen={state.screen}
  onNavigate={actions.go}
  onEnterSandbox={actions.enterTutorialSandbox}
  onExitSandbox={actions.exitTutorialSandbox}
  onEnsure={(key, { sandbox }) => {               // 목차로 건너뛰어 왔을 때만 불린다
    const c = sandbox.hints.conflict;
    actions.resolveConflict(c.conflictKey, c.suggestedResolution);   // 'conflictsResolved'
    if (key === 'planReady') actions.generate();                     // 편성 결과까지 필요할 때
  }}
/>
```

- `onExitSandbox` 는 어떤 길로 끝나든(마치기·건너뛰기·띠 버튼·Esc·화면에서 사라짐) **한 번만** 불린다.
- 가이드 중에는 `<html>` 에 `tour-coach-active` 클래스가 붙고 `--tour-ribbon-height` 값이 들어간다. `tutorial.css` 가 그 높이만큼 `body` 를 아래로 내린다. **머리글이 `position: sticky; top: 0` 이면 띠에 가려지므로** `top: var(--tour-ribbon-height, 0px)` 를 넣어 주면 좋다.
- 색은 앱 공통 토큰(`--surface`, `--text`, `--text-muted`, `--line`, `--accent`, `--accent-hover`, `--accent-soft`, `--ok-*`, `--warn-*`)을 물려받는다. 토큰이 없어도 같은 값으로 보인다.
- `onEnsure` 의 `generate()` 가 끝나기 전에는 ⑦~⑨ 단계가 "가상 학생 136명을 5개 반으로 나누고 있어요" 안내를 보여 주며 기다린다.

### `data-tour` ID

- **▶ 가이드는 W3 명세 §4 의 계약 ID 20개만 쓴다**(시험 F2). 계약 20개는 모두 사용한다(시험 F1).
- **? 설명 보기는 추가 ID 32개도 쓴다**(`tourSteps.mjs` 의 `TOUR_OPTIONAL_IDS`). 화면에 없으면 그 항목만 조용히 건너뛰므로 없어도 고장 나지 않는다.
- 보고서를 쓰는 시점에 W3 파일(S0·S1·S2, 공통 컴포넌트)에서 찾은 ID 는 모두 두 목록 안에 있었다. **아직 W3 파일에 안 보이는 계약 ID 7개**(해당 화면이 아직 없음): `s3-collect-table`, `s3-conflict-panel`, `s3-btn-oneclick`, `s4-grade-chart`, `s5-student-card-duet`, `s6-btn-open-whiteboard`, `s9-export-panel`.
- ⑨ 단계는 미리보기 패널(`s5-preview-panel`) 글 안의 **`교환 가능` / `가능하지만` / `교환 불가`** 를 보고 진행을 판정한다. W3 `PreviewPanel.jsx` 의 지금 문구(`교환 가능 ✔`, `가능하지만 균형 악화 ⚠`, `교환 불가 ✖`)와 맞는다. 이 문구가 바뀌면 `tourSteps.mjs` 의 `includes` 도 같이 바꿔야 한다.
- ⑤ 단계는 `s3-btn-oneclick` 버튼이 켜지는 것(`disabled` 해제)을 보고 "충돌을 정했다"고 판정한다.

## 5. 설계에서 정한 것

- **실습 뒤 진행 방식**: 다음 화면으로 이어지는 실습(충돌 정하기, 자동 반편성, 듀엣 고르기, 학생 고르기)은 칭찬과 함께 자동으로 넘어간다. 결과를 읽어야 하는 실습(차이 이유 카드, 일부러 위반, 슬라이더, 관계 검색)은 그 자리에 머물고 [다음 ▸] 이 주 버튼으로 바뀐다.
- **Esc**: 가이드 중 Esc 는 두 번 눌러야 끝난다(첫 번째는 "한 번 더 눌러 주세요" 알림). 편집 화면의 Esc(선택 풀기)와 겹쳐 가이드가 갑자기 꺼지는 일을 막기 위해서다. 입력 칸·슬라이더에 초점이 있을 때의 Esc 는 그쪽 동작에 맡긴다. 설명 보기와 환영 카드는 Esc 한 번에 닫힌다.
- **같은 표시가 여러 개일 때**: 가이드의 구멍은 처음 보이는 것 하나에만 뚫는다(🔗 듀엣 카드가 4장이어도 구멍은 1장 크기). 설명 보기는 명세대로 모두 묶어 한 덩어리로 강조한다.
- **목차를 펼치면** 설명 글은 접는다(좁은 바 안에서 둘이 겹쳐 잘리지 않게).
- **Impeccable**: `impeccable context` 가 PRODUCT.md 없음을 알렸으나, PRODUCT.md 는 내 담당 파일이 아니고 이 작업은 프로그램이 결과를 읽는 차례라서 `init`(사용자 인터뷰)과 하위 에이전트는 돌리지 않았다. 대신 05 문서 §4·W3 디자인 기준·W4 명세를 고정된 디자인 지침으로 삼고, `craft-floor.md` 기준(대비 4.5:1, 초점 표시, 44px, 움직임 줄이기, 한쪽 테두리 장식·그라데이션 글자 금지)을 직접 점검했다. 스크린샷으로 눈으로도 확인했다.
- **그림**: 코드로 그린 그림은 없다. 👆·🌱·🎉·🔗 는 명세 문구의 글자다.

## 6. 확인하지 못한 것 · 남은 문제

1. **실제 W3 화면 위에서의 가이드 동작은 미검증.** S3~S9 화면 파일이 아직 없어 가짜 화면으로만 확인했다. 통합 뒤 두 트랙을 처음부터 끝까지 한 번씩 눌러 봐야 한다. 특히 ⑦(편성 결과 기다림), ⑨(듀엣 카드·미리보기 문구), ⑩(S6·S9 대상).
2. 담임 ④ 단계: W3 `GradeSlider` 는 `data-tour` 가 눈금 줄 묶음(`.gs-rail`)에 붙어 있어 7단계 설명까지 구멍 안에 들어온다(코드로 확인). 실제 화면에서 구멍 크기가 적당한지는 눈으로 확인하지 못했다.
3. **키보드로 구멍 바깥 요소에 가는 것은 막지 않는다.** 마우스·터치는 막지만, Tab 으로 어두운 영역의 버튼에 초점을 옮겨 Enter 를 누르면 눌린다(설명 단계의 대상 자체는 Enter·Space 도 막는다). 가상 자료라 실제 자료에는 영향이 없다.
4. 가이드 단계 수를 화면에는 `9 / 10 단계` 처럼 단계 번호로 보여 주지만, ⑨ 와 ⑩ 은 안에 장면이 3개씩 있다(전체 장면 14개). 진행 막대는 장면 기준으로 찬다.
5. `useTourState` 는 `sessionStorage`/`localStorage` 가 막힌 브라우저에서는 환영 카드를 매번 띄운다(오류는 나지 않는다 — 시험 H3).
6. 전자칠판 창(S8)은 명세대로 설명 보기 대상에서 뺐다.
7. Firefox·Safari 에서는 실행해 보지 않았다(Edge 만). `clip-path: polygon(evenodd …)` 는 최신 브라우저 공통 기능이다.

## 7. 지킨 규칙

- 고친 곳: `app/src/ui/tutorial/*`, `app/test/unit/tutorial.test.mjs`, 이 보고서뿐. W1·W2·W3 파일은 읽기만 했다.
- 커밋·푸시 하지 않음. 재위임 하지 않음.
- 실제 학생 정보 0건: 학생은 모두 `TUT-S001`~`136` / `가상학생001`~`136`(시험 A2·D8).
- 브라우저 저장소에는 `ca_seen_welcome=1` 하나만 쓴다(시험 H, I4 + 브라우저 확인).
- `node:` import·외부 주소·웹폰트·네트워크 호출 0건(시험 I2·I3 + 브라우저 확인).
- 샌드박스는 난수·현재 시각을 쓰지 않아 부를 때마다 같은 자료가 나온다(시험 A4).
