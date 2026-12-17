# 공동 편집 표 최소 구현 — 결과 (2026-12-17, 브랜치 `feat/shared-sheet`, 커밋 전)

구현: Claude Opus 5.5 High · 총괄 재실행·정리: Claude Fable 5.2 · 독립 검수: `review-impl-astra.md`

## 바뀐 파일 (`app/` 기준)
- 새로 만듦: `firebase.json`, `firestore.rules`, `src/collab/config.mjs`·`cells.mjs`·`backend.mjs`, `src/ui/screens/SharedSheet.jsx`, `src/ui/styles/sheet.css`, 시험 `test/unit/collab_cells.test.mjs`·`collab_config.test.mjs`, `test/rules/firestore_rules.test.mjs`, `test/e2e/shared_sheet.spec.mjs`
- 고침: `src/main.jsx`(기본 화면 = 공동 편집 표, 옛 화면은 `?classic`), `index.html`(CSP), `package.json`·`package-lock.json`(`firebase`, `@firebase/rules-unit-testing`), `test/e2e/helpers.mjs`(시험 서버에서만 에뮬레이터 주소 허용), `full_flow.spec.mjs`·`flowSteps.mjs`(주소를 `/?classic`으로)
- 옛 파일 삭제 없음. `app/cloud/*`의 커밋 안 된 변경은 그대로 둠.

## 구현 요점
- 칸 저장 `updateCell` = 그 필드 하나 + `updatedBy`·`updatedAt`(서버 시각)·`updatedField`만 `updateDoc`. 잠금·판 번호·재시도·폴링·충돌 창 없음(SDK에 맡김). 로컬 디스크 캐시 끔.
- "저장됨"은 서버가 쓰기를 확인한 뒤에만. 끊기면 "연결 끊김 — 다시 연결되면 자동으로 저장합니다".
- 글자를 치고 있는 칸은 다른 선생님 수정이 와도 지워지지 않음. 다른 사람이 고친 칸은 4초 강조 + 이름표.
- 명단에서 빠진 담임의 열린 화면은 그 순간 표가 사라지고 "초대받지 않은 계정" 화면이 됨.
- 에뮬레이터 모드·`?as=` 자동 로그인·시험 도구는 주소가 localhost/127.0.0.1이고 `?emu`일 때만(단위 시험으로 고정).
- 성적 허용 범위는 0~1000(총점 입력 대비, 총괄이 넓힘).

## 자동 시험 결과 (총괄이 직접 다시 실행, 합성 자료)
에뮬레이터는 Java가 필요하다: `$env:PATH = "C:\Users\JWK\tools\jre-21\bin;" + $env:PATH` (firebase-tools 15.40.0 고정. 16은 Java 25 필요)

| 명령 | 결과 |
|---|---|
| `npm.cmd test` | 392/392 통과 |
| `npm.cmd run build` | 통과(새 화면 묶음 약 595kB, 옛 화면 묶음에는 Firebase 없음) |
| `npm.cmd run test:rules` | 14/14 통과(검수 뒤 2건 추가)(비로그인·명단 밖·미확인 이메일·위조·담임의 담당자 작업·빠진 뒤 접근 모두 거부) |
| `npm.cmd run test:sheet` | 10묶음 통과 — 조건 1~7 전부 + 끊김 뒤 재연결 저장 + 입력 중 칸 보호 |
| `node test/e2e/full_flow.spec.mjs`(옛 화면) | 13/14. 실패 1건(가이드 5단계 문구)은 12-17 21:28 커밋 `3f5f8fa`에서 문구만 바뀌고 시험이 안 따라간 것(이번 작업 전부터) |

조건별: ① 같은 주소 접속 ② A→B 반영 129ms ③ B→A 반영 128ms ④ 같은 순간 서로 다른 학생·같은 학생의 다른 칸·번갈아 20명 모두 남음 ⑤ 브라우저를 다 닫고 다시 열어도 유지 ⑥ 파일·제출·수합 단추 없음 ⑦ 비로그인·초대 안 된 계정·뺀 계정은 화면·DOM에 학생 이름 0건, SDK 직접 읽기·쓰기 `permission-denied`.

**이 결과는 한 PC 안의 분리된 브라우저 2개 + 에뮬레이터 기준이다. 실제 두 대 PC 검증은 아직 하지 않았다.** 전달 지연도 같은 PC 기준이라 실제 인터넷에서는 더 길다.

## 독립 검수(Astra, `review-impl-astra.md`) 반영 — 총괄이 직접 수정
검수 판정은 "조건 1~6 통과, 조건 7 실패(치명 1·중요 5·경미 2)"였다. 아래처럼 고치고 다시 돌려 모두 통과했다.

