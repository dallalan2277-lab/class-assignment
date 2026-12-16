# 워커 결과 보고 — g0-engine (Gate 0 Stage 1)

- 담당: 합성 명단 · 독립 검증기 · 브라우저 최적화 엔진 벤치마크
- 명세: `docs/specs/gate0-w1-engine.md`
- 주요 산출물: `docs/gate0/02_engine_benchmark.md`
- 상태: **완료 (done)**

## 1. 만든 파일 (담당 경로 밖은 수정하지 않음)
- `poc/synthetic/generator.mjs`, `validator.mjs`, `validator.test.mjs`
- `poc/engine/package.json` (+ `package-lock.json`, `node_modules/` — `npm.cmd install`로 highs 1.16.0 설치)
- `poc/engine/model.mjs`, `preflight.mjs` (엔진 공통 모델·사전 점검, 명세 목록의 "..."에 해당하는 보조 파일)
- `poc/engine/baseline_zigzag.mjs`, `solver_highs.mjs`, `solver_lns.mjs`, `highs_worker.mjs`, `benchmark.mjs`
- `poc/engine/benchmark_results.json`, `benchmark_results.md` (실측 결과)
- `docs/gate0/02_engine_benchmark.md`, `docs/reports/g0-engine.md`

## 2. 실행으로 확인한 것 (증거)
| 명령 | 결과 |
|---|---|
| `node poc/synthetic/validator.test.mjs` | 시험 14개 모두 통과 (pass 14 / fail 0) |
| `node poc/engine/benchmark.mjs` (전체 모드) | 종료 코드 0, 548.2초, **검사 422/422 통과**, 품질 관찰 0건(경계·함정 시나리오 대상. 본 시나리오 HiGHS 단독 300명 안의 극단 몰림은 02 문서 4-2 표에 기록), `benchmark_results.json` 저장 |
| 수정 후 `node --check poc/engine/benchmark.mjs` | 문법 정상 (전체 실행 뒤 `--md-only`와 표 제목만 추가) |
| 별도 확인(스크래치 스크립트): 12명/3반 축소 가상 사례 HiGHS | `OPTIMAL`(간격 0, 0.36초), 검증기 통과·점수 일치. 벤치마크 본 실행에서는 OPTIMAL이 나온 적 없음 |
| `node poc/engine/benchmark.mjs --md-only` | JSON에서 표 다시 만들기 성공 |

- 모든 유효 편성안이 독립 검증기를 통과했고, 엔진 목적값 = 검증기 점수(전부 일치).
- 명세 불가능 사례 (a)~(d)와 추가 (c-2): 모든 엔진이 사전 점검으로 INFEASIBLE + 정확한 원인 코드(1ms 미만).
- 추가 (e) 솔버만 증명 가능한 불가능: HiGHS INFEASIBLE(원인 관계 10개, 약 60ms), JS 엔진은 UNKNOWN(거짓 INFEASIBLE 없음).
- 미검토 등급: 모든 엔진 NOT_READY. 시간 부족: UNKNOWN(INFEASIBLE과 구분).
- P-N 함정 배정: 순합 범위 0이지만 검증기가 극단 몰림·`NET_SUM_MASKS_IMBALANCE`로 검출. 엔진 결과엔 몰림 없음.
- 비동형 후보: JS 5안, 후보 간 최소 이동 인원 136명/5반 91명, 300명 234명.

## 3. 핵심 결과
- 300명/10반: JS 담금질 첫 유효안 9.3ms, 5초 1안 점수 54.07(중앙값), 서로 다른 5안 약 13초(1안 5초 + 4×2초). HiGHS 단독 5초는 245.96으로 품질 낮음(극단 몰림 발생).
- 136명/5반: JS 37.93, 지그재그+교환 38.21, HiGHS 41.72. 지그재그만(교환 전)은 221.33으로 크게 쏠림.
- HiGHS wasm 번들 gzip 1.33MB(전체 1.39MB), 단일 스레드라 COOP/COEP 불필요 → GitHub Pages 가능.
- 워커 스레드 실행 중 메인 스레드 최대 지연 25.4ms(화면 멈춤 없음).
- **추천: 브라우저 Web Worker 안의 혼합 구조** — JS 담금질(주력) + 사전 점검(즉시 진단) + HiGHS(숨은 불가능 증명·하한) + 독립 검증기.

## 4. 남은 문제·한계
1. 실제 브라우저 실측 없음(Node + 같은 wasm으로 측정). 브라우저 시제품에서 재측정 필요.
2. CP-SAT: 이 PC에 `ortools` 미설치 → 속도 측정 안 함. 구조 비교만(설치형이라 "설치 없는 브라우저 실행" 조건 불충족).
3. HiGHS는 실제 규모에서 OPTIMAL 증명 못 함(간격 0.2~0.9). 대규모 숨은 불가능을 시간 안에 증명할지는 소규모 (e)로만 확인.
4. 가중치·성적 유효 기준(3과목)·다양성 d=3·성비 필수 여부는 임시값 → 교사 확인 필요(02 문서 10절).
5. `BENCH_QUICK=1`도 같은 결과 파일을 덮어쓰므로, 재실행 전 결과를 복사해 둘 것. 시간 제한형 엔진이라 재실행 시 점수·시간은 조금씩 달라짐.
6. 이 폴더는 git 저장소가 아니며, 커밋·푸시는 하지 않았습니다.
