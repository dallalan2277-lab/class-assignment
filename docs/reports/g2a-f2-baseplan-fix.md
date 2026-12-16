# Gate 2A F2 — 기초 배정 가져오기·스키마 결함 고친 결과

2026-12-16 · feat/repair-mode · 명세 `docs/specs/gate2a-f2-baseplan-fix.md` · 검수 보고 `docs/reports/g2a-review-r2-baseplan.md`

원칙대로 고쳤다. 의심스러우면 멈추고 교사에게 묻는다. 조용히 한쪽을 고르지 않는다. 기존 함수 서명, 반환 모양, 이미 있던 문제 코드는 그대로 두었다. 인자는 선택 인자만 더했고, 반환값에는 항목만 더했다.

## 바꾼 파일
- `app/src/core/importers/basePlan.mjs`: 결함 A·B·C·D·E·F
- `app/src/core/importers/tableParser.mjs`: 결함 E(엑셀 숫자 칸의 실제 값)
- `app/src/core/schema/schema.mjs`: 결함 G·H·I
- `app/test/unit/base_plan_io.test.mjs`: 회귀 시험 17개 추가(묶음 `F2 회귀`)
- `app/test/fixtures/basePlanFiles.mjs`: `sheetsToXlsx`의 시트마다 `edit(ws, XLSX)`를 선택으로 받는다(표시 형식 시험용)
- `docs/gate2a/02_baseplan_import.md`: 새 코드·인자·규칙 반영(정원 문장도 [개정 1]에 맞게 고침)

## 결함별 고친 방법
| 표시 | 고친 방법 |
|---|---|
| A1·A2 (치명) | `matchBasePlanToProject`에서 학번으로 찾은 뒤에도 그 줄의 현재 반·번호를 명단과 대조한다. 다르면 연결하지 않고 `ID_SEAT_MISMATCH`를 낸다. `fields`에 다른 칸을 담고, 문장에는 시트·줄과 파일/명단의 반·번호를 쓴다. 성별까지 다르면 `fields`에 함께 넣는다. 이름이 다르면 예전처럼 `STUDENT_NO_NAME_MISMATCH`를 내고, 반·번호도 다르면 `fields`를 붙인다. 반·번호나 이름으로 찾았는데 그 줄의 학번이 명단과 다를 때도 막는다. 앞자리 0만 다르면 같은 학번으로 본다(r2 `mixed` 확인 유지). 파일로 시작하는 경로는 `checkFileDuplicates`에서 막는다. 학번이 같은데 반·번호·이름·성별이 다르거나, 반·번호·이름이 같은데 학번이 다르면 `ID_SEAT_MISMATCH`를 낸다. 모두 같은 두 줄은 예전처럼 `DUPLICATE_ROW_*`다. |
| C (치명) | `analyzeSheet`가 표 위 제목과 시트 이름에서 반 이름을 모두 읽는다. (나) 양식에서 둘이 다르면 `SHEET_TITLE_CLASS_MISMATCH`로 멈춘다. 이때 `sheetLabel`·`titleLabel`과 제목 행 번호를 함께 준다. 선택 인자 `classLabelFrom: 'sheet'\|'title'`을 주면 그쪽을 따른다. 둘이 같거나 한쪽만 있으면 예전과 같다. (가) 한 시트 양식에서는 이 반 이름을 쓰지 않으므로 검사하지 않는다. |
| B (중요) | 기초 배정 반 후보 열을 모두 모은다. 동의어 열과, 학년이 큰 쪽의 `N학년 반` 열이 후보다. 후보가 둘 이상이고 어느 줄에서든 반 열쇠가 다르면 `TARGET_CLASS_COLUMN_DUPLICATE`로 막는다(`columns`·`headers`·`rows`). 값이 전부 같으면 통과한다. `mapping`에 `targetClass`가 있으면 검사하지 않는다. |
| D (중요) | 학생 표가 아닌 시트가 반 이름(시트 이름이나 제목)과 학생처럼 보이는 줄을 함께 가지면 `SHEET_HEADER_UNREADABLE`로 멈춘다. 학생처럼 보이는 줄은 한 줄에 성별 칸과 이름처럼 보이는 글 칸이 있는 줄이다. 요약·빈 시트는 예전처럼 `SHEET_SKIPPED` 안내만 낸다. 선택 인자 `skipSheets: [시트 이름]`으로 교사가 시트를 뺄 수 있다. 이때 `SHEET_SKIPPED`에 `byTeacher: true`가 붙는다. |
| E (중요) | `readWorkbookTables`가 엑셀 시트마다 `values`를 준다. `values`는 숫자 칸의 실제 값이고 `rows`와 위치가 같다. 현재 반·번호·배정 반은 이 실제 값으로 읽는다. 글 `1.0`·`3.00`도 정수로 본다(`integerLikeText`). 학번은 표시된 글 그대로 둔다(앞자리 0 보존). `2-1` 같은 반 이름도 그대로다. 실제 값 1.5가 화면에 2로 보이면 반올림하지 않고 `INVALID_NUMBER`다. |
| G (중요) | `validateProject`와 `validateBaseAssignment`는 `classIds`가 배열일 때만 쓴다. `fixedAssignments`가 배열이 아니면 오류를 낸다. 어느 경우에도 예외를 던지지 않는다. |
| I (중요) | `assignmentMode:'repair'`이고 기초 배정안 자체에 오류가 없으면 반마다 기초 인원을 다시 센다. `minSize = max(0, n−2)`, `maxSize = n+2`가 아니면 `BASE_CAPACITY_MISMATCH`를 낸다. `classes`가 없어도 같은 코드를 낸다. `sizeTolerance`는 이 검사와 관계없다. 원본이 변조되거나 학생이 빠진 경우에는 그 오류만 알린다(기존 D3·D4 시험 그대로). 전체 자동 방식과 옛 자료는 검사하지 않는다. |
| F (경미) | 읽을 때 두 열의 누락 위치를 `measures.missingRefs`에 모두 담는다. 읽기 단계 경고는 예전처럼 자동 선택(석차) 기준이다. `buildProjectFromBasePlan`과 `matchBasePlanToProject`는 `measure`로 정한 열을 기준으로 경고와 줄 위치를 다시 낸다. `none`이면 누락 경고를 내지 않는다. |
| H (경미) | 새 함수 `isIsoDateTime`으로 확인한다. 날짜와 시각, `Z`나 `±hh:mm`이 있어야 한다. 실제로 있는 날짜와 0~23시만 받는다. 날짜만 있는 글, `어제`, `2026-02-30…`은 `SCHEMA_INVALID`다. |

