# 공동 편집 재설계 — 기준 문서 (2026-12-17 교사 지시)

이 문서는 `AGENTS.md`, `docs/brief_v0.3.md`, `docs/ORCHESTRATION.md`, `docs/gate0~2a` 설계보다 **우선한다**. 충돌하는 옛 지침(담임별 파일 제출·수합, WebRTC, 담당자 PC 중심 흐름)은 폐기 대상이다.

- 저장소: `C:\Users\JWK\projects\class-assignment` (앱은 `app\`, 공개 GitHub 저장소 + GitHub Pages 정적 배포)
- 총괄: Claude Fable 5.2 · 핵심 워커: GPT-6.3 Astra High, Claude Opus 5.5 High

## 1. 제품 정의 (교사 원문 요지)

우리가 만드는 것은 파일 제출·수합 중심의 반편성 프로그램이 아니라, **반편성 기능이 내장된 실시간 공동 편집 스프레드시트**다. 구글 스프레드시트처럼 학년 담임들이 하나의 사이트에 접속해 같은 데이터를 보고, 직접 고치고, 서로 조율한다.

> 복잡한 반편성 프로그램에 협업 기능을 추가하는 것이 아니라, **단순한 공동 편집 환경에 반편성 기능을 추가한다.** 이 원칙이 모든 설계·구현 판단의 최우선 기준이다.

성공 기준은 기술적 정교함이나 기능 개수가 아니다. **담임교사가 기술 설명 없이 접속해 학생 정보를 입력하고, 다른 담임들과 함께 반편성을 조율할 수 있는가**다.

## 2. 아키텍처 요구

- 모든 담임이 하나의 공동 데이터 저장소를 쓴다. 수정은 자동 저장되고 다른 담임 화면에 자동 반영된다.
- 담당자 PC가 켜져 있거나 특정 브라우저가 열려 있어야 하는 구조는 폐기한다.
- 파일 제출·수합, WebRTC 직접 연결 등 기존 협업 구조에 얽매이지 않는다.
- 동시 수정 때 데이터 유실·덮어쓰기를 막는다.
- 기존 최적화 엔진, 제약조건 검증기, 유용한 UI는 최대한 다시 쓴다.
- **이미 검증된 공동 편집 기술을 적극 쓰고, 불필요한 자체 구현을 피한다.**
- 학생 개인정보 보호와 학교의 저장소 이용 기준을 충족해야 한다. 실제 학생 데이터는 개발·검증에 쓰지 않는다(합성 자료만).

## 3. 최우선 합격 조건 (이것이 될 때까지 다른 고도화 중단)

1. 서로 다른 두 대의 PC에서 같은 사이트에 접속한다.
2. A 담임이 학생 정보를 고치면 B 담임 화면에 새로고침 없이 반영된다.
3. B 담임도 직접 고칠 수 있다.
4. 두 담임이 서로 다른 학생을 동시에 고쳐도 변경이 모두 남는다.
5. 두 브라우저를 모두 닫았다가 다시 접속해도 고친 데이터가 남아 있다.
6. 파일 제출이나 담당자의 수합 작업이 필요 없다.
7. 권한 없는 외부인은 학생 정보를 보거나 고칠 수 없다.

실제 두 대 PC 검증과 자동화 테스트 결과는 구분해 보고한다.

## 4. 지금 코드의 협업 구조 (총괄이 확인한 사실)

협업 방식이 네 가지 겹쳐 있다.

| 방식 | 위치 | 성격 |
|---|---|---|
| 암호화 파일(`.classpack`) 제출·수합 | `app/src/core/collect/collector.mjs`, `core/crypto/crypto_pack.mjs`, `ui/screens/S2Homeroom.jsx`·`S3Collect.jsx` | 담임이 파일을 내고 담당자가 모음 |
| 브라우저 직접 연결(WebRTC) | `app/src/transport/classRoom.mjs`, `ui/components/OnlineRoom.jsx`, `ui/state/classSession.mjs` | 담당자 브라우저가 열려 있어야 함, Apps Script는 연결 중개만 |
| 실시간 현황판(보기 전용) | `app/src/core/liveboard/*`, `transport/liveBoard.mjs`, `ui/state/liveShare.mjs`, `SLiveView.jsx` | 담당자가 올린 편성안 한 벌을 담임이 4초마다 받아 봄 |
| 드라이브 공동 연습(가상 자료 전용) | `app/cloud/*`(Apps Script + 구글 시트에 작업 파일 전체를 Base64로 저장), `transport/cloudDemo.mjs`, `ui/screens/CloudDemo.jsx` | 8초마다 확인, 문서 전체에 판 번호 하나(`rev`), 반 단위 제출본 통째 저장 |

- 상태 관리: `app/src/ui/state/appStore.mjs`(약 110KB, 역할·화면 단계·수합·편성안이 한 저장소에 있음), 화면은 S0~S9 단계형.
- 다시 쓸 후보: `core/engine/*`(HiGHS WASM + LNS, 보정 엔진), `core/validator/*`, `core/schema/schema.mjs`, `core/importers/*`·`exporters/*`(엑셀), `core/editor/*`(맞교환·미리보기), `core/explain/*`, 7단계 등급 슬라이더·차트·지표 표 등 UI 부품.
- 시험: 단위 `npm.cmd test`(node --test), 브라우저 `app/test/e2e/*.spec.mjs`(playwright-core + 설치된 Chrome).
- 이 PC 환경: Node 26, `gh` 있음. `firebase`·`gcloud`·`supabase`·`wrangler` CLI는 없음. Apps Script는 `npx @google/clasp`로 교사 구글 계정에 배포한 전례가 있음(`C:\Users\JWK\projects\class-assignment-liveboard-server`, `class-assignment-drive-demo`).
- 교사 관련 사실: 비개발자, GitHub Pages에 익숙함, 구글 계정이 있고 Apps Script 저장소에 학생 자료(이름·등급·성적·관계)를 올리는 것은 1학년 전용으로 승인한 적이 있음(2026-12-16). 규모는 한 학년 약 136명·5~6학급, 담임 5~10명 동시 접속. 공개 저장소에는 실제 학생 자료·비밀값을 넣지 않는다.

## 5. 진행 단계

1. **독립 검토 2건**(Astra, Opus 각자): 기존 구조의 문제와 대안 기술 → `docs/collab/review-astra.md`, `docs/collab/review-opus.md`
2. 총괄이 종합해 가장 단순하고 안정적인 구조 선정 → `docs/collab/01_decision.md`
3. 최소 구현(3절 합격 조건) + 독립 검수 1회
4. 그 뒤에 반편성 기능을 공동 편집 화면에 붙인다.
