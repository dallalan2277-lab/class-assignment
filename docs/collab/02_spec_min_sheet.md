# 작업 명세 — 공동 편집 표 최소 구현 (합격 조건 7개)

- 먼저 읽기: `AGENTS.md`, `docs/collab/00_brief.md`(3절 합격 조건), `docs/collab/01_decision.md`(결정·데이터 모델). 그 밖의 옛 설계 문서는 읽지 않는다.
- 저장소: `C:\Users\JWK\projects\class-assignment`, 브랜치 `feat/shared-sheet`(이미 만들어져 있음. 브랜치 전환·stash·checkout·커밋·푸시 금지).
- 목적: 합성 자료로 합격 조건 7개가 **실제로 도는** 가장 작은 구현. 기능을 더 얹지 않는다. 반편성 엔진 연결은 이번 범위가 아니다.

## 1. 만들 것

### 1-1. 의존성·설정
- `app/package.json`: `firebase`(dependencies), `@firebase/rules-unit-testing`(devDependencies) 추가. `firebase-tools`는 package.json에 넣지 않고 `npx.cmd -y firebase-tools@<고정 버전>`으로 부른다.
- `app/firebase.json`: 에뮬레이터(auth 9099, firestore 8080, UI 끔)와 `firestore.rules` 경로. 프로젝트 id는 `demo-class-assignment`(`demo-` 접두어는 실제 클라우드에 닿지 않는다).
- `app/src/collab/config.mjs`: `firebaseConfig`(지금은 `null`, 교사가 프로젝트를 만든 뒤 채움 — 비밀 아님), `ROOM_ID = 'main'`, 에뮬레이터 모드 판정(주소가 `localhost`/`127.0.0.1`이고 `?emu`가 있을 때만).
- `app/index.html` CSP: Firestore·Firebase 인증·구글 로그인 팝업에 필요한 출처만 더한다(공식 문서로 확인해 근거를 보고서에 적는다: `connect-src`의 `firestore.googleapis.com`·`identitytoolkit.googleapis.com`·`securetoken.googleapis.com`, 팝업 로그인용 `script-src https://apis.google.com`, `frame-src https://*.firebaseapp.com` 등). 운영 CSP에 루프백 주소는 넣지 않는다. 시험용 정적 서버(`app/test/e2e/helpers.mjs`의 `serveDist`)에서 에뮬레이터 주소를 허용하도록 바꿔 끼운다.

### 1-2. `app/src/collab/cells.mjs` (순수 함수, Firebase 모름)
- 칸 정의 한 곳: `prevClass`(이전 반), `number`(번호), `name`(이름), `gender`(성별 '남'|'여'|''), `score`(성적 숫자|null), `grade`(학교생활 등급 -3~3 정수|null), `note`(메모 ≤500자), `newClass`(새 반|null). 표시 이름·종류·입력값 해석(`parseCell(field, raw)` → `{ok, value}` 또는 `{ok:false, message}`)·정렬(`이전 반 → 번호`).
- 합성 명단 만들기: 기존 합성 생성기(`app/src/ui/state/demoData.mjs`의 `createDemoProject` 등)를 다시 써서 136명(이름은 한눈에 가상임을 알 수 있게)을 칸 모델로 바꾼다.

