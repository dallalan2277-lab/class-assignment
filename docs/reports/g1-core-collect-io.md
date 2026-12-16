# Gate 1 · W2 결과 보고 — core(스키마·수합·암호화·동기화·프로젝션·입출력) + 전송 어댑터

- 워커: `g1-core-collect-io` (Claude Opus 5.5)
- 작업일: 2026-12-16
- 명세: `docs/specs/gate1-w2-core-collect-io.md`
- 상태: **완료** — 시험 99개 모두 통과(EXIT 0). 커밋·푸시 안 함. 합성(가상) 자료만 사용.

## 1. 한눈에 보기

| 무엇 | 결과 |
|---|---|
| Gate 0 PoC 시험 65개 이관 | 65개 모두 통과(A~L). 확인 내용은 같고, Gate 1 설계에 맞춰 시험 장치만 고침(§5: 대용 검증기 주입, 집계 수준 `full` 명시, K1 검사 대상) |
| Gate 1 새 시험 | 34개 추가(K2, M~V) — 모두 통과 |
| 완료 기준 명령 | `node --test C:\Users\USER\projects\class-assignment\app\test\unit\collect_sync_io.test.mjs` → **tests 99 / pass 99 / fail 0, EXIT=0** (약 29~41초) |
| 브라우저 순수 ESM | K1: 내 파일 11개는 `node:`·require·Buffer·process·동적 import·외부 패키지 import 0건 / K2: `app/src/core/*`·`app/src/transport/*` **전체 26개 파일**(W1 파일 포함) Node 전용 API 0건 |
| 다른 워커 시험 영향 | W1 `engine_editor_explain.test.mjs` 36/36 통과(W1 코드는 내 모듈을 import 하지 않음) |

## 2. 만든·고친 파일 (담당 파일만)

| 파일 | 내용 |
|---|---|
| `app/src/core/schema/schema.mjs` | PoC 이관 + `excluded`(true/false, 좌석 중복은 제외 학생 빼고, 제외 학생 학급 고정 금지 `EXCLUDED_FIXED`), `scores`({과목: 숫자\|null}), `academicSettings`, `targetClassSettings.classes`(minSize·maxSize), `genderRule`, `balanceSettings`, `numberingRule`, `optionalRuleSlots` 검사. 새 항목은 **있을 때만** 검사(옛 자료 호환). `validateWorkspace`, `findSecretLikeKeys`, `activeStudents`, `isAcademicEnabled` 추가 |
| `app/src/core/collect/collector.mjs` | PoC 이관(g0-fix 모순 해소 방어 포함) + 제외 학생 3곳 제외 + `batchImportEncryptedSubmissions` + 작업 파일 `toWorkspace` / `Collector.fromWorkspace` + `guessClassFromFileName`, `explainImportCode` |
| `app/src/core/crypto/crypto_pack.mjs` | PoC 이관(PBKDF2-SHA256 600,000회 + AES-256-GCM + 머리글 AAD) + `packWorkspace` / `unpackWorkspace` |
| `app/src/core/sync/sync_protocol.mjs` | PoC 이관(g0-fix·g0-fix2의 reqId·버전 단조·위조 버전 방어 모두 유지) + `applyEdit`(SWAP·MOVE·undoOfVersion) + `undo`/`redo` + 외부 검증기 `canApply` 주입 + `setParticipantStatsLevel` |
| `app/src/core/projections/projections.mjs` | PoC 이관 + 참여자 집계 수준(`sizeGender` 기본 / `full`) + 성적 미사용 처리 + 누출 금지 항목에 `deviationCard`, `optionalRuleSlots` 추가 |
| `app/src/core/importers/tableParser.mjs` | 새로 만듦: CSV/TSV/붙여넣기 읽기, SheetJS 주입 시 엑셀 읽기 |
| `app/src/core/importers/roster.mjs` | 새로 만듦: 명단 가져오기 |
| `app/src/core/importers/scores.mjs` | 새로 만듦: 성적표 따로 가져오기 |
| `app/src/core/exporters/excel.mjs` | 새로 만듦: 교사용·게시용 내보내기(누출 검사 필수) |
| `app/src/transport/broadcast.mjs` | PoC 전자칠판 클래스를 옮겨 보강 |
| `app/src/transport/webrtc.mjs` | 새로 만듦: WebRTC 수동/QR 연결 |
| `app/test/unit/collect_sync_io.test.mjs` | PoC 65개 이관 + 새 시험 34개 |

