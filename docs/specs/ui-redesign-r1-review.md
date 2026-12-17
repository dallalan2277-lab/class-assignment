# 작업 명세 R1 — UI/UX 전면 개선 독립 회귀·시각·접근성 검수

- **담당 워커**: `GPT-6.3 Astra Medium` (`codex / gpt-6.3-astra`, `reasoningEffort: medium`)
- **프로젝트 루트**: `C:\Users\JWK\projects\class-assignment`
- **참고 문서**:
  1. `C:\Users\JWK\projects\class-assignment\AGENTS.md`
  2. `C:\Users\JWK\projects\class-assignment\docs\DESIGN_SPEC_TOSS_UI.md`
  3. `C:\Users\JWK\projects\class-assignment\docs\reports\ui-redesign-w1-system.md`
  4. `C:\Users\JWK\projects\class-assignment\docs\reports\ui-redesign-w2-screens.md`
- **산출물 보고서**: `C:\Users\JWK\projects\class-assignment\docs\reports\ui-redesign-r1-review.md`

---

## 1. 검수 범위 (읽기 전용 검수 — 소스 코드 수정 금지)

- 소스를 고치지 않고 **독립 검수자**로서 결함·회귀·시각/접근성 문제를 찾는다.
- `git diff`로 `core/**`, `transport/**`, `ui/state/**`, `ui/tutorial/TourOverlay.jsx` 등 허용 범위 외 변경이 없는지 확인한다.
- 외부 요청 0건(웹폰트/CDN/외부 이미지 URL 부재), 학생 개인정보 0건, 커밋·푸시 미실행 상태를 확인한다.

## 2. 필수 실측 검증 항목 (직접 명령 실행 필수)

`C:\Users\JWK\projects\class-assignment\app`에서 아래를 모두 직접 실행하고 결과를 기록한다:
1. `npm.cmd test` — 단위 테스트 366/366 (WCAG AA J3b, I3, J1~J4 포함)
2. `node test/e2e/full_flow.spec.mjs` — 전체 자동 반편성 E2E (14개 시나리오)
3. `node test/e2e/repair_flow.spec.mjs` — 기존 반편성안 보정 E2E (8개 시나리오)
4. `node test/e2e/tutorial_repair.spec.mjs` — 보정 가이드·자유 살펴보기 E2E (7개 시나리오)
5. `node test/e2e/liveboard.spec.mjs` — 실시간 현황판 E2E (7개 시나리오)
6. **신규 UI/UX 인터랙션 및 반응형 실측 검사** (Chrome 헤드리스에서 임시 스크립트로 실행 후 파일 남기지 않기):
   - S0~S9, SLiveView에서 콘솔 오류 0건, 미처리 예외 0건, 외부 요청 0건, 가로 넘침(overflow) 0건 (1280px, 1440px, 1920px 및 SLiveView 390px)
   - S2: 017 값 말풍선 슬라이더 이동, 273 이전/다음 학생 전환, 250 미저장 저장 바 표시, 470 관계 삭제 후 되돌리기 복구
   - S4: 095 7단계 막대 호버/클릭·인원수↔비율 알약 전환, 175 비교 레일, 044 편차 설명 아코디언
   - S5: 255 학생 카드 드래그-앤-드롭으로 맞교환/이동 미리보기 진입(자동 확정 안 됨 확인!), 470 적용 직후 되돌리기 토스트 동작
   - `prefers-reduced-motion: reduce`에서 강제 애니메이션 없음 확인

## 3. 보고서 형식 (`docs/reports/ui-redesign-r1-review.md`)
- 각 항목을 **통과 / 실패 / 미확인 / 해당 없음**으로 명확히 기록.
- 발견한 결함은 **치명 / 중요 / 경미** 등급과 파일·줄 번호·재현 절차를 구체적으로 적는다.
- 최종 판정(`PASS` / `NEEDS_FIX`)을 명시한다.
