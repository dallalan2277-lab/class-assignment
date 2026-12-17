# 작업 명세 W2 — 핵심 업무 화면(S0~S9·SLiveView·App) 전면 개선 및 인터랙션 통합

- **담당 워커**: `GPT-6.3 Astra High` (`codex / gpt-6.3-astra`, `reasoningEffort: high`)
- **프로젝트 루트**: `C:\Users\JWK\projects\class-assignment`
- **필독 기준 문서**:
  1. `C:\Users\JWK\projects\class-assignment\AGENTS.md`
  2. `C:\Users\JWK\projects\class-assignment\docs\DESIGN_SPEC_TOSS_UI.md`
  3. `C:\Users\JWK\projects\class-assignment\docs\reports\ui-redesign-w1-system.md` (W1이 `common.jsx`·CSS에 추가한 컴포넌트/클래스 API 확인 필수)
- **산출물 보고서**: `C:\Users\JWK\projects\class-assignment\docs\reports\ui-redesign-w2-screens.md`

---

## 1. 작업 범위 (수정 허용 파일)

아래 파일만 수정한다. `core/**`, `transport/**`, `ui/state/**`, `ui/tutorial/**`는 건드리지 않는다. (W1의 스타일 보완이 꼭 필요하면 `components.css`/`liveboard.css` 끝에 최소한의 화면 전용 규칙만 추가 가능.)

- `app/src/ui/App.jsx`
- `app/src/ui/screens/S0Home.jsx`
- `app/src/ui/screens/S1Setup.jsx`
- `app/src/ui/screens/S2Homeroom.jsx`
- `app/src/ui/screens/S3Collect.jsx`
- `app/src/ui/screens/S4Dashboard.jsx`
- `app/src/ui/screens/S5Editor.jsx`
- `app/src/ui/screens/S6LiveBoard.jsx`
- `app/src/ui/screens/S9Finalize.jsx`
- `app/src/ui/screens/SLiveView.jsx`

---

## 2. 화면별 필수 구현 요구사항 (기존 기능·선택자·문구 100% 보존)

### 2.1 `App.jsx` (LucianLabs 070 플로팅 알림 스낵바)
- 전역 `notice-bar`를 본문을 밀어내지 않는 깔끔한 토스형 플로팅 스낵바(상태 아이콘 + 간결한 메시지 + 닫기 버튼)로 정돈한다. 기존 클래스 `notice-bar banner banner--...`, `role="alert"|"status"`, `busy-bar`, `app`, `data-screen`, `data-role` 100% 유지.
- `state.helpOpen` 내장 도움말 카드도 토스형 안내 카드로 정돈.

### 2.2 `S0Home.jsx` (LucianLabs 015 선택 카드 + 토스형 히어로 위계)
- 상단 히어로 영역: 제목·핵심 가치 1~2문장(개인정보 로컬 처리·설치 불필요 배지 포함)을 토스 스타일로 선명하게 정리.
- 역할 고르기 2열 카드(`s0-role-coordinator`, `s0-role-homeroom`): 인라인 SVG 아이콘 + 굵은 역할명 + 간결한 설명 + 우측 화살표 어포던스.
- 하단 2열 카드: 좌측 가상 학생 136명 튜토리얼·자유 살펴보기(`btn-start-repair-tour`, `btn-start-coordinator-tour`, `btn-start-homeroom-tour`, `data-free-track`), 우측 하던 작업 이어 하기(`s0-btn-load-workspace`, `SecretField`). 기존 모든 버튼명과 `data-tour`, `aria-labelledby="s0-load"` 등 100% 유지.

### 2.3 `S1Setup.jsx` (LucianLabs 032 드롭존 + 039 알약 세그먼트 + KPI 요약)
- 명단 가져오기(`s1-import-roster`)와 성적표 가져오기(`s1-import-scores`)에 W1의 `Dropzone`(파일 끌어다 놓기 + 기존 `FileButton` + 붙여 넣기 영역)을 자연스럽게 통합한다. 기존 `input[type=file]` 위치와 `data-tour` 100% 유지.
- `RosterSummary` (`s1-roster-summary`): 상단에 **KPI 스트립**(편성 대상 / 남학생 / 여학생 / 현재 학급 수) + 반별 인원 표로 한눈에 스캔 가능하게 구성.
- 성적 값의 뜻, 학급 비밀번호 방식, 중요도 선택 등 모든 `.seg`에 `SlidingSeg` 적용.
- 배포 파일 만들기 버튼(`s1-btn-distribute`)에 `ActionButton`(로딩→완료 피드백) 적용.
- **E2E 호환 필수**: `section[aria-labelledby="s1-dist"] .grid-auto input`, `section[aria-labelledby="s1-dist"] table tbody tr`, `이 명단으로 시작하기`, `이 성적 반영하기`, `내려받기`, `성적 미사용`, `붙여 넣은 내용 읽기`, `이 내용으로 시작` 등 기존 선택자·문구 100% 유지.

