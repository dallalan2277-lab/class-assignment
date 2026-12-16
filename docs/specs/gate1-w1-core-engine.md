# Gate 1 작업 명세 — W1: Vite+Preact 앱 초기화 + core(엔진·검증기·어댑터·편집기·편차설명·Worker)

## 1. 목적
Gate 0에서 확정된 설계(`docs/gate0/04_tech_stack_decision.md`, `docs/gate0/05_architecture_and_ux_spec.md`)를 바탕으로, `app/` 정적 SPA 프로젝트 뼈대를 세우고 **`core/validator`, `core/engine`, `core/adapter`, `core/editor`(D-004 듀엣/묶음 편집), `core/explain`(D-005 근거 기반 편차 설명 카드), `worker/engine.worker.mjs`, 통합 합성 픽스처**를 구현·단위 검증한다.

## 2. 참고 문서 (반드시 직접 읽을 것)
- `C:\Users\USER\projects\class-assignment\AGENTS.md`
- `C:\Users\USER\projects\class-assignment\docs\ORCHESTRATION.md`
- `C:\Users\USER\projects\class-assignment\docs\gate0\04_tech_stack_decision.md`
- `C:\Users\USER\projects\class-assignment\docs\gate0\05_architecture_and_ux_spec.md` (단일 기준! 특히 §2.2, §2.8, §3, §4.4.1, §7, §8, §9)
- 기존 PoC 소스(이관 원본):
  - `C:\Users\USER\projects\class-assignment\poc\synthetic\generator.mjs`, `validator.mjs`
  - `C:\Users\USER\projects\class-assignment\poc\engine\model.mjs`, `preflight.mjs`, `solver_lns.mjs`, `solver_highs.mjs`, `baseline_zigzag.mjs`

## 3. 작업 범위 및 담당 파일 (이 경로 외 절대 수정 금지 — W2와 겹치지 않음!)
- `C:\Users\USER\projects\class-assignment\app\package.json`, `vite.config.js`, `index.html`
  - **주의(Windows PowerShell)**: `npm` 대신 반드시 **`npm.cmd`**를 사용하라!
  - 의존성 설치:
    - 런타임: `preact`, `highs` (WASM 지연 로딩), 엑셀 읽기/쓰기용 안전한 최신 라이브러리 (SheetJS 공식 배포본 `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` 설치를 우선 시도하고, 네트워크/설치 문제 시 취약점 없는 대안 또는 자체 ZIP/OOXML+CSV 모듈로 기록 — 취약한 npm `xlsx@0.18.5`는 절대 설치 금지!)
    - 개발/빌드/테스트: `vite`, `@preact/preset-vite`, `playwright-core` (시스템 설치된 Chrome/Edge 사용, 대용량 브라우저 다운로드 불필요)
  - `vite.config.js`: GitHub Pages 호환 `base: './'`, ES module Worker 설정, `highs.wasm` 정적 애셋 복사/서빙 설정(`public/wasm/highs.wasm` 또는 Vite asset URL로 `locateFile` 연결), 외부 CDN 요청 0건 보장.
- `C:\Users\USER\projects\class-assignment\app\src\core\validator\validator.mjs`
  - PoC `validator.mjs` 이관 + **Gate 1 확장**:
    - `academicSettings.enabled === false` (성적 미사용 모드, 05 §2.2): 성적 특징·성적 누락 집계 완전 제외, `acadMean`/`acadValid`/`acadMissing`/`bands` = `null` (0이 아님), `objective = validatorScore` 일치.
    - `excluded === true` 학생은 배정 대상 제외(`EXCLUDED_ASSIGNED` 검출).
    - **규칙 강제**: `core/validator`는 `core/engine`을 절대 import하지 않음.