### 1-3. `app/src/collab/backend.mjs` (Firebase를 아는 유일한 파일)
- 초기화(설정 없으면 "연결 안 됨" 상태), 로그인(`signInWithPopup` 구글)·로그아웃·로그인 상태 구독.
- 에뮬레이터 모드에서만: `?emu&as=<이메일>`이면 인증 에뮬레이터에 그 이메일로 로그인(`signInWithCredential(GoogleAuthProvider.credential(JSON 문자열))`). 운영 주소에서는 이 경로가 절대 동작하지 않게 한다.
- 방: `getRoom()`(없음/있음/권한 없음 구분), `createRoom(title)`(로그인한 사람이 owner).
- 구성원: 구독, 추가(이메일 소문자·이름), 삭제 — owner만.
- 학생: `subscribeStudents(cb)`(`onSnapshot`), **`updateCell(studentId, field, value)` = 그 필드 하나 + `updatedBy`·`updatedAt(serverTimestamp)`·`updatedField`만 `updateDoc`**(문서 전체를 `setDoc`으로 다시 쓰지 않는다), 행 추가·삭제, 합성 명단 채우기(`writeBatch`), 모두 지우기 — 추가·삭제·채우기·지우기는 owner만.
- 저장 상태: 서버가 확인한 뒤에만 "저장됨"(`hasPendingWrites`/`onSnapshotsInSync` 등 SDK 기능 사용), 끊기면 "연결 끊김 — 다시 연결되면 자동으로 저장합니다".
- Firestore 로컬 디스크 캐시(IndexedDB persistence)는 켜지 않는다(기본 메모리 캐시).
- 동기화·재시도·충돌 처리를 직접 만들지 않는다. SDK가 하는 일을 다시 구현하지 않는다.

### 1-4. `app/firestore.rules`
- 기본 거부. `signedIn` = 로그인 + `email_verified == true`.
- `rooms/{room}`: `get`은 로그인한 사람 중 (방이 아직 없거나, 구성원일 때). `create`는 `room == 'main'`이고 문서가 없고 `owner == 내 이메일`일 때만. `update`는 owner만(owner 변경 금지). `list`·`delete` 금지.
- `rooms/{room}/members/{email}`: 읽기 = 구성원, 쓰기 = owner.
- `rooms/{room}/students/{id}`: 읽기 = 구성원(owner 또는 members에 내 이메일 문서가 있음). `update` = 구성원 + 허용 필드만(`keys().hasOnly`) + 값 종류·범위·길이 검사 + `updatedBy == 내 이메일`. `create`·`delete` = owner(+ 같은 값 검사).
- 그 밖의 모든 경로 거부. 규칙 파일에 이메일·실명을 적지 않는다.

### 1-5. 화면 `app/src/ui/screens/SharedSheet.jsx` (+ `app/src/ui/styles/sheet.css`)
- 디자인 방향: **새 시각 언어를 만들지 않는다.** 기존 토큰·부품(`ui/styles/tokens.css`, `components.css`, `ui/components/common.jsx`)을 그대로 쓰고, 표는 스프레드시트처럼 촘촘하고 읽기 쉽게(머리글 고정, 반별 구분). 화면 코드를 쓰기 전에 `impeccable:impeccable` 스킬이 보이면 불러 가독성·배치만 점검한다(그림·아이콘을 코드로 그리지 않는다).
- 상태별 화면: ① 저장소 연결 전("아직 공동 저장소가 연결되지 않았습니다" + 옛 화면 링크) ② 로그인 전("구글 계정으로 로그인") ③ 방 없음("이 학년 반편성 시작하기" → owner) ④ 초대받지 않은 계정(내 이메일을 보여 주고 "담당 선생님께 이 주소를 알려 주세요", 학생 정보는 전혀 안 보임) ⑤ 표.
- 표: 칸을 누르면 바로 고침. 글자 칸은 Enter(아래 칸으로)·Tab(오른쪽 칸으로)·칸 벗어남에서 저장, Esc는 취소. 성별·등급은 고르는 즉시 저장. 잘못된 값은 저장하지 않고 그 칸에 쉬운 말로 알림.
- 다른 사람이 고친 칸은 새로고침 없이 바뀌고 잠깐 강조되며 누가 고쳤는지 보인다. **내가 지금 입력 중인 칸은 원격 변경이 와도 입력 중인 글자를 지우지 않는다.**
- 머리글: 제목, 저장 상태, 로그인한 계정, 로그아웃. owner에게만: 담임 초대(이메일 넣기·빼기), 학생 추가, "연습용 가상 명단 채우기", "모두 지우기"(두 번 확인).
- 파일 올리기·내려받기·제출·수합 단추를 두지 않는다. 역할 선택 화면도 없다.
- `app/src/main.jsx`: 기본 진입을 이 화면으로 바꾼다. 옛 화면은 주소에 `?classic`이 있을 때만(옛 `#live=`·`#join=`·`#drive-demo=` 링크는 `?classic` 없이도 옛 화면으로). Firebase 코드는 동적 import로 나눠 옛 화면 묶음이 커지지 않게 한다.

