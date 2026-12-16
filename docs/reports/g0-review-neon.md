# Gate 0 제2 독립 교차 검수 보고서 (Gemini 4 Neon High)

- **검수 일시**: 2026-12-16
- **검수자**: `g0-review-neon` (Gemini 4 Neon High) · **라운드 2/2 (최종 재검수)**
- **검수 관점**: 비개발자 중학교 교사 실사용 흐름 · 요구사항 완전성(`brief_v0.3`, `ORCHESTRATION.md` D-001~D-005) · UX 직관성 · 학교 현장 보안/운영 현실성 · Gate 1 착수 준비도 · 실제 코드/시험 재검증
- **최종 판정**: **통과 (`passed: true`)**

---

## 1. 한눈에 보는 판정 요약

라운드 1에서 지적한 **실질적 결함 5건(높음 3건, 중간 2건)**과 **경미한 문서 오기 5건**이 `g0-fixer-r2` 작업(`docs/reports/g0-fix2.md`)으로 모두 수정되었음을 실제 코드 확인, 독립 재현·경합 프로브, 자동 시험 재실행, `benchmark_results.json` 대조, 문서 6종 교차 검증으로 직접 확인했습니다.

- **핵심 코드·시험**: `validator.test.mjs` **14/14 통과**, `poc.test.mjs` **65/65 통과**(2차 회귀 시험 `I19~I22` 포함), `bench.mjs` **종료 코드 0**(3개 규모 모두 전원 수렴·필수 조건 준수), 독립 5종 경합·역전 프로브 전부 기대대로 동작.
- **교사 확정 결정(`D-001`~`D-005`) 및 `brief_v0.3` 11개 핵심 원칙**: 충돌 0건. `D-005`(근거 기반 편차 설명 카드 Gate 1 반영 + 기본 최선 1안/선택 시 2~3안 범위 관리)가 `01`·`04`·`05`·`06` 전체에 일관되게 반영됨.
- **실사용 UX·보안·운영 현실성**: 세로 7단계 슬라이더/접근성, 다중 선택 토글(묶음 ↔ 다수 학생), 반별 비밀번호 일괄 수합(메모리 전용 보관, 작업 파일·저장소 비저장), 전출(`excluded=true`) 3곳 일괄 제외, 성적 미사용 모드(`academicSettings.enabled=false`), WebRTC 학교망 한계 공개 및 전자칠판 임시 대안("미충족" 명시 원칙)이 Gate 1 구현에 바로 착수할 수 있는 수준으로 정리됨.
- **잔여 결함**: 0건. Gate 0 합격 기준(`docs/ORCHESTRATION.md` §4)을 모두 충족하므로 **통과(`passed: true`)** 판정합니다.

---

## 2. 라운드 2 실제 명령 실행·재검증 근거

"보고는 증거가 아니다" 원칙에 따라 프로젝트 루트(`C:\Users\USER\projects\class-assignment`)에서 아래 검증을 직접 실행했습니다. 실제 학생 자료는 0건이며 합성 자료만 사용했습니다.

| 검증 항목 | 직접 실행 명령 / 방법 | 결과 | 비고 |
|---|---|---|---|
| 독립 검증기 시험 | `node --test poc/synthetic/validator.test.mjs` | **14/14 통과** (EXIT 0, 134ms) | 회귀 없음 |
| 수합·협의회 통합 시험 | `node --test poc/collect-sync/poc.test.mjs` | **65/65 통과** (EXIT 0, 40.0s) | `F6~F8`, `I14~I18`, 신규 **`I19~I22`** 포함 전 항목 통과 |
| 수합·협의회 성능 측정 | `node poc/collect-sync/bench.mjs` | **종료 코드 0** | 136/5, 136/6, 300/10 모두 `allParticipantsConverged: true`, `mustOk: true`, 변경분 중앙값 775~779B |
| `sync_protocol.mjs` 독립 5종 프로브 | `HostSession`+`ParticipantClient` 직접 구동 (중복 v2 묶음 무번호/현번호, v3 하트비트→늦은 v2 스냅샷→3초 `tick`, 위조 v9999 중 실제 v4 `DELTA` 경합, 재접속 중 선도착 `DELTA` + `DELTA_BATCH`) | **5/5 기대 결과 일치** | `p1_noReq`/`p1_withReq`: `isLive=false`; `p2_lateV2`: `known=3, isLive=false, tickReqs=1`→v3 수렴; `p4`: v9999 해제·v4 보존→수렴; `p5`: 정상 `synced` 확인 |
| `benchmark_results.json` 신규 인용 대조 | `main[23..25]`(300명/10반 LNS 시드 1~3) 직접 파싱 | **422/422 통과**, 2안 `7000.3ms`(3회 동일), 3안 `9000.6~9000.8ms` | `04` §2.2 및 `05` §3.7의 인용 수치와 소수 첫째 자리까지 정확히 일치 |
| 엔진·합성 자료 무변경 확인 | `poc/engine/*`, `poc/synthetic/*` 14개 파일 `Get-FileHash -Algorithm SHA256` | **14/14 SHA-256 완전 일치** | `g0-fix2-evidence/engine_synthetic_sha256.txt`와 대조 확인 |
| Gate 0 문서 6종 교차 검색 | `Select-String`으로 `D-005`/`5안`/`candidates:5`/`53/53`/`61/61`/`I1~I13`/`J3·J4`/`enabled` 전수 확인 | **모순 0건** | 남은 `5안` 표기는 모두 Gate 0 측정 기록 또는 Gate 2 범위 설명 |
| 실학생 자료·민감 파일 점검 | 작업 폴더 전체 `.csv`/`.xlsx`/`.xls`/`.classpack` 검색 | **0건** | 합성 자료 생성기만 존재 |