`app/package.json`, `app/test/fixtures/`, W1 파일은 건드리지 않았다. `npm install` 도 하지 않았다.

## 3. 기능별 설명과 정한 것

### 3.1 제외 학생(전출 등, `excluded: true`)
- 배포 패키지의 **자기 반 명단(ownStudents)**, **관계 상대 검색(otherStudents)**, 수합기의 **학급 명단 수(rosterCount/rosterByClass)** 세 곳 모두에서 뺀다.
- 그래서 제외 학생 평가가 없어도 "입력 안 된 학생"으로 막히지 않고, 반대로 제외 학생 평가를 끼워 넣은 제출은 `UNKNOWN_STUDENT` 로 통째로 거부된다(시험 M1·M2).
- 참여자 화면·전자칠판·게시용/교사용 내보내기에도 제외 학생은 없다(M3).

### 3.2 반별 비밀번호 일괄 가져오기 `batchImportEncryptedSubmissions` (05 §4.3 규칙 1~5)
1. 파일 이름으로 반을 추측해 그 반 비밀번호를 **먼저** 시도한다(힌트일 뿐, 순서만 바뀜). `C1` 은 `C10`과 헷갈리지 않게 낱말 단위로 찾고, "5반"처럼 쓰인 이름은 학급 이름의 "5반"이 하나뿐일 때만 맞춘다.
2. 안 열리면 메모리의 반별 비밀번호를 차례로 시도한다(같은 비밀번호는 한 번만).
3. 내용의 `currentClassId` 로 반을 정한다. 파일 이름과 다르면 `NAME_CLASS_MISMATCH` 안내 후 **내용 기준**으로 받는다.
4. 연 비밀번호가 그 반에 등록된 비밀번호와 **값이 다르면** `OPENED_WITH_OTHER_CLASS_PASSWORD` 경고와 함께 받지 않는다. 두 반이 같은 비밀번호를 쓰기로 약속한 경우는 값이 같으므로 허용한다. 담당자가 파일마다 직접 입력한 비밀번호가 다른 반 것과 같아도 거부하고, 어느 반 것도 아니면 `UNREGISTERED_PASSWORD` 안내만 붙여 받는다.
5. 학년 공통 비밀번호(`commonPassword`)를 주면 그것 하나로만 연다.
- 비밀번호는 맞는데 손상·변조된 파일(`TAMPERED_OR_CORRUPTED`)과 파일 형식 오류는 **다른 비밀번호를 더 시도하지 않고** 바로 보고한다(시험 P2: 시도 1회 확인).
- 어떤 등록 비밀번호로도 안 열린 파일만 `needsPassword` 목록으로 돌려준다. 화면은 그 파일에만 입력칸을 보여 주고 `filePasswords` 로 다시 부르면 된다(P3).
- 놓는 순서와 무관하게 같은 결과(반·제출 버전·파일 이름 순으로 받음, P1에서 거꾸로 놓아도 스냅샷 지문 같음).
- **비밀번호는 메모리에만**: 보고서에는 "어느 반 비밀번호로 열렸는지(`class:C3`)"만 남고 비밀번호 글자는 없다. 시험 P1·P3에서 보고서·작업 파일 JSON에 비밀번호 글자 0건, P6에서 일괄 가져오기와 작업 파일 저장 중 `localStorage`·`sessionStorage`·`indexedDB` 접근 0회를 확인했다.

