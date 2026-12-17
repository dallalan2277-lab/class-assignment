# 중학교 반편성 프로그램 (`class-assignment`) UI/UX 전면 개선 디자인 명세서

- **작성일**: 2026-12-17
- **작성자**: 오케스트레이터 (Gemini 4 Neon)
- **대상 저장소**: `C:\Users\JWK\projects\class-assignment` (`app/src/ui/**`)
- **참고 철학**: 토스 디자인 시스템(TDS) — 간결한 정보 위계, 명확한 타이포그래피, 절제된 색과 여백, 행동 중심 UX 라이팅
- **참고 인터랙션 카탈로그**: LucianLabs UX/UI Prompt (`https://lucianlabs.dev/uxui-prompt/`)
- **작업 모드**: **Operate** (PC 기반 중학교 교사 실무 도구 — 정보 밀도·스캔 효율·예측 가능한 조작 최우선)

---

## 1. 절대 보존 원칙 (회귀 금지 계약)

디자인 전면 개선 과정에서 아래 6가지는 단 하나도 훼손하지 않는다.

1. **핵심 기능·업무 흐름·데이터 구조·알고리즘 보존**: `app/src/core/**`, `app/src/transport/**`, `app/src/ui/state/**`의 데이터 모델, 반편성/보정 알고리즘, 독립 검증기, 암호화(`.classpack`), 실시간 현황판 프로토콜은 그대로 유지한다. (UI 편의용 경량 상태가 필요하면 컴포넌트 로컬 상태나 기존 `actions`를 호출하는 얇은 래퍼만 쓴다.)
2. **외부 네트워크 요청 0건**: `index.html` CSP(`default-src 'self'`)와 `tutorial.test.mjs` I3 기준을 엄격히 지킨다. 웹폰트 CDN, 외부 아이콘 CDN, 외부 이미지 URL을 절대 쓰지 않는다. 아이콘은 인라인 SVG, 서체는 로컬 시스템 스택(`Pretendard Variable`, `Pretendard`, `Malgun Gothic`, `Apple SD Gothic Neo`)을 사용한다.
3. **학교생활 종합 등급 7단계 원칙**: 학생당 단일 7단계(`-3 ~ +3`) + 세로 슬라이더 우측 7줄 설명 상시 표시 + 색·기호·숫자·글자 병행 표기 + 미검토(점선)와 확정 0(회색) 시각적 분리 유지.
4. **접근성 및 WCAG AA 명도 대비 (≥ 4.5:1)**: `tutorial.test.mjs` J1~J4(특히 `J3b` — `tokens.css` 토큰 조합의 자동 명도 대비 4.5:1 검사, 최소 터치/클릭 높이 `44px`, 본문 `16px` 이상, `prefers-reduced-motion: reduce` 대응, 노란 스포트라이트 `#ffd23f` 및 `.tspot`/`.tcoach` 등 필수 클래스)를 100% 통과한다.
5. **E2E·가이드 선택자 및 핵심 문구 호환**: 모든 `data-tour`, `data-testid`, `aria-labelledby`, `role="tablist"`, `role="tab"`, `aria-pressed`, `aria-current="step"`, `.scard`, `.scard-name`, `.scard-sub`, `.board-col`, `.board-head`, `.verdict--ok/worse/blocked`, `.compare-line`, `.dev-line`, `.banner--ok/warn/error/info`, `.modal`, `.header-pop`, `.notice-bar`, `.busy-bar`, `.practice-bar` 및 기존 Playwright E2E(`full_flow`, `repair_flow`, `tutorial_repair`, `liveboard`)가 검증하는 버튼·탭·안내 문구를 유지한다.
6. **PC 교사 실무 정보 밀도 유지**: 모바일식 과도한 공백으로 표·보드 가시 행 수가 줄어들지 않도록 한다. 1280px~1920px 데스크톱 화면에서 한눈에 반별 현황·명단·미리보기를 스캔할 수 있는 밀도를 유지한다.

---

## 2. 통일된 디자인 시스템 (Toss-Inspired TDS Token System)

개별 레퍼런스 컴포넌트의 색·그림자·둥글기를 그대로 가져오지 않고, 아래 **단일 토큰 체계**로 모든 컴포넌트와 화면을 재해석한다.

