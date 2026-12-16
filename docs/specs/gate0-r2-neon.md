# Gate 0 제2 독립 교차 검수 명세 — R2: 교사 관점·요구사항 완전성·UX·Gate 1 준비도 검수 (Gemini 4 Neon)

## 1. 목적
Astra 6.3 Medium의 1차 기술 검수(및 수정) 이후, **서로 다른 모델의 눈(Gemini 4 Neon)**으로 Gate 0 전체 산출물을 독립 교차 검수한다. 특히 비개발자 교사 실사용 흐름, 요구사항 누락 여부, UX 직관성, 학교 현장 보안/운영 현실성, Gate 1 착수 가능성을 집중 점검한다.

## 2. 참고 문서 및 검수 대상 (직접 읽고 확인할 것)
- 기준:
  - `C:\Users\USER\projects\class-assignment\AGENTS.md`
  - `C:\Users\USER\projects\class-assignment\docs\ORCHESTRATION.md`
  - `C:\Users\USER\projects\class-assignment\docs\brief_v0.3.md`
- 검수 대상:
  - `C:\Users\USER\projects\class-assignment\docs\gate0\01_requirements_matrix.md` ~ `06_teacher_questions.md`
  - `C:\Users\USER\projects\class-assignment\docs\reports\g0-review-astra.md`
  - `C:\Users\USER\projects\class-assignment\poc\synthetic\*`, `poc\engine\*`, `poc\collect-sync\*`

## 3. 중점 교차 검수 항목
1. **최상위 제품 흐름 완전성**:
   - "담임별 자기 반 입력 → 자동 통합·확인 → 원클릭 편성 → 학년 협의회 실시간 열람·직접 맞교환 → 최종 확정" 중 Gate 1에서 빠지거나 수작업으로 회귀할 위험이 있는 구간이 없는지 점검.
2. **교사 UX & 인지 부하 점검**:
   - 세로형 7단계 슬라이더 + 우측 상시 설명, 측면 패널 전환(매 학생 팝업 금지), 색맹/접근성(기호·숫자·텍스트 병행), 키보드/터치 조작이 `05_architecture_and_ux_spec.md`에 실제로 구현 가능한 수준으로 명세되었는지 확인.
   - 결과 화면이 복잡한 통계 차트 나열이 아니라 **대표 차트 1개(7단계 누적 막대그래프) + 핵심 지표 표**로 직관적인지 확인.
   - 직접 1:1 맞교환 미리보기 → 필수 위반 차단 → 균형 악화 경고(교사 선택 허용) → 실행 취소가 빠짐없이 반영되었는지 확인.
3. **학교 현장 보안·운영 현실성**:
   - GitHub Pages 정적 배포 시 학생 데이터가 절대 외부로 새지 않는지, WebRTC 시그널링/방화벽 한계가 솔직하게 기술되었는지, 실패 시 암호화 파일 일괄 수합 + 전자칠판 대안으로 끊김 없이 이어지는지 점검.
4. **교사 확인 질문지(`06_teacher_questions.md`) 품질**:
   - 비개발자 중학교 교사가 읽기 쉬운 한국어인지, 이미 답한 내용(136명/브라우저 실행/추후 확장 등)을 중복해서 묻지 않았는지 확인.
5. **실제 테스트 재확인**:
   - 최소 1회 핵심 테스트 명령(`validator.test.mjs`, `poc.test.mjs`)을 직접 실행해 1차 수정 이후 회귀가 없는지 확인.

## 4. 산출물 및 판정 기준
- 검수 보고서를 `C:\Users\USER\projects\class-assignment\docs\reports\g0-review-neon.md`에 작성한다.
- 실질적 결함이 있으면 `passed: false`와 함께 `issues[]`를 구체적으로 적고, Gate 1 진행에 무리가 없으면 `passed: true`로 제출한다. (직접 코드나 Gate 0 산출물을 수정하지 말고 검수 보고서만 작성한다.)