### 3.3 담당자 작업 파일(ProjectWorkspace)
- `collector.toWorkspace()` → `packWorkspace()`(같은 .classpack 암호화) → `unpackWorkspace()` → `Collector.fromWorkspace()`.
- 저장: 프로젝트, 반별 최신 제출물(+받은 시각), 충돌 해소 결정, 스냅샷, 편성안, 생성 기록, 변경 기록. **거부 기록은 저장하지 않는다**(다시 열면 대시보드의 지난 오류 목록은 비어 있음 — 필요하면 다시 가져오면 됨).
- 복원할 때 제출물은 수합기 검사를 처음부터 다시 통과해야 하고, 스냅샷은 내용 지문을 다시 계산해 맞아야 하며(`WORKSPACE_SNAPSHOT_TAMPERED`), 편성안은 등록 검사를 다시 거친다.
- 비밀번호처럼 보이는 항목 이름(password·비밀번호·secret·passphrase)이 어디에든 있으면 저장 자체를 거부한다(`SECRET_FIELD_FORBIDDEN`, Q2).

### 3.4 편집 확정 `applyEdit` (호스트 전용)
- 두 모양을 받는다: 전송 모양 `{command, studentIds, toClassIds, undoOfVersion?}` / 편집기 모양(05 §7.2) `{command, sideA, sideB, toClassIdForA}`.
- SWAP = 정확히 두 반 사이 교환(묶음 2:1 등 가능), MOVE = 한 반 학생들을 다른 한 반으로. 구조가 틀리면 검증기에 가기 전에 거부(`STRUCTURE_INVALID`, `SAME_CLASS`, `UNKNOWN_CLASS`, `DUPLICATE_STUDENT`, `UNKNOWN_STUDENT`, `INVALID_OP`).
- **검증은 주입된 `canApply(next, {op, prevAssignment})` 로만** 한다. 넣지 않으면 모든 편집을 거부한다(`VALIDATOR_REQUIRED`, fail-closed). 검증기가 예외를 던지면 `VALIDATOR_ERROR`. 실제 앱은 W1 어댑터 → 독립 검증기를 넣으면 된다.
- 통과하면 버전 +1, 참여자에게 DELTA(`op` 에 `fromClassIds`, 되돌리기면 `undoOfVersion` 포함), 변경 기록(ChangeLogEntry: planId, fromVersion, toVersion, at, actor, op, validation) 1건.
- `undo()` 는 직전 편집의 반대 동작을 **새 버전으로** 적용(`undoOfVersion` 표시, 검증기 다시 거침), `redo()` 는 다시 적용. 새 편집이 오면 다시 하기 목록을 비운다. `undoOfVersion` 이 실제 반대 동작과 다르면 `UNDO_MISMATCH`, 없는 버전이면 `UNKNOWN_VERSION`.
- PoC 이름 `applySwap(a, b)` 는 그대로 두고 같은 `applyEdit` 경로를 쓴다.

### 3.5 참여자 집계 수준·성적 미사용
- 기본은 `sizeGender`(반별 인원·남·여 + 필수 조건 위반 수만). `full` 이면 7단계 분포·P·N 등과 성적 집계까지.
- `academicSettings.enabled === false` 이면 `scoreAvg`·`scoreValidCount`·`scoreMissing` 항목 자체가 없다(값 0이 아니라 항목 없음). 교사용 내보내기에서 성적 열을 요청하면 `ACADEMIC_DISABLED` 로 거부.
- 협의 중 `setParticipantStatsLevel()` 로 바꾸면 모든 참여자에게 **전체 스냅샷**을 다시 보낸다(변경분만 보내면 안 바뀐 반에 옛 항목이 남기 때문, N3).

