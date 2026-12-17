# 작업 명세 W1 — 토스 기반 디자인 시스템 토큰·스타일·공용 컴포넌트 전면 개선

- **담당 워커**: `GPT-6.3 Astra High` (`codex / gpt-6.3-astra`, `reasoningEffort: high`)
- **프로젝트 루트**: `C:\Users\JWK\projects\class-assignment`
- **필독 기준 문서**:
  1. `C:\Users\JWK\projects\class-assignment\AGENTS.md`
  2. `C:\Users\JWK\projects\class-assignment\docs\DESIGN_SPEC_TOSS_UI.md`
- **산출물 보고서**: `C:\Users\JWK\projects\class-assignment\docs\reports\ui-redesign-w1-system.md`

---

## 1. 작업 범위 (수정 허용 파일)

아래 파일만 수정한다. `core/**`, `transport/**`, `ui/state/**`, `ui/screens/**`, `ui/App.jsx`, `ui/tutorial/TourOverlay.jsx` 등 범위 밖 파일은 건드리지 않는다.

- 스타일시트:
  - `app/src/ui/styles/tokens.css`
  - `app/src/ui/styles/base.css`
  - `app/src/ui/styles/components.css`
  - `app/src/ui/styles/liveboard.css`
  - `app/src/ui/tutorial/tutorial.css` (주의: `tutorial.test.mjs` J1~J4 규칙 100% 준수)
- 공용 및 인터랙티브 컴포넌트:
  - `app/src/ui/components/common.jsx`
  - `app/src/ui/components/HeaderNav.jsx`
  - `app/src/ui/components/GradeSlider.jsx`
  - `app/src/ui/components/GradeBarChart.jsx`
  - `app/src/ui/components/MetricsTable.jsx`
  - `app/src/ui/components/DeviationCard.jsx`
  - `app/src/ui/components/ModeChooser.jsx`
  - `app/src/ui/components/PreviewPanel.jsx`
  - `app/src/ui/components/RepairDashboard.jsx`
  - `app/src/ui/components/LiveSharePanel.jsx`
  - `app/src/ui/components/LiveBoardView.jsx`
  - `app/src/ui/components/BasePlanImport.jsx`
  - `app/src/ui/components/BaseDiagnosis.jsx`
  - `app/src/ui/components/RepairCriteriaPanel.jsx`
  - `app/src/ui/components/StatusBanner.jsx`

---

## 2. 필수 구현 요구사항

### 2.1 디자인 토큰 및 기본 스타일 (`tokens.css`, `base.css`, `components.css`, `liveboard.css`, `tutorial.css`)
- `docs/DESIGN_SPEC_TOSS_UI.md` §2의 토스 디자인 시스템(TDS) 기반 색상·둥글기·그림자·타이포그래피·모션 토큰을 그대로 반영한다.
- **WCAG AA 대비 ≥ 4.5:1 필수**: 특히 `tutorial.test.mjs` `J3b`가 `tokens.css`의 `--text`, `--text-muted`, `--surface`, `--accent`, `--accent-hover`, `--accent-soft`, `--ok-fg`/`--ok-bg`, `--warn-fg`/`--warn-bg` 조합을 자동 검사한다. 반드시 `npm.cmd test`로 통과를 확인한다.
- `tutorial.css`는 `#ffd23f`, `rgba(18, 12, 48, 0.62)`, `.tspot`의 `box-shadow: 0 0 0 9999px rgba(18, 12, 48, 0.62)`, `@media (prefers-reduced-motion: reduce)` 규칙, 최소 폰트 14px·본문 16px·`.tbtn` `min-height: 44px` 및 외부 URL/웹폰트 0건(`I3`)을 100% 지킨다.
- PC 교사 업무 밀도 유지: 패널 패딩(`20px~24px`), 표 행 높이(`8px 12px` 수준), 보드 컬럼 폭(`minmax(184px, 1fr)`)을 균형 있게 잡아 화면당 정보량이 줄어들지 않게 한다.

### 2.2 공용 프리미티브 컴포넌트 (`common.jsx`) — W2 화면에서 바로 가져다 쓸 수 있게 export
기존 export(`GRADES_DESC`, `GRADES_ASC`, `GRADE_META`, `fmtGrade`, `gradeText`, `GradeToken`, `Banner`, `FileButton`, `Dropzone`, `useId`, `SecretField`, `ConfirmModal`, `fmtTime`, `fmtDateTime`, `genderText`, `fmt1`, `MiniGradeBar`)의 시그니처와 동작을 **100% 하위 호환**으로 유지하면서, 아래 컴포넌트를 개선·추가 export한다:

