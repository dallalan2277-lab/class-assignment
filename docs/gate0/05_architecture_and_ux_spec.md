# Gate 0 산출물 #5 — 통합 아키텍처 · 데이터 스키마 · 제약/목적함수 수식 · 역할별 화면(UI/UX) · Gate 1 구현·E2E 검증 계획

- 작성: g0-architect (Claude Opus 5.5 High), 2026-12-16
- 기준: `docs/brief_v0.3.md`(단독 기준), `docs/ORCHESTRATION.md`(교사 확정 1~7, D-004, D-005), Stage 1 실제 코드와 결과
- 2차 수정: g0-fixer-r2, 2026-12-16 — Neon 2차 교차 검수(`docs/reports/g0-review-neon.md`) 결함 1~5와 경미 항목 반영(`docs/reports/g0-fix2.md`)
  - 수합·동기화: `poc/collect-sync/schema.mjs`, `collector.mjs`, `crypto_pack.mjs`, `sync_protocol.mjs`, `projections.mjs`, `docs/gate0/03_collect_sync_poc.md`
  - 엔진·검증기: `poc/synthetic/generator.mjs`, `poc/synthetic/validator.mjs`, `poc/engine/model.mjs`, `preflight.mjs`, `solver_lns.mjs`, `solver_highs.mjs`, `docs/gate0/02_engine_benchmark.md`, `poc/engine/benchmark_results.json`
- **이 문서가 이름·상태값·수식의 단일 기준**이다. `01`, `04`, `06`은 이 문서의 절 번호를 가리키고 같은 내용을 다시 적지 않는다.
- 작성 전 직접 다시 실행해 확인한 것(2026-12-16, 이 PC): `node poc/synthetic/validator.test.mjs` → 14/14 통과·EXIT 0, `node --test poc/collect-sync/poc.test.mjs` → 53/53 통과(작성 당시). **최신(2차 수정 g0-fix2 뒤, 3회 연속): 65/65 통과·EXIT 0**(1차 회귀 F6~F8·I14~I18, 2차 회귀 I19~I22 포함), `validator.test.mjs` 14/14. 엔진 벤치마크(약 9분)는 다시 돌리지 않았고, `benchmark_results.json`의 값(`checks 422 / passed 422`, `totalBenchmarkSec 548.2`)과 02 문서 표의 숫자를 대조했다.

### 표기 규칙 (검수자가 "불일치"와 "제안"을 구분할 수 있도록)

| 표시 | 뜻 |
|---|---|
| **[PoC]** | Stage 1 코드에 **그 이름 그대로** 있음. Gate 1은 이름·뜻을 바꾸지 않는다. |
| **[G1 추가]** | Stage 1 코드에 없음. Gate 1에서 새로 만드는 **설계 제안**. 이름은 이 문서가 정한다. |
| **[미검증]** | 설계만 있고 Gate 0에서 실행·측정하지 않음. Gate 1에서 시험으로 확인해야 함. |
| **[교사 확인]** | 교육적 판단이 필요해 임시 기본값으로 두고 `06_teacher_questions.md` 또는 `01` 미확정 목록으로 넘김. |

---

## 1. 전체 구조

### 1.1 한 장 그림

```text
 ┌──────────────────────────── 정적 웹사이트(GitHub Pages 등): 프로그램 코드만 ────────────────────────────┐
 │  index.html + JS 모듈 + highs.wasm(지연 로딩)  — 학생 자료 없음, 분석·오류 수집 도구 없음, URL에 자료 없음 │
 └─────────────────────────────────────────────────────────────────────────────────────────────────────────┘
        ▼ 브라우저가 내려받아 실행 (설치 없음)
 ┌─ 담당자 PC 브라우저 ─────────────────────────────────────────────────────────────┐
 │ [화면] 준비 → 수합 현황판 → 원클릭 → 결과 현황판 → 수동 편집기 → 협의회 호스트 → 확정·출력 │
 │    │ postMessage                                                                 │
 │    ▼                                                                             │
 │ [Web Worker] 사전 점검 → JS 담금질(주력) → (필요 시) HiGHS wasm → 독립 검증기          │
 │ [메모리] Project · Collector · MergedInputSnapshot · PlanVersion (기본: 디스크 저장 안 함) │
 │ [파일] .classpack (암호화) 내보내기/가져오기, 교사용·게시용 엑셀 내보내기                   │
 └──────────────────────────────────────────────────────────────────────────────────┘
    ▲ .classpack(암호화 파일, 학교 승인 경로)        │ 협의회: 참여자용 자료만
    │                                               ├─ 같은 PC 다른 창: BroadcastChannel → 전자칠판 화면
 ┌─ 각 담임 PC 브라우저 ─┐                           └─ 다른 기기: WebRTC DataChannel [미검증] → 참여 교사 화면(읽기 전용)
 │ 배포 패키지 열기 →     │
 │ 7단계 등급·관계 입력 → │
 │ 제출 파일 내보내기     │
 └──────────────────────┘
```

### 1.2 원칙 (brief §3·§10·§11 → 구조 결정)

1. **한 프로그램, 역할별 화면.** 같은 정적 앱이 열린 파일 종류에 따라 "담당자 / 담임 / 참여 교사 / 전자칠판" 화면을 띄운다. 역할은 로그인 계정이 아니라 **가진 자료**로 결정된다(담임은 자기 반 배포 패키지만, 참여 교사는 호스트가 승인한 참여자용 자료만 가진다). 접근 제어의 근거는 화면 숨김이 아니라 **자료 최소화**(§2.11)와 **암호화**(§2.3), **수합기 검증**(§2.5)이다.
2. **호스트 상태가 유일한 기준.** 협의회 중 편성안의 기준 상태는 담당자 PC 메모리의 `PlanVersion` 하나다(brief §10.4). 참여자 화면은 그 사본이다.
3. **계산은 Worker 안에서.** 화면이 멈추지 않는다(02 §6-1: Node `worker_threads`로 300명 HiGHS 2초 실행 중 메인 스레드 10ms 타이머 129회 정상, 최장 간격 25.4ms). 취소는 `worker.terminate()`.
4. **검증은 한 곳에서.** 자동 편성 직후·모든 수동 편집 미리보기·최종 확정 직전에 **같은 독립 검증기** `poc/synthetic/validator.mjs`의 `validateHard`/`validate`를 부른다(brief §7.6). 수합 PoC의 `checkMustConstraints`는 Gate 1에서 판정용으로 쓰지 않는다(§7.4 이유).
5. **네트워크 없이도 핵심 흐름 완주.** 사전 입력(파일)·원클릭·수동 편집·확정·출력은 네트워크 0으로 동작한다. 네트워크가 필요한 것은 "다른 기기 실시간 열람" 하나뿐이다.

---

## 2. 통합 데이터 스키마

### 2.1 공통 규칙 [PoC]

| 항목 | 값 | 출처 |
|---|---|---|
| 형식 버전 | `FORMAT_VERSION = 1` (모든 자료의 `formatVersion`) | `schema.mjs` |
| 7단계 등급 | `GRADES = [-3,-2,-1,0,1,2,3]` 정수 하나. 양·음 별도 점수 항목은 스키마에서 **거부**(`UNEXPECTED_FIELD`) | `schema.mjs` |
| 등급 이름 | `GRADE_LABELS` (+3 탁월한 긍정적 영향력 / +2 긍정적 영향력 / +1 학교생활 태도 우수 / 0 일반 / -1 관심 지도 필요 / -2 지속적 지도 필요 / -3 집중 지도 필요) | `schema.mjs`, brief §5.1 |
| 성별 | `GENDERS = ['M','F']` | `schema.mjs` |
| 관계 메모 최대 길이 | `MAX_RELATION_REASON_LENGTH = 100` | `schema.mjs` |
| 결정적 직렬화 | `canonicalJSON` (키 정렬) | `schema.mjs` |
| 내용 지문 | `fingerprint` = FNV-1a 64비트 16진수. **"같은 내용인가" 비교용이며 보안 해시가 아님** | `schema.mjs` |
| 순서 무관 키 | `memberKey(ids)` = 정렬 후 `+` 연결, `relationKey(type, ids)` = `type|memberKey` | `schema.mjs` |

### 2.2 프로젝트 `Project` — 담당자 원본

**[PoC] 필드 (이름 그대로 사용):**

```text
Project = {
  kind: 'Project', formatVersion: 1,
  projectId, rosterVersion, rubricVersion,                 // 문자열, 비어 있으면 SCHEMA_INVALID
  currentClasses: [{ currentClassId, label }],             // 현재 학급 (담임 단위)
  targetClassSettings: { classIds: [...], capacities? },   // 새 학급 (2개 이상)
  students: [{ studentId, currentClassId, currentNumber, name, gender, score|null }],
  fixedAssignments: [{ studentId, targetClassId }],        // 학급 고정 (담당자만 입력)
  optionalRuleSlots: []                                    // 추가 규칙 자리 (§2.13), 지금은 강제 안 함
}
```

검증 오류 코드 [PoC] (`validateProject`): `SCHEMA_INVALID`, `UNSUPPORTED_FORMAT`, `DUPLICATE_CLASS`, `DUPLICATE_STUDENT_ID`, `UNKNOWN_CLASS`, `DUPLICATE_SEAT`(같은 반·번호 중복).

**[G1 추가] 필드 (엔진 입력에 필요하지만 `schema.mjs`에 없는 것):**

| 필드 | 형식 | 왜 필요한가 | 엔진 쪽 대응 (§2.8) |
|---|---|---|---|
| `students[].scores` | `{ [과목]: number|null }` | brief §4.2 "과목별 점수에서 교사가 고른 과목으로 기준 점수 산출". PoC `score` 하나로는 과목 누락·유효 과목 수를 판단할 수 없음 | `students[].scores` |
| `students[].excluded` | boolean (기본 false) | brief §4.1 전출 등 제외 대상 | `students[].excluded` |
| `academicSettings` | `{ enabled:boolean, subjects:[...], direction:'higher_better'|'lower_better', aggregate:'mean_of_available', minSubjects }` | `enabled`(기본 `true`, 06 질문 2에서 "성적은 쓰지 않음"이면 `false`), 원점수/석차 방향, 유효 기준 [교사 확인: 임시 `minSubjects = 3`] | `academic` |
| `targetClassSettings.classes` | `[{ classId, name, minSize, maxSize }]` | PoC의 `capacities?`는 모양이 정해지지 않았음 → Gate 1에서 **이 모양으로 확정**. `classIds`는 `classes[].classId`와 같은 순서로 계속 둔다(PoC 코드 호환) | `classes` |
| `targetClassSettings.genderRule` | `null` 또는 `{ mode:'hard', perClass:{ M:{min,max}, F:{min,max} } }` | brief §7.2 "성비는 필수로 설정한 경우만 제약" [교사 확인: 임시 `null` = 목표로만] | `genderRule` |
| `balanceSettings` | `{ weights, lambdaSum, preferSeparatePenalty, preferTogetherPenalty, bands }` | 균형 가중치 [교사 확인: 임시값 = `DEFAULT_BALANCE`] | `balance` |
| `numberingRule` | `'name_ko'` (기본) | 새 번호 규칙. PoC `projections.mjs`는 이름순(가나다) 임시 규칙 [교사 확인] | 출력 전용 |

**`score` 하나와 과목별 `scores`의 관계 (정본 결정):** 정본은 `scores` + `academicSettings`이고, 계산은 **독립 검증기의 `computeAcademic`과 같은 정의**를 쓴다(유효 = 응시 과목 수 ≥ `minSubjects`, 기준 점수 = 응시 과목 평균, 석차형은 부호를 뒤집어 비교, 누락은 0점이 아니라 "누락"). `students[].score`는 Gate 1에서 **가져오기 때 계산해 넣는 표시용 값**(유효하면 과목 평균 원값, 아니면 `null`)으로 남긴다. 그래야 참여자 집계 `scoreAvg`(`projections.mjs`, `score`가 숫자인 학생만 평균)와 검증기의 `acadMean`(유효 성적 학생만 평균)이 같은 값이 된다. 석차형이면 `scoreAvg`는 "평균 석차"이므로 화면에 "낮을수록 우수"를 함께 적는다.

**성적 미사용 모드 `academicSettings.enabled = false` [G1 추가] (06 질문 2의 4번 선택지):** 성적을 "없는 값"이 아니라 "쓰지 않는 항목"으로 다룬다. `subjects: []`만 넣어 표현하지 않는다(그러면 현재 검증기 `computeAcademic`이 전 학생을 성적 누락으로 세어 `acadMissing` 가중치가 엉뚱하게 작동한다).

| 단계 | `enabled = false`일 때 규칙 |
|---|---|
| S1 준비 | ③ 성적 가져오기 단계를 건너뛴다("성적을 쓰지 않습니다" 한 줄 표시). ④ 점검의 성적 누락·짝 없는 성적 행 점검도 건너뛴다. 나중에 켜면 ③부터 다시 한다(`rosterVersion`은 그대로, 편성은 다시 실행) |
| 어댑터·엔진 | `instance.academic = { enabled:false }`로 넘기고, 엔진은 `acadDev`·`acadTop`·`acadMid`·`acadLow`·`acadMissing` 특징을 **만들지 않는다**(가중치 0이 아니라 특징 자체 없음, §3.4) |
| 독립 검증기 | 같은 규칙으로 성적 특징·성적 누락 집계를 빼고 점수를 낸다(`objective = validatorScore` 일치 유지). `balanceReport.perClass`의 `acadMean`·`acadValid`·`acadMissing`·`bands`는 `null`로 둔다(0이 아님) |
| S4·S5·S9 화면 | 핵심 지표 표·미리보기 전후 표·편차 설명 카드(§4.4.1)·교사용 엑셀에서 **성적 열을 숨긴다**(빈 열이나 "누락 28명"을 보이지 않음). 표 아래에 "성적은 이번 편성에 쓰지 않았습니다" 한 줄 |
| 참여자·전자칠판 | `scoreAvg`를 보내지 않는다(`participantStatsLevel`과 무관하게 빠짐) |

- Stage 1 코드(검증기·엔진)에는 이 모드가 아직 없다 → §2.14 D13. Gate 1에서 검증기·엔진·어댑터를 함께 고치고 §9.3 "성적 미사용" 시험으로 확인한다.

### 2.3 학급별 배포 패키지 `ClassDistributionPackage` [PoC]

```text
{ kind:'ClassDistributionPackage', formatVersion:1, projectId, rosterVersion, rubricVersion,
  currentClassId, classLabel,
  rubric: GRADE_LABELS 사본, relationTypes: { 관계유형: 화면 이름 },
  ownStudents:   [{ studentId, currentClassId, currentNumber, name, gender }],   // OWN_CLASS_FIELDS
  otherStudents: [{ studentId, currentClassId, currentNumber, name }] }         // OTHER_CLASS_FIELDS (4항목)
```

- 성적은 넣지 않는다(담임 평가에 불필요). 다른 반 학생은 동일인 식별용 4항목만(03 테스트 B1·B2).
- 파일로 전달할 때는 `.classpack`으로 암호화한다(§2.10).
- **[G1 추가] 제외 학생(`excluded = true`, 전출 등) 규칙 — 세 곳 모두에서 뺀다:** ① `ownStudents`(자기 반 명단: 담임이 검토할 필요 없음, 미검토로 세지 않음), ② `otherStudents`(관계 상대 검색), ③ 수합기 `rosterByClass`(§2.5: 제출 검사 `MISSING_STUDENTS`·`FOREIGN_CLASS_EVALUATION`과 현황판 `rosterCount`의 기준 명단). 따라서 제외 학생 평가가 들어 있는 제출은 `UNKNOWN_STUDENT`로 거부되고, 제외 학생이 없어도 `MISSING_STUDENTS`가 나지 않는다. 엔진·검증기는 원래대로 `S`(§3.1)에서 뺀다. 배포 뒤 제외 표시를 바꾸면 명단이 바뀐 것이므로 `rosterVersion`을 올린다(옛 배포로 만든 제출은 `ROSTER_VERSION_MISMATCH`). 지금 PoC(`schema.mjs`, `collector.mjs`)에는 `excluded`가 없다 → §2.14 D6·D12.

