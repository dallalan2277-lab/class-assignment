# Gate 0 1차 검수 결함 수정 보고 (g0-fix)

2026-12-16 · g0-fixer (Claude Opus 5.5 High) · 대상: `docs/reports/g0-review-astra.md`의 결함 4건

## 한눈에 보기

| 결함 | 내용 | 결과 |
|---|---|---|
| 1 [높음] | 한 분리 그룹을 두 결정이 서로 반대로 정해도 둘 다 승인되어 필수 분리가 빠짐 | **수정.** 모순된 결정은 저장하지 않고 거부한다. 되살아난 옛 결정과의 모순도 차단하고, 그룹을 빼면 함께 풀리는 쌍을 미리 보여 준다 |
| 2 [높음] | 늦게 온 `WELCOME`이 v2를 v1로 되돌리고, `JOIN_PENDING`이 승인 상태를 덮어씀 | **수정.** 참여 단계 메시지는 참여 단계에서만 받는다. 승인 뒤에는 버전·토큰·상태를 못 바꾼다 |
| 3 [높음] | 재접속 응답 전, 상태 지문 불일치 때도 "실시간"(`isLive=true`) | **수정.** 지문을 먼저 확인하고, 맞기 전에는 화면과 임시 저장에 올리지 않는다. 확인 전에는 `resyncing`이며 `isLive=false`다. 빈 `DELTA_BATCH`나 오래된 묶음으로는 확인되지 않는다. 05 상태표에 반영했다 |
| 4 [중간] | 02 문서 12행이 Node 측정을 브라우저 실측처럼 씀 | **수정.** "브라우저용으로 만든 코드를 Node.js에서 실행해 잰 값"으로 한정하고, 브라우저는 미측정이라고 밝혔다(같은 표현이 있던 291행도 고침) |

시험 결과는 다음과 같다.
- 수합·협의회 시험: 61/61, 3회 반복.
- 검증기: 14/14.
- 엔진 전체 벤치마크: 422/422, 547.7초, 종료 코드 0.
- `bench.mjs`: 종료 코드 0.
- 검수자 재현 스크립트 2개: 기대대로 동작했다.
- 음성 대조: 수정 전 코드에 새 시험을 돌리면 9개가 실패했다.

합성 자료만 사용했다. git 명령은 쓰지 않았다(이 폴더는 git 저장소가 아님).

---

## 1. 결함 1 — 분리 그룹 해소 결정의 모순

**원인.** 충돌은 학생 **쌍**(A·B, A·C) 단위로 잡히는데, 관계를 남기거나 빼는 결정은 **그룹**(분리 그룹 A·B·C) 단위로 한다. 그래서 A·B 충돌에서는 그룹을 "남김", A·C 충돌에서는 "제외"로 정해도 각각 통과했다. 적용할 때는 "제외"만 반영되어 A·B 분리까지 사라졌다.

**수정** (`poc/collect-sync/collector.mjs`)
- `findResolutionContradictions` (123행): 같은 관계를 어떤 결정은 남기고 다른 결정은 뺀 경우를 찾는다.
- `merge()` (284행): 저장된 결정끼리 모순이 있으면 해당 충돌을 `status:'inconsistent'`로 바꾼다.
  - 모순된 결정은 **어느 쪽도 적용하지 않는다**. 그래서 관계는 `active`로 남는다. 필수 조건을 몰래 빼지 않는 안전한 쪽이다.
  - 모순 내용은 `resolutionIssues[]`로 알린다.
- `dashboard()` (390행): blocker `INCONSISTENT_RESOLUTIONS`가 생긴다. 이때 `readyForOneClick=false`가 되고 `createSnapshot()`은 `NOT_READY`를 돌려준다.
- `previewResolution()` (309행, 새로 만듦): 결정을 저장하지 않고 영향과 모순 여부만 보여 준다.
  - 영향은 `impact.excludedRelations[{relationKey, relationType, studentIds, droppedPairs, pairsOutsideConflict}]`로 돌려준다.
  - 예: 그룹 A·B·C를 빼면, 이 충돌과 상관없는 A·B, B·C 분리도 함께 사라진다고 알려 준다.
- `resolveConflict()` (340행): 이미 유효한 다른 결정과 모순되면 저장하지 않는다.
  - 모순이면 `RESOLUTION_CONTRADICTS_PRIOR`와 `contradictions`, `impact`를 돌려준다.
  - 성공하면 `{ ok:true, impact }`를 돌려준다.
- `withdrawResolution()` (351행, 새로 만듦): 결정을 철회한다. 두 결정을 함께 바꿀 때 중간 단계가 모순이 되어 막히는 경우, 이것으로 먼저 철회하면 풀린다.

