# 반편성 공용 화면 개선 W1

## 설계 기준

교무실 PC에서 반별 수치를 대조하고 학생을 연달아 검토하는 작업용 화면이다. 지정된 토스 디자인과 첫 화면의 역할 선택 카드 구성을 기준으로 삼았다. 밝은 회색 바탕과 흰 작업 영역, 파란 주 동작, 숫자 고정 폭, 선택 위치를 따라 움직이는 표시를 사용한다. 제품과 화면 방향은 지정 명세에서 가져왔으며 별도 디자인 문서나 인터뷰를 추가하지 않았다.

## W2에서 쓰는 common.jsx 새 부품

- `<SlidingSeg options={[{value, label, disabled?, title?, ...buttonProps}]} value={선택값} onChange={값 => ...} aria-label="그룹 이름" class="row-end" />`는 role="group"과 aria-pressed를 사용한다. 옵션의 label은 JSX도 된다. 추가 속성은 바깥 요소로 가며 각 옵션의 data-tour 등은 버튼으로 간다.
- `<SlidingTabs options={같은형식} value={선택값} onChange={값 => ...} aria-label="편성안 고르기" />`는 role="tablist", role="tab", aria-selected를 사용한다. 두 부품 모두 좌우 화살표와 Home, End로 이동한다.
- `<RollingNumber value={숫자또는문자열} />`에 표시할 값을 넣고 단위는 뒤에 붙인다. 소수 자릿수는 문자열로 넘길 수 있다.
- `<SyncCloudBadge status="synced" label="실시간" time={시각문자열} />`의 status는 synced, syncing, offline, idle 중 하나다. time은 선택 사항이며 data-testid도 전달할 수 있다.
- `<ActionButton class="btn btn--primary" loading={진행중} done={성공} disabled={조건} onClick={실행}>기존 버튼명</ActionButton>`에서 loading은 버튼을 잠근다. done은 실제 성공 때만 켠다. class 생략 시 btn이다.
- `<UndoToast key={작업별고유값} message="변경 내용을 적용했습니다" durationMs={5000} onUndo={복원} onClose={닫기} />`는 조건부로 표시한다. 시간이 끝나거나 닫으면 onClose, 되돌리면 onUndo 후 onClose가 실행된다. 같은 내용의 새 작업도 key를 바꾼다.
- `<UnsavedSaveBar message="저장하지 않은 입력 2건" primaryLabel="제출 준비로 이동" onPrimary={이동} secondaryLabel="임시 저장으로 이동" onSecondary={이동} saved={false} />`도 조건부 표시한다. saved일 때 완료 문구를 전달하고 부모가 잠시 뒤 제거한다. 버튼 대신 children을 넣어도 된다.

- `<Icon name="check" size={20} class="..." />`는 옆 글자와 함께 쓰는 장식용 인라인 SVG다. check, close, copy, upload, down, info, ok, blocked, worse, idle, synced, syncing, offline을 지원한다.
- 기존 `Dropzone`에는 선택 속성 `disabled`를 더했다. 잠근 상태에서 파일을 떨어뜨려도 읽지 않는다. 안의 FileButton에도 같은 disabled를 준다. SecretField는 최소 길이가 2 이상일 때만 길이 미터를 그린다. 기존 파일을 열 때처럼 1글자만 요구하는 칸에서 암호가 맞다는 오해를 피하기 위해서다.
- 기존 common.jsx 내보내기 17개를 유지했다. MetricsTable.jsx의 `ComparisonRail({ rows, className, acad, unit, title })`도 공유한다. rows는 검증기의 perClass, className은 반 이름 조회 함수, acad는 성적 사용 여부, unit은 성적 단위, title은 선택 제목이다.

## 수정 범위

- app/src/ui/styles 아래 tokens.css, base.css, components.css, liveboard.css
- app/src/ui/tutorial 아래 tutorial.css
- app/src/ui/components 아래 common.jsx, HeaderNav.jsx, GradeSlider.jsx, GradeBarChart.jsx, MetricsTable.jsx, DeviationCard.jsx, ModeChooser.jsx, PreviewPanel.jsx, RepairDashboard.jsx, LiveSharePanel.jsx, LiveBoardView.jsx, BasePlanImport.jsx, BaseDiagnosis.jsx, RepairCriteriaPanel.jsx, StatusBanner.jsx
- 이 보고서를 포함해 소스 20개와 보고서 1개다. 앱 화면 파일, 상태, 계산, 전송, 튜토리얼 동작, 테스트는 수정하지 않았다. 커밋과 푸시도 하지 않았다.