### 2.4 담임 제출물 `HomeroomSubmission` · 평가 · 관계 [PoC]

```text
HomeroomSubmission = {
  kind:'HomeroomSubmission', formatVersion:1, projectId, rosterVersion, rubricVersion,
  currentClassId, submissionVersion (1부터, 내보낼 때마다 1 증가),
  status: 'in_progress' | 'submitted', savedAt, submittedAt|null,
  evaluations: [{ studentId, currentClassId, schoolLifeGrade, reviewed }],     // 이 4개 외 항목 금지
  relations:   [{ relationId, studentIds:[...], relationType, sourceClassId, relationReason? }],
  reviewedCount   // 참고용. 수합기는 이 값을 믿지 않고 다시 센다
}
```

- **미검토 0 ≠ 확인된 0:** `schoolLifeGrade: 0, reviewed: false`(처음 상태)와 `schoolLifeGrade: 0, reviewed: true`(교사가 확인)는 다른 자료다. `submitted`인데 `reviewed:false`가 하나라도 있으면 수합기가 `UNREVIEWED_STUDENTS`로 거부한다.
- 관계 유형 `RELATION_TYPES` [PoC] — 이 7개 이름을 그대로 쓴다:

| `relationType` | family | strength | arity | 화면 이름 | brief §6 대응 |
|---|---|---|---|---|---|
| `must_separate` | separate | must | pair | 필수 분리(절대분리) | 필수 분리 |
| `prefer_separate` | separate | prefer | pair | 분리 권장 | 분리 권장 |
| `mutual_negative` | separate | prefer | pair | 상호 부정적 영향 | 상호 부정적 영향 |
| `prefer_together` | together | prefer | pair | 동반 배정 권장 | 동반 배정 권장 |
| `must_together` | together | must | pair | 필수 동반 | 필수 동반 |
| `separate_group` | separate | must | group(2명 이상) | 분리 그룹(모두 다른 반) | §6 "분리 그룹" |
| `together_group` | together | must | group(2명 이상) | 동반 그룹(모두 같은 반) | §6 "같은 반 묶음" |

  "특정 학급 고정"은 관계가 아니라 `Project.fixedAssignments`이며 담당자만 입력한다(담임 화면에는 "고정 요청" 메모 기능을 두지 않는다 — 고정은 학교 결정이므로).
- A-B 분리, B-C 분리는 A-C 분리를 뜻하지 않는다(전이 추론 없음, 03 §5.3, 검증기 `validateHard` 쌍 단위 검사).
- `relationReason`은 100자 이하 짧은 메모만, 담당자 PC 밖으로 나가지 않는다. 받을지 말지는 [교사 확인](01 미확정 목록).

### 2.5 수합기 `Collector` 출력 [PoC]

**제출물 검사 순서와 거부 코드** (하나라도 걸리면 그 제출 전체 거부, 기존 자료 그대로 — 03 §5.2):

| 순서 | 검사 | 코드 |
|---:|---|---|
| 1 | 구조·형식 | `SCHEMA_INVALID`, `INVALID_GRADE`, `UNEXPECTED_FIELD`, `UNKNOWN_RELATION_TYPE`, `SELF_RELATION`, `WRONG_PAYLOAD_TYPE` |
| 2 | 프로젝트·명단·평가 기준 버전 | `PROJECT_MISMATCH`, `ROSTER_VERSION_MISMATCH`, `RUBRIC_VERSION_MISMATCH` |
| 3 | 학급 | `UNKNOWN_CLASS` |
| 4 | 평가 대상 | `FOREIGN_CLASS_EVALUATION`, `UNKNOWN_STUDENT`, `DUPLICATE_EVALUATION`, `MISSING_STUDENTS` |
| 5 | 관계 | `FOREIGN_SOURCE_CLASS`, `RELATION_WITHOUT_OWN_STUDENT`, `UNKNOWN_STUDENT`, `DUPLICATE_RELATION_ID` |
| 6 | 미검토 | `UNREVIEWED_STUDENTS` |
| 7 | 버전 | `STALE_SUBMISSION_VERSION`(낮은 버전) / `VERSION_CONFLICT`(같은 버전 다른 내용) / `DUPLICATE_SUBMISSION`(같은 버전 같은 내용, 무해·수락) |

수락은 `ACCEPTED`. 같은 학급의 새 버전이 수락되면 그 학급의 이전 기여 전체를 대체한다.

**현황판 `dashboard()` 반환값:**

```text
{ totalClasses, submittedCount,
  classes: [{ currentClassId, label, rosterCount, reviewedCount, relationCount, status,
              submissionVersion, savedAt, submittedAt, lastReceivedAt, errors:[{code, submissionVersion, receivedAt}] }],
  notSubmittedClasses, conflicts, warnings, resolutionIssues, relationCount,
  readyForOneClick,                                  // blockers 가 0건일 때만 true
  blockers: [{ code:'NOT_SUBMITTED', classes }, { code:'OPEN_CONFLICTS', conflictKeys },
             { code:'INCONSISTENT_RESOLUTIONS', issues }] }   // 해소 결정끼리 모순 (g0-fix 추가)
```

**충돌 `conflicts[]`:** `{ conflictKey, kind:'OPPOSITE_REQUIREMENTS', severity:'hard'|'soft', studentIds, relationKeys, sources, status:'open'|'resolved'|'inconsistent', resolution }` — 반대 방향(분리 계열 vs 동반 계열) 요구는 **자동으로 고르지 않는다**. `severity:'hard'` = 양쪽 모두 필수.
**경고 `warnings[]`:** `{ code:'STRENGTH_MISMATCH', pairKey, family, relationTypes }` — 같은 방향·다른 강도(예: 필수 분리 + 분리 권장)는 둘 다 보존, 막지 않음.
**해소 `resolveConflict(conflictKey, { keepRelationKeys, resolvedBy, note, resolvedAt })`:** 결정자 이름 필수(`RESOLVER_REQUIRED`), 남길 관계에 반대 방향이 섞이면 `RESOLUTION_STILL_CONFLICTS`, 그 밖 `UNKNOWN_CONFLICT`, `INVALID_RESOLUTION`. 남기지 않은 관계는 지우지 않고 스냅샷에 `status:'excluded_by_resolution'`으로 남는다. 해소 뒤 관련 제출이 바뀌면 결정이 무효가 되어 다시 `open`.
**결정끼리의 일관성 [PoC, g0-fix]:** 충돌은 학생 **쌍** 단위지만 관계는 **그룹** 단위일 수 있다(예: 분리 그룹 A·B·C는 A·B 충돌과 A·C 충돌에 모두 걸림). 그래서 한 관계를 어떤 결정은 "남김", 다른 결정은 "제외"로 정하면 모순이다.
- `resolveConflict`는 이미 유효한 다른 결정과 모순되면 저장하지 않고 `RESOLUTION_CONTRADICTS_PRIOR`(+ `contradictions[{relationKey, keptBy[], excludedBy[]}]`, `impact`)로 거부한다. 성공하면 `{ ok:true, impact }`.
- `previewResolution(conflictKey, { keepRelationKeys })`: 저장하지 않고 `impact.excludedRelations[{relationKey, relationType, studentIds, droppedPairs, pairsOutsideConflict}]`와 `contradictions`를 돌려준다. S3은 확정 전에 이것을 보여 준다(예: "분리 그룹 A·B·C를 빼면 이 충돌과 상관없는 **B·C 분리도 함께 사라집니다**").
- `withdrawResolution(conflictKey)`: 결정 철회(그 충돌은 다시 `open`). 두 결정을 함께 바꿀 때 중간 단계가 모순이 되어 막히는 것을 푼다(없으면 `NO_RESOLUTION`).
- 제출 변경으로 무효였던 옛 결정이 다시 유효해져 모순이 생기는 경우까지 `merge()`가 매번 다시 검사한다: 관련 충돌은 `status:'inconsistent'`, 모순된 결정은 **어느 쪽도 적용하지 않아 관계를 `active`로 유지**(필수 조건을 몰래 빼지 않는 안전 쪽), `merge().resolutionIssues`·blocker `INCONSISTENT_RESOLUTIONS`로 원클릭·스냅샷을 막는다(03 테스트 F6~F8).

### 2.6 통합 입력 스냅샷 `MergedInputSnapshot` · 정규화 관계 [PoC]

```text
MergedInputSnapshot = {
  kind:'MergedInputSnapshot', formatVersion:1,
  snapshotId: 'snap-<contentHash>', projectId, rosterVersion, rubricVersion, createdAt,
  adoptedSubmissions: [{ currentClassId, submissionVersion, contentHash, submittedAt }],
  evaluations: [{ studentId, currentClassId, schoolLifeGrade, reviewed }],   // studentId 순
  relations: [NormalizedRelation], conflictResolutions: [...], warnings: [...],
  fixedAssignments: [{ studentId, targetClassId }], contentHash }

NormalizedRelation = { relationKey, relationType, family, strength, studentIds(정렬),
  status: 'active' | 'excluded_by_resolution',
  sources: [{ sourceClassId, submissionVersion, relationId }] }   // 비어 있으면 SCHEMA_INVALID
```

- `createSnapshot()`은 `readyForOneClick = false`이면 `{ ok:false, code:'NOT_READY', blockers }`를 돌려준다. ⚠ 이 `NOT_READY`는 **수합 준비 미완료**(미제출·열린 충돌)이고, 엔진의 `NOT_READY`(미검토 등급, §2.12)와 이름이 같지만 뜻이 다르다. Gate 1 화면은 두 경우를 다른 문장으로 안내한다(§4.3).
- 스냅샷은 얼려 두며(`deepFreeze`), `contentHash`는 `createdAt`을 빼고 계산하므로 같은 입력이면 같은 `snapshotId`가 나온다(03 테스트 H5: 파일 놓는 순서 3가지에 같은 지문).

### 2.7 편성안 `PlanVersion` · 최신성 · 생성 기록

**[PoC]** `PlanVersion = { kind:'PlanVersion', planId, snapshotId, version(0 이상 정수, 단조 증가), assignment:{ studentId: newClassId }, status:'draft'|'confirmed', createdAt }`
**[PoC]** 수합기 기록 `{ plan(얼림), isStale, staleReasons:[{ code:'NEWER_SUBMISSION', currentClassId, snapshotVersion, latestVersion } | { code:'CONFLICT_RESOLUTION_CHANGED' }] }` — 편성안 본문은 **절대 자동으로 바뀌지 않는다**. 확정본도 표시만 한다.

**[G1 추가] 편성 생성 기록 `PlanGeneration`** (재현용, brief §7.5):

```text
PlanGeneration = {
  planId, snapshotId, candidateLabel: 'A'|'B'|..., createdAt,
  engine: 'lns' | 'highs' | 'zigzag' | 'lns+highs_bound',
  engineVersion, seed, timeLimitSec, extraTimeLimitSec, diversityD,
  instanceHash,            // §2.8 어댑터로 만든 엔진 입력의 fingerprint
  balanceSettingsHash,
  status: 'OPTIMAL'|'FEASIBLE',      // 후보로 저장되는 것은 유효안뿐
  objective,                // 엔진 목적값
  validatorScore,           // 독립 검증기 balanceScore — objective 와 다르면 저장 거부(버그 신호)
  bound|null, gap|null,     // HiGHS 하한이 있을 때만
  validation: { valid:true, violationCount:0, warnings:[...code] } }
```

**[G1 추가] 변경 기록 `ChangeLogEntry`** (brief §9.3 — 관계 사유는 넣지 않는다):

```text
ChangeLogEntry = { planId, fromVersion, toVersion, at, actor:'host',
  op: { command:'SWAP'|'MOVE', studentIds:[...], toClassIds:[...], fromClassIds:[...], undoOfVersion? },
  validation: { valid:true, scoreBefore, scoreAfter, newWarnings:[...code] } }
```

**[G1 추가] 상태 전환:** `draft` → (확정 조건 §4.7 충족 + 명시적 확정) → `confirmed`. `confirmed` 편성안은 다시 고칠 수 없다. 바꾸려면 "복제"로 새 `planId`(`draft`)를 만든다. 입력이 바뀌어 `isStale = true`가 되면 "최신 입력으로 재검증(재기준화)" 버튼이 **같은 배정**으로 새 `planId`를 만들고 최신 `snapshotId`에 연결한 뒤 검증한다(통과하면 그대로 협의 계속, 실패하면 위반 목록 표시 → 담당자가 수동 수정 또는 재편성 선택). 옛 편성안은 지우지 않는다.

### 2.8 엔진 입력 `ca-instance/0.1` 과 어댑터 (가장 중요한 연결부)

Stage 1은 두 작업자가 **서로 다른 자료 모양**을 만들었다. 엔진·검증기는 `generator.mjs`의 `ca-instance/0.1` 형식을, 수합은 `schema.mjs` 형식을 쓴다. 둘 다 이름을 바꾸지 않고, Gate 1에 **변환기 하나**(`core/adapter/toEngineInstance.mjs`, [G1 추가])를 둔다. 엔진·검증기는 이 변환 결과만 받는다.

**엔진 입력 형식 [PoC] (`generator.mjs` 머리 주석):**

```text
instance = { schemaVersion:'ca-instance/0.1',
  classes: [{ classId, name, minSize, maxSize }], currentClasses: [currentClassId...],
  genderRule: null | { mode:'hard', perClass:{ M:{min,max}, F:{min,max} } },
  academic: { subjects, direction:'higher_better'|'lower_better', aggregate:'mean_of_available', minSubjects },
  students: [{ studentId, currentClassId, currentNumber, name, gender, schoolLifeGrade, gradeReviewed, scores, excluded }],
  relations: [{ relationId, type:'MUST_SEPARATE'|'MUST_TOGETHER'|'PREFER_SEPARATE'|'PREFER_TOGETHER',
                members:[...], groupKind:'pair'|'clique', sourceClassId }],
  fixed: [{ studentId, classId }], balance: {...} }
```

**변환표 `Project` + `MergedInputSnapshot` → `instance`:**

| 엔진 필드 | 가져오는 곳 | 변환 규칙 |
|---|---|---|
| `classes[]` | `targetClassSettings.classes` [G1 추가] | 그대로 |
| `currentClasses` | `Project.currentClasses[].currentClassId` | ID 목록 |
| `genderRule` | `targetClassSettings.genderRule` [G1 추가] | 그대로 (`null` = 목표로만) |
| `academic` | `academicSettings` [G1 추가] | 그대로 |
| `students[].studentId/currentClassId/currentNumber/name/gender` | `Project.students[]` | 그대로 |
| `students[].schoolLifeGrade` | `snapshot.evaluations[].schoolLifeGrade` | `studentId`로 연결. **평가가 없는 학생은 0으로 채우지 않는다** → 어댑터가 `MISSING_EVALUATION` 오류로 멈춤 |
| `students[].gradeReviewed` | `snapshot.evaluations[].reviewed` | 이름만 다름 (`reviewed` ↔ `gradeReviewed`) |
| `students[].scores` / `excluded` | `Project.students[]` [G1 추가] | 그대로 (`excluded` 기본 false) |
| `relations[]` | `snapshot.relations` 중 `status === 'active'`만 | 아래 유형 표. `members` = `studentIds`, `relationId` = `relationKey`(정규화 키를 그대로 ID로 사용 → 진단 결과를 원래 관계로 되짚을 수 있음), `sourceClassId` = `sources[0].sourceClassId` |
| `fixed[]` | `snapshot.fixedAssignments[]` | `targetClassId` → `classId` (이름만 다름) |
| `balance` | `balanceSettings` [G1 추가] | 그대로 (기본 `DEFAULT_BALANCE`) |