**새 시험** (`poc/collect-sync/poc.test.mjs`)
- F6 (417행): 검수 재현 순서다.
  - A·B에서 그룹을 유지한 뒤 A·C에서 그룹을 빼려 하면 거부된다.
  - 이때 원클릭이 막히고, 스냅샷은 `NOT_READY`, 그룹은 `active`이며, 함께 풀리는 쌍이 표시된다.
  - 둘 다 그룹 유지로 정하면 편성할 수 있다.
  - 철회한 뒤 둘 다 동반 유지로 바꿔도 편성할 수 있다.
- F7 (452행): 반대 순서(먼저 그룹 제외, 나중에 유지)도 거부된다. 미리보기는 저장하지 않는다.
- F8 (465행): 제출이 바뀌어 무효였던 옛 결정이 다시 유효해지면서 모순이 생긴 경우다.
  - 충돌 두 건이 모두 `inconsistent`가 된다.
  - blocker가 생기고 스냅샷이 막히며, 그룹은 `active`로 남는다.
  - 한쪽을 다시 정하면 풀린다.

**검수자 재현 스크립트** (`docs/reports/g0-fix-evidence/repro1.mjs`)

| | 출력 |
|---|---|
| 수정 전 | `{ok:true}` / `{ok:true}` / `true` / `separate_group` 상태 `excluded_by_resolution` |
| 수정 후 | `{ok:true, impact}` / `{ok:false, code:'RESOLUTION_CONTRADICTS_PRIOR', contradictions:[separate_group\|stu-0001+stu-0002+stu-0003]}` / `false` / `separate_group` 상태 `active` |

## 2. 결함 2·3 — 참여자 메시지 순서와 "실시간" 표시

**수정** (`poc/collect-sync/sync_protocol.mjs`의 `ParticipantClient`)

참여 단계 확인
- `JOIN_PENDING`은 `joining`에서만 받는다(286행).
- `JOIN_REJECTED`와 `WELCOME`은 `joining`·`pending`에서만 받는다(289·292행).
- 그 밖의 단계에서 오면 무시하고 `stats.ignoredControl`을 1 늘린다.
- 그래서 승인 뒤 늦게 온 `WELCOME`은 버전·토큰·화면을 되돌리지 못하고, 호스트의 `ALREADY_JOINED`도 상태를 `rejected`로 바꾸지 못한다.
- 토큰이 없는(승인 전) 참여자는 `SNAPSHOT`을 무시한다.

상태 지문 먼저 확인
- `_loadSnapshot` (330행): 지문이 맞아야 화면에 올린다.
- `_apply` (357행): 변경분을 새 객체에 먼저 적용해 지문을 확인하고, 맞을 때만 반영한다. 바뀌는 배정·집계만 얕게 복사해 성능 저하를 피했다(4절).
- 지문이 틀리면 `_onMismatch` (415행)가 처리한다.
  - 이전 화면·버전을 그대로 두고 임시 저장도 하지 않는다.
  - 상태를 `resyncing`으로 바꾸고 전체 스냅샷(`haveVersion:-1`)을 요청한다. 이렇게 하면 같은 버전일 때 호스트가 `HEARTBEAT`만 돌려줘 끝없이 오가는 일을 막는다.
  - 같은 상대가 계속 틀리면 즉시 재요청은 3회(`maxAutoMismatchRetries`)까지만 하고, 그 뒤는 `tick()`이 느리게 다시 시도한다.

새 상태 `resyncing`
- 들어가는 때: `WELCOME` 직후, 재접속(444행), 지문 불일치, 빈 버전 시간 초과, 하트비트가 더 새 버전을 알릴 때.
- `synced`로 돌아오는 때: 재동기화 응답의 지문이 확인될 때만이다.
  - 지문이 맞는 `SNAPSHOT`
  - 같은 버전·같은 지문의 `HEARTBEAT`
  - `DELTA_BATCH`: 비어 있지 않고, 마지막 변경분의 버전이 지금 화면 버전과 같고, 그 지문이 지금 화면 지문과 같아야 한다(`_confirmBatch`, 397행).
- 응답이 사라지면 1.5초 뒤 `tick()`(427행)이 다시 요청한다.
- 검증된 스냅샷을 받으면 "호스트가 알려 준 최고 버전" 기억을 그 스냅샷 버전으로 다시 맞춘다. 위조된 큰 버전 하트비트 때문에 계속 "뒤처짐"으로 표시되는 일을 막는다.

