# Gate 2A 설계 — 이원화 편성 모드 (기존 반편성안 보정 + 전체 자동 반편성)

- 작성: 총괄(Claude Fable 5.2), 2026-12-16
- 이 PC의 저장소 경로: `C:\Users\JWK\projects\class-assignment` (옛 문서의 `C:\Users\USER\...` 경로는 다른 PC 것이다. 이 작업에서는 위 경로만 쓴다)
- 작업 브랜치: `feat/repair-mode` (커밋·푸시는 교사가 요청할 때만. 워커는 커밋하지 않는다)
- 이 문서가 Gate 2A의 **단일 기준**이다. 워커 명세(`docs/specs/gate2a-*.md`)와 다르면 이 문서가 우선한다. 고칠 일이 생기면 총괄만 고친다.

## 1. 목표

| 모드 | 값 | 무엇을 하나 |
|---|---|---|
| A. 기존 반편성안 보정 (추천·기본) | `assignmentMode: 'repair'` | 평가 담당자가 석차로 만든 기초 반편성 엑셀을 그대로 두고, 담임 입력(종합 등급·교우관계)으로 드러난 문제만 **가장 적은 학생 이동**으로 푼다 |
| B. 전체 자동 반편성 | `assignmentMode: 'full'` | 지금 있는 원클릭 자동 편성. **기능·코드·시험을 그대로 둔다**(회귀 0건) |

두 모드는 담임 입력(S2), 수합(S3), 결과 검토·직접 맞교환(S4·S5), 협의회(S6~S8), 확정·출력(S9)을 **같은 코드로** 쓴다. 두 벌로 만들지 않는다.

## 2. 지켜야 할 원칙 (어기면 검수 불합격)

1. 필수 조건(필수 분리·필수 동반·학급 고정·정원·필수 성비)은 교사 승인 없이 절대 풀지 않는다.
2. `INFEASIBLE`(불가능이 증명됨)과 `UNKNOWN`(시간 안에 못 찾음)을 구분한다. 보정 모드에는 한 가지가 더 있다: `BLOCKED_BY_CRITERIA`(필수 조건은 가능하지만 교사가 정한 보정 기준 안에서는 불가능함이 증명됨).
3. "최소 이동"은 증명됐을 때만 그렇게 말한다(`minimality.proven`). 증명이 없으면 "찾은 것 중 가장 적은 이동"이라고 표시한다.
4. 기초 배정안은 **바뀌지 않는 원본**이다. 보정·직접 편집·확정 어느 것도 원본을 고치지 않는다. 다시 가져오기(교사가 확인한 뒤)만 원본을 바꾼다.
5. 보정 모드에서는 **학급 번호가 의미를 가진다**. 학급 번호를 서로 바꿔도 같은 해로 보는 기존 처리(`interchangeableClasses`, `buildLp`의 `symmetry`, `canonicalPartition`·`partitionDistance`의 헝가리안 대응)를 보정 계산·비교에 쓰면 안 된다. 달라진 학생 수는 **학급 번호를 그대로 둔 채** 센다(학생마다 기초 반 ≠ 보정 반).
6. 변경 근거는 검증기가 실제로 다시 계산한 조건·지표 차이에서만 만든다. 교육적 사유를 지어내지 않는다. 문장에는 학생 이름·반·관계 종류만 넣는다(등급·성적·관계 메모 금지 — 기존 `deviationText` 규칙과 같다).
7. 잘못 연결된 가져오기 자료를 알아서 고치지 않는다. 동명이인·중복·누락·식별 불일치는 찾아서 보여 주고, 막을 것은 막는다.
8. 가중치로 큰 재편성이 일어나면 안 된다. 보정 모드는 가중치 합산 점수를 줄이려는 이동을 하지 않는다. 교사가 볼 수 있는 **보정 기준**(허용 폭·이동 한도)만 쓴다.
9. 개인정보: 외부 요청 0건, 실제 학생 자료 금지, 합성 자료만. 기존 누출 검사(`scanForLeaks`)·암호화 규칙을 그대로 지킨다.
10. `core/validator`·`core/explain`은 `core/engine`을 import하지 않는다(기존 단위 시험이 강제).

## 3. 데이터 구조 (Project에 추가, 모두 "있으면 검사" — 옛 작업 파일과 호환)