- `C:\Users\USER\projects\class-assignment\app\src\core\engine\`
  - `model.mjs`, `preflight.mjs`, `solver_lns.mjs`, `solver_highs.mjs`, `baseline_zigzag.mjs`, `index.mjs`
  - `academic.enabled === false` 지원, `solver_highs.mjs`는 브라우저/Node 양쪽에서 동적 `import('highs')` + 선택적 `locateFile`로 지연 로딩 지원.
  - `index.mjs`: 통합 실행 진입점 `runAssignment({ instance, mode: 'single' | 'multi', candidateCount, timeLimitMs, seed, onProgress, loadHighs })` — 사전 점검 → JS 담금질(기본 최선 1안, 선택 시 2~3안 비동형 후보) → `UNKNOWN` 시에만 HiGHS 지연 로딩 불가능 증명 → 독립 검증기 재확인!
- `C:\Users\USER\projects\class-assignment\app\src\core\adapter\toEngineInstance.mjs`
  - 05 §2.8 어댑터: `Project` + `MergedInputSnapshot` → 엔진·검증기 표준 입력(`ca-instance/0.1`). `excluded=true` 제외, `academicSettings` 반영, `active` 관계만 변환, `reviewed: false` 감지 시 `NOT_READY` 반환.
- `C:\Users\USER\projects\class-assignment\app\src\core\editor\`
  - `bundles.mjs` (05 §7.1: `must_together`/`together_group` Union-Find 연결 요소, `prefer_together`는 묶음 아님)
  - `selection.mjs` (05 §4.5: 다중 선택 토글 상태 머신 — 내 쪽/상대 쪽, 묶음 자동 펼침·제거, 세 번째 반 선택 확인 요청, 인원 비교 안내 문자열)
  - `editOps.mjs` (05 §7.2: `SWAP`/`MOVE` 동작 정의, 묶음 펼치기, 델타 생성)
  - `preview.mjs` (05 §7.3: 독립 검증기 `validateHard`/`balanceReport`/`balanceScore` 기반 연쇄 검사, 위반 설명 문장 `explain`, 두 반 전후 수치 델타, 권장 관계·균형 경고)
  - `history.mjs` (05 §7.5: 변경 이력, 되돌리기/다시 하기 — 새 버전 + 검증기 재검사, 편성안 복제)
- `C:\Users\USER\projects\class-assignment\app\src\core\explain\`
  - `deviationCard.mjs` (05 §4.4.1 `explainDeviations(instance, assignment, { budgetMs })` — **validator 함수만 import, engine import 절대 금지!** 분류 ① 나눗셈, ② 필수 조건 시뮬레이션 확인, ③ 복합 균형 맞바꿈, (개선 가능), (확인되지 않음) — 추측 문장 0건, 모든 줄에 `evidence` 객체 필수)
  - `deviationText.mjs` (한국어 쉬운 문장 틀 — 학생 이름·반·관계 종류만, 등급·성적·관계 사유 절대 미포함)
- `C:\Users\USER\projects\class-assignment\app\src\worker\engine.worker.mjs`
  - 브라우저 Web Worker 메시지 프로토콜 (`RUN_ASSIGNMENT`, `EXPLAIN_DEVIATIONS`, `CANCEL` 등) — 진행률·첫 초안 즉시 알림·결과·편차 카드 반환.
- `C:\Users\USER\projects\class-assignment\app\test\fixtures\synthetic.mjs`
  - 통합 합성 명단 생성기 (`136명 남67/여69 5반·6반`, `300명 10반`, 묶음 2개 이상 시나리오, 충돌·불가능·성적미사용·전출 제외 시나리오).
- `C:\Users\USER\projects\class-assignment\app\test\unit\engine_editor_explain.test.mjs`
  - 05 §9.3 단위 시험 전부 실행·통과: 검증기 14종 회귀 + 엔진 import 금지 검사 + 어댑터 + 성적 미사용 + D-004 묶음 편집 10종(200회 무작위 교환 포함) + D-005 편차 설명 카드 8종 + 다중 선택 토글 + HiGHS 지연 로딩 불가능 증명!
- `C:\Users\USER\projects\class-assignment\docs\reports\g1-core-engine.md`: 결과 보고 MD.

## 4. 완료 기준
- `app/package.json` 설치 완료(취약한 `xlsx@0.18.5` 미사용 확인).
- `node --test C:\Users\USER\projects\class-assignment\app\test\unit\engine_editor_explain.test.mjs` 전 항목 통과 (EXIT 0).
- `core/validator`와 `core/explain`에 `core/engine` import가 0건임을 자동 테스트로 증명.
- 커밋/푸시 금지. 실제 학생 데이터 0건.
