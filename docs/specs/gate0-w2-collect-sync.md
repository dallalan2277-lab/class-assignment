# Gate 0 작업 명세 — W2: 담임별 분산 입력·자동 수합 & 협의회 실시간 공동 열람·보안 PoC

## 1. 목적
`docs/brief_v0.3.md`의 3, 4, 5, 6, 10, 11, 12, 13절과 교사 확정 사항(**브라우저 바로 실행**, **각 담임 PC 입력 기본**, **GitHub Pages 정적 배포 가능**, **실제 학생 개인정보 보호**)을 검증하기 위해:
1. 담임별 분산 입력 → 자동 수합·충돌 검증 → 원클릭 편성 준비 게이트 PoC (암호화 파일 패키지 일괄 수합 포함)
2. 학년 협의회 실시간 공동 열람 프로토콜·권한·동기화·전자칠판 분리·개인정보 누출 방지 PoC
를 실제로 구현·테스트하고, 단계별 개인정보 흐름도와 기술 대안을 정리한다.

## 2. 참고 문서 (반드시 직접 읽을 것)
- `C:\Users\USER\projects\class-assignment\AGENTS.md`
- `C:\Users\USER\projects\class-assignment\docs\ORCHESTRATION.md`
- `C:\Users\USER\projects\class-assignment\docs\brief_v0.3.md` (특히 3, 4, 5, 6, 10, 11, 12, 13절)

