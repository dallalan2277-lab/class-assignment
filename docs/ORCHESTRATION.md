# 중학교 반편성 프로그램 — 오케스트레이션 공유 마스터 문서

- **프로젝트 경로**: `C:\Users\USER\projects\class-assignment`
- **원본 요구사항 명세**: `C:\Users\USER\projects\class-assignment\docs\brief_v0.3.md`
- **프로젝트 공통 지침**: `C:\Users\USER\projects\class-assignment\AGENTS.md`
- **총괄(오케스트레이터)**: Gemini 4 Neon (High)
- **최종 갱신**: 2026-12-29

---

## 1. 교사 확정 사항 (2026-12-16 질의응답 반영)

1. **프로젝트 저장소**: 새 독립 폴더 `C:\Users\USER\projects\class-assignment` 사용.
2. **기준 문서**: 기존 초안(`반편성_설계안.md`) 없이 `docs/brief_v0.3.md`를 단독 기준으로 진행.
3. **실행 형태**: **설치 없이 브라우저에서 바로 실행** (GitHub Pages 정적 배포에 익숙함 — 단, 정적 호스팅에는 프로그램 코드만 올리고 학생 데이터는 절대 저장소·URL·외부 미승인 클라우드에 저장하지 않음).
4. **협업 방식**: **각 담임 PC에서 개별 입력 기본**. 교내망 허용 가능성은 높으나, 방화벽/비동기 입력/보안 상황에 대비해 **공통 JSON 스키마 기반의 파일 자동 수합(암호화 지원) + 브라우저 실시간 연결(WebRTC/전자칠판 BroadcastChannel)** 양쪽을 모두 검증·설계.
5. **초기 기준 학년 규모**: **1학년 단일 학년, 136명 (남 67명, 여 69명)**. (하드코딩 금지; 학급 수는 설정 가능 — 5학급 27~28명/반 및 6학급 22~23명/반을 기본 가상 시나리오로 사용하고, 명세 §13에 따라 300명/10학급 스트레스 테스트도 병행.)
6. **추가 배정 규칙(특수교육·쌍둥이·동명이인·정서 배려 등)**: **나중에 추가** (초기 Gate 1에서는 강제하지 않고, 확장 가능한 선택 제약 슬롯으로만 데이터 모델에 반영).
7. **모델 운용 원칙**:
   - **워커**: `Claude Opus 5.5 High` (`claudeAgent / claude-opus-5-5`, `effort: high`) + **`Claude Fable 5.2`** (`claudeAgent / claude-fable-5-2`, 2026-12-16 12:43 업데이트 확인 완료 — Gate 1부터 본격 투입!).
   - **독립 교차 검수**:
     1. `GPT-6.3 Astra Medium` (`codex / gpt-6.3-astra`, `reasoningEffort: medium`)
     2. `Gemini 4 Neon` (`antigravity / gemini-4-neon`, `thought_level: high`)
   - **Dot**: 이 PC에서 Dot 주소 및 Gmail MCP 로그인 미설정 상태여서 Gate 0에서는 생략(추후 설정 시 활용 가능).

---

## 2. Gate별 개발 로드맵 및 현재 상태

| Gate | 목표 | 상태 | 워크플로우 실행 ID |
|---|---|---|---|
| **Gate 0** | 기술 검증(합성 명단·독립 검증기·브라우저 엔진 벤치마크·수합/실시간 공유 PoC) + 최종 스택·스키마·UI/UX·E2E 계획 확정 + 이중 독립 검수 | **완료 (이중 검수 최종 통과, 교사 승인 대기)** | `d45217ae1478487f5c45a798c497bdcf` (`class-assignment-gate0-v1`) |
| **Gate 1** | 초기 실사용 전체 흐름 구현(명단/성적→담임별 분산 입력/수합→원클릭 편성→근거 기반 편차 설명·7단계 누적 차트·1:1/듀엣 맞교환→실시간 협의회/전자칠판→엑셀 출력 + **스포트라이트 인터랙티브 튜토리얼 모드**) 및 실제 브라우저 E2E·이중 독립 검수 | **완료 (단위 216/216 · 빌드 · Chrome E2E 14/14 통과 · GitHub Pages 배포)** | `649cec9555b4fcc2d5211d09a4c6413c` (최종 보완·직접 검증 완료) |
| **Gate 2** | 복수 후보 다양성 고도화, 최적 맞교환 추천, 학생 잠금·부분 재편성, 참여자 제안·승인, 특수/쌍둥이 등 추가 규칙 확장 | 대기 | - |

---

## 3. Gate 0 작업 분담 및 산출물 위치

### Stage 1: 병렬 기술 검증 & 실행 PoC (`concurrency: 2`)
- **`g0-engine` (`Claude Opus 5.5 High`)**
  - 작업 명세: `C:\Users\USER\projects\class-assignment\docs\specs\gate0-w1-engine.md`
  - 담당 영역: `poc/synthetic/`, `poc/engine/`
  - 산출물:
    - `C:\Users\USER\projects\class-assignment\poc\synthetic\generator.mjs`
    - `C:\Users\USER\projects\class-assignment\poc\synthetic\validator.mjs`
    - `C:\Users\USER\projects\class-assignment\poc\engine\...` (HiGHS WASM MILP, Zigzag+Swap 베이스라인, JS LNS/SA, 벤치마크 러너)
    - `C:\Users\USER\projects\class-assignment\docs\gate0\02_engine_benchmark.md`
    - `C:\Users\USER\projects\class-assignment\docs\reports\g0-engine.md`