### 2.4 `S2Homeroom.jsx` (LucianLabs 273 상세 옆 패널 + 250 내려오는 저장 바 + 470 되돌리기 토스트)
- **상단 진행률 스트립**: 검토한 학생 `done/total` 시각 프로그레스 바 + 등급 분포 요약 칩(`s2-class-distribution`)을 깔끔하게 배치.
- **273 상세 옆 패널 (`.split-side`)**:
  - 우측 상세 패널 머리글에 **`◀ 이전` / `다음 ▶` 빠른 학생 이동 버튼**과 현재 순번(`N / 전체`) 표시.
  - 학생이 바뀔 때 이동 방향(위/아래)에 따라 우측 본문이 미세하게 슬라이드 전환되는 시각 피드백(과하지 않게 160ms, `prefers-reduced-motion` 준수).
  - 기존 `.split-side h2` (`{번호}번 {이름}`) 구조 100% 유지(`flowSteps.mjs`가 `.split-side h2` 읽음!).
- **250 바꾸면 내려오는 저장 바 (`UnsavedSaveBar`)**:
  - `hr.dirty && !hr.savedNote` 상태일 때 하단 또는 상단에 토스형 플로팅 저장 바를 띄워 `[임시 저장으로 이동]` / `[제출 준비로 이동]`으로 바로 스크롤 이동할 수 있게 한다(기존 `.banner--warn` 안내 유지 또는 중복 없이 자연 통합).
- **470 관계 삭제 되돌리기 (`UndoToast`)**:
  - 등록된 관계의 `[지우기]`를 눌렀을 때 삭제한 관계(`relationType`, `studentIds`, `relationReason`)를 잠시 보관하고 하단에 5초 카운트다운 `UndoToast` 표시 → `[되돌리기]` 클릭 시 `actions.addHomeroomRelation(...)`로 즉시 복원!
- **438 실행 버튼**: `[검토 완료 — 제출 파일 만들기]`(`s2-btn-submit`)에 로딩→완료 상태 피드백 적용.

### 2.5 `S3Collect.jsx` (LucianLabs 032 업로드 카드 + 098 수합 KPI + 039 알약 세그먼트 + 438 원클릭 버튼)
- `ImportSection`: W1 `Dropzone`(`s3-dropzone`) + 방금 연 결과 목록을 파일별 상태 아이콘(체크/경고/실패)이 또렷한 카드 행(`.dev-line` 클래스 유지!)으로 개선.
- `CollectTable`: 상단에 **수합 현황 KPI 요약**(제출 완료 `RollingNumber` / 전체 반, 모은 관계 건수, 열린 충돌 건수) + 깔끔한 진행 바 추가.
- `ConflictItem`: 관계별 `[남김] / [뺌]`에 `SlidingSeg` 적용, 충돌 카드를 토스형 결정 카드로 정돈.
- 원클릭 실행 버튼(`s3-btn-oneclick`, `s3-btn-repair`): `ActionButton`(로딩 중 스피너 + 진행 단계 표시) 적용.
- **E2E 호환 필수**: `section[aria-labelledby="s3-import"]`, `목록 지우기`, `[data-tour="s3-dropzone"] input[type=file]`, `.dev-line`, `section[aria-labelledby="s3-run"]`, `s3-btn-oneclick`, `s3-btn-repair`, `s3-base-diagnosis`, `s3-collect-table`, `s3-conflict-panel` 모두 유지.

### 2.6 `S4Dashboard.jsx` (LucianLabs 039 알약형 `PlanTabs` + 정보 위계 정돈)
- `PlanTabs` (`role="tablist"`, `aria-label="편성안 고르기"`, `role="tab"`, `aria-selected`): W1의 `SlidingTabs` 패턴으로 미끄러지는 알약 탭 적용(S4, S5, S9 공용).
- 페이지 상단 헤더와 다음 작업 액션 패널의 시각 위계(주 버튼 1개 + 보조 버튼)를 토스 스타일로 정돈.

