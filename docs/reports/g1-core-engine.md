# Gate 1 1단계 보고서 — g1-core-engine (앱 초기화·엔진·검증기·묶음 편집·편차 설명·Worker)

작성: 2026-12-16 · 워커 g1-core-engine (Opus 5.5 High) · 명세 `docs/specs/gate1-w1-core-engine.md`
모든 시험은 **합성(가상) 자료만** 사용했습니다. 실제 학생 정보는 어디에도 넣지 않았습니다. 커밋·푸시는 하지 않았습니다.

## 1. 한 줄 요약
앱 뼈대(Vite+Preact), 편성 엔진(담금질 + 필요할 때만 HiGHS), 독립 검증기, 묶음 편집(선택·교환·되돌리기), 편차 설명 카드, Worker 처리기를 만들었습니다. 단위 시험 **36개 모두 통과**(`node --test app/test/unit/engine_editor_explain.test.mjs` 종료 코드 0, 약 7.8초).

## 2. 만든 파일 (모두 `app/` 아래)
| 구분 | 파일 |
|---|---|
| 앱 설정 | `package.json`, `package-lock.json`, `vite.config.js`, `index.html`, `vendor/xlsx-0.20.3.tgz` |
| 검증기 | `src/core/validator/validator.mjs` (PoC 이식 + 성적 미사용 + 위반 상세 필드) |
| 엔진 | `src/core/engine/{index,model,preflight,solver_lns,solver_highs,baseline_zigzag}.mjs` |
| 어댑터 | `src/core/adapter/toEngineInstance.mjs` |
| 편집기 | `src/core/editor/{bundles,selection,editOps,preview,history}.mjs` |
| 편차 설명 | `src/core/explain/{deviationCard,deviationText}.mjs` |
| Worker | `src/worker/engine.worker.mjs` |
| 시험 | `test/fixtures/synthetic.mjs`, `test/unit/engine_editor_explain.test.mjs` |

W2 담당 폴더(`core/schema`, `collect`, `crypto`, `sync`, `projections`, `importers`, `exporters`, `transport`, `collect_sync_io.test.mjs`)는 건드리지 않았습니다.

## 3. 설치 (완료 기준)
- `npm ls` 결과: `highs@1.16.0`(고정), `preact@11.3.0`, `vite@8.4.4`, `@preact/preset-vite@2.10.6`, `playwright-core@1.66.0`, **`xlsx@0.20.3`**.
- **취약한 `xlsx@0.18.5`는 설치하지 않았습니다.** SheetJS 공식 CDN 주소로 바로 설치하면 이 PC의 보안 인증서 검사(`SELF_SIGNED_CERT_IN_CHAIN`)에 걸려서, 공식 CDN에서 `curl`로 받은 뒤(보안 검사를 끄지 않음) 안의 `package.json` 버전(0.20.3)을 확인하고 `app/vendor/`에 넣어 설치했습니다.
  - sha256: `8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8`
  - 명세에 없던 `app/vendor/` 폴더가 하나 늘었습니다(총괄 확인 필요).
- 시험용 빌드 확인: Vite 빌드 성공. Worker는 별도 묶음으로, `solver_highs`·`highs.js`·`highs-*.wasm`(3.98MB)은 **따로 떨어진 파일**로 나뉘어 처음 화면에는 실리지 않습니다. 묶음 안의 `http` 글자는 highs.js 오류 문구 속 문서 주소 하나뿐이며 네트워크 요청이 아닙니다.