- **`g0-collect-sync` (`Claude Opus 5.5 High`)**
  - 작업 명세: `C:\Users\USER\projects\class-assignment\docs\specs\gate0-w2-collect-sync.md`
  - 담당 영역: `poc/collect-sync/`
  - 산출물:
    - `C:\Users\USER\projects\class-assignment\poc\collect-sync\...` (공통 제출 스키마, 자동 수합·충돌 검증, WebCrypto AES-GCM 패키지 PoC, 협의회 동기화·권한·재접속·전자칠판 프로젝션·개인정보 누출 테스트 PoC)
    - `C:\Users\USER\projects\class-assignment\docs\gate0\03_collect_sync_poc.md`
    - `C:\Users\USER\projects\class-assignment\docs\reports\g0-collect-sync.md`

### Stage 2: 실측 기반 아키텍처·UI/UX·요구사항 통합 + Astra 6.3 Medium 독립 검수·수정 루프
- **`g0-architect` (`Claude Opus 5.5 High`)**
  - 작업 명세: `C:\Users\USER\projects\class-assignment\docs\specs\gate0-w3-architect.md`
  - 담당 영역: `docs/gate0/01_*`, `04_*`, `05_*`, `06_*`, `docs/reports/g0-architect.md`
  - 산출물:
    - `C:\Users\USER\projects\class-assignment\docs\gate0\01_requirements_matrix.md`
    - `C:\Users\USER\projects\class-assignment\docs\gate0\04_tech_stack_decision.md`
    - `C:\Users\USER\projects\class-assignment\docs\gate0\05_architecture_and_ux_spec.md`
    - `C:\Users\USER\projects\class-assignment\docs\gate0\06_teacher_questions.md`
    - `C:\Users\USER\projects\class-assignment\docs\reports\g0-architect.md`
- **독립 검수 1 (`g0-review-astra`, `GPT-6.3 Astra Medium`) + 수정 (`g0-fixer`, `Claude Opus 5.5 High`)**
  - 작업 명세: `C:\Users\USER\projects\class-assignment\docs\specs\gate0-r1-astra.md`
  - 검수 보고: `C:\Users\USER\projects\class-assignment\docs\reports\g0-review-astra.md`

### Stage 3: 제2 독립 교차 검수 (`Gemini 4 Neon`)
- **독립 검수 2 (`g0-review-neon`, `Gemini 4 Neon High`)**
  - 작업 명세: `C:\Users\USER\projects\class-assignment\docs\specs\gate0-r2-neon.md`
  - 검수 보고: `C:\Users\USER\projects\class-assignment\docs\reports\g0-review-neon.md`

---

## 4. Gate 0 합격(검수) 기준
1. 모든 PoC 코드(`poc/synthetic`, `poc/engine`, `poc/collect-sync`)가 실제 실행되어 **전 항목 통과**해야 하며, 수치는 허위·추정이 아닌 **실측값**이어야 한다.
2. `docs/brief_v0.3.md`의 11개 핵심 원칙(분산 입력→자동 수합→원클릭→협의회→확정, 단일 7단계 등급, `P-N` 순합 금지, 필수 제약 무완화, 직접 맞교환, 개인정보 보호 등)과 충돌하는 설계가 0건이어야 한다.
3. 브라우저 바로 실행(GitHub Pages 정적 배포 가능) 전제에서 HiGHS WASM 등 실제 동작 가능한 기술 스택이 검증되고, 학교망/방화벽 실패 시 대안(암호화 파일 일괄 수합, 동일 PC 전자칠판 모드)이 명확히 문서화되어야 한다.
4. `docs/gate0/`의 6개 산출물 간 스키마·필드명·상태값·제약조건 수식이 서로 모순 없이 일관되어야 한다.

---

## 5. 확정 결정 로그
- **D-001 (2026-12-16)**: 프로젝트 루트 `C:\Users\USER\projects\class-assignment` 신규 생성 및 T3 프로젝트 등록 완료.
- **D-002 (2026-12-16)**: 브라우저 바로 실행(설치 없음, 정적 배포 호환) 최우선, 1학년 136명(남 67/여 69) 기준 합성 데이터 + 300명 스트레스 테스트 병행 확정.
- **D-003 (2026-12-16)**: Gate 0는 `Claude Opus 5.5 High`(워커) + `GPT-6.3 Astra Medium` & `Gemini 4 Neon`(이중 독립 검수) 구성으로 `universal-orchestrator` 실행.
- **D-004 (2026-12-16, 교사 추가 요청 반영 — Gate 2 → Gate 1 승격)**: 협의회 수동 편집에서 **'같이 움직여야 하는 친구(듀엣/필수 동반 묶음)' 단위 이동 및 맞교환** 기능을 Gate 1 핵심 기능으로 앞당긴다(명세 12절 승격 사유 기록: 필수 동반이 설정된 학생을 1:1 교환만으로는 실무에서 조정하기 어렵다는 교사 요청).
  - 필수 동반 묶음(2명 듀엣 또는 N명 그룹) 중 한 명을 선택하면 묶음 단위 이동(정원 허용 시) 또는 동일 인원 묶음 맞교환(예: 1반 `[A+B]` ↔ 3반 `[C+D]`)을 지원한다.
  - 이동/교환 미리보기 단계에서 독립 검증기가 **모든 관련 학생의 필수 분리·필수 동반·학급 고정·정원 위반을 연쇄 검사**하여, 목표 반에 절대분리 대상이 걸리거나 상대 쪽 묶음이 깨지면 어느 학생과 어떤 제약이 충돌하는지 명확히 표시하고 확정을 차단한다. 권장 분리/동반 위반 및 균형 악화는 경고와 전후 수치로 안내한다.