| `relationType` (수합) | `type` (엔진) | `groupKind` |
|---|---|---|
| `must_separate` | `MUST_SEPARATE` | `pair` |
| `separate_group` | `MUST_SEPARATE` | `clique` (구성원 전원이 서로 다른 반) |
| `must_together` | `MUST_TOGETHER` | `pair` |
| `together_group` | `MUST_TOGETHER` | `clique` |
| `prefer_separate` | `PREFER_SEPARATE` | `pair` |
| `mutual_negative` | `PREFER_SEPARATE` | `pair` (엔진·검증기는 권장 분리와 같게 처리. 화면 이름은 원래 유형으로 표시) |
| `prefer_together` | `PREFER_TOGETHER` | `pair` |

- 어댑터 시험 [G1 추가]: ① 03의 E2E 자료(136명 5반/6반, 300명 10반)를 변환해 `preflight`가 `OK`, ② 7개 유형이 각각 맞는 `type/groupKind`로 바뀜, ③ `excluded_by_resolution` 관계는 빠짐, ④ 평가 누락 학생이 있으면 멈춤, ⑤ 같은 입력 → 같은 `instanceHash`.
- **역변환은 없다.** 엔진 결과 `assignment`(`{studentId: classId}`)는 `PlanVersion.assignment`와 모양이 같아 그대로 쓴다.

### 2.9 엔진 결과 [PoC]

```text
{ engine:'lns'|'highs'|'zigzag', status, diagnosis?, candidates:[{ status, objective, assignment, elapsedMs, gap?, bound? }],
  timings:{ preflightMs, firstFeasibleMs?, totalMs } }
diagnosis = { source:'preflight', issues:[{ severity:'error'|'not_ready', code, message, studentIds?, relationId? }] }
          | { source:'lns', code:'NO_FEASIBLE_FOUND_IN_TIME', message }
          | { source:'zigzag', code:'REPAIR_FAILED'|'INTERNAL', message }
          | { source:'solver', code:'SOLVER_PROVEN_INFEASIBLE', conflict:[relationId...], partial?, partialReasons?, note?, ms }
```

### 2.10 암호화 파일 `.classpack` [PoC]

- 형식: `[매직 "CLASSPACK" 9바이트][형식 버전 1바이트][머리글 길이 2바이트][머리글 JSON][AES-GCM 암호문+태그]`, 머리글 `{ alg:'AES-256-GCM', kdf:'PBKDF2-SHA256', iter:600000, salt, iv, kc, payloadType, createdAt }` — 학생 정보 없음, 머리글 전체를 AAD로 묶음.
- 오류: `NOT_CLASSPACK`, `UNSUPPORTED_FORMAT`, `CORRUPT_HEADER`, `WRONG_PASSWORD`, `TAMPERED_OR_CORRUPTED`, `BAD_KDF_PARAMS`, `UNSUPPORTED_PAYLOAD`, `PAYLOAD_INVALID`, `WEAK_PASSWORD`(8자 미만).
- `PAYLOAD_TYPES` [PoC] = `HomeroomSubmission`, `ClassDistributionPackage`. **[G1 추가]** `ProjectWorkspace`(담당자 작업 저장 파일: `Project` + 받은 제출물 + 해소 결정 + 스냅샷 + 편성안·생성 기록·변경 기록). 같은 암호화 함수를 쓰고, 열 때 `validateProject` 등 스키마 검사를 다시 한다(brief §11 손상 파일 처리).
- 지켜 주는 것: 기밀성·무결성. 지켜 주지 못하는 것: **보낸 사람 증명**(같은 비밀번호를 아는 사람끼리). 다른 반 평가 끼워 넣기는 암호화가 아니라 수합기 명단 대조(§2.5)가 막는다.

### 2.11 협의회 메시지와 역할별 자료 [PoC]

**메시지 `MSG`:** `JOIN_REQUEST`, `JOIN_PENDING`, `JOIN_REJECTED`, `WELCOME`, `DELTA`, `DELTA_BATCH`, `SNAPSHOT`, `RESYNC_REQUEST`, `COMMAND`, `COMMAND_REJECTED`, `HEARTBEAT`, `SESSION_ENDED`, `ERROR`, `LEAVE`.
**보안 값:** `sessionId` 128비트 무작위, 참여 코드 6자리(헷갈리는 글자 제외 32글자 알파벳), 10분 만료(`joinCodeTtlMs`), 5번 틀리면 교체(`maxFailedJoins`), 승인 후 개인 토큰 256비트(연결에 묶임), 변경분 기록 창 50개(`logWindow`), 참여자 빈 버전 대기 1.5초(`gapTimeoutMs = 1500`) 후 재동기화. 상태 지문 `stateHash = assignmentHash(version, assignment)`. 참여자 `COMMAND`는 모두 `FORBIDDEN_READ_ONLY`.

**`DELTA` 모양 [PoC]:** `{ type:'DELTA', baseVersion, version, op:{ command:'SWAP', studentIds:[A,B], toClassIds:[B반,A반] }, changes:{ assignment, classStats, constraintSummary }, stateHash }` — `op.studentIds`와 `op.toClassIds`가 **이미 배열**이므로 묶음 이동·교환(§7)은 모양을 바꾸지 않고 담을 수 있다. **[G1 추가]** `op.command`에 `'MOVE'`를 더하고, 되돌리기는 `op.undoOfVersion`(숫자)을 덧붙인 **새 버전**으로 보낸다(버전을 거꾸로 돌리지 않음 — 참여자의 "같은 버전 이하 무시" 규칙과 충돌하지 않게). `undoOfVersion`은 `WIRE_ENVELOPE_KEYS`/누출 검사 허용 목록에 명시적으로 추가해야 한다.

**역할별 자료 (허용 목록 방식, `projections.mjs`):**

| 화면 | 함수 | 들어가는 것 | 절대 안 들어가는 것 |
|---|---|---|---|
| 호스트(담당자) | 투영 없음 (`hostState` 원본) | 전체. **네트워크로 보내지 않음** | — |
| 참여 교사 | `participantSnapshot` / `participantChanges` | `kind:'ParticipantView'`, `planId`, `planVersion`, `classIds`, `students[{studentId,name,gender,currentClassId,currentNumber}]`, `assignment`, `classStats{cid:{total,male,female,gradeCounts,positiveCount,negativeCount,P,N,scoreAvg,scoreValidCount,scoreMissing}}`, `constraintSummary{mustViolationCount,preferSatisfiedCount,preferTotalCount}` | 개별 등급·성적, 관계, 관계 사유, 검토 여부 |
| 전자칠판 기본 | `boardView(level:'aggregate')` | `kind:'BoardView'`, `level`, `planVersion`, `classes[{classId,total,male,female}]`, `lastChange{changedClassIds}` | 이름, 등급(개별·집계), 성적, 관계 |
| 전자칠판 이름 | `boardView(level:'names')` (교사 승인 시) | 위 + 학급별 `students[{name}]` | 등급(개별·집계), 성적, 관계 |
| 교사용 엑셀 | `teacherExcelRows` | `newClassId,newNumber,name,gender,currentClassId,currentNumber` (+ 승인 시 `schoolLifeGrade`·`score`만) | 관계·사유 (승인으로도 추가 불가) |
| 게시용 엑셀 | `publicExcelRows` | `newClassId,newNumber,name` | 그 밖 전부 |

- 누출 검사기 `scanForLeaks(data, profile)` [PoC]의 4개 기준 `participant`/`board`/`publicExcel`/`teacherExcel`을 Gate 1 모든 출력 시험에 그대로 붙인다. 새 항목은 허용 목록에 명시적으로 넣어야만 통과한다.
- ⚠ **집계 추론 위험 [교사 확인]:** 참여자 `DELTA`에 바뀐 두 학급의 `gradeCounts`·`scoreAvg`가 함께 가므로, 교환 전후를 빼면 교환한 학생의 등급을 계산으로 알 수 있다(03 §7.2). Gate 1은 설정 `participantStatsLevel`([G1 추가]: `'full'` = 지금 PoC / `'sizeGender'` = `total·male·female`만)로 둘 다 지원하고, **교사 답이 오기 전 기본값은 더 안전한 `'sizeGender'`**로 둔다(06 질문 3).

### 2.12 상태값 전체 목록 (같은 이름, 다른 뜻 주의)

| 무엇의 상태 | 값 | 출처 |
|---|---|---|
| 학급 제출 (현황판) | `not_started`, `in_progress`, `submitted`, `error` | `SUBMISSION_STATUS` [PoC] |
| 제출물 자체 | `in_progress`, `submitted` | `validateSubmissionShape` [PoC] |
| 관계 (스냅샷 안) | `active`, `excluded_by_resolution` | `collector.mjs` [PoC] |
| 충돌 | `open`, `resolved`, `inconsistent`(다른 해소 결정과 모순 — 차단) / 심각도 `hard`, `soft` | `collector.mjs` [PoC] |
| 스냅샷 만들기 실패 | `NOT_READY` + blockers `NOT_SUBMITTED`, `OPEN_CONFLICTS`, `INCONSISTENT_RESOLUTIONS` | `createSnapshot` [PoC] — **수합 준비 미완료** |
| 사전 점검 | `OK`, `NOT_READY`(`UNREVIEWED_GRADES`), `INFEASIBLE` | `preflight` [PoC] — **엔진 입력 준비 미완료** |
| 엔진 결과 | `OPTIMAL`, `FEASIBLE`, `INFEASIBLE`, `UNKNOWN`, `NOT_READY` | 02 §3-3 [PoC] |
| 편성안 | `draft`, `confirmed` (+ 별도 표시 `isStale`) | `PlanVersion` [PoC] |
| 협의회 세션(호스트) | `open`, `ended` | `HostSession.status` [PoC] |
| 협의회 참여자 | `idle`, `joining`, `pending`, `rejected`, `synced`, `resyncing`, `disconnected`, `ended` (+ 화면용 `display()` = `{status, isLive, verifying, behind, version, lastSyncAt, lastChange, lastError, view}`) | `ParticipantClient` [PoC] |

**협의회 참여자 상태 전이와 "실시간" 표시 [PoC, g0-fix 개정]:**

| 상태 | 들어가는 때 | 받는 메시지 (그 밖은 무시하고 `stats.ignoredControl` 증가) | `isLive` |
|---|---|---|---|
| `joining` | `join()` 호출 | `JOIN_PENDING`→`pending`, `JOIN_REJECTED`→`rejected`, `WELCOME`→검증 | 거짓 |
| `pending` | `JOIN_PENDING` (오직 `joining`에서) | `JOIN_REJECTED`, `WELCOME` | 거짓 |
| `resyncing` | `WELCOME` 수신 직후, 재접속, 상태 지문 불일치, 빈 버전 시간 초과, 하트비트가 더 새 버전을 알림 | `SNAPSHOT`·`DELTA_BATCH`·`HEARTBEAT`(재동기화 응답), `DELTA` | **거짓** (확인 전) |
| `synced` | **지금 기다리는 재동기화 요청의 응답**(요청 번호 `reqId` 일치)이 상태 지문까지 맞고 알려진 더 새 버전이 없음: 지문이 맞는 `SNAPSHOT`, 요청 당시 버전보다 진전된 `DELTA_BATCH`, 같은 버전·같은 지문의 `HEARTBEAT` 응답. 또는 참여 승인 `WELCOME`. 판정은 `_tryVerify` 한 곳 | `DELTA`, `HEARTBEAT`, `SNAPSHOT`(버전이 낮으면 무시) | 참 — 단 보관 중인 빈 버전이 있거나 호스트가 더 새 버전을 알렸으면(`behind`) 거짓 |
| `disconnected` | 연결 끊김 | — | 거짓 |
| `ended` | `SESSION_ENDED` | 모두 무시 | 거짓 |

- **참여 단계 메시지는 단계가 맞을 때만 받는다:** 승인 뒤 늦게·중복으로 온 `WELCOME`은 버전·토큰·화면을 되돌리지 못하고, `JOIN_PENDING`·`JOIN_REJECTED`(예: 호스트의 `ALREADY_JOINED`)는 상태를 바꾸지 못한다. 토큰이 없는(승인 전) 참여자는 `SNAPSHOT`을 무시한다.
- **상태 지문을 먼저 확인한다:** `SNAPSHOT`/`WELCOME`은 지문이 맞아야 화면에 올리고, `DELTA`는 사본에 먼저 적용해 지문이 맞을 때만 반영한다. 틀리면 이전 화면·버전을 그대로 두고, **임시 저장도 하지 않고**, `resyncing`으로 바꾼 뒤 버전 번호를 믿지 않는 전체 스냅샷(`haveVersion:-1`)을 요청한다. 같은 상대가 계속 틀리면 즉시 재요청은 `maxAutoMismatchRetries = 3`회까지, 그 뒤는 `tick()`의 느린 재시도(1.5초)만 한다(무한 왕복 방지, `lastError:'STATE_HASH_MISMATCH'`).
- **재동기화 응답이 사라지면** `resyncing`이 `gapTimeoutMs`(1.5초) 넘게 이어질 때 `tick()`이 다시 요청한다.
- **요청 번호 `reqId` (2차 수정에서 구현, g0-fix2):** 참여자는 `RESYNC_REQUEST`마다 번호를 붙이고(`reqId`, 연결마다 1씩 증가), 호스트는 응답(`SNAPSHOT`·`DELTA_BATCH`·`HEARTBEAT`)에 그 번호를 그대로 돌려준다(`WIRE_ENVELOPE_KEYS`에 `reqId` 추가). **가장 최근 요청의 응답만** 최신 확인 근거가 된다. 늦게·중복으로 온 옛 응답, 끊기기 전 요청의 응답(끊기면 기다리던 요청을 지움), 방송 하트비트, 번호 없는 스냅샷은 자료가 맞으면 화면에 반영할 수는 있어도 `synced`로 올리지 못한다(`stats.unconfirmedResponses` 증가, 03 테스트 I15·I21).
- **알려진 최신 버전은 낮추지 않는다:** `knownHostVersion`은 하트비트·변경분·스냅샷에서 본 버전 중 **가장 높은 값**만 남긴다. 예: 하트비트로 v3을 안 뒤 늦은 v2 `SNAPSHOT`이 와도 v3 기억을 지우지 않으므로 `isLive=false`, `resyncing` 유지, `tick()` 재요청이 살아 있다(Neon 결함 1, 03 테스트 I19). 같은 지문의 늦은 v2 하트비트도 `synced`로 올리지 못한다(I21).
- **묶음 응답은 진전이 있어야 한다:** 호스트는 요청 버전(`haveVersion`)보다 큰 변경분만 묶어 보내므로, 요청 당시 버전 이하만 든 `DELTA_BATCH`(빈 묶음, 이미 받은 v1·v2만 든 묶음 — 같은 버전 정상 지문 중복 포함)는 확인하지 않는다. 마지막 변경분 버전 > 요청 당시 버전, 그 버전·지문이 지금 화면과 같고, 빈 버전·알려진 더 새 버전이 없어야 한다(Neon 결함 2, 03 테스트 I18·I20).
- **위조·오류 하트비트의 큰 버전 바로잡기:** 호스트 버전은 한 세션 안에서 줄지 않으므로, **요청을 보낸 뒤 받은 그 요청의 응답**이 알려 주는 호스트 버전보다 큰 "요청 전에 알던 버전"은 거짓으로 보고 잊는다. 요청을 보낸 **뒤**에 알게 된 버전은 응답보다 새 것일 수 있어 남긴다(경합 방지). 번호 없는 스냅샷으로는 바로잡지 않는다(03 테스트 I22).
- **남은 한계:** 1차 수정 때 적어 둔 "요청 번호 없음" 한계는 2차 수정에서 위와 같이 닫았다. 남은 것은 ① 응답이 1.5초보다 계속 늦게 오는 망에서는 매번 새 요청이 옛 요청을 대체해 확인이 늦어질 수 있음(`gapTimeoutMs`는 현장 망에서 조정 — Gate 1 현장 시험), ② `synced` 상태에서 방송 하트비트가 끊기면 다음 하트비트 전까지는 뒤처짐을 모름(하트비트 주기만큼의 지연, 화면에 마지막 동기화 시각 표시).