`display()` (453행)
- `isLive`는 `synced` + 연결됨 + `behind` 아님일 때만 참이다.
- `behind`는 보관 중인 빈 버전이 있거나 호스트가 더 새 버전을 알렸다는 뜻이다.
- `verifying`, `behind`, `lastError`를 새로 넣었다.

**새 시험·보강**
- I10: 재접속 직후와 응답 전에는 `isLive=false`이고, 응답 뒤에는 `true`인지 확인을 더했다.
- I11(혼돈 시험): 끝에서 모든 참여자가 `isLive=true`인지 확인을 더했다.
- I14: 실제 호스트와 연결해, v0 때의 진짜 `WELCOME`·`JOIN_PENDING`과 `ALREADY_JOINED`를 v2 뒤에 다시 넣었다. 버전 2, `synced`, 토큰이 그대로였다. 승인 전 참여자는 `SNAPSHOT`을 무시했다.
- I15: 검수자 재현 순서를 그대로 넣었다. 정상 v2 뒤에 늦은 v1 `WELCOME`이 오는 변형도 넣었다.
- I16: 재접속 응답을 유실시켰다. 실시간 표시와 임시 저장이 보류되고, 1.5초 뒤 다시 요청해 복구했다. 변경이 없으면 `HEARTBEAT`로 확인했다.
- I17:
  - 변조된 `DELTA`는 화면·버전·임시 저장에 반영되지 않았고, 전체 `SNAPSHOT`으로 복구됐다.
  - 같은 버전인데 지문이 다른 `HEARTBEAT`가 오면 실시간 표시가 풀렸다가 복구됐다.
  - 틀린 스냅샷이 6번 계속 와도 재요청은 3회로 제한됐다.
  - 첫 `WELCOME`의 지문이 틀리면 화면 자료를 올리지 않았다.
- I18:
  - 재접속 뒤 빈 `DELTA_BATCH`, 이미 받은 v1만 든 묶음, 마지막 지문이 틀린 묶음으로는 실시간이 되지 않았다.
  - `tick()`이 다시 요청한 뒤에야 확인됐다.
  - 위조된 큰 버전 하트비트로 생긴 "뒤처짐"은 검증된 스냅샷을 받으면 풀렸다.
  - 이 시험은 최종 확인 중 찾은 같은 종류의 빈틈(빈 묶음이 확인으로 통과)을 막으려고 넣었다.

**검수자 재현 스크립트** (`docs/reports/g0-fix-evidence/repro2.mjs`, 빈 묶음 확인은 `probe.mjs`)

| | 출력 |
|---|---|
| 수정 전 | `waiting true` / `bad true 2 1` / `old 1` / `late pending` / (빈 묶음) `true` |
| 수정 후 | `waiting false` / `bad false 1 1` / `old 1` / `late resyncing` / (빈 묶음) `false` |

**문서**
- `docs/gate0/05_architecture_and_ux_spec.md` §2.12
  - 상태값에 `resyncing`과 `display()`의 새 항목을 더했다.
  - **참여자 상태 전이표**를 새로 넣었다: 상태별로 들어가는 때, 받는 메시지, `isLive`.
  - 참여 단계 확인, 지문 먼저 확인, 재시도·빈 묶음 규칙, 남은 한계를 적었다.
- 05 S7 상태 줄 문구: "◐ 최신 상태 확인 중" 단계를 더했다.
- 05 §2.5·수합 현황판 모양: `inconsistent`, `INCONSISTENT_RESOLUTIONS`, `previewResolution`, `withdrawResolution`, `RESOLUTION_CONTRADICTS_PRIOR`를 넣었다.
- 05 S3: 해소 전 영향 안내 문장, 모순 안내 문장, 원클릭 차단 문장(`INCONSISTENT_RESOLUTIONS`)을 넣었다.
- `docs/gate0/03_collect_sync_poc.md`: 요약표, 시험 목록, §5.3 충돌 규칙, §7.1 동기화 규칙을 고쳤다. §4.1 시험 결과는 61/61로 바꿨다. §4.2에는 재측정 주석을 달았다.
- `docs/gate0/04_tech_stack_decision.md`: 시험 수를 53에서 61로 고쳤다.

## 3. 결함 4 — 02 문서의 브라우저 성능 표현

