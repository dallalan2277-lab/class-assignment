# 1-A 자료·계산 층 결과 (Opus 5.5 high 구현, 총괄이 보고서 대필·검수)

## 바꾼 파일
- `app/firestore.rules`: 기초 반(선택 필드, 담임은 못 바꿈), 담당자의 `import` 반영, 방 `settings` 모양 검사, `relations` 만들기·지우기(수정 없음).
- `app/src/collab/backend.mjs`: 설계 3.4 함수 추가(기존 함수 그대로). `cells.mjs`: `BASE_FIELD`, `RELATION_TYPES`, `relationProblem`, `demoSheet`.
- 새 파일: `toInstance.mjs`, `analysis.mjs`, `autoAssign.mjs`. 시험: 규칙 +9건, `collab_instance`(11)·`collab_analysis`(10)·`collab_auto`(10).

## 검증 결과 (총괄 재실행)
- `npm.cmd test` 444/444, `npm.cmd run test:rules` 23/23, `npm.cmd run test:sheet` 10묶음 통과, 빌드 통과.
- 실측(워커 보고): 300명·10반·관계 60건 분석 1회 약 1.1ms. 136명 전체 자동 2.5초 안. 12명 보정은 2명 맞교환, 최소임 증명.

## 계약에 더한 것 / 다르게 한 것
- `buildInstance`·`analyzeSheet` 결과에 `skipped`(지워진 학생이 든 관계 처리), `runAuto`에 `signal`·`seed`, `summary.baseMovedCount`, 실패 때 `diagnosis.lines`.
- 문제 문장은 `teacherText`의 `violationText`·`preferBrokenText`를 쓴다(`explainViolation`은 미리 보기용 문장이라). `plan.compare`는 기초 반 ≠ 새 반을 직접 센다.
- 총괄 수정: 문장 속 학생 표기를 "이름(이전 1반 3번)", 반 표기를 "새 3반"으로(이전 반과 새 반이 헷갈리지 않게).

## 남은 문제
- 보정은 언제나 기초 반에서 출발한다(손으로 고친 새 반은 미리 보기의 바뀌는 학생에 나타남) — 승인된 동작으로 둔다.
- 전체 자동은 반 번호를 지금 새 반에 맞춰 다시 붙이지 않는다(다시 돌리면 대부분 바뀜) — 화면에서 "처음부터 다시 짠다"고 알린다.
- `markGradeZero`·`applyNewClasses`·`importStudents`·`deleteStudent`의 실제 브라우저 시험은 2단계에서.