### 3.6 명단·성적 가져오기
- 표 읽기: 따옴표 칸, 따옴표 두 번(`""`), 칸 안 줄바꿈, CRLF/LF/CR, UTF-8 BOM, 구분자 자동 판별(탭·쉼표·세미콜론), 빈 줄 건너뛰기. 빈 줄을 건너뛰어도 점검 결과의 **행 번호는 원본 CSV/엑셀 행 번호 그대로**(엑셀 시트가 3행부터 시작해도 맞음, S4). 바이트는 UTF-8 먼저, 깨지면 EUC-KR(옛 한글 엑셀 CSV). 엑셀 파일(.xlsx)은 **호출하는 쪽이 SheetJS 를 넘길 때만** 읽고, 없으면 "CSV로 저장하거나 붙여 넣어 달라"는 `XLSX_ADAPTER_REQUIRED`.
- 명단: 머리글 자동 맞춤(이름·성명 / 성별·남녀 / 학년 / 반 / 번호·출석번호 / 제외·전출 / 학번), 제목 줄이 먼저 있어도 머리글 줄을 찾는다. 못 찾으면 `MAPPING_INCOMPLETE` + 수동 맞춤(열 이름 또는 열 번호). 학생 ID 는 이름·학번이 아닌 내부 ID(`stu-0001`…, 이미 쓰는 ID 는 건너뜀). 점검: 동명이인(경고), 같은 반·번호(오류, 제외 학생은 빼고), 빈 칸·성별·반·번호·제외 값 오류.
- 성적: 학생ID·학번 → 반·번호(+이름 확인) → 이름만(그 이름이 한 명일 때만) 순으로 찾으므로 **줄 순서가 달라도 된다**. 반·번호는 맞는데 이름이 다르면 반영하지 않음(`SEAT_NAME_MISMATCH`). 과목은 교사가 고르고(합계·평균·석차 같은 열은 후보에서 뺌), 방향은 원점수/석차. **빈 칸·`-`·`결시` 등은 0점이 아니라 `null`**. 유효 과목 수가 `minSubjects`(기본 3, 과목이 적으면 그 수) 이상일 때만 있는 과목 평균을 쓰고 아니면 `null` — W1 검증기의 `computeAcademic` 규칙(유효 수 ≥ minSubjects 이고 > 0)과 같게 맞췄다(W1 코드는 import 하지 않고 규칙만 같게 구현).

### 3.7 내보내기 `exportAssignment`
- 게시용: 새 반·새 번호·이름만. 교사용: + 성별·이전 반·이전 번호. 등급·성적은 학교가 승인한 항목(`approvedSensitiveFields`)만.
- **파일을 만들기 직전에 누출 검사**를 하고, 걸리면 바이트를 만들지 않는다(`LEAK_BLOCKED`, 반환값에 `bytes` 없음). 엑셀(SheetJS)도 검사 통과 뒤에만 쓰기 함수를 부른다(U4에서 차단 시 쓰기 호출 0회 확인).
- CSV 는 UTF-8 BOM + CRLF(한글 엑셀에서 바로 열림). `= + - @` 로 시작하는 글자 칸은 앞에 `'` 를 붙여 엑셀 수식 실행을 막는다. 누락 성적은 빈 칸(0 아님).

### 3.8 전송 어댑터
- `broadcast.mjs`(같은 PC 전자칠판 창): 보내기 전 누출 검사(실패하면 전송 0건), 받는 창도 한 번 더 검사해 통과한 것만 화면에 올림. 늦게 연 창은 자동으로 현재 화면을 요청하고, 협의가 이미 끝났으면 종료 신호를 받는다. `close()` 로 채널 정리. PoC 에서는 `sync_protocol.mjs` 안에 있던 클래스를 이 파일로 **옮겼다**(구현은 한 곳에만).
- `webrtc.mjs`(다른 기기): 신호 서버 없이 호스트의 "제안 문자열"과 참여자의 "응답 문자열"을 QR/복사로 옮겨 연결. 문자열은 `CA1.`(압축 없음) / `CA1Z.`(브라우저 압축) 한 줄. **기본 `iceServers: []` 라 외부 서버 요청 0건**(학교가 승인할 때만 STUN 지정). 열린 뒤에는 `HostSession`·`ParticipantClient` 에 문자열 메시지를 그대로 넘긴다(`RtcHostHub` 가 참여자별 연결을 묶음). 상태: idle → gathering → waiting_answer/connecting → connected / failed / closed, 오류: `WEBRTC_UNSUPPORTED`, `ICE_FAILED`, `CONNECT_TIMEOUT`(호스트: 응답을 넣은 뒤 20초), `ANSWER_WAIT_TIMEOUT`(참여자: 응답 문자열을 만든 뒤 사람이 옮기는 시간까지 기본 10분), `SIGNALING_FAILED`(브라우저 SDP 함수 예외 — 멈춘 상태로 두지 않음), `BAD_SIGNAL`, `WRONG_SIGNAL_TYPE`, `SESSION_MISMATCH`, `CHANNEL_CLOSED`, `NOT_CONNECTED`. 실패 알림에는 **"학교망 현장 시험 전"** 표시와 임시 대안 안내(같은 PC 전자칠판 / 암호화 파일)가 함께 간다(`WEBRTC_FIELD_STATUS.fieldTested = false`).

