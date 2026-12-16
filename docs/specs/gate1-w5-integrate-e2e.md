# Gate 1 작업 명세 — W5: 최종 앱 통합 · Vite 정적 빌드 · 실제 브라우저 Playwright E2E 및 성능 실측 — Claude Opus 5.5 High

## 1. 목적
Stage 1(`core/`, `worker/`, `transport/`)과 Stage 2(`ui/` S0~S9 + `ui/tutorial/` 스포트라이트 튜토리얼)를 최종 통합하여, **설치 없이 브라우저에서 바로 실행되는 프로덕션 정적 빌드(`app/dist/`)**를 완성하고, **실제 Chrome/Edge 브라우저(Playwright)**에서 Gate 1 필수 E2E(E1~E6 + 튜토리얼 양 트랙 + 개인정보/네트워크 0건 + 실제 브라우저 성능)를 실행·증명한다.

## 2. 참고 문서 (반드시 직접 읽을 것)
- `C:\Users\USER\projects\class-assignment\AGENTS.md`
- `C:\Users\USER\projects\class-assignment\docs\ORCHESTRATION.md`
- `C:\Users\USER\projects\class-assignment\docs\gate0\04_tech_stack_decision.md`
- `C:\Users\USER\projects\class-assignment\docs\gate0\05_architecture_and_ux_spec.md` (특히 §9 Gate 1 검증 계획)
- Stage 1·2 결과 보고서: `docs/reports/g1-core-engine.md`, `g1-core-collect-io.md`, `g1-ui-main.md`, `g1-tutorial.md`

## 3. 작업 범위
1. **최종 통합 (`app/src/ui/App.jsx`, `app/src/main.jsx` 및 연결부 버그 수정)**:
   - `TourOverlay`(`▶ 가이드` 실습형 코치), `HelpSpotlight`(`? 설명 보기` 현재 화면 요소 투어), `WelcomeModal`(첫 진입 환영 카드) + `createTutorialSandbox`를 `App.jsx`와 `appStore.mjs`에 완전히 연결(헤더 `[? 설명 보기]`·`[▶ 가이드]` 버튼, S0 `[담당자 가이드]`/`[담임 가이드]` 버튼, 가이드 시작 시 기존 작업 상태 안전 보관 및 종료 시 100% 원복).
   - `tourSteps.mjs`의 모든 `[data-tour="..."]` 선택자가 실제 렌더된 화면에 존재하는지 확인하고 누락이 있으면 보완.
   - Web Worker에서 `highs.wasm` 정적 로딩(`locateFile`)과 SheetJS(또는 엑셀 입출력) 번들링이 `vite build` 결과물(`app/dist/`)에서 정상 작동하는지 실제 브라우저로 확인!
2. **정적 빌드 및 보안 점검**:
   - `npm.cmd run build` 실행(오류 0건).
   - 빌드 결과물(`app/dist/`) 크기(원본·gzip) 측정, 빌드 폴더 내 학생 데이터·소스맵 비밀값 0건 확인.
   - `app/dist/`를 로컬 정적 HTTP 서버로 서빙하여 실제 브라우저(Playwright + 시스템 설치된 Chrome 또는 Edge)에서 **외부 도메인 네트워크 요청 0건** 확인!
3. **실제 브라우저 Playwright E2E 테스트 스위트 (`app/test/e2e/full_flow.spec.mjs`) 작성 및 실행**:
   - 시스템 Chrome(`C:\Program Files\Google\Chrome\Application\chrome.exe`) 또는 Edge(`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`)를 `playwright-core`로 headless 실행.
   - 반드시 실제 브라우저 클릭/입력으로 검증할 시나리오:
     - **T1 (스포트라이트 `▶ 가이드` — 담당자 트랙 + `? 설명 보기`)**: S0에서 담당자 가이드 시작 → `clip-path` 스포트라이트 컷아웃·노란 펄스 링·하단 코치 바 표시 → 하이라이트된 실제 요소 클릭으로 단계 진행(충돌 검토 → 원클릭 편성 → 7단계 막대그래프 → 편차 설명 카드 → 듀엣 선택 → 종료) → 종료 후 원래 상태 안전 복구 확인 + 헤더 `[? 설명 보기]` 클릭 시 현재 화면 요소 말풍선 투어(`◀ 이전`/`다음 ▶`/`Esc`) 동작 확인.
     - **T2 (스포트라이트 `▶ 가이드` — 담임 트랙)**: 담임 가이드 시작 → 미검토 학생 클릭 → 세로 7단계 슬라이더 조작 → 관계 검색 → 종료 확인.
     - **E1~E2 (명단·성적 가져오기 → 학급별 배포 → 담임 세로 슬라이더·타 학급 관계 입력 → 일부 미제출 시 원클릭 차단 → 전원 제출 시 활성)**.
     - **E3 (반별 비밀번호 일괄 수합 · 중복 통합 · 충돌 해소 · 구버전 거부)**.
     - **E4 (원클릭 자동 편성 → 첫 초안 → 최선 1안 + 7단계 누적 막대그래프 합계 일치 + 근거 기반 편차 설명 카드 + 선택 시 2~3안 비교 + 성적 미사용 모드)**.
     - **E5 (1:1 맞교환 + D-004 듀엣/묶음 맞교환 + 필수 위반 교환 차단 + 되돌리기 + 미리보기=확정 수치 일치 + 같은 PC `BroadcastChannel` 전자칠판 창 실시간 동기화 및 민감정보 0건)**.
     - **E6 (최종 확정 + 교사용·게시용 엑셀/CSV 출력 + 누출 0건 + 세션 종료)**.
     - **성능 실측 (실제 브라우저!)**: 첫 초안 시간, 1안(5초) 시간, 편차 설명 카드 시간, `.classpack` PBKDF2 600k 암복호화 시간, 외부 네트워크 요청 0건 기록!
4. **전체 단위 + E2E 회귀 실행**:
   - `node --test app/test/unit/*.test.mjs` 전 항목 통과.
   - `node app/test/e2e/full_flow.spec.mjs` 전 항목 통과.
5. **보고서 작성**: `C:\Users\USER\projects\class-assignment\docs\reports\g1-integrate-e2e.md` (실제 브라우저 측정치, 빌드 크기, E2E 통과 목록, 미검증 사항인 학교 현장 와이파이 실기기 WebRTC 시험 명시).

## 4. 완료 기준
- `npm.cmd run build` 성공 (EXIT 0).
- 모든 단위 테스트(`app/test/unit/*.test.mjs`) 및 실제 브라우저 Playwright E2E(`app/test/e2e/full_flow.spec.mjs`) 전 항목 통과 (EXIT 0).
- 브라우저 콘솔 에러 0건, 페이지 미처리 예외 0건, 외부 네트워크 요청 0건.
- 커밋/푸시 금지. 실제 학생 데이터 0건.