1. **`Dropzone` (LucianLabs 032)**: 파일 드래그 오버 시 행진 점선(SVG dashed border 또는 CSS marching-ants), 은은한 확장/강조 배경, 업로드 아이콘(인라인 SVG)과 상태 피드백.
2. **`SlidingSeg` & `SlidingTabs` (LucianLabs 039)**: 선택된 버튼의 `offsetLeft`/`offsetWidth`를 측정해 알약 인디케이터(`.seg-pill` / `.tab-pill`)가 부드럽게 미끄러지는 세그먼트/탭 컴포넌트. 기존 `.seg`/`.seg-btn`, `.tabs`/`.tab` 스타일과 ARIA(`role="group"`, `aria-pressed`, `role="tablist"`, `role="tab"`, `aria-selected`) 및 좌우 키보드 탐색 지원.
3. **`RollingNumber` (LucianLabs 098)**: 숫자가 바뀔 때 달라진 자릿수만 위아래로 부드럽게 굴러 바뀌는 오도미터 숫자 컴포넌트. `tabular-nums`, `aria-label` 정적 값, `prefers-reduced-motion` 시 즉시 렌더링.
4. **`SyncCloudBadge` (LucianLabs 355)**: `status: 'synced' | 'syncing' | 'offline' | 'idle'`에 따라 구름 SVG 아이콘(체크 / 회전 화살표 / 사선) + 라벨 텍스트 + 선택적 시각을 깔끔하게 표시.
5. **`ActionButton` (LucianLabs 438)**: `loading`, `done` 상태를 지원해 눌림 → 스피너 → 짧은 완료 체크(`✓`) 모핑 피드백을 주는 버튼.
6. **`UndoToast` (LucianLabs 470)**: 하단 중앙 플로팅 알약 토스트. 원형 카운트다운 SVG 링(`durationMs = 5000`), 호버/포커스 시 일시정지, `[되돌리기]` 버튼과 닫기 제공.
7. **`UnsavedSaveBar` (LucianLabs 250)**: 변경 사항이 있을 때 화면 상단/하단에 슬라이드 인으로 뜨는 토스형 플로팅 저장 바(변경 요약 텍스트 + 주/보조 액션 버튼).
8. **`SecretField` (LucianLabs 036)**: 기존 기능/라벨/에러 100% 유지하면서, 입력 길이에 따라 `minLength` 충족도를 보여 주는 얇은 강도/충족 미터 바 추가.

### 2.3 개별 인터랙티브 컴포넌트 전면 개선
- **`HeaderNav.jsx` (LucianLabs 042 + 355)**:
  - 담당자 6단계(`① 준비` ~ `⑥ 최종 확정`)를 연결 진행선이 채워지고 완료된 이전 단계는 체크 아이콘이 표시되는 토스형 단계 마법사(`.steps`)로 개선.
  - 기존 버튼 텍스트(`① 준비`, `② 수합·자동 편성`/`② 수합·자동 보정`, `③ 결과 보기`, `④ 직접 고치기`, `⑤ 현황판`, `⑥ 최종 확정`), `aria-current="step"`, `data-tour="btn-go-home"`, `data-tour="btn-open-help"`, `data-tour="btn-open-tutorial"`, `작업 파일 저장·불러오기` 텍스트를 100% 보존.
  - 현황판 공유 중 배지에 `SyncCloudBadge` 적용(내부에 `현황판 공유 중` 텍스트 유지).
- **`GradeSlider.jsx` (LucianLabs 017)**:
  - 세로 7단계 슬라이더 레일에 중심(0) 기준 양/음 채움 바 + 포인터 드래그/키보드 이동 시 속도·방향에 반응해 미세하게 기울었다가 스냅 시 바로 서는 **값 말풍선(floating grade bubble)** 추가.
  - 우측 7줄 이름·설명 상시 표시, `role="slider"`, `data-tour={tour}`, `aria-valuenow`, 키보드(`↑/↓/Home/End/0/Enter/Escape`), 미검토/확정0 구분 100% 보존.
- **`GradeBarChart.jsx` (LucianLabs 095 + 039)**:
  - 인원수/비율 전환에 `SlidingSeg` 적용.
  - 막대 구간 호버 시 해당 구간만 선명하게 강조(나머지 은은하게 디밍) + 차트 상단 요약 바에 해당 반·등급·인원·비율 즉시 표시.
  - 구간 클릭 시 하단 상세 명단 카드에 토스형 학생 칩 그리드 표시. 기존 `data-tour`, `aria-pressed`, `aria-label` 보존.