- **D-005 (2026-12-16, 교사 확정 — 설명 가능성 추가 및 Gate 1 범위 관리)**:
  - **근거 기반 편차 설명 카드(Gate 1 반영)**: 결과 현황판에 학급 간 편차 발생 원인을 추측 없이 실제 계산·검증 근거로만 설명한다. (1) 나눗셈 자체로 불가피한 편차(예: 인원/학급 수 나머지), (2) 실제 이동·교환 시뮬레이션으로 확인된 필수 분리·필수 동반·고정·성비 제약에 의한 불가피 편차, (3) 복합 균형 조정에 따른 허용 범위 내 편차.
  - **Gate 1 범위 엄격 관리**: 연쇄 교환(3개 반 순환), 학생 잠금·부분 재편성, 복수 편성안 다양성 고도화, 참여자 제안·승인, 특수/쌍둥이 규칙은 Gate 2로 유지한다. Gate 1에서는 기본 최선 1안(+ 선택 시 2~3안 비교) 수준으로 가볍게 두고, **담임별 분산 입력·자동 수합, 학교망 실시간 동기화/전자칠판 대안, 개인정보 보호(등급 역추론 방지 포함)**의 현장 완성도에 집중한다.
- **D-006 (2026-12-16, Gate 0 완료 및 이중 검수 최종 통과)**:
  - 워크플로우 `d45217ae1478487f5c45a798c497bdcf` 전체 완료 (`pauses: 0`).
  - Stage 2 `GPT-6.3 Astra Medium` 검수 R1(4건 발견→수정) · R2(2건 추가 발견) → Stage 3 `Gemini 4 Neon High` 검수 R1(동기화 2건 + D-005/UX 4건 발견→일괄 수정) → R2 **최종 통과 (`passed: true`, 결함 0건)**.
  - 총괄 직접 재실행 확인 완료 (`validator.test.mjs` 14/14, `poc.test.mjs` 65/65, `benchmark_results.json` 422/422).
  - 최종 기술 스택 확정: 정적 SPA (Preact + Vite, 외부 네트워크 요청 0) + Web Worker 혼합 엔진(사전 점검 → JS 담금질 SA/LNS 주력 → HiGHS WASM 지연 로딩 불가능 증명 → 독립 검증기) + WebCrypto AES-256-GCM `.classpack` 자동 수합 + `BroadcastChannel` 전자칠판 기본 + WebRTC 수동/QR 시그널링(학교 현장 시험 후 채택).
  - `Claude Fable 5.2` 가용 확인 → Gate 1부터 `Opus 5.5 High` + `Fable 5.2` 병행 투입 준비 완료.
- **D-007 (2026-12-16, 교사 Gate 1 승인 + 스포트라이트 튜토리얼 모드 추가)**:
  - 교사가 Gate 0 결과 및 임시 기본값(나중 설정 변경 가능)으로 **Gate 1 착수 승인**.
  - **스포트라이트 인터랙티브 튜토리얼 모드(Gate 1 필수 포함 — `song-drawer` 가이드 패턴 벤치마킹)**: 처음 쓰는 교사가 막막하지 않도록 **2가지 보완 가이드**를 함께 제공한다.
    1. **`▶ 가이드` (실습형 인터랙티브 코치 — 가상 학생 136명 샌드박스)**: `clip-path: polygon(evenodd, ...)` 컷아웃 딤드 + 노란 펄스 테두리(`#FFD23F`) + 하단 고정 코치 바(진행률 바·쉬운 설명·`👆 여기를 눌러 보세요` 클릭 유도·성공 시 짧은 확인 피드백·설명 단계와 직접 조작 단계 구분·수동 편집에서 "일부러 필수 분리 위반 시도해 보기" 체험 포함). **담당자 전체 흐름 트랙**과 **담임 1분 트랙** 2종 제공, 종료 시 원래 작업 데이터 100% 원복.
    2. **`? 설명 보기` (현재 화면 버튼·순서 스포트라이트 투어)**: 작업 중 어느 화면(S1~S9)에서든 헤더의 `? 설명 보기`를 누르면 현재 화면의 주요 영역을 노란 테두리 + 자동 배치 말풍선(`1/N`, `◀ 이전`, `다음 ▶`, `건너뛰기`, `←/→/Esc`, 안 보이는 버튼 자동 건너뜀)으로 하나씩 짚어 주며 기능·순서를 설명(작업 데이터 변경 없음).
    3. **첫 진입 환영 카드**: 처음 접속 시 `🌱 처음이에요 — 가이드와 함께 시작` / `바로 시작` 선택 제공.
  - **Gate 1 모델 분담**: `Claude Opus 5.5 High`(핵심 `core/` 엔진·수합·보안·어댑터·Worker·엑셀·통합·Playwright E2E) + `Claude Fable 5.2 High`(교사 친화 UI S0~S9·7단계 슬라이더·차트·듀엣 편집기·스포트라이트 튜토리얼) + `GPT-6.3 Astra Medium` & `Gemini 4 Neon High`(이중 독립 교차 검수).
- **D-008 (2026-12-16, 교사 명시적 커밋·푸시·GitHub Pages 배포 승인)**: Gate 1 이중 독립 검수 최종 통과 직후, `dallalan2277-lab/class-assignment` 공개 저장소 생성 · 커밋 · 푸시 및 GitHub Pages (`https://dallalan2277-lab.github.io/class-assignment/`) 배포까지 완료(푸시 전 실제 학생 자료·비밀값 0건 재점검 필수).
- **D-009 (2026-12-16, Gate 1 최종 완료 및 검증 확정)**:
  - `GPT-6.3 Astra Medium` 1·2차 검수(결함 3건 수정 + 1건 이관) 및 `Gemini 4 Neon High` 1·2차 교차 검수(결함 5건·경미 4건 `Fable 5.2` 수정 + 2라운드 신규 결함 1건 `preview.mjs` `relationKey(|)` 파싱 수정 및 회귀 테스트 추가).
  - 총괄 최종 직접 실행 확인: 단위 테스트 **216/216 통과**, `vite build` **통과**, 실제 Chrome Playwright E2E **14/14 시나리오 · 확인 208개 통과** (외부 요청 0건 · 콘솔 오류 0건 · 미처리 예외 0건).
  - 미검증(현장 시험 필요): 실제 학교 교내망(와이파이·업무망)에서 교사 노트북 2~6대 간 WebRTC 수동/QR 연결 시험(S6 화면에 전자칠판 임시 대안 배너 정직 표시 유지).

