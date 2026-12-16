# G2A-W4-T 보고 — 튜토리얼을 두 편성 방식에 맞게 고치기

작성: 2026-12-16 · 브랜치 `feat/repair-mode` · 커밋하지 않음 · 합성 자료만 사용(가상학생001~136, 보관확인학생01~20)

## 1. 바꾼 파일

| 파일 | 내용 |
|---|---|
| `app/src/ui/tutorial/tourSteps.mjs` | 새 `repair` 트랙 12단계(추천·첫 번째), `TOUR_REPAIR_CONTRACT_IDS`(12개), 전체 자동 트랙 제목·인트로를 "전체 자동 반편성"으로, 담임 인트로에 한 문장, `? 설명 보기` S0·S1·S3·S4·S5·S9 보정 방식 설명 |
| `app/src/ui/tutorial/tourSandbox.mjs` | `createTutorialSandbox('repair')`(가상 석차 + 석차 순 기초 반편성안 + 5개 반 제출). `TUTORIAL_TRACKS` = repair·coordinator·homeroom. 전체 자동 자료에 `assignmentMode:'full'` |
| `app/src/ui/tutorial/TourOverlay.jsx` | 환영 카드: 두 방식 안내 한 문장, "반편성 담당자" 선택 → 보정 트랙. 코치·설명 보기가 **접힌 `<details>` 안의 요소를 보이는 것으로 치지 않게** 함, 대상이 화면 밖에 그대로 있으면 0.7초 뒤 다시 스크롤(4절) |
| `app/src/ui/tutorial/index.mjs` | `TOUR_REPAIR_CONTRACT_IDS` 내보내기 |
| `app/src/ui/state/demoData.mjs` | `createDemoData('repair')`·`createRepairDemoData()` — 가이드 샌드박스와 같은 자료 |
| `app/src/ui/screens/S0Home.jsx` | 연습 단추 3개: [기존 반편성안 보정 연습 (추천)](주 단추, `btn-start-repair-tour`) / [전체 자동 반편성 연습] / [담임 입력 연습], 안내 한 문장 |
| `app/src/ui/state/appStore.mjs` | 튜토리얼 함수만(3절) |
| `app/src/ui/TourHost.jsx` | **명세 4절 목록 밖**. `requestTour` 요청의 `track`으로 가이드를 연다(2줄). 이것 없이는 S0 보정 단추가 가이드 화면을 열 수 없어 고쳤다 |
| `app/test/unit/tutorial.test.mjs` | 3트랙 구조, 문구 규칙, 보정 계약 ID, 보정 샌드박스(R1~R7), 저장소 연결(S1~S3) — 49 → 65건 |
| `app/test/e2e/tutorial_repair.spec.mjs` (새) | 보정 트랙 처음부터 끝까지, 화면 17장 |

## 2. 트랙별 단계

- **repair (12단계 · 15장면)**: ① 흐름(순서 6개) → ② S1 방식 카드 `s1-mode-chooser` → ③ 기초 반편성 엑셀 `s1-import-baseplan`+`s1-class-settings` → ④ S3 수합 표 → ⑤ 무엇이 문제인가 → ⑥ 보정 기준 → ⑦ 👆[자동 보정] 클릭(planReady 제공) → ⑧ S4 요약 → ⑨ 누구를 바꿨나 → ⑩ 다시 검사 → 반별 전후 → ⑪ S5 👆🔗 학생 → 👆다른 반 학생(미리보기·"기초 배정과 달라지는 학생 수") → ⑫ S9 내보내기 → 마침
- **coordinator (10단계)**: 단계·대상 그대로. 제목 "전체 자동 반편성 가이드", 인트로 첫 문장만 바꿈
- **homeroom (6단계)**: 그대로 + 인트로 "어느 편성 방식…담임 입력은 똑같아요"
- 문구: "최적"·"가장 좋은 배정"·알고리즘 용어 없음(시험 D12). 최소 이동은 "막대 아래의 안내 문장…화면의 문장을 그대로 확인하세요", 교육적 판단은 선생님(⑩).

## 3. 바꾼 appStore 함수

- `sandboxState`: `track:'repair'`를 그대로 두고(역할은 담당자) 보정 자료로 체험 상태를 만든다.
- `requestTour`: 요청에 `track`을 넣는다. `'repair'|'coordinator'|'homeroom'`은 그대로, [▶ 가이드](`'tutorial'`)는 새 도우미 `tutorialTrackOf`가 고른다(담임 → 담임, 지금 방식이 보정 → repair, 전체 자동 → coordinator, 프로젝트·선택 없음 → 추천인 repair). 처리기가 없을 때의 내장 동작도 같은 `track`을 쓴다.
- `tutorialEnsure`(planReady → 방식에 따라 보정·편성)는 W3 것을 그대로 썼다.