- **`MetricsTable.jsx` (LucianLabs 175)**:
  - 기존 표(`table`, `thead`, `tbody`, `tfoot`, `cell-warn`, 배지, `data-tour="s4-hard-summary"`) 100% 보존.
  - 표 위에 깔끔한 **척도 맞춤 비교 레일(ComparisonRail)** 토글/요약 섹션 추가: 인원·남녀·양(+)·음(−)·양/음 합계·평균 성적(사용 시)을 0~100 정규화 레일 위에 반별 마커로 나란히 비교(호버/포커스 시 반별 수치 툴팁).
- **`DeviationCard.jsx` (LucianLabs 044)**:
  - 부드러운 아코디언 펼침/접힘, 회전 셰브론 아이콘, 까닭 그룹별 깔끔한 카드 행 스타일. 기존 `data-tour="s4-deviation-card"`, `남은 차이 설명`, `[미리보기에서 보기]` 보존.
- **`ModeChooser.jsx` (LucianLabs 015)**:
  - 토스형 선택 라디오 카드(선택 원형 체크 인디케이터 + `추천` 강조 칩 + `고름` 배지 + 명확한 제목/설명 위계). 기존 `data-tour="s1-mode-chooser"`, `s1-mode-repair`, `s1-mode-full`, `aria-pressed` 및 문구 100% 보존.
- **`RepairDashboard.jsx` (LucianLabs 098 + 175)**:
  - 맨 위 "기초 배정안과 비교"에 **KPI 요약 카드 3~4열**(전체 학생, 기초 배정 유지 + `RollingNumber`, 변경 학생 + `RollingNumber`, 유지율 `%`) + 시각적으로 정돈된 `KeepBar` 적용.
  - 기존 세 제목(`무엇이 문제였는가`, `누구를 교환해 해결했는가`, `교환한 뒤 다른 문제는 없는가`), `data-tour`, `data-testid="repair-auto-explain"`, `cell-changed`, `table` 구조 모두 보존.
- **`PreviewPanel.jsx`**:
  - 판정 배너(`.verdict--ok/worse/blocked`)에 인라인 상태 SVG 아이콘 추가(기존 문구 `교환 가능 ✔`, `교환 불가 ✖`, `이동 가능 ✔`, `가능하지만 균형 악화 ⚠`, `가능하지만 확인할 점이 있습니다 ⚠` 100% 유지 — 튜토리얼 `observe`가 이 문구를 검사함!).
  - 전후 비교 표의 변화된 셀 강조를 깔끔한 토스형 칩/화살표로 정돈.
- **`LiveSharePanel.jsx` (LucianLabs 008 + 355 + 438)** & **`LiveBoardView.jsx` (LucianLabs 039 + 098)**:
  - `CopyButton`에 클립보드→체크 SVG 모핑 적용(기존 텍스트 `복사했습니다` / `링크 복사` / `저장소 코드 복사` 유지).
  - 공유 상태에 `SyncCloudBadge` 적용(기존 `공유 중`, `마지막으로 올린 시각`, `data-testid` 유지).
  - `LiveBoardView`의 탭(`role="tablist"`, `role="tab"`, `aria-selected`)에 `SlidingTabs` 스타일 적용, 상단 요약에 `RollingNumber` 적용(`data-testid="live-moved-count"` 텍스트 `N명` 유지), 기존 반 선택 `seg`에 `SlidingSeg` 적용.
- **`BasePlanImport.jsx`, `BaseDiagnosis.jsx`, `RepairCriteriaPanel.jsx`, `StatusBanner.jsx`**:
  - 새 토스 카드·배지·`Dropzone`(032)·`SlidingSeg`(039) 스타일에 맞춰 정돈. 기존 모든 `data-tour`, `aria-label`, 버튼명, 문구 100% 보존.

---

## 3. 금지 사항 & 검증 기준

- **금지**: `git stash`, 브랜치 전환, `git checkout`, `git commit`, `git push`, 외부 URL/CDN 추가, `core/**`/`ui/state/**` 로직 변경.
- **완료 전 필수 확인**:
  1. `cd C:\Users\JWK\projects\class-assignment\app` 에서 `npm.cmd test` 실행 → **366/366 전 항목 통과** (특히 `tutorial.test.mjs` I3, J1~J4 통과 필수).
  2. `npm.cmd run build` (또는 `--outDir dist-w1` 후 정리 / 기본 `npm.cmd run build`) 실행 → 오류 0건.
  3. 작업 결과 보고서 `C:\Users\JWK\projects\class-assignment\docs\reports\ui-redesign-w1-system.md` 작성 (수정한 파일, 적용한 LucianLabs 요소, 실제 테스트·빌드 실행 결과 포함).