---

## 6. Gate 2A — 이원화 편성 모드 (기존 반편성안 보정 + 전체 자동 반편성) · 2026-12-16 시작

- **총괄**: Claude Fable 5.2 (이 PC의 저장소 경로는 `C:\Users\JWK\projects\class-assignment`. 위 절들의 `C:\Users\USER\...`는 다른 PC 경로)
- **워커(교사 지정)**: `Claude Opus 5.5 High`(`claudeAgent / claude-opus-5-5`, `effort: high`), `GPT-6.3 Astra High`(`codex / gpt-6.3-astra`, `reasoningEffort: high`)
- **단일 기준 설계**: `docs/gate2a/00_design_dual_mode.md` · 작업 브랜치 `feat/repair-mode`(커밋·푸시는 교사 요청 시에만)
- **실행 방식**: T3 `delegate_task`(단계마다 총괄이 직접 재실행·검수). `universal-orchestrator` 워크플로우를 쓰지 않은 이유: 이 PC에는 이 저장소가 T3 프로젝트로 등록돼 있지 않고(등록은 교사 설정 변경이라 임의로 하지 않음), 뒤 단계 명세가 앞 단계 실제 산출물 확인에 달려 있어 단계 사이 총괄 검수가 필요함.

| 단계 | 워커 | 명세 | 보고 | 상태 |
|---|---|---|---|---|
| 1-가 보정 엔진·독립 비교 검증기 | Astra 6.3 High | `docs/specs/gate2a-w1-repair-engine.md` | `docs/reports/g2a-w1-repair-engine.md` | 구현 → R1 검수(중요 6·경미 2) → F1 수정 완료(총괄 재실행 통과) |
| 1-나 기초 배정 가져오기·스키마·내보내기 | Opus 5.5 High | `docs/specs/gate2a-w2-baseplan-io.md` | `docs/reports/g2a-w2-baseplan-io.md` | 구현 → R2 검수(치명 2·중요 5·경미 2) → F2 수정 완료(총괄 재실행 통과) |
| 2 화면·상태 통합(S1·S3·S4·S5·S9) | Opus 5.5 High | `docs/specs/gate2a-w3-ui-store.md`, `gate2a-f3-ui-followup.md` | `docs/reports/g2a-w3-ui-store.md`, `g2a-f3-ui-followup.md` | 구현 → F3 보완 완료(총괄 재실행 통과) |
| 3 튜토리얼·E2E | 튜토리얼=Opus, E2E=Astra | `docs/specs/gate2a-w4-tutorial.md`, `gate2a-w4-e2e.md` | `docs/reports/g2a-w4-tutorial.md`, `g2a-w4-e2e.md` | 완료(단위 355건, E2E `full_flow` 14/14·`repair_flow` 전부·`tutorial_repair` 7/7, 총괄 재실행) |
| 4 교차 검수 + 수정 | R1 엔진=Opus, R2 가져오기=Astra, R3 엔진 재검증=Opus, R4 화면·상태=Astra, R5 전체 교차=제미나이 네온 / F4 화면·상태 수정=Opus, F5 엔진 수정=총괄 | `docs/specs/gate2a-r*.md`, `gate2a-f4-final-fix.md` | `docs/reports/g2a-review-*.md`, `g2a-f4-final-fix.md` | 완료. R3(중요 1·경미 1)·R5 경미 1 → 총괄이 직접 수정(F5), R4(치명 1·중요 6·경미 1)·R5(중요 5·경미 4) → F4 수정. 총괄 최종 재실행: 단위 372/372, 빌드, E2E `full_flow` 14/14·`repair_flow` 8/8·`tutorial_repair` 7/7 |

