# Gate 1 작업 명세 — W2: core(스키마·수합·암호화·동기화·프로젝션·엑셀/CSV 입출력·전송 어댑터)

## 1. 목적
Gate 0에서 65/65 테스트로 검증된 `poc/collect-sync/` 모듈을 `app/src/core/`로 정식 이관하고 Gate 1 추가 요구사항(`excluded=true` 3곳 제외, `academicSettings.enabled=false`, `MOVE`/`undoOfVersion` 및 외부 `canApply` 검증기 주입, `ProjectWorkspace` 암호화 저장, 반별 비밀번호 일괄 수합, `deviationCard` 누출 차단, 명단/성적 가져오기, 교사용/게시용 엑셀·CSV 내보내기, `BroadcastChannel` 및 `WebRTC` 수동/QR 전송 어댑터)을 구현·단위 검증한다.

## 2. 참고 문서 (반드시 직접 읽을 것)
- `C:\Users\USER\projects\class-assignment\AGENTS.md`
- `C:\Users\USER\projects\class-assignment\docs\ORCHESTRATION.md`
- `C:\Users\USER\projects\class-assignment\docs\gate0\03_collect_sync_poc.md`
- `C:\Users\USER\projects\class-assignment\docs\gate0\05_architecture_and_ux_spec.md` (특히 §2, §4.1, §4.3, §4.6, §4.7, §7.4, §8, §9)
- 기존 PoC 소스(이관 원본):
  - `C:\Users\USER\projects\class-assignment\poc\collect-sync\schema.mjs`, `collector.mjs`, `crypto_pack.mjs`, `sync_protocol.mjs`, `projections.mjs`, `poc.test.mjs`

## 3. 작업 범위 및 담당 파일 (이 경로 외 절대 수정 금지 — W1과 겹치지 않음!)
**중요**: `app/package.json`은 W1이 소유하므로 절대 수정하지 않는다! 이 워커가 작성하는 모든 파일은 **Node 내장/외부 패키지 의존 없는 브라우저 호환 순수 ESM**으로 작성한다(엑셀 파싱·생성은 어댑터 주입형: 호출 측이 SheetJS `XLSX` 객체를 넘기면 XLSX로, 없으면 자체 CSV UTF-8 BOM 파서/라이터로 동작하게 설계하여 W1·W2 병렬 충돌을 0으로 만든다!).
- `C:\Users\USER\projects\class-assignment\app\src\core\schema\schema.mjs`
  - PoC `schema.mjs` 이관 + `[G1 추가]` 필드 검증: `students[].scores`, `students[].excluded`, `academicSettings` (`enabled`, `subjects`, `direction`, `aggregate`, `minSubjects`), `targetClassSettings.classes` (`minSize`, `maxSize`), `targetClassSettings.genderRule`, `balanceSettings`, `numberingRule`, `ProjectWorkspace` 종류.
- `C:\Users\USER\projects\class-assignment\app\src\core\collect\collector.mjs`
  - PoC `collector.mjs` 이관(g0-fix 모순 해소 방어 포함) + **Gate 1 확장**:
    - `excluded === true` 학생 3곳 제외(`ownStudents`, `otherStudents`, `rosterByClass`/`rosterCount`).
    - 반별 비밀번호 일괄 열기 헬퍼 `batchImportEncryptedSubmissions({ files, classPasswords, commonPassword, collector, decryptFn })`: 05 §4.3 규칙 1~5 정확 구현(반별 비밀번호 맵 메모리 전용 시도 → 내용의 `currentClassId` 기준 처리 → 이름-내용 반 불일치 안내 → 다른 반 비밀번호로 열린 제출 경고·거부 → `TAMPERED_OR_CORRUPTED` 재시도 없이 즉시 보고 → 못 연 파일만 개별 비밀번호 입력 요청).
- `C:\Users\USER\projects\class-assignment\app\src\core\crypto\crypto_pack.mjs`
  - PoC `crypto_pack.mjs` 이관 (PBKDF2-SHA256 600,000회 + AES-256-GCM + AAD) + `ProjectWorkspace` 작업 파일 암호화/복호화 지원.
