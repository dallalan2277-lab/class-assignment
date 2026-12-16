# Gate 0 작업 명세 — W1: 합성 명단·독립 검증기·브라우저 최적화 엔진 벤치마크

## 1. 목적
`docs/brief_v0.3.md`의 7·12·13절과 교사 확정 사항(**설치 없이 브라우저 바로 실행**, **1학년 136명 남 67/여 69 기본 프로필 + 300명 스트레스**)을 충족하는 **합성 명단 생성기, 독립 검증기, 브라우저 실행 최적화 엔진 후보 벤치마크**를 실제로 구현·실행하여 실측 근거를 확보한다.

## 2. 참고 문서 (반드시 직접 읽을 것)
- `C:\Users\USER\projects\class-assignment\AGENTS.md`
- `C:\Users\USER\projects\class-assignment\docs\ORCHESTRATION.md`
- `C:\Users\USER\projects\class-assignment\docs\brief_v0.3.md` (특히 4, 5, 6, 7, 8, 12, 13절)

## 3. 작업 범위 및 담당 파일 (이 경로 외 수정 금지)
- `C:\Users\USER\projects\class-assignment\poc\synthetic\`
  - `generator.mjs`: 결정적(seeded) 합성 명단 생성기 + 테스트 시나리오 스위트
  - `validator.mjs`: 최적화 엔진과 완전히 분리된 **독립 검증기** + 동형 해(학급 순열) 판별기
  - `validator.test.mjs`: 독립 검증기 자체 단위 테스트(적대적·경계·불가능 케이스 검출 검증)
- `C:\Users\USER\projects\class-assignment\poc\engine\`
  - `package.json`: `"type": "module"` 및 필요한 브라우저 호환 솔버 패키지(예: `highs`) 설치 (**주의: Windows PowerShell에서는 `npm` 대신 `npm.cmd` 사용!**)
  - `baseline_zigzag.mjs`: 비교 베이스라인 (성적 지그재그 초기배치 + 제약 보존 반복 맞교환)
  - `solver_highs.mjs`: **HiGHS WASM MILP** 기반 브라우저 로컬 최적화 엔진 PoC (다중 후보 생성 + `INFEASIBLE` vs `UNKNOWN` 진단 포함)
  - `solver_lns.mjs`: 순수 JS 제약-보존 LNS / Simulated Annealing 후보 (HiGHS 대비 속도·품질·불가능 판별 비교)
  - `benchmark.mjs`: 전 시나리오 × 전 엔진 실제 벤치마크 실행 스크립트 (JSON 결과 저장 + 마크다운 표 출력)
  - `benchmark_results.json`: 실제 실행 결과 JSON
- `C:\Users\USER\projects\class-assignment\docs\gate0\02_engine_benchmark.md`: Gate 0 산출물 #2 (쉬운 한국어 + 실측 표 + 브라우저 Web Worker 패키징 분석 + CP-SAT 비교)
- `C:\Users\USER\projects\class-assignment\docs\reports\g0-engine.md`: 워커 결과 보고 MD

## 4. 핵심 요구사항 (반드시 코드와 테스트로 증명)
1. **합성 명단 시나리오 (절대 실제 학생 정보 금지)**:
   - `g1_136_5class`: 1학년 136명 (남 67, 여 69), 현재 5반 → 다음 5반 (27~28명/반), 현실적 7단계 종합 등급(-3~+3), 과목 원점수(일부 전입/미응시 누락 포함), 필수 분리/필수 동반/고정/권장 분리/권장 동반 포함.
   - `g1_136_6class`: 1학년 136명 (남 67, 여 69), 현재 5반 → 다음 6반 (22~23명/반).
   - `stress_300_10class`: 300명 (남 150, 여 150), 10개 반 (30명/반), 다수 필수/권장 관계 포함.
   - `edge_zero_and_sparse`: 전원 등급 0 케이스 + `+3`/`-3` 인원이 반 수보다 적은 케이스 + A-B, B-C 분리(A-C 미지정) vs 전체 분리 그룹(clique) 구분 케이스 + 동명이인/석차·원점수 방향 구분 케이스.
   - `adversarial_pn_trap`: 양·음 순합 `P - N`은 같지만 극단(`+3`/`-3`)이 한 반에 몰린 배정을 독립 검증기가 정확히 잡아내는지 확인하는 테스트.
   - `infeasible_cases`: (a) 필수 분리 + 필수 동반 충돌, (b) 학급 고정 충돌, (c) 반 수 초과 전체 분리 그룹, (d) 정원 합계 불일치.
2. **최적화 모델 (명세 7절 엄수)**:
   - 이진변수 `x[i, c]`.
   - **필수 제약(Hard)**: 1인 1학급, 학급 정원 범위, 필수 분리, 필수 동반, 학급 고정, (선택 시) 성비 범위. **절대 목적함수 벌점으로 완화하지 않음.**
   - **사전 점검(Pre-flight)**: 명백한 충돌(고정 충돌, 동반 그룹 내 분리, 반 수 초과 분리 그룹, 정원 불일치)을 솔버 호출 전에 원인 목록과 함께 즉시 진단.
   - **상태 구분**: `OPTIMAL` / `FEASIBLE` / `INFEASIBLE` / `UNKNOWN`(시간 제한 내 미발견) 명확 구분.
   - **7단계 종합 특성 균형**: **`P - N` 순합 단독 최적화 금지.** 반별 양의 학생 수(`g > 0`), 음의 학생 수(`g < 0`), 양의 합계 `P = sum(max(g,0))`, 음의 강도 합계 `N = sum(max(-g,0))`, 그리고 각 등급별(`-3, -2, -1, +1, +2, +3`, 특히 극단 `-3`, `+3`) 편차를 명시적으로 모델링.
   - **성적 균형**: 성적 누락 학생은 0점 처리 금지! 유효 성적 학생 수(분모)와 반별 유효 성적 구간(상·중·하) 분포 + 누락 인원 반별 분포를 함께 균형화.
   - **복수 비동형 후보 (3~5안)**: 학급 번호만 치환된 동일 해(isomorphic assignment)를 제거하고 의미 있게 다른 유효 편성안 3개 이상 생성 테스트.
   - **성능 측정**: 최초 유효해 도달 시간, 최종 후보 생성 시간, 독립 검증 시간, HiGHS WASM 번들 크기를 분리 측정. (300명 5초 목표 대비 현실적 시간 제한과 품질 차이를 정직하게 보고.)
3. **CP-SAT 비교**:
   - Python OR-Tools CP-SAT가 로컬 설치형(브라우저 단독 실행 불가)인 한계와 모델링/속도 특성을 HiGHS WASM(100% 브라우저 Web Worker 로컬 실행) 및 JS LNS와 객관적으로 비교. (로컬 Python에 `ortools`가 없으면 억지로 설치 실패하지 말고 패키징·브라우저 실행 불가 사유와 함께 정직하게 명시.)

## 5. 완료 기준
- `node poc/synthetic/validator.test.mjs` 전 항목 통과.
- `node poc/engine/benchmark.mjs` 실제 실행 완료 및 `poc/engine/benchmark_results.json` 저장.
- 모든 유효 편성안이 **독립 검증기(`validator.mjs`) 100% 통과**, 모든 불가능 케이스가 `INFEASIBLE` + 원인으로 정확히 진단됨.
- `docs/gate0/02_engine_benchmark.md`와 `docs/reports/g0-engine.md` 작성 완료.