### 2.1 색상 토큰 (`tokens.css` — 전 조합 WCAG AA ≥ 4.5:1 실측 검증 완료)

| 역할 | CSS 변수 | 값 | 비고 / 명도 대비 |
|---|---|---|---|
| 페이지 캔버스 | `--bg` | `#f2f4f6` | TDS Grey 100 (눈이 편한 차분한 쿨 그레이) |
| 카드·표면 | `--surface` | `#ffffff` | 순백 카드, 테두리보다 면 대비와 은은한 그림자로 위계 분리 |
| 보조 표면 | `--panel` | `#f9fafb` | TDS Grey 50 (표 머리글, 보조 블록, 툴바) |
| 입력·구분 배경 | `--panel-2` | `#e5e8eb` | TDS Grey 200 (세그먼트 트랙, 프로그레스 트랙) |
| 기본 구분선 | `--line` | `#e5e8eb` | TDS Grey 200 (가볍고 정돈된 1px 선) |
| 입력·조작 테두리 | `--line-strong` | `#b0b8c1` | TDS Grey 400 (비텍스트 UI 3:1 근접, 호버 시 `#6b7684`) |
| 주 텍스트 | `--text` | `#191f28` | TDS Grey 900 (`#ffffff` 대비 **16.56:1**) |
| 보조 텍스트 | `--text-muted` | `#4e5968` | TDS Grey 700 (`#ffffff` 대비 **7.11:1**) |
| 약한 텍스트 | `--text-faint` | `#6b7684` | TDS Grey 600 (`#ffffff` 대비 **4.62:1**) |
| 주 강조(액션·텍스트) | `--accent` | `#1b64da` | TDS Blue 600 (`#ffffff` 대비 **5.41:1**, `--accent-soft` 대비 **4.93:1**) |
| 주 강조 호버 | `--accent-hover` | `#1957c2` | TDS Blue 700 (`#ffffff` 대비 **6.60:1**) |
| 생동감 블루(장식·막대) | `--accent-vivid` | `#3182f6` | TDS Blue 500 (포커스 링·진행선·그래프 채움 전용, 흰 글자 배경 금지) |
| 주 강조 연한 바탕 | `--accent-soft` | `#eef5ff` | 선택된 행·활성 탭·강조 카드 바탕 |
| 주 강조 테두리 | `--accent-line` | `#90c2ff` | 선택 카드·알림 테두리 |
| 맞교환 상대 선택색 | `--pick-b` / `--pick-b-soft` | `#6b3fa0` / `#f5f0ff` | 1:1/듀엣 맞교환 상대 구분 (`#ffffff` 대비 **7.38:1**) |
| 상태 — 정보 | `--info-bg` / `--info-fg` / `--info-line` | `#eef5ff` / `#1b56b8` / `#b3d4ff` | 대비 **6.23:1** |
| 상태 — 성공 | `--ok-bg` / `--ok-fg` / `--ok-line` | `#e8f7ee` / `#0d6832` / `#8ad4a8` | 대비 **6.23:1** |
| 상태 — 경고 | `--warn-bg` / `--warn-fg` / `--warn-line` | `#fff6e0` / `#7a4f01` / `#f2c96b` | 대비 **6.62:1** |
| 상태 — 오류 | `--err-bg` / `--err-fg` / `--err-line` | `#ffecec` / `#b42318` / `#f5a6a0` | 대비 **5.78:1** |

- **7단계 종합 등급 토큰**: 기존 고대비 시맨틱 스펙트럼(`#14532d` ~ `#b3261e`)을 토스형 부드러운 톤과 선명한 대비로 다듬되, **색 + 기호(`▲▲▲`~`▼▼▼`) + 숫자(`+3`~`−3`)** 원칙을 유지한다.

### 2.2 타이포그래피·여백·형태·모션 토큰