### 2.7 `S5Editor.jsx` (LucianLabs 255 끌어 옮기는 칸반 카드 + 470 되돌리기 토스트)
- **기존 클릭 선택(A/B 맞교환, 듀엣 묶음 이동, `[여기로 옮기기]`) 100% 보존** — E2E 및 키보드 접근성 완전 유지!
- **255 드래그-앤-드롭 칸반 인터랙션 추가** (`!confirmed`일 때만 활성):
  - `.scard` 버튼에 `draggable={!confirmed}` 적용.
  - 드래그 시작(`onDragStart`): 드래그 중인 학생 ID(또는 듀엣 묶음)를 로컬 상태로 기록하고 카드에 `.is-dragging` 클래스 부여(살짝 들어올려지고 미세하게 기울어지는 시각 피드백).
  - 다른 반 컬럼(`.board-col`) 위 드래그 오버(`onDragOver`): 해당 컬럼에 `.is-drop-over` 강조 테두리/배경 표시.
  - 다른 학생 카드(`.scard`) 위 드래그 오버: 해당 카드에 `.is-swap-target` 강조 표시.
  - **드롭(`onDrop`)**:
    - 다른 반의 **특정 학생 카드** 위에 놓으면: 기존 선택을 정리(`actions.clearSelect()`)한 뒤 `actions.toggleSelect(dragId)` → `actions.toggleSelect(targetStudentId)` 호출하여 우측 `PreviewPanel`에 **즉시 맞교환 미리보기**를 띄운다(자동 확정하지 않고 반드시 독립 검증 미리보기를 거친다!).
    - 다른 반의 **컬럼 빈 영역/머리글**에 놓으면: `actions.clearSelect()` → `actions.toggleSelect(dragId)` → `actions.setMoveTarget(targetClassId)` 호출하여 **즉시 이동 미리보기**를 띄운다!
    - 같은 반에 놓거나 드래그가 끝나면(`onDragEnd`) 깔끔하게 상태 초기화.
- **470 되돌리기 토스트 (`UndoToast`)**:
  - `actions.commitEdit`이 성공해 `state.lastChanged`가 갱신되었을 때(그리고 `hist.canUndo`가 true이고 방금 되돌리기가 아닐 때), 하단에 6초 카운트다운 `UndoToast`("변경 내용을 적용했습니다 · 되돌리기")를 띄우고 클릭 시 `actions.undoEdit()` 호출! (기존 툴바의 `[되돌리기]`(`s5-btn-undo`) 버튼도 그대로 유지.)
- 툴바를 깔끔한 토스형 1줄 필터 바(검색·기존 반·새 반·실행 취소/다시 하기/복제)로 정돈.
- **E2E 호환 필수**: `.board-col`, `.board-head h3 span`, `.scard`, `.scard-name`, `.scard-sub`, `.scard-base`, `s5-board`, `s5-search`, `s5-btn-undo`, `s5-btn-clone`, `s5-student-card-duet`, `s5-preview-panel`, `.compare-line`, `여기로 옮기기`, `.verdict--blocked` 모두 100% 유지.

### 2.8 `S6LiveBoard.jsx`, `S9Finalize.jsx`, `SLiveView.jsx`
- **`S6LiveBoard.jsx`**: 페이지 헤더 위계 정돈.
- **`S9Finalize.jsx`**:
  - `ExportPanel`의 파일 형식 선택(`엑셀(.xlsx)` / `CSV`)에 `SlidingSeg` 적용(주의: `.seg-btn` 클래스와 텍스트 유지 — `repair_flow.spec.mjs`가 `.seg-btn`을 클릭함!).
  - 1. 독립 검증 → 2. 최종 확정 → 3. 결과 내려받기 → 4. 작업 파일 저장과 세션 끝내기 카드에 단계 번호 배지와 명확한 시각 위계 적용.
  - 주요 버튼에 `ActionButton` 피드백 적용.
  - 기존 `s9-export-panel`, `s9-end-session`, `s9-validate`, `s9-confirm-check`, `section[aria-labelledby="s9-confirm"]`, `data-export-columns` 100% 유지.
- **`SLiveView.jsx` (LucianLabs 355 구름 상태)**:
  - 상단 헤더 상태(`data-testid="live-status"`)에 `SyncCloudBadge` 적용. **E2E 호환 필수**: 정상 연결 시 `'실시간'`(exact text), 끊김 시 `'연결이 끊겼습니다'` 포함 텍스트, 암호 입력 게이트 제목 `'현황판 암호를 넣어 주세요'`, 오류 `'암호가 맞지 않습니다'`, 빈 상태 `'아직 올라온 현황판이 없습니다.'` 100% 유지!

---

## 3. 금지 사항 & 검증 기준

- **금지**: `git stash`, 브랜치 전환, `git checkout`, `git commit`, `git push`, 외부 URL/CDN 추가, `core/**`/`ui/state/**` 변경.
- **완료 전 필수 확인**:
  1. `cd C:\Users\JWK\projects\class-assignment\app` 에서 `npm.cmd test` 실행 → **366/366 통과**.
  2. `npm.cmd run build` 실행 → 오류 0건.
  3. E2E 스모크 확인: `node test/e2e/repair_flow.spec.mjs` 또는 `node test/e2e/liveboard.spec.mjs` 중 최소 1개 이상 직접 실행해 회귀 0건 확인.
  4. 작업 결과 보고서 `C:\Users\JWK\projects\class-assignment\docs\reports\ui-redesign-w2-screens.md` 작성.
