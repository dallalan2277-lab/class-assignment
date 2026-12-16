# Gate 1 독립 검수 명세 — R1: 기술·보안·알고리즘·실제 브라우저 E2E 독립 검증 (GPT-6.3 Astra Medium)

## 1. 목적
Gate 1에서 완성된 실제 브라우저 앱(`app/`)과 정적 빌드(`app/dist/`)를 **구현자의 보고를 믿지 않고 직접 실행·검증**하여 결함, 보안·개인정보 누출, 제약 위반, 브라우저 버그, 튜토리얼 클릭 차단 버그, 문서-구현 불일치를 찾아낸다.

## 2. 참고 문서 및 검수 대상
- 기준:
  - `C:\Users\USER\projects\class-assignment\AGENTS.md`
  - `C:\Users\USER\projects\class-assignment\docs\ORCHESTRATION.md`
  - `C:\Users\USER\projects\class-assignment\docs\gate0\05_architecture_and_ux_spec.md`
- 검수 대상:
  - `C:\Users\USER\projects\class-assignment\app\` 전체 소스 및 `app/dist/`
  - `C:\Users\USER\projects\class-assignment\docs\reports\g1-*.md`

## 3. 필수 직접 실행 점검 항목 ("보고는 증거가 아니다")
1. **단위 테스트·빌드·브라우저 E2E 직접 재실행**:
   - `node --test C:\Users\USER\projects\class-assignment\app\test\unit\*.test.mjs`
   - `cd C:\Users\USER\projects\class-assignment\app; npm.cmd run build`
   - `node C:\Users\USER\projects\class-assignment\app\test\e2e\full_flow.spec.mjs`
2. **핵심 불변 규칙 코드 & 실행 검증**:
   - `core/validator`와 `core/explain`이 `core/engine`을 import하지 않는지 확인.
   - 필수 제약조건(필수 분리·필수 동반·고정·정원)이 절대 완화되지 않고, 수동/듀엣 맞교환에서 필수 위반 시 확정 버튼이 실제로 차단되는지 확인.
   - `P - N` 순합 단독 최적화 금지, `academicSettings.enabled=false` 성적 미사용 모드, `excluded=true` 3곳 제외가 실제 UI·엔진·검증기에서 일관 작동하는지 확인.
   - D-005 근거 기반 편차 설명 카드가 추측 문장 없이 `evidence` 기반으로만 생성되고, 참여자·전자칠판·엑셀로 절대 나가지 않는지 확인.
3. **보안·개인정보·정적 배포 점검**:
   - `app/dist/` 안에 외부 CDN 요청, 학생 데이터, 취약한 `xlsx@0.18.5`가 없는지 확인.
   - 전자칠판(S8)·게시용 엑셀(S9)에 점수·등급·관계·사유·편차 카드가 0건인지 확인.
   - 반별 비밀번호 일괄 수합에서 비밀번호가 `localStorage`/`sessionStorage`/작업파일에 저장되지 않는지 확인.
4. **스포트라이트 튜토리얼(D-007) 기술 검증**:
   - 튜토리얼 오버레이가 하이라이트된 실제 대상 요소의 클릭/조작을 막지 않는지, 모든 단계의 `[data-tour]` 대상이 실제 DOM에 존재하는지, 튜토리얼 종료 시 기존 작업 데이터가 손상 없이 100% 복구되는지 확인.

## 4. 산출물 및 판정 기준
- 검수 보고서: `C:\Users\USER\projects\class-assignment\docs\reports\g1-review-astra.md`
- 실질적 결함이 하나라도 있으면 `passed: false`와 함께 `issues[]`에 파일 경로·재현 방법·수정 요구를 명시한다. 결함이 없으면 `passed: true`. (직접 앱 소스를 수정하지 말고 검수 보고서만 작성한다.)
