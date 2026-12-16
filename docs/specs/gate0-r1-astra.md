# Gate 0 독립 검수 명세 — R1: 기술·알고리즘·보안·일관성 독립 검증 (GPT-6.3 Astra Medium)

## 1. 목적
Gate 0 산출물 전체(`poc/synthetic/`, `poc/engine/`, `poc/collect-sync/`, `docs/gate0/01~06`)를 **구현자의 주장을 믿지 않고 직접 실행·대조**하여 결함, 허위/과장 수치, 명세 위반, 보안 허점, 문서-코드 불일치를 찾아낸다.

## 2. 참고 문서 및 검수 대상 (직접 읽고 명령 실행할 것)
- 기준:
  - `C:\Users\USER\projects\class-assignment\AGENTS.md`
  - `C:\Users\USER\projects\class-assignment\docs\ORCHESTRATION.md`
  - `C:\Users\USER\projects\class-assignment\docs\brief_v0.3.md`
- 검수 대상 코드 & 문서:
  - `C:\Users\USER\projects\class-assignment\poc\synthetic\*`
  - `C:\Users\USER\projects\class-assignment\poc\engine\*`
  - `C:\Users\USER\projects\class-assignment\poc\collect-sync\*`
  - `C:\Users\USER\projects\class-assignment\docs\gate0\01_requirements_matrix.md` ~ `06_teacher_questions.md`

## 3. 필수 직접 실행 점검 항목 ("보고는 증거가 아니다")
1. **테스트·벤치마크 재실행**:
   - `node C:\Users\USER\projects\class-assignment\poc\synthetic\validator.test.mjs`
   - `node --test C:\Users\USER\projects\class-assignment\poc\collect-sync\poc.test.mjs`
   - `node C:\Users\USER\projects\class-assignment\poc\engine\benchmark.mjs` (또는 기존 `benchmark_results.json`과 실제 재실행 결과 일치 여부 확인)
2. **알고리즘·수학적 엄밀성 점검**:
   - 필수 제약조건(1인 1배정, 정원, 필수 분리, 필수 동반, 고정)이 목적함수 벌점으로 몰래 완화되지 않았는지 코드 직접 확인.
   - `P - N` 순합만으로 최적화하는 실수가 없는지, 극단 등급(`+3`, `-3`)과 양/음 인원·`P`·`N`이 실제로 분리 제어되는지 코드 확인.
   - 성적 누락 학생을 0점 처리하지 않고 유효 인원 분모로 계산하는지 코드 확인.
   - `INFEASIBLE`과 `UNKNOWN`(시간 제한)을 실제로 구분하는지 확인.
   - 복수 편성안 생성 시 학급 번호 치환(동형 해)이 실제로 걸러지는지 확인.
3. **수합·동기화·개인정보 보안 점검**:
   - 타 학급 평가 덮어쓰기, 이전 `rosterVersion`, 오래된 `submissionVersion`, 상충 관계 자동 해소 금지, 재제출 시 기존 편성안 자동 변경 금지(stale 표시)가 실제로 구현·테스트되었는지 확인.
   - 협의회 프로토콜의 읽기 전용 강제, 비승인 차단, 이벤트 유실/역전/중복 복구, 세션 종료 정리가 실제로 검증되었는지 확인.
   - 전자칠판/게시용 출력에 민감 필드(`score`, `schoolLifeGrade`, `relations`, 사유 등)가 유출되지 않는지 확인.
   - 저장소/코드/테스트에 실제 학생 개인정보가 0건인지 확인.
4. **문서 간·문서-코드 일관성 점검**:
   - `02`, `03`의 수치가 실제 실행 결과와 일치하는지 확인.
   - `01`, `04`, `05`, `06` 간 기술 스택·스키마 필드명·상태값·제약 수식·Gate 1 범위가 모순 없는지 확인.
   - 교사 확정 사항(브라우저 바로 실행, 136명 남67/여69 기본 프로필, 추가 규칙 나중 확장, 기존 초안 없음)이 정확히 반영되었는지 확인.

## 4. 산출물 및 판정 기준
- 검수 보고서를 `C:\Users\USER\projects\class-assignment\docs\reports\g0-review-astra.md`에 작성한다. (검수 항목별 통과/실패 표 + 재현 명령 + 심각도별 결함 목록)
- **하나라도 실질적 결함(테스트 실패, 명세 위반, 허위/불일치 수치, 보안/제약 허점, 스키마 불일치)이 있으면 `passed: false`**로 제출하고 `issues[]`에 구체적 파일 경로와 수정 요구사항을 명시한다.
- 결함이 없으면 `passed: true`로 제출한다. (직접 코드나 문서를 수정하지 말고 검수 보고서만 작성한다.)