---

## 3. 라운드 1 결함·경미 항목별 최종 해결 확인표

| 구분 | 라운드 1 지적 사항 | 라운드 2 직접 확인 결과 | 판정 |
|---|---|---|---|
| **결함 1 (높음)** | `sync_protocol.mjs`: v3 하트비트 후 늦은 v2 `SNAPSHOT`이 `knownHostVersion`을 2로 낮추고 `isLive=true`·`tick()` 0회로 오작동 | `RESYNC_REQUEST`/`SNAPSHOT`/`DELTA_BATCH`/`HEARTBEAT` 요청 번호(`reqId`, `WIRE_ENVELOPE_KEYS` 반영) + `_raiseKnown`·`_noteResponseVersion`·`_tryVerify` 단일 관문으로 수정. 시험 `I19`·`I21`·`I22` 및 독립 프로브(`p2_lateV2`: `ver=2, known=3, isLive=false, tickReqs=1` → v3 수렴) 통과 | **해결됨** |
| **결함 2 (높음)** | `sync_protocol.mjs` & `03`·`05`: 재접속 직후 동일 버전 v2 `DELTA_BATCH` 중복 도착 시 `isLive=true` 오판 및 문서 불일치 | `_confirmBatch`에서 `_isCurrentResponse(msg)` + `last.version > pendingResync.haveVersion` + 버전·지문·`_tryVerify` 검증으로 수정. 시험 `I20`·`I21` 및 독립 프로브(`p1_noReq`·`p1_withReq` 모두 `isLive=false`, 선도착 `DELTA` 경합 `p5` 정상 수렴) 통과. `03` §4.3·§7.1·§12-12, `05` §2.12 코드와 완전 일치 | **해결됨** |
| **결함 3 (높음)** | `D-005`(근거 기반 편차 설명 카드 Gate 1 반영 + Gate 1 기본 최선 1안/선택 시 2~3안 범위 관리) 전면 누락 및 5안 기본과 충돌 | `01`(머리말, `E-09`·`E-14`·`V-03`·`V-04`, §3-2, §5 `Q8`·`Q17`, §6·§7), `04`(§1·§2.1·§2.2·§6·§8), `05`(머리말, §3.6·§3.7·§4.4·**§4.4.1**·§8 `core/explain/`·§9.2 `E4`·§9.3 카드 ①~⑧·§10), `06`(머리말, 끝 표) 전체 일관 반영. 편차 설명 카드는 독립 검증기 전용·문장 틀+evidence 전용(자유 문장/LLM 금지)·호스트 전용(`deviationCard` 누출 금지)·이웃 탐색 한계 명시까지 충실 | **해결됨** |
| **결함 4 (중간)** | `06` 질문 2 "4. 성적은 쓰지 않음" ↔ `05` 스키마·검증기 불일치(`subjects:[]` 오집계) | `05` §2.2 `academicSettings.enabled: boolean` 및 5단계 규칙표(S1 ③ 건너뛰기, 엔진·검증기 성적 5개 특징 제외, 집계 `null`, S4/S5/S9 성적 열 숨김, 참여자 `scoreAvg` 제외) 추가, §2.14 `D13` 및 §9.3 시험 등록, `06` 질문 2 안내 및 `01` `Q2` 연결 완료 | **해결됨** |
| **결함 5 (중간)** | `05` 실사용 규격 누락 3건: (a) 묶음↔다수 학생 다중 선택, (b) 반별 비밀번호 일괄 끌어다 놓기, (c) `excluded=true` 자기 반/수합기 제외 | (a) `05` §4.5 다중 선택 토글·상대 반 1개 제한·인원 비교 줄·키보드 규격·§8 `selection.mjs`·§9.3 시험 반영. (b) `05` §4.1 ⑥·§4.3 파일명 힌트+메모리 전용 반별 비밀번호(작업 파일·저장소 비저장)+파일별 입력칸+내용 `currentClassId` 판정+다른 반 비밀번호 경고 거부·§9.3 시험·`06` 질문 5 안내 반영. (c) `05` §2.3 `ownStudents`·`otherStudents`·`rosterByClass` 3곳 모두 제외 및 `rosterVersion` 갱신 규칙, §2.14 `D12`, §9.3 시험 반영 | **해결됨** |
| **경미 1~5 (낮음)** | `05` 53/53·`I1~I13` 오기, `01` P-04 `J3·J4` 오기, `04` `file://` `crypto.subtle` 제약, `01` §5 분리 그룹 일부 풀기 연결 | 5건 모두 반영 확인(`05` 9행·952행·965행, `01` 152행·171행·253행 `Q16`, `04` 194행·218행) | **해결됨** |