```js
project.assignmentMode   // 'repair' | 'full'. 없으면 'full'(옛 자료). 새 프로젝트를 만들 때 화면 기본 선택은 'repair'.
project.baseAssignment   // null | BaseAssignment (repair 모드에서만 의미)
project.repairSettings   // 없으면 기본값. 아래 RepairCriteria 의 교사 설정 부분

BaseAssignment = {
  kind: 'BaseAssignment', formatVersion: 1,
  importedAt,                 // ISO 시각
  sourceLabel,                // 파일 이름만(경로 금지)
  assignment: { [studentId]: targetClassId },   // 배정 대상(제외 아님) 학생 전원. 새 학급 ID는 targetClassSettings.classIds 의 값
  contentHash,                // fingerprint(assignment) — 불러올 때 다시 계산해 다르면 BASE_ASSIGNMENT_TAMPERED
}

RepairSettings(교사 설정) = {
  sizeTolerance: 0,           // 반별 인원이 기초 배정에서 달라져도 되는 폭(명). 0|1|2
  genderTolerance: 0,         // 반별 남학생 수·여학생 수가 달라져도 되는 폭(명). 0|1|2
  limitAcademic: true,        // false = 반 평균 변화 제한을 두지 않음(교사가 명시적으로 끈 경우만). [개정 1]
  academicTolerance: null,    // 반 평균(석차 또는 성적, 원래 단위)이 달라져도 되는 폭. null = 자동 기본값(해제가 아님)
  softMoveBudget: null,       // 권장 조건·지도 부담 완화를 위해 더 옮겨도 되는 학생 수 한도. null = 자동 기본값, 0 = 하지 않음
  resolvePreferred: true,     // 권장 분리·권장 동반 반영
  relieveBurden: true,        // 지도 부담 집중 완화
}
```

- 자동 기본값: `academicTolerance = 전체 유효 성적의 표준편차 × 0.05`(원래 단위, 소수 둘째 자리 반올림), `softMoveBudget = 2 × ceil(배정 대상 학생 수 / 70)`(136명 → 4명, 300명 → 10명). 성적 미사용이면 성적 기준은 없다. 화면에는 계산된 실제 숫자를 보여 준다(예: "반 평균 석차가 2.0등 넘게 달라지는 교환은 하지 않습니다").
- 새 학급 설정: repair 모드에서 기초 배정안을 반영하면 `targetClassSettings.classes`를 기초 배정안의 반 이름·순서로 만든다. 내부 ID는 지금처럼 `N1..Nk`, `name`은 엑셀에 적힌 반 이름.
- **[개정 1, 2026-12-16 총괄] 학급 최소·최대 인원과 인원 허용 폭을 나눈다.** repair 모드의 `minSize = max(0, 기초 인원 − 2)`, `maxSize = 기초 인원 + 2`(상수 `REPAIR_CAPACITY_SLACK = 2`, 허용 폭 선택지의 최댓값)로 고정한다. 이것은 직접 고치기·검증기가 지키는 **필수 정원**이고, 자동 보정이 지키는 인원 기준은 `sizeTolerance`(기본 0)다. 이렇게 해야 "인원 ±1명을 허용하면 풀리는가"라는 가정 계산(`whatIf`)이 뜻을 가진다. `sizeTolerance`를 바꿔도 최소·최대 인원은 바꾸지 않는다.
- **[개정 1] 반 평균 제한 해제는 `limitAcademic: false`로만 표현한다.** `academicTolerance: null`은 언제나 "자동 기본값"이다. `whatIf.change`의 해제 가정도 `{ limitAcademic: false }`로 낸다.
- 석차·성적: 기초 배정 엑셀의 석차(또는 성적) 열은 기존 성적 구조에 넣는다. 석차 → `academicSettings = { enabled:true, subjects:['석차'], direction:'lower_better', aggregate:'mean_of_available', minSubjects:1 }`, `student.scores = { '석차': n }`. 성적 → `subjects:['성적'], direction:'higher_better'`. 새 성적 개념을 만들지 않는다.
- 기초 배정안은 `HomeroomSubmission`, 담임 배포 파일(`buildClassPackage`), 참여자·전자칠판 프로젝션, 게시용 엑셀에 **들어가면 안 된다**(시험으로 확인).

## 4. 보정 엔진 — 단계와 판정

입력: `instance`(기존 `toEngineInstance` 결과 그대로), `baseAssignment`(`{studentId: classId}`), `criteria`(RepairSettings + 자동 기본값을 푼 것).

