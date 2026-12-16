# Gate 0 작업 명세 — W3: 최종 기술 스택·데이터 스키마·UI/UX·Gate 1 구현/검증 계획 통합

## 1. 목적
Stage 1의 실제 실행 결과(`poc/synthetic/`, `poc/engine/`, `poc/collect-sync/`, `docs/gate0/02_engine_benchmark.md`, `docs/gate0/03_collect_sync_poc.md`)를 직접 읽고 검증한 뒤, 명세 14절의 나머지 Gate 0 산출물 4종(`01`, `04`, `05`, `06`)을 모순 없이 완성한다.

## 2. 참고 문서 (반드시 직접 읽을 것)
- `C:\Users\USER\projects\class-assignment\AGENTS.md`
- `C:\Users\USER\projects\class-assignment\docs\ORCHESTRATION.md`
- `C:\Users\USER\projects\class-assignment\docs\brief_v0.3.md`
- Stage 1 산출물 전부:
  - `C:\Users\USER\projects\class-assignment\docs\gate0\02_engine_benchmark.md`
  - `C:\Users\USER\projects\class-assignment\poc\engine\benchmark_results.json`
  - `C:\Users\USER\projects\class-assignment\docs\gate0\03_collect_sync_poc.md`
  - `C:\Users\USER\projects\class-assignment\poc\collect-sync\schema.mjs`
  - `C:\Users\USER\projects\class-assignment\poc\synthetic\validator.mjs`

## 3. 작업 범위 및 담당 파일 (이 경로 외 수정 금지)
- `C:\Users\USER\projects\class-assignment\docs\gate0\01_requirements_matrix.md`: 요구사항 확정/설계제안/교사 확정 반영/미확정·보류 목록 (v0.3 명세 + 2026-12-16 교사 답변 1~7 반영)
- `C:\Users\USER\projects\class-assignment\docs\gate0\04_tech_stack_decision.md`: 최종 기술 스택 제안(브라우저 바로 실행 + GitHub Pages 정적 배포 기준), 선택 근거(Stage 1 실측 수치 인용), 보안 설계 및 연결 실패 대안, 향후 확장성
- `C:\Users\USER\projects\class-assignment\docs\gate0\05_architecture_and_ux_spec.md`: 통합 데이터 스키마(Stage 1 `schema.mjs`와 완전 일치), 역할별 화면 흐름(담당자 준비 → 담임 분산 입력 → 수합 현황판/원클릭 편성 → 7단계 누적 막대그래프·현황판 → 직접 맞교환·미리보기 → 협의회 실시간 열람/전자칠판 → 최종 확정/교사용·게시용 엑셀 출력), 세로 7단계 슬라이더 UI 규격, 제약조건·목적함수 수식 명세, Gate 1 구현 모듈 구조 및 E2E 검증 계획
- `C:\Users\USER\projects\class-assignment\docs\gate0\06_teacher_questions.md`: 교사에게 확인받아야 할 남은 교육적 판단 사항 질문 목록 (쉬운 한국어, 이미 확정된 136명/브라우저 실행/추후 추가 규칙 등은 제외하고 진짜 Gate 1 전후 확인이 필요한 4~6개로 정선)
- `C:\Users\USER\projects\class-assignment\docs\reports\g0-architect.md`: 워커 결과 보고 MD

## 4. 핵심 요구사항
1. **실측 기반 일관성**: `04_tech_stack_decision.md`와 `05_architecture_and_ux_spec.md`는 추측이 아니라 반드시 `02_engine_benchmark.md`의 실제 측정치와 `03_collect_sync_poc.md`, `schema.mjs`, `validator.mjs`의 실제 필드명/상태값과 100% 일치해야 한다.
2. **핵심 제품 흐름 보존**:
   - 분산 입력 → 자동 통합·제출 완료 확인 → 원클릭 자동 편성 → 실시간 공동 열람·직접 맞교환 → 최종 확정.
   - 담임별 사전 입력·자동 수합이 Gate 1 핵심이며, 실시간 협의회 연결이 학교 방화벽으로 실패할 경우 전자칠판 모드는 **임시 대안**이며 요구사항 미충족 상태를 정직하게 표시한다는 원칙(명세 12절)을 명문화.
3. **비개발자 교사 친화성**:
   - `06_teacher_questions.md`는 중학교 교사가 1~2분 안에 답할 수 있는 쉬운 말과 선택지 형식으로 작성.
   - `05_architecture_and_ux_spec.md`의 UI 규격은 명세 5.2(세로형 7단계 슬라이더 + 우측 상시 설명, 팝업 지양 측면 패널, 색+기호+숫자+텍스트 병행, 키보드/터치 지원), 8.1(대표 차트 1개: 7단계 누적 막대그래프 + 핵심 지표 표), 9.1(직접 1:1 맞교환 + 영향 미리보기 + 필수 위반 차단 + 실행 취소)을 빠짐없이 구체화.
   - **[D-004 교사 추가 요청 — Gate 1 승격 반영]**: 수동 편집기에 **'듀엣(필수 동반 묶음)' 단위 이동 및 묶음 맞교환**(예: 1반 `[A+B]` ↔ 3반 `[C+D]`, 또는 정원 허용 시 `[A+B]` 단순 이동)을 Gate 1 핵심 기능으로 포함하고, 승격 사유를 `01_requirements_matrix.md`에도 기록한다. 미리보기 시 독립 검증기가 묶음 구성원 전체와 맞교환 상대 전체의 필수 분리·필수 동반·학급 고정·정원 위반을 연쇄 검사하여 충돌 학생·사유를 즉시 안내·차단하는 UI/검증 흐름을 `05_architecture_and_ux_spec.md`에 명세한다.
4. **확장 슬롯 명시**: 특수교육 대상자·쌍둥이·동명이인·정서 배려 등 교사가 "나중에 추가하자"고 한 항목은 Gate 1에서는 강제하지 않되, 스키마의 `optionalRules` 확장 구조로 미리 자리를 잡아 두도록 명세.

## 5. 완료 기준
- 4개 산출물(`01`, `04`, `05`, `06`) 및 `docs/reports/g0-architect.md` 작성 완료.
- `02`, `03` 및 `poc/` 코드와 필드명·수치·제약조건 불일치 0건.
