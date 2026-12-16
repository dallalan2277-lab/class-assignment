# 엔진 벤치마크 결과 (자동 생성: benchmark.mjs)

- 측정 시각: 2026-12-16T01:56:45.721Z / 총 소요 548.2초
- 환경: Node v26.13.0, win32 10.0.26300 x64, CPU Intel(R) Core(TM) 5 120U (12논리코어), 메모리 15.7GB, highs 1.16.0(단일 스레드 wasm)
- 설정: 1안 시간 제한 5초, 후보 목표 5안(추가 후보당 JS 2초 / HiGHS 3초), 시드 1,2,3, 다양성 기준 d=3(이전 후보의 각 반에서 최소 d명은 다른 반으로)
- Node.js에서 highs.wasm(WebAssembly)으로 측정. 브라우저 실측 아님(같은 wasm이지만 브라우저 JIT·스레드 환경에 따라 다를 수 있음).
- 검사: **422/422 통과**
- 품질 관찰(합격 조건 아님, 엔진 한계 기록) 0건

## 1. 본 시나리오 (시드별 중앙값, 품질은 독립 검증기 재계산 점수: 낮을수록 균형)

| 시나리오 | 엔진 | 상태(시드별) | 최초 유효해(ms, 중앙값) | 1안 점수 중앙값 [최소~최대] | 후보 수 | 후보 간 최소 거리(명) | 전체 후보 생성(ms, 중앙값) | 검증 1회(ms, 최대) | HiGHS 간격(gap) |
|---|---|---|---:|---|---:|---:|---:|---:|---:|
| g1_136_5class | 지그재그+교환(베이스라인) | FEASIBLE/FEASIBLE/FEASIBLE | 1.7 | 38.21 [38.18~39.43] | 1 | - | 543 | 2.15 | - |
| g1_136_5class | JS 담금질(SA) | FEASIBLE/FEASIBLE/FEASIBLE | 4.0 | 37.93 [37.92~37.94] | 5 | 91 | 13001 | 1.28 | - |
| g1_136_5class | HiGHS MILP | FEASIBLE/FEASIBLE/FEASIBLE | 149.8 | 41.72 [41.10~42.09] | 5 | 85 | 17168 | 0.99 | 0.273 |
| g1_136_5class | JS 2초→HiGHS 3초 예열 | FEASIBLE | 37.3 | 37.93 [37.93~37.93] | 1 | - | 5011 | 0.48 | 0.207 |
| g1_136_6class | 지그재그+교환(베이스라인) | FEASIBLE/FEASIBLE/FEASIBLE | 1.4 | 37.86 [37.00~38.01] | 1 | - | 624 | 0.89 | - |
| g1_136_6class | JS 담금질(SA) | FEASIBLE/FEASIBLE/FEASIBLE | 2.4 | 36.31 [36.28~36.34] | 5 | 91 | 13001 | 0.59 | - |
| g1_136_6class | HiGHS MILP | FEASIBLE/FEASIBLE/FEASIBLE | 147.6 | 46.17 [44.95~54.02] | 5 | 93 | 17188 | 0.79 | 0.434 |
| g1_136_6class | JS 2초→HiGHS 3초 예열 | FEASIBLE | 33.3 | 36.34 [36.34~36.34] | 1 | - | 5015 | 0.32 | 0.280 |
| stress_300_10class | 지그재그+교환(베이스라인) | FEASIBLE/FEASIBLE/FEASIBLE | 14.0 | 60.38 [58.98~64.40] | 1 | - | 5002 | 4.92 | - |
| stress_300_10class | JS 담금질(SA) | FEASIBLE/FEASIBLE/FEASIBLE | 9.3 | 54.07 [52.34~54.64] | 5 | 234 | 13001 | 1.60 | - |
| stress_300_10class | HiGHS MILP | FEASIBLE/FEASIBLE/FEASIBLE | 926.8 | 245.96 [167.86~293.12] | 5 | 237 | 17391 | 1.32 | 0.865 |
| stress_300_10class | JS 2초→HiGHS 3초 예열 | FEASIBLE | 155.1 | 54.88 [54.88~54.88] | 1 | - | 5044 | 0.83 | 0.399 |

※ 최초 유효해: 지그재그=배치+수리 완료, JS=초기 구성 완료, HiGHS=첫 개선해 콜백 시각(LP 생성·파싱 포함). 1안 점수는 시간 제한까지 얻은 1안. HiGHS 간격 = (해 - 하한)/해.