- `C:\Users\USER\projects\class-assignment\app\src\core\sync\sync_protocol.mjs`
  - PoC `sync_protocol.mjs` 이관(g0-fix + g0-fix2 `reqId`·버전 단조·위조 버전 방어 전체 포함!) + **Gate 1 확장**:
    - `applyEdit(op)` (`SWAP` + `MOVE` + `undoOfVersion` 지원, `canApply` 외부 검증기 주입 — PoC의 불완전한 `checkMustConstraints`에 의존하지 않음!)
    - `participantStatsLevel: 'sizeGender' | 'full'` 동적 반영 + `academicSettings.enabled === false` 시 `scoreAvg` 완전 제외.
- `C:\Users\USER\projects\class-assignment\app\src\core\projections\projections.mjs`
  - PoC `projections.mjs` 이관 + `participantStatsLevel` 지원 + `academicSettings.enabled === false` 처리 + `scanForLeaks` 금지 키에 `deviationCard`, `optionalRuleSlots` 추가!
- `C:\Users\USER\projects\class-assignment\app\src\core\importers\`
  - `tableParser.mjs`: CSV/TSV/표 붙여넣기(따옴표·줄바꿈·UTF-8 BOM 처리) + 선택적 SheetJS 워크북 행 추출 어댑터.
  - `roster.mjs`: 명단 머리글 자동 짝맞춤(이름·성별·학년·반·번호·제외 등), 수동 매핑 적용, 내부 고유 `studentId` 발급, 동명이인·중복 좌석·누락 항목·제외 대상 점검.
  - `scores.mjs`: 별도 성적 표/파일 가져오기, 기존 반·번호·이름(또는 ID) 기반 학생 대응(순서 불일치 허용), 과목 선택, 원점수/석차 방향, `minSubjects` 기준 유효 점수 산출(누락은 0점 금지 → `null`), 미대응 행·과목 누락 점검.
- `C:\Users\USER\projects\class-assignment\app\src\core\exporters\excel.mjs`
  - `buildTeacherExportRows`, `buildPublicExportRows` + 내보내기 직전 **`scanForLeaks` 강제 검사(실패 시 차단!)** + CSV(UTF-8 BOM) 생성 + 선택적 SheetJS `XLSX` 워크북/바이너리 생성 어댑터.
- `C:\Users\USER\projects\class-assignment\app\src\transport\`
  - `broadcast.mjs`: 같은 PC 전자칠판 창용 `BroadcastChannel` 호스트/뷰어 전송 어댑터(늦게 연 창 자동 스냅샷 요청, 종료 시 정리).
  - `webrtc.mjs`: 브라우저 `RTCPeerConnection` DataChannel + 수동/QR 코드용 Offer/Answer 문자열 교환 전송 어댑터(외부 서버 요청 0건 기본, ICE 실패·타임아웃 시 명확한 오류 상태 + "학교망 현장 시험 전 / 임시 대안 안내" 상태 플래그 제공).
- `C:\Users\USER\projects\class-assignment\app\test\unit\collect_sync_io.test.mjs`
  - 기존 PoC 65개 테스트 전부 이관·회귀 통과 + 신규 테스트: `excluded=true` 3곳 제외, `academicSettings.enabled=false` 프로젝션, 반별 비밀번호 일괄 수합(이름 바뀐 파일·손상 파일·타 반 비밀번호 거부·저장소 0건), `MOVE`/`undoOfVersion` 동기화, `deviationCard` 누출 차단, 명단/성적 가져오기(순서 불일치·동명이인·석차·누락), 교사용/게시용 내보내기 누출 검사, 브라우저 순수 ESM 호환 검사(`node:`/Buffer/process 0건).
- `C:\Users\USER\projects\class-assignment\docs\reports\g1-core-collect-io.md`: 결과 보고 MD.

## 4. 완료 기준
- `node --test C:\Users\USER\projects\class-assignment\app\test\unit\collect_sync_io.test.mjs` 전 항목 통과 (EXIT 0).
- 모든 `app/src/core/*` 및 `app/src/transport/*` 파일이 브라우저 순수 ESM(Node 전용 API 0건)임을 테스트로 증명.
- 커밋/푸시 금지. 실제 학생 데이터 0건.