### Gate 2A 결정 로그
- **D-010 (2026-12-16)**: 편성 방식을 `assignmentMode: 'repair' | 'full'` 한 필드로 나누고, 담임 입력·수합·편집·협의회·확정·출력은 한 코드로 쓴다. 옛 자료(필드 없음)는 `'full'`.
- **D-011**: 기초 배정안은 `project.baseAssignment`(내용 지문 포함, 불변)로 보존한다. 보정안은 기존 `PlanVersion`으로 만든다. 현황판은 언제나 `compareToBase(기초, 현재 편성안)`을 독립 검증기로 다시 계산해 그린다.
- **D-012**: 보정 모드는 가중치 합산 점수를 쓰지 않는다. 사전식 목적(달라진 학생 수 → 새 문제 → 균형 변화)과 교사가 보는 보정 기준(인원·남녀 수·반 평균 허용 폭, 추가 이동 한도)만 쓴다. 상태는 `NO_CHANGE_NEEDED / REPAIRED / INFEASIBLE / BLOCKED_BY_CRITERIA / UNKNOWN / NOT_READY`.
- **D-013**: 보정 모드에서는 학급 번호 대칭 처리를 쓰지 않는다(달라진 학생 수는 학급 번호를 그대로 두고 센다).
- **D-014**: 최소 이동은 HiGHS 최적 증명 또는 전수 탐색이 있을 때만 "증명됨"으로 표시한다.
- **D-015 (설계 개정 1)**: 반 정원(필수)은 기초 인원 ± 2명으로 고정하고(`REPAIR_CAPACITY_SLACK`), 교사가 고르는 "반 인원 허용 폭"은 보정 기준으로만 쓴다. 반 평균 제한을 끄는 것은 `limitAcademic: false`로만 표현한다(`academicTolerance: null`은 "자동 값"이라는 뜻 하나만 가진다).
- **D-016 (설계 개정 2)**: 실제 남녀 수 허용 폭 = `max(genderTolerance, sizeTolerance)`. 성적 변화량은 "기초 반 평균에서 벗어난 양"으로 잰다. R1(엔진, 중요 6·경미 2)·R2(가져오기, 치명 2·중요 5·경미 2) 결함은 F1(Astra)·F2(Opus) 수정 라운드로 보냈다(`docs/specs/gate2a-f1-engine-fix.md`, `gate2a-f2-baseplan-fix.md`).
- **D-017**: 보정 방식의 "지도 부담 집중"은 고르게 나눴을 때보다 많은 반만 센다(W3 워커가 찾은 core 결함을 총괄이 직접 고침: `repairCheck.mjs`, `repair/model.mjs`, `repair/highs.mjs`, 시험 기대값 1곳).
- **D-018**: 머리글에 "← 처음 화면" 단추(`btn-go-home`)를 둔다(교사 요청, 역할을 고른 뒤에만 보이고 입력은 지워지지 않는다). 다른 창에서 하다 만 작업(`refs/backup/home-button-wip-20261216`)은 쓰지 않고 총괄이 다시 넣었다.
- **D-019 (최종 검수 반영)**: 편성안마다 만들 때의 입력 지문(기초 배정안 `baseHash`, 보정 기준 `settingsHash`)을 남기고, 지금 자료와 다르면 그 안은 검증·확정·내보내기를 모두 막는다(화면과 파일 생성 양쪽). 계산 중에는 방식·기초 배정안·보정 기준을 바꿀 수 없고, 늦게 온 결과는 입력이 달라졌으면 버린다. 워커 공통 규칙에 "git stash·브랜치 전환·checkout 금지, 빌드는 자기 출력 폴더"를 넣었다.
- **D-020 (F5, 총괄 직접 수정)**: HiGHS 풀이는 세 단계 모두 돌려받은 배정으로 목적값을 다시 계산해 보고값과 같을 때만 최적으로 받아들인다(동률 단계가 시작 해를 그대로 돌려주며 "최적"이라 하던 거짓 `tieBreakProven` 방지, 어긋나면 시작 해 없이 다시 풀기). 2단계의 해소 건수·순위는 켜 둔 종류의 문제만 세고, `stages.soft.skipped`는 모두 `{ code }` 꼴(`TIME_LIMIT`·`BUDGET`·`NO_SAFE_EXCHANGE`·`DISABLED`). 회귀 시험 2건(`repair_engine.test.mjs`), R3 독립 대조 스크립트 재실행에서 거짓 증명 0건.
- **D-021 (공개 뒤 교사 요청, 총괄 직접)**: 보정 방식의 직접 고치기 미리보기는 전체 자동용 균형 점수("균형 악화")를 쓰지 않는다. 현황판과 같은 잣대(보정 기준 이탈·권장 조건 충돌·지도 부담 집중이 새로 생기는가)를 `compareToBase`로 다시 계산해 "가능하지만 확인할 점이 있습니다"로 알리고, 그 밖의 쏠림 표시는 참고로만 보인다(`selectors.repairPreview`, core `preview.mjs`는 그대로). "기초 배정에서 n명 더 달라집니다" 안내 한 줄 추가.
- **D-022 (교사 요청, Opus)**: 가이드에 "자유롭게 살펴보기"를 둔다. 연습 자료 상태에서 하이라이트·누르기 막기 없이 실제 화면을 쓰고, 위쪽 띠의 [가이드 따라가기]·[연습 끝내기]로 오간다(`docs/reports/g2a-f6-free-explore.md`). 연습 중에는 작업 파일 저장·불러오기·전체 지우기를 막고, 내려받는 엑셀은 이름 앞에 `연습_`을 붙인다.
- **D-023 (교사 요청, 총괄 직접)**: 가져오기 단추 옆에 엑셀 양식 내려받기(명단·성적표·기초 반편성, `core/exporters/templates.mjs`). 한 시트에 머리글과 합성 예시 줄만 두고, 그대로 다시 가져와도 읽히는 것을 `templates.test.mjs`로 고정.
- **D-024 (교사 결정 2026-12-16, 제거는 Opus 5.5 high · 현황판은 총괄 직접)**: 협의회(진행·참여)와 전자칠판을 없애고 **실시간 현황판**으로 바꿈. "협의회 너무 불편, 그냥 웹에서 보게 한다. 1학년 전용, 범용화 금지, 암호화 불필요, 담당자가 사이트 안에서 정하는 암호면 충분, 등급·성적·관계도 올린다(담임들은 이미 안다)."
  - 지운 것: `S6CouncilHost`·`S7Participant`·`S8Whiteboard`, `transport/webrtc.mjs`·`broadcast.mjs`, `core/sync/sync_protocol.mjs`, appStore의 council·participant 상태, 참여자용 projection·누출 검사.
  - 만든 것: 저장소 `core/liveboard/Code.gs`(Apps Script 웹 앱, 스크립트 속성에 JSON 한 벌, 암호 확인값이 맞아야 읽기·쓰기), 자료 `core/liveboard/snapshot.mjs`(`buildBoard`·`readBoard`), 통신 `transport/liveBoard.mjs`, 담당자 `ui/state/liveShare.mjs`+`S6LiveBoard`(⑤ 현황판), 담임 `SLiveView`(`#live=배포 ID`, 4초마다 확인, 암호는 그 기기에 기억).
  - 약속: 올리는 것은 공유를 켠 동안 "지금 보고 있는 편성안" 하나. 연습(가상 자료) 중에는 올리지 않음. 암호는 글자가 아니라 SHA-256 확인값만 보냄. 저장소 주소는 저장소·코드에 넣지 않고 담당자 브라우저에만 기억(`#live-store=배포 ID` 링크로 한 번에 연결). `index.html` CSP `connect-src`에 `script.google.com`·`script.googleusercontent.com` 추가.
  - 저장소 배포는 Astra 6.3 high가 clasp로 수행(저장소 밖 `class-assignment-liveboard-server/`, 주소를 바꾸지 않고 올리는 명령은 그 폴더 README).
  - 교차 리뷰(네온, 지적 20건) 뒤 고친 것: 저장소의 캐시 경합·읽을 때 암호 다시 확인·판 번호 중복·빈 본문 / 공유 켜짐은 기억하지 않음(다시 열면 꺼져 있고 [전에 정한 암호로 공유 다시 켜기]) / 공유 중 자료가 통째로 바뀌면 스스로 끔 / 연습 중에는 켜기·암호 바꾸기·비우기 모두 막음 / 저장소 요청은 한 줄로 차례대로 / 담임 화면 요청 시간 제한 20초·읽을 수 없는 자료 안내·암호가 바뀌면 화면 자료도 지움 / 제외 학생이 낀 관계·범위 밖 값·반 이름 중복.
  - 검증(2026-12-17 총괄 재실행): 단위 366/366(현황판 `liveboard.test.mjs` 10건 + `liveboard_review.test.mjs` 8건, Code.gs를 Node에서 그대로 돌리는 가짜 저장소), E2E `liveboard.spec.mjs` 7/7(공유 → 암호 → 담임 화면 반영 → 되돌리기 → 끊김·복구 → 휴대전화 너비 → 비우기·암호 변경 → 다시 켜기·새로 시작하면 꺼짐), full_flow·repair_flow·tutorial_repair 통과, 고친 Code.gs를 같은 주소로 다시 배포한 뒤 실제 저장소에 합성 자료 왕복(올리기·받기·같음·틀린 암호·비우기) 확인.