### 1-1. 최선 후보의 균형 지표 (시드 1, 엔진별 후보 중 검증기 점수가 가장 낮은 안)

| 시나리오 | 엔진 | 점수 | 인원 범위 | 남 범위 | 양/음 학생 수 범위 | P/N 범위 | (참고) 순합 범위 | +3/-3 초과 | 성적 평균 범위(점) | 상/중/하 범위 | 누락 범위 | 권장 분리 / 동반 충족 | 경고 |
|---|---|---:|---:|---:|---|---|---:|---|---:|---|---:|---|---|
| g1_136_5class | zigzag | 39.43 | 1 | 1 | 1/1 | 2/2 | 3 | 0/0 | 0.01 | 1/2/1 | 1 | 8/8, 8/8 | 없음 |
| g1_136_5class | (지그재그만, 교환 전) | 221.33 | 1 | 6 | 6/4 | 10/8 | 15 | 1/1 | 9.47 | 6/11/12 | 3 | - | EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE |
| g1_136_5class | lns | 37.92 | 1 | 1 | 1/1 | 2/1 | 2 | 0/0 | 0.01 | 1/1/1 | 1 | 8/8, 8/8 | 없음 |
| g1_136_5class | highs | 39.95 | 1 | 1 | 1/1 | 2/1 | 3 | 0/0 | 0.51 | 1/1/1 | 1 | 8/8, 8/8 | 없음 |
| g1_136_6class | zigzag | 38.01 | 1 | 1 | 0/1 | 1/2 | 1 | 0/0 | 0.07 | 1/2/1 | 1 | 8/8, 8/8 | 없음 |
| g1_136_6class | (지그재그만, 교환 전) | 206.35 | 1 | 6 | 5/5 | 9/7 | 14 | 1/0 | 7.82 | 5/6/4 | 2 | - | EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE |
| g1_136_6class | lns | 36.34 | 1 | 1 | 0/1 | 1/1 | 2 | 0/0 | 0.03 | 1/1/1 | 1 | 8/8, 8/8 | 없음 |
| g1_136_6class | highs | 46.17 | 1 | 1 | 0/1 | 1/3 | 4 | 0/0 | 1.10 | 1/1/1 | 1 | 8/8, 7/8 | 없음 |
| stress_300_10class | zigzag | 58.98 | 0 | 0 | 1/1 | 0/1 | 1 | 0/0 | 0.09 | 1/1/1 | 1 | 30/30, 29/30 | 없음 |
| stress_300_10class | (지그재그만, 교환 전) | 380.27 | 0 | 4 | 7/5 | 14/10 | 15 | 1/1 | 8.06 | 9/5/6 | 2 | - | EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE |
| stress_300_10class | lns | 52.10 | 0 | 0 | 1/1 | 0/1 | 1 | 0/0 | 0.13 | 1/1/1 | 1 | 30/30, 30/30 | 없음 |
| stress_300_10class | highs | 182.97 | 0 | 4 | 3/4 | 7/8 | 11 | 1/0 | 3.11 | 5/5/3 | 2 | 29/30, 27/30 | EXTREME_CONCENTRATION,POS_NEG_COUNT_IMBALANCE |

## 2. 시간을 늘렸을 때 (시드 1, 후보 1안)

| 시나리오 | 엔진 | 시간 제한 | 상태 | 점수 | HiGHS 하한(bound) | 간격(gap) |
|---|---|---:|---|---:|---:|---:|
| g1_136_5class | lns | 30s | FEASIBLE | 37.91 | - | - |
| g1_136_5class | highs | 30s | FEASIBLE | 39.97 | 30.32 | 0.242 |
| g1_136_6class | lns | 30s | FEASIBLE | 36.30 | - | - |
| g1_136_6class | highs | 30s | FEASIBLE | 39.89 | 26.12 | 0.345 |
| stress_300_10class | lns | 30s | FEASIBLE | 52.11 | - | - |
| stress_300_10class | highs | 30s | FEASIBLE | 105.68 | 33.78 | 0.680 |
| g1_136_5class | JS 2s→HiGHS 3s | 5s | FEASIBLE | 37.93 | 30.10 | 0.207 |
| g1_136_6class | JS 2s→HiGHS 3s | 5s | FEASIBLE | 36.34 | 26.16 | 0.280 |
| stress_300_10class | JS 2s→HiGHS 3s | 5s | FEASIBLE | 54.88 | 32.99 | 0.399 |

