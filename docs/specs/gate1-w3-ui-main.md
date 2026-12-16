# Gate 1 작업 명세 — W3: 교사 친화 UI 전면 구현 (S0~S9, 슬라이더, 누적 차트, 듀엣 편집기, 편차 카드) — Claude Fable 5.2 High

## 1. 목적
Stage 1에서 구축된 `app/src/core/`, `app/src/worker/`, `app/src/transport/` 위에, 비개발자 중학교 교사가 설치 없이 브라우저에서 바로 직관적으로 사용할 수 있는 **전체 UI (S0~S9)**를 Preact + JSX + 깔끔한 CSS로 구현한다.

## 2. 참고 문서 (반드시 직접 읽을 것)
- `C:\Users\USER\projects\class-assignment\AGENTS.md`
- `C:\Users\USER\projects\class-assignment\docs\ORCHESTRATION.md` (특히 D-004 듀엣 이동, D-005 편차 설명 카드, D-007 튜토리얼 계약)
- `C:\Users\USER\projects\class-assignment\docs\gate0\05_architecture_and_ux_spec.md` (특히 §4 S0~S9, §5 세로 7단계 슬라이더, §6 7단계 누적 막대그래프, §7 맞교환/묶음, §8 모듈 구조)
- Stage 1에서 만들어진 실제 `app/src/core/*`, `app/src/worker/engine.worker.mjs`, `app/src/transport/*`, `app/package.json`의 export 이름과 시그니처를 **직접 읽고 정확히 연결**한다!

## 3. 작업 범위 및 담당 파일 (이 경로 외 절대 수정 금지 — W4 `tutorial/` 폴더는 건드리지 않는다!)
- `C:\Users\USER\projects\class-assignment\app\src\ui\styles\tokens.css`, `base.css`, `components.css`
  - **디자인 품질 기준**:
    - 중학교 교사 실무 도구답게 차분하고 명료한 에디토리얼/교육용 UI(과한 장식·네온·복잡한 대시보드 남발 금지).
    - 시스템 한글 폰트 스택(`'Pretendard Variable', 'Pretendard', 'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif`) — **외부 웹폰트 CDN 링크 절대 금지!** (실행 중 외부 네트워크 요청 0건 엄수)
    - 05 §5.3의 **7단계 등급 토큰(색 + 기호 + 숫자 + 글자 병행)**을 슬라이더·명단·차트·미리보기에 일관 적용. 명암 대비 WCAG AA(4.5:1) 이상. 미검토 상태는 점선 테두리 + "미검토" 텍스트로 0등급 회색과 명확히 구분.
    - 반응형(교사용 노트북 1280px~1920px 최적, 좁은 화면/태블릿 터치 44×44px 조작 가능) + 전자칠판(S8) 큰 글씨 전체화면 스타일.
- `C:\Users\USER\projects\class-assignment\app\src\ui\state\appStore.mjs`
  - Preact 상태 관리 + `Project`, `Collector`, `MergedInputSnapshot`, `PlanVersion`, `HostSession`, `ParticipantSession`, `BroadcastChannel`/`WebRTC` 연결, `engine.worker.mjs` 호출·진행률·취소, `ProjectWorkspace` 암호화 저장/불러오기.
  - **튜토리얼 샌드박스 훅 지원**: `enterTutorialSandbox(sandboxData)` / `exitTutorialSandbox()`를 제공하여, 튜토리얼이 켜지면 현재 실제 작업 상태를 메모리에 안전하게 보관(stash)하고 가상 학생 데이터로 화면을 구동하며, 튜토리얼 종료 시 원래 작업 상태를 100% 원복한다!