---

## 7. Gate 3 — 토스 디자인 시스템 철학 + LucianLabs 기반 UI/UX 전면 개선 (2026-12-17)

- **총괄(오케스트레이터)**: Gemini 4 Neon (High)
- **워커(교사 지정)**: `GPT-6.3 Astra High` (`codex / gpt-6.3-astra`, `reasoningEffort: high`) 및 `GPT-6.3 Astra Medium` (`reasoningEffort: medium`)
- **디자인 명세**: `docs/DESIGN_SPEC_TOSS_UI.md`
- **보존 원칙**: 기존 기능·업무 흐름·데이터 구조·알고리즘·독립 검증기·외부 요청 0건·WCAG AA 4.5:1·E2E 및 튜토리얼 계약 100% 유지.
- **실행 방식**: T3 `delegate_task` 순차/단계별 위임 + 총괄 직접 재실행 및 실제 브라우저 Before/After 시각 검수.

| 단계 | 워커 | 명세 | 보고 | 상태 |
|---|---|---|---|---|
| W1 디자인 시스템 토큰·스타일·공용 컴포넌트 | GPT-6.3 Astra High | `docs/specs/ui-redesign-w1-system.md` | `docs/reports/ui-redesign-w1-system.md` | 완료 (총괄 재실행 확인: 빌드 0오류, 단위 366/366 통과) |
| W2 핵심 업무 화면(S0~S9·SLiveView·App) 통합 | GPT-6.3 Astra High | `docs/specs/ui-redesign-w2-screens.md` | `docs/reports/ui-redesign-w2-screens.md` | 완료 (총괄 재실행 및 전 화면 캡처 대조 확인) |
| R1 독립 회귀·브라우저 시각 검수 | GPT-6.3 Astra Medium | `docs/specs/ui-redesign-r1-review.md` | `docs/reports/ui-redesign-r1-review.md` | 완료 — 중요 결함 3건 발견 → 총괄 직접 수정 완료(S2 `.banner--warn` 복원, `DeviationCard` 즉시 노출, `tutorial.css` `scroll-padding-top` 보완 + 1440px S5 5반 열 폭 및 단계 바 간격 다듬기) |

- **Gate 3 최종 검증(2026-12-17 총괄 직접 실행)**:
  - `npm.cmd run build`: 오류 0건
  - `npm.cmd test`: **366/366 통과** (`tutorial.test.mjs` I3 외부 요청 0건·J3b WCAG AA 4.5:1 대비·J1~J4 포함)
  - `node test/e2e/full_flow.spec.mjs`: **14/14 통과** (확인 212개, 외부 요청·콘솔 오류·예외 0건)
  - `node test/e2e/repair_flow.spec.mjs`: **8/8 통과** (외부 요청·콘솔 오류·예외 0건)
  - `node test/e2e/tutorial_repair.spec.mjs`: **11/11 통과** (외부 요청·콘솔 오류·예외 0건)
  - `node test/e2e/liveboard.spec.mjs`: **7/7 통과** (모의 저장소 외 외부 요청·콘솔 오류·예외 0건)
  - 실제 브라우저 전 화면(S0~S9, 차트·지표) Before/After 시각 대조 완료(1440px S5 5반 보드 가로 넘침 0px, 반응형 32개 조합 가로 넘침 0px).
  - 미확인: 실제 학교 구글 계정의 Apps Script 저장소 실연동 및 화면 낭독기 실기 테스트. 커밋·푸시 미실행(교사 요청 대기).


---

## 8. 공동 편집 재설계 (2026-12-17 밤, 교사 지시 — 위 1~7절의 협업 구조를 대체)