## 3. 경계·적대적 시나리오

| 시나리오(명세 이름) | 엔진 | 상태 | 후보 | 점수 | ±3 초과 | 양/음 수 범위 | P/N 범위 | 순합 범위 | 경고 |
|---|---|---|---:|---:|---|---|---|---:|---|
| edge_all_zero (edge_zero_and_sparse(전원 0)) | zigzag | FEASIBLE | 1 | 6.57 | 0/0 | 0/0 | 0/0 | 0 |  |
| edge_all_zero (edge_zero_and_sparse(전원 0)) | lns | FEASIBLE | 3 | 6.53 | 0/0 | 0/0 | 0/0 | 0 |  |
| edge_all_zero (edge_zero_and_sparse(전원 0)) | highs | FEASIBLE | 3 | 6.53 | 0/0 | 0/0 | 0/0 | 0 |  |
| edge_sparse_extremes (edge_zero_and_sparse(+3/-3 < 반 수)) | zigzag | FEASIBLE | 1 | 34.36 | 0/0 | 1/1 | 1/1 | 2 |  |
| edge_sparse_extremes (edge_zero_and_sparse(+3/-3 < 반 수)) | lns | FEASIBLE | 3 | 33.57 | 0/0 | 1/1 | 1/1 | 1 |  |
| edge_sparse_extremes (edge_zero_and_sparse(+3/-3 < 반 수)) | highs | FEASIBLE | 3 | 46.22 | 0/0 | 1/1 | 2/2 | 4 |  |
| edge_chain_vs_clique (edge_zero_and_sparse(A-B·B-C vs 그룹)) | zigzag | FEASIBLE | 1 | 26.51 | 0/0 | 1/1 | 1/1 | 2 |  |
| edge_chain_vs_clique (edge_zero_and_sparse(A-B·B-C vs 그룹)) | lns | FEASIBLE | 3 | 26.17 | 0/0 | 1/1 | 1/1 | 2 |  |
| edge_chain_vs_clique (edge_zero_and_sparse(A-B·B-C vs 그룹)) | highs | FEASIBLE | 3 | 29.44 | 0/0 | 1/1 | 1/1 | 1 |  |
| edge_homonym_rank (edge_zero_and_sparse(동명이인·석차)) | zigzag | FEASIBLE | 1 | 16.53 | 0/0 | 1/1 | 0/1 | 1 |  |
| edge_homonym_rank (edge_zero_and_sparse(동명이인·석차)) | lns | FEASIBLE | 3 | 16.53 | 0/0 | 1/1 | 0/1 | 1 |  |
| edge_homonym_rank (edge_zero_and_sparse(동명이인·석차)) | highs | FEASIBLE | 3 | 16.53 | 0/0 | 1/1 | 0/1 | 1 |  |
| edge_unreviewed (추가: 미검토 0) | zigzag | NOT_READY | 0 | - | - | - | - | - | UNREVIEWED_GRADES |
| edge_unreviewed (추가: 미검토 0) | lns | NOT_READY | 0 | - | - | - | - | - | UNREVIEWED_GRADES |
| edge_unreviewed (추가: 미검토 0) | highs | NOT_READY | 0 | - | - | - | - | - | UNREVIEWED_GRADES |
| adversarial_pn_trap (adversarial_pn_trap) | zigzag | FEASIBLE | 1 | 6.87 | 0/0 | 0/0 | 0/0 | 0 |  |
| adversarial_pn_trap (adversarial_pn_trap) | lns | FEASIBLE | 3 | 4.96 | 0/0 | 0/0 | 0/0 | 0 |  |
| adversarial_pn_trap (adversarial_pn_trap) | highs | FEASIBLE | 3 | 7.16 | 0/0 | 0/0 | 0/0 | 0 |  |
| adversarial_pn_trap (adversarial_pn_trap) | trap_fixture(손으로 만든 함정 배정) | VALID_BUT_IMBALANCED | 0 | 195.92 | 4/4 | 5/5 | 15/15 | 0 | EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,NET_SUM_MASKS_IMBALANCE |
| adversarial_intensity_trap (adversarial_pn_trap(강도 변형)) | zigzag | FEASIBLE | 1 | 1.83 | 0/0 | 0/0 | 0/0 | 0 |  |
| adversarial_intensity_trap (adversarial_pn_trap(강도 변형)) | lns | FEASIBLE | 3 | 1.52 | 0/0 | 0/0 | 0/0 | 0 |  |
| adversarial_intensity_trap (adversarial_pn_trap(강도 변형)) | highs | FEASIBLE | 3 | 1.52 | 0/0 | 0/0 | 0/0 | 0 |  |
| adversarial_intensity_trap (adversarial_pn_trap(강도 변형)) | trap_fixture(손으로 만든 함정 배정) | VALID_BUT_IMBALANCED | 0 | 49.01 | 0/2 | 0/8 | 0/0 | 0 | EXTREME_CONCENTRATION,EXTREME_CONCENTRATION,POS_NEG_COUNT_IMBALANCE,POS_NEG_COUNT_IMBALANCE,NET_SUM_MASKS_IMBALANCE |