### 4.1 문제의 정의
- **필수 위반**: 독립 검증기 `validateHard`가 내는 위반(필수 분리·필수 동반·고정·정원·필수 성비·미배정·중복).
- **권장 충돌**: 깨진 권장 분리 쌍(같은 반), 깨진 권장 동반 쌍(다른 반).
- **지도 부담 집중**: 기존 검증기 `balanceReport`의 경고 중 `EXTREME_CONCENTRATION`(등급 −3만)과 `POS_NEG_COUNT_IMBALANCE`(`key:'neg'`만). 정의를 새로 만들지 않는다. (+3·양의 학생 분포는 현황판에 보여 주기만 한다.)
- **보정 기준 이탈**: 기초 배정 대비 반별 인원 변화 > sizeTolerance, 반별 남/여 수 변화 > genderTolerance, 반 평균 변화 > academicTolerance.

### 4.2 1단계 — 필수 위반 해소 (최소 이동)
- 조건: 필수 조건 전부 + 보정 기준 전부.
- 목적(사전식): ① 기초 배정과 달라진 학생 수 최소 → ② 새로 생기는 권장 충돌·지도 부담 집중 최소 → ③ 반별 성적·남녀 수·인원의 기초 대비 변화 최소(석차가 가까운 학생끼리의 교환이 뽑히게. [개정 2] 성적 변화는 "기초 반 평균에서 벗어난 양" 반마다 |새 성적 합 − 기초 평균 × 새 유효 학생 수|의 합으로 잰다 — 성적 누락 학생과 상위 학생의 교환이 싸게 보이지 않게) → ④ 결정적 동률 규칙(같은 입력이면 같은 결과).
- 필수 동반 묶음은 한 단위로 움직인다. 기초 배정이 묶음을 갈라 놓았으면 그 묶음을 모으는 데 드는 학생 수가 비용이다.
- 탐색: 1:1 맞교환 → 세 학급 이상 순환 교환 → 연쇄 교환 → 묶음 교환 순으로 넓힌다. 구현은 (가) 순수 JS 탐색(언제나 동작, 빠른 답)과 (나) HiGHS WASM 정수계획(최소성·불가능 증명, 지연 로딩)을 함께 쓴다. 최종 답은 둘 중 사전식으로 더 좋은 것.
- **위반이 없고 2단계 대상도 없으면 아무도 옮기지 않는다**(`NO_CHANGE_NEEDED`, 이동 0명).

### 4.3 2단계 — 권장 충돌·지도 부담 집중 완화 (엄격한 한도 안에서만)
- `softMoveBudget`이 0이거나 두 토글이 모두 꺼져 있으면 하지 않는다.
- 추가 교환 하나는 아래를 **모두** 만족할 때만 받아들인다: 필수 조건·보정 기준 유지, 4.1의 문제 수(권장 충돌 + 지도 부담 집중)가 **줄어듦**, 어떤 종류의 새 문제도 만들지 않음, 1단계 이후 추가로 달라진 학생 수 ≤ softMoveBudget.
- 고르는 순서: 옮긴 학생 1명당 해소 문제 수가 큰 것 → 4.2 목적 ③의 변화가 작은 것 → 결정적 동률 규칙. 더 없으면 멈춘다.
- **점수(가중치 합)만 나아지는 이동은 절대 하지 않는다.** 한도 때문에 못 푼 문제는 "남아 있는 권장 조건 충돌"로 그대로 보고한다.

### 4.4 결과 상태
| status | 뜻 | 화면 문장의 방향 |
|---|---|---|
| `NO_CHANGE_NEEDED` | 기초 배정안에 필수 위반이 없고 더 옮길 것도 없음 | "기초 배정안 그대로 쓸 수 있습니다" |
| `REPAIRED` | 보정안을 만들었고 독립 검증 통과 | "140명 중 134명 유지, 6명 교환" |
| `INFEASIBLE` | 필수 조건 자체가 어떤 배정으로도 불가능(증명됨) | 충돌 원인(학생·관계·학급)과 교사가 정할 일 |
| `BLOCKED_BY_CRITERIA` | 보정 기준 안에서는 불가능(증명됨). 기준을 넓힌 가정 계산(`whatIf`)을 함께 낸다 | "남녀 수 ±1명을 허용하면 4명 이동으로 풀립니다 — 허용할지 정해 주세요" |
| `UNKNOWN` | 시간 안에 못 찾음(불가능이 확인된 것은 아님) | "시간을 늘려 다시 하거나 기준을 확인" |
| `NOT_READY` | 입력이 준비되지 않음(기초 배정 미완성 등) | 무엇이 빠졌는지 |