---

## 4. 검수 항목별 최종 평가 (명세 `gate0-r2-neon.md` §3 기준)

| 점검 영역 | 최종 판정 | 근거 요약 |
|---|---|---|
| 1. 최상위 제품 흐름 완전성 | **통과** | S1→S9 전체 흐름, `D-004` 묶음 이동·교환, `D-005` 편차 설명 카드 및 기본 1안(+선택 2~3안), 성적 미사용 모드, 전출 제외, 반별 비밀번호 일괄 수합까지 단절 없음 |
| 2. 교사 UX & 인지 부하 | **통과** | 세로 7단계 슬라이더+우측 상시 설명+고정 측면 패널+색/기호/숫자/텍스트 병행+키보드/터치/ARIA, 대표 차트 1개+핵심 표+접힌 편차 설명 카드, 다중 선택 토글과 미리보기→필수 차단→경고→실행 취소 규격이 구현 가능 수준으로 명세됨 |
| 3. 학교 현장 보안·운영 현실성 | **통과** | 정적 배포(서버·DB·CDN·분석 도구 0), `.classpack` AES-256-GCM+PBKDF2 600k, 반별 비밀번호 메모리 전용 보관, 허용 목록 누출 검사(`deviationCard`·`optionalRuleSlots` 포함), 참여자 등급 역추론 방지 기본값(`sizeGender`), WebRTC 한계 및 전자칠판 임시 대안("미충족" 명시 원칙) 일관 정리 |
| 4. 교사 확인 질문지(`06`) 품질 | **통과** | 비개발자 교사가 읽기 쉬운 한국어, 기확정 사항(`D-001`~`D-005`) 중복 질문 0건, 6개 질문과 `05` 스키마·흐름이 1:1 정합 |
| 5. 핵심 코드·테스트 안정성 | **통과** | `validator` 14/14, `collect-sync` 65/65, `bench` 종료 0, `engine` JSON 422/422, 독립 5종 프로브 전부 통과, 엔진·합성 파일 14개 SHA-256 무변경 확인 |

---

## 5. Gate 1 착수 시 유의사항 (결함 아님 — 이미 문서에 기록된 Gate 1 과제)

1. **Gate 1 신규 구현·측정 항목**: 실제 브라우저(크롬·엣지·웨일) 및 학교 PC 속도(엔진·PBKDF2·편차 설명 카드 계산), 학교망 WebRTC 현장 연결 시험(가상 명단), `D-004` 묶음 편집기·`D-005` 편차 설명 카드·어댑터(`toEngineInstance.mjs`)·`D12`(제외 학생 수합기 반영)·`D13`(성적 미사용 모드 엔진/검증기 동시 반영) 구현 및 `05` §9.2~§9.3 시험 통과.
2. **참고 구현 메모(비차단)**: `sync_protocol.mjs` `_confirmBatch`에서 `last.version <= pendingResync.haveVersion` 검사를 `_noteResponseVersion(last.version)` 호출보다 한 줄 앞서 두면, 비정상/위조된 동일 `reqId` 구버전 묶음이 `knownHostVersion`을 건드릴 여지까지 더 깔끔하게 막을 수 있습니다(현재도 `resyncing`과 `isLive=false` 및 `tick()` 재요청이 유지되어 기능 결함은 없음).
3. **교사 확인**: `docs/gate0/06_teacher_questions.md`의 6개 질문은 임시 기본값으로 Gate 1을 시작하되 실제 학년 협의회 전에 교사 답변을 확정받습니다.

---

## 6. 최종 결론

Gate 0의 모든 산출물(`01`~`06` 및 `poc/`)은 `docs/brief_v0.3.md`, `docs/ORCHESTRATION.md`(D-001~D-005), `AGENTS.md`의 기준을 충족하며 실질적 결함이 0건입니다. **Gate 0 제2 독립 교차 검수를 통과(`passed: true`)로 제출합니다.**