## 4. 불가능 시나리오 진단

| 시나리오(명세) | 기대 원인 | 엔진 | 상태 | 진단 출처 | 진단 원인 | 진단 시간(ms) |
|---|---|---|---|---|---|---:|
| infeasible_sep_together (infeasible_cases (a)) | TOGETHER_SEPARATE_CONFLICT | zigzag | INFEASIBLE | preflight | TOGETHER_SEPARATE_CONFLICT | 0.1 |
| infeasible_sep_together (infeasible_cases (a)) | TOGETHER_SEPARATE_CONFLICT | lns | INFEASIBLE | preflight | TOGETHER_SEPARATE_CONFLICT | 0.0 |
| infeasible_sep_together (infeasible_cases (a)) | TOGETHER_SEPARATE_CONFLICT | highs | INFEASIBLE | preflight | TOGETHER_SEPARATE_CONFLICT | 0.0 |
| infeasible_fixed_conflict (infeasible_cases (b)) | FIXED_CONFLICT | zigzag | INFEASIBLE | preflight | FIXED_CONFLICT, FIXED_CONFLICT | 0.1 |
| infeasible_fixed_conflict (infeasible_cases (b)) | FIXED_CONFLICT | lns | INFEASIBLE | preflight | FIXED_CONFLICT, FIXED_CONFLICT | 0.1 |
| infeasible_fixed_conflict (infeasible_cases (b)) | FIXED_CONFLICT | highs | INFEASIBLE | preflight | FIXED_CONFLICT, FIXED_CONFLICT | 0.0 |
| infeasible_clique_exceeds (infeasible_cases (c)) | SEPARATION_GROUP_EXCEEDS_CLASSES | zigzag | INFEASIBLE | preflight | SEPARATION_GROUP_EXCEEDS_CLASSES | 0.1 |
| infeasible_clique_exceeds (infeasible_cases (c)) | SEPARATION_GROUP_EXCEEDS_CLASSES | lns | INFEASIBLE | preflight | SEPARATION_GROUP_EXCEEDS_CLASSES | 0.0 |
| infeasible_clique_exceeds (infeasible_cases (c)) | SEPARATION_GROUP_EXCEEDS_CLASSES | highs | INFEASIBLE | preflight | SEPARATION_GROUP_EXCEEDS_CLASSES | 0.0 |
| infeasible_pairwise_clique (infeasible_cases (c-2, 추가)) | SEPARATION_GROUP_EXCEEDS_CLASSES | zigzag | INFEASIBLE | preflight | SEPARATION_GROUP_EXCEEDS_CLASSES | 0.1 |
| infeasible_pairwise_clique (infeasible_cases (c-2, 추가)) | SEPARATION_GROUP_EXCEEDS_CLASSES | lns | INFEASIBLE | preflight | SEPARATION_GROUP_EXCEEDS_CLASSES | 0.1 |
| infeasible_pairwise_clique (infeasible_cases (c-2, 추가)) | SEPARATION_GROUP_EXCEEDS_CLASSES | highs | INFEASIBLE | preflight | SEPARATION_GROUP_EXCEEDS_CLASSES | 0.0 |
| infeasible_capacity (infeasible_cases (d)) | CAPACITY_MISMATCH | zigzag | INFEASIBLE | preflight | CAPACITY_MISMATCH | 0.0 |
| infeasible_capacity (infeasible_cases (d)) | CAPACITY_MISMATCH | lns | INFEASIBLE | preflight | CAPACITY_MISMATCH | 0.0 |
| infeasible_capacity (infeasible_cases (d)) | CAPACITY_MISMATCH | highs | INFEASIBLE | preflight | CAPACITY_MISMATCH | 0.0 |
| infeasible_solver_only_wheel (추가 (e): 솔버만 증명 가능) | SOLVER_PROVEN_INFEASIBLE | zigzag | UNKNOWN | zigzag | REPAIR_FAILED | 2000.1 |
| infeasible_solver_only_wheel (추가 (e): 솔버만 증명 가능) | SOLVER_PROVEN_INFEASIBLE | lns | UNKNOWN | lns | NO_FEASIBLE_FOUND_IN_TIME | 2000.0 |
| infeasible_solver_only_wheel (추가 (e): 솔버만 증명 가능) | SOLVER_PROVEN_INFEASIBLE | highs | INFEASIBLE | solver | SOLVER_PROVEN_INFEASIBLE: R001,R002,R003,R004,R005,R006,R007,R008,R009,R010 | 59.9 |