엔진 상태의 뜻 (화면 문장은 §4.3):

| 상태 | 뜻 | 낼 수 있는 곳 |
|---|---|---|
| `OPTIMAL` | 더 좋은 안이 없음을 수학적으로 증명 | HiGHS만. 실제 규모 벤치마크에서는 한 번도 안 나옴(12명/3반 축소 사례에서만 확인) |
| `FEASIBLE` | 필수 조건을 모두 지킨 안(최선 증명 아님) | 모든 엔진 |
| `INFEASIBLE` | 필수 조건을 동시에 지키는 안이 **없음**을 증명 | 사전 점검, HiGHS |
| `UNKNOWN` | 시간 안에 못 찾음. **불가능하다는 뜻 아님** | 모든 엔진 |
| `NOT_READY` | 미검토 등급이 있어 시작 안 함 | 사전 점검 |

### 2.13 추가 규칙 확장 자리 `optionalRuleSlots` [PoC 이름] / 내용 [G1 추가]

- **이름에 관한 정정:** 작업 명세(`gate0-w3-architect.md` §4-4)는 `optionalRules`라고 썼지만, Stage 1 코드(`schema.mjs`, `fixtures.mjs`)의 실제 필드 이름은 **`optionalRuleSlots`**이다. 코드 이름을 정본으로 쓴다.
- Gate 1 모양(강제하지 않음):

```text
optionalRuleSlots: [{
  ruleId, ruleType: 'special_education_spread' | 'twins' | 'homonym_separate' | 'emotional_support' | 'sibling' | 'origin_school_spread',
  enabled: false,                 // Gate 1 에서는 항상 false — 화면에 "나중에 추가" 표시만
  strength: 'prefer' | 'must',    // 켜는 시점에 교사가 결정
  studentIds: [...],              // 대상 (민감할 수 있으므로 담당자 PC 밖으로 나가지 않음)
  params: {} }]
```

- Gate 1 엔진·검증기·어댑터는 `enabled:false`인 항목을 **읽기만 하고 무시**한다. `enabled:true`가 들어오면 어댑터가 `OPTIONAL_RULE_NOT_SUPPORTED`로 멈춘다(몰래 무시하지 않음). 켜는 작업은 Gate 2 이후 교사 결정으로 한다(교사 확정 6).
- 이 항목은 배포 패키지·참여자·전자칠판·엑셀 어디에도 나가지 않는다(누출 검사 금지 목록에 `optionalRuleSlots` 추가).

### 2.14 Stage 1 사이의 알려진 차이 (Gate 1에서 맞출 것 — 지금 코드는 고치지 않음)

| # | 차이 | 어디 | Gate 1 처리 |
|---|---|---|---|
| D1 | 관계 표현: 7개 소문자 `relationType` + `studentIds` vs 4개 대문자 `type` + `members` + `groupKind` | `schema.mjs` vs `generator.mjs` | 어댑터 §2.8 |
| D2 | `reviewed` vs `gradeReviewed` | 같음 | 어댑터 §2.8 |
| D3 | `fixedAssignments[].targetClassId` vs `fixed[].classId` | 같음 | 어댑터 §2.8 |
| D4 | 새 학급 정원: `targetClassSettings.capacities?`(모양 미정) vs `classes[].minSize/maxSize` | 같음 | `targetClassSettings.classes` 추가 §2.2 |
| D5 | 성적: `score` 하나 vs `scores{과목}` + `academic.minSubjects`. 집계 `scoreAvg`와 검증기 `acadMean`의 계산이 다름 | `projections.mjs` vs `validator.mjs` | `scores` 정본, `score`는 파생 표시값 §2.2 |
| D6 | `excluded`, `genderRule`, `balance`가 수합 쪽에 없음 | `schema.mjs` | §2.2 추가 |
| D7 | 협의회 교환 판정 `checkMustConstraints`는 정원·필수 성비를 검사하지 않음(관계·고정만) | `projections.mjs` | 판정은 `validateHard`로 대체 §7.4 (`HostSession`의 `canApply` 주입 자리 사용) |
| D8 | 참여자 집계 `computeClassStats`는 평가가 없는 학생을 `?? 0`으로 셈 | `projections.mjs` | 스냅샷은 모든 학생 평가를 가지므로 실제로는 안 일어나지만, Gate 1은 평가 누락 시 오류로 처리 |
| D9 | 합성 자료 생성기가 둘(`poc/synthetic/generator.mjs`, `poc/collect-sync/fixtures.mjs`) | 두 폴더 | Gate 1 시험 자료는 하나로 합침 §8 |
| D10 | `NOT_READY`가 두 뜻 | §2.12 | 화면 문장 분리 §4.3 |
| D11 | `optionalRules`(명세) vs `optionalRuleSlots`(코드) | §2.13 | 코드 이름 사용 |
| D12 | 제외 학생: `ClassDistributionPackage`의 `ownStudents`·`otherStudents`, 수합기 `rosterByClass`가 `excluded`를 모름(반 학생 전원을 넣음) | `schema.mjs`, `collector.mjs` | §2.3 규칙대로 세 곳 모두에서 제외 + §9.3 "제외 학생" 시험 |
| D13 | 성적 미사용 모드(`academicSettings.enabled = false`)가 없음: `subjects: []`면 전 학생이 성적 누락으로 집계됨 | `validator.mjs` `computeAcademic`, `model.mjs` `academicOf` | §2.2 성적 미사용 모드 규칙대로 엔진·검증기·화면 함께 + §9.3 "성적 미사용" 시험 |

---

## 3. 제약조건과 목적함수 (수식 명세)

엔진(`model.mjs`·`solver_*.mjs`)과 독립 검증기(`validator.mjs`)는 **코드를 공유하지 않고 같은 정의를 각자 구현**한다. 벤치마크의 모든 유효안에서 엔진 목적값 = 검증기 점수였다(02 §4). 아래 수식은 두 코드에서 그대로 옮긴 것이다.

### 3.1 기호

- 학생 집합 `S` = `excluded`가 아닌 학생. 새 학급 집합 `C`, 학급 수 `k = |C|`.
- **묶음(unit) `U`:** `MUST_TOGETHER`(쌍·그룹 모두) 관계로 이어진 학생들의 **연결 요소**(Union-Find). 관계가 없는 학생은 혼자 한 묶음. 묶음 크기 `|u|`.
- 결정 변수 `x[u,c] ∈ {0,1}` (묶음 u가 학급 c에 배정). 학생 배정은 `x[i,c] = x[u(i),c]`.
- 등급 `g_i ∈ {-3..3}`, 성별 `m_i = 1`(남) / 0.

### 3.2 필수 조건 (Hard) — 벌점으로 바꾸지 않음, 자동 완화 없음

| # | 조건 | 수식 | 검증기 위반 코드 |
|---|---|---|---|
| H1 | 학생마다 정확히 한 반 | `Σ_c x[u,c] = 1  ∀u` | `MISSING_ASSIGNMENT`, `DUPLICATE_ASSIGNMENT`, `UNKNOWN_STUDENT`, `UNKNOWN_CLASS`, `EXCLUDED_ASSIGNED` |
| H2 | 정원 | `minSize_c ≤ Σ_u |u|·x[u,c] ≤ maxSize_c  ∀c` | `CAPACITY_VIOLATION` |
| H3 | 필수 분리(쌍·그룹) | 관계의 서로 다른 두 구성원 i,j마다 `x[u(i),c] + x[u(j),c] ≤ 1  ∀c` (그룹은 모든 쌍) | `MUST_SEPARATE_VIOLATION` |
| H4 | 필수 동반(쌍·그룹) | 묶음 정의로 자동 충족(같은 변수 공유) | `MUST_TOGETHER_VIOLATION` |
| H5 | 학급 고정 | `x[u(i), fixed(i)] = 1` | `FIXED_VIOLATION` |
| H6 | 성비 (`genderRule.mode === 'hard'`일 때만) | `min_g ≤ Σ_i [gender_i = g]·x[i,c] ≤ max_g  ∀c, g∈{M,F}` | `GENDER_RULE_VIOLATION` |

- JS 담금질은 "H1~H6을 깨는 움직임을 아예 하지 않는" 방식, HiGHS는 위 식을 그대로 제약으로 넣는다(02 §3-1).
- 사전 점검(`preflight`) 오류 코드 [PoC]: `UNREVIEWED_GRADES`(not_ready), `INVALID_GRADE`, `INVALID_REFERENCE`, `SELF_RELATION`, `FIXED_CONFLICT`, `CAPACITY_MISMATCH`, `FIXED_OVER_CAPACITY`, `GROUP_TOO_LARGE`, `SEPARATION_GROUP_EXCEEDS_CLASSES`(명시적 그룹 + 쌍 관계가 만드는 최대 클리크), `TOGETHER_SEPARATE_CONFLICT`, `GENDER_RULE_MISMATCH`. 하나라도 `error`면 `INFEASIBLE`, `not_ready`만 있으면 `NOT_READY`.

### 3.3 균형 목적함수 (Soft) — `P − N` 순합 특징은 없음

특징 f, 학급 c에 대해

```text
sum_f(c)  = Σ_{i: x[i,c]=1} v_f(i)                       (학생 특징값의 반 합계)
target_f(c) = total_f × share_c,   share_c = mid_c / Σ_c' mid_c',   mid_c = (minSize_c + maxSize_c) / 2
dev_f(c)  = | sum_f(c) − target_f(c) |
score = Σ_f  w_f × ( max_c dev_f(c) + λ × Σ_c dev_f(c) )                    λ = lambdaSum = 0.25
      + preferSeparatePenalty(3) × (같은 반이 된 권장 분리 쌍 수)
      + preferTogetherPenalty(3) × (다른 반이 된 권장 동반 쌍 수)
```

- 점수는 **낮을수록 균형**. 가중치가 0이거나 값이 모두 0인 특징은 빠진다.
- 정원이 다른 반은 `share_c`로 정원 비례 목표를 갖는다(brief §7.4 마지막 단락).

### 3.4 특징과 기본 가중치 (`DEFAULT_BALANCE`, [교사 확인] 임시값)

| 특징 이름 | 학생 값 `v_f(i)` | 가중치 | 의미 |
|---|---|---:|---|
| `male` | 남=1 | 3 | 성비 |
| `pos` / `neg` | `g>0` / `g<0` 이면 1 | 4 / 4 | 양·음 **학생 수를 따로** |
| `P` / `N` | `max(g,0)` / `max(−g,0)` | 2 / 2 | 양의 합계·음의 강도 합계를 **따로** |
| `g+3`, `g-3` | 해당 등급이면 1 | 3, 3 | 극단 등급 분산 |
| `g+2`, `g-2` | 〃 | 2, 2 | |
| `g+1`, `g-1` | 〃 | 1, 1 | (등급 0은 특징 없음) |
| `acadDev` | 유효 성적 학생의 표준점수 `z` | 2 | 반 평균 차이 (= 유효인원 × (반 평균 − 전체 평균)/표준편차) |
| `acadTop`/`acadMid`/`acadLow` | 유효 성적 순위 3등분 구간이면 1 (`bands = 3`) | 1 / 1 / 1 | 성적 분포 |
| `acadMissing` | 성적 누락이면 1 | 2 | 누락 학생 분산 |
| `from:<currentClassId>` | 그 현재 반 출신이면 1 | 0.5 | 출신 반 분산 |
| (권장 관계) | 쌍당 벌점 | 3 / 3 | `preferSeparatePenalty` / `preferTogetherPenalty` |

**성적 미사용(`academic.enabled = false`, §2.2)이면** 위 표의 `acadDev`·`acadTop`·`acadMid`·`acadLow`·`acadMissing` 다섯 특징을 만들지 않는다(엔진·검증기 같은 규칙, [G1 추가]).

**성적 계산 (`computeAcademic` = 엔진 `academicOf`):** 유효 = 응시 과목 수 ≥ `minSubjects`(그리고 1 이상). 기준 점수 = 응시 과목 평균. `lower_better`(석차)면 `goodness = −평균`. `z = (goodness − μ)/σ` (유효 학생만, σ=0이면 1). 구간 = `goodness` 내림차순(동점은 `studentId` 오름차순)에서 `floor(순위 × bands / 유효인원)`. **반 평균의 분모 = 그 반의 유효 성적 인원**(brief §4.2).

### 3.5 검증기 경고 (확정을 막지 않음, 화면에 표시)

| 코드 | 조건 (`balanceReport`) |
|---|---|
| `EXTREME_CONCENTRATION` | +3 또는 −3 인원이 정원 비례 기대값 e의 `floor(e)~ceil(e)` 밖 |
| `POS_NEG_COUNT_IMBALANCE` | 양(또는 음) 학생 수가 기대값 바닥/천장 밖으로 **2명 이상** |
| `NET_SUM_MASKS_IMBALANCE` | 반별 `P−N` 범위 ≤ 1인데 `P` 범위>2 또는 `N` 범위>2 또는 ±3 초과>0 또는 양/음 수 범위>2 — "순합은 같아 보이지만 실제 구성은 불균형" |

`netRange`(P−N 범위)는 **참고용 표시값일 뿐 최적화·판정 기준이 아니다**(brief §7.4 금지 사항).

### 3.6 서로 다른 후보 (brief §7.5)

- **Gate 1 범위 (D-005):** 기본은 **최선 1안**만 만든다. 교사가 "비교할 안 더 만들기"를 고를 때만 **2~3안**을 만든다. 5안 이상 기본·다양성 고도화는 Gate 2. 아래 다양성 규칙은 2~3안을 만들 때 그대로 쓴다.
- 새 후보는 "이전 각 후보의 각 반에서 최소 `diversityD = 3`명은 다른 반으로 흩어지게"라는 조건을 붙여 만든다(반 번호와 무관하므로 번호만 바꾼 같은 안이 나올 수 없음). [교사 확인] `d = 3`은 임시값.
- 확인용: 검증기 `isIsomorphic`(반 이름 무시 비교), `partitionDistance`(헝가리안 짝맞춤 최소 이동 인원), `candidateDiversity`. 실측 최소 거리: 136명/5반 JS 5안 91명, 300명/10반 234명(02 §3-4, Gate 0 측정은 5안으로 했다).

### 3.7 엔진 실행 순서 (원클릭 내부, [G1 추가] 조립)

```text
1. 어댑터: Project + Snapshot → instance  (오류면 멈추고 원인 표시)
2. preflight(instance)  ─ INFEASIBLE / NOT_READY → 즉시 원인 표시, 끝
3. solveLns(instance, { timeLimitSec:5, candidates:1, seed })          ← Gate 1 기본: 최선 1안 (D-005)
      ─ 첫 유효안이 나오는 즉시 화면에 "초안 1" 표시 (300명 실측 약 9.3ms)
      ─ 5초 다듬기 후 A안 확정 표시 (1안 완료 실측 5,000ms대)
   (선택) "비교할 안 더 만들기" → solveLns(..., { candidates:2 또는 3, extraTimeLimitSec:2, diversityD:3 })
      ─ 2안 완료 누적 약 7.0초, 3안 완료 누적 약 9.0초 (실측: 5안 실행 안의 후보별 완료 시각,
        300명/10반 2안 7,000.3ms(3회 모두)·3안 9,000.6~9,000.8ms, benchmark_results.json main[23–25])
      ─ 5안(13,001ms)은 Gate 0 측정값으로만 남김. 5안 기본·다양성 고도화는 Gate 2
4. 3에서 UNKNOWN(유효안 없음)이면: HiGHS 지연 로딩 → 불가능 증명 시도
      ─ INFEASIBLE 증명 → 원인 관계 목록(conflict: relationId = relationKey) 표시
      ─ 그래도 UNKNOWN → "시간 안에 못 찾음(불가능이 확인된 것은 아님)" + 시간 늘려 다시 시도 버튼
5. 각 후보: validate(instance, assignment) — valid=false 면 후보에서 빼고 오류 기록(엔진 버그 신호)
                                       — objective ≠ validator score 면 저장 거부
6. (선택, 기본 꺼짐) "최선과의 거리" 보기: JS 안으로 예열한 HiGHS 하한 → gap 표시 [교사 확인 불필요, 설명용]
7. 근거 기반 편차 설명 카드 계산: explainDeviations(instance, A안) — Worker 안, 시간 예산 안에서 (§4.4.1, D-005)
```

