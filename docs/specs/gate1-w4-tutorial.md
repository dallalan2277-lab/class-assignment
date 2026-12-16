# Gate 1 작업 명세 — W4: 스포트라이트 인터랙티브 튜토리얼 & 화면 설명 모드 (`song-drawer` 가이드 패턴 반영) — Claude Fable 5.2 High

## 1. 목적
교사 추가 요청 **D-007** 및 참고 레퍼런스(`C:\Users\USER\Desktop\음악극_학습지\classroom-hub\song-drawer\index.html`의 `▶ 가이드` + `? 설명 보기` 2모드 설계)를 반영하여, 처음 쓰는 중학교 교사가 막막하지 않도록 **2가지 보완 가이드 모드**를 `app/src/ui/tutorial/`에 구현한다.

1. **`▶ 가이드` (실습형 인터랙티브 코치 — 가상 학생 136명 샌드박스)**
   - 특정 영역만 **`clip-path: polygon(evenodd, ...)`**으로 정확히 뚫어 밝게 보여 주고, 주변은 어둡게 딤드하며, **뚫린 영역에만 노란 펄스 테두리(`#FFD23F`) + 포인터 클릭 통과**!
   - **하단 고정 코치 바(`.tcoach`)**에 진행률 바, 큰 안내 제목(`👆 ...를 눌러 보세요`), 쉬운 기능·순서 설명, 직전 단계 완료 칭찬 피드백(`맞아요! ... ✓`), `[◂ 이전]` · `[다음 ▸]` · `[건너뛰기]` 버튼을 표시한다.
   - **설명 단계(`solid: true`) vs 실습 단계(`action`) 구분**: 설명만 읽는 단계에서는 실수로 타깃을 눌러 진행이 꼬이지 않게 부드럽게 안내("이 단계는 설명이에요. 아래 [다음 ▸]을 눌러 주세요")하고, 실습 단계에서는 실제 버튼/슬라이더/학생을 눌러야 다음 단계로 넘어간다(물론 언제든 `[건너뛰기]`/`[다음]` 탈출 가능).
   - **"일부러 위반 시도해 보기" 단계 포함**: 수동 편집기에서 필수 분리 관계가 걸린 학생을 한 번 골라 보게 하여, "필수 분리 때문에 교환 불가로 막히는 이유"를 직접 체험하게 한다(실제 협의회에서 당황하지 않도록!).
2. **`? 설명 보기` (현재 화면 버튼·순서 스포트라이트 투어 — 작업 데이터 유지)**
   - 어느 화면(S0~S9)에서든 헤더의 **`? 설명 보기`**를 누르면, 현재 작업 데이터를 건드리지 않고 **그 화면 안의 버튼과 영역들을 노란 테두리(`.tspot` + `box-shadow: 0 0 0 9999px rgba(18,12,48,.62)`)와 자동 배치 말풍선(`.tip`)**으로 하나씩 짚어 주며 기능과 순서를 설명한다.
   - 화면에 지금 보이지 않는 요소는 **자동 건너뛰기**, 여러 선택자 배열(`['[data-tour="a"]', '[data-tour="b"]']`)을 하나의 바운딩 박스로 묶어 강조, 키보드 `←`/`→`/`Esc` 지원!
3. **첫 진입 환영 카드 (`WelcomeModal.jsx`)**
   - 처음 연 교사에게 부담 없이 **`🌱 처음이에요 — 가이드와 함께 시작(담당자 / 담임)`** 또는 **`바로 시작하기`** 선택을 제공한다(선택 기억은 `sessionStorage` 또는 선택적 `localStorage`의 `ca_seen_welcome=1` 불리언 1개뿐 — 학생 정보·비밀번호 절대 저장 금지!).

## 2. 참고 문서 (반드시 직접 읽을 것)
- `C:\Users\USER\projects\class-assignment\AGENTS.md`
- `C:\Users\USER\projects\class-assignment\docs\ORCHESTRATION.md` (특히 D-007)
- `C:\Users\USER\projects\class-assignment\docs\gate0\05_architecture_and_ux_spec.md`
- `C:\Users\USER\projects\class-assignment\docs\specs\gate1-w3-ui-main.md` (특히 §4 `data-tour` 필수 속성 계약!)
- **참고 디자인·인터랙션 레퍼런스** (스타일·코치 바·스포트라이트 패턴 참고용 — 코드 무단 복제 금지, 이 프로젝트 Preact 구조로 깔끔하게 작성):
  - `C:\Users\USER\Desktop\음악극_학습지\classroom-hub\song-drawer\index.html` (lines 140~152, 289~301, 3272~3326, 3984~4045)

