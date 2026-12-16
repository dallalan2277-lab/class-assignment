# Gate 2A 작업 명세 — W2: 기초 반편성 엑셀 가져오기 · 스키마 · 내보내기

## 1. 목적
평가 담당자가 만든 석차 기반 기초 반편성 엑셀(학교마다 양식이 다름)을 유연하게 읽어 학생 단위로 연결하고, 바뀌지 않는 원본(`baseAssignment`)으로 보존하며, 최종 엑셀에 기초 배정 대비 변경 내용을 정확히 내보낸다.

## 2. 먼저 읽을 것 (직접 읽는다)
- `C:\Users\JWK\projects\class-assignment\AGENTS.md`
- `C:\Users\JWK\projects\class-assignment\docs\gate2a\00_design_dual_mode.md` — **단일 기준**. 특히 2절, 3절(데이터 구조), 5.3·5.4절(계약), 6절(시나리오 9·11)
- 기존 코드(재사용 대상): `app\src\core\importers\tableParser.mjs`·`roster.mjs`·`scores.mjs`(머리글 맞춤·학생 찾기·문제 목록 방식), `app\src\core\schema\schema.mjs`, `app\src\core\exporters\excel.mjs`, `app\src\core\projections\projections.mjs`, `app\src\core\collect\collector.mjs`(`buildClassPackage`·`toWorkspace`·`fromWorkspace`), `app\src\core\crypto\crypto_pack.mjs`

## 3. 범위 — 아래 파일만 만들거나 고친다
| 파일 | 할 일 |
|---|---|
| `app\src\core\importers\basePlan.mjs` (새) | 설계 5.3절 |
| `app\src\core\importers\tableParser.mjs` | 필요하면 여러 시트 읽기 도우미 추가(기존 함수 동작은 그대로) |
| `app\src\core\schema\schema.mjs` | 설계 5.4절: `assignmentMode`·`baseAssignment`·`repairSettings` 검사와 도우미 |
| `app\src\core\exporters\excel.mjs`, `app\src\core\projections\projections.mjs` | 설계 5.4절: 교사용 열·'변경 내역' 시트. 게시용·참여자·전자칠판 프로젝션은 그대로 |
| `app\src\core\collect\collector.mjs` | **꼭 필요할 때만**(예: 새 필드가 작업 파일 왕복에서 빠지거나 배포 파일로 새는 경우) 최소 수정 |
| `app\test\fixtures\basePlanFiles.mjs` (새) | 합성 기초 배정 파일 생성기 |
| `app\test\unit\base_plan_io.test.mjs` (새) | 아래 5절 시험 |
| `docs\gate2a\02_baseplan_import.md` (새) | 지원 양식·열 이름 목록·문제 코드 표(쉬운 한국어) |
| `docs\reports\g2a-w2-baseplan-io.md` (새) | 결과 보고 |

**건드리지 않는다**: `core/engine/**`, `core/validator/**`, `src/worker/**`, `src/ui/**`, 기존 시험 파일. 다른 워커(W1)가 같은 시간에 `core/engine/repair/`·`core/validator/repairCheck.mjs`·`engine.worker.mjs`를 만들고 있다.

## 4. 요구 사항
### 4.1 읽기 (`parseBasePlan`)
- 입력: 엑셀 바이트(SheetJS는 호출하는 쪽이 넘김 — 이 파일에서 `xlsx`를 직접 import하지 않는다), CSV·붙여넣기 글, 2차원 배열.
- 양식 두 가지를 모두 지원하고 자동 판별한다: (가) **한 시트**에 전원 + '배정 반' 열, (나) **배정 학급마다 시트**(시트 이름 또는 표 위 제목 칸에서 반 이름을 얻음. 예: `1반`, `2-3`, `신 2반`, `가반`). 판별이 애매하면 `issues`에 알리고 교사가 `layout`을 고르게 한다. 요약·합계 시트처럼 학생 표가 아닌 시트는 건너뛰고 건너뛴 사실을 알린다.
- 열: 이름, 성별, (학년), **현재 반**, 번호, (학번), **석차** 또는 **성적**, **기초 배정 반**. 머리글 동의어 자동 맞춤(예: 현재 반 = `반`·`현재반`·`이전 반`·`1학년 반`·`구반`; 배정 반 = `배정반`·`새 반`·`신반`·`진급반`·`2학년 반`·`편성반`; 석차 = `석차`·`등수`·`전체석차`·`학년석차`; 성적 = `총점`·`평균`·`점수`·`성적`) + 수동 맞춤(`mapping`). 머리글이 여러 줄 위에 있거나 표 위에 제목 줄이 있어도 찾는다.
- **현재 반과 배정 반을 헷갈리지 않는다**: '반' 열이 하나뿐이고 무엇인지 알 수 없으면 추측하지 말고 교사에게 고르게 한다(오류 `TARGET_CLASS_COLUMN_AMBIGUOUS`). 현재 반과 배정 반이 전원 같으면 경고.
- 배정 반 이름은 적힌 글자를 정리(공백·'반' 표기 차이)해 같은 반으로 묶고, 순서는 자연 정렬(1반, 2반, …, 10반 / 가, 나, 다).
- 석차 동점·빈 칸·'결시' 같은 누락 표기는 기존 `scores.mjs` 규칙을 따른다(누락을 0이나 꼴찌로 바꾸지 않는다).

