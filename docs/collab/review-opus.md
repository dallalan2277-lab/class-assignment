# 공동 편집 재설계 독립 검토 (Opus, 2026-12-17)

기준: `00_brief.md`. 수치 옆 [번호]는 맨 아래 출처(2026-12-17 공식 문서 확인). 확인 못 한 것은 "미확인".

## 1. 지금 구조가 합격 조건을 못 채우는 이유

| 방식 | 막히는 조건 | 코드 근거 |
|---|---|---|
| `.classpack` 파일 제출·수합 | 2·3·6 | 담당자가 파일을 받아 `ingest`로 넣는 구조(`core/collect/collector.mjs:167`). 반영은 수합 뒤에만 |
| WebRTC 직접 연결 | 1·5·안정성 | 담당자 브라우저가 4초마다 우편함을 보며 기다려야 연결됨(`transport/classRoom.mjs:109-149`, `:144`). 중계(TURN) 없이 STUN 하나뿐(`:45`)이라 학교망 NAT·방화벽에서 연결 실패 가능. 데이터 원본이 담당자 브라우저에 있음 |
| 실시간 현황판 | 3·4 | 담당자가 편성안 한 벌을 올리고(`ui/state/liveShare.mjs:104`) 담임은 보기만 함 |
| 드라이브 공동 연습 | 4·7·실사용 불가 | ① 담임은 자기 반 제출본 통째로만 저장, 기준 해시가 다르면 거절(`core/collect/online.mjs:12`) → 같은 반을 두 사람이 고치면 한쪽이 실패. 담당자 작업은 문서 전체 판 번호 하나가 같아야 함(`app/cloud/service.mjs:28`) ② 저장 때마다 작업 파일 전체를 Base64로 다시 씀(`app/cloud/storage.gs:68-70`), 스크립트 잠금 12초 실패 시 `busy`(`web.gs:76`) → 동시 접속이 늘면 지연·실패 ③ 연습용 가상 명단만 받도록 고정(`service.mjs:32`), 역할도 1~5반 고정(`:19`) ④ 접근은 링크 속 서명 코드(`web.gs:58-64`)라 사람 단위 로그인이 아님, 링크가 새면 누구나 접근 ⑤ 8초 폴링(`transport/cloudDemo.mjs:30`) |
| 공통 | 유지보수 | 역할·단계·수합·편성안이 한 저장소(`ui/state/appStore.mjs`, 약 110KB)에 섞여 있어 공동 편집 상태를 끼우기 어려움 |

요약: 네 방식 모두 "한 사람이 모으고 나머지는 제출·열람"이 전제다. 학생 한 명·칸 단위로 여러 사람이 동시에 쓰는 저장소가 없다. 직접 만든 잠금·판 번호·서명 코드가 그 빈자리를 메우려다 복잡해졌다.

## 2~3. 대안 비교

규모 가정: 학생 136명(학생 1명 = 문서 1개), 담임 10명, 하루 화면 열기 담임당 10회, 칸 수정 하루 1,000번.
조건 열: ○ 충족 / △ 조건부 / × 불가.