- **기준 문서**: `docs/collab/00_brief.md`(제품 정의·합격 조건 7개), `docs/collab/01_decision.md`(구조 결정). 이 둘과 `AGENTS.md`가 위 절들보다 우선한다.
- **총괄**: Claude Fable 5.2 · **핵심 워커**: GPT-6.3 Astra High(`codex / gpt-6.3-astra`, `reasoningEffort: high`), Claude Opus 5.5 High(`claudeAgent / claude-opus-5-5`, `effort: high`)
- **실행 방식**: Astra는 T3 `delegate_task`, Opus는 총괄 세션의 하위 에이전트. 단계마다 총괄이 직접 재실행. 브랜치 `feat/shared-sheet`(커밋·푸시는 교사 요청 시).

| 단계 | 담당 | 명세 | 보고 | 상태 |
|---|---|---|---|---|
| 1 기존 구조·대안 기술 독립 검토 | Astra / Opus 각자 | `docs/collab/00_brief.md` | `review-astra.md`, `review-opus.md` | 완료 — 둘 다 Firestore + 구글 로그인 + 허용 명단을 1안으로 |
| 2 구조 선정 | 총괄 | — | `01_decision.md` | 완료 |
| 3 최소 구현(합격 조건 7개) | Opus | `02_spec_min_sheet.md` | `report-impl.md` | 완료 — 총괄 재실행: 단위 392, 규칙 12, 두 브라우저 시험 조건 1~7 통과(에뮬레이터) |
| 4 독립 검수 | Astra | (위임 지시문) | `review-impl-astra.md` | 완료 — 치명 1·중요 5·경미 2 → 총괄이 직접 수정, 재실행 통과(`report-impl.md`) |
| 5 실제 Firebase 연결·실제 두 대 PC 검증 | 교사 + 총괄 | `report-impl.md` | — | 완료(12-17) — 프로젝트 `class-assign-18e0ae`, 공개 반영 `main` `c8d38a4`, 동료 교사와 두 대 PC로 조건 1·2·3·4·6 통과(5·7은 부분, `report-impl.md`) |

### 결정 로그
- **D-025**: 제품 정의를 "반편성 기능이 내장된 실시간 공동 편집 스프레드시트"로 바꾼다. 파일 수합·WebRTC·현황판·드라이브 연습(D-024 포함 옛 협업 구조)은 폐기 대상이고, 합격 조건 7개가 실제로 통과하기 전에는 다른 고도화를 하지 않는다.
- **D-026**: 데이터는 Firestore(서울), 접속은 Firebase 인증 구글 로그인, 접근 통제는 보안 규칙 허용 명단. 같은 칸 동시 수정은 나중 값이 남는다(칸별 판 번호·충돌 창 없음). 첫 담당자는 방이 없을 때 처음 "시작하기"를 누른 사람. 행 추가·삭제는 담당자만.
- **D-027**: Firebase 웹 설정값은 저장소에 둔다(비밀 아님). "저장소 주소를 적지 않는다"는 옛 규칙은 주소가 열쇠였던 구조의 것이라 폐기. 실제 학생 자료는 학교 기준 확인 전까지 넣지 않는다.

## 9. 공동 편집 표에 반편성 기능 붙이기 (2026-12-17 밤 시작)
교사 지시: 옛 반편성 기능을 살려 UI·UX를 구성. 교사 확정: 탭 2개(입력 표 / 새 반 보기), 자동 편성 실행·반영은 담당자만. 기준 문서 `docs/collab/03_design_assign_on_sheet.md`, 화면 명세 `04_spec_ui_tabs.md`, 제품 정의 `PRODUCT.md`.

| 단계 | 담당 | 산출물 | 상태 |
|---|---|---|---|
| 1-A 자료·계산 층(규칙·backend·toInstance·analysis·autoAssign) | Opus 5.5 high (native Agent) | `report-assign-1A.md` | 완료(총괄 검수) |
| 1-B 가져오기·내보내기 | Astra 6.3 high (`delegate_task`) | `report-assign-1B.md` | 완료(총괄 검수) |
| 2 화면(탭 2개) | Opus 5.5 high | `report-assign-2.md` | 완료(총괄 검수, 보정 기준 상자는 총괄이 추가) |
| 3 독립 검수 | Astra 6.3 high | `review-assign-astra.md` | 완료(18건, 조치 결과는 그 문서 끝) |
| 4 수정·규칙 배포·푸시 | 총괄(푸시는 교사 승인 뒤) | `report-assign-2.md` 2~4절 | 수정·확인 완료(2026-12-18: 단위 463·규칙 23·브라우저 20묶음 통과). **운영 규칙 배포와 푸시는 교사 승인 대기** |