- `whatIf`는 가정 계산일 뿐이다. 엔진이 기준을 스스로 넓혀 적용하지 않는다.

## 5. 모듈 계약 (워커 사이의 약속 — 이름·모양을 바꾸려면 총괄에게 보고)

### 5.1 `app/src/core/engine/repair/index.mjs` (W1)
```js
export const REPAIR_ENGINE_VERSION
export async function runRepair({ instance, baseAssignment, criteria, timeLimitMs = 10000, loadHighs = true, onProgress = null, shouldCancel = null, seed = 1 })
// → { engineVersion, status, assignment|null, movedCount|null,
//     minimality: { proven: boolean, method: 'highs'|'exhaustive'|null, lowerBound: number|null },   // 1단계 이동 수에 대한 것만
//     stages: { hard: { movedCount }, soft: { movedCount, resolvedCount, budget, skipped: [...] } },
//     diagnosis: null | { source, code, message, conflicts: [{ kind, studentIds, relationIds, classIds, text }], teacherDecisions: [{ code, text }], whatIf: [{ change, status, movedCount }] },
//     comparison,          // compareToBase(...) 결과(검증기 재계산)
//     verification: { valid, criteriaOk, movedCountMatches }, timings }
```
- 내보내기 전에 반드시 `compareToBase`로 다시 계산해 `valid && criteriaOk && movedCountMatches`가 아니면 답으로 내지 않는다.
- Worker 메시지: `{ type:'RUN_REPAIR', requestId, instance, baseAssignment, criteria, timeLimitMs }` → `PROGRESS`(phase: `diagnose|search|highs_loading|highs_done|soft|validated`) → `RESULT`(result = runRepair 결과) / `CANCELLED` / `ERROR`. 기존 메시지는 그대로 둔다.

### 5.2 `app/src/core/validator/repairCheck.mjs` (W1, 엔진 import 금지)
```js
export function resolveCriteria(instance, repairSettings)        // 자동 기본값을 푼 criteria (+ academicUnit: 'rank'|'score'|null, defaults 표시용 값)
export function isBaseComplete(instance, baseAssignment)         // { ok, missing:[studentId], unknown:[studentId], badClass:[studentId] }
export function diagnoseBase(instance, baseAssignment, criteria) // "무엇이 문제인가": { complete, hard:{violations}, prefer:{broken:[{relationId,type,studentIds,classIds}]}, burden:[warning], perClass, counts:{hard, prefer, burden} }
export function compareToBase(instance, baseAssignment, assignment, criteria)
// → { total, kept, moved, keptRatio,
//     movedStudents: [{ studentId, fromClassId, toClassId }],
//     exchanges: [{ kind:'move'|'swap'|'cycle'|'chain', classIds, studentIds, moves, reasons:[{ code, relationId?, studentIds?, classId?, before?, after? }], roles:{ [studentId]: 'party'|'counterpart' } }],
//     hard:{ before, after, resolved, created }, prefer:{ before, after, resolved, created, remaining }, burden:{ before, after, resolved, created, remaining },
//     perClass: [{ classId, before:{ size, M, F, acadMean, grade:{-3..3}, pos, neg, P, N }, after:{...} }],
//     criteriaCheck: { ok, violations:[{ code, classId, value, limit }] } }
```
- `reasons.code` 예: `MUST_SEPARATE_RESOLVED`, `MUST_TOGETHER_RESOLVED`, `FIXED_RESOLVED`, `CAPACITY_RESOLVED`, `GENDER_RULE_RESOLVED`, `PREFER_SEPARATE_RESOLVED`, `PREFER_TOGETHER_RESOLVED`, `BURDEN_RELIEVED`. `roles`의 `counterpart`는 "인원·남녀 수·성적 균형을 유지하려고 함께 바꾼 상대"라는 뜻이다.
- 근거는 "이 교환 묶음을 기초 배정에 적용하면 검증기 결과가 어떻게 달라지는가"로 계산한다. 묶음끼리 얽혀 나눌 수 없으면 얽힌 묶음을 하나로 합쳐 보고한다.
- 직접 편집한 뒤의 편성안에도 그대로 쓸 수 있어야 한다(현황판은 언제나 `compareToBase(기초, 현재 편성안)`으로 그린다).

