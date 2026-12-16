# Gate 1 2차 독립 교차 검수 보고 — 교사 실사용 UX · 튜토리얼 · 접근성 · 최종 품질 (2라운드)

- **작성일**: 2026-12-16
- **검수자**: `g1-review-neon` (Gemini 4 Neon High)
- **검수 라운드**: **2 / 2**
- **최종 판정**: **불합격 (`passed: false`)**
  - 1라운드 지적 실질 결함 **5건(높음 4 · 중간 1) + 경미 보완 권고 4건**: **모두 수정 확인 통과**
  - 2라운드 심층 교차 점검에서 **새로운 실질 결함 1건(높음)** 라이브 재현 발견 → 수정 필요
- **검수 원칙**: 가상(합성) 자료만 사용, `app/` 소스·시험 파일은 직접 수정하지 않음, 실제 명령 실행 및 Chrome(Playwright) 프로덕션 빌드(`app/dist/`) 라이브 재현으로 모든 근거 확보.

---

## 1. 2라운드 직접 실행 검증 요약

| 항목 | 실행 명령 / 방법 | 결과 |
|---|---|---|
| 빌드 일치 확인 | `app/dist/index.html` 시각과 `app/src/` 전체 파일 수정 시각 비교 | `dist`가 모든 소스보다 최신 (`newer src count: 0`) |
| 단위 테스트 | `node --test test/unit/*.test.mjs` (`app/` 기준) | **215/215 통과** (40묶음, 실패·건너뜀 0, 44.1s) |
| 실제 Chrome E2E | `node test/e2e/full_flow.spec.mjs` (`dist/` 정적 서빙) | **14/14 시나리오 · 확인 208개 통과**, 외부 요청 0건(94/94 로컬), 콘솔 오류 0건, 예외 0건 (2m 3s) |
| 1라운드 결함 5건 + 경미 4건 재검증 | 소스 전수 점검 + `g1_fix_neon.test.mjs`(21개) + E2E `FN`(35개) + 별도 1280×720 라이브 Chrome 확인 | **9건 모두 수정 완료 확인** (아래 §2) |
| 2라운드 심층 교차 감사 | 실제 수합→어댑터→편집 미리보기(`preview.mjs`) 경로 및 전 화면 `split()`·메시지 경로 점검 + 실제 Chrome(`dist/`) 라이브 재현 | **신규 실질 결함 1건(높음) 재현** (아래 §3) |

---

## 2. 1라운드 지적 사항 수정 확인 결과 (전 항목 통과)

| 구분 | 1라운드 지적 내용 | 2라운드 확인 근거 | 판정 |
|---|---|---|---|
| **R1 결함 1 [높음]** | 담임 임시 저장·제출 암호화 중 바꾼 등급·관계 덮어쓰기 유실 | `appStore.mjs:495-502, 568-610` (`busy` 중 입력 차단 + 완료 시 `unchanged` 비교 안전망·제출 버전 올림·선택 학생 유지), `S2Homeroom.jsx:144, 200, 229-235` UI 잠금 확인. 단위 6개 + Chrome E2E `FN` 임시 저장/제출 양쪽 통과. | **통과** |
| **R1 결함 2 [높음]** | S1 설정 오류·S3 사전 점검·S9 위반 목록에 JSON·내부 키·학급 ID·`클리크` 노출 | `teacherText.mjs` 신설 및 `S1Setup.jsx`, `StatusBanner.jsx`, `S9Finalize.jsx`, `preflight.mjs`, `validator.mjs`, `schema.mjs`, `webrtc.mjs`, `broadcast.mjs`, `crypto_pack.mjs`, `roster.mjs` 순화 확인. 단위 + Chrome E2E `FN`/`HX` 통과. | **통과** |
| **R1 결함 3 [높음]** | S3 '겹쳐 들어온 관계 확인'(`STRENGTH_MISMATCH`) 학생 이름 깨짐 | `schema.mjs:94-96` `splitMemberKey` 추가 및 `S3Collect.jsx:156` 적용 확인. 단위 + Chrome E2E `FN` 통과. | **통과** |
| **R1 결함 4 [높음]** | S9 게시용/교사용 포함 열 안내가 실제 내려받는 파일과 모순 | `S9Finalize.jsx:29, 34` 문구가 실제 CSV/XLSX 머리글(`새 반,새 번호,이름` / `새 반,새 번호,이름,성별,이전 반,이전 번호`)과 일치함을 단위 + Chrome E2E `FN`으로 확인. | **통과** |
| **R1 결함 5 [중간]** | 담임 가이드 5단계 검색 결과 클릭이 `.tdim` 막에 차단 | `S2Homeroom.jsx:58-86`에서 `data-tour="s2-relation-search"`를 검색 칸+찾은 학생+고른 학생+메모+`[관계 등록]` 묶음으로 확장 확인. Chrome E2E `FN` 통과. | **통과** |
| **R1 경미 1~4** | ① 1280×720 코치 바 옆자리 배치·접기 ② 담당자 10단계 비활성 버튼 안내 ③ 슬라이더 스크린 리더 중복 낭독 ④ 성적표 재업로드 시 과목 초기화 | ① `tourLogic.mjs` `coachBarDock`(`is-left`) + `[설명 접기]`(309px→157px) 1280×720 실측 `overlap: false` 확인 ② `tourSteps.mjs:242` 확인 ③ `GradeSlider.jsx:60` `bare` + `common.jsx:31` 확인 ④ `S1Setup.jsx:151` `setSubjects(null)` 확인. | **통과** |

---

## 3. 2라운드 신규 발견 실질 결함 (1건 — 수정 필요)