## 4. 시험 결과 (직접 실행한 명령 출력 근거)
```
node --test test/unit/engine_editor_explain.test.mjs
ℹ tests 36 / pass 36 / fail 0 / duration_ms ≈ 7764   → EXIT 0
```
| 05 §9.3 항목 | 시험 | 결과 |
|---|---|---|
| 검증기 회귀 14종 | `[검증기 회귀]` 14개 | 통과 |
| 엔진 import 금지 | validator·explain 에서 상대 경로 import(동적 import 포함)를 끝까지 따라가 `core/engine`·`highs` 0건. 대조로 engine 쪽에서는 validator·highs 가 잡히는지 확인(검사기가 실제로 동작함을 증명) | 통과 |
| 어댑터 ①~⑤ | 136/5·136/6·300/10 preflight OK, 7개 관계 유형 매핑, `excluded_by_resolution` 제외, 평가 누락 `MISSING_EVALUATION`, 같은 입력 같은 해시(만든 시각만 달라도 동일) + 미검토 `NOT_READY`, 켜진 추가 규칙 `OPTIONAL_RULE_NOT_SUPPORTED` | 통과 |
| 제외 학생 | 133명만 배정, 제외 학생 배정 시 `EXCLUDED_ASSIGNED` | 통과 |
| 성적 미사용 | 성적 특징 0개, 성적 집계 null, objective = 검증기 점수 | 통과 |
| 엔진 회귀 | 불가능 5종 사전 점검 INFEASIBLE, 미검토 NOT_READY, 시간 0 → UNKNOWN(불가능이라 하지 않음), 원클릭 첫 초안 알림 먼저, 2~3안 비동형·거리 ≥ 3 | 통과 |
| HiGHS 지연 로딩 | 유효안이 나오면 HiGHS를 **불러오지 않음**(`isHighsLoaded()===false`). 사전 점검이 못 잡는 '바퀴' 불가능 사례는 HiGHS 없이 UNKNOWN, HiGHS를 불러온 뒤 INFEASIBLE 로 증명 | 통과 |
| D-004 묶음 편집 10종 | ① 묶음 하나 선택 → 전원 ② 사슬 [A+B+C] ③ 묶음↔묶음 교환 ④ 필수 분리 차단(이름 포함) ⑤ 상대 묶음 고정 위반 ⑥ 정원 ⑦ 필수 성비 ⑧ 권장 동반은 묶음 아님 ⑨ 되돌리기 = 원래 배정(새 버전·`undoOfVersion`) ⑩ 136명 무작위 교환 200회 뒤 항상 valid·미리보기 점수 = 확정 후 점수 | 통과 |
| 다중 선택 토글 | 상대 반 여러 명 추가·다시 누르면 빠짐·세 번째 반 확인 질문·인원 비교 줄 | 통과 |
| D-005 카드 8종 | ① 136/5 나눗셈 줄, 135/5 인원 줄 없음 ② 필수 조건 강제(시험이 후보마다 `validateHard` 로 따로 재확인, 막힌 이유 개수 일치) ③ 맞바꿈 ④ 개선 가능 ⑤ 줄 문장 = `renderLine(근거)` ⑥ 시간 예산 초과 → "확인되지 않음" ⑦ 카드는 후보·배정과 분리 ⑧ 성적 미사용이면 성적 줄 없음 | 통과 |
| Worker | 진행률(첫 초안 먼저)·결과·편차 카드, `EXPLAIN_DEVIATIONS`, `VALIDATE`, 시작 전 `CANCEL` → CANCELLED, 모르는 요청 `UNKNOWN_MESSAGE` | 통과 |

시간(이 PC, Node 26.13.0, 보조 측정 스크립트): 136/5 첫 초안 6.3ms, 편차 카드 112ms / 300/10 첫 초안 14.2ms, 편차 카드 155ms. 두 경우 모두 엔진 점수와 검증기 점수가 허용 오차(1e-6) 안에서 같았습니다.

## 5. 남은 문제·총괄 확인 필요
1. **브라우저 실제 실행은 확인하지 않았습니다.** Node 시험과 빌드만 확인했습니다. Worker 안에서 `highs/runtime?url` 로 wasm 주소를 넘기는 부분은 W5 브라우저 E2E에서 확인이 필요합니다.
2. **실행 중 취소**: 담금질은 일정 간격으로 취소 신호를 보지만, Worker 는 계산 중 메시지를 받지 못하므로 화면 쪽에서 실제로 멈추려면 `worker.terminate()` 후 새 Worker 를 띄워야 합니다(파일 머리 주석에 적음). 시험은 "시작 전 취소"만 확인했습니다.
3. **`index.html` 의 CSP**에 wasm 실행용 `'wasm-unsafe-eval'` 을 넣었습니다. `src/main.jsx` 는 W3 담당이라 아직 없습니다.
4. **해시 함수 중복**: 어댑터에 `canonicalJSON`·`fingerprint`(FNV-1a 64비트)를 따로 두었습니다(W2 schema 와 병렬 작업이라 import 하지 않음). 통합 때 하나로 합칠지 정해야 합니다.
5. **유출 검사 절반은 W2/W5 몫**: 편차 카드가 후보와 분리되어 있고 성적·점수 키가 없음은 시험했지만, 참여자·전자칠판·엑셀 투영에서 카드가 걸러지는지는 W2 `projections` 시험에서 확인해야 합니다.
6. 검증기 위반 항목에 화면 문장용 상세 필드(정원: 반·인원·최소·최대, 성비: 반·성별·인원·범위, 고정: 학생·고정 반·배정 반)를 추가했습니다. 판정 결과는 바뀌지 않습니다(회귀 14종 통과).