| 후보 | 조건 1·2·3·4·5·6·7 | 교사 준비 / 담임 접속 | 비용·한도 | 개인정보 저장·외부인 차단 | 동시 수정 원리 | 대표 실패 |
|---|---|---|---|---|---|---|
| **A. Firebase Cloud Firestore + Firebase 인증(구글 로그인) + 보안 규칙** | ○○○○○○○ | 콘솔 작업 약 7단계(아래 5절) / 사이트에서 "구글로 로그인" 한 번 | 무료(Spark, 카드 불필요[1]): 저장 1GiB, 읽기 5만·쓰기 2만/일, 전송 10GiB/월[1][2]. 실시간 구독은 문서가 바뀔 때마다 받는 사람마다 읽기 1회, 30분 넘게 끊기면 처음부터 다시 셈[3]. 추정 사용량: 읽기 약 2.4만/일(136×10×10 + 1,000×10), 쓰기 약 1천/일 → 한도 안. 한도를 넘었을 때 동작(차단 여부)은 미확인, 한도는 태평양 자정(한국 오후 5시 무렵)에 초기화[2] | 구글 클라우드 서울 지역 `asia-northeast3` 선택 가능, 만든 뒤 변경 불가[4]. 웹 설정값(API 키)은 비밀이 아니고 보안 규칙이 접근을 막음[6][16] → 공개 저장소·공개 사이트여도 규칙에서 "로그인 + 허용 명단 이메일"만 읽기·쓰기 허용하면 외부인 차단. 규칙은 `request.auth.token.email`·`email_verified`·`get()` 사용 가능[7] | 학생마다 문서, 칸마다 필드. 칸을 고치면 그 필드만 갱신 → 다른 학생·다른 칸 변경은 서버에서 모두 남음. 같은 칸 동시 수정만 나중 것이 이김 | 학교망이 `*.googleapis.com` 스트리밍을 막음(미확인, 2대 PC 시험에서 확인), 팝업 차단(리디렉트 로그인은 github.io에서 깨질 수 있어 팝업 권장[5]), 담임이 허용 명단과 다른 구글 계정으로 로그인 |
| B. 실제 구글 시트를 데이터 원본으로, 사이트는 OAuth로 읽고 결과를 다른 탭에 씀 | ○ ○(시트 안) △(사이트 화면은 폴링) ○ ○ ○ ○ | 시트 만들고 담임과 공유 + 구글 클라우드에서 OAuth 클라이언트·동의 화면 설정(약 8~10단계) / 담임은 시트 링크 + 사이트 로그인·권한 동의 | 시트 API 읽기·쓰기 각 분당 300(프로젝트), 사용자당 60[13]. 변경 푸시 알림은 HTTPS 수신 서버가 있어야 해 정적 사이트로는 못 받음[14] → 폴링. `spreadsheets` 권한은 민감 범위라 검증 전에는 "확인되지 않은 앱" 경고 + 신규 사용자 100명 제한[15] | 교사 구글 드라이브, 구글 공유 권한으로 통제(가장 익숙하고 확실) | 구글 시트 자체의 칸 단위 공동 편집(검증된 기술) | 담임이 시트 형식(열 순서·값)을 깨뜨림, 사이트에 "확인되지 않은 앱" 경고, 사이트 화면은 몇 초 늦게 반영 |
| C. Apps Script 개선(학생 1명 = 시트 1행, 칸 단위 쓰기 + 폴링) | ○△○○○○△ | 지금과 비슷(clasp 배포 + 권한 승인) / 링크 접속 | 동시 실행 사용자당 30[12](웹 앱을 소유자 권한으로 돌리면 모든 요청이 소유자 몫으로 셈, 웹 앱 자체 동시 한도는 미확인). 요청 지연은 미확인 | 교사 드라이브. 사람 단위 로그인을 붙이려면 HtmlService로 앱 전체를 옮겨야 함 | 잠금 + 행 단위 덮어쓰기를 직접 구현 | 폴링 지연·`busy`, 잠금 경합, 자체 구현 유지보수(지금 문제의 연장) |
| D. Supabase(Postgres + Realtime + 행 단위 보안 RLS) | ○○○○○○○ | 프로젝트 생성 + 구글 로그인용 OAuth 클라이언트를 구글 클라우드에서 따로 만들어 연결 + SQL로 표·RLS 작성(약 10단계) / 구글 로그인 | 무료 프로젝트 2개, DB 500MB, 실시간 최대 접속 200[8]. **7일 동안 활동이 적으면 자동 일시정지**, 1년 안에 대시보드에서 수동 재개[9] | 지역 선택 가능 여부·서울 지역은 미확인. RLS로 허용 명단 통제 | 행 단위 UPDATE(칸만 갱신 가능), 실시간 변경 알림 | 방학·학기 중 공백 뒤 일시정지 → 사이트가 안 열림, 교사가 SQL·RLS를 다뤄야 함 |
| E. Liveblocks 또는 호스팅 Yjs(CRDT) | ○○○○○○× (서버 없이는) | 가입 + 키 / 링크 접속 | Liveblocks 무료: 방 하나 동시 접속 10, 방당 10MB, 활성 방 500/월[10] → 담임 10명 + 담당자면 한도 걸림. 저장 지역은 무료 요금제에 명시 없음[10] | 공개 키는 "시험·공개 앱용"[11]. 사람별 권한(ID 토큰)은 비밀 키를 쥔 서버 엔드포인트 예시뿐[11] → 정적 사이트만으로는 조건 7 불가, 서버(Workers 등)를 더 둬야 함 | CRDT 자동 병합(가장 정교) | 별도 인증 서버 운영, 동시 접속 한도, 해외 저장 |
| F. Firebase Realtime Database | ○○○○○○○ | A와 같음 | 무료: 동시 접속 100, 저장 1GB, 다운로드 10GB/월[1] | 서울 지역 제공 여부 미확인 | 경로(칸) 단위 갱신 | A와 비슷, 질의·규칙 표현력이 A보다 약함 |
| G. 지금 WebRTC에 중계 서버(TURN) 추가 | △×… | 담당자 PC 상시 필요 | — | — | — | 조건 "담당자 PC 불필요" 위반이라 제외 |