- **D-028**: 새 반 열(`newClass`)이 곧 편성안이다. 편성안 버전·확정 저장소를 따로 두지 않는다. 옛 `core/**` 모듈은 고치지 않고 표 자료를 엔진 입력으로 바꾸는 층만 만든다.
- **D-029**: 관계는 `rooms/main/relations`, 편성 설정은 방 문서의 `settings`, 기초 반은 학생 문서의 `baseClass`(담당자만 씀).
- **D-030** (2026-12-18): 설정 저장 전 기본 편성 방식은 모든 학생에게 기초 반이 있으면 보정, 아니면 전체 자동. 받아들인 한계 3건(방 문서만 지우지 않기 등)은 `03_design_assign_on_sheet.md` 8절.
- **D-031** (2026-12-19) 기초 배정안 보정에서 반 인원에 비례한 기대보다 음의 크기 합이 3점 넘게 크거나 음 등급 학생이 있는 반의 종합 점수가 T점 넘게 낮으면 합계 부담을 반당 1건 센다. 음 초과를 악화시키지 않고 전체 초과량을 줄이는 교환도 채택하며, 종합 허용 폭(기본 5점, 1~15점)과 추가 이동 한도(자동은 대상 50명당 2명, 올림 또는 직접 0~50명)를 설정할 수 있다.
- **D-032** (2026-12-28): 관계에 '그룹 대 그룹 꼭 다른 반'을 더한다. 두 그룹 사이의 학생 쌍만 떼어 놓고 같은 그룹 안에는 조건이 없다. 관계 문서 한 건(`members` + `splitAt`)으로 저장하고 계산할 때 쌍으로 풀어 `core/**`는 고치지 않는다. 한 그룹 1~6명. 명세 `docs/collab/11_spec_group_separate.md`.
- **D-033** (2026-12-28): 명단 가져오기가 그룹 시트(떨어뜨릴 학생·같은 반이 될 학생)와 표시 열(다문화·특수반·구여친/구남친·동명이인·고정 반)도 읽는다. 학생 표시는 선택 필드 `multicultural`·`specialClass`, 남친/여친은 `되도록 다른 반`으로 계산하는 관계 `couple`(교사: "어지간하면 분리"). 읽지 못한 것은 시트·줄과 함께 알린다. 베이스는 평가 자료가 아니라 1학년 반이다(교사 결정). 명세 `docs/collab/12_spec_sheet_import_marks.md`.
- 배포 순서(승인 뒤): ① `app`에서 `npx -y firebase-tools@15.40.0 deploy --only firestore:rules --project class-assign-18e0ae` ② 커밋·푸시. 규칙이 먼저 올라가야 새 화면의 관계·설정·기초 반 저장이 된다(새 규칙은 지금 공개된 화면과도 호환).
- **D-034** (2026-12-29) 교사 결정. 새 반별 학생은 A안인 전체 보드를 기본으로 하고, 반 제목을 누르면 B안인 한 반 크게 보기로 바꾼다. 전체 보드 또는 Esc로 돌아온다. 이전에 명시적으로 고른 표 보기는 유지한다. 확대와 반 전환은 공동 배정을 쓰지 않으며, 이동과 맞교환은 미리 보고 적용할 때만 쓴다.
- **재개 지점** (2026-12-29, GALAXY001): 공개 버전 `089bc20`을 현재 `feat/group-separate`에 그대로 반영한 뒤 작업했다. 기본은 배정 명단 집중, 배정 전은 편성 도구 표시다. 전체와 확대에서 검색·정렬·선택을 공유하고, 동명이인이나 긴 이름은 옆 반 줄과 함께 늘린다. `현황·편성` 또는 `반별 현황`으로 통계와 도구를 펼친다. `PlanBoard.jsx`에서 보기 상태를 다루고 `RosterBoard.jsx`와 `roster.css`에서 두 레이아웃을 그린다.
  1. 가상 명단으로 전체 134명, 한 반 22·23명, 7개 반, 빈 반·미배정, 표 전환, 선택·검색·정렬, 이동·교환·되돌리기를 확인했다. 단위 시험 591건, 빌드, 로컬 에뮬레이터 공동 편집 28묶음, PC·태블릿·휴대폰 크기별 화면 검사를 통과했다. 실제 학생 자료와 운영 계정은 시험에 쓰지 않았다.
  2. 교사가 검증 후 커밋·푸시·공개 배포를 승인했다. 이 변경은 main에 푸시하면 GitHub Pages에 자동 배포된다. 재개할 때는 [배포 기록](https://github.com/dallalan2277-lab/class-assignment/actions/workflows/deploy-pages.yml)과 [반편성 결과](https://dallalan2277-lab.github.io/class-assignment/#plan)를 확인한다. 데이터 구조와 Firestore 규칙은 그대로다.
- **이전 공개와 운영 상태** (2026-12-28, GALAXY001): D-032·D-033 구현, 교차 리뷰(네온 2회) 반영, 문서까지 끝. 교사 승인을 받아 운영 규칙을 Firebase 관리 화면(Firestore → 규칙)에서 게시했고(12-28 11:20, 저장소의 `app/firestore.rules`와 글자까지 같은 것을 확인), 이 기록이 든 커밋을 `main`에 올린다. 확인한 것: 단위 시험 590건, 보안 규칙 시험 27건, 두 화면 동시 시험 27묶음, 빌드, 화면 크기 4가지. 실제 시트를 엑셀로 받아 이 PC에서만 읽어 본 예행연습도 통과(가짜 저장소로 띄운 화면에서 가져오기 → 등급 채우기 → 전체 자동 → 표에 반영까지, 꼭 고칠 문제 0건). 바로 전에 공개돼 있던 화면(`80cf4ed`)도 새 규칙에서 두 화면 시험 25묶음을 통과했다. 새 기능을 실제 사이트에서 써 보는 일은 아직이다. 남은 일:
  1. 모든 선생님이 사이트를 한 번 새로 고친 뒤에 새 관계(그룹 대 그룹·남친/여친)를 넣는다(옛 화면은 새 종류를 모른다).
  2. 그다음 실제 명단으로 바꾼다. 시트는 작성 중이라 13시 뒤의 마지막 판을 쓰고, 기존 명단을 지우기 직전에 교사에게 한 번 더 묻는다. 가져온 뒤에는 편성 방식 `전체 자동`과 새 학급 수를 고르고 학교생활 등급을 넣어야 자동 편성이 켜진다.
  3. 규칙·두 화면 시험은 자바 21 이상이 있어야 돈다. GALAXY001에는 깔려 있지 않아 임시 폴더에 받은 자바와 에뮬레이터로 돌렸다(`PATH`와 `FIREBASE_EMULATORS_PATH`만 지정).
  4. GALAXY001의 터미널에서는 `firebase login`이 실패한다. 이 PC의 보안 프로그램이 접속 인증서를 바꿔 끼워 Node가 접속을 거부하기 때문이다(`SELF_SIGNED_CERT_IN_CHAIN`, 2026-12-28 확인). 그래서 규칙은 Firebase 관리 화면에서 게시했다.