## 3. 작업 범위 및 담당 파일 (이 폴더 외 절대 수정 금지 — W3와 겹치지 않음!)
- `C:\Users\USER\projects\class-assignment\app\src\ui\tutorial\tourSteps.mjs`
  - **실습형 코치 2개 트랙 (`COACH_TRACKS`)**:
    1. **`coordinator` 트랙 (반편성 담당자 전체 흐름 — 10단계)**:
       - ① 안내 인트로 (`spot: null`, 전체 5단계 흐름 한눈에 보기)
       - ② 명단·성적 준비 확인 (`[data-tour="s1-roster-summary"]`, 화면 `S1`, `solid: true`)
       - ③ 담임별 암호화 배포 파일 (`[data-tour="s1-btn-distribute"]`, 화면 `S1`, `solid: true`)
       - ④ 학급별 수합 현황판 보기 (`[data-tour="s3-collect-table"]`, 화면 `S3`, `solid: true`)
       - ⑤ 관계 충돌 검토 체험 (`[data-tour="s3-conflict-panel"]`, 화면 `S3`, 클릭 유도)
       - ⑥ 👆 원클릭 자동 반편성 실행 (`[data-tour="s3-btn-oneclick"]`, 화면 `S3`, `pulse: true`, 실제 클릭 유도!)
       - ⑦ 7단계 누적 막대그래프 읽는 법 (`[data-tour="s4-grade-chart"]`, 화면 `S4`, `solid: true`)
       - ⑧ 👆 근거 기반 편차 설명 카드 펼치기 (`[data-tour="s4-deviation-card"]`, 화면 `S4`, `pulse: true`, 클릭 유도!)
       - ⑨ 👆 듀엣(🔗 필수 동반 묶음) 선택 & 맞교환 미리보기 (+ 필수 위반 차단 체험 안내) (`[data-tour="s5-student-card-duet"]` → `[data-tour="s5-preview-panel"]`, 화면 `S5`, `pulse: true`, 실제 클릭 유도!)
       - ⑩ 협의회·전자칠판 & 최종 확정/엑셀 출력 (`[data-tour="s6-btn-open-whiteboard"]` → `[data-tour="s9-export-panel"]`, 화면 `S6`/`S9`, 완료 축하 카드!)
    2. **`homeroom` 트랙 (담임 선생님 1분 가이드 — 6단계)**:
       - ① 안내 인트로 (`spot: null`, 담임 입력 1분 순서 안내)
       - ② 자기 반 명단과 검토 표시 (`[data-tour="s2-student-list"]`, 화면 `S2`, `solid: true`)
       - ③ 👆 미검토 학생 선택 (`[data-tour="s2-first-unreviewed"]`, 화면 `S2`, `pulse: true`, 실제 클릭 유도)
       - ④ 👆 세로 7단계 슬라이더 조작 (`[data-tour="s2-grade-slider"]`, 화면 `S2`, `pulse: true`, 실제 등급 변경 유도)
       - ⑤ 다른 반 학생까지 교우관계 등록 (`[data-tour="s2-relation-search"]`, 화면 `S2`, `pulse: true`, 클릭 유도)
       - ⑥ 검토 완료 및 암호화 제출 파일 내보내기 (`[data-tour="s2-btn-submit"]`, 화면 `S2`, 완료 축하 카드!)
  - **화면별 `? 설명 보기` 투어 (`SCREEN_HELP_TOURS`)**:
    - 화면별(`S0`, `S1`, `S2`, `S3`, `S4`, `S5`, `S6`, `S7`, `S9`)로 현재 화면의 주요 `[data-tour]` 요소들을 순서대로 짚어 주는 짧은 기능·순서 설명 배열!