## 4. 추천

- **1안: A (Firestore + 구글 로그인 + 보안 규칙 허용 명단)**, 사이트는 지금처럼 GitHub Pages.
  - 서버 코드를 하나도 만들지 않는다. 동시 저장·실시간 전달·재접속 복구·접근 통제를 모두 구글의 관리형 서비스가 한다(자체 구현 회피).
  - 담임 절차가 "주소 열기 → 구글로 로그인"뿐. 민감 권한을 요구하지 않아 B의 "확인되지 않은 앱" 경고가 없다.
  - 무료 한도 안에서 여유가 있고(2.4만/5만 읽기), 휴면 정지가 없다(D와 차이). 서울 지역 저장 가능.
  - 교사가 이미 구글 계정·구글 저장소(Apps Script) 승인 경험이 있어 설명이 이어진다(단, 승인 범위가 Firebase까지인지는 6절에서 확인 필요).
- **차선: B (실제 구글 시트를 원본으로)**. 공동 편집 품질과 권한 통제는 가장 확실하고 교사에게 익숙하다. 다만 반편성 사이트 쪽은 폴링·OAuth 경고·시트 형식 깨짐 위험이 있어 "반편성 기능 내장"이 덜 매끄럽다. A가 학교망·학교 기준에 막힐 때 바로 갈 길로 남긴다.

### 1안이 합격 조건 7개를 채우는 방법
1. 두 PC 모두 같은 GitHub Pages 주소로 접속, 데이터는 Firestore 한 곳.
2. 각 브라우저가 `onSnapshot` 실시간 구독 → A의 수정이 새로고침 없이 B 화면에 들어옴.
3. 허용 명단에 있는 담임은 누구나 같은 쓰기 권한(역할 구분 없음).
4. 학생 1명 = 문서 1개, 칸 수정은 `updateDoc`로 그 필드만 바꿈 → 다른 학생·다른 칸 변경이 서로 덮어쓰지 않음.
5. 저장은 서버(서울 지역)에 즉시 확정, 브라우저를 닫아도 남음. 화면에 "저장됨/저장 중/연결 끊김" 표시.
6. 파일·수합 단계 없음. 수정 = 저장 = 공유.
7. 보안 규칙: 로그인 + `email_verified` + 이메일이 작업공간 문서의 `members`에 있을 때만 읽기·쓰기. 설정값은 공개돼도 됨[6].

## 5. 1안 최소 구현 윤곽

