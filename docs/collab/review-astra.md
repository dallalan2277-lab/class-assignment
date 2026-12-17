# 반편성 공동 편집 독립 검토 · Astra

기준은 [00_brief.md](./00_brief.md) 3절이다. 코드와 공식 문서를 검토했다. 구현·배포·실측은 하지 않았다.

## 1. 지금 막히는 곳

경로는 `app/` 기준이다. ① 같은 주소 ② A→B 자동 반영 ③ B도 직접 수정 ④ 다른 학생 동시 보존 ⑤ 모두 닫은 뒤 복원 ⑥ 수합 불필요 ⑦ 외부인 읽기·쓰기 차단.

- ① 같은 주소는 열리지만 `src/main.jsx:7–13`, `src/ui/App.jsx:35,80`, `src/ui/state/appStore.mjs:46–56`에서 연습판·현황판·역할별 작업으로 갈린다. 같은 학년 원본을 여는 구조가 아니다.
- 파일은 `src/ui/screens/S2Homeroom.jsx:22–24,255–258`에서 열고 내려받아 전달하며 `src/core/collect/collector.mjs:555`에서 가져온다. ②③④⑤ 공동 원본이 없고 ⑥ 수합이 필수다.
- 직접 연결은 `src/transport/classRoom.mjs:45`, `src/ui/components/OnlineRoom.jsx:59,79,138`대로 학교망이나 담당자 창 종료에 취약하다. ②③ 연결이 끊기고 ⑤ 별도 파일 저장이 필요하다.
- 현황판은 `src/ui/state/liveShare.mjs:78–79`에서 편성안을 만들고 `src/ui/screens/SLiveView.jsx:1–11`에서 4초마다 확인한다. ② 게시된 상태만 보이고 ③④ 함께 고칠 수 없다.
- 드라이브 연습판은 `src/ui/screens/CloudDemo.jsx:1,56,141`, `cloud/storage.gs:68–73`대로 가상 자료를 시트에 보존하고 8초마다 확인한다. ⑤⑥에 가깝지만 ②③ `cloud/service.mjs:19–35`에서 담임의 작업 반이 정해진다.
- ④ `cloud/web.gs:68–76`에 잠금이 있다. 문서 판 번호 검사는 관리 작업용이고, 저장은 `cloud/service.mjs:28,43–46`과 `src/core/collect/online.mjs:10–19`에서 **반별 이전 값**을 검사한다. 다른 반은 보존 가능하나 같은 반의 다른 학생을 고쳐도 뒤의 저장이 거절될 수 있다.
- ⑦ 무방비라고 단정할 수 없다. 다만 `src/transport/liveBoard.mjs:59–70`, `cloud/web.gs:47–59`의 암호·반별 코드는 전달받은 외부인과 담임을 구분하지 못한다. Base64는 글자 변환일 뿐이다.

## 2. 대안을 가르는 기준과 공식 근거

공동 편집 표를 그대로 쓰거나, 표만 직접 만들고 변경 전송·저장·동시 수정 검사를 서비스에 맡긴다. 직접 동기화 서버를 운영하면 접속 권한·백업·복구도 학교가 맡게 되므로 관리형도 함께 비교했다.
아래 링크는 각 항목과 3절 표의 근거다. 학교망에서 저장부터 상대 화면까지 걸리는 시간과 보장 상한은 전 후보 **미확인**이다. 푸시는 서버가 변경을 보내는 방식이고 폴링은 화면이 주기적으로 묻는 방식이다.