### 신규 결함 1 [높음] — S5 수동 편집기 미리보기에서 권장 분리·권장 동반 관계가 깨질 때 내부 학생 ID 노출 · 두 번째 학생 이름 누락 · 동반 권장이 "분리 권장"으로 정반대 오표시
- **위치**: `app/src/core/editor/preview.mjs:51-63, 93-98` ↔ `app/src/core/adapter/toEngineInstance.mjs:96`
- **실제 Chrome 프로덕션 빌드(`dist/`) 라이브 재현 결과**:
  1. 담당자 흐름(가이드 샌드박스 또는 일반 수합→자동 편성)으로 S5 직접 고치기 화면에 진입.
  2. **권장 동반(`prefer_together`)**으로 묶여 같은 새 5반에 있던 `가상학생089`와 `가상학생101` 중 `가상학생089`를 다른 반(`가상학생006`)과 맞교환 미리보기하자, 화면 경고 배너에 다음 문장이 출력됨:
     > `적용은 할 수 있지만 확인해 주세요`
     > **`TUT-S089+TUT-S101·가상학생089의 분리 권장이 깨집니다.`**
  3. **권장 분리(`prefer_separate`)**로 서로 다른 반에 있던 `가상학생036`과 `가상학생043`을 같은 반이 되도록 맞교환 미리보기하자 다음 문장이 출력됨:
     > **`TUT-S036+TUT-S043·가상학생036의 분리 권장이 깨집니다.`**
  4. `createDemoData` 기반 Node 직접 호출에서도 동일 재현:
     - `PREFER_TOGETHER` (`prefer_together|demo-0116+demo-0130`) 깨짐 → `{ code: 'PREFER_SEPARATE_BROKEN', studentIds: ['demo-0116+demo-0130', 'demo-0116'], text: 'demo-0116+demo-0130·송도담의 분리 권장이 깨집니다.' }`
     - `PREFER_SEPARATE` (`prefer_separate|demo-0068+demo-0112`) 깨짐 → `{ code: 'PREFER_SEPARATE_BROKEN', studentIds: ['demo-0068+demo-0112', 'demo-0068'], text: 'demo-0068+demo-0112·조노을의 분리 권장이 깨집니다.' }`
- **근본 원인**:
  - `toEngineInstance.mjs:96`은 모든 관계의 `relationId`에 `r.relationKey`를 넣으며, `relationKey`는 `schema.mjs:99`에 따라 `${relationType}|${memberKey(studentIds)}` 형태라 **반드시 `|` 구분자를 포함**함(예: `prefer_together|TUT-S089+TUT-S101`).
  - 그런데 `preview.mjs:59`가 이를 다시 `|`로 연결한 문자열 키(`${r.relationId}|${r.members[i]}|${r.members[j]}|${r.type}`)를 `Set`에 넣고, `preview.mjs:96`에서 `const [, x, y, type] = k.split('|')`로 분리함.
  - `relationId` 안의 `|` 때문에 배열 인덱스가 한 칸씩 밀려 `x`에 `TUT-S089+TUT-S101`(내부 ID 묶음), `y`에 `TUT-S089`(첫 학생 ID), `type`에 `TUT-S101`(두 번째 학생 ID)이 들어감.
  - 그 결과:
    1. **내부 학생 ID 노출**: `N.student(x)` 조회가 실패해 원시 내부 ID 문자열(`TUT-S089+TUT-S101`, 실사용 시 `stu-xxxx+stu-yyyy`)이 그대로 화면에 출력됨.
    2. **두 번째 학생 이름 누락**: 두 번째 학생 이름 대신 첫 번째 학생 이름만 표시됨.
    3. **정반대 관계 유형 오안내**: `type === 'PREFER_TOGETHER'` 비교가 **항상 거짓**이 되어, 동반 배정 권장이 깨졌는데도 경고 코드 `PREFER_SEPARATE_BROKEN`과 문구 **`"분리 권장이 깨집니다"`**가 표시됨.
  - 기존 단위 시험(`engine_editor_explain.test.mjs:52-53, 508`)은 `|`가 없는 가상 `relationId`(`'R4'`, `'R5'`, `'PT1'`)만 써서 이 결함을 놓침.
- **수정 기준**:
  1. `app/src/core/editor/preview.mjs`의 `preferPairs`가 문자열을 `|`로 재파싱하지 않고 `Map`(키 → `{ x, y, type }`, 키 생성도 충돌 없는 방식 또는 `JSON.stringify([r.relationId, r.members[i], r.members[j], r.type])`)을 반환하도록 수정.
  2. `toEngineInstance`가 만드는 실제 `relationKey`(`prefer_together|id1+id2`, `prefer_separate|id1+id2`, `mutual_negative|id1+id2`)를 거친 상태에서 `previewOp`과 S5 화면 미리보기가 ① 두 학생의 실제 이름을 모두 표시하고, ② 내부 ID·`+`·`|`를 노출하지 않으며, ③ `PREFER_TOGETHER_BROKEN`("동반 배정 권장이 깨집니다.")과 `PREFER_SEPARATE_BROKEN`("분리 권장이 깨집니다.")을 정확히 구분하는 단위·E2E 회귀 시험 추가.

---

## 4. 미검증 항목 (현장 시험 필요)
- 실제 학교 교내망(와이파이·업무망)에서 교사 노트북 여러 대 간 WebRTC 수동 문자열 연결 시험은 단일 PC 환경 특성상 미검증이며, S6 화면에 임시 대안 배너가 정직하게 유지되고 있음을 재확인함.
