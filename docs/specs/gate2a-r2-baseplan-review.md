# Gate 2A 검수 명세 — R2: 기초 반편성 엑셀 가져오기·스키마·내보내기 독립 검수

## 1. 목적
W2(Opus 5.5)가 만든 기초 배정 가져오기·스키마 검사·교사용 내보내기를 **다른 모델의 눈으로** 검수한다. 보고서의 주장을 믿지 말고 직접 반례 파일을 만들어 확인한다.

## 2. 읽을 것
- `C:\Users\JWK\projects\class-assignment\AGENTS.md`
- `C:\Users\JWK\projects\class-assignment\docs\gate2a\00_design_dual_mode.md` (단일 기준 — 2절 원칙, 3절, 5.3·5.4절, [개정 1])
- `C:\Users\JWK\projects\class-assignment\docs\specs\gate2a-w2-baseplan-io.md`, `docs\gate2a\02_baseplan_import.md`, `docs\reports\g2a-w2-baseplan-io.md`
- 검수 대상: `app\src\core\importers\basePlan.mjs`, `tableParser.mjs`(추가분), `app\src\core\schema\schema.mjs`(G2A 추가분), `app\src\core\exporters\excel.mjs`·`app\src\core\projections\projections.mjs`(변경분 — `git -C C:\Users\JWK\projects\class-assignment diff`로 확인), `app\test\unit\base_plan_io.test.mjs`, `app\test\fixtures\basePlanFiles.mjs`

## 3. 범위
- **소스는 고치지 않는다(읽기 전용 검수).** 만들 수 있는 것: 반례·재현 스크립트 `app\test\review\r2_*.mjs`(`node`로 직접 실행), 보고서 `docs\reports\g2a-review-r2-baseplan.md`.
- `core/engine/**`, `core/validator/**`, `src/ui/**`는 검수 대상이 아니다(다른 워커가 작업 중).

## 4. 꼭 확인할 것
1. **잘못된 연결을 조용히 통과시키는가**(가장 중요): 동명이인(같은 반·다른 반, 한 명만 파일에 있음), 같은 학생 두 줄(같은 배정 반 / 다른 배정 반), 누락, 명단에 없는 줄, 반·번호는 맞는데 이름이 다름(글자 하나 차이, 공백·전각 문자), 성별 불일치, 현재 반과 배정 반 열이 뒤바뀐 파일, '반' 열 하나뿐, 배정 반 빈 칸, 제외(전출) 학생 줄, 학번이 숫자/문자로 섞임(앞자리 0), 엑셀이 숫자로 바꾼 반·번호(`1.0`), 머리글이 둘째·셋째 줄, 병합 칸 흔적(빈 머리글), 합계·평균 줄, 숨은 요약 시트, 빈 시트, 시트 이름과 표 제목의 반 이름이 다름, 반 이름 표기 섞임(`1반`/`2-1`/`1`), 10반 이상 정렬. 오류가 있는데 `ok:true`이거나 일부만 반영되는 경우를 찾는다.
2. **두 경로의 일관성**: 같은 자료를 "파일로 시작"과 "명단 먼저 → 결합"으로 넣었을 때 학생별 기초 배정이 같은지. 명단 먼저 경로에서 `rosterVersion`·학생 ID·기존 제출(`Collector`에 넣은 `HomeroomSubmission`)이 유지되는지(`Collector.fromWorkspace` 재구성 포함).
3. **원본 보존**: `baseAssignment` 변조(학생 반 한 명 바꿈, 학생 추가/삭제, 지문만 바꿈) 검출, 얼림, 작업 파일(`packWorkspace`/`unpackWorkspace`) 왕복. 담임 배포 파일·담임 제출·참여자 스냅샷·전자칠판·게시용 엑셀에 기초 배정안·석차가 새지 않는지.
4. **석차·성적**: 석차 → `lower_better`, 성적 → `higher_better`, 누락 표기('결시', 빈 칸, '-')를 0이나 꼴찌로 바꾸지 않는지, 동점 처리, 석차와 성적이 둘 다 있을 때 선택.
5. **내보내기 일치(시나리오 11)**: 무작위 편성안 여러 개에 대해 교사용 xlsx·csv를 다시 읽어 학생별 최종 반·기초 반·변경 표시가 전부 일치하는지, `변경 내역` 시트의 줄 수 = 바뀐 학생 수인지, 수식 주입 방지(`=`,`+`,`-`,`@`로 시작하는 이름·근거 문장), 게시용이 예전과 완전히 같은지(바이트 또는 셀 단위 비교).
6. **옛 자료 호환**: `assignmentMode`·`baseAssignment`·`repairSettings`가 없는 프로젝트·작업 파일이 지금과 같게 통과하는지. `repairSettings`의 `limitAcademic`(개정 1)과 필수 정원(기초 인원 ± 2)이 설계와 맞는지.
7. 문제 문장·기록에 석차·성적 값이 들어가지 않는지, 문장이 쉬운 한국어인지, 줄 위치(`ref`)가 실제 엑셀 줄 번호와 맞는지(머리글이 위에 여러 줄 있을 때 포함).
8. 성능: 300명·10시트 xlsx 읽기 시간.

## 5. 보고 (`docs\reports\g2a-review-r2-baseplan.md`)
- 결함마다: 심각도(치명/중요/경미), 재현 방법(스크립트 경로와 명령), 기대와 실제, 고칠 방향.
- 문제없던 항목도 무엇을 어떻게 돌렸는지 한 줄씩.
- 마지막 줄에 `판정: 통과` 또는 `판정: 수정 필요(치명 n, 중요 n, 경미 n)`.
- 커밋·푸시 금지. 합성 자료만. 실제 창을 띄우는 실행 금지.