시간 설정(기본 1안 5초, 선택 시 추가 1안당 2초·최대 3안)은 [교사 확인](02 §10-5). 기본 1안·선택 2~3안이라는 **범위**는 교사 확정(D-005)이다. 

---

## 4. 역할별 화면 흐름 (UI/UX 명세)

### 4.0 화면 목록과 권한

| 코드 | 화면 | 누가 | 가진 자료 | 편집 권한 |
|---|---|---|---|---|
| S1 | 프로젝트 준비 | 담당자 | 원본 전체 | 명단·성적·학급·고정 |
| S2 | 담임 입력 | 각 담임 | 자기 반 배포 패키지 | 자기 반 등급·관계만 |
| S3 | 수합 현황판 + 원클릭 | 담당자 | 받은 제출물 | 충돌 해소, 편성 실행 |
| S4 | 결과 현황판 · 후보 비교 | 담당자(호스트) | 스냅샷·편성안 | 기본 안 고르기 |
| S5 | 수동 편집기 | 담당자(호스트) | 〃 | 맞교환·이동·되돌리기 |
| S6 | 협의회 호스트 패널 | 담당자(호스트) | 〃 | 참여 승인, 전자칠판 공개 범위 |
| S7 | 참여 교사 화면 | 승인된 교사 | 참여자용 자료(§2.11) | **읽기 전용** |
| S8 | 전자칠판 화면 | 같은 PC 다른 창 | 전자칠판 자료 | 없음 |
| S9 | 확정·출력·종료 | 담당자 | 원본 전체 | 확정, 엑셀, 세션 종료 |

**공통 화면 원칙 (brief §14 마지막 원칙):** 입력은 간단하게, 계산은 세밀하게, 결과는 직관적으로. 수식·가중치·`objective` 숫자는 기본 화면에 내지 않는다(설정의 "자세히"에만). 모든 상태 문장은 쉬운 한국어. 팝업(모달)은 되돌릴 수 없는 동작 확인(확정·세션 종료·일괄 확인)에만 쓰고, 학생별 상세는 **고정 측면 패널**로 보여 준다.

**디자인 방향 (Gate 1 구현자에게):** 차분한 업무 도구 느낌(밝은 바탕, 넉넉한 줄 간격, 본문 16px 이상, 표는 숫자 오른쪽 정렬). 등급 색은 §5.3 토큰만 쓰고 다른 장식 색을 줄인다. 화면 장식용 그림·아이콘 그림이 필요하면 코드로 그리지 않고 이미지 생성 의뢰로 따로 만든다(사용자 전역 지침). Gate 1 화면 구현 전에 Impeccable 디자인 점검 절차를 거친다.

### 4.1 S1 담당자 준비

```text
[① 학년·학급]  현재 학급 수 [5] · 새 학급 수 [5] → 반별 최소/최대 인원 자동 제안(예: 27~28) → 수정 가능
[② 명단 가져오기]  XLSX/CSV 끌어다 놓기 또는 표 붙여넣기 → 머리글 자동 짝맞춤(학년·반·번호·이름·성별) → 확인/수정
[③ 성적 가져오기]  별도 파일 → 반·번호(또는 학번)로 짝맞춤 → 과목 고르기, 원점수/석차 방향, 유효 과목 수
                   (또는 [성적은 쓰지 않음] → academicSettings.enabled=false, ③ 건너뜀 — §2.2)
[④ 점검 결과]  동명이인 n명(이름이 아닌 반·번호로 구분됨) · 중복 ID · 누락 항목 · 짝 없는 성적 행 · 제외 대상(전출)
[⑤ 학급 고정]  (학교 결정만) 학생 검색 → 새 반 지정
[⑥ 배포]  학급별 배포 패키지 만들기 → 학급별 비밀번호 또는 학년 공통 비밀번호 → .classpack 파일 n개 저장
           파일 이름 규칙: 배포 `1학년1반_배포_v{rosterVersion}.classpack`, 담임 제출 `1학년1반_제출_v{submissionVersion}.classpack`
```

- 이름은 식별자로 쓰지 않는다. 내부 `studentId`는 가져올 때 발급한다(brief §4.1).
- 명단·성적 짝이 안 맞는 행, 성적 누락 인원과 반별 분포를 별도로 보여 준다. 누락을 0점으로 바꾸는 선택지는 두지 않는다.
- **⑥ 반별 비밀번호(06 질문 5 권장 기본값):** 담당자가 반마다 비밀번호를 정하면(직접 입력 또는 [자동 만들기]), 프로그램은 **이번 작업 동안만 메모리에** "반 → 비밀번호" 표를 둔다. 이 표는 `.classpack`·`ProjectWorkspace`·`localStorage`·엑셀·URL 어디에도 저장하지 않는다(비밀번호는 다른 경로로 전달, 03 §6.3). 화면을 닫았다가 다시 열면 S3에서 반별로 다시 입력한다. 반별 비밀번호 인쇄용 쪽지(반 이름 + 비밀번호만)는 담당자가 원할 때만 화면에 띄운다(파일 저장 없음).
- 파일 이름은 사람이 고르기 쉽게 하는 **힌트일 뿐 판정 근거가 아니다.** 어느 반 제출인지는 복호화한 뒤 내용의 `currentClassId`와 명단 대조(§2.5)로만 정한다(이름을 바꾼 파일도 같은 결과).
- ⑥ 이후 명단을 고치면 `rosterVersion`이 바뀌고, 옛 명단으로 만든 제출은 `ROSTER_VERSION_MISMATCH`로 거부된다는 안내를 먼저 보여 준다.

### 4.2 S2 담임 입력 (자기 반 중심)

```text
┌─ 현재 1학년 3반 · 검토 23/28명 · 관계 4건 · [임시 저장됨 10:42] ──────────────── [제출 파일 만들기] ┐
│ 명단 (왼쪽)                         │ 선택 학생 상세 (오른쪽 고정 측면 패널)                       │
│ ▸ 1 가상학생001  ● +2  ✔검토        │ 가상학생007 · 기존 1학년 3반 7번        현재 등급: -1        │
│   2 가상학생002  ○  0  ·미검토      │  ┌세로 슬라이더┐ ┌──── 7단계 설명 (항상 보임) ────┐          │
│   3 가상학생003  ● -1  ✔검토        │  │ +3  ○       │ │ +3 탁월한 긍정적 영향력 …       │          │
│   …  (↑↓ 이동, Enter 로 슬라이더)   │  │ …           │ │ …  (선택 단계 강조)              │          │
│                                    │  │ -3  ○       │ │ -3 집중 지도 필요 …             │          │
│ 학급 분포: -3▏1 -2▏2 -1▏3 0▏12 …    │  └─────────────┘ └──────────────────────────────┘          │
│ (등급 바꾸면 즉시 갱신)              │  [이 학생 관계] 필수 분리: 1학년 5반 12번 가상학생112 ✕         │
│                                    │  [+ 관계 추가] → 학생 검색(다른 반 포함, 반·번호·이름만 보임)     │
└────────────────────────────────────┴─────────────────────────────────────────────────────────┘
```

- 처음 열면 모든 학생 `0 / 미검토`. 명단의 각 행에 **작은 등급 조작**(−/+ 버튼과 값) + 검토 표시. 상세 기준은 오른쪽 패널에만(학생마다 팝업 없음).
- **"검토 완료"가 되는 순간:** 슬라이더나 등급 버튼으로 값을 정하거나, 0인 학생에게 "0으로 확인"을 누를 때. 단지 학생을 눌러 보기만 해서는 검토 완료가 되지 않는다.
- **일괄 확인:** "아직 검토하지 않은 n명을 0(일반)으로 확인" 버튼 — 확인 창에 인원과 이름 목록을 보여 주고, 기록에 일괄 확인 사실을 남긴다(brief §4.3.1 편의 기능). 실수 방지를 위해 기본 위치는 화면 아래 "제출 전 점검" 영역.
- **관계 추가:** 유형 선택(§2.4 7종, 필수 계열은 빨간 테두리 + "학교에서 결정한 경우만" 설명) → 상대 학생 검색(자기 반 + 다른 반 4항목) → 그룹 유형이면 여러 명 선택 → 메모(선택, 100자, "상세 사건 서술 금지" 안내). 자기 자신, 같은 쌍 같은 유형 중복은 즉시 막음.
- **제출 전 점검 패널:** 평가 인원/명단 인원, 등급 분포, 관계 목록, 경고(미검토 n명, 반대 관계를 내가 둘 다 넣은 경우). 미검토가 있으면 "제출 파일" 대신 "임시 저장 파일"만 만들 수 있다(`status:'in_progress'`).
- **파일 내보내기마다 `submissionVersion` + 1**(03 §5.2 실사용 규칙). 화면에 "이번 파일 = 3번째 버전"을 보여 준다.
- 상대 학생의 등급·성적은 어디에도 나오지 않는다(배포 패키지에 없음).

### 4.3 S3 수합 현황판 + 원클릭

```text
현재 학급별 사전 입력 현황                                  3 / 5개 학급 제출 완료
현재 1반  28/28명 검토  관계 8건  [제출 완료] v2 · 12-18 15:20
현재 2반  27/27명 검토  관계 6건  [제출 완료] v1 · 12-18 14:02
현재 3반  23/28명 검토  관계 4건  [입력 중]  v3 (임시 저장 파일)
현재 4반   0/27명 검토  관계 0건  [미시작]
현재 5반  26/26명 검토  관계 5건  [제출 완료] v1   ⚠ 거부된 파일 1건: 옛 명단으로 만든 파일
관계 충돌 1건 — 가상학생014 ↔ 가상학생101: 1반은 "필수 분리", 4반은 "동반 권장"  [검토하기]
(이 현황은 마지막으로 파일을 넣은 12-18 15:20 기준입니다)

[ 자동 반편성 생성 ]  사용할 수 없음 — 3반·4반의 제출 완료와 관계 충돌 1건 해소가 필요합니다.
```

- 받은 파일은 **여러 개를 한 번에 끌어다 놓기**. 비밀번호 입력 → 자동 복호화·검증·통합.
- **반별 비밀번호일 때 일괄 가져오기 흐름 [G1 추가]:** `.classpack` 머리글에는 학급 정보가 없으므로(03 §6.1, 머리글은 AAD로만 묶임) 다음 순서로 연다.
  1. 파일 이름에서 반을 추측해 **그 반 비밀번호를 먼저** 시도한다(이름 규칙 §4.1 ⑥, 힌트일 뿐).
  2. 실패하면 메모리의 반별 비밀번호를 **차례로** 시도한다(비밀번호 확인값 `kc` 비교라 틀린 비밀번호는 키 만들기 1회(약 0.14초, Node 실측) 뒤 바로 `WRONG_PASSWORD`로 판별 — 10반이면 최악 약 1.4초/파일, 브라우저 미측정).
  3. 그래도 안 열린 파일만 목록으로 남겨 "이 파일의 비밀번호를 입력해 주세요(어느 반 파일인지 모름)" 입력칸을 **파일마다** 보여 준다. 하나 열릴 때마다 목록에서 빠진다.
  4. 열린 파일은 내용의 `currentClassId`로 반을 정한다. 이름과 내용의 반이 다르면 "파일 이름은 3반인데 내용은 4반 제출입니다"를 알리고 **내용 기준**으로 처리한다. 열린 비밀번호가 그 반 비밀번호가 아니면(예: 3반 비밀번호로 4반 제출이 열림) 받지 않고 경고한다(반별 비밀번호 약속 위반 → 담임에게 확인).
  5. 학년 공통 비밀번호면 1회 입력으로 모두 연다(위 2~4 생략).
  - `TAMPERED_OR_CORRUPTED`(비밀번호는 맞지만 손상·변조)는 재시도하지 않고 바로 "다시 받아 주세요"로 표시한다. 거부 코드(§2.5, §2.10)는 쉬운 문장으로 바꿔 학급 줄에 붙인다(예: `ROSTER_VERSION_MISMATCH` → "옛 명단으로 만든 파일입니다. 담임께 새 배포 파일로 다시 입력해 달라고 요청하세요").
- 파일 방식이라 실시간 진행률이 없으므로 **"마지막 확인 시각" 기준임을 항상 표시**(brief §4.3.2).
- 충돌 검토 패널: 두 학생, 각 담임의 요구(유형·학급·버전), 남길 관계 선택, 결정자 이름 입력(필수). 자동 선택 버튼은 두지 않는다.
- [확정] 전에 `previewResolution` 결과를 보여 준다(g0-fix). 예: "이 결정으로 **분리 그룹(가상학생014·가상학생020·가상학생101)** 전체가 빠집니다. 이 충돌과 별개로 **가상학생020 ↔ 가상학생101 분리도 함께 사라집니다.**" 앞선 결정과 모순이면(`RESOLUTION_CONTRADICTS_PRIOR`) "이 관계는 가상학생014 ↔ 가상학생020 충돌에서 '유지'로 정했습니다. 그 결정을 먼저 바꾸거나 [결정 철회]를 눌러 주세요."라고 알리고 저장하지 않는다.
- **원클릭 버튼 상태 문장 (같은 이름 `NOT_READY` 두 가지를 다르게, D10):**

| 원인 | 화면 문장 |
|---|---|
| 수합 `NOT_READY` + `NOT_SUBMITTED` | "○반·○반의 제출 완료가 필요합니다." |
| 수합 `NOT_READY` + `OPEN_CONFLICTS` | "관계 충돌 n건을 먼저 정해 주세요." |
| 수합 `NOT_READY` + `INCONSISTENT_RESOLUTIONS` | "관계 충돌 해소 결정 n건이 서로 맞지 않습니다(같은 관계를 한 곳에서는 유지, 다른 곳에서는 제외). 다시 정해 주세요." |
| 엔진 `NOT_READY` (`UNREVIEWED_GRADES`) | "아직 검토하지 않은 등급이 n명 있습니다(검토 전 0은 확정 0이 아닙니다)." |
| `INFEASIBLE` (사전 점검) | "지금 조건으로는 반을 나눌 수 없습니다: (원인 코드별 문장 + 관련 학생)" — 예: `SEPARATION_GROUP_EXCEEDS_CLASSES` → "서로 모두 다른 반이어야 하는 학생 6명이 있는데 반은 5개입니다." |
| `INFEASIBLE` (HiGHS 증명) | "계산으로 확인한 결과, 아래 관계들을 동시에 지키는 편성은 없습니다: (관계 목록)" |
| `UNKNOWN` | "정해진 시간 안에 조건을 모두 지키는 안을 찾지 못했습니다. **불가능하다는 뜻은 아닙니다.** [시간을 늘려 다시 찾기]" |
| `FEASIBLE` | "조건을 모두 지킨 초안을 만들었습니다(가장 좋은 안이라는 증명은 아닙니다)." |
| `OPTIMAL` | "조건을 모두 지키면서 더 균형 잡힌 안이 없음이 확인되었습니다." |