| 지적 | 고친 것 |
|---|---|
| ① 치명: 로그아웃 뒤 통신이 끊긴 탭에 다른 계정이 들어오면 메모리에 남은 이전 학생 표가 보임 | 로그인했던 계정이 로그아웃·교체되면 화면을 통째로 새로 연다(메모리 사본 폐기). 방 권한 확인은 `getDocFromServer`로 서버에만 묻고, 학생 명단은 서버가 한 번 답한 뒤에만 그린다. 회귀 시험 추가(조건 7 묶음) |
| ② 중요: 방이 비어 있을 때 외부인이 먼저 "시작하기"를 누르면 담당자가 됨 | 규칙은 그대로(결정 사항). **공개 사이트에 올리기 전에 담당자가 이 PC의 로컬 주소에서 먼저 방을 만든다**(순서로 막음). 시작 화면에 "담당 선생님만" 안내 |
| ③ 중요: 내가 글자를 치는 중 다른 선생님이 그 학생의 반을 바꾸면 초점이 풀리고 반쯤 쓴 값이 저장됨 | 입력 중에는 줄 순서를 그대로 두고 입력이 끝나면 다시 정렬. 회귀 시험 추가 |
| ④ 중요: 저장 실패 안내와 "저장됨"이 함께 뜸 | 표시 우선순위를 연결 끊김 > 저장 중 > 저장 실패 > 저장됨으로. 지워진 행을 고쳤을 때 안내 문구 추가 |
| ⑤ 중요: 오프라인에서 고친 뒤 창을 닫으면 경고 없이 사라짐 | 미전송 수정이 있으면 창 닫기 때 브라우저가 묻고, 로그아웃 때 확인 창 |
| ⑥ 중요: 담임이 예전 행 전체를 다시 보내면 다른 선생님의 칸이 되돌아감(화면은 안 그러지만 규칙이 허용) | 규칙에서 "한 번에 한 칸만"(바뀐 칸 = `updatedField` 하나 + 수정 기록) 강제. 규칙 시험 추가 |
| ⑦ 경미: 시험이 열린 화면의 차단을 필수로 보지 않음 | 필수 확인으로 바꿈 |
| ⑧ 경미: 방 문서 없이 명단만 남은 방 | 구성원 판정에 `main` + 방 문서 존재 확인. 규칙 시험 추가 |

남긴 것(승인된 동작): 같은 칸을 두 사람이 고치면 서버에 나중에 도착한 값이 남는다. 입력 중인(아직 Enter를 안 누른) 글자는 "저장됨" 표시와 무관하다.

수정 뒤 총괄 재실행: 단위 392/392, 규칙 14/14, 두 브라우저 시험 10묶음(조건 1~7 포함) 통과.

## 실제 Firebase 연결 (2026-12-17 밤, 총괄이 firebase-tools 15.40.0으로 직접)
| 한 일 | 결과 |
|---|---|
| 프로젝트 | `class-assign-18e0ae`(이름 Class-Assignment, 무료 요금제). 같은 이름의 `class-assignment-247fe`는 콘솔에서 따로 생긴 빈 프로젝트로 쓰지 않음(지우지 않고 둠) |
| 웹 앱·설정 | 웹 앱 `class-assignment-web` 생성, `app/src/collab/config.mjs`에 apiKey·authDomain·projectId·appId 넣음(비밀값 아님) |
| 저장소 | Firestore `(default)`, **서울 `asia-northeast3`**, Standard, 네이티브 모드 (`firebase.json`에 위치 고정) |
| 보안 규칙 | `app/firestore.rules` 배포(`deploy --only firestore:rules`) |
| 로그인 | Google 로그인 켬(`deploy --only auth`, 설정 파일은 저장소 밖 임시 폴더 — 지원 이메일을 저장소에 넣지 않으려고). 승인된 도메인에 `dallalan2277-lab.github.io`·`localhost` 추가 |
| CSP | `frame-src`를 `https://class-assign-18e0ae.firebaseapp.com` 하나로 좁힘 |

연결 뒤 확인(총괄이 직접):
- 로그인 없는 외부 요청(REST, 공개 apiKey만 사용): `rooms/main`·`students`·`members` 읽기, `rooms` 목록, `rooms/main` 쓰기 모두 **403**.
- 이 PC `http://localhost:4173/`(운영 설정으로 빌드)에서 "구글 계정으로 로그인"을 누르면 구글 로그인 창(`accounts.google.com`, "class-assign-18e0ae.firebaseapp.com(으)로 이동")이 열리고 CSP 위반 0건. 콘솔 경고 1건(`Cross-Origin-Opener-Policy … window.closed`)은 Firebase 팝업 방식의 알려진 경고로 동작과 무관.
- 자동 시험 재실행: 단위 392/392, 규칙 14/14, 두 브라우저 시험 10묶음 통과. "?emu 없이 열면" 시험은 이제 운영 로그인 화면을 확인하고, 그 화면의 외부 요청은 시험에서 모두 끊는다(자동 시험이 실제 저장소에 닿지 않음).

## 미확인
- (확인됨 12-17) 교사가 이 PC 로컬 주소에서 실제 구글 계정으로 로그인해 방을 만듦 — 저장소에 `rooms/main` 문서가 있고 담당자가 교사 계정임을 관리 도구로 확인(학생·구성원 0건). 공개 전에 만들어 외부인이 먼저 누를 틈을 없앰.
- 공개 사이트(github.io)에서의 로그인, 학교 망 접속, **실제 두 대 PC로 조건 1~7**.
- 교육청·학교 구글 계정으로 외부 앱 로그인이 되는지(막혀 있으면 개인 구글 계정 사용).

## 남은 순서
1. (끝) 교사의 첫 로그인·방 만들기.
2. 교사 승인 뒤 커밋·푸시(`feat/shared-sheet` → `main`) → GitHub Pages 반영.
3. PC 두 대로 조건 1~7을 직접 확인(가상 명단 136명 버튼 사용, 실제 학생 자료 금지). 결과는 자동 시험과 따로 적는다.