**데이터 모델** (작업공간 = 한 학년 한 해, 예: `2027-g1`)
- `rooms/{roomId}`: `title`, `classCount`, `owner`(교사 이메일), `members`(이메일 → 표시 이름 맵). 교사만 수정.
- `rooms/{roomId}/students/{studentId}`: 칸마다 필드(`name`, `gender`, `prevClass`, `grades.*`, `note`, 이후 `newClass`) + `updatedBy`, `updatedAt`(서버 시각). 문서 id는 임의값(학번·이름을 id로 쓰지 않음).
- (다음 단계) `relations/{id}` 분리·동반 관계 한 건당 문서, `plans/{id}` 엔진 결과 초안. 결과 "적용"은 일괄 쓰기(writeBatch)로 `newClass`만 바꿈.
- 화면 규칙: 칸 편집 중엔 내 입력을 우선 표시하고, 같은 칸이 다른 사람에 의해 바뀌면 "OO 선생님이 방금 고침" 알림만.

**인증·권한**: Firebase 인증 구글 공급자, `signInWithPopup`(github.io에서 리디렉트 방식 문제 회피[5]). 규칙에서 필드 이름 목록·형식·길이 검사(`keys().hasOnly`), `members` 수정은 `owner`만. 저장소의 `firestore.rules`에는 이메일을 넣지 않는다(명단은 콘솔·관리 화면에서만).

**다시 쓸 것**: `core/engine/*`, `core/validator/*`, `core/schema/schema.mjs`(칸 형식 검사), `core/importers/*`·`exporters/*`(엑셀로 처음 채우기·내보내기), `core/editor/*`, `core/explain/*`, 등급 슬라이더·차트·지표 표 UI 부품.
**걷어낼 것**(새 화면에서 안 씀, 삭제는 합격 뒤): `core/collect/*`, `core/crypto/crypto_pack.mjs`, `transport/classRoom.mjs`·`liveBoard.mjs`·`cloudDemo.mjs`, `core/liveboard/*`, `app/cloud/*`, `ui/components/OnlineRoom.jsx`, `ui/state/classSession.mjs`·`liveShare.mjs`, `ui/screens/S2Homeroom.jsx`·`S3Collect.jsx`·`SLiveView.jsx`·`S6LiveBoard.jsx`·`CloudDemo.jsx`. `appStore.mjs`는 새 화면에서 쓰지 않고 우회.

**합격 조건만 채우는 최소 범위(새 파일 6개 안팎 + 의존성 `firebase` 1개)**
- `app/src/collab/config.mjs` — 공개 웹 설정값(비밀 아님)과 작업공간 id.
- `app/src/collab/store.mjs` — 로그인/로그아웃, `subscribeStudents`, `updateCell`, `addStudent`, `removeStudent`. 저장소 어댑터를 바꿔 끼울 수 있게(시험용 가짜 구현).
- `app/src/collab/cellModel.mjs` — 순수 함수: 허용 필드, 값 검사(schema 재사용), 문서↔표 행 변환, 내 편집 중 칸과 원격 변경 합치기.
- `app/src/ui/screens/SharedSheet.jsx` — 로그인 관문, 학생 표(칸 편집), 저장 상태·마지막 수정자 표시. `main.jsx`/`App.jsx`에 진입 경로 하나 추가.
- `firestore.rules` — 4절 7번 규칙(이메일 없이).
- 교사용 설치 안내 1장(콘솔 단계 그림 없이 글로).

**자동 시험**
- 단위(`npm.cmd test`): `cellModel` 변환·검사·합치기, 가짜 어댑터로 "두 사용자가 다른 학생·다른 칸을 동시에 고쳐도 둘 다 남음", "같은 칸은 나중 값 + 알림".
- 규칙 시험: Firebase 에뮬레이터 + `@firebase/rules-unit-testing`로 "비로그인·명단 밖 계정 거부, 명단 계정 허용, 허용 밖 필드 거부". 에뮬레이터는 `firebase-tools`와 Java가 필요해 이 PC에 설치가 필요(미설치).
- 브라우저(playwright-core): 에뮬레이터에 붙은 브라우저 문맥 2개로 조건 2·3·4·5(두 문맥을 닫고 새로 열어 값 확인)를 자동 재현. 합성 학생 자료만.