- **필수 조건을 풀어서 다시 시도하는 버튼은 두지 않는다.** 조건을 바꾸려면 담당자가 S1(고정)·S3(충돌 해소)에서 명시적으로 고치고, 그 사실이 스냅샷에 남는다.
- 실행 중: 진행 막대 + "첫 초안 준비됨" → 바로 S4로 넘어가 보기 시작 가능(나머지 후보는 뒤에서 계속, [취소] 버튼).

### 4.4 S4 결과 현황판 · 후보 비교

**한 화면 = 대표 차트 1개(§6) + 핵심 지표 표 1개 + 필수 조건 검증표 1줄** (brief §8, 차트를 늘리지 않음).

핵심 지표 표 (학급별 한 줄, 필드는 검증기 `balanceReport.perClass`):

| 열 | 출처 | 비고 |
|---|---|---|
| 인원 / 남·여 | `size`, `M`, `F` | |
| 양 학생 수 · 음 학생 수 | `pos`, `neg` | |
| 양의 합계 P · 음의 강도 N | `P`, `N` | N은 화면에서 "−8"처럼 음수 방향 표시 가능, 저장은 절댓값 |
| +3 · −3 | `grade[3]`, `grade[-3]` | 극단 편중이면 ⚠ + `EXTREME_CONCENTRATION` 문장 |
| 평균 성적 (유효 인원) | `acadMean`, `acadValid` | "70.9 (26명)" 형식, 분모 명시. 성적 미사용(§2.2)이면 이 열과 아래 두 열을 숨김 |
| 상·중·하 | `bands` | |
| 성적 누락 | `acadMissing` | |

- 표 아래 한 줄 요약: "가장 많은 반과 가장 적은 반의 차이 — 인원 1 · 남 1 · 양 1/음 1 · P 2/N 1 · ±3 초과 0/0 · 성적 평균 0.01점"(검증기 `summary`의 범위 값).
- **필수 조건 검증표:** "필수 분리 n건 · 필수 동반 n건 · 학급 고정 n건 · 정원 · (성비 필수일 때) 성비 — 모두 충족 ✔ (독립 검증기 확인, 시각)". 권장 관계: "분리 권장 30/30, 동반 권장 29/30 충족".
- `P−N`(순합)은 기본 표에 넣지 않는다. 오해를 막기 위해 "자세히"에서만 참고값으로 보여 주고 "균형 판단 기준이 아님"을 붙인다.
- **후보 비교 (Gate 1: A안 + 선택 시 B·C안, D-005):** 기본 원클릭은 A안 1개만 만든다. [비교할 안 더 만들기(2~3안)]를 누르면 B·C안을 뒤에서 만들고(§3.7), "다른 후보 보기"를 누르면 같은 표의 핵심 범위 값만 나란히 + "A안과 다른 학생 수"(`partitionDistance`). 단일 종합 점수로 순위를 매기지 않는다(brief §8.3). 후보 고르기는 필수 단계가 아니다(brief §3.3).

#### 4.4.1 근거 기반 편차 설명 카드 (D-005, Gate 1 반영) [G1 추가] [미검증]

**목적:** 결과 현황판에서 "왜 반마다 차이가 남았는가"를 **추측 없이, 실제 계산·검증 결과로만** 설명한다. 만든 근거가 없는 문장은 화면에 내지 않는다. 담당자(호스트) 화면 전용이며 참여자 화면·전자칠판·엑셀로 보내지 않는다(학생 이름과 필수 관계가 들어갈 수 있음 — 누출 검사 금지 키 `deviationCard` 추가).

**대상 항목 f:** 인원, 남·여, 양 학생 수, 음 학생 수, P, N, +3, −3, (성적 사용 시) 성적 평균·성적 누락. 반 사이 범위(최댓값 − 최솟값)가 0인 항목은 카드에 내지 않는다.

**분류 3가지 + 정직한 나머지 2가지 (항목마다 위에서부터 차례로 판정):**

| 분류 | 판정 조건 (모두 계산으로 확인) | 화면 문장 틀 |
|---|---|---|
| ① 나눗셈 때문에 피할 수 없음 | 셀 수 있는 항목(인원·남·여·양/음 수·±3·성적 누락)에서 관찰 범위 ≤ **나눗셈 하한**. 나눗셈 하한 = 정원 비례 목표 `target_f(c)`(§3.3)를 정수로 나눌 때 생기는 최소 범위(같은 정원이면 `T_f mod k = 0`이면 0, 아니면 1) | "인원 차이 1명: 136명 ÷ 5개 반 = 27명, 나머지 1명 → 한 반은 28명이 될 수밖에 없습니다." |
| ② 필수 조건 때문에 줄일 수 없음 (시뮬레이션 확인) | 범위를 줄이는 **모든 후보 동작**(아래 후보 집합)을 실제로 적용해 `validateHard`를 돌렸고, **전부** 필수 위반(필수 분리·필수 동반·학급 고정·정원·(필수일 때)성비)이 났음 | "남학생 수 차이 2명(나눗셈만으로는 1명): 차이를 줄이는 이동·교환 14가지를 모두 시험했고 모두 필수 조건에 걸립니다 — 필수 분리 9 · 학급 고정 3 · 정원 2. 예: 가상학생021(1반→3반)은 3반 가상학생005와 필수 분리입니다." |
| ③ 복합 균형 조정에 따른 허용 범위 안 편차 | 필수 조건을 지키며 범위를 줄이는 후보가 **있지만**, 그 모두가 전체 균형 점수(`balanceScore`, §3.3)를 **올림**(나빠짐) + 그 항목에 검증기 경고(§3.5)가 없음 | "−3 학생 수 차이 2명: 줄이는 교환 6가지는 필수 조건은 지키지만, 모두 다른 항목을 더 나쁘게 합니다(가장 나은 교환도 남녀 차이 1→3명). 검증기 기준 허용 범위 안입니다." |
| (개선 가능) | 필수 조건을 지키며 범위를 줄이고 전체 점수도 **올리지 않는** 후보가 있음 → 편차가 설명되지 않음 | "양 학생 수 차이를 줄이면서 전체 균형도 나빠지지 않는 교환이 2가지 있습니다. [미리보기에서 보기]" (S5 미리보기로 연결, 자동 적용 안 함) |
| (확인되지 않음) | 후보 집합이 비었거나(1명 이동·1:1 교환으로는 범위가 안 줄어듦), 시간 예산 안에 후보를 다 시험하지 못함 | "이 차이의 원인은 확인되지 않았습니다(1명·묶음 1개 단위 이동·교환으로는 줄일 수 없음 / 시간 안에 다 확인하지 못함). 원인을 추측해 적지 않습니다." |

- ③에서 그 항목에 검증기 경고(`EXTREME_CONCENTRATION`, `POS_NEG_COUNT_IMBALANCE`, `NET_SUM_MASKS_IMBALANCE`)가 있으면 "허용 범위 안"이라고 쓰지 않고 "허용 범위 밖 ⚠ — 다른 항목과 맞바꾼 결과"로 쓴다. 새 허용 기준값을 따로 만들지 않고 검증기 경고 기준을 그대로 쓴다.
- ②·③은 **이웃 탐색 범위 안의 확인**이지 전체 재배치에 대한 수학 증명이 아니다. 카드 아래에 작은 글씨로 "1명(또는 묶음 1개) 이동·1:1(묶음) 교환을 모두 시험한 결과입니다"를 늘 붙인다.

**후보 집합과 계산 절차 `explainDeviations(instance, assignment, { budgetMs })`:**

```text
for f in 대상 항목:
  range_f, floor_f 계산 (검증기 balanceReport.perClass 사용)
  if range_f == 0: 건너뜀
  if f 가 셀 수 있는 항목 and range_f <= floor_f: 분류 ①, evidence={T_f, k, shares, floor_f}
  else:
    hi = 값이 가장 큰 반(들), lo = 값이 가장 작은 반(들)
    후보 = hi→lo 묶음 이동(정원 무관하게 일단 만듦) ∪ hi·lo 사이 묶음↔묶음 교환(같은 인원 + 크기가 다른 묶음 조합 포함)
           중 적용하면 range_f 가 실제로 줄어드는 것만 (묶음 = §7.1, 묶음을 쪼개는 후보는 만들지 않음)
    for 후보 m (시간 예산 안):
       next = 적용 사본; hard = validateHard(instance, next); sc = balanceScore(instance, next)
       기록: { m, blockingCodes: hard.violations 의 코드, scoreDelta: sc − 현재 점수 }
    분류: 후보 없음/예산 초과 → (확인되지 않음); 전부 막힘 → ②; 막히지 않은 것 중 scoreDelta<=0 있음 → (개선 가능); 그 밖 → ③
  카드 줄 = 문장 틀(분류) + evidence 객체 { category, range, floor, triedCount, blockedByCode{코드:개수}, examples[≤3], bestFeasible{m, 나빠진 항목 전후} }
```

- 계산은 **독립 검증기 함수만** 쓴다(`validateHard`, `balanceReport`, `balanceScore`). 엔진 코드를 쓰지 않으므로 "엔진이 그렇게 말했다"가 아니라 "검증기가 다시 계산했다"가 근거가 된다.
- 문장은 **문장 틀 + evidence 값**으로만 만든다(자유 문장 생성 금지, 대형 언어 모델 사용 금지). evidence가 없는 줄은 만들지 않는다.
- 예시 학생은 이름·반·관계 종류만 보여 주고 등급·성적·관계 사유는 보여 주지 않는다(호스트 화면이라도 카드에는 필요 없음).
- **언제 계산하나:** 원클릭 결과(각 후보)가 나온 직후 Worker 안에서, 확정된 편집 뒤(버전마다 1회, 앞선 계산은 취소), 최종 확정 직전. 결과는 `(planId, version)`으로 저장해 두고 화면은 그 버전 것만 보여 준다(버전이 다르면 "다시 계산 중").
- **시간 예산:** 기본 3초(설정). 후보 수 상한 = 항목당 (hi 반 묶음 수 × lo 반 묶음 수 + 이동 후보). 검증기 1회 최대 4.92ms(300명, Node 실측)라 항목당 수백 회면 1초 안팎으로 **추정**되지만 브라우저에서는 재지 않았다 → Gate 1에서 측정. 예산을 넘긴 항목은 (확인되지 않음)으로 표시한다.

**화면 배치 (S4, 핵심 지표 표 바로 아래 접힌 카드):**

```text
┌ 반마다 차이가 난 이유 (검증기 계산 기준, 12-18 15:20, v7) ───────────────────── [펼치기 ▾] ┐
│ 인원 차이 1명        ① 나눗셈: 136 ÷ 5 = 27 나머지 1                                         │
│ 남학생 수 차이 2명   ② 필수 조건: 줄이는 이동·교환 14가지 모두 막힘(필수 분리 9·고정 3·정원 2) [예시 보기] │
│ −3 학생 수 차이 2명  ③ 다른 항목과 맞바꿈: 줄이는 교환 6가지 모두 전체 균형 악화(남녀 1→3) · 허용 범위 안 │
│ 양 학생 수 차이 3명  개선 가능: 나빠지지 않는 교환 2가지 [미리보기에서 보기]                     │
│ 1명(또는 묶음 1개) 이동·1:1(묶음) 교환을 모두 시험한 결과입니다. 전체 재배치 증명은 아닙니다.   │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

- 기본은 접힌 한 줄 요약("차이 4건: 피할 수 없음 1 · 필수 조건 1 · 맞바꿈 1 · 개선 가능 1"). 차트·표를 늘리지 않는다는 원칙(brief §8)에 맞춰 카드는 글 목록만 쓴다.
- 성적 미사용(§2.2)이면 성적 항목 줄이 없다.

### 4.5 S5 수동 편집기 — 1:1 맞교환 · 단순 이동 · 묶음 이동/교환(D-004)

```text
┌ 학생 찾기 [이름·기존 반·새 반 필터] ┐┌──────── 새 학급별 명단 (열 = 새 반) ────────┐┌ 미리보기 패널 (고정) ┐
│                                  ││ N1(28)     N2(27)     N3(27)  …              ││ ① 선택: 1반 [A+B] 🔗   │
│                                  ││ A 🔗 ●선택  C          E                       ││ ② 상대: 3반 [C+D] 🔗   │
│                                  ││ B 🔗 ●선택  D 🔗        …                      ││ ③ 결과: 교환 가능 ✔    │
│                                  ││                                              ││  전후 수치 표           │
└──────────────────────────────────┘└──────────────────────────────────────────────┘│ [교환 확정] [취소]     │
                                                                                     └──────────────────────┘
