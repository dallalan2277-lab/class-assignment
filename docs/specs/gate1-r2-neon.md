# Gate 1 제2 독립 교차 검수 명세 — R2: 교사 실사용 UX · 튜토리얼 · 접근성 · 최종 품질 검수 (Gemini 4 Neon High)

## 1. 목적
Astra 6.3 Medium의 1차 기술 검수(및 수정) 이후, **비개발자 중학교 교사가 실제 브라우저에서 처음 열어 쓰는 관점**으로 `app/` 전체(UI/UX, 스포트라이트 튜토리얼, 세로 7단계 슬라이더, 7단계 누적 막대그래프, 듀엣 맞교환, 편차 설명 카드, 전자칠판, 보안 안내)를 독립 교차 검수한다.

## 2. 참고 문서 및 검수 대상
- 기준:
  - `C:\Users\USER\projects\class-assignment\AGENTS.md`
  - `C:\Users\USER\projects\class-assignment\docs\ORCHESTRATION.md`
  - `C:\Users\USER\projects\class-assignment\docs\brief_v0.3.md`
  - `C:\Users\USER\projects\class-assignment\docs\gate0\05_architecture_and_ux_spec.md`
- 검수 대상:
  - `C:\Users\USER\projects\class-assignment\app\` 전체 및 `docs/reports/g1-review-astra.md`, `g1-integrate-e2e.md`

## 3. 중점 교차 검수 항목 (실제 실행 + 코드·UI 점검)
1. **테스트 재확인**: `node --test app/test/unit/*.test.mjs` 및 `node app/test/e2e/full_flow.spec.mjs` 직접 실행하여 회귀 없음 확인.
2. **스포트라이트 튜토리얼 모드(D-007) 실사용 품질**:
   - 처음 쓰는 교사가 막막하지 않게 특정 부분만 밝게 하이라이트되면서 클릭 유도 + 별도 기능·순서 설명이 자연스럽게 이어지는지 확인.
   - 담당자 트랙 / 담임 트랙 모두 가상 학생 데이터로 안전하게 체험되고 종료 시 원래 작업으로 깨끗이 돌아오는지 확인.
   - 전문 용어(예: `snapshotId`, `INFEASIBLE`, `isStale` 등 개발자 용어)가 교사 화면이나 튜토리얼 문구에 그대로 노출되지 않고 쉬운 한국어로 바뀌었는지 점검!
3. **핵심 교사 UX 5대 점검**:
   - 세로 7단계 슬라이더: 위 +3 / 아래 -3, 오른쪽 7줄 설명 상시 표시, 색+기호+숫자+글자 병행, 키보드/터치 조작, 미검토 0과 확인 0 구분.
   - 결과 현황판: 복잡한 차트 남발 없이 **대표 차트 1개(7단계 누적 가로 막대) + 핵심 지표 표 + 접힌 편차 설명 카드**로 깔끔한지.
   - 수동 편집기: 1:1 맞교환 + 🔗 듀엣 묶음 이동/맞교환 시 충돌 학생·조건 안내가 한눈에 이해되는지.
   - 협의회 & 전자칠판: 다른 기기 연결 미시험/실패 시 임시 대안 배너가 정직하게 표시되는지, 전자칠판에 민감정보가 없는지.
   - 명단·성적 가져오기 & 엑셀 출력: 비개발자 교사가 따라 하기 쉬운 흐름인지.

## 4. 산출물 및 판정 기준
- 검수 보고서: `C:\Users\USER\projects\class-assignment\docs\reports\g1-review-neon.md`
- 실질적 결함(테스트 실패, 개발자 용어 노출, 튜토리얼/슬라이더/듀엣/보안 결함)이 있으면 `passed: false`와 `issues[]` 제출, Gate 1 인도 기준 충족 시 `passed: true`. (직접 앱 소스를 수정하지 말고 검수 보고서만 작성한다.)