## 4. 샌드박스 자료와 보정 결과

- 136명(남 67·여 69), 석차 1~136 한 번씩, 석차 순으로 반을 오가며 나눈 기초 반 5개(27·27·27·27·28명), 정원 = 기초 인원 ± 2, `makeBaseAssignment`로 만들고 `validateProject` 오류 0건. 반 이름 1반~5반.
- 드러나는 문제: 필수 분리 2쌍(같은 반), 필수 동반 1쌍(다른 반), 되도록 떨어뜨리기 1쌍(같은 반). 지켜진 관계 3건. 관계 충돌 0건. 진단: 필수 3 · 권장 1 · 지도 부담 2.
- `runRepair`: HiGHS 없이와 함께 모두 **REPAIRED, 7명 이동**(필수 5 + 추가 2), 필수 위반 0, 검증 3항목 통과. 브라우저(HiGHS 사용): "가장 적은 이동(5명)임이 계산으로 확인되었습니다". 지도 부담 1건은 한도 때문에 남음(남은 문제로 보임).
- 브라우저 결함 2건(코치 쪽에서 고침): ① Chrome은 접힌 `<details>` 안 요소에도 크기를 돌려줘 코치가 안 보이는 칸을 짚고 멈췄다. ② 화면이 바뀌면 `App.jsx`가 맨 위로 스크롤해 코치의 스크롤이 지워졌다(1440×900에서는 대상이 처음부터 보여 드러나지 않았다).

## 5. 검증 (작업 폴더 `app`)

- `node --test test/unit/tutorial.test.mjs` → `tests 65 · pass 65 · fail 0`
- `node --test "test/unit/*.test.mjs"` → `tests 355 · pass 355 · fail 0` (종료 코드 0, repair_store 포함)
- `npm.cmd run build -- --outDir test/e2e/.out/dist-tour --emptyOutDir` 후 `node test/e2e/tutorial_repair.spec.mjs` → `시나리오 7/7 통과 · 화면 17장 · 외부 요청 0 · 콘솔 오류 0 · 예외 0`. 실습 단계는 실제 요소 클릭, 종료 뒤 실제 작업(보정 방식 20명) 명단·학급 표 그대로, 계약 12개 모두 보임, 1280×720 가로 넘침 없음. 화면: `app/test/e2e/.out/tour-repair/01.png`~`17.png`(목록 `shots.json`)
- `npm.cmd run build` → `✓ built` (기존 500kB 청크 경고만)
- Impeccable: PRODUCT.md 없음 → 기존 화면 체계를 기준으로 좁게 점검. `detect --json`(S0Home.jsx, TourOverlay.jsx) → `[]`. 새 색·글꼴·그림 없음.

## 6. 남은 문제·통합 담당자에게

1. **`full_flow.spec.mjs`(다른 워커 담당)에 영향**: 환영 카드는 선택지 2개 그대로(담당자/담임)라 221·236행은 통과할 것으로 본다. 다만 담당자 선택이 이제 **보정 트랙**을 연다. 전체 자동 연습은 S0 단추로만 연다. 기존 E2E 전체는 이번에 돌리지 않았다(다른 워커가 고치는 중).
2. **data-tour 제안(화면 담당)**: ⓐ S1 보정 방식에서 기초 배정안이 이미 있으면 `s1-import-baseplan`이 접힌 `<details>` 안에 있다 → 펼친 패널(`section[aria-labelledby="s1-base"]`)에 `s1-base-panel`을 붙이면 ③ 단계가 그 패널을 짚을 수 있다(지금은 학급 표 `s1-class-settings`를 함께 짚는다). ⓑ S5 `.compare-line`에 `s5-base-compare`, ⓒ S9 "기초 배정안 대비: K명 유지·M명 변경" 줄에 `s9-base-summary`를 붙이면 설명 보기가 따로 짚을 수 있다.
3. `TourHost.jsx`는 명세 범위 밖이지만 고쳤다(1절). 되돌리면 S0 보정 단추가 가이드를 열지 못한다.
4. 작업 중 19:47~19:50 사이에 다른 에이전트가 저장소 전체를 `git stash` 하고 다른 브랜치로 갔다가 되돌렸다(reflog). 그동안 내 파일도 잠시 사라졌다가 돌아왔고, 되돌아온 뒤 모든 시험을 다시 돌렸다. 같은 폴더를 쓰는 워커가 `git stash`·`checkout`을 하지 않도록 알려 주기 바란다.