## 적용한 동작

| LucianLabs 번호 | 구현 |
| --- | --- |
| 017 | 각 행의 실제 높이에 맞춘 7단계 말풍선, 방향과 속도에 따른 기울기, 0에서부터 채워지는 선. 미검토는 점선으로 구별 |
| 032 · 036 | 파일을 놓을 때 움직이는 점선과 안내, 암호 최소 길이 미터와 확인 표시 |
| 039 · 042 | 크기와 위치를 재는 탭과 선택 버튼, 6단계 진행선과 이전 단계 체크. 좁은 화면은 현재 단계가 보이도록 가로 이동 |
| 095 · 098 | 인원수는 가장 큰 반에 맞추고 비율은 모두 같은 길이로 표시. 마우스와 키보드로 요약 확인, 클릭 시 명단 표시. 보정 결과와 현황판은 달라진 숫자만 전환 |
| 175 | 보정 요약은 기초 배정, 반별 지표는 지금 배정의 최솟값부터 최댓값까지를 각 항목에 맞게 표시. 같은 값은 한 점에 모으고 반 이름을 함께 안내 |
| 250 · 470 | 저장 바와 마우스·키보드 초점에서 시간이 멈추는 되돌리기 알림. 실제 저장·복원 연결은 W2 화면 담당 |
| 355 · 438 · 008 | 구름으로 공유 상태 표시, 실행 중 버튼 잠금과 성공 체크, 복사 결과 아이콘 |
| 015 · 044 | 편성 방식 선택 원과 추천 표시, 남은 차이 설명과 접이식 패널 전환 |

미리보기 판정과 상태 배너에도 글자와 함께 아이콘을 표시한다. 움직임 줄이기 설정에선 전환과 반복 동작을 끈다. 시스템 글꼴과 직접 그린 SVG만 사용했다.

## 실행 결과

작업 위치는 `C:\Users\JWK\projects\class-assignment\app`이다.

- **통과** — `npm.cmd test` 실행 결과 366개 중 366개 통과, 실패·취소·건너뜀 0개, 30.02초. I3, J1, J2, J3, J3b, J4가 모두 통과했다. 공통 색상 조합의 4.5 대 1 대비 기준을 포함한다.
- **통과** — `npm.cmd run build` 실행 결과 Vite 8.4.4가 모듈 74개를 처리하고 361ms에 완료했다. 종료 코드 0, 오류 0건. HiGHS의 브라우저 호환 처리, 같은 계산 모듈을 두 방식으로 불러오는 점, 압축 전 주 스크립트 540.87kB에 대한 안내와 경고가 남아 있다.
- **통과** — 실제 빌드 파일을 Chrome에서 열어 환영 창 닫기, 처음 화면에서 담당자 진입, 보정과 전체 자동 전환, 작업 파일 창 열기와 닫기를 확인했다. 1280·1920px에서 머리 줄 높이 64px, 390px에서 여러 줄로 표시되며 페이지 자체 가로 넘침이 없었다. 이 경로의 외부 요청 및 화면 오류는 각각 0건이다.
- **통과** — 별도 파일을 남기지 않고 가상 자료로 공용 부품을 Chrome에 띄워 확인했다. 등급 행 클릭·끌기·방향키·Home·End·0, 막대 요약과 명단, 비교 레일 초점, 펼침, 비활성 탭을 건너뛰는 방향키, 암호 길이, 드롭 안내와 파일 받기, 완료 체크, 되돌리기 일시정지·실행·자동 닫기, 움직임 줄이기를 확인했다. 숫자 123.45가 323.45로 바뀔 때 한 자리만 움직이고 글자는 한 줄로 읽혔다. 공유 중 상태를 가정한 1280·1366·1440·1536·1620·1920px에서 여섯 단계가 잘리지 않았다.
- **통과** — `git diff --check -- src/ui` 종료 코드 0.
- **미확인** — W2 화면 통합 후 전체 사용자 흐름 4종, 실제 저장소와의 실시간 공유 및 화면 낭독기 실기 확인은 이번 공용 부품 검수에 포함하지 않았다. 실제 학생 정보나 외부 저장소를 사용하지 않았다.