`docs/gate0/02_engine_benchmark.md`
- 12행
  - 고치기 전: "브라우저 안에서 … 실측으로 확인했습니다"
  - 고친 뒤: "**브라우저용으로 만든 코드(순수 JS + WebAssembly)를 Node.js에서 실행해** … **Node.js 실측**으로 확인했습니다"
  - 바로 아래에 한 줄을 더했다: "이 숫자는 모두 Node.js에서 잰 값입니다. 실제 브라우저(크롬·엣지·웨일)와 학교 PC에서의 속도는 아직 재지 않았습니다(미측정, 6절)."
  - "브라우저에서 그대로 돌릴 수 있다"는 표현도 쓰지 않았다. 브라우저 안 동작(`locateFile`, Worker 로딩)이 6절에서 아직 확인 안 된 항목이기 때문이다.
- 291행(CP-SAT 결론)
  - 고치기 전: "브라우저 안에서 이미 실측으로"
  - 고친 뒤: "브라우저용으로 만든 코드를 Node.js에서 실행해 … 얻었으므로(브라우저 안 동작·속도 실측은 아직 없음)"
- 같은 표현이 남았는지 01·04·05·06, `benchmark_results.md`, `benchmark.mjs`의 결과 문구에서 찾았다. 모두 이미 "Node 측정, 브라우저 미측정"으로 한정되어 있어 고치지 않았다.

---

## 4. 재실행 증거

증거 사본은 `docs/reports/g0-fix-evidence/`에 함께 두었다. 스크래치패드는 지워질 수 있어서 옮겨 두었다.

**마지막 코드 수정 뒤 실행한 것** (프로젝트 루트, Node v26)

| 명령 | 결과 | 증거 파일 |
|---|---|---|
| `node poc/synthetic/validator.test.mjs` | tests 14 / pass 14 / fail 0, 종료 코드 0 | `validator_test.log` |
| `node --test poc/collect-sync/poc.test.mjs` (3회) | 3회 모두 tests 61 / pass 61 / fail 0, 종료 코드 0. 소요 25,669 / 25,945 / 26,026 ms | `poc_test_run1~3.log` |
| `node poc/collect-sync/bench.mjs` (2회) | 종료 코드 0, 세 규모 모두 `allParticipantsConverged: true` | `bench_cs_new_code_run3·4.json` |
| 검수자 재현 1·2, 빈 묶음 확인 | 위 1·2절 표의 "수정 후" | `repro1.mjs`, `repro2.mjs`, `probe.mjs` |
| 음성 대조: 수정 전 `collector.mjs`·`sync_protocol.mjs` + 새 시험 파일 | 61개 중 52 통과, **9 실패**(F6, F7, F8, I10, I14, I15, I16, I17, I18), 종료 코드 1. 새 시험이 실제로 결함을 잡는다는 뜻이다 | `negative_control_orig_code.log` |

**엔진 전체 벤치마크**
- 결과: `검사 422/422 통과, 실패 0건. 소요 547.7s`, 종료 코드 0. 증거는 `engine_benchmark_full_tail.log`와 `rerun_benchmark_results.md`다.
- 실행 시점: 협의회 코드를 마지막으로 고치기 전에 돌렸다. 엔진은 `poc/engine`·`poc/synthetic`만 쓰는데, 이 두 폴더는 이번에 **한 줄도 고치지 않았다**. 그래서 벤치마크가 의존하는 코드는 모두 최종 상태였고, 다시 돌리지 않았다.
- 실행 방법: `node <스크래치패드>/runbench.mjs`. 래퍼 사본은 `g0-fix-evidence/runbench.mjs`다. 이 래퍼는 `fs.writeFileSync`를 가로채 `benchmark_results.json`/`.md`만 스크래치패드 경로로 돌려 쓴 뒤 `poc/engine/benchmark.mjs`를 전체 모드로 불러온다. 사본 안의 출력 경로는 이 PC의 스크래치패드 경로다.
- 저장된 결과 파일을 덮어쓰지 않은 이유: 02·04·05가 그 숫자를 인용하기 때문이다. 실행 전후 SHA-256이 같음을 확인했다.
  - json: `46f8dd68b3a7158ca69c73b37e8fc05aa23b97aa8692ee9bc3939e3860c25dba`
  - md: `b9707c481ccce74d50ad74920de89eab55d44cf3fcf72aa255165d408f7db121`
- 이번 실행의 300명 첫 후보 점수(3개 시드):
  - JS 담금질 54.893 / 54.421 / 55.187. 중앙값 54.89, 저장값 54.07.
  - HiGHS 245.963 / 293.118 / 167.861. 중앙값 245.963으로 저장값과 같다.
  - JS 첫 유효안 9.2~16.1 ms.
  - 시간 제한이 있는 탐색이라 JS 점수는 조금 흔들린다. 검사 422개는 모두 통과했다.

