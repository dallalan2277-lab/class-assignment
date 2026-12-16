# Gate 2A 수정 명세 — F2: 기초 배정 가져오기·스키마 검수 결함 고치기

## 1. 목적
독립 검수 R2(`docs\reports\g2a-review-r2-baseplan.md`)가 찾은 결함 9건(치명 2, 중요 5, 경미 2)을 고친다. 총괄이 재현 스크립트 두 개를 직접 돌려 9건 모두 실제임을 확인했다.

## 2. 읽을 것
- `C:\Users\JWK\projects\class-assignment\AGENTS.md`
- `docs\gate2a\00_design_dual_mode.md` (2절 원칙, 3절, 5.3·5.4절, [개정 1])
- `docs\reports\g2a-review-r2-baseplan.md` (결함표 — 각 줄의 "고칠 방향"은 참고이고, 아래 3절이 기준)
- 재현 스크립트: `app\test\review\r2_import.mjs`, `app\test\review\r2_roundtrip.mjs` (PROBE 줄이 결함 관측값)

## 3. 고칠 것 (원칙: 의심스러우면 멈추고 교사에게 묻는다. 조용히 고르지 않는다)
| 표시 | 고친 뒤 동작 |
|---|---|
| A1·A2 (치명) | 학번으로 학생을 찾았더라도 그 줄에 현재 반·번호·이름·성별이 있으면 명단과 대조한다. 하나라도 다르면 그 줄을 연결하지 않고 `ok:false`(새 문제 코드, 예: `ID_SEAT_MISMATCH`)로 막는다. 문장에는 시트·줄과 어느 칸이 서로 다른지 쓴다. 학번이 같고 반·번호가 다른 경우, 동명이인끼리 학번만 바뀐 경우(같은 반·다른 반) 모두 막혀야 한다. "파일로 시작" 경로에서도 한 파일 안에서 학번과 반·번호가 서로 다른 학생을 가리키는 중복·충돌을 막는다. |
| C (치명) | 시트 이름의 반과 표 제목의 반이 다르면 `ok:false`(예: `SHEET_TITLE_CLASS_MISMATCH`)로 멈추고 두 위치를 알린다. 교사가 고를 수 있게 선택 인자 하나(예: `classLabelFrom: 'sheet' \| 'title'`, 기본은 없음=충돌 시 멈춤)를 `parseBasePlan` 옵션에 추가한다. 둘이 같거나 한쪽만 있으면 지금처럼 동작. |
| B (중요) | 기초 배정 반으로 볼 수 있는 열이 둘 이상이고 값이 서로 다르면 `ok:false`(예: `TARGET_CLASS_COLUMN_DUPLICATE`)로 멈춘다. 교사가 열을 직접 지정(기존 수동 열 지정 인자)하면 통과. 값이 전부 같으면 경고 없이 통과해도 된다. |
| D (중요) | 반 이름(시트 이름·제목)이 있고 학생 줄처럼 보이는 자료가 있는데 머리글을 못 읽은 시트는 건너뛰지 않고 `ok:false`로 멈춘다(문장: 어느 시트의 머리글을 읽지 못했는지). 정말 요약·빈 시트만 `SHEET_SKIPPED`. 교사가 그 시트를 빼겠다고 명시하는 선택 인자(예: `skipSheets: [이름]`)를 추가한다. |
| E (중요) | 엑셀 숫자 칸은 표시 형식이 아니라 실제 값으로 읽는다(숫자 1 + 서식 `0.0` → 반 `1`, 번호 1). 문자열 `"1.0"`·`"3.00"`처럼 소수 부분이 전부 0인 표기도 정수로 본다. 학번의 앞자리 0, `2-1` 같은 반 이름은 그대로 보존. 현재 반·번호·배정 반 모두 같은 규칙. |
| G (중요) | `validateProject`가 잘못된 `classIds`(배열이 아님 등)에서 예외를 던지지 않고 오류 목록을 돌려준다. |
| I (중요) | 보정 방식(`assignmentMode:'repair'`)이고 `baseAssignment`가 있으면 `validateProject`가 반마다 `minSize === max(0, 기초 인원 − REPAIR_CAPACITY_SLACK)`, `maxSize === 기초 인원 + REPAIR_CAPACITY_SLACK`인지 검사한다(새 오류 코드). `repairSettings.sizeTolerance`와는 무관. 전체 자동 방식·옛 자료는 영향 없음. |
| F (경미) | 석차·성적 열이 둘 다 있을 때 누락 경고는 **실제로 쓰기로 한 열** 기준으로 낸다(줄 위치도). |
| H (경미) | `baseAssignment.importedAt`은 실제로 유효한 ISO 날짜·시각 문자열만 통과. |

## 4. 범위
- 고칠 파일: `app\src\core\importers\basePlan.mjs`, `tableParser.mjs`(필요 시), `app\src\core\schema\schema.mjs`, `app\test\unit\base_plan_io.test.mjs`(결함마다 회귀 시험 추가), `app\test\fixtures\basePlanFiles.mjs`, 문서 `docs\gate2a\02_baseplan_import.md`(새 코드·인자 반영).
- **기존 함수 서명·반환 모양·이미 있는 문제 코드는 바꾸지 않는다**(같은 시간에 화면 워커가 이 함수들을 쓰고 있다). 인자는 선택 인자로만 추가한다.
- 건드리지 않는 곳: `core\engine\**`, `core\validator\**`, `src\ui\**`, `src\worker\**`, `test\e2e\**`, `test\review\**`(검수자 파일), 다른 시험 파일.
- 커밋·푸시 금지. 합성 자료만. 외부 요청 금지. Windows에서는 `npm.cmd`. 실제 창 금지. 문제 문장은 쉬운 한국어, 석차·성적 값을 문장·기록에 넣지 않는다.

## 5. 완료 기준 (작업 폴더 `C:\Users\JWK\projects\class-assignment\app`)
- `node --test test/unit/base_plan_io.test.mjs` 전부 통과(새 회귀 시험 포함: A1 같은 반/다른 반, A2, B, C, D, E 세 가지, F 두 가지, G, H, I).
- `node --test "test/unit/*.test.mjs"` 전부 통과. (`test\unit\repair_store.test.mjs`는 다른 워커가 작업 중이라 그 파일만 실패하면 원인을 보고에 적고 넘어간다.)
- `node test/review/r2_import.mjs`, `node test/review/r2_roundtrip.mjs`의 PROBE 줄이 고친 뒤 값으로 바뀌는지 확인(스크립트의 CHECK가 새 동작 때문에 실패하면 고치지 말고 보고에 적는다).
- `npm.cmd run build` 통과.
- 결과 보고 `docs\reports\g2a-f2-baseplan-fix.md`: 결함별 고친 방법, **새 문제 코드와 새 선택 인자 목록(화면 워커에게 전달할 것)**, 검증 결과, 남은 문제.