- `C:\Users\USER\projects\class-assignment\app\src\ui\components\`
  - `HeaderNav.jsx`: 상단 헤더(역할 표시, 현재 단계 내비게이션, **`[? 설명 보기]`** 버튼 `data-tour="btn-open-help"` — 현재 화면 기능·순서 짚어 보기, **`[▶ 가이드]`** 버튼 `data-tour="btn-open-tutorial"` — 실습형 코치 시작, 작업 파일 저장/불러오기, 개인정보 로컬 처리 배지)
  - `GradeSlider.jsx`: **05 §5 세로형 7단계 슬라이더** (위=+3, 아래=−3, 7칸 스냅, 오른쪽에 7단계 이름+설명 상시 정렬 표시, 선택 단계 강조, 드래그·클릭·↑↓/Home/End/0/Enter/Esc 키보드·터치 44px 지원, `role="slider"` + ARIA 완전 준수, 교사용 안내 문구 brief §5.3 요약+전체보기)
  - `GradeBarChart.jsx`: **05 §6 대표 차트 1개 — 학급별 7단계 누적 가로 막대** (왼쪽 −3 → 오른쪽 +3, 막대 합계=학급 인원, 인원수/비율(%) 전환, 음|0|양 옅은 경계선, 좁은 구간 바깥 표기+툴팁, 구간 클릭 시 아래 상세)
  - `MetricsTable.jsx`: 핵심 지표 표 (`size`, `M`/`F`, `pos`/`neg`, `P`/`N`, `+3`/`-3` + 극단 경고, 성적 사용 시에만 `acadMean(acadValid)`·상/중/하·누락 열 표시 — `academicSettings.enabled=false`면 열 숨김 + 안내 한 줄, 필수/권장 검증 1줄 요약)
  - `DeviationCard.jsx`: **D-005 근거 기반 편차 설명 카드** (05 §4.4.1 — 기본 접힌 한 줄 요약, 펼치기 시 ① 나눗셈 ② 필수 조건 시뮬레이션 ③ 맞바꿈 / 개선 가능([미리보기에서 보기]→S5 연동) / 확인되지 않음, 하단 이웃 탐색 범위 안내 문구, 호스트 전용)
  - `PreviewPanel.jsx`: **S5 고정 미리보기 패널** (선택 인원 비교 줄, `교환 가능 ✔`/`교환 불가 ✖`/`가능하지만 균형 악화 ⚠`, 필수 위반 학생별·조건별 전체 목록 + 확정 버튼 비활성, 두 반 전후 수치 표 + 작은 전후 누적 막대, 확정/취소)
  - `StatusBanner.jsx`: 원클릭 준비 상태 문장(05 §4.3 표 그대로), `isStale` 재검토 배너, 협의회 실시간/확인중/끊김 상태 줄, 다른 기기 미연결 임시 대안 정직 배너.
- `C:\Users\USER\projects\class-assignment\app\src\ui\screens\`
  - `S0Home.jsx`: 역할 선택 (반편성 담당자 / 담임 선생님 / 협의회 참여 교사 / 전자칠판 창 열기) + **`[가상 학생 136명으로 튜토리얼 체험]`** 버튼 + 암호화 작업 파일 불러오기.
  - `S1Setup.jsx`: ① 명단 가져오기(XLSX/CSV/붙여넣기 + 머리글 매핑 + 동명이인·제외 점검) ② 성적 가져오기(또는 "성적 미사용" 토글) ③ 새 학급 수·정원·성비·균형 우선순위 설정 + 학급 고정 입력 ④ 현재 학급별 암호화 배포 파일(`.classpack`) 생성·내려받기(반별 비밀번호 / 공통 비밀번호 선택).
  - `S2Homeroom.jsx`: 담임 전용 화면 — 배포 파일 열기 → 좌측 자기 반 명단(간단 등급 배지·미검토/검토 표시·학급 7단계 분포 즉시 갱신) + 우측 고정 측면 패널(`GradeSlider` + 관계 등록 패널: **타 학급 학생까지 검색**하되 최소 4항목만 표시, 7종 관계 유형 선택, 100자 선택 메모) + 미검토 일괄 확인 편의 기능 + 임시 저장 / 검토 완료 검증 후 암호화 제출 파일(`.classpack`) 내보내기.
  - `S3Collect.jsx`: 담당자 수합 현황판 — 학급별 인원/검토/관계/상태/마지막 확인 시각, **반별 비밀번호 일괄 열기** 드래그&드롭 영역(05 §4.3 규칙 1~5), 중복 관계 통합 확인, **관계 충돌 검토 패널**(자동 선택 금지, `previewResolution` 영향 미리보기, 결정자 이름 필수, 모순 결정 차단), **`[자동 반편성 생성]` 원클릭 버튼** + 진행 표시 + 취소.
  - `S4Dashboard.jsx`: 결과 현황판(`GradeBarChart` + `MetricsTable` + `DeviationCard` + 선택 시 `[비교할 안 더 만들기(2~3안)]` & 나란히 비교 표, 단일 점수 강요 금지).
  - `S5Editor.jsx`: 수동 편집기 — 학생 검색/기존 반/새 반 필터 + 새 학급 열 보드 + **다중 선택 토글 & 🔗 필수 동반 묶음(듀엣) 자동 펼침** + 1:1/묶음 맞교환 & 단순 이동 + `PreviewPanel` + `[되돌리기]`/`[다시 하기]`/`[편성안 복제]` + 확정 후 변경 학생 8초 강조.
  - `S6CouncilHost.jsx`: 협의회 호스트 패널(참여 코드·승인 대기 목록·참여자 목록·전자칠판 창 열기·전자칠판/참여자 공개 범위 설정·WebRTC QR/수동 Offer-Answer 연결 UI + 학교망 미시험 안내 배너·협의회 종료).
  - `S7Participant.jsx`: 참여 교사 읽기 전용 화면(전체/새 반별/**내 기존 반 학생은 어디로?** /최근 변경 탭, `isLive=false` 시 표 회색 처리 + 경고, 편집 UI 0건, 세션 종료 시 자료 정리 화면).
  - `S8Whiteboard.jsx`: 같은 PC 전자칠판 전용 전체화면(`BroadcastChannel` 수신, 큰 글씨, 기본 인원·성비만, 호스트 허용 시 이름 목록, 등급·성적·관계·7단계 차트 절대 미표시).
  - `S9Finalize.jsx`: 최종 확정(확정 직전 독립 검증 재실행 + `isStale=false` 확인 + 명시적 체크박스) + 교사용 엑셀(기본 민감정보 없음, 승인 시 경고 후 추가) / 게시용 엑셀(새 반·새 번호·이름) 내려받기 + 세션 종료 및 작업 파일 저장/메모리 비우기 선택.
- `C:\Users\USER\projects\class-assignment\app\src\ui\App.jsx`, `app\src\main.jsx`: 화면 조합 (단, `TourOverlay`는 Stage 3 통합 워커가 연결하므로 `App.jsx`에 `tourSlot` 또는 `window`/`props`로 깔끔하게 꽂을 수 있는 자리와 `data-tour` 속성을 모두 정확히 준비!).

## 4. `data-tour` 필수 속성 계약 (W4 스포트라이트 튜토리얼과 100% 일치할 것!)
아래 `data-tour` ID를 해당하는 실제 인터랙티브 DOM 요소에 **정확히** 부착한다:
- 공통: `btn-open-help` (헤더 `? 설명 보기` 버튼), `btn-open-tutorial` (헤더 `▶ 가이드` 버튼), `btn-start-coordinator-tour` (S0 담당자 가이드 시작), `btn-start-homeroom-tour` (S0 담임 가이드 시작)
- 담당자 트랙:
  - `s1-roster-summary` (S1 명단·성적 요약 및 학급 설정 영역)
  - `s1-btn-distribute` (S1 담임별 배포 파일 준비 영역/버튼)
  - `s3-collect-table` (S3 학급별 수합 현황판)
  - `s3-conflict-panel` (S3 관계 충돌 검토 영역)
  - `s3-btn-oneclick` (S3 원클릭 `자동 반편성 생성` 버튼)
  - `s4-grade-chart` (S4 학급별 7단계 누적 막대그래프)
  - `s4-deviation-card` (S4 근거 기반 편차 설명 카드 토글/영역)
  - `s5-student-card-duet` (S5 필수 동반 🔗 듀엣 학생 카드 — 첫 번째 묶음 학생에 부착)
  - `s5-preview-panel` (S5 맞교환 미리보기 및 확정 패널)
  - `s6-btn-open-whiteboard` (S6 협의회 / 전자칠판 열기 버튼)
  - `s9-export-panel` (S9 최종 확정 및 교사용·게시용 엑셀 출력 영역)
- 담임 트랙:
  - `s2-student-list` (S2 자기 반 명단 목록)
  - `s2-first-unreviewed` (S2 첫 번째 미검토 학생 행)
  - `s2-grade-slider` (S2 세로 7단계 슬라이더 + 우측 설명 패널)
  - `s2-relation-search` (S2 타 학급 포함 관계 대상 검색 및 등록 영역)
  - `s2-btn-submit` (S2 검토 완료 및 암호화 제출 파일 내보내기 버튼)

## 5. 완료 기준
- `app/src/ui/` 전체 컴포넌트·화면·스타일·상태 작성 완료.
- `cd C:\Users\USER\projects\class-assignment\app; npm.cmd run build`가 **오류 0건**으로 빌드됨을 직접 실행해 확인!
- 외부 CDN URL(Google Fonts, unpkg 등) 0건 확인.
- `C:\Users\USER\projects\class-assignment\docs\reports\g1-ui-main.md` 작성 완료.
- 커밋/푸시 금지.