- **타이포그래피**:
  - 본문 기본 `16px`(`1rem`), 행간 `1.55`, 한글 `word-break: keep-all`, 자간 제목 `-0.02em`, 본문 `-0.005em`.
  - 숫자·인원·석차·성적·퍼센트는 모든 곳에서 `font-variant-numeric: tabular-nums`.
  - 위계: 페이지 제목 `h1` (`1.625rem` / 26px, 700), 섹션 제목 `h2` (`1.25rem` / 20px, 700), 소제목 `h3` (`1.0625rem` / 17px, 700), 카드/지표 KPI 숫자 (`1.5rem~1.75rem`, 700, `tabular-nums`).
- **둥글기 & 그림자 (토스형 매끄러운 카드 언어)**:
  - `--radius-sm: 8px` (버튼·입력칸·배지·학생 카드), `--radius: 12px` (내부 블록·알림·표 래퍼), `--radius-lg: 16px` (메인 패널·모달·역할 카드), `--radius-pill: 999px` (알약 탭·상태 칩·플로팅 바).
  - `--shadow-xs`: `0 1px 2px rgba(25, 31, 40, 0.04)`, `--shadow`: `0 2px 8px rgba(25, 31, 40, 0.05), 0 0 0 1px rgba(25, 31, 40, 0.04)`, `--shadow-pop`: `0 12px 32px rgba(25, 31, 40, 0.14), 0 2px 8px rgba(25, 31, 40, 0.06)`.
- **모션 원칙 (기능적·목적 중심 애니메이션)**:
  - 장식적 바운스나 상시 움직임 금지. **조작 결과(선택·이동·저장·복사·되돌리기)와 상태 변화(단계 진행·수치 변경·실시간 반영)**를 이해하는 데 도움이 될 때만 적용.
  - `--ease: cubic-bezier(0.22, 1, 0.36, 1)` (토스형 매끄러운 감속), `--ease-spring: cubic-bezier(0.34, 1.35, 0.64, 1)` (미세한 착지감에만 제한 사용), `--fast: 160ms`, `--med: 240ms`.
  - `@media (prefers-reduced-motion: reduce)`에서 모든 변환·키프레임 즉시 비활성화.

---

## 3. LucianLabs 레퍼런스 13+5 통일 재해석 매트릭스