※ JS 담금질·지그재그는 해가 없음을 증명할 수 없으므로, 사전 점검이 못 잡는 불가능(e)에서는 UNKNOWN(시간 내 미발견)으로만 보고한다. INFEASIBLE 증명은 사전 점검 또는 HiGHS가 담당한다.

## 5. UNKNOWN(시간 제한 내 미발견) 시연

| 시나리오 | 엔진 | 시간 제한 | 상태 | 비고 |
|---|---|---:|---|---|
| stress_300_10class | highs | 0.05s | UNKNOWN |  |
| stress_300_10class | lns | 0.001s | UNKNOWN | 시간 제한 내 필수 조건을 모두 만족하는 배정을 찾지 못함(불가능 증명은 아님) |

## 6. 워커 스레드 실행 (브라우저 Web Worker 대응 구조, Node worker_threads로 측정)

- 결과: 성공, 상태 FEASIBLE, 소요 2058.6ms, 결과 독립 검증 통과, 점수 109.358
- 계산 중 메인 스레드 10ms 타이머 129회 실행, 최대 간격 25.4ms (화면이 멈추지 않음을 뜻함)

## 7. 번들 크기

| 파일 | 원본 | gzip | brotli |
|---|---:|---:|---:|
| highs.wasm | 3892.4 KB | 1328.6 KB | 907.2 KB |
| highs.mjs (로더) | 164.3 KB | 38.3 KB | 33.4 KB |
| model.mjs | 10.8 KB | 4.1 KB | 3.6 KB |
| preflight.mjs | 8.7 KB | 3.3 KB | 2.8 KB |
| solver_highs.mjs | 15.8 KB | 5.8 KB | 5.0 KB |
| solver_lns.mjs | 14.4 KB | 5.0 KB | 4.4 KB |
| baseline_zigzag.mjs | 6.3 KB | 2.5 KB | 2.2 KB |
| validator.mjs | 19.6 KB | 6.7 KB | 5.8 KB |
| 합계 | 4132.4 KB | 1394.4 KB | 964.5 KB |

## 8. 예시: g1_136_5class JS 담금질 1안의 7단계 분포 (시드 1, 검증기 재계산)

| 학급 | 인원 | 남/여 | -3 | -2 | -1 | 0 | +1 | +2 | +3 | 양 수 | 음 수 | P | N | 성적 평균(유효 인원) | 상/중/하 | 누락 |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---:|
| N1 | 28 | 14/14 | 1 | 1 | 3 | 13 | 7 | 2 | 1 | 10 | 5 | 14 | 8 | 70.9 (26명) | 9/8/9 | 2 |
| N2 | 27 | 13/14 | 1 | 2 | 1 | 14 | 5 | 2 | 2 | 9 | 4 | 15 | 8 | 70.9 (25명) | 8/9/8 | 2 |
| N3 | 27 | 13/14 | 1 | 2 | 1 | 14 | 6 | 2 | 1 | 9 | 4 | 13 | 8 | 70.9 (26명) | 8/9/9 | 1 |
| N4 | 27 | 14/13 | 1 | 1 | 3 | 12 | 7 | 2 | 1 | 10 | 5 | 14 | 8 | 70.9 (26명) | 9/8/9 | 1 |
| N5 | 27 | 13/14 | 1 | 2 | 2 | 12 | 7 | 2 | 1 | 10 | 5 | 14 | 9 | 70.9 (26명) | 9/9/8 | 1 |
