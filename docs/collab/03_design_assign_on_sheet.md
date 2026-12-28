# 공동 편집 표에 반편성 기능 붙이기 — 설계 (단일 기준)

- 작성: 총괄(Claude Fable 5.2), 2026-12-17. 교사 지시: "옛 기능은 잘 살려서 UI·UX 구성해서 작업".
- 교사 확정(2026-12-17): 화면은 **탭 2개**("입력 표" / "새 반 보기"), **자동 편성 실행·반영은 담당자만**(새 반 칸을 손으로 하나씩 바꾸는 것은 모든 담임).
- 저장소 `C:\Users\JWK\projects\class-assignment`, 앱 `app\`. 제품 정의 `PRODUCT.md`, 공통 규칙 `AGENTS.md`. 워커 명세와 다르면 이 문서가 우선. 이 문서는 총괄만 고친다.
- 워커 공통: 커밋·푸시·stash·checkout·브랜치 전환 금지. `app/cloud/web.gs`, `app/cloud/login.gs`, `class-assignment-ui-ux-proposal.md`는 건드리지 않는다. 합성(가상) 학생만 쓴다. 명령은 `npm.cmd`·`npx.cmd`. 에뮬레이터 시험 전 PowerShell에서 `$env:PATH = "C:\Users\JWK\tools\jre-21\bin;" + $env:PATH`. 실제 Firebase(운영)에는 아무것도 배포하지 않는다(총괄이 한다). 재위임 금지.

## 1. 원칙
1. 표가 계획이다. **`newClass`(새 반) 열 = 지금의 반편성안.** 별도의 "편성안 버전" 저장소를 만들지 않는다. 직접 고치기 = 새 반 칸 수정(이미 실시간 공유).
2. 옛 엔진·검증기·가져오기·내보내기 모듈(`app/src/core/**`)은 **고치지 않고 그대로 쓴다**. 표 자료를 엔진 입력(`ca-instance/0.1`)으로 바꾸는 얇은 층만 새로 만든다(`app/src/collab/`). `core/**`를 고쳐야 하면 멈추고 보고.
3. 문제 목록·반별 숫자는 저장하지 않는다. 모든 구성원의 브라우저가 지금 표에서 다시 계산한다.
4. 필수 조건은 승인 없이 풀지 않는다. "가장 적게 옮김"은 `minimality.proven`일 때만 쓴다. 문장에는 학생 이름·반·관계 종류만(등급·성적·메모 금지 — `core/explain/deviationText` 규칙).
5. 새 화면 묶음에 엔진·XLSX를 처음부터 싣지 않는다(쓸 때 `import()`).

## 2. 자료 구조 (Firestore, 추가분)

```
rooms/main                      { title, owner, createdAt, settings? }
  settings = { classCount: int 2..20, mode: 'full'|'repair', scoreKind: 'score'|'rank',
               repair?: { sizeTolerance:0|1|2, genderTolerance:0|1|2, limitAcademic:bool, softMoveBudget:null|int 0..50, resolvePreferred:bool, relieveBurden:bool } }
rooms/main/students/{id}        기존 8칸 + 수정 기록 3개 + baseClass?(기초 반, int 1..30 | null) + multicultural?·specialClass?(다문화·특수반, bool — `12_spec_sheet_import_marks.md`)
rooms/main/relations/{id}       { type, members:[studentId…], classNo?, splitAt?, note, createdBy, createdAt }
  type = 'must_separate' | 'must_together' | 'prefer_separate' | 'prefer_together' | 'couple' | 'fixed' | 'must_separate_groups'
  members: must_* 2~6명, prefer_*·couple(남친/여친) 정확히 2명, fixed 1명(+ classNo int 1..30). note ≤ 200자.
  must_separate_groups(2026-12-28, `11_spec_group_separate.md`): 앞쪽 splitAt 명 ↔ 나머지, 한 그룹 1~6명. splitAt 은 이 종류에만.
```
- `settings` 없음 = 아직 편성 설정 전. 기본값(화면·계산 공통, 2026-12-18 검수 뒤 고침): 모든 학생에게 기초 반이 있으면 `mode:'repair'`·`classCount` = 가장 큰 기초 반 번호, 아니면 `mode:'full'`·`classCount` = 이전 반 수. `scoreKind:'score'`.
- `scoreKind`: `score` = 높을수록 좋음(과목명 '성적'), `rank` = 석차·낮을수록 좋음(과목명 '석차'). 옛 `academicSettings`와 같은 뜻(`core/importers/basePlan.mjs`의 `academicSettingsFor`).
- 등급 `grade == null` = 아직 안 봄(확인된 0이 아님).
- 기초 반 `baseClass`는 원본이다. 담임은 못 바꾼다.

### 보안 규칙 (`app/firestore.rules`)
| 경로 | 읽기 | 쓰기 |
|---|---|---|
| `rooms/main` | 구성원 | 담당자: `title`·`settings`만 수정(모양 검사) |
| `students/{id}` | 구성원 | 구성원: 지금처럼 한 번에 한 칸(8칸과 학생 표시 중 하나, `baseClass` 제외). 담당자 추가: ① 만들기(`updatedField=='create'`, `baseClass` 넣어도 됨) ② 가져오기 반영(`updatedField=='import'`, 바뀌는 칸이 `baseClass`·`newClass`·`score`와 수정 기록뿐) ③ 삭제 |
| `relations/{id}` | 구성원 | 구성원: 만들기(모양 검사, `createdBy==내 이메일`, `createdAt==request.time`). 수정 없음(지우고 다시 만든다). 삭제: 만든 사람 또는 담당자 |
- `baseClass`와 학생 표시는 선택 필드다(운영 저장소에 이미 있는 학생 문서에는 없다). 기존 문서의 칸 수정이 깨지면 안 된다.
- 기존 규칙 시험 14건은 그대로 통과해야 한다.

## 3. 모듈 계약 (`app/src/collab/`, 모두 순수 ESM — 브라우저·Node 공용)

### 3.1 `toInstance.mjs` (W1)
```js
export const classIdOf = (n) => `N${n}`;  export const classNoOf = (id) => Number(String(id).slice(1));
export function effectiveSettings(students, settings)   // 기본값을 푼 { classCount, mode, scoreKind, repair }
export function buildInstance({ students, relations, settings }, { allowUnreviewed = false } = {})
// → { ok:true, instance, assignment:{[studentId]:classId}(새 반이 1..classCount 인 학생만), baseAssignment|null, criteria|null, skipped:{ blankRows:[id], danglingRelations:[id] } }
//  | { ok:false, code, message, studentIds? }
//    code: 'NO_STUDENTS' | 'CLASS_COUNT' | 'MISSING_FIELDS'(이름·성별·이전 반·번호 빔) | 'DUPLICATE_SEAT'(같은 이전 반·번호 둘) | 'UNREVIEWED_GRADES' | 'BASE_INCOMPLETE'(repair 인데 기초 반이 빈 학생)
```
- 빈 줄(이름·이전 반·번호가 모두 빔)은 건너뛴다. 학생 ID = 문서 id, `currentClassId = 'C'+prevClass`, 성별 남→`M`·여→`F`.
- 학급: `full` = `N1..Nk`, 이름 `1반..`, 정원 `floor(total/k)`~`ceil(total/k)`(옛 `appStore.mjs` 487행 부근 기본값과 같게 확인). `repair` = 기초 반 번호 그대로, 정원 `기초 인원 ± 2`(`docs/gate2a/00_design_dual_mode.md` 개정 1), `criteria = resolveCriteria(instance, settings.repair)`.
- 성적이 하나도 없으면 `academic.enabled=false`. 가중치는 `DEFAULT_BALANCE`.
- `allowUnreviewed:true`(분석용)면 안 본 등급을 0으로 넣고 `gradeReviewed:false`로 둔다. 자동 편성에는 쓰지 않는다.

### 3.2 `analysis.mjs` (W1, `core/engine` import 금지)
```js
export function analyzeSheet({ students, relations, settings })
// → { settings(effective), total, blankRows,
//     input: { classes:[{ prevClass, total, gradeDone, relationCount }], unreviewedIds, missingFieldIds },
//     plan: { assigned, unassignedIds, outOfRangeIds,
//             classes:[{ classNo, size, M, F, gradeCounts:{'-3'..'3'}, unreviewed, scoreMean|null }],
//             problems: { hard:[P], prefer:[P], burden:[P] },      // P = { code, text, studentIds, relationId?, classNos? }  text 는 교사용 문장
//             compare: null | { total, kept, moved, movedStudents:[{ studentId, from, to }] } },   // repair + 기초 반이 다 있을 때
//     canRun: { ok, blockers:[{ code, text, studentIds }] } }      // 자동 편성을 돌릴 수 있는가
```
- 옛 `validateHard`·`balanceReport`·`repairCheck.diagnoseBase/compareToBase`·`editor/preview.explainViolation`을 쓴다. 정의를 새로 만들지 않는다.
- 아직 아무도 새 반이 없으면 `plan.problems`는 비고 `plan.assigned=0`. 일부만 배정됐으면 배정된 학생끼리만 관계를 본다(미배정은 `unassignedIds`로만).
- 300명에서 한 번 계산 50ms 이하(화면이 스냅샷마다 부른다). 단위 시험으로 잰다.

### 3.3 `autoAssign.mjs` (W1)
```js
export async function runAuto({ students, relations, settings }, { timeLimitMs = 10000, onProgress = null, workerFactory = defaultWorker } = {})
// → { ok:true, status, changes:[{ studentId, from:classNo|null, to:classNo }], assignment:{[studentId]:classNo},
//     summary:{ movedCount, hardBefore, hardAfter, preferBefore, preferAfter, burdenBefore, burdenAfter, minimalityProven:boolean|null }, message }
//  | { ok:false, status, message, blockers?, diagnosis? }
```
- `mode:'full'` → 옛 Worker(`app/src/worker/engine.worker.mjs`)의 전체 자동(1안), `mode:'repair'` → `RUN_REPAIR`. Worker 만들기·READY 대기·종료는 `app/src/ui/state/cloudRepair.mjs`가 참고 구현. 결과를 내기 전에 `analyzeSheet`로 다시 검증해 필수 위반이 0이 아니면 `ok:false`.
- 표에 쓰지 않는다(쓰기는 화면이 `backend.applyNewClasses`로).
- 상태 문장: `INFEASIBLE`·`BLOCKED_BY_CRITERIA`·`UNKNOWN`·`NOT_READY`를 구분해 교사용 문장으로(옛 `teacherText.mjs` 문구 재사용).

### 3.4 `backend.mjs` 추가 (W1)
`subscribeRoom(cb)`, `updateSettings(settings)`, `subscribeRelations(cb)`, `addRelation({type, members, classNo?, splitAt?, note})`, `deleteRelation(id)`, `replaceRelation(id, data)`(한 batch로 지우고 만들기), `applyNewClasses({[studentId]: classNo|null})`(바뀐 학생만, 문서당 한 칸 쓰기, batch 400), `markGradeZero(studentIds)`(안 본 학생을 0으로, batch), `importStudents(rows, { replace, relations })`(담당자. `replace`면 학생·관계를 모두 새것으로 바꾸기, `relations`는 함께 읽은 관계), `applyBaseRows([{ id, baseClass, newClass, score? }])`(`updatedField:'import'`), `deleteStudent`는 그 학생이 든 관계도 지움, `clearAll`은 관계도 지움. `fillDemo`는 가상 학생 136명에 더해 **가상 관계 몇 건과 기초 반**을 넣어 보정 연습이 되게 한다(옛 `ui/state/demoData.mjs` 활용).
- `cells.mjs`: 표 8칸 정의(`FIELDS`)는 그대로. 기초 반은 `BASE_FIELD`로 따로 내보낸다.

### 3.5 `importSheet.mjs` (W2)
```js
export async function parseForSheet(input /* ArrayBuffer|Uint8Array|string(붙여 넣은 글) */, { XLSX = null, fileName = '' } = {})
// → { ok, kind:'roster'|'basePlan', rows:[{ prevClass, number, name, gender:'남'|'여', score:number|null, baseClass:number|null, multicultural?:true, specialClass?:true }],
//     relations:[{ type, members:[rows 의 자리 번호…], splitAt?, classNo?, note? }],   // 2026-12-28, 12_spec_sheet_import_marks.md
//     scoreKind:'score'|'rank'|null, classCount:number|null(기초 반 수), summary:{ students, classes:[{prevClass,count}], baseClasses:[{baseClass,count}] },
//     issues:[{ severity:'error'|'warn'|'info', message, ref? }] }      // error 가 하나라도 있으면 ok:false, rows 는 반영 금지
export function matchBaseToStudents(parsed, students)   // 명단이 이미 있을 때: 기초 배정 줄을 기존 학생에 연결
// → { ok, updates:[{ id, baseClass, newClass, score? }], issues }   // 찾는 순서·오류 규칙은 옛 basePlan.matchBasePlanToProject 와 같게(동명이인·중복·누락·이름 불일치는 막는다)
export function templateFor(kind /* 'roster'|'basePlan' */, { XLSX })   // 빈 양식 내려받기(옛 exporters/templates.mjs 재사용)
```
- 옛 `core/importers/{tableParser,roster,basePlan,scores}.mjs`를 쓴다. 한 파일에 "새 반/배정 반" 열이 있으면 `basePlan`, 없으면 `roster`(성적·석차 열이 있으면 함께). 엑셀·CSV·탭으로 붙여 넣은 글 모두.
- 범위 밖 값(성적 0~1000 밖, 반 1~30 밖, 번호 1~99 밖, 이름 80자 초과)은 오류로 알린다(저장 규칙과 같게 — `cells.mjs`의 `LIMITS`).

### 3.6 `exportSheet.mjs` (W2)
```js
export async function buildExport({ students, relations, settings }, { kind /* 'teacher'|'public' */, format /* 'xlsx'|'csv' */, XLSX = null, includeSensitive = [] /* 'grade'|'score'|'marks' */ } = {})
// → { ok, fileName, mime, data(Uint8Array|string), table:{ header:[…], rows:[[…]] }, issues }
```
- 줄 = 학생. 열: 새 반, 새 번호, 이름, 성별, 이전 반, 이전 번호 (+ teacher: 기초 반·변경 표시 — 기초 반이 있을 때, + 승인한 민감 열). `public`에는 등급·성적·메모·관계·다문화·특수반·기초 반이 절대 없다.
- 새 번호 매기는 규칙은 옛 `projections.compareForNumbering` 그대로. 수식 주입 방지 `neutralizeFormula`, CSV는 옛 `toCsv`.
- 새 반이 빈 학생이 있으면 `ok:false`(누가 비었는지). 내보낸 파일을 다시 읽어 표와 한 줄도 다르지 않음을 시험한다.

## 4. 화면 (2단계 — 1단계 검수 뒤 총괄이 UI 명세를 따로 낸다)
기존 화면 체계(`ui/styles/tokens.css`·`components.css`·`sheet.css`, `ui/components/common.jsx`)를 그대로 잇는다. 새 색·글꼴·장식 없음. 그림·아이콘을 코드로 그리지 않는다(글자 단추).

- 머리: 제목 · 저장 상태 · 계정. 그 아래 탭 `입력 표` | `새 반 보기`(문제 수 배지). 탭은 주소 `#input`/`#plan`에 기억.
- **입력 표**(담임이 주로 쓰는 곳): 이전 반 고르기(전체/1반/2반…, 기기에 기억) · 그 반의 진행("등급 26/28 · 관계 3건") · "안 본 학생만" 거르기 · 표(이전 반·번호·이름·성별·성적·등급·**관계**·메모). 관계 칸을 누르면 그 줄 아래에 펼쳐지는 입력 줄(모달 아님): 종류 4가지 + 상대 학생 찾기(이름 일부·반-번호) + 메모, 이미 있는 관계 목록과 지우기, 새 반 고정. "남은 N명을 모두 '0 일반'으로"(확인 거침).
  담당자 도구: 명단 가져오기(엑셀·붙여 넣기 → 미리 보기와 오류 목록 → 반영), 담임 초대, 학생 추가, 가상 명단, 모두 지우기.
