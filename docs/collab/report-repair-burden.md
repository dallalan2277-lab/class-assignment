# 기초 배정안 합계 부담 보정 작업 보고 (2026-12-19)

## 변경 파일
- `app/src/core`의 `validator/repairBurden.mjs`(신규), `validator/repairCheck.mjs`, `engine/repair/{model,highs,search,index}.mjs`, `schema/schema.mjs`
- `app/src/collab/{analysis,autoAssign,swapPreview,toInstance,backend}.mjs`, `app/firestore.rules`
- `app/src/ui`의 `sheet/{PlanOwner,PlanSidePanel}.jsx`, `styles/sheet.css`, `state/{teacherText,appStore}.mjs`, `components/{BaseDiagnosis,MetricsTable,RepairCriteriaPanel,RepairDashboard}.jsx`
- `app/test/unit/{repair_engine,base_plan_io,collab_instance,collab_review,collab_swap,tutorial}.test.mjs`, `app/test/rules/firestore_rules.test.mjs`, `docs/ORCHESTRATION.md` D-031

## 설정 화면과 판단
- ‘꼭 지킬 범위’에 인원·남녀 수·반 평균을 모았다. ‘더 고칠 것’에서 되도록 요청과 지도 부담을 고른다.
- 지도 부담 아래에 종합 허용 폭을 들여썼다. 기본 5점이며 3·5·7점을 고를 수 있고 저장된 다른 유효값도 표시한다.
- 맨 아래에 공통 추가 한도를 두고, 접힌 요약에 허용 폭과 한도를 표시한다. 자동은 136명 기준 6명이다.
- 두 합계 기준을 함께 넘으면 반당 한 건이다. 반별 목록은 한 줄로 묶고 맞교환 미리 보기에서는 종류별로 따로 대조한다.

## 검증과 남은 사항
- `app`에서 `npm.cmd test` 548개, `npm.cmd run test:rules` 23개 통과. 규칙 시험은 로컬 Java 21과 Firestore 에뮬레이터를 사용했다.
- Chrome 가상 자료로 320·360·1024·1366px에서 넘침이 없었고 키보드 선택, 직접 입력 범위, 비활성화를 확인했다. 저장은 모의 연결로 검사했다.
- 실제 서비스에 적용할 때는 새 설정을 허용하는 저장 규칙도 반영해야 한다. 배포·커밋·dist 빌드는 하지 않았다.
