# G2A W2 결과 보고 — 기초 반편성 엑셀 가져오기 · 스키마 · 내보내기

- 작성: W2 워커(Claude), 2026-12-16 / 브랜치 `feat/repair-mode` / 커밋·푸시 안 함 / 합성 자료만 / 외부 요청 0건
- 기준: `docs/gate2a/00_design_dual_mode.md` §3·§5.3·§5.4·§6(시나리오 9·11), 명세 `docs/specs/gate2a-w2-baseplan-io.md`

## 1. 바꾼 파일

| 파일 | 내용 |
|---|---|
| `app/src/core/importers/basePlan.mjs` (새) | `parseBasePlan`(두 양식 자동 판별·머리글 동의어·제목 줄·'반' 열 추측 금지·반 이름 정리/자연 정렬·파일 안 중복 검사), `buildProjectFromBasePlan`, `matchBasePlanToProject`(학번 → 반·번호 → 이름만), `applyBasePlan`, `makeBaseAssignment`, 문제 코드 표 `BASE_PLAN_ISSUES` |
| `app/src/core/importers/tableParser.mjs` | `readWorkbookTables` 추가(엑셀 시트 전부 / 글·배열은 시트 하나 / `{sheets}` 객체). 기존 함수는 그대로 |
| `app/src/core/schema/schema.mjs` | `ASSIGNMENT_MODES`, `assignmentModeOf`, `defaultRepairSettings`, `REPAIR_TOLERANCE_VALUES`, `baseAssignmentHash`, `fileNameOnly`, `validateBaseAssignment`; `validateProject`가 `assignmentMode`·`baseAssignment`·`repairSettings`를 "있으면 검사" |
| `app/src/core/projections/projections.mjs` | `teacherExcelRows`에 `baseClassId`·`changed`(기초 배정안이 있을 때만), `changeListRows`, `baseAssignmentOf`(지문 확인), 누출 검사: `BASE_PLAN_KEYS`를 참여자·전자칠판·게시용 금지 항목에 추가, `teacherChangeList` 검사 기준 추가 |
| `app/src/core/exporters/excel.mjs` | 열 `기초 배정 반`·`변경`, xlsx 둘째 시트 `변경 내역`, `exportChangeList`(CSV·xlsx 별도 파일), 새 열·시트에도 누출 검사·수식 주입 방지 |
| `app/test/fixtures/basePlanFiles.mjs` (새) | 136명 5반 합성 생성기: (가)·(나) 양식, CSV·xlsx, 머리글 변형, 문제 심기 9종 |
| `app/test/unit/base_plan_io.test.mjs` (새) | 45건(A 읽기 13, B 파일로 시작 4, C 시나리오 9 13, D 스키마 6, E 왕복·누출 3, F 시나리오 11 6) |
| `docs/gate2a/02_baseplan_import.md` (새) | 지원 양식·열 이름·문제 코드 표(쉬운 한국어) |

`collector.mjs`는 고치지 않았습니다(작업 파일 왕복에서 새 필드가 그대로 남고, 배포 파일은 허용 항목만 골라 만들어서 새지 않음 — 시험 E1·E3로 확인).

## 2. 검증 (작업 폴더 `app`)

```
node --test test/unit/base_plan_io.test.mjs
ℹ tests 45 / ℹ pass 45 / ℹ fail 0

node --test "test/unit/*.test.mjs"
ℹ tests 278 / ℹ pass 278 / ℹ fail 0     (기존 216 + W2 45 + W1 repair_engine 17)

npm.cmd run build
✓ built in 267ms   (종료 코드 0)
```

## 3. 설계와 달라진 점(이유)

1. `applyBasePlan`은 새 project 를 돌려주고, 반영할 수 없으면 던집니다(`code`: `BASE_PLAN_NOT_OK`·`ROSTER_CHANGED`·`FIXED_CLASS_UNKNOWN`·`PROJECT_INVALID`, `issues`/`errors` 붙임). 계약 문구 "새 project 를 돌려준다"를 지키면서 부분 반영을 막으려고.
2. 계약보다 늘린 것(기존 항목은 그대로): `buildProjectFromBasePlan` 옵션 `rubricVersion·sourceLabel·importedAt·sizeTolerance·idFactory`; `parseBasePlan` 결과 `targetClasses·measures`; `matchBasePlanToProject` 결과 `projectId·rosterVersion`, `targetClasses[].key·classId`.
3. 파일로 시작할 때 학생 ID 는 파일 줄 순서가 아니라 **현재 반·번호 순**으로 붙입니다(roster.mjs 는 줄 순서). (가)·(나) 양식이 달라도 같은 학생이 같은 ID·같은 지문을 갖게 하려고(시험 B3).
4. 문제 수준 값은 설계대로 `severity: 'error'|'warn'|'info'`입니다(roster·scores 는 `level`·`'warning'`).
5. 명단 먼저 경로에서 파일에 석차/성적이 있으면 기존 `academicSettings`·성적을 석차(성적)로 바꿉니다. 바꾸지 않으려면 `measure: 'none'`.
6. (나) 양식에서 머리글이 '반' 하나뿐이면 현재 반으로 봅니다(배정 반은 시트에서 얻으므로 추측이 아님). (가) 양식에서는 설계대로 멈춥니다.
7. `2-3`·`2학년 3반`·`3반`은 같은 반(열쇠 `3`)으로 묶습니다. 학년 부분은 열쇠에서 뺍니다.

## 4. 남은 문제·총괄 확인 필요

- W3(화면): `parseBasePlan`에 SheetJS 넘기기, 애매할 때 양식(`layout`)·열(`mapping`) 고르는 화면, 문제 목록 표시(`ref.sheet/row`), `compareToBase` 결과로 학생별 근거 문장을 만들어 `changeRows`로 넘기기.
- 다시 가져올 때 예전 학급 고정(`fixedAssignments`)이 새 반 ID(N1..)에 없으면 반영을 막습니다(`FIXED_CLASS_UNKNOWN`). 교사가 학급 고정을 다시 정해야 합니다.
- 교사용 엑셀의 승인 항목 `score` 열은 석차 자료면 석차 값이 들어가고 머리글은 '성적'입니다(기존 동작, 바꾸지 않음).
- 석차 동점 경고 기준(10% 넘게 겹침)은 임시값입니다.