| 번호 | 레퍼런스 요소 | 적용 위치 | 토스 디자인 시스템 재해석 구현 방안 |
|---|---|---|---|
| **017** | 기울어지는 값 말풍선 슬라이더 | `GradeSlider.jsx` (S2 담임 입력) | 세로 7단계 슬라이더 레일에 **동적 값 말풍선(포인터 이동 속도·방향에 따라 미세하게 기울었다가 스냅 시 바로 서는 등급 칩 말풍선)**과 **중심(0) 기준 양/음 채움 막대** 추가. 우측 7줄 설명 상시 표시 및 미검토/확정0 구분은 그대로 유지. |
| **032** | 끌어다 놓는 업로드 | `Dropzone` (`common.jsx`), `S3Collect.jsx`, `S1Setup.jsx`, `BasePlanImport.jsx` | 파일을 끌어오면 **행진 점선(`stroke-dashoffset`) 테두리 + 영역 확대 감각 + 안내 문구 전환**이 반응. S3 제출 파일 수합 결과 목록에 파일별 상태(성공 체크 아이콘·비밀번호 필요 경고·실패 재시도)를 깔끔한 카드 행으로 표시. |
| **039** | 미끄러지는 알약 탭 | `SlidingTabs` / `SlidingSeg` (`common.jsx`), `PlanTabs`(S4/S5/S9), `LiveBoardView`, `GradeBarChart`, `S1`/`S3`/`S9` 세그먼트 | 기존 `.seg` 및 `.tabs`에 **선택된 항목 위치와 폭을 측정해 부드럽게 미끄러지는 알약 인디케이터** 적용. 키보드 방향키 탐색 및 `role="tablist"`/`aria-selected`/`aria-pressed` 100% 호환. |
| **042** | 단계 진행 마법사 | `HeaderNav.jsx` (담당자 ①~⑥ 단계 바) | 6단계 내비게이션을 **연결 진행선 + 완료 단계 체크 마크 + 현재 단계 토스 블루 알약**으로 재구성. 이전 단계 완료 여부를 한눈에 파악하고, 클릭 이동과 비활성 단계 툴팁을 유지. |
| **095** | 모양이 바뀌는 막대 차트 | `GradeBarChart.jsx` (S4 결과 보기) | 7단계 누적 가로 막대에 **호버 포커스(가리킨 구간 강조·타 구간 은은한 디밍)**, **상단 요약 툴팁/호버 바**, **인원수↔비율 전환 시 부드러운 수치·폭 전이**, 클릭 시 하단 학생 드릴다운 카드 표시. |
| **098** | 자리마다 굴러가는 실시간 지표 | `RollingNumber` (`common.jsx`), `RepairDashboard.jsx`, `S3Collect.jsx`, `S4Dashboard.jsx`, `LiveBoardView.jsx` | 핵심 KPI 카드(수합 반 수, 유지/변경 학생 수, 유지율, 바뀐 학생 수 등)의 숫자가 바뀔 때 **바뀐 자릿수만 위아래로 부드럽게 굴러 바뀌는 오도미터 전이** 적용(`tabular-nums`, 접근성용 `aria-label`로 정적 값 제공, `reduced-motion` 시 즉시 치환). |
| **175** | 척도를 맞추는 비교 레일 | `ComparisonRail` (`MetricsTable.jsx`, `RepairDashboard.jsx`) | `MetricsTable` 위·아래에 접이식/토글형 **학급 간 균형 비교 레일** 제공. 단위가 다른 지표(인원·남녀·양/음 학생 수·양/음 합계·평균 성적)를 0~100 정규화 척도 레일 위에 반별 점으로 나란히 표시해 반 사이 편차를 1초 만에 직관적으로 스캔. |
| **250** | 바꾸면 내려오는 저장 바 | `UnsavedSaveBar` (`S2Homeroom.jsx`) | 담임 입력 중 저장하지 않은 변경(`hr.dirty`)이 있을 때 화면 상단/하단에 **토스형 플로팅 저장 바** 표시("저장하지 않은 입력 N건" + `[임시 저장으로 이동]` / `[제출 준비로 이동]`). 저장 완료 시 초록 확인 상태로 전환 후 정리. (기존 `.banner--warn` 접근성 안내와 충돌 없이 조화롭게 구성) |
| **255** | 끌어 옮기는 칸반 카드 | `S5Editor.jsx` (새 반별 학생 보드) | 기존 **클릭 1:1/듀엣 맞교환 및 [여기로 옮기기] 100% 보존** 위에, PC 마우스 **드래그-앤-드롭** 추가: 학생 카드를 들어 올리면 미세한 상승·기울기 피드백, 다른 반 컬럼 위에 올리면 드롭 영역 하이라이트, 다른 학생 카드 위에 놓으면 즉시 A↔B 맞교환 미리보기 실행, 반 빈 영역에 놓으면 해당 반으로 이동 미리보기 실행! |
| **273** | 줄을 누르면 열리는 상세 옆 패널 | `S2Homeroom.jsx` (좌측 명단 ↔ 우측 스티키 입력 패널) | 명단 행 클릭 시 선택 행 강조 유지 + 우측 상세 패널 상단에 **`◀ 이전 학생` / `다음 학생 ▶` 탐색 버튼과 진행 표시(`3 / 28`)** + 방향키/단축키(`Alt+↑/↓` 또는 리스트 포커스 시 `↑/↓`) 지원 + 학생 전환 시 이동 방향에 맞춘 미세 슬라이드 페이드. |
| **355** | 저장 상태를 알려 주는 구름 표시 | `SyncCloudBadge` (`HeaderNav.jsx`, `LiveSharePanel.jsx`, `SLiveView.jsx`) | 실시간 현황판 공유·연결 상태를 **구름 인라인 SVG 아이콘(정상 체크 / 동기화 회전 / 오프라인 사선)** + 기존 상태 문구(`현황판 공유 중`, `실시간`, `연결이 끊겼습니다. 다시 시도하는 중`) + 시각 표시로 직관화. |
| **438** | 로딩→완료 버튼 | `ActionButton` (`common.jsx`, S1 배포·S2 제출·S3 자동 편성/보정·S6 공유 켜기·S9 확정/저장) | 비동기 실행 시 부드러운 눌림(`scale(0.98)`) → 인라인 회전 스피너 → 성공 직후 짧은 체크(`✓`) 확인 피드백. 기존 `.btn.is-loading` 및 버튼 텍스트 호환 유지. |
| **470** | 되돌리기 버튼 | `UndoToast` (`S5Editor.jsx`, `S2Homeroom.jsx`) | S5 맞교환·이동 확정 직후 하단에 **카운트다운 링이 줄어드는 토스형 되돌리기 알약 토스트** 표시(마우스 호버 시 일시정지, 누르면 `actions.undoEdit()` 즉시 실행). S2 관계 삭제 직후에도 마지막 삭제 관계를 바로 되살리는 되돌리기 토스트 제공. |
| **008** *(추가)* | 복사 버튼 체크 전환 | `LiveSharePanel.jsx` (`CopyButton`) | 링크 복사·저장소 코드 복사 클릭 시 아이콘이 클립보드 → 초록 체크 SVG로 매끄럽게 전환. |
| **015** *(추가)* | 선택 라디오 카드 | `ModeChooser.jsx`, `S0Home.jsx` | 역할 카드·편성 방식 카드에 토스형 선택 라디오 원/체크 배지, 추천 칩, 명확한 제목-설명 위계 적용. |
| **036** *(추가)* | 비밀번호 충족 미터 | `SecretField` (`common.jsx`) | 8자/6자 최소 길이 충족 여부를 깔끔한 얇은 세그먼트 바 + 충족 체크로 실시간 피드백. |
| **044** *(추가)* | 부드러운 아코디언 | `DeviationCard.jsx`, `<details class="panel">` | 펼침/접힘 화살표 회전과 부드러운 본문 전환. |
| **070** *(추가)* | 플로팅 알림 스낵바 | `App.jsx` (`notice-bar`) | 본문 레이아웃을 밀어내지 않고 우측 상단/중앙 상단에 깔끔하게 뜨는 토스형 토스트 배너. |