**`bench.mjs` 속도: 수정 전 코드와 같은 시각에 번갈아 측정**
- 처음 한 번은 300명 맞교환 적용 중앙값이 수정 전 2.76~2.97 ms에서 수정 후 5.12~5.37 ms로 느려졌다. 원인은 변경분마다 화면 전체를 깊은 복사한 것이었다.
- 바뀌는 부분만 얕게 복사하도록 고친 뒤 다시 쟀다(결과 파일 `bench_cs_*_run3·4.json`).

| 항목 (300명/10반) | 수정 전 코드 (2회) | 수정 후 코드 (2회) | 03 §4.2 처음 기록 |
|---|---|---|---|
| 전체 파일 일괄 가져오기 | 2,050.0 / 1,821.1 ms | 1,957.7 / 2,018.1 ms | 1,459.8 ms |
| 맞교환 1회 적용+6명 전송 (중앙값) | 3.443 / 2.534 ms | 3.567 / 3.471 ms | 1.770 ms |
| 참여자 첫 화면 자료 / 변경분 크기 | 35,889 / 779 바이트 | 35,889 / 779 바이트 | 35,889 / 779 바이트 |
| 암호화 1회 중앙값 | 155.0 / 158.7 ms | 159.2 / 158.4 ms | 142.7 ms |

- 오늘 이 PC에서는 수정 전 코드도 처음 기록보다 똑같이 느렸다. 그래서 03 표의 처음 값은 두고 §4.2에 재측정 주석을 달았다.
- 300명 맞교환은 수정 후가 0.1~0.9 ms 더 걸린다. 지문을 먼저 확인하는 비용이며, 6명 전송 기준 5 ms 미만이다.
- 136명 규모에서는 수정 전 1.15~1.76 ms, 수정 후 1.40~1.70 ms로 차이가 없었다.

## 5. 바꾼 파일

| 파일 | 내용 |
|---|---|
| `poc/collect-sync/collector.mjs` | 결함 1 |
| `poc/collect-sync/sync_protocol.mjs` | 결함 2·3. `HostSession`, 전송 메시지 모양, `WIRE_ENVELOPE_KEYS`는 그대로라 누출 시험 I13에 영향 없음 |
| `poc/collect-sync/poc.test.mjs` | 새 시험 F6~F8, I14~I18과 I10·I11 단언 보강 (53개 → 61개) |
| `docs/gate0/02_engine_benchmark.md` | 결함 4 |
| `docs/gate0/03_collect_sync_poc.md`, `04_tech_stack_decision.md`, `05_architecture_and_ux_spec.md` | 결함 1~3 반영, 시험 수 |
| `docs/reports/g0-fix.md` | 이 보고서 |
| `docs/reports/g0-fix-evidence/` | 실행 증거 사본 (합성 자료 수치만 들어 있음) |

- 줄바꿈은 원래 파일과 같은 CRLF로 맞췄다.
- 엔진·검증기 코드(`poc/engine`, `poc/synthetic`)와 01·06 문서는 바꾸지 않았다.

## 6. 남은 한계 (이번 범위 밖, 숨기지 않음)

- **그룹 일부만 풀기는 아직 지원하지 않는다.** 해소 결정은 관계 단위(남김/제외)로만 할 수 있다. 예를 들어 "A·C만 풀고 나머지 분리는 유지"처럼 그룹을 쪼갤 수 없다. 지금은 모순을 막고 영향만 보여 준다. 이 기능이 필요한지는 교사 확인 뒤 Gate 1에서 설계한다.
- **재동기화 요청에 요청 번호가 없다.** 끊기기 전에 호스트가 보낸, 진짜지만 늦게 도착한 같은 버전·같은 지문 `HEARTBEAT`도 확인으로 받아들인다.
  - 그 시점 내용은 실제로 같으므로 틀린 화면은 아니다. 다만 그 뒤 변경이 있었는지는 다음 하트비트가 올 때까지 모른다.
  - Gate 1에서 요청 번호를 넣고 응답이 그 번호를 되돌려 주게 하면 닫힌다(05 §2.12에 기록).
- **미리보기 자료는 담당자 화면용이다.** `previewResolution`의 `impact`에는 관계가 들어 있으므로 참여자·전자칠판에는 보내지 않는다.
- **실측 범위가 넓지 않다.** 협의회 동기화는 여전히 프로토콜 수준 시험이다. WebRTC·학교망·실제 브라우저 속도는 아직 재지 않았다(기존 03·04 한계와 같음).
- **오프라인 참여자 정리가 늦다.** 세션이 끝날 때 오프라인이던 참여자는 다시 연결될 때까지 자료가 남는다. 검수 보고의 "조건부 통과" 항목이며, 이번 결함 목록에는 없다.