## 4. 검증 근거 (실제 실행)

```
> node --test C:\Users\USER\projects\class-assignment\app\test\unit\collect_sync_io.test.mjs
✔ A. 공통 스키마 … ✔ L. 처음부터 끝까지 (E2E, 합성 데이터)      ← PoC 65개
✔ M. [G1] 제외 학생(전출 등)은 세 곳 모두에서 빠진다
✔ N. [G1] 참여자 집계 수준과 성적 미사용
✔ O. [G1] 편집 확정 applyEdit (SWAP·MOVE·되돌리기, 검증기 주입)
✔ P. [G1] 반별 비밀번호 일괄 가져오기 (05 §4.3 규칙 1~5)
✔ Q. [G1] 담당자 작업 파일(ProjectWorkspace) 암호화 저장·복원
✔ R. [G1] 누출 검사: 편차 설명 카드·추가 규칙 대상은 어떤 공개 화면에도 없다
✔ S. [G1] 명단 가져오기 (CSV·붙여넣기·엑셀)
✔ T. [G1] 성적표 따로 가져오기 (순서 달라도 반·번호·이름으로 맞춤, 누락은 0점 아님)
✔ U. [G1] 내보내기 (내보내기 직전 누출 검사 필수)
✔ V. [G1] 전송 어댑터: 같은 PC 전자칠판(BroadcastChannel) · 다른 기기(WebRTC 수동/QR 연결)
ℹ tests 99
ℹ pass 99
ℹ fail 0
EXIT=0
```

명세가 요구한 신규 시험과 시험 번호:

| 요구 | 시험 |
|---|---|
| `excluded=true` 3곳 제외 | M1, M2, M3 |
| `academicSettings.enabled=false` 프로젝션 | N2 (+ N1 기본 수준, N3 수준 변경) |
| 반별 비밀번호 일괄 수합: 이름 바뀐 파일·손상 파일·타 반 비밀번호 거부·저장소 0건 | P1, P2, P4, P6 (+ P3 개별 입력, P5 공통 비밀번호) |
| `MOVE`/`undoOfVersion` 동기화 | O1, O3 (+ O2 묶음 SWAP, O4 fail-closed·구조 오류, O5 검증기 거부 시 전송 0건) |
| `deviationCard` 누출 차단 | R1 (+ `optionalRuleSlots`) |
| 명단/성적 가져오기: 순서 불일치·동명이인·석차·누락 | S1~S4, T1, T2 |
| 교사용/게시용 내보내기 누출 검사 | U1~U4 |
| 브라우저 순수 ESM | K1(내 파일 11개), K2(core·transport 전체 26개) |
| 작업 파일 암호화 | Q1, Q2 |
| 전송 어댑터 | V1(전자칠판), V2(WebRTC 위 협의회 동기화 전체), V3(실패 상태) |

시험에서 쓴 SheetJS 는 W1 이 설치한 `app/node_modules/xlsx`(0.20.3)이며 **시험 파일에서만** 불러온다. 앱 코드(내 모듈)는 SheetJS 를 직접 불러오지 않고 주입받는다.

## 5. 이관하면서 바꾼 점 (PoC 와 다른 점)