- **새 반 보기**: 맨 위 한 줄 요약("배정 136/136 · 꼭 고칠 문제 3건 · 되도록 조건 1건 · 기초 대비 7명 변경") + 문제 목록(누르면 그 학생 줄로 가고 강조) · 반별 현황 표(인원·남/여·등급 분포·성적 평균) · 새 반별 학생 표(이름·이전 반·기초 반→새 반·변경 표시·**새 반 바꾸기**).
  담당자 도구(같은 탭 위쪽, 담임에게는 안 보임): 편성 설정(새 학급 수, 방식: 기초 배정안 보정/전체 자동, 성적 종류) → [자동 편성] → 진행 → **미리 보기**(몇 명이 바뀌나, 문제 수 전후, 바뀌는 학생 목록) → [표에 반영]/[취소] → 엑셀 내려받기(교사용/게시용).
- 상태: 명단 없음, 설정 전, 등급 미입력으로 실행 불가(어느 반 몇 명인지와 가는 단추), 계산 중, 불가능(이유), 반영 중, 오프라인.

## 5. 단계와 담당
| 단계 | 담당 | 범위(파일) | 완료 기준 |
|---|---|---|---|
| 1-A 자료·계산 층 | Opus 5.5 high | `firestore.rules`, `test/rules/**`, `src/collab/{backend,cells,toInstance,analysis,autoAssign}.mjs`, `test/unit/collab_{instance,analysis,auto}*.test.mjs` | `npm.cmd test`, `npm.cmd run test:rules` 통과(기존 포함) |
| 1-B 가져오기·내보내기 | Astra 6.3 high | `src/collab/{importSheet,exportSheet}.mjs`, `test/unit/collab_{import,export}*.test.mjs` | `npm.cmd test` 통과 |
| 2 화면 | Opus 5.5 high | `src/ui/screens/SharedSheet.jsx`, `src/ui/sheet/**`(새), `src/ui/styles/sheet.css`, `test/e2e/shared_sheet.spec.mjs` | `npm.cmd run test:sheet` 통과(기존 10묶음 + 새 묶음) |
| 3 독립 검수 | Astra 6.3 high | 읽기 전용 + `test/review/**` | 결함 목록 |
| 4 수정·운영 반영 | 총괄 | 전부 | 재실행, 규칙 배포, 교사 승인 뒤 푸시 |