### 5.3 `app/src/core/importers/basePlan.mjs` (W2)
```js
export function parseBasePlan(input, { XLSX = null, mapping = null, layout = 'auto', headerRowIndex = null } = {})
// layout: 'single'(한 시트·'배정 반' 열) | 'perSheet'(배정 학급마다 시트) | 'auto'
// → { ok, layout, sheets:[{ name, headerRowIndex, mapping, rowCount, targetLabel? }], rows:[{ ref:{sheet,row}, name, gender, grade, classNo, number, studentNo, rank, score, targetLabel }],
//     targetLabels:[...], availableColumns, issues:[{ code, severity:'error'|'warn'|'info', ref?, message }], summary }
export function buildProjectFromBasePlan(parsed, { projectId, rosterVersion = 'r1', measure = 'auto' })
// → { ok, project(assignmentMode:'repair', students, currentClasses, academicSettings, targetClassSettings, baseAssignment), studentNoById, issues }
export function matchBasePlanToProject(parsed, project, { studentNoById = {}, measure = 'auto' })
// 명단을 먼저 가져온 경우: 기초 배정 줄을 이미 있는 학생에 연결. → { ok, assignmentByStudentId, scoresByStudentId|null, academicSettings|null, targetClasses:[{label,count}], matchedBy:{...}, issues }
export function applyBasePlan(project, matchResult, { sourceLabel, sizeTolerance = 0, importedAt })   // 순수 함수. 새 project 를 돌려준다(rosterVersion 은 올리지 않는다). [개정 1] sizeTolerance 는 repairSettings 에만 저장하고, 반 정원(minSize/maxSize)은 언제나 기초 인원 ± REPAIR_CAPACITY_SLACK(2)
export function makeBaseAssignment(assignment, { sourceLabel, importedAt })  // contentHash 포함
```
- 학생 찾기 순서(기존 `scores.mjs`와 같은 원칙): 학번 → 현재 반·번호(+이름이 다르면 오류, 연결하지 않음) → 이름만(그 이름이 한 명일 때만).
- 반드시 찾아낼 것: 동명이인(이름만으로 연결 불가), 같은 학생이 두 줄/두 반(중복), 명단에는 있는데 기초 배정에 없는 학생(누락), 기초 배정에는 있는데 명단에 없는 줄, 이름·성별 불일치, 현재 반과 배정 반 열이 뒤바뀐 듯한 경우(경고), 배정 반 빈 칸, 제외 학생이 배정됨. **오류가 하나라도 있으면 반영하지 않는다**(부분 반영 금지).

### 5.4 스키마·내보내기 (W2)
- `schema.mjs`: `ASSIGNMENT_MODES`, `validateProject`가 `assignmentMode`·`baseAssignment`(모양·학생 ID·학급 ID·제외 학생·contentHash)·`repairSettings`를 "있으면 검사". 도우미 `assignmentModeOf(project)`(없으면 `'full'`), `defaultRepairSettings()`.
- `excel.mjs`·`projections.mjs`: 교사용 내보내기에 `baseClassId`('기초 배정 반')·`changed`('변경') 열(기초 배정안이 있을 때만)과 xlsx 둘째 시트 '변경 내역'(이전 반·번호, 이름, 기초 배정 반, 최종 반, 근거). 근거 문장은 호출하는 쪽이 넘긴다(`changeRows`). 게시용은 지금과 완전히 같다.
- 내보낸 파일을 다시 읽어 **편성안과 한 줄도 다르지 않음**을 시험한다.

### 5.5 화면·상태 (W3 — 2단계에서 명세)
- S1 첫 화면에서 편성 방식 선택(기존 반편성안 보정(추천) / 전체 자동 반편성) → 보정 모드는 "기초 반편성 엑셀 가져오기"(명단·석차·배정 반을 한 번에) 또는 "명단 먼저"(배포 후 수합 단계에서 기초 배정안 결합).
- S3: 수합이 끝나면 기초 배정안 진단("무엇이 문제인가") + [자동 보정] 버튼 + 보정 기준 확인·변경.
- S4: 보정 결과 현황판(유지/변경 수, 해결·남은 문제, 반별 전후, 학생별 전후와 근거, 재검증 결과).
- 보정안은 기존 `PlanVersion`으로 만든다(S5 편집·협의회·확정·출력 재사용).