### 4.2 연결과 점검
- 두 경로를 모두 지원한다.
  1. **기초 배정 파일로 시작**(`buildProjectFromBasePlan`): 파일 하나로 명단·현재 학급·석차/성적·새 학급·기초 배정안을 만든다. 내부 학생 ID는 기존 `roster.mjs` 방식(이름·학번을 ID로 쓰지 않음).
  2. **명단 먼저, 기초 배정은 나중**(`matchBasePlanToProject` → `applyBasePlan`): 담임 배포·제출이 이미 진행된 프로젝트에 기초 배정을 결합한다. `rosterVersion`과 학생 ID를 바꾸지 않는다(제출 자료가 무효가 되면 안 됨).
- 찾아낼 문제(코드 이름은 정하되 문서에 표로 정리): 동명이인이라 이름만으로 연결 못 함, 같은 학생이 두 줄(같은 반 중복 / 서로 다른 배정 반), 명단에 있는데 기초 배정에 없음(누락), 기초 배정에 있는데 명단에 없음, 반·번호는 맞는데 이름이 다름, 성별 불일치, 배정 반 빈 칸, 알 수 없는 성별·번호, 제외(전출) 학생이 배정됨, 배정 반이 1개뿐임, 석차 중복이 지나치게 많음(경고), 같은 반·번호 중복.
- 오류(`severity:'error'`)가 하나라도 있으면 `ok:false`이고 **아무것도 반영하지 않는다**. 줄 위치(`ref.sheet`, `ref.row`)와 쉬운 한국어 문장을 함께 준다. 자동으로 고치거나 "가장 비슷한 학생"에 붙이지 않는다.
- 문제 문장·기록에 석차·성적 값을 넣지 않는다.

### 4.3 원본 보존
- `makeBaseAssignment`가 `contentHash`를 만들고 결과를 깊게 얼린다. `validateProject`는 모양, 학생 ID(배정 대상 전원이 빠짐없이·제외 학생 없음·모르는 학생 없음), 학급 ID(`targetClassSettings.classIds` 안), `contentHash` 일치를 검사한다(`BASE_ASSIGNMENT_TAMPERED` 등).
- 작업 파일(`.classpack`) 저장 → 불러오기 왕복에서 `assignmentMode`·`baseAssignment`·`repairSettings`가 그대로인지, 담임 배포 파일(`buildClassPackage`)·`HomeroomSubmission`·참여자 스냅샷·전자칠판·게시용 엑셀에 기초 배정안이 **들어가지 않는지** 시험한다(필요하면 누출 검사 금지 항목에 추가).
- `assignmentMode`가 없거나 `'full'`인 옛 자료는 지금과 완전히 같게 동작한다.

### 4.4 내보내기
- 교사용(csv·xlsx): 기초 배정안이 있을 때 `기초 배정 반`, `변경`(바뀐 학생만 `변경`) 열 추가. xlsx에는 둘째 시트 `변경 내역`(이전 반, 이전 번호, 이름, 기초 배정 반, 최종 반, 근거) — 근거 문장은 호출하는 쪽이 `changeRows`로 넘긴다(없으면 근거 칸은 빈 칸). csv는 `exportChangeList` 같은 별도 함수로 변경 내역 파일을 만들 수 있게 한다.
- 게시용은 열·내용이 지금과 한 글자도 다르지 않아야 한다.
- 누출 검사·수식 주입 방지(`neutralizeFormula`)를 새 열·새 시트에도 적용한다.
- 내보낸 교사용 xlsx·csv를 다시 읽어 학생별 최종 반·기초 반·변경 표시가 편성안·원본과 **전부 일치**하는지 시험한다.

## 5. 시험 (`node --test test/unit/base_plan_io.test.mjs`, 작업 폴더 `app`)
- 합성 파일 생성기(`basePlanFiles.mjs`): 136명 5반 기준으로 (가)·(나) 양식의 xlsx 바이트와 CSV, 머리글 변형(동의어·제목 줄·열 순서 뒤섞기), 문제를 심은 변형(동명이인·중복·누락·이름 불일치·배정 반 빈 칸·'반' 열 하나).
- 시나리오 9(검출)와 11(엑셀 일치)을 이름 붙여 시험. 두 경로(파일로 시작 / 명단 먼저) 모두. 석차·성적 양쪽.
- 스키마: 새 필드 검사(정상·변조·누락 학생·모르는 학급), 옛 자료 호환.
- 작업 파일 왕복·누출 없음(4.3).
- 기존 시험 전체 회귀: `node --test "test/unit/*.test.mjs"` (지금 216건 전부 통과 상태).

## 6. 완료 기준
- 위 시험 전부 통과(종료 코드 0), 기존 216건 그대로 통과, `npm.cmd run build` 통과(작업 폴더 `app`, Windows에서는 `npm.cmd`).
- 커밋·푸시 금지. 합성 자료만. 외부 요청 0건.

## 7. 보고
`docs\reports\g2a-w2-baseplan-io.md`에: 바꾼 파일 / 검증 명령과 끝 몇 줄 / 설계와 달라진 점(있으면 이유) / 남은 문제. 실패·중단 시에도 어디까지 했고 무엇이 막혔는지 적는다.