보고서: `docs/collab/report-assign-<단계>.md`(바꾼 파일 / 검증 결과 / 남은 문제, 15줄 이내).

## 8. 독립 검수 뒤 고친 동작 (2026-12-18, `review-assign-astra.md` 조치 결과와 같은 내용)
- **명단 바꾸기**(`importStudents(rows,{replace:true})`): 가져올 줄을 먼저 다 만들고, 지울 대상은 서버에서 읽는다(`getDocsFromServer`, 못 읽으면 시작 안 함). 지우기+만들기가 400건 이하면 한 batch. 더 크면 새 명단을 다 넣은 뒤에야 이전 자료를 지우고, 넣다 실패하면 넣던 것을 되돌린다.
- **나눠 쓰기**(400건 초과): 중간에 실패하면 `{done,total}`과 쉬운 문장을 가진 오류(`friendly:true`)를 던진다. 새 반 반영·기초 반 반영·등급 0·모두 지우기는 다시 하면 남은 것만 이어서 된다.
- **학생 지우기**: 걸린 관계를 모두 정리한다. '꼭 같은 반·꼭 다른 반'에 두 명 이상 남으면 남은 학생끼리의 관계로 다시 만든다(만든 사람 = 담당자). 그룹 대 그룹은 두 그룹에 모두 학생이 남을 때만 다시 만든다. 지운 뒤 한 번 더 찾아, 그사이 등록된 관계도 치운다.
- **구독**: 방 문서·관계도 학생처럼 서버가 한 번 답하기 전의 사본은 넘기지 않는다.
- **분석**: 보정 방식인데 기초 반이 비어 있으면 정원 판정을 보류한다. 새 반이 빈 학생은 관계 위반 문장·대상 목록에서 뺀다.
- **자동 편성 결과 재확인**: 숫자로 바꾸기 전에 원본 결과를 `validateHard`로 검사하고(학생·반이 정확히 맞아야 함), 보정이면 `compareToBase(...).criteriaCheck.ok`까지 요구한다. 어기면 `VERIFY_FAILED`.
- **보정 기준 화면**: 담당자 판에 접는 "보정 기준"(반별 인원·남녀 수 허용 폭, 반 평균, 되도록 요청, 지도 부담)을 둔다. 값은 `settings.repair`.
- **받아들인 한계(고치지 않음)**: ① 방 문서(`rooms/main`)만 관리 도구로 지우면 다음에 "시작하기"를 누른 계정이 남은 하위 자료를 읽는다 → 운영 절차: 방 문서만 지우지 말 것(비울 때는 사이트의 "모두 지우기", 저장소를 통째로 비울 때는 하위 자료부터). ② 구성원이 칸 값은 그대로 두고 '마지막 수정' 기록만 자기 이름으로 바꿀 수 있다(남의 이름으로는 못 씀). ③ 지우기와 정확히 같은 순간에 등록된 관계가 드물게 남을 수 있다(계산은 건너뛰고 화면이 알림). 에뮬레이터에서 ①②③의 현재 동작을 확인함.