## 6. 필수 검증 시나리오와 담당

| # | 시나리오 | 담당 |
|---|---|---|
| 1 | 문제 없는 기초 배정안은 그대로(0명 이동) | W1 |
| 2 | 필수 분리 대상이 같은 반 → 최소 맞교환으로 해소 | W1 |
| 3 | 교환 뒤 새 위반을 찾아냄(검증기) | W1 |
| 4 | 1:1로 안 풀리는 문제를 순환 교환으로 해소 | W1 |
| 5 | 석차 차이가 큰 학생을 불필요하게 바꾸지 않음 | W1 |
| 6 | 필수 동반 학생이 갈라지지 않음 | W1 |
| 7 | 권장 조건·종합 특성의 작은 개선을 위해 크게 옮기지 않음 | W1 |
| 8 | 충족 불가능을 분명히 설명(INFEASIBLE / BLOCKED_BY_CRITERIA / UNKNOWN 구분) | W1 |
| 9 | 동명이인·중복·누락·잘못된 연결 검출 | W2 |
| 10 | 기초 원본과 수정안의 차이가 정확 | W1(계산) · W3(화면) |
| 11 | 최종 엑셀이 실제 수정안과 일치 | W2 · W3(E2E) |
| 12 | 전체 자동 반편성 회귀 없음(기존 216건 + E2E 14개) | 전원 |

- 소규모(예: 8~12명, 2~3반) 합성 자료는 **가능한 배정 전부를 세어** 최소 이동 수를 따로 구하고 엔진 답과 대조한다.
- 중학교 학년 규모(136명 5반·6반, 300명 10반) 합성 자료로 시간·조건 충족률·이동 학생 수·성적 균형 유지를 잰다. 수치는 실측만 적는다.

## 7. 교사가 정해야 할 것(임시 기본값으로 진행, 최종 보고에 다시 올림)
- 반 평균 허용 폭의 자동 기본값(표준편차의 5%)과 추가 이동 한도(70명당 2명)가 알맞은지.
- 남녀 수 허용 폭 기본 0명(같은 성별끼리만 교환)이 알맞은지.
- 지도 부담 집중의 기준(−3 학생이 고른 배분보다 많을 때, 음수 등급 학생이 2명 이상 많을 때)이 알맞은지.

## [개정 2] 2026-12-16 — 독립 검수 R1·R2 반영
- **남녀 수 허용 폭(D-016)**: 반 인원이 달라지면 남학생 수나 여학생 수도 반드시 달라지므로, 실제로 적용하는 남녀 수 허용 폭은 `max(genderTolerance, sizeTolerance)`다. 화면은 이 사실을 문장으로 알린다. 필수 성비는 언제나 지킨다.
- **성적 변화량 정의**: 4.2 ③ 참조. JS 탐색·HiGHS·독립 비교 검증기가 같은 정의를 쓴다.
- **시간 배분**: 이동 수 증명 뒤의 동률 단계는 남은 시간의 일부만 쓰고 2단계 몫을 남긴다. 동률 단계를 다 못 돌았으면 `minimality.tieBreakProven:false`, 2단계를 시간 때문에 못 돌았으면 `stages.soft.skipped`에 `TIME_LIMIT`.
- **불가능 진단**: `diagnosis.conflicts`는 서로 함께 지킬 수 없는 조건 묶음만, 기초 배정의 다른 위반은 `diagnosis.baseViolations`. 좁히지 못했으면 `partial:true`.
- **가져오기**: 학번으로 찾은 학생도 반·번호·이름·성별을 명단과 대조하고, 시트 이름과 표 제목의 반이 다르거나 기초 배정 반 열이 둘 이상 서로 다르면 멈추고 교사에게 묻는다. 보정 방식의 반 정원(기초 인원 ± 2)은 저장 자료 검사에서도 확인한다.
- **지도 부담 집중(D-017)**: 고르게 나눴을 때보다 **많은** 반만 센다(−3 학생이 고른 배분의 올림 값보다 많을 때, 음(−) 등급 학생이 2명 이상 많을 때). 적은 반은 문제로 세지 않는다 — 적은 반을 채우려고 학생을 옮기지 않는다. 보정 엔진(`model.mjs`·`highs.mjs`)과 독립 비교 검증기(`repairCheck.mjs`)가 같은 정의를 쓴다. 전체 자동의 균형표 경고는 예전 그대로(많거나 적은 쪽 모두 표시).