1. **편집 검증 fail-closed**: PoC 의 `HostSession` 은 검증기가 없으면 PoC 안의 `checkMustConstraints` 로 검사했다. 이제는 검증기를 넣지 않으면 모든 편집을 거부한다. 그래서 이관한 PoC 시험의 시험 장치(`rig`)는 **시험 전용 대용 검증기**(`checkMustConstraints` 를 감싼 `standInCanApply`)를 넣는다. 실제 앱은 W1 독립 검증기를 넣어야 한다.
2. **PoC 시험은 `participantStatsLevel: 'full'` 로** 돌린다: PoC 시험은 7단계 분포·P·N 이 참여자 화면에 있다고 확인하는데, Gate 1 기본값은 `sizeGender` 이다. 그래서 PoC 시험 도우미(`readyCollector`)의 호스트 상태에 `'full'` 을 명시했다. 기본값 동작은 새 시험 N1·N3 이 따로 확인한다.
3. 전자칠판 클래스(`BoardBroadcaster`/`BoardDisplay`)를 `sync_protocol.mjs` 에서 `transport/broadcast.mjs` 로 옮겼다(J6 시험은 새 위치를 import).
4. K1(브라우저 호환) 검사 범위: 내 담당 파일 11개는 상대 경로 import 만 허용하는 엄격한 검사, core·transport 전체는 K2에서 Node 전용 API 검사만 한다. W1 엔진은 번들러가 처리하는 `highs` 패키지 import 와 Worker 안의 동적 import 를 쓰므로 "상대 경로만" 규칙은 W1 파일에 적용하지 않았다(W1 담당 범위).
5. PoC 의 `importEncryptedSubmissions(collector, files, password)` 는 그대로 남겼다(E2E 시험 L이 사용). 새 화면은 `batchImportEncryptedSubmissions` 를 쓰면 된다.

## 6. 남은 일·주의할 점 (통합 담당에게)

- **WebRTC 는 가짜 연결로만 시험했다.** 특히 참여자 브라우저는 응답 문자열을 만든 직후부터 연결 확인을 시작하므로, 호스트가 응답을 늦게 넣는 동안 브라우저가 스스로 `failed` 로 끝낼 수 있다(그러면 제안 QR 부터 다시). 실제 브라우저에서 몇 분까지 기다려도 되는지 현장 시험에서 확인해야 한다. 실제 브라우저·학교망(방화벽·같은 망 직접 연결 가능 여부)에서는 아직 시험하지 않았다. 화면에는 `WEBRTC_FIELD_STATUS.banner` 를 보여 주고, 실패 시 함께 오는 `fallbackAdvice` 를 안내하면 된다. 제안 문자열 길이는 SDP 후보 수에 따라 수백~천여 글자이므로, QR 하나에 안 들어가면 복사·붙여넣기를 함께 제공해야 한다(QR 그림 만들기는 이 모듈 범위 밖).
- `applyEdit` 의 `canApply` 에는 W1 독립 검증기(필수 분리·동반·학급 고정·정원·필수 성비 재계산)를 연결해야 한다. 검증 결과를 `{ ok, code?, violations?, validation? }` 로 돌려주면 `validation` 은 변경 기록에 그대로 들어간다.
- 작업 파일을 다시 열면 이전 "거부된 제출" 기록은 복원되지 않는다(의도된 설계). 필요하면 화면에서 "지난 오류는 저장되지 않음"을 안내.
- 성적 가져오기에서 반 글자(예: "3반")는 명단 가져오기가 만든 학급 이름(`3반` 또는 `1학년 3반`)의 숫자로 학급 ID 를 찾는다. 학교가 반 이름을 "사랑반"처럼 숫자 없이 쓰면 학생ID·학번 열이나 수동 맞춤이 필요하다.
- 명단 가져오기의 학년 열은 학급 이름(`1학년 3반`)과 "여러 학년이 섞임" 경고에만 쓴다(학급 ID 는 `C3` — 여러 학년을 한 번에 넣는 기능은 아직 없음).
- 새 번호 규칙은 `name_ko`(가나다 이름순, 동명이인은 이전 반·번호 순) 하나뿐이다 [교사 확인 필요 — PoC 와 같음].