---

## 4. 화면별 정보 위계 및 UX 개선 설계

- **공통 헤더 (`HeaderNav.jsx`)**: 높이 `64px` 고정, 반투명 백드롭 블러(`rgba(255,255,255,0.92)`), 좌측 브랜드 + `← 처음 화면` + 역할 칩, 중앙 **042 단계 진행 마법사**(담당자), 우측 **355 구름 공유 상태** + 간결화된 개인정보 보호 배지 + 작업 파일 + `? 설명 보기` + `▶ 가이드`.
- **S0 처음 화면 (`S0Home.jsx`)**: 깔끔한 토스형 히어로 헤더 + 진행 중 작업 복귀 배너 + **015 선택 카드형 역할 선택 2열** + 하단 2열 카드(좌: 가상 136명 튜토리얼·자유 살펴보기, 우: 하던 작업 이어 하기).
- **S1 준비 (`S1Setup.jsx`)**: **015 편성 방식 카드** → **032 드래그 업로드 지원 명단/기초배정/성적 섹션** → 요약 KPI 스트립(편성 대상·남·여·반 수) + 새 학급 설정 표 + **036 비밀번호 충족 미터**가 적용된 학급별 배포 파일 생성.
- **S2 담임 입력 (`S2Homeroom.jsx`)**: 상단 검토 진행률 요약 바(`done/total` + 등급 분포 칩) + 좌측 고밀도 명단 표 + 우측 **273 스티키 상세 패널**(이전/다음 학생 전환 + **017 7단계 값 말풍선 슬라이더** + 관계 등록) + **250 미저장 플로팅 저장 바** + **470 관계 삭제 되돌리기 토스트**.
- **S3 수합·자동 편성 (`S3Collect.jsx`)**: **032 행진 점선 일괄 드롭존** + 파일별 해독 상태 카드 + **098 수합 완료 KPI 요약** + 수합 현황 표 + 충돌 해결 패널(**039 알약 세그먼트**로 남김/뺌 선택) + 기초 진단/보정 기준 + **438 로딩→완료 원클릭 실행 버튼**.
- **S4 결과 보기 (`S4Dashboard.jsx`)**: **039 알약형 `PlanTabs`** + **098 KPI 카드형 보정 요약(`RepairDashboard`)** + **095 인터랙티브 7단계 누적 막대 차트** + **175 척도 맞춤 비교 레일 & `MetricsTable`** + **044 아코디언 `DeviationCard`** + 다음 작업 액션 카드.
- **S5 직접 고치기 (`S5Editor.jsx`)**: 정돈된 1줄 툴바(검색·기존 반·새 반·되돌리기/다시 하기/복제) + **255 드래그-앤-드롭 지원 반별 칸반 보드**(기존 클릭 선택·듀엣 표시·기초 반 태그 100% 보존, 고밀도 카드) + 우측 **273 스티키 `PreviewPanel`**(명확한 판정 배너 + 전후 비교 표) + **470 맞교환 직후 카운트다운 되돌리기 토스트**.
- **S6 실시간 현황판 (`S6LiveBoard.jsx`, `LiveSharePanel.jsx`) & 담임 보기 (`SLiveView.jsx`, `LiveBoardView.jsx`)**: **355 구름 동기화 상태** + **008 체크 전환 복사 버튼** + **039 알약형 보기 탭** + **098 바뀐 학생 수 KPI** + 선명한 변경 하이라이트.
- **S9 최종 확정 (`S9Finalize.jsx`)**: 1→2→3→4 단계 카드 위계(독립 검증 → 최종 확정 → **039 형식 전환** 결과 내려받기 → 작업 파일 저장·세션 끝내기), **438 실행 버튼** 피드백.
- **스포트라이트 튜토리얼 (`tutorial.css`)**: `--tour-*` 토큰을 새 `tokens.css`에 자연스럽게 연결하되, `#ffd23f` 스포트라이트·`rgba(18, 12, 48, 0.62)` 딤드·`J1~J4` 전 규칙을 100% 보존하고 카드 라운드·그림자·버튼 결만 토스 톤으로 통일.