- **F · Cloud Firestore** [무료량](https://firebase.google.com/docs/firestore/quotas) [구독·재연결·권한 검사 과금](https://firebase.google.com/docs/firestore/pricing) [서울](https://firebase.google.com/docs/firestore/locations) [푸시](https://firebase.google.com/docs/firestore/real-time_queries_at_scale) [동시 수정 재시도·오프라인 실패](https://firebase.google.com/docs/firestore/manage-data/transactions).
- **F·R 공통** [Spark 요금](https://firebase.google.com/pricing) [초과 시 제한](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans) [Google 로그인](https://firebase.google.com/docs/auth/web/google-signin) [인증 정보 미국 처리](https://firebase.google.com/support/privacy) [공개 설정과 보안 규칙](https://firebase.google.com/docs/projects/api-keys). 두 DB의 장기 미사용 자동 정지 정책은 미확인.
- **R · Firebase Realtime Database** [저장·월 다운로드 무료량](https://firebase.google.com/pricing) [연결·쓰기](https://firebase.google.com/docs/database/usage/limits) [지역](https://firebase.google.com/docs/database/locations) [변경 수신·재시도](https://firebase.google.com/docs/database/web/read-and-write) [권한](https://firebase.google.com/docs/database/security).
- **G · 구글 시트** [동시 편집·제한 공유](https://support.google.com/drive/answer/7166529?hl=en) [재공유 차단](https://support.google.com/a/users/answer/13004062?hl=en) [자동 저장](https://support.google.com/docs/answer/49114?hl=en) [공동 편집](https://workspace.google.com/products/sheets/) [변경 기록·보호 범위](https://support.google.com/docs/answer/9331169?hl=en).
- **G·A 공통** [개인 계정 공유 용량](https://support.google.com/drive/answer/6374270?hl=en) [Workspace 지역 약관](https://workspace.google.com/terms/service-terms/). 해당 계약에서 미국·유럽 선택이 가능한 경우가 있다. 학교 계약·실제 저장국·개인 계정 저장국·미사용 시 앱 정지 여부는 미확인. 국내 보관으로 가정하지 않는다.
- **A · Apps Script** [실행 한도](https://developers.google.com/apps-script/guides/services/quotas) [웹 앱 실행 계정](https://developers.google.com/apps-script/guides/web) [이메일 확인 제한](https://developers.google.com/apps-script/reference/base/session) [동시 실행 잠금](https://developers.google.com/apps-script/reference/lock/lock-service). [Sheets API](https://developers.google.com/workspace/sheets/api/limits)의 읽기·쓰기 각각 분당 프로젝트 300회, 사용자당 프로젝트 60회는 API 직접 호출 기준이다. 시트 화면이나 내장 SpreadsheetApp의 한도로 옮겨 쓰면 안 된다.
- **S · Supabase** [무료량·휴면](https://supabase.com/pricing) [실시간 연결](https://supabase.com/docs/guides/realtime/quotas) [메시지 계산](https://supabase.com/docs/guides/platform/manage-your-usage/realtime-messages) [서울](https://supabase.com/docs/guides/platform/regions) [변경 알림](https://supabase.com/docs/guides/realtime/postgres-changes) [행별 권한](https://supabase.com/docs/guides/database/postgres/row-level-security) [Google 로그인](https://supabase.com/docs/guides/auth/social-login/auth-google).
- **Y · Yjs + Liveblocks** [키별 공동 편집](https://docs.yjs.dev/api/shared-types/y.map) [동기화·저장](https://liveblocks.io/docs/api-reference/liveblocks-yjs) [방 권한](https://liveblocks.io/docs/api-reference/authentication) [저장 위치](https://liveblocks.io/docs/platform/data-storage) [요금·한도](https://liveblocks.io/docs/pricing/plans) [참여 시간 계산](https://liveblocks.io/docs/pricing/faqs). 장기 미사용 정지는 미확인.

## 3. 같은 규모로 비교

○ 설계대로 구성하면 가능, △ 조건·복구 필요. 모두 학교 승인과 올바른 권한 설정이 전제다. ①은 같은 작업 주소를 뜻하며 G는 시트 자체가 작업 주소다. 준비 횟수는 제공된 코드·설정으로 담당 교사가 처리할 큰 작업 수의 추정치다.
가정은 담임 5~10명, 가상 학생 136명, 하루 학생당 5칸씩 총 680회 저장, 최대 10창이다. 비용은 이 사용량에 대한 추정이며 학교 계약료는 미확인이다. 별도 표기가 없는 초당 요청 한도와 장기 미사용 시 정지 정책은 미확인이다.

|후보|①|②|③|④|⑤|⑥|⑦|교사 준비 → 담임 접속|저장·접근 통제 / 동시 수정 원리|비용·한도와 고장 지점|
|---|---|---|---|---|---|---|---|---|---|---|
|F Firestore|○|○|○|○|○|○|○|Google 계정으로 6단계(6절) → 링크·Google 로그인|서울 DB, 인증은 미국. 학년 명단을 서버가 검사. 학생별 문서에 칸별 판 번호를 두고 푸시|[무료](https://firebase.google.com/docs/firestore/quotas) 1 GiB, 하루 읽기 5만·쓰기 2만, 월 전송 10 GiB. 예시 범위는 무료 예상. 반복 재접속·한도 초과·로그인 창 차단 주의|
|G 구글 시트 자체|○|○|○|○|○|○|○|Google 계정으로 4단계. 비공개 표 생성·공유 제한·재공유 해제·편집자 초대 → 로그인 후 표 열기|Drive에 저장. 상위 폴더 권한도 제한. 서비스가 다른 칸을 실시간 반영, 내부 푸시 방식 미확인. 같은 칸의 덮어쓰기 방지 보장 미확인|기존 계정 추가비 0원 예상. [동시 편집 100탭·기기](https://support.google.com/drive/answer/7166529?hl=en), [개인 최대 15 GB 공유](https://support.google.com/drive/answer/6374270?hl=en). 행 정렬 실수·외부 공유 설정 주의|
|R Realtime Database|○|○|○|○|○|○|○|Google 계정으로 F와 같은 6단계, DB만 교체 → 링크·Google 로그인|싱가포르 DB, 인증 미국. 서버 명단 검사. 학생 ID 아래 칸마다 별도 경로에 판 번호 확인 후 저장·푸시|[무료 1 GB, 월 다운로드 10 GB](https://firebase.google.com/pricing), [동시 100연결, 초당 1천 쓰기 지속 시 제한 가능](https://firebase.google.com/docs/database/usage/limits). 소형 표는 무료 예상. 전체 반복 수신·해외망 차단 주의|
|S Supabase|○|△|○|○|△|○|○|Supabase·Google 계정으로 6단계. 프로젝트·표와 권한·변경 구독·Google 인증 설정·접속 주소·명단 → Google 로그인|서울 PostgreSQL, 기타 처리국 미확인. 행별 권한과 칸별 행 사용. 이전 판이 맞을 때만 갱신. 푸시 재연결 후 원본 재조회 필요|[무료 500 MB, 월 200만 메시지, 미사용 1주 후 정지](https://supabase.com/pricing). [동시 200, 초당 100메시지](https://supabase.com/docs/guides/realtime/quotas). 하루 약 6,800건으로 무료 예상. 방학 후 재가동·학교망 소켓 차단 위험|
|Y Yjs + Liveblocks|○|○|○|○|○|○|○|Liveblocks·로그인·서버 계정으로 6단계. 프로젝트·인증·서버 배포·비밀키 등록·방 명단·주소 → 로그인|편집 데이터는 Cloudflare 전 세계망, 방 정보는 AWS 기본 미국 동부. 별도 서버가 명단 확인 후 방 입장권 발급. 학생 ID와 칸을 합친 키별로 자동 병합·푸시. 같은 키의 두 값은 별도 보존 필요|[무료 시험용 방당 10연결·10 MB, 월 참여자 합산 3천 분, Pro 월 30달러부터(월납)](https://liveblocks.io/docs/pricing/plans). 10명 동시 약 5시간, 추가 탭·시간 초과 위험. 인증 서버 비용 미확인|
|A Apps Script 개선|○|△|○|○|○|○|△|학교 Google 계정으로 5단계. 전용 시트·스크립트·허용 명단·학교 한정 배포·본인 확인 시험 → 웹 앱 로그인|비공개 Drive 시트. 학교 도메인에서 소유자로 실행하고 매번 활성 사용자 이메일 대조, 공란 거부. 잠금 안에서 칸별 버전 확인·기록. 직접 시트 수정 금지|기존 계정 추가비 0원 예상. [동시 사용자당 30·스크립트당 1천, 실행당 6분](https://developers.google.com/apps-script/guides/services/quotas). 5초 폴링 설계면 10창 분당 120회+저장. 내장 서비스의 일일 조회 한도 미확인. 잠금 대기·계정 식별 실패|

F는 처음 136×10 = 1,360건, 변경 전달 최대 680×10 = 6,800건, 저장 전 읽기 680건으로 기본 약 8,840건이다. [명단 검사·재연결](https://firebase.google.com/docs/firestore/pricing)과 충돌 재시도는 별도다. 예컨대 각 전달·저장 전 읽기·쓰기·초기 조회마다 명단 1건을 추가로 읽어도 약 1.7만 건이다. 매 입력 글자마다 저장하지 않는다.
A의 5초 간격이면 정상일 때 다음 확인까지 약 0~5초에 실행·통신 시간이 더해진다. 이는 설계 계산이다. S의 ②는 재연결 시 누락 방지를 위한 재조회가 필요하다는 뜻이다. ⑤는 정지 중 즉시 다시 열 수 없다는 뜻이다.

## 4. 추천과 차선

**1안은 기존 사이트에 표를 만들고 Firestore와 Google 로그인을 연결하는 방식이다.** 학교가 두 서비스의 처리를 허용할 때 채택한다. 담임은 로그인 후 표에서 바로 수정한다. 기존 앱 주소와 편성 엔진을 살리면서 동기화 서버 운영, 반복 조회, 수합을 없앤다. 직접 만들 부분은 표와 같은 칸의 충돌 안내다. R도 단순하지만 서울 저장 선택지가 없다.
**차선은 학교 관리 구글 시트 자체다.** 초대만으로 일곱 조건을 가장 빨리 시험할 수 있다. 표가 주 화면이어도 되고 학교가 시트 공유를 허용하면 이쪽의 준비 부담이 가장 작다. 다만 같은 칸 충돌 시 두 값을 고르게 하는 기능과 기존 편성 엔진 연결이 약하다. 다음 단계에서 [시트 메뉴·옆 창](https://developers.google.com/apps-script/guides/dialogs)으로 엔진 연결 가능성을 별도 검증한다. 전체 표를 되쓰는 방식은 피한다.
기준 문서의 1학년 Apps Script 저장 승인을 Firestore나 담임 전체의 시트 편집 승인으로 확대 해석하지 않는다. 어느 쪽도 허용되지 않으면 가상 자료에서 멈추고, 기존 승인 범위에서 A의 계정 식별부터 시험한다.

## 5. 1안의 최소 구현과 시험

### 일곱 가지 완료 기준

1. 두 PC에서 같은 GitHub Pages 주소를 열고 각자 로그인하면 지정 학년 표 하나가 열린다.
2. A가 Enter를 누르거나 칸을 벗어나면 자동 저장하고 B는 [변경 구독](https://firebase.google.com/docs/firestore/query-data/listen)으로 그 행을 갱신한다. 편집 중인 초안은 유지한다.
3. B도 같은 권한으로 다른 칸을 고치면 A 화면에 돌아온다.
4. 서로 다른 학생은 서로 다른 문서에 쓴다. 같은 학생의 다른 칸도 아래 판 번호 검사로 둘 다 보존한다.
5. 서버가 저장을 확인한 뒤에만 ‘저장됨’을 표시한다. 두 창을 모두 닫고 새 로그인으로 서버 원본을 다시 읽는다.
6. 표에서 곧바로 원본을 바꾼다. 담당자 접속, 파일 제출, 수합 버튼을 두지 않는다.
7. 로그인하지 않은 사람과 로그인했지만 초대받지 않은 사람 모두 서버에서 목록·개별 조회·쓰기를 거부한다.

### 한 칸의 저장과 권한

- `years/{학년작업ID}/students/{studentId}`에 학생 한 명을 둔다. 이름·행 번호 대신 고정 ID를 쓰고, 각 칸은 `score: {value: 80, rev: 3}`처럼 둔다. 예시는 가상 값이다. 가상 명단은 관리자 권한으로 시험 환경에 미리 채우고 학생 추가·삭제는 닫는다.
- 편집을 시작할 때 그 칸의 판 번호를 잡아 둔다. [한 번에 검사하고 쓰기](https://firebase.google.com/docs/firestore/manage-data/transactions)로 학생 최신본을 읽어 판이 맞으면 그 칸만 바꾸고 번호를 하나 올린다. 다른 칸이 먼저 바뀌면 자동 재시도하되 시작 번호는 고정한다.
- 같은 칸 번호가 달라졌으면 저장을 멈추고 ‘먼저 저장된 값 / 내가 입력한 값’을 함께 보여 준다. 교사가 선택한 뒤 최신 번호로 다시 검사한다. 연결이 끊기면 미저장 표시와 초안을 유지하고 새 편집은 잠근다. 미저장 상태로 창을 강제 종료하면 초안 복원은 보장되지 않는다.
- `years/{학년작업ID}/members/{uid}`는 관리자만 콘솔에서 관리한다. 첫 로그인 때는 대기 화면만 보인다. 담당자가 계정을 대조해 등록한다. [서버 규칙](https://firebase.google.com/docs/firestore/security/rules-conditions)은 기본 거부, Google 로그인·확인된 이메일·해당 학년 회원일 때만 학생 읽기와 수정 허용이다. 명단은 앱에서 열람·수정 불가다.
- [변경 필드 검사](https://firebase.google.com/docs/firestore/security/rules-fields)로 허용한 한 칸, 값 종류·범위, 번호가 정확히 하나 증가한 경우만 허용한다. 로그인만으로 개방하지 않는다. 권한 철회나 수신 거절 때 구독을 끊고 표·초안을 지운다. 이미 본 자료나 별도 복사본까지 회수할 수는 없다.
- 공개 코드에는 Firebase 접속용 공개 설정만 둔다. 학생값·담임 명단·관리자 키를 저장소·주소·로그에 넣지 않는다. 공용 PC는 [메모리 로그인](https://firebase.google.com/docs/auth/web/auth-state-persistence)과 메모리 캐시만 쓰고 로그아웃 때 비운다.

### 파일 범위 · 모두 app/ 기준, 아래는 계획

- `package.json`과 `package-lock.json`에 Firebase와 시험 도구를 반영한다. `src/main.jsx`에서 기존 단계 화면 대신 새 `src/ui/screens/SharedSheet.jsx`로 진입한다. 로그인·표·저장 상태·충돌 선택만 둔다.
- 새 `src/transport/firestore.mjs`에 로그인·학년 구독·한 칸 저장·종료, `src/core/cell.mjs`에 값 검사와 충돌 판정, `firestore.rules`와 `firebase.json`에 권한과 모의 서버 설정을 둔다. 가상 명단 생성은 시험 코드에만 둔다.
- `src/core/schema/schema.mjs:120–121,154–168`의 학생 ID·필드 기준을 재사용한다. 일곱 조건 통과 후 `src/core/{engine,validator,editor,explain,importers,exporters}/`, `src/ui/components/{GradeSlider,MetricsTable}.jsx`를 연결한다. 먼저 계산한 결과를 최신 원본 전체에 덮지 않는다.
- 새 실행 경로에서 `src/ui/App.jsx`, `src/ui/state/{appStore,classSession,liveShare}.mjs`, `src/transport/{classRoom,liveBoard,cloudDemo}.mjs`, `src/ui/components/OnlineRoom.jsx`를 분리한다.
- `src/ui/screens/{S2Homeroom,S3Collect,SLiveView,CloudDemo}.jsx`, `src/core/collect/`·`src/core/crypto/crypto_pack.mjs`·`src/core/liveboard/`·`cloud/`도 공동 편집 경로에서 뺀다. 기존 파일 삭제는 필요 없다.

### 자동 시험과 실제 PC 시험을 따로 기록

- **자동 시험 · 미실시** — `test/cell.test.mjs`에서 같은 칸 충돌과 서로 다른 칸 보존을 검사한다. `test/firestore.rules.test.mjs`는 [Firebase 모의 서버](https://firebase.google.com/docs/rules/unit-tests)에서 비로그인·미등록·다른 학년·탈퇴·명단 자가 등록·판 번호 위조·여러 칸 쓰기를 직접 요청해 모두 거부되는지 확인한다.
- `test/e2e/shared-sheet.spec.mjs`에서 기존 Playwright로 서로 분리된 두 브라우저 세션을 연다. 가상 명단으로 양방향 수정, 동시 저장, 연결 끊김·복구, 모두 종료 후 새 세션 재조회까지 확인한다. 화면과 서버 값을 함께 비교한다.
- **실제 두 PC · 미실시** — 승인된 시험 환경에서 학교망 PC 두 대, 서로 다른 허용 계정으로 같은 주소에 접속한다. 담당자 창을 닫은 채 ①~⑥을 차례로 실행하고 양방향 반영 시간과 저장 완료 후 재접속 값을 적는다. 같은 칸 충돌도 추가 확인한다.
- 한 PC의 별도 비공개 창에서 로그아웃 상태와 미등록 Google 계정으로 ⑦을 시험한다. 주소 직접 열기와 서버 읽기·쓰기 모두 거부되고 원본이 그대로여야 한다. 각 시험에 조건별 통과·실패·미확인을 남긴다. 자동 시험으로 학교망 검증을 대신하지 않는다.

## 6. 담당 교사의 일과 먼저 확인할 결정

**담당자가 직접 할 일** — 1안 승인 후 학교 관리 계정으로 ① Firebase 무료 프로젝트 만들기 ② 웹 앱 등록 ③ Google 로그인 켜고 사이트 도메인 허용 ④ Firestore 서울 선택·기본 차단 ⑤ 준비된 규칙 적용 ⑥ 첫 로그인한 담임 계정 대조·학년별 등록. 퇴임·전출 때 권한을 거두고 학교 보관 기한에 맞춰 관리한다. 담임은 처음 한 번 등록을 기다린 뒤 링크와 Google 로그인만 쓴다.

**교사·학교 확인이 필요한 결정** — 학생 이름·성별·성적·관계의 서울 DB 저장과 교사 인증 정보 미국 처리가 허용되는가? 학교 계정으로 외부 Google 로그인이 가능한가? 모든 담임이 학년 전체 항목을 읽고 고쳐도 되는가? 자료 보관 기한·관리 계정 인계 책임자는 누구인가? 차선으로 학교 관리 시트를 직접 공유해도 되는가? 답이 정해지기 전에는 가상 자료만 사용한다.