## 3. 작업 범위 및 담당 파일 (이 경로 외 수정 금지)
- `C:\Users\USER\projects\class-assignment\poc\collect-sync\` (외부 npm 패키지 의존 없이 Node 26 내장 모듈 `node:test`, `node:assert/strict`, `globalThis.crypto.subtle` 등으로 브라우저 Web API 호환 순수 ESM `.mjs`로 구현!)
  - `schema.mjs`: 프로젝트, 명단 버전(`rosterVersion`), 평가 기준 버전(`rubricVersion`), 담임 제출물(`HomeroomSubmission`), 관계(`Relation`), 통합 입력 스냅샷(`MergedInputSnapshot`), 편성안 버전(`PlanVersion`)의 데이터 구조 및 스키마 검증기
  - `crypto_pack.mjs`: 브라우저 `WebCrypto` (PBKDF2 + AES-256-GCM) 기반 `.classpack` 파일 암호화/복호화 및 무결성/손상 파일 오류 처리 PoC
  - `collector.mjs`: 담당자 프로젝트 분할(학급별 배포 패키지 생성 — 자기 반 평가 대상 + 타 학급 최소 식별 정보만 포함) & 복수 제출물 일괄 자동 통합·검증·충돌 검출 엔진
  - `sync_protocol.mjs`: 학년 협의회 실시간 동기화 상태 머신 (호스트 단일 기준 상태, 세션 토큰 + 호스트 명시 승인, 참여자 읽기 전용 권한 강제, 단조 증가 `planVersion`, 초기 스냅샷 + 델타 이벤트, 순서 뒤바뀜·누락·중복·늦은 접속·재접속 복구, 세션 종료 시 접근 차단 및 클라이언트 상태 정리)
  - `projections.mjs`: 역할/화면별 데이터 최소화 프로젝션 (호스트 / 협의 참여 교사 / 전자칠판 공개 화면 / 교사용 엑셀 / 게시용 엑셀) + 민감정보 누출 자동 검사기
  - `poc.test.mjs`: 명세 13절의 분산 입력·수합·협의회·권한·개인정보 테스트 케이스 전체를 실제 실행하는 자동 테스트 스위트
- `C:\Users\USER\projects\class-assignment\docs\gate0\03_collect_sync_poc.md`: Gate 0 산출물 #3 (수합 PoC 결과, 실시간 공유 후보 비교 및 학교망 리스크 분석, 단계별 Mermaid 개인정보 흐름도, 연결 실패 시 대안)
- `C:\Users\USER\projects\class-assignment\docs\reports\g0-collect-sync.md`: 워커 결과 보고 MD

## 4. 핵심 요구사항 (반드시 실행 테스트로 증명)
1. **담임별 분산 입력 & 자동 수합 (`collector.mjs`)**:
   - **학급 격리**: 현재 N반 담임용 배포 패키지에는 (a) 자기 반 학생 전체(평가 편집용)와 (b) 타 학급 학생의 **최소 식별 정보(`studentId`, `currentClassId`, `currentNumber`, `name`)만** 포함하며, 타 학급 학생의 성적·등급·관계는 포함하지 않음을 테스트로 검증.
   - **미검토 0 vs 확인된 0 분리**: `schoolLifeGrade: 0` + `reviewed: false`와 `reviewed: true` 구분. 미검토 학생이 1명이라도 있으면 제출 완료(또는 원클릭 준비 완료) 차단.
   - **수합 현황판 계산**: 학급별 명단 인원, 검토 완료 인원, 관계 건수, 제출 상태(`not_started`, `in_progress`, `submitted`, `error`), 최신 `submissionVersion`·시각, 오류/충돌 목록 계산. 일부 학급 미제출 시 `readyForOneClick = false` 및 미제출 학급 목록 반환.
   - **보안·무결성 방어 테스트**:
     - 타 학급 학생의 평가를 몰래 끼워 넣어 제출(무단 변경 시도) → 즉시 거부.
     - 이전 `rosterVersion` 기반 제출 → 즉시 거부.
     - 오래된 `submissionVersion`으로 최신 제출 덮어쓰기 시도 → 즉시 거부.
     - 동일 방향 중복 관계(1반 담임과 3반 담임이 모두 A-B 필수 분리 등록) → 하나의 정규화 제약으로 통합하되 양쪽 출처(`sources[]`) 보존.
     - 반대 요구 충돌(1반 담임은 필수 분리, 3반 담임은 필수 동반) → **자동 해소 금지**, `conflicts[]`로 등록하고 `readyForOneClick = false` 유지(담당자 명시적 해소 전까지 차단).
     - 편성 생성 후 새로운 제출 버전 도착 → 기존 편성안을 자동 변경하지 않고 `isStale = true` 표시.
2. **암호화 파일 패키지 (`crypto_pack.mjs`)**:
   - WebCrypto AES-256-GCM 암호화/복호화, 잘못된 비밀번호 거부, 변조/손상 파일 감지.
   - 담임들이 서로 다른 시간에 입력해 파일로 제출해도 담당자가 여러 파일을 한 번에 끌어다 놓아 **무수작업 자동 통합**할 수 있음을 실증.
3. **협의회 실시간 공유 & 권한 & 개인정보 (`sync_protocol.mjs`, `projections.mjs`)**:
   - **브라우저 기반 실시간 후보 객관 비교**:
     - WebRTC DataChannel (P2P): 시그널링(경량 시그널링 vs 수동/QR SDP 교환), 학교 NAT/방화벽 및 STUN/TURN 현실 제약, 외부 서버에 어떤 메타데이터가 가는지, 실제 학생 데이터 미저장 원칙 검토.
     - 동일 PC `BroadcastChannel` 전자칠판/보조 모니터 모드: 네트워크 완전 차단 시에도 0초 동작하는 기본 안전망.
     - 승인된 로컬망 WebSocket / 중계 옵션: 브라우저 단독 실행 한계와 장단점.
   - **동기화·권한 테스트**:
     - 비승인 접속자 차단, 승인 대기 → 호스트 승인 → 초기 스냅샷 수신.
     - 참여자의 무단 `SWAP` 명령 전송 → 호스트 측에서 즉시 거부(`FORBIDDEN_READ_ONLY`).
     - 이벤트 순서 뒤바뀜(`v3`가 `v2`보다 먼저 도착), 누락(`v2` 유실 후 `v3` 도착 → 자동 스냅샷 재동기화), 중복 수신, 늦은 접속, 일시 끊김 후 재접속 → 최종 버전·상태 100% 일치.
     - 호스트 세션 종료 → 세션 무효화, 이후 재접속 차단, 참여자 클라이언트 메모리/스토리지 학생 데이터 정리 콜백 검증.
   - **데이터 최소화 & 누출 검사 (`projections.mjs`)**:
     - 전자칠판 프로젝션과 게시용 엑셀 데이터에 `score`, `schoolLifeGrade`, `relations`, `relationReason` 등 민감 필드가 0건임을 자동 검사.

## 5. 완료 기준
- `node --test poc/collect-sync/poc.test.mjs` 전 테스트 항목 통과.
- `docs/gate0/03_collect_sync_poc.md`에 Mermaid 단계별 개인정보 흐름도, 실측 테스트 결과, 연결 실패 대안, 학교 보안 체크포인트 포함.
- `docs/reports/g0-collect-sync.md` 작성 완료.