- `C:\Users\USER\projects\class-assignment\app\src\ui\tutorial\tourSandbox.mjs`
  - **100% 가상 학생 136명(남 67·여 69, 5개 반) 체험 샌드박스 생성기** (`createTutorialSandbox(track)`):
    - 실제 학생 정보 0건! 순수 ESM(브라우저 호환, `node:` import 금지).
    - 담당자 트랙: 5개 반 제출물 준비 + 관계 충돌 1건 + 필수 동반 듀엣 묶음 2쌍 + 필수 분리 관계 포함 → 충돌 해소, 원클릭 편성, 편차 설명 카드, 듀엣 맞교환 및 위반 차단까지 한 번에 체험 가능!
    - 담임 트랙: 현재 1반 28명 중 26명 검토 완료 + 2명 미검토 상태 + 타 학급 108명(최소 4항목만!) → 1~2명만 조작해 보고 제출까지 바로 체험!
- `C:\Users\USER\projects\class-assignment\app\src\ui\tutorial\TourOverlay.jsx`
  - **`CoachOverlay` (`▶ 가이드` 실습형 코치)**:
    - `clip-path: polygon(evenodd, ...)` 기반 딤드(`.tdim`, 뚫린 영역 밖은 클릭 차단, 뚫린 영역 내부는 포인터 이벤트 통과!) + 노란 펄스 링(`.tring.pulse`) + 하단 고정 코치 바(`.tcoach`, 진행률 바·칭찬 피드백·단계 목차 점프·이전/다음/건너뛰기/Esc).
    - `solid: true` 단계에서 타깃을 누르면 클릭을 가로채 부드러운 넛지 안내("이 단계는 설명이에요. 아래 [다음 ▸]을 눌러 주세요") 표시.
    - 타깃으로 자동 `scrollIntoView({ behavior: 'smooth', block: 'center' })`, `requestAnimationFrame`/ResizeObserver로 링·컷아웃 실시간 추적.
    - 상단 작은 리본 배너: `"가상 학생 136명으로 가이드 체험 중입니다 — 기존 작업 자료는 안전하게 보관됩니다 [종료하고 돌아가기]"`.
  - **`HelpSpotlight` (`? 설명 보기` 화면 요소 투어)**:
    - `.tspot` 노란 테두리 + `box-shadow: 0 0 0 9999px rgba(18,12,48,.62)` + 자동 위치 말풍선(`.tip`, 위/아래 자동 배치, 화면 가장자리 잘림 방지, 안 보이는 요소 자동 건너뜀, `1/N`, `◀ 이전`, `다음 ▶`, `건너뛰기`, `←`/`→`/`Esc`).
  - **`WelcomeModal`**: 첫 진입 환영 선택 모달.
- `C:\Users\USER\projects\class-assignment\app\src\ui\tutorial\tutorial.css`
  - `song-drawer`의 선명한 노란 스포트라이트(`#FFD23F`)·부드러운 펄스·하단 고정 코치 바·말풍선 스타일을 반편성 앱의 차분한 교육용 디자인 토큰과 조화롭게 구현, `prefers-reduced-motion: reduce` 존중, WCAG AA 대비 확보.
- `C:\Users\USER\projects\class-assignment\app\src\ui\tutorial\index.mjs`: 통합 export (`TourOverlay`, `HelpSpotlight`, `WelcomeModal`, `COACH_TRACKS`, `SCREEN_HELP_TOURS`, `createTutorialSandbox`).
- `C:\Users\USER\projects\class-assignment\app\test\unit\tutorial.test.mjs`: `COACH_TRACKS`·`SCREEN_HELP_TOURS` 스키마 및 `data-tour` 계약 정합성, `createTutorialSandbox` 양 트랙 검증(136명 남67/여69, 타 학급 4항목 격리, 실학생 자료 0건, 순수 ESM 브라우저 호환 검사) 단위 테스트!
- `C:\Users\USER\projects\class-assignment\docs\reports\g1-tutorial.md`: 결과 보고 MD.

## 4. 완료 기준
- `node --test C:\Users\USER\projects\class-assignment\app\test\unit\tutorial.test.mjs` 전 항목 통과 (EXIT 0).
- `▶ 가이드`(실습형 코치: `clip-path` 구멍 뚫기 + 노란 펄스 + 하단 코치 바 + 클릭 유도 + 가상 136명 샌드박스)와 `? 설명 보기`(현재 화면 요소별 말풍선 투어) 2가지 모드가 모두 깔끔하게 구현됨.
- 커밋/푸시 금지. 실제 학생 데이터 0건.
