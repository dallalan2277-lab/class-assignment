# Gate 2A W1 보정 엔진 결과

## 바꾼 파일
- app/src/core/engine/repair/ 아래 index.mjs, model.mjs, search.mjs, highs.mjs를 추가했다. 기존 엔진 파일과 내보내기는 그대로 뒀다.
- app/src/core/validator/repairCheck.mjs를 추가하고 app/src/worker/engine.worker.mjs에 RUN_REPAIR를 연결했다.
- app/test/fixtures/repairScenarios.mjs, app/test/unit/repair_engine.test.mjs, app/test/bench/repair_bench.mjs와 docs/gate2a/01_repair_engine.md, 이 보고서를 추가했다.

## 검증 결과
app 폴더에서 합성 자료로 실행했다. 아래 명령 모두 종료 코드 0이다. 기존 시험은 수정하지 않았다.

```text
node --test test/unit/repair_engine.test.mjs
tests 17
pass 17
fail 0
duration_ms 500.3869

node --test "test/unit/*.test.mjs"
tests 233
suites 41
pass 233
fail 0
duration_ms 21073.2271

npm.cmd run build
dist/assets/xlsx-DehKtx2B.js 488.34 kB
✓ built in 300ms

node test/bench/repair_bench.mjs
마지막 행 300명 10반, 초기 위반 5건, JS 53ms, 기본 1042ms, REPAIRED
필수 5명, 최종 7명, 최소 증명 및 검증 통과, 최대 평균 석차 변화 0.0667
```

8~9명 가상 학년 40개의 전수 계산과 JS 단독·HiGHS 사용 결과가 일치했다. 기존 216건과 보정 17건이 모두 통과했다. 136명·300명 실측 6건은 모두 필수 조건 및 기준을 지켰다. 전체 표는 docs/gate2a/01_repair_engine.md에 있다.

## 설계 해석 및 남은 문제
- 기초 평균이 있는데 해당 반의 유효 성적이 전부 사라지면 기준을 확인할 수 없어 허용하지 않는다. 원래 유효 성적이 없는 반은 평균 비교에서 제외했다.
- JS가 모든 경우를 조사한 때에도 불가능을 판정할 수 있다. 큰 자료의 추가 교환은 단순 이동·맞교환·세 반 순환 범위에서 탐색한다. 더 긴 추가 교환과 시간 제한으로 놓친 개선은 남을 수 있다. 최소 증명은 1단계 이동 수에 한정된다.
- 화면 연결 시 whatIf.change.academicTolerance의 null은 가정에서만 평균 제한 해제다. 저장 설정의 null은 자동 계산이다. 그대로 저장하면 해제가 되지 않으므로 화면에서 이 경우를 따로 처리해야 한다. 인원 허용 폭을 늘리는 가정에서도 별도로 설정된 필수 정원을 유지한다.
- Worker는 단계 사이에 취소를 처리한다. 실제 창을 띄우는 시험은 실행하지 않았다. 커밋·푸시는 하지 않았다.