하단: [되돌리기 ⟲] [다시 하기 ⟳]  변경 기록 v7 · 편성안 복제
```

- 학생을 누르면 선택, 다른 반 학생을 누르면 상대 선택 → 미리보기 → 확정. 끌어다 놓기도 같은 흐름(놓는 순간 확정이 아니라 미리보기).
- **선택 규칙 (다중 선택 토글) [G1 추가]:**
  - **내 쪽(sideA):** 처음 누른 학생(또는 그 묶음 전체)이 내 쪽이다. 같은 반의 다른 학생을 누르면 내 쪽에 **추가**되고, 이미 선택된 학생을 다시 누르면 **빠진다**(묶음은 통째로 들어가고 통째로 빠짐).
  - **상대 쪽(sideB):** 다른 반 학생을 누르면 상대 쪽에 **추가**된다(첫 상대를 바꾸지 않음). 상대 쪽 학생을 다시 누르면 빠진다. 상대 쪽은 **한 반**만 — 세 번째 반 학생을 누르면 "상대 반은 한 반만 고를 수 있습니다. 3반 선택을 지우고 4반으로 바꿀까요? [바꾸기]"를 묻는다(3개 반 연쇄 교환은 Gate 2).
  - 키보드: Tab/화살표로 학생 이동, Space로 선택 토글, Esc로 전체 선택 해제. 끌어다 놓기는 현재 선택 전체를 끌어 상대 반 머리글(이동) 또는 상대 학생(그 학생을 상대 쪽에 추가)에 놓는다.
  - **선택 인원 비교 줄(미리보기 패널 맨 위, 항상 보임):** "1반 2명 [A+B] ↔ 3반 1명 [C] 선택됨 — 같은 인원 교환이 되려면 3반에서 1명 더 고르세요. 지금 그대로면 1반 28→27명, 3반 27→28명(정원 안이면 가능)." 같은 인원이면 "2명 ↔ 2명, 두 반 인원 그대로".
  - 미리보기·검증(§7.3)은 선택이 바뀔 때마다 다시 계산한다. 인원이 다른 교환도 막지 않고, 정원 판정은 검증기가 한다.
- 🔗 = **필수 동반 묶음 표시(호스트 화면에만).** 묶음 학생 하나를 누르면 묶음 전체가 함께 선택되고 "A와 B는 필수 동반 묶음이라 함께 움직입니다"를 보여 준다. 묶음을 쪼개는 선택은 할 수 없다(쪼개려면 조건 자체를 S3에서 바꿔야 함, brief §9.1).
- 동작 3가지 (상세 규칙 §7):
  1. **1:1 맞교환:** 묶음이 아닌 학생 둘.
  2. **단순 이동:** 학생(또는 묶음) 선택 후 목표 반의 빈 자리(머리글)를 누름. 정원 안일 때만 가능.
  3. **묶음 이동·교환:** 묶음 ↔ 묶음, 또는 묶음 ↔ 상대 반 학생 여러 명. 같은 인원이면 두 반 인원이 그대로이고, 인원이 다르면 "두 반 인원이 바뀝니다(N1 28→27, N3 27→28)"를 함께 보여 준다 — 정원 판정은 검증기가 한다.
- **미리보기 패널 (선택이 바뀔 때마다 즉시, 검증 1회 실측 최대 4.92ms):**
  - 결과 한 줄: `교환 가능 ✔` / `교환 불가 ✖` / `가능하지만 균형이 나빠짐 ⚠`.
  - 교환 불가: **어느 학생이, 어떤 조건 때문에**(§7.3 문장 규칙) — 예: "가상학생021(3반 → 1반 예정)은 1반 가상학생005와 **필수 분리** 관계입니다." / "1반 정원 최대 28명을 넘습니다(29명)." / "가상학생040은 3반 고정 학생입니다." 관계 메모(사유)는 보여 주지 않는다.
  - 전후 수치 표(두 반만): 인원, 남·여, 7단계 분포(작은 누적 막대 전·후), 양/음 학생 수, P/N, 평균 성적(유효 인원), 성적 누락, 권장 관계 충족 수, ±3 경고 생김/사라짐. 나빠진 값은 주황 ▼, 좋아진 값은 초록 ▲ + 숫자.
  - **확정 버튼:** 필수 위반이 1건이라도 있으면 비활성(누를 수 없음). 균형만 나빠지면 활성 + "균형이 나빠지는 교환입니다" 한 번 확인.
- **확정 후:** 새 버전(`version + 1`) → 차트·표·참여자 화면·전자칠판 자동 갱신 → 바뀐 학생과 이동 방향(1반 → 3반 화살표)을 일정 시간(기본 8초) 강조.
- **되돌리기/다시 하기:** 되돌리기는 "직전 변경의 반대 동작"을 **새 버전**으로 적용한다(`op.undoOfVersion`, §2.11). 적용 전 검증기를 다시 돌린다(입력이 바뀌지 않았다면 항상 통과해야 정상). 미리보기 수치와 확정 후 수치는 같은 검증기 결과이므로 일치해야 한다(brief §13 "미리보기 수치와 확정 후 수치 일치").
- **편성안 복제:** 현재 버전을 새 `planId`(draft)로 복사해 다른 시도를 따로 해 볼 수 있다.
- 범위 밖(Gate 2): 최적 교환 상대 추천, 학생 잠금 후 부분 재편성, 3개 반 연쇄 교환, 참여자 제안·승인.

### 4.6 S6·S7·S8 협의회

**S6 호스트 패널 (담당자 화면 오른쪽 위):**

```text
협의회  ● 진행 중   참여 코드 K7Q-2MX (9:41 남음) [새 코드]   연결 방식: 같은 PC 전자칠판 ✔ / 다른 기기 ⚠ 현장 시험 전
승인 대기: 김○○ 선생님 [승인] [거절]      참여 중: 3명 (모두 v12)
전자칠판 공개 범위: (●) 인원·성비만  ( ) 이름까지 [교사 확인]
참여 교사 화면 집계: (●) 인원·성비만  ( ) 7단계 차트·평균 성적까지 [교사 확인, §2.11]
[협의회 종료]
```

- 참여 코드만으로는 들어올 수 없다: 링크/QR의 `sessionId` + 코드 + **호스트가 이름을 보고 승인**.
- **다른 기기 연결이 안 되는 학교라면** 패널 맨 위에 항상 보이는 배너: "⚠ 지금은 같은 PC 전자칠판 모드입니다. '각 선생님 기기에서 실시간 열람' 기능은 이 학교망에서 아직 동작하지 않습니다(임시 대안)." — 이 상태를 완성으로 표시하지 않는다(brief §12, 교사 확정 4).

**S7 참여 교사 화면 (읽기 전용):**
- 탭: 전체 학급 / 새 반별 / **내 기존 반 학생은 어디로?**(현재 반을 고르면 그 반 학생들의 새 반 표시) / 최근 변경.
- 맨 위 상태 줄: `● 실시간 v12 · 10:42`(`isLive=true`일 때만), `◐ 최신 상태 확인 중 · 마지막 확인 v12 · 10:42`(`status='resyncing'` 또는 `behind`), `○ 연결 끊김 · 마지막 동기화 v12 · 10:42 — 이 화면은 최신이 아닐 수 있습니다`(`disconnected`). `isLive=false`이면 표 전체를 회색 처리한다. 재접속 직후나 상태 지문이 맞지 않을 때도 확인이 끝날 때까지 "실시간"으로 표시하지 않는다(§2.12 참여자 상태 전이). 오래된 표를 최신처럼 보이지 않게 한다.
- 변경이 오면 바뀐 학생 행과 이동 방향을 강조. 참여자에게는 묶음(🔗) 표시를 하지 않는다(관계는 참여자 자료에 없음).
- 편집 버튼은 아예 없다. 메시지를 억지로 보내도 호스트가 `FORBIDDEN_READ_ONLY`로 거부(03 테스트 I4).
- 세션 종료 통보를 받으면 화면 자료·토큰·임시 저장을 지우고 "협의회가 끝났습니다" 화면만 남긴다.

**S8 전자칠판 화면 (같은 PC 다른 창/보조 모니터, `BroadcastChannel`):**
- 전체 화면, 큰 글씨. 기본은 학급별 인원·남·여와 "방금 바뀐 반" 강조만. 이름 목록은 호스트가 승인했을 때만. 등급·성적·관계·7단계 차트는 **어떤 설정으로도 나오지 않는다**(누출 검사 `board` 기준).

### 4.7 S9 확정 · 출력 · 종료

- **확정 조건(모두 만족해야 버튼 활성):** ① 독립 검증기 `validateHard` 통과(확정 직전에 다시 실행), ② `isStale = false`(입력이 바뀌었으면 §2.7 재기준화 먼저), ③ 담당자가 확인 창에서 "학년 협의를 마치고 확정합니다" 체크. 확정 기록(시각, 검증 결과 요약, `snapshotId`, `version`)을 남긴다.
- 자동 생성 직후에는 확정 버튼이 바로 보이지 않는다(협의회를 거친 뒤 명시적으로, brief §3.3).
- **출력:** 교사용 엑셀(기본 민감정보 없음, 승인 시 등급·성적 열 추가 — 추가할 때마다 경고 문구), 게시용 엑셀(새 반·새 번호·이름). 출력 직전에 누출 검사기를 돌려 실패하면 저장하지 않는다. 새 번호 규칙은 [교사 확인](기본 가나다순).
- **종료:** 협의회 종료 → 모든 참여자에게 `SESSION_ENDED` → 참여자 화면 정리. 담당자 작업 파일(`ProjectWorkspace` .classpack)을 저장할지, 브라우저 메모리만 비우고 닫을지 묻는다. 보존·삭제 기간은 학교 방침 [교사 확인].

---

## 5. 세로 7단계 슬라이더 UI 규격 (brief §5.2)

### 5.1 배치

- 세로 트랙, **위 = +3, 아래 = −3**, 7칸 같은 간격, 스냅(중간 값 없음).
- 트랙 오른쪽에 7단계의 **이름 + 설명 전체가 항상 보인다**(접거나 숨기지 않음). 각 설명 줄의 높이 = 슬라이더 한 칸 높이(설명 줄과 눈금이 같은 높이에 정렬).
- 선택된 단계: 손잡이 위치 + 그 단계 설명 줄 배경 강조 + 굵은 글씨 + "현재 선택" 글자. 머리글에 `현재 등급: +2 긍정적 영향력`.
- 패널 위에 교사용 안내 문구(brief §5.3) 한 줄 요약 + "전체 보기" 펼침.

### 5.2 조작

| 입력 | 동작 |
|---|---|
| 손잡이 위아래 끌기 | 가까운 칸에 스냅 |
| 눈금·설명 줄 클릭/탭 | 그 등급 선택 |
| 슬라이더 포커스에서 `↑` / `↓` | 한 단계 위/아래 |
| `Home` / `End` | +3 / −3 |
| `0` 키 | 0(일반) |
| `Enter` | 현재 값으로 **검토 확인** 후 다음 학생으로 이동(포커스는 슬라이더 유지) |
| 명단 포커스에서 `↑` / `↓` | 학생 이동, `Enter` = 슬라이더로 포커스 |
| `Esc` | 명단으로 포커스 |

- 값을 바꾸면 `reviewed = true`. 값을 바꾸지 않고 확인만 하려면 `Enter` 또는 "이 등급으로 확인" 버튼.
- 터치: 손잡이·눈금 줄 최소 44×44px, 끌기 중 페이지 스크롤 막음.
- 접근성: `role="slider"`, `aria-orientation="vertical"`, `aria-valuemin="-3"`, `aria-valuemax="3"`, `aria-valuenow`, `aria-valuetext="+2 긍정적 영향력"`. 검토 상태는 글자로도 표시(`✔ 검토` / `· 미검토`).
- 등급 변경 즉시 왼쪽 아래 학급 분포(7칸 막대)가 갱신된다.

### 5.3 등급 표현 토큰 (색 + 기호 + 숫자 + 글자 병행)

| 등급 | 숫자 | 기호 | 색 계열 | 글자 |
|---:|---|---|---|---|
| +3 | `+3` | ▲▲▲ | 진한 녹색 | 탁월한 긍정적 영향력 |
| +2 | `+2` | ▲▲ | 녹색 | 긍정적 영향력 |
| +1 | `+1` | ▲ | 연한 녹색 | 학교생활 태도 우수 |
| 0 | `0` | ● | 회색 | 일반 |
| −1 | `−1` | ▼ | 연한 주황 | 관심 지도 필요 |
| −2 | `−2` | ▼▼ | 주황 | 지속적 지도 필요 |
| −3 | `−3` | ▼▼▼ | 적색 | 집중 지도 필요 |

- 색만으로 구분하지 않는다(숫자·기호·글자 항상 함께). 글자와 배경의 명암 대비는 WCAG AA(4.5:1) 이상. 같은 토큰을 슬라이더·명단·차트·미리보기에 공통으로 쓴다.
- 미검토는 색을 빼고 점선 테두리 + "미검토" 글자(0 등급 회색과 구분).

---

## 6. 대표 차트: 학급별 7단계 누적 가로 막대 (brief §8.1)

- 학급마다 가로 막대 하나. 왼쪽부터 **−3, −2, −1, 0, +1, +2, +3** 순서로 인원을 누적. 색·기호는 §5.3 토큰.
- 각 구간 안에 인원 숫자. 구간이 좁아 숫자가 안 들어가면 막대 오른쪽 끝에 "(+3: 1)"처럼 바깥 표기 + 마우스 올림/탭 시 설명.
- **막대 합계 = 학급 인원**을 시험으로 확인(검증기 `perClass.size`와 대조). 막대 오른쪽 끝에 인원 숫자.
- 보기 전환: **인원수 / 비율(%)** — 정원이 다른 반이 있으면 비율 보기를 기본으로 제안하고 눈금 단위를 막대 위에 명시.
- 가운데 기준선: 0 구간의 가운데가 아니라 "음 | 0 | 양"의 경계를 옅은 세로선 2개로 표시해 양·음 학생 수를 눈으로 비교하게 한다.
- 구간 클릭 → 표 아래에 그 학급·그 등급 상세(호스트 화면에서는 학생 이름 목록, 참여자 화면에서는 인원만).
- 기본 화면에 다른 차트를 추가하지 않는다. 구현은 차트 라이브러리 없이 HTML/SVG 막대로 충분하다(데이터 시각화이며 장식 그림이 아님).
- 참여자 화면에서는 `participantStatsLevel = 'sizeGender'`(기본)이면 이 차트 대신 인원·성비 막대만 보인다(§2.11).

---

## 7. 맞교환·이동·묶음(D-004) 검증 흐름 — 새 설계 [G1 추가] [미검증]

> Stage 1 PoC의 `HostSession.applySwap`은 **학생 2명 1:1 교환만** 한다. 필수 동반 학생을 1:1로 바꾸면 짝이 남겨져 `checkMustConstraints`에 항상 걸린다. 즉 D-004 기능은 Gate 0에서 **구현·실행되지 않았고** 아래는 설계다. Gate 1에서 §9의 시험으로 확인한다.

### 7.1 묶음의 정의

- **묶음 = 스냅샷의 `status:'active'` 관계 중 `must_together`·`together_group`으로 이어진 학생들의 연결 요소**(엔진 `model.mjs`의 Union-Find 단위와 같은 정의). A-B 동반, B-C 동반이면 [A+B+C] 하나의 묶음이다(동반은 같은 반 요구이므로 이어 붙는 것이 맞다 — 분리 관계의 "전이 없음"과 다름).
- 권장 동반(`prefer_together`)은 묶음을 만들지 않는다(혼자 움직일 수 있음, 미리보기에서 "권장 동반이 깨집니다" 경고만).
- 묶음 계산은 스냅샷이 바뀔 때 한 번 하고, 편집 중에는 고정.

### 7.2 동작 정의

```text
EditOp = { command: 'SWAP' | 'MOVE',
           sideA: { fromClassId, studentIds },      // 사용자가 고른 학생들을 묶음 단위로 펼친 전체
           sideB: { fromClassId, studentIds } | null,
           toClassIdForA, toClassIdForB? }
- SWAP: sideA 전원 → sideB 의 반, sideB 전원 → sideA 의 반. (1:1 교환 = 양쪽 모두 묶음 크기 1)
- MOVE: sideA 전원 → 목표 반. sideB 없음.
- 펼치기: 고른 학생 s 마다 묶음(s) 전체를 포함. sideA 의 모든 학생은 같은 반(fromClassId)에 있어야 함.
           (정상 편성안에서는 묶음이 항상 한 반에 있으므로 자동 충족. 아니면 STRUCTURE_INVALID)
- sideA 와 sideB 는 서로 다른 반이어야 함 (SAME_CLASS).
- 전송: DELTA.op = { command, studentIds:[sideA..., sideB...], toClassIds:[각 학생의 새 반...] } (§2.11)
```

### 7.3 미리보기 검사 (연쇄 검사)

```text
preview(plan, op):
  next = plan.assignment 에 op 적용한 사본
  hard = validateHard(instance, next)           // 독립 검증기: 관계 전체·고정·정원·(필수)성비를 처음부터 다시 계산
  rep  = balanceReport(instance, next, {hard}); before = balanceReport(instance, plan.assignment)
  sc   = balanceScore(instance, next) vs balanceScore(instance, plan.assignment)
  blocking  = hard.violations                   // 1건이라도 있으면 확정 불가
  warnings  = (rep.warnings − before.warnings) ∪ 권장 관계 새로 깨짐 ∪ (sc 증가)
  return { ok: blocking.length === 0, blocking: explain(blocking), deltas: 두 반(또는 목표 반·출발 반)의 전후 지표, warnings }
