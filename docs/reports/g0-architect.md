# 작업 보고 — g0-architect (Gate 0 Stage 2: 통합 설계)

- 작성: 2026-12-16, Claude Opus 5.5 High
- 명세: `docs/specs/gate0-w3-architect.md`
- 상태: **완료(done)**. 단, 아래 "미검증" 항목은 설계만 있고 실행하지 않았다.

## 1. 만든 문서

| 파일 | 내용 |
|---|---|
| `docs/gate0/05_architecture_and_ux_spec.md` | **이름·상태값·수식의 기준 문서.** 전체 구조, 통합 스키마(수합 스키마 ↔ 엔진 입력 어댑터 대응표), 상태값 전체 목록, 필수 조건 H1~H6·목적함수·기본 가중치, 화면 S1~S9, 세로 7단계 슬라이더 규격, 대표 차트, D-004 묶음 이동·교환 검증 흐름, Gate 1 모듈 구조, E2E E1~E6 + 추가 시험(묶음 ①~⑩) |
| `docs/gate0/04_tech_stack_decision.md` | 스택 결정(정적 SPA + Web Worker, JS 담금질 주력 + HiGHS 보조 + 사전 점검 + 독립 검증기, `.classpack` 파일 수합, 전자칠판 + WebRTC 현장 시험 후), 실측 근거, 보안 13항목, 장애 대안, 확장성, Gate 1 첫 주 측정 목록 |
| `docs/gate0/01_requirements_matrix.md` | 요구사항 85개를 확정 / 교사 확정 / 채택(실측·설계) / 검증 대기 / 교사 확인 / 보류로 분류, 교사 답변 1~7 반영표, **D-004 승격 사유**, brief §14 핵심 원칙 11개 ↔ 설계 위치(충돌 0건), 임시 기본값 15개 |
| `docs/gate0/06_teacher_questions.md` | 선생님께 여쭐 6가지(균형 순서, 성적 기준, 참여 교사 화면 공개 범위, 성비 필수 여부, 파일 전달·비밀번호, 학교 현장 연결 시험·외부 서버) — 보기 + 지금 임시값 |

표기 규칙: 05는 `[PoC]`(Stage 1 코드에 있음) / `[G1 추가]`(새 제안) / `[미검증]` / `[교사 확인]`을 붙여 "Stage 1과의 불일치"와 "새 설계"를 구분했다.

## 2. 직접 다시 실행해 확인한 것 (보고서 숫자를 그대로 믿지 않음)

| 명령 / 대상 | 결과 |
|---|---|
| `node poc/synthetic/validator.test.mjs` | 14 tests, 14 pass, 0 fail, EXIT 0 |
| `node --test poc/collect-sync/poc.test.mjs` | 53 pass, 0 fail (약 24.5초) |
| `poc/engine/benchmark_results.json` 읽기 | `checks 422 / passed 422 / failed []`, `totalBenchmarkSec 548.2` |
| 04·05·01의 소수점·천 단위 숫자 전체를 02·03·JSON에서 검색 | 출처 없는 숫자 0개 (남은 것은 절 번호 `2.12`·`2.13`·`10.1`·`10.2`뿐) |
| 05의 이름(상태값, 거부·진단 코드, 함수 이름)을 코드에서 grep | 처음 초안의 틀린 이름 3곳(HiGHS 진단 키, `HostSession.status`, 참여자 상태)을 코드에 맞게 고침 |

**다시 실행하지 않은 것:** `poc/engine/benchmark.mjs`(전체 약 9분, 결과 JSON 덮어씀), `poc/collect-sync/bench.mjs`. 이 두 벤치마크 숫자는 02·03 문서와 JSON 값을 인용했다.

## 3. Stage 1 사이의 차이 (고치지 않고 기록만 — 05 §2.14)

D1 관계 표현(소문자 7종 vs 대문자 4종) · D2 `reviewed`/`gradeReviewed` · D3 고정 배정 키 이름 · D4 정원 표현 · D5 성적(`score` 하나 vs 과목별 `scores`, 집계 평균 계산 차이) · D6 `excluded`·`genderRule`·`balance`가 수합 쪽에 없음 · **D7 협의회 교환 검사 `checkMustConstraints`가 정원·필수 성비를 안 봄 → Gate 1은 독립 검증기 `validateHard`로 판정** · D8 평가 없는 학생을 0으로 셈 · D9 합성 자료 생성기 2개 · D10 `NOT_READY` 두 뜻 · D11 `optionalRules`(명세) vs `optionalRuleSlots`(코드).

모두 Gate 1 어댑터(05 §2.8)와 `[G1 추가]` 필드로 맞추도록 설계했다. `poc/`·`02`·`03`은 수정하지 않았다.

## 4. 미검증 (설계만 있음)

1. **D-004 묶음 이동·교환**: PoC 교환은 1:1만이다. 묶음 정의(필수 동반·동반 그룹의 연결 묶음), 미리보기 검사, 설명 문장, 되돌리기는 05 §7에 설계만 있다.
2. 어댑터와 `[G1 추가]` 필드(`scores`, `excluded`, `genderRule`, `targetClassSettings.classes`, `participantStatsLevel`, `PlanGeneration`, `ChangeLogEntry`, `ProjectWorkspace` 등)는 새 코드다.
3. Preact·Vite·SheetJS·Playwright 선택은 제안이다. Gate 0에서 시험하지 않았다. SheetJS는 npm 0.18.5에 알려진 취약점이 있어 0.20.2 이상을 직접 받아 넣는 것으로 적었다. Gate 1 시작 때 다시 확인해야 한다.
4. 브라우저·학교 PC 속도, WebRTC 연결은 측정하지 않았다(02 §6-4, 03 §8·§12).

## 5. 열린 질문

`06`의 6가지(질문마다 보기 하나만 고르면 되게 줄임). 02 §10의 "후보 다양성"·"기다릴 시간"과 03 §13의 나머지 후보(전자칠판 이름, 교사용 엑셀, 관계 메모, 번호 규칙, 보존 기간)는 06에 올리지 않고 01 §5와 06 끝 표에 임시값으로 적었다. 답이 없어도 임시값으로 Gate 1을 시작할 수 있다. 가장 먼저 필요한 것은 **질문 6(학교 현장 연결 시험 허락)**이다. "각 선생님 기기에서 실시간 열람"을 이룰 수 있는지가 여기에 달렸다.

## 6. 지킨 규칙

- 합성 자료만 사용, 실제 학생 정보 없음. `git commit`·`git push` 실행 안 함. 다른 워커에게 재위임하지 않음.
- 수정한 파일: 위 문서 4개와 이 보고서뿐이다. (같은 시간대에 `docs/ORCHESTRATION.md`도 바뀌었지만 이 워커가 고친 것이 아니다 — 총괄 문서.)