**실제 2대 PC 검증**(자동 시험과 따로 보고): 시험용 Firebase 프로젝트(합성 자료) + 담임 역 계정 2개. 반드시 **학교망**에서 PC 2대로: ① 같은 주소 접속 ② A 수정 → B에 몇 초 안에 보임(시간 기록) ③ B 수정 → A에 보임 ④ 같은 순간 서로 다른 학생 수정 → 둘 다 남음 ⑤ 두 브라우저 모두 닫고 다시 열기 → 남음 ⑥ 파일 주고받기 없음 확인 ⑦ 명단 밖 구글 계정·시크릿 창으로 접속 → 학생 정보 안 보임·저장 거부.

## 6. 교사가 할 일 / 교사 확인이 필요한 것

**교사가 직접 할 일**(약 15분, 카드 불필요[1])
1. Firebase 콘솔에서 프로젝트 만들기(애널리틱스 끔).
2. 웹 앱 등록 → 설정값을 워커에게 전달(비밀 아님[6]).
3. 인증 → 구글 로그인 사용 설정.
4. 인증 설정 → 승인된 도메인에 `<계정>.github.io` 추가.
5. Firestore 데이터베이스 만들기 → 위치 `asia-northeast3`(서울, 나중에 못 바꿈[4]) → 프로덕션 모드.
6. 규칙 탭에 제공 규칙 붙여 넣고 게시.
7. 작업공간 문서에 본인 이메일(owner)과 담임 이메일 명단 입력(이후엔 사이트 관리 화면에서).

**교사에게 확인받아야 정해지는 것**
- 학교(교육청) 저장소 이용 기준: 12-16 승인은 "Apps Script(교사 구글 드라이브)"였다. Firebase(구글 클라우드, 서울 지역)도 같은 승인으로 볼 수 있는지. 학교 클라우드 이용 기준·CSAP 해당 여부는 공식 지침을 찾지 못해 미확인 → 학교 정보 담당자 확인 필요. 안 되면 차선 B(교사 드라이브의 구글 시트).
- 담임 계정 종류: 개인 Gmail인지, 교육청·학교 구글 계정인지(학교 계정이면 외부 앱 로그인을 관리자가 막았을 수 있음, 미확인). 허용 명단에 넣을 정확한 이메일.
- 저장할 칸 범위: 이름·성별·이전 반·7단계 등급·성적·관계 중 무엇을 1차에 넣을지(성적·관계는 민감도 높음).
- 학교망에서 `firebaseapp.com`·`googleapis.com` 접속 허용 여부(2대 PC 시험으로 확인).
- 작업공간 보존 기간과 삭제 시점(반편성 확정 뒤 데이터 삭제 절차).
- 한도를 넘을 만큼 쓸 경우 Blaze(종량제, 카드 등록) 전환 여부 — 현재 규모로는 불필요 예상.

## 출처 (2026-12-17 확인)
[1] https://firebase.google.com/pricing · [2] https://firebase.google.com/docs/firestore/quotas · [3] https://firebase.google.com/docs/firestore/pricing · [4] https://firebase.google.com/docs/firestore/locations · [5] https://firebase.google.com/docs/auth/web/redirect-best-practices · [6] https://firebase.google.com/docs/projects/api-keys · [7] https://firebase.google.com/docs/rules/rules-and-auth · [8] https://supabase.com/docs/guides/platform/billing-on-supabase · [9] https://supabase.com/docs/guides/platform/free-project-pausing · [10] https://liveblocks.io/pricing · [11] https://liveblocks.io/docs/authentication · [12] https://developers.google.com/apps-script/guides/services/quotas · [13] https://developers.google.com/workspace/sheets/api/limits · [14] https://developers.google.com/workspace/drive/api/guides/push · [15] https://support.google.com/cloud/answer/7454865 · [16] https://firebase.google.com/docs/firestore/security/get-started