```

- **왜 전체를 다시 계산하나:** 바뀐 학생만 보는 검사는 "상대 쪽 묶음이 깨지는 경우", "목표 반에 이미 있는 다른 학생과의 필수 분리", "정원·필수 성비"를 놓치기 쉽다. 검증기는 1회 최대 4.92ms(300명 실측)라 매번 전체를 돌려도 된다. 편성안은 항상 유효 상태(자동 편성 결과 + 유효한 편집만 적용)이므로 **새로 생긴 위반 = 이번 동작 때문**이다. 그래도 설명할 때는 위반의 `studentIds`가 이번 동작으로 움직인 학생을 포함하는지로 원인을 표시한다.
- **위반 설명 문장 규칙 `explain`** (검증기 위반 코드 → 화면 문장, 관계 사유는 넣지 않음):

| 위반 코드 | 문장 틀 |
|---|---|
| `MUST_SEPARATE_VIOLATION` | "{학생}({출발반} → {도착반} 예정)은 {도착반}의 {상대 학생}과 **필수 분리** 관계입니다." (분리 그룹이면 "분리 그룹(모두 다른 반)") |
| `MUST_TOGETHER_VIOLATION` | "{학생들}은 **필수 동반** 묶음인데 서로 다른 반이 됩니다." (정상 펼치기에서는 생기지 않음 — 생기면 버그 신호로 기록) |
| `FIXED_VIOLATION` | "{학생}은 {고정반} **고정** 학생입니다." |
| `CAPACITY_VIOLATION` | "{반} 인원이 {n}명이 되어 허용 범위({min}~{max}명)를 벗어납니다." |
| `GENDER_RULE_VIOLATION` | "{반} {남/여}학생이 {n}명이 되어 필수 성비 범위({min}~{max}명)를 벗어납니다." |

- 위반이 여러 건이면 학생별로 묶어 모두 보여 준다(첫 건만 보여 주지 않음).
- 1:1 교환에서도 남학생↔여학생 교환은 필수 성비(`genderRule`가 켜진 경우)를 바꿀 수 있어 검증기 검사가 필요하다.

### 7.4 PoC 검사 함수를 판정에 쓰지 않는 이유

`projections.mjs`의 `checkMustConstraints`는 관계·고정만 보고 **정원과 필수 성비를 보지 않는다**(1:1 교환은 정원이 안 바뀌어 PoC에서는 문제가 없었지만, 이동·인원이 다른 묶음 교환에서는 정원이 바뀐다). Gate 1은 `HostSession` 생성자의 `canApply` 주입 자리에 "어댑터 → `validateHard`" 함수를 넣어, 협의회 경로와 편집기 경로가 **같은 검증기**를 쓰게 한다. 참여자 집계의 `constraintSummary.mustViolationCount`도 같은 검증기 결과로 채운다.

### 7.5 되돌리기

- 변경 기록의 각 항목은 `fromClassIds`를 가진다. 되돌리기 = 같은 학생들을 `fromClassIds`로 보내는 동작을 새로 만들고, 같은 `preview` → 확정 경로를 탄다(`undoOfVersion` 표시). 다시 하기도 같은 방식.
- 되돌리기 미리보기가 실패하는 경우(예: 그 사이 스냅샷이 바뀜)는 실패 원인을 보여 주고 적용하지 않는다.

---

## 8. Gate 1 구현 모듈 구조 (제안)

```text
app/                                   # 정적 사이트 루트 (04 문서의 빌드 도구로 묶음)
  index.html
  src/
    core/                              # 순수 ESM, 화면·브라우저 의존 없음 → node --test 로 시험
      schema/        ← poc/collect-sync/schema.mjs (이름 그대로) + §2.2 [G1 추가] 검사
      collect/       ← poc/collect-sync/collector.mjs
      crypto/        ← poc/collect-sync/crypto_pack.mjs (+ ProjectWorkspace payload)
      sync/          ← poc/collect-sync/sync_protocol.mjs (+ MOVE·undoOfVersion, canApply 주입)
      projections/   ← poc/collect-sync/projections.mjs (+ participantStatsLevel, optionalRuleSlots 금지 키)
      adapter/       [G1 추가] toEngineInstance.mjs (§2.8)
      validator/     ← poc/synthetic/validator.mjs (엔진 import 금지 규칙 유지)
      engine/        ← poc/engine/model.mjs, preflight.mjs, solver_lns.mjs, solver_highs.mjs(지연 로딩), baseline_zigzag.mjs(시험 비교용)
      editor/        [G1 추가] bundles.mjs(§7.1), editOps.mjs(§7.2), preview.mjs(§7.3), history.mjs(§7.5), selection.mjs(§4.5 다중 선택 토글)
      explain/       [G1 추가] deviationCard.mjs(§4.4.1 explainDeviations — validator 함수만 import, 엔진 import 금지), deviationText.mjs(문장 틀)
      importers/     [G1 추가] roster.mjs, scores.mjs (머리글 짝맞춤, 동명이인·중복·누락 점검)
      exporters/     [G1 추가] excel.mjs (teacherExcelRows/publicExcelRows → 파일, 출력 전 scanForLeaks)
    worker/
      engine.worker.mjs                # preflight → LNS(기본 1안, 선택 2~3안) → (HiGHS) → validate → explainDeviations, 진행 메시지
    transport/
      broadcast.mjs                    # BroadcastChannel (전자칠판)
      webrtc.mjs     [미검증]          # DataChannel + 수동/QR 시그널링
    ui/                                # 화면 S1~S9 (04 문서의 UI 방식)
      components/  GradeSlider, GradeBarChart, MetricsTable, PreviewPanel, StatusBanner ...
  test/
    fixtures/        # 합성 자료 생성기 하나로 합침 (generator.mjs + fixtures.mjs, D9)
    unit/            # node --test
    e2e/             # 브라우저 자동화 (§9)
```

- **의존 방향:** `ui → core`, `worker → core/engine·validator·adapter·explain`, `core/validator`와 `core/explain`은 `core/engine`을 import하지 않는다(시험으로 강제: import 문 검사).
- **엔진 버전 표시:** `engineVersion` = 앱 버전 + 엔진 파일 지문. `PlanGeneration`에 기록.

---

## 9. Gate 1 검증 계획 (E2E 포함)

### 9.1 원칙

- 합성 자료만. 실제 학생 명단·성적·관계는 저장소·시험·로그·AI 입력 어디에도 넣지 않는다.
- "보고는 증거가 아니다": 모든 합격 판정은 명령 실행 결과(종료 코드·통과 수)로 남긴다.
- 브라우저 시험은 크롬·엣지(자동), 웨일(수동 점검표). 학교 PC 1대 이상에서 시간 측정.

### 9.2 필수 E2E 시나리오 (brief §13 E2E 1~6 대응)

| # | 시나리오 | 합격 기준 | 자료 |
|---|---|---|---|
| E1 | 담당자가 합성 명단·성적(별도 파일, 순서 섞음)을 가져와 학급별 배포 파일 생성. 각 담임 화면(브라우저 창 5개)이 자기 반 등급·관계를 서로 다르게 입력, **다른 반 학생**과 관계 지정 | 담임 화면에 다른 반 등급·성적이 0건(누출 검사), 관계 대상 검색 결과는 4항목만 | 136명 5반, 136명 6반 |
| E2 | 일부 학급만 제출 → 원클릭 비활성 + 미제출 반 문장. 나머지 제출 → 활성 | `readyForOneClick` false→true, 화면 문장 일치 | 〃 |
| E3 | 같은 쌍 중복 관계(같은 방향) 자동 통합 + 반대 요구 충돌 표시 → 담당자 해소. 옛 명단 파일·옛 버전 파일 거부. 재제출 | 담당자 키보드 입력 = 충돌 해소의 결정자 이름·선택뿐(자료 재입력 0) | 〃 |
| E4 | 원클릭 → 첫 초안 표시 → 최선 1안(A안) → 편차 설명 카드. 이어서 [비교할 안 더 만들기] → 2~3안 (D-005) | 독립 검증기 `valid=true`, `objective = validatorScore`(모든 안), 극단 몰림 경고 0(합성 기본 시나리오 기준), 2~3안은 서로 `isIsomorphic=false`·최소 거리 ≥ `d`, 편차 설명 카드의 모든 줄에 evidence 존재(§4.4.1), 시간 측정(첫 초안·1안·3안·카드 계산 각각) | 136/5, 136/6, 300/10 |
| E5 | 협의회: 참여 창 3개 승인, 호스트가 ① 1:1 교환 ② 묶음 교환 `[A+B]↔[C+D]` ③ 묶음 단순 이동 ④ 필수 위반 교환 시도(차단) ⑤ 되돌리기 | 모든 참여 화면의 버전·`stateHash`·배정 일치, 강조 표시, ④는 확정 버튼 비활성 + 위반 학생·조건 문장, 미리보기 수치 = 확정 후 수치 | 136/5 (+ 묶음 2개 이상 포함 시나리오) |
| E6 | 최종 확정 → 교사용·게시용 엑셀 → 세션 종료 | 확정 직전 검증 통과, 엑셀 누출 검사 0건, 종료 후 참여 화면 자료 0, 미충족 기능(다른 기기 연결 등)은 결과표에 "미충족/임시 대안"으로 표시 | 〃 |

### 9.3 추가 필수 시험 (brief §13 추가 사례 + 이 설계의 새 부분)

| 영역 | 시험 | 비고 |
|---|---|---|
| 어댑터 | §2.8의 ①~⑤ | 새 코드 |
| 수합 | 03 테스트 A~L 65개(1차 검수 회귀 F6~F8·I14~I18, 2차 검수 회귀 I19~I22 포함)를 Gate 1 코드로 다시 통과 | 회귀 |
| 제외 학생 | `excluded=true` 학생이 ① `ownStudents` ② `otherStudents` ③ `rosterByClass`(`rosterCount`)에 없음, 그 학생 평가가 든 제출은 `UNKNOWN_STUDENT`, 그 학생 없이 낸 제출은 `MISSING_STUDENTS` 아님, 엔진·검증기 배정 대상 아님(`EXCLUDED_ASSIGNED`) (§2.3, D12) | 새 규칙 |
| 성적 미사용 | `academicSettings.enabled=false`로 136/5 편성: 성적 특징 0개, `acadMissing` 집계 없음(전 학생 누락으로 세지 않음), `objective = validatorScore`, S4·S5·엑셀에 성적 열 없음, 참여자 자료에 `scoreAvg` 없음 (§2.2, D13) | 새 규칙 |
| 편차 설명 카드(D-005) | ① 136명/5반 인원 차이 1 → 분류 ①과 나머지 문장, 135명/5반은 인원 줄 없음 ② 필수 분리 그룹으로 남학생 차이가 강제되는 합성 시나리오 → 분류 ②, 카드가 "막힘"이라 한 후보를 **시험이 따로** `validateHard`로 다시 돌려 모두 위반·코드별 개수 일치 ③ 맞바꿈 시나리오 → 분류 ③, 나열된 후보 모두 `balanceScore` 증가 ④ 일부러 나쁘게 바꾼 편성안 → "개선 가능", 제시된 교환을 적용하면 범위 감소·점수 비증가 ⑤ 모든 줄이 evidence와 1:1(문장 틀 밖 문장 0) ⑥ 시간 예산 0.01초 → 분류 대신 "확인되지 않음" ⑦ 참여자·전자칠판·엑셀 자료에 카드 0건(`scanForLeaks`) ⑧ 성적 미사용이면 성적 줄 없음 | 새 기능 |
| 다중 선택(S5) | 묶음 [A+B] 선택 뒤 상대 반 C·D를 차례로 누르면 상대 쪽 [C, D](교체 아님), 다시 누르면 빠짐, 세 번째 반 선택 시 확인 질문, 선택 인원 비교 줄 문장, 키보드만으로 같은 조작 | 브라우저 |
| 반별 비밀번호 일괄 수합(S3) | 반별 비밀번호 5개로 만든 제출 5개 + 이름을 바꾼 파일 1개 + 손상 파일 1개를 한 번에 놓기 → 5개 자동 열림(이름 바뀐 파일도 내용 기준), 손상 파일은 재시도 없이 `TAMPERED_OR_CORRUPTED`, 모르는 비밀번호 파일만 파일별 입력칸, 다른 반 비밀번호로 열린 제출은 경고 후 받지 않음, 비밀번호가 저장소(`localStorage`·작업 파일·엑셀)에 0건 | 새 흐름 |
| 검증기 | `validator.test.mjs` 14개 + 엔진 import 금지 검사 | 회귀 |
| 엔진 | 02의 16개 시나리오: 불가능 (a)~(d)·(c-2) 사전 점검 INFEASIBLE, (e) HiGHS INFEASIBLE, `edge_unreviewed` NOT_READY, 시간 부족 UNKNOWN, P−N 함정 검출 | 회귀 |
| 묶음 편집(D-004) | ① 묶음 학생 하나 선택 시 묶음 전원 자동 선택 ② 동반 사슬 A-B, B-C → [A+B+C] ③ 묶음↔묶음 같은 인원 교환 성공 ④ 목표 반에 필수 분리 상대가 있으면 차단 + 그 학생 이름·조건 표시 ⑤ 상대 묶음 구성원의 고정 위반 차단 ⑥ 인원이 다른 교환에서 정원 초과 차단 ⑦ 필수 성비 켠 상태에서 남↔여 1:1 교환 차단 ⑧ 권장 동반만 있는 학생은 묶음이 아님 ⑨ 되돌리기 후 배정이 원래와 완전히 같음 ⑩ 교환 200회 무작위(유효한 것만 적용) 후 편성안이 항상 `valid` | 새 기능 |
| 슬라이더 | 7개 값 외 입력 불가, 키보드 ↑↓·Home·End·0·Enter, 설명 7줄 항상 보임, 값 변경 시 `reviewed=true`, 보기만 하면 `reviewed` 변화 없음, 분포 즉시 갱신 | 브라우저 |
| 차트 | 막대 합계 = 학급 인원(모든 반), 구간 순서 −3→+3, 비율 보기 합 100% | 브라우저 |
| 가져오기 | 동명이인, 중복/누락 학생 ID, 명단·성적 순서 불일치, 석차/원점수, 과목별 누락 | 합성 |
| 개인정보 | 정적 사이트 결과물(빌드 폴더)에 학생 자료 0, 외부 요청 0(브라우저 네트워크 기록), URL에 자료 0, 게시용·전자칠판 누출 0, `optionalRuleSlots` 미출력 | 자동 |
| 협의회 | 늦은 접속·재접속·누락·중복·순서·종료·권한 없는 명령(03 I1~I13), 참여 단계·지문·재동기화 확인(03 I14~I18), 늦은 구버전 스냅샷·같은 버전 중복 묶음·옛 응답·위조 큰 버전 바로잡기(03 I19~I22) + 새 연결 재접속 시 재승인 | 회귀 |
| 성능 | 브라우저에서: 첫 초안 시간, 1안(5초) 시간, 3안 시간, 편차 설명 카드 계산 시간(300명/10반), 검증 1회, 미리보기 반응, `.classpack` 암복호화 1회(PBKDF2 600,000회), 300명 일괄 가져오기 — 학교 PC 포함 | **Gate 0 미측정 항목** |
| 현장 연결 | 학교 와이파이에서 노트북 2~6대 WebRTC 연결, 업무망↔노트북, 외부 STUN 접근, 수동/QR 시그널링 1명당 소요 시간, 끊김·재연결 | **Gate 0 미측정**, 실패 시 S6 배너 + 교사 보고 |

### 9.4 Gate 1 합격 판정

- 위 E1~E6 전부 통과 + 회귀 시험 전부 통과 + 성능 측정값 기록.
- 현장 연결 시험이 실패하면 Gate 1은 "전자칠판 임시 대안으로 진행, **각 교사 기기 실시간 열람 요구 미충족**"으로 보고하고 교사 확인을 받는다. 이 상태를 "완성"으로 표시하지 않는다.

---

## 10. 남은 위험과 미검증 항목 (요약 — 상세는 02 §8, 03 §12)

1. 실제 브라우저·학교 PC 속도 미측정(엔진, PBKDF2).
2. WebRTC·로컬망 WebSocket 연결 미측정(탁상 검토만).
3. D-004 묶음 이동·교환은 설계만 있음(§7). D-005 근거 기반 편차 설명 카드(§4.4.1)도 설계만 있고, 브라우저 계산 시간은 미측정.
4. 어댑터(§2.8)·`[G1 추가]` 필드 전체가 새 코드.
5. 실제 규모에서 OPTIMAL 증명 없음, HiGHS 하한이 느슨함(136명/5반 예열 간격 20.7%).
6. 300명 규모의 "숨은 불가능"을 HiGHS가 시간 안에 증명할 수 있는지는 소규모 (e)로만 확인.
7. 가중치·성적 유효 기준·후보 다양성 `d=3`·성비 필수 여부·참여자 집계 공개 범위는 임시값 → `06`.
8. 참여자 화면 집계로 교환 학생 등급 추론 가능(§2.11) → 기본값을 안전한 쪽으로 두고 `06` 질문 3.
9. 암호화 파일은 보낸 사람을 증명하지 않음, 새 연결 재접속은 재승인 필요, 종료 순간 오프라인 참여자는 다시 연결될 때까지 자료가 남음(03 §12).