## 2. 자동 시험 (합성 자료만)
Java는 `C:\Users\JWK\tools\jre-21\bin`에 있다(PATH 앞에 붙여 쓰기: `$env:PATH = "C:\Users\JWK\tools\jre-21\bin;" + $env:PATH`). npm 스크립트에 이 PC 경로를 박지 않는다.

- `npm.cmd test`: 기존 단위 시험 전부 + `cells` 시험(값 해석·정렬·합성 명단).
- `npm.cmd run test:rules`: 에뮬레이터 + `@firebase/rules-unit-testing`. 최소한 — 비로그인 거부 / 로그인했지만 명단 밖 거부(get·list·쓰기) / `email_verified` 거짓 거부 / 구성원 읽기·칸 수정 허용 / 허용 밖 필드·범위 밖 값·남의 이메일로 `updatedBy` 거부 / 담임의 행 추가·삭제·명단 수정 거부 / 방이 이미 있으면 남이 `create` 못 함 / `main`이 아닌 방 생성 거부 / 명단에서 빠진 뒤 거부.
- `npm.cmd run test:sheet`: 에뮬레이터 + playwright-core, **서로 분리된 브라우저 문맥 2개(A = 담당자, B = 담임)**로 합격 조건을 그대로 재현하고 조건 번호별로 통과·실패를 찍는다.
  1. 두 문맥이 같은 주소를 연다. A가 시작하기 → 가상 명단 채우기 → B 초대.
  2. A가 한 학생의 등급을 바꾸면 B 화면이 새로고침 없이 바뀐다(걸린 시간 ms 기록).
  3. B가 다른 칸을 고치면 A 화면에 보인다.
  4. A와 B가 같은 순간 서로 다른 학생을 고친다 → 두 화면과 서버 값 모두에 둘 다 남는다. 같은 학생의 서로 다른 칸도 둘 다 남는지 추가 확인.
  5. 두 문맥을 모두 닫고 새 문맥으로 다시 들어가면 값이 그대로다.
  6. 표 화면에 파일 입력·내려받기·제출 단추가 없다.
  7. 로그인 안 한 문맥과 초대 안 된 계정 문맥: 학생 이름이 화면·DOM 어디에도 없고, SDK로 직접 읽기·쓰기를 시도해도 거부된다. 명단에서 뺀 계정도 거부된다.
  - 덤(싸게 되면): B를 오프라인으로 → 수정 → "연결 끊김" 표시 → 온라인 → 저장되고 A에 반영.
- 옛 브라우저 시험은 `?classic` 주소로 열도록 최소한만 고치고 `node test/e2e/full_flow.spec.mjs` 한 번으로 옛 화면이 살아 있는지 확인한다(그 밖의 옛 e2e는 돌리지 않아도 된다).
- `npm.cmd run build` 통과.

## 3. 하지 않는 것
- 옛 파일 삭제(수합·WebRTC·현황판·드라이브 연습 코드는 그대로 둔다. `app/cloud/web.gs`·`login.gs`의 커밋 안 된 변경도 건드리지 않는다).
- 엑셀 가져오기, 관계(분리·동반), 엔진 연결, 접속자 표시, 변경 이력, 칸별 충돌 창, 여러 방.
- 실제 Firebase 프로젝트 만들기·배포(교사 계정이 필요하다). 실제 구글 로그인 팝업은 이번에 자동 시험하지 못하므로 "미확인"으로 보고한다.

## 4. 보고
`docs/collab/report-impl.md`(60줄 이내): 바꾼 파일 / 실행한 명령과 끝 몇 줄(통과 수, 조건별 결과, 전달 지연 ms) / CSP 근거 출처 / 못 한 것·미확인 / 교사가 Firebase 프로젝트를 만든 뒤 해야 할 연결 작업(설정값 넣을 곳, 규칙 올리는 법).