---

## 5. 작업 분담 및 검증 계획

1. **Worker 1 (`GPT-6.3 Astra High`, `docs/specs/ui-redesign-w1-system.md`)**: 디자인 토큰, 스타일시트(`tokens.css`, `base.css`, `components.css`, `liveboard.css`, `tutorial.css`) 및 공용/핵심 인터랙티브 컴포넌트(`common.jsx`, `HeaderNav.jsx`, `GradeSlider.jsx`, `GradeBarChart.jsx`, `MetricsTable.jsx`, `DeviationCard.jsx`, `ModeChooser.jsx`, `PreviewPanel.jsx`, `RepairDashboard.jsx`, `LiveSharePanel.jsx`, `LiveBoardView.jsx`, `BasePlanImport.jsx`, `BaseDiagnosis.jsx`, `RepairCriteriaPanel.jsx`, `StatusBanner.jsx`) 구현.
2. **Worker 2 (`GPT-6.3 Astra High`, `docs/specs/ui-redesign-w2-screens.md`)**: 화면 레이아웃 및 인터랙션 통합(`App.jsx`, `S0Home.jsx`, `S1Setup.jsx`, `S2Homeroom.jsx`, `S3Collect.jsx`, `S4Dashboard.jsx`, `S5Editor.jsx`, `S6LiveBoard.jsx`, `S9Finalize.jsx`, `SLiveView.jsx`) — W1이 만든 공용 부품과 토큰을 활용해 드래그-앤-드롭(S5), 이전/다음 상세 패널 & 저장 바 & 되돌리기 토스트(S2/S5), 플로팅 스낵바(App), 구름 상태(SLiveView), KPI 스트립(S1/S3/S4) 완성.
3. **Worker 3 (`GPT-6.3 Astra Medium`, `docs/specs/ui-redesign-r1-review.md`)**: 독립 검수 — 단위 테스트, 정적 빌드, Playwright E2E 4종, 실제 브라우저 전 화면(S0~S9, SLiveView, 모바일/데스크톱) 스크린샷 캡처 및 시각/접근성/회귀 점검.
4. **오케스트레이터 최종 검증**: 전 테스트 직접 재실행 + 실제 스크린샷 직접 육안 확인(Before/After 비교) → 결함 수정 → 사용자 최종 보고.