## 화면 워커에게 전달할 것
**새 문제 코드**
- `ID_SEAT_MISMATCH`(오류): `fields`, `studentId`, 필요하면 `seatStudentId`를 준다. 파일 경로에서는 `refs`를 준다.
- `SHEET_TITLE_CLASS_MISMATCH`(오류): `sheetLabel`, `titleLabel`, `ref.row`(제목 행)를 준다.
- `TARGET_CLASS_COLUMN_DUPLICATE`(오류): `columns`, `headers`, `rows`를 준다.
- `SHEET_HEADER_UNREADABLE`(오류)
- `BASE_CAPACITY_MISMATCH`(`validateProject` 오류, `path`는 `targetClassSettings.classes[i]`)

새 코드 문장 앞에는 위치(`'시트' N행: `)가 붙어 있다. 코드별 기본 문장은 `BASE_PLAN_ISSUES`에 있다.

**새 선택 인자**: `parseBasePlan(input, { …, classLabelFrom: 'sheet'|'title'|null, skipSheets: string[] })`, `sheetRowsFromWorkbook(…, { withValues })`

**반환에 더한 항목**: `parsed.measures.missingRefs`, 엑셀 시트의 `values`, `SHEET_SKIPPED.byTeacher`, `STUDENT_NO_NAME_MISMATCH.fields`. 새로 공개한 함수는 `integerLikeText`(basePlan)와 `isIsoDateTime`(schema)이다.

**주의**: 보정 방식에서 반 정원을 바꾸면 이제 `validateProject` 오류가 난다. `appStore.setAllClassSizes`가 그런 예다. 보정 방식에서는 정원 편집을 막아야 한다.

## 검증 결과(app 폴더)
- `node --test test/unit/base_plan_io.test.mjs`: 시험 62개 모두 통과했다(기존 45개, 새 17개, 생략 0개).
- `node --test "test/unit/*.test.mjs"`: 마지막 실행에서 325개 모두 통과했다(`repair_store.test.mjs` 포함). 19:23에 처음 돌렸을 때는 `repair_engine.test.mjs` 2개가 실패했다. 그때 다른 워커가 `core/engine/repair/*`를 고치고 있었고, 이 시험이 불러오는 파일들은 schema·basePlan·tableParser를 불러오지 않는다. 그 워커가 수정을 마친 뒤 다시 돌린 결과 모두 통과했다.
- 줄바꿈: `base_plan_io.test.mjs`는 원래 CRLF였는데, 덧붙인 줄만 LF로 들어가 CRLF로 맞췄다. `tableParser.mjs`는 수정 후 CRLF로 통일됐다. 수정 전에는 Git이 LF 경고를 내서 CRLF와 LF가 섞여 있었던 것으로 보인다. 나머지 파일은 원래 방식을 유지했다.
- `node test/review/r2_import.mjs`, `node test/review/r2_roundtrip.mjs`: 둘 다 종료 코드 0이고 CHECK도 모두 통과했다. 고친 뒤 PROBE 값은 아래와 같다.
  - A1(같은 반·다른 반): `ok=false`, `ID_SEAT_MISMATCH`, 반영되지 않음
  - A2: `ok=false`, `ID_SEAT_MISMATCH`
  - B: `TARGET_CLASS_COLUMN_DUPLICATE`
  - C: `SHEET_TITLE_CLASS_MISMATCH`
  - D: `SHEET_HEADER_UNREADABLE`
  - E(0.0 서식): `ok=true`
  - E(배정 반 칸 하나만 서식): 반은 `[1반, 2반]` 두 개
  - E(문자열 1.0): `ok=true`
  - F: 성적을 골랐을 때 `[score, 3]`, 성적만 빠진 경우에도 `MEASURE_MISSING`
  - G: 예외 없이 오류 38개
  - H·I: 오류 1개, 수합기 복원 거부
- `npm.cmd run build`: 통과했다. 청크 크기 경고만 있다(기존과 같음).

## 남은 문제
- B는 명세대로 기초 배정 반 열만 검사한다. 현재 반·번호 열이 둘인 경우에는 아직 처음 열을 쓴다.
- E는 현재 반·번호·배정 반에만 실제 값을 쓴다. 석차·성적은 예전처럼 표시된 글로 읽는다. 표시 형식으로 반올림된 성적은 반올림된 값으로 들어간다.
- D의 "학생처럼 보이는 줄"은 성별 칸과 이름 같은 글 칸으로 판단한다. 성별 칸이 없는 학생 시트는 여전히 `SHEET_SKIPPED`로 건너뛸 수 있다.
