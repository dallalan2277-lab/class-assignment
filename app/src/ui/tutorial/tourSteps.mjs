// tourSteps.mjs — 가이드 문구와 순서 (D-007)
//   COACH_TRACKS      : `▶ 가이드` 실습형 코치 3개 트랙(기존 반편성안 보정 12단계(추천) · 전체 자동 반편성 10단계 · 담임 6단계)
//   SCREEN_HELP_TOURS : `? 설명 보기` 화면별(S0~S7, S9) 짚어 주기
// - 순수 자료 모듈(브라우저·Node 공용). 화면 요소는 `data-tour` 값으로만 가리킨다(W3 명세 §4 계약).
// - 문구는 모두 쉬운 한국어. 학생 이름은 가상 샌드박스(tourSandbox.mjs)의 `가상학생NNN` 만 쓴다.
//
// 코치 단계 항목
//   id, label(목차 이름), screen(S0~S9), spot(선택자 배열 | null), title, body[문단]
//   solid : true = 설명만 읽는 단계(대상을 눌러도 진행되지 않고 "설명 단계"라고 알려 줌)
//   pulse : true = 노란 테두리가 깜빡임(눌러 보라는 뜻)
//   free  : true = 화면을 어둡게 덮지 않고 테두리만 표시(여러 번 눌러 봐야 하는 실습)
//   action: 실습 완료 판정 { type:'click'|'adjust'|'observe'|'enabled', target?, includes? }
//   praise: 실습을 마쳤을 때 보여 주는 칭찬
//   stay  : true = 실습을 마쳐도 자동으로 넘어가지 않고 그 자리에서 칭찬만 보여 줌(결과를 읽을 시간이 필요한 단계)
//   requires: 이 단계가 보이려면 필요한 준비('conflictsResolved'|'planReady')
//   provides: 이 실습을 사용자가 직접 해내면 채워지는 준비 — 채워진 준비는 통합 쪽에 다시 요청하지 않는다
//             (사용자가 실습을 건너뛰어 준비가 비어 있을 때만, 준비 하나당 한 번 onEnsure 로 대신 채워 달라고 한다)
//   graceMs / waitMs / waitText / missingText: 대상이 아직 화면에 없을 때의 기다림과 안내
//             graceMs = 실습 직후 앱이 스스로 화면을 바꿀 때까지 기다리는 시간, waitMs = "보이지 않아요"로 바꾸기 전까지 기다리는 시간
//   then  : 같은 단계 안에서 이어서 짚을 장면들(예: ⑨ 듀엣 카드 → 미리보기 패널)
//   flow / recap / finish: 인트로의 순서 목록, 마지막 장면의 되짚기 목록과 축하 표시

import { tourSelector as sel } from './tourLogic.mjs';

/** W3 명세 §4 `data-tour` 필수 계약 — 이 20개는 화면에 반드시 붙어 있어야 한다. */
export const TOUR_CONTRACT_IDS = Object.freeze([
  'btn-open-help', 'btn-open-tutorial', 'btn-start-coordinator-tour', 'btn-start-homeroom-tour',
  's1-roster-summary', 's1-btn-distribute',
  's3-collect-table', 's3-conflict-panel', 's3-btn-oneclick',
  's4-grade-chart', 's4-deviation-card',
  's5-student-card-duet', 's5-preview-panel',
  's6-btn-open-whiteboard', 's9-export-panel',
  's2-student-list', 's2-first-unreviewed', 's2-grade-slider', 's2-relation-search', 's2-btn-submit',
]);

/**
 * `? 설명 보기`가 더 자세히 짚으려고 쓰는 선택 항목. 계약에 없으므로 화면에 없어도 된다
 * (없는 항목은 자동으로 건너뜀). 통합할 때 해당 요소에 붙여 주면 설명이 그만큼 늘어난다.
 */
export const TOUR_OPTIONAL_IDS = Object.freeze([
  'btn-go-home',
  's0-role-coordinator', 's0-role-homeroom', 's0-role-participant', 's0-btn-whiteboard', 's0-btn-load-workspace',
  's1-import-roster', 's1-import-scores', 's1-class-settings', 's1-fixed-assignments',
  's2-class-distribution', 's2-bulk-confirm',
  's3-dropzone', 's3-status-banner',
  's4-metrics-table', 's4-hard-summary', 's4-btn-more-candidates',
  's5-search', 's5-board', 's5-btn-undo', 's5-btn-clone',
  's6-join-code', 's6-pending-list', 's6-visibility', 's6-connection-banner', 's6-btn-end',
  's7-status-line', 's7-tabs', 's7-my-class-tab', 's7-table',
  's9-validate', 's9-confirm-check', 's9-end-session',
]);

/**
 * [G2A] 보정 방식 화면에 반드시 있어야 하는 `data-tour` 값(W3 보고 §4 의 11개 + S0 보정 가이드 시작 단추).
 * 전체 자동 방식 화면에는 없어도 된다(설명 보기는 보이는 것만 설명한다). TOUR_CONTRACT_IDS 와 겹치지 않는다.
 */
export const TOUR_REPAIR_CONTRACT_IDS = Object.freeze([
  'btn-start-repair-tour',
  's1-mode-chooser', 's1-mode-repair', 's1-mode-full', 's1-import-baseplan',
  's3-base-diagnosis', 's3-repair-criteria', 's3-btn-repair',
  's4-repair-summary', 's4-repair-exchanges', 's4-repair-verify', 's4-repair-class-table',
]);

export const COACH_REQUIREMENTS = Object.freeze(['conflictsResolved', 'planReady']);
/** 준비 하나가 채워지면 함께 채워진 것으로 보는 준비(편성 결과가 있으면 충돌은 이미 정리된 것이다). */
export const COACH_REQUIREMENT_IMPLIES = Object.freeze({ planReady: Object.freeze(['conflictsResolved']) });
export const COACH_ACTION_TYPES = Object.freeze(['click', 'adjust', 'observe', 'enabled']);
export const SCREEN_CODES = Object.freeze(['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9']);

export const SOLID_NUDGE = '이 단계는 설명이에요. 아래 [다음 ▸]을 눌러 주세요.';
export const OUTSIDE_NUDGE = '노란 테두리 안쪽을 눌러 주세요.';
export const COACH_RIBBON_TEXT = '가상 학생 136명으로 가이드 체험 중입니다 — 기존 작업 자료는 안전하게 보관됩니다';
export const COACH_RIBBON_EXIT = '종료하고 돌아가기';

// ---------------------------------------------------------------------------
// 연습 자료로 자유롭게 살펴보기(가이드 없이): 하이라이트·가리개·누르기 막기·단계 이동이 없다.
//   들어가는 길: S0 연습 구역의 [… 자유롭게 살펴보기] 단추, 가이드 바의 FREE_EXPLORE_BUTTON.
//   위쪽 띠: FREE_BAR_TEXT + [FREE_BAR_FOLLOW] + [FREE_BAR_END]
// ---------------------------------------------------------------------------
export const FREE_EXPLORE_BUTTON = '가이드 끄고 자유롭게 살펴보기';
export const FREE_BAR_TEXT = '연습 자료로 살펴보는 중입니다. 여기서 한 일은 선생님 자료에 남지 않습니다.';
export const FREE_BAR_FOLLOW = '가이드 따라가기';
export const FREE_BAR_END = '연습 끝내기';
/** 띠 왼쪽의 짧은 연습 이름 */
export const FREE_TRACK_LABELS = Object.freeze({ repair: '보정 연습', coordinator: '전체 자동 연습', homeroom: '담임 입력 연습' });
/** [가이드 따라가기]로 돌아올 때 가이드 바 맨 위에 한 줄로 알린다 */
export const FREE_RESUME_NOTE = '살펴보던 연습 자료 그대로, 멈췄던 단계부터 이어서 안내해요.';
export const FREE_RESTART_NOTE = '연습 자료를 처음 상태로 되돌리고 가이드를 처음부터 안내해요.';

const PLAN_WAIT_MS = 15000; // 자동 반편성(기본 5초 안팎)이 끝날 때까지 "보이지 않아요" 안내를 미룬다
const WAIT_PLAN = '가상 학생 136명을 5개 반으로 나누고 있어요. 보통 몇 초면 끝나요.';
const MISSING_PLAN = '편성 결과가 아직 없어서 이 부분이 보이지 않아요. [◂ 이전]으로 돌아가 [자동 반편성 생성]을 누르거나, [다음 ▸]으로 넘어가세요.';

const WAIT_REPAIR = '가상의 기초 배정안에서 문제를 푸는 중이에요. 보통 몇 초면 끝나요.';
const MISSING_REPAIR = '보정 결과가 아직 없어서 이 부분이 보이지 않아요. [◂ 이전]으로 돌아가 [자동 보정]을 누르거나, [다음 ▸]으로 넘어가세요.';

// ---------------------------------------------------------------------------
// ▶ 가이드 — 기존 반편성안 보정 트랙 (12단계, 추천)
//   가상 학생 136명 + 가상의 기초 반편성안 + 담임 제출 5개 반이 모두 모인 샌드박스(tourSandbox.mjs 'repair')
//   문구 규칙: "최적"·"가장 좋은 배정"이라고 단정하지 않는다. 최소 이동이 확인됐는지는 화면의 안내 문장을 가리킨다.
// ---------------------------------------------------------------------------

const REPAIR_STEPS = [
  {
    id: 'repair-01-intro',
    label: '보정 방식 흐름 한눈에 보기',
    screen: 'S1',
    spot: null,
    title: '기존 반편성안 보정 가이드를 시작할게요',
    body: [
      '가상 학생 136명과 가상의 기초 반편성안으로 연습해요. 여기서 누르는 것은 실제 자료에 아무 영향이 없어요.',
      '평가 담당자가 석차로 만든 기초 반편성안을 최대한 그대로 두고, 담임 입력으로 드러난 문제만 학생을 되도록 적게 옮겨서 풀어요. 순서는 여섯 걸음이에요.',
    ],
    flow: ['기초 반편성 엑셀 가져오기', '담임 입력 모으기', '무엇이 문제인지 확인하기', '자동 보정', '바꾼 학생과 근거 확인·직접 고치기', '확정하고 엑셀로 출력'],
  },
  {
    id: 'repair-02-mode',
    label: '두 가지 편성 방식',
    screen: 'S1',
    spot: [sel('s1-mode-chooser')],
    solid: true,
    title: '편성 방식은 두 가지예요',
    body: [
      '"기존 반편성안 보정 (추천)"은 평가 담당자가 만든 반편성 엑셀을 바탕으로 문제 조합만 풀고, 나머지 배정은 그대로 둬요. "전체 자동 반편성"은 명단·성적·담임 입력으로 반을 처음부터 새로 나눠요.',
      '이 가이드는 보정 방식으로 해요. 편성안을 만들기 전까지는 방식을 바꿀 수 있어요.',
    ],
  },
  {
    id: 'repair-03-baseplan',
    label: '기초 반편성 엑셀 가져오기',
    screen: 'S1',
    // 기초 배정안이 이미 있으면 가져오기 칸은 접혀 있으므로, 기초 배정안으로 만든 학급 표를 함께 짚는다.
    spot: [sel('s1-import-baseplan'), sel('s1-class-settings')],
    solid: true,
    title: '기초 반편성 엑셀을 가져와요',
    body: [
      '평가 담당자의 엑셀(이름·성별·현재 반·번호·석차·배정 반)을 넣으면 명단과 새 학급, 기초 배정안이 한 번에 만들어져요. 한 시트에 "배정 반" 열이 있는 양식도, 배정 반마다 시트가 따로 있는 양식도 읽어요.',
      '이름이 같은 학생, 빠진 학생, 두 번 나온 학생이 있으면 프로그램이 알아서 고치지 않고 멈춰서 물어봐요. 지금은 가상의 기초 배정안(5개 반)이 이미 들어 있어요.',
    ],
  },
  {
    id: 'repair-04-collect',
    label: '담임 입력 모으기',
    screen: 'S3',
    spot: [sel('s3-collect-table')],
    solid: true,
    title: '담임 입력이 모여야 점검할 수 있어요',
    body: [
      '담임 선생님이 보낸 제출 파일(종합 등급·교우관계)을 여기서 모아요. 기초 배정안의 문제는 담임 입력이 모여야 드러나요.',
      '지금은 5개 반이 모두 제출을 마친 상태예요.',
    ],
  },
  {
    id: 'repair-05-diagnosis',
    label: '무엇이 문제인가',
    screen: 'S3',
    spot: [sel('s3-base-diagnosis')],
    solid: true,
    title: '"무엇이 문제인가"를 먼저 봐요',
    body: [
      '기초 배정안을 담임 입력에 비춰 세 가지로 나눠 보여 줘요. 꼭 고쳐야 할 문제(필수 분리·필수 동반이 어긋남), 되도록 풀 요청(되도록 떨어뜨리기·함께 두기), 지도 부담이 몰린 반이에요.',
      '이 연습 자료에는 필수 분리 2쌍이 같은 반에, 필수 동반 1쌍이 서로 다른 반에 들어 있어요.',
    ],
  },
  {
    id: 'repair-06-criteria',
    label: '보정 기준',
    screen: 'S3',
    spot: [sel('s3-repair-criteria')],
    solid: true,
    title: '보정 기준은 선생님이 정해요',
    body: [
      '반 인원, 남녀 수, 반 평균 석차가 기초 배정에서 얼마나 달라져도 되는지 정하는 곳이에요. [기준 확인·변경]을 펼치면 바꿀 수 있어요.',
      '자동 보정은 이 기준 안에서만 학생을 옮겨요. 프로그램이 기준을 스스로 넓히지 않고, 기준 안에서 풀 수 없으면 어떻게 넓히면 풀리는지 알려 드린 뒤 선생님께 물어요.',
    ],
  },
  {
    id: 'repair-07-run',
    label: '자동 보정',
    screen: 'S3',
    spot: [sel('s3-btn-repair')],
    pulse: true,
    action: { type: 'click' },
    provides: ['planReady'],
    title: '👆 [자동 보정]을 눌러 보세요',
    body: [
      '꼭 고쳐야 할 문제를 학생을 되도록 적게 옮겨서 풀어요. 필수 조건은 어떤 경우에도 풀지 않아요.',
      '그다음 정해 둔 인원 안에서만, 되도록 풀 요청과 지도 부담 쏠림을 줄일 수 있을 때 조금 더 옮겨요.',
    ],
    missingText: '버튼이 꺼져 있다면 아직 수합이 끝나지 않은 거예요. [다음 ▸]으로 넘어가도 괜찮아요.',
    praise: '좋아요! 보정안을 만들었어요 ✓',
  },
  {
    id: 'repair-08-summary',
    label: '그대로 둔 학생과 바꾼 학생',
    screen: 'S4',
    spot: [sel('s4-repair-summary')],
    solid: true,
    requires: ['planReady'],
    graceMs: 9000,
    waitMs: PLAN_WAIT_MS,
    waitText: WAIT_REPAIR,
    missingText: MISSING_REPAIR,
    title: '몇 명을 그대로 두고 몇 명을 바꿨는지 봐요',
    body: [
      '전체 학생 가운데 기초 배정 그대로인 학생과 바꾼 학생이 몇 명인지, 그 비율이 막대로 나와요. 아래 표에는 어떤 문제가 풀렸고 무엇이 남았는지 나와요.',
      '바꾼 학생 수가 가장 적은지까지 확인됐는지는 막대 아래의 안내 문장으로 알려 줘요. 화면의 문장을 그대로 확인하세요.',
    ],
  },
  {
    id: 'repair-09-exchanges',
    label: '누구를 교환하면 해결되는가',
    screen: 'S4',
    spot: [sel('s4-repair-exchanges')],
    solid: true,
    requires: ['planReady'],
    waitMs: PLAN_WAIT_MS,
    waitText: WAIT_REPAIR,
    missingText: MISSING_REPAIR,
    title: '"누구를 교환하면 해결되는가"에서 교환 묶음과 근거를 봐요',
    body: [
      '함께 옮겨야 풀리는 학생끼리 한 묶음으로 보여 줘요. 두 반이 맞바꾸기도 하고, 세 반이 차례로 돌려 바꾸기도 해요.',
      '묶음마다 어떤 문제가 풀렸는지 근거가 적혀 있어요. "함께 바꾼 학생"은 인원·남녀 수·석차 균형을 맞추려고 맞바꾼 상대예요.',
    ],
  },
  {
    id: 'repair-10-verify',
    label: '교환 이후 다른 문제는 없는가',
    screen: 'S4',
    spot: [sel('s4-repair-verify')],
    solid: true,
    requires: ['planReady'],
    waitMs: PLAN_WAIT_MS,
    waitText: WAIT_REPAIR,
    missingText: MISSING_REPAIR,
    title: '"교환 이후 다른 문제는 없는가"를 확인해요',
    body: [
      '편성 계산과 따로 만든 검증기가 바꾼 안을 처음부터 다시 검사해요. 필수 조건 위반이 0건인지, 새로 생긴 문제는 없는지 여기서 봐요.',
    ],
    then: [
      {
        spot: [sel('s4-repair-class-table')],
        solid: true,
        requires: ['planReady'],
        title: '반별 전후를 비교해요',
        body: [
          '반마다 인원·남녀 수·반 평균 석차·등급 분포가 기초 배정과 지금 어떻게 다른지 나와요. "기초 → 지금"이 적힌 칸이 달라진 곳이에요.',
          '숫자가 괜찮아 보여도 이 학생 조합이 교육적으로 알맞은지는 선생님이 판단해요. 프로그램은 계산 결과와 근거만 보여 드려요.',
        ],
      },
    ],
  },
  {
    id: 'repair-11-edit',
    label: '직접 고치기와 기초 반 표시',
    screen: 'S5',
    spot: [sel('s5-student-card-duet')],
    pulse: true,
    action: { type: 'click' },
    requires: ['planReady'],
    waitMs: PLAN_WAIT_MS,
    waitText: WAIT_REPAIR,
    missingText: MISSING_REPAIR,
    title: '👆 직접 고치기에서 🔗 학생을 눌러 보세요',
    body: [
      '보정안도 전체 자동 방식과 똑같이 직접 고칠 수 있어요. 카드 아랫줄에 "기초 ○반"이 붙은 학생은 기초 배정과 반이 달라진 학생이에요.',
      '🔗는 꼭 같은 반이어야 하는 "필수 동반" 친구예요. 한 명만 눌러도 함께 선택돼요.',
    ],
    praise: '맞아요! 함께 선택됐어요 ✓',
    then: [
      {
        spot: [sel('s5-preview-panel')],
        free: true,
        pulse: true,
        requires: ['planReady'],
        action: { type: 'observe', includes: ['교환 가능', '가능하지만', '교환 불가'] },
        stay: true,
        title: '👆 다른 반 학생을 눌러 미리보기를 보세요',
        body: [
          '다른 반 학생을 누르면 미리보기에 결과가 나오고, 그 위에 "기초 배정과 달라지는 학생 수 ○명 → ○명"이 함께 나와요. 기초 배정에서 얼마나 멀어지는지 바로 알 수 있어요.',
          '확정을 누르기 전에는 아무것도 바뀌지 않아요. 필수 조건에 걸리면 "교환 불가"와 그 이유가 나와요.',
        ],
        praise: '좋아요! 미리보기에서 결과를 확인했어요 ✓',
      },
    ],
  },
  {
    id: 'repair-12-finish',
    label: '확정·엑셀 출력',
    screen: 'S9',
    spot: [sel('s9-export-panel')],
    solid: true,
    requires: ['planReady'],
    title: '확정하고 엑셀로 받아요',
    body: [
      '협의가 끝나면 확정 직전에 필수 조건을 한 번 더 검사하고 엑셀을 내려받아요. 교사용 엑셀에는 "기초 배정 반"과 "변경" 열, 그리고 학생마다 기초 배정 반·최종 반·근거를 적은 "변경 내역" 시트가 들어가요.',
      '게시용 엑셀은 전체 자동 방식과 똑같이 새 반·새 번호·이름만 들어가요.',
    ],
    then: [
      {
        screen: 'S9',
        spot: null,
        finish: true,
        title: '🎉 기존 반편성안 보정 가이드를 마쳤어요',
        body: ['가이드를 끝내면 가상 학생은 사라지고, 하던 작업 자료가 그대로 돌아와요.'],
        recap: [
          '편성 방식 고르기와 기초 반편성 엑셀',
          '담임 입력 모으기와 "무엇이 문제인가"',
          '보정 기준과 자동 보정',
          '그대로 둔 학생·바꾼 학생과 근거',
          '바꾼 뒤 다시 검사한 결과',
          '직접 고치기와 엑셀 출력',
        ],
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// ▶ 가이드 — 전체 자동 반편성 트랙 (담당자, 10단계)
// ---------------------------------------------------------------------------

const COORDINATOR_STEPS = [
  {
    id: 'coord-01-intro',
    label: '전체 흐름 한눈에 보기',
    screen: 'S1',
    spot: null,
    title: '전체 자동 반편성 가이드를 시작할게요',
    body: [
      '가상 학생 136명으로 반을 처음부터 새로 나누는 "전체 자동 반편성" 방식을 끝까지 한 번 해 봐요. 여기서 누르는 것은 실제 자료에 아무 영향이 없어요.',
      '전체 순서는 다섯 걸음이에요.',
    ],
    flow: ['명단과 성적 준비', '담임 입력 모으기', '자동 반편성', '협의하며 직접 맞교환', '확정하고 엑셀로 출력'],
  },
  {
    id: 'coord-02-roster',
    label: '명단·성적 준비 확인',
    screen: 'S1',
    spot: [sel('s1-roster-summary')],
    solid: true,
    title: '명단과 성적이 준비됐는지 확인해요',
    body: [
      '엑셀 명단을 끌어다 놓으면 인원, 남녀 수, 새 학급 수와 반별 정원이 여기에 정리돼요.',
      '지금은 가상 학생 136명(남 67명·여 69명)을 새 5개 반으로 나누도록 미리 넣어 두었어요. 성적은 따로 가져오고, 쓰지 않을 수도 있어요.',
    ],
  },
  {
    id: 'coord-03-distribute',
    label: '담임별 배포 파일',
    screen: 'S1',
    spot: [sel('s1-btn-distribute')],
    solid: true,
    title: '담임 선생님께 보낼 파일을 만들어요',
    body: [
      '반마다 비밀번호로 잠근 배포 파일을 하나씩 만들어 담임 선생님께 전달해요. 담임은 그 파일로 자기 반 학생의 종합 등급과 교우관계를 입력해요.',
      '비밀번호는 파일과 다른 방법으로 알려 주세요. 프로그램은 비밀번호를 저장하지 않아요.',
    ],
  },
  {
    id: 'coord-04-collect',
    label: '학급별 수합 현황판',
    screen: 'S3',
    spot: [sel('s3-collect-table')],
    solid: true,
    title: '담임이 보낸 파일을 모아요',
    body: [
      '돌려받은 제출 파일을 한꺼번에 끌어다 놓으면, 반마다 몇 명을 검토했는지와 관계가 몇 건인지, 제출이 끝났는지가 한눈에 보여요.',
      '지금은 5개 반이 모두 제출을 마친 상태예요. 이 표는 파일을 마지막으로 넣은 시각 기준이에요.',
    ],
  },
  {
    id: 'coord-05-conflict',
    label: '관계 충돌 검토',
    screen: 'S3',
    spot: [sel('s3-conflict-panel')],
    free: true,
    pulse: true,
    action: { type: 'enabled', target: [sel('s3-btn-oneclick')] },
    provides: ['conflictsResolved'],
    title: '👆 관계 충돌 1건을 직접 정해 보세요',
    body: [
      '두 담임의 요청이 서로 반대예요. 1반은 가상학생012와 가상학생059를 "필수 분리"로, 3반은 "동반 권장"으로 적었어요.',
      '프로그램이 대신 고르지 않아요. 남길 관계를 고르고 결정한 사람 이름을 적은 뒤 확정해 보세요. 가상 자료라서 이름은 아무렇게나 적어도 돼요.',
    ],
    praise: '맞아요! 충돌을 정리했어요 ✓',
  },
  {
    id: 'coord-06-oneclick',
    label: '원클릭 자동 반편성',
    screen: 'S3',
    spot: [sel('s3-btn-oneclick')],
    pulse: true,
    action: { type: 'click' },
    requires: ['conflictsResolved'],
    provides: ['planReady'],
    title: '👆 [자동 반편성 생성]을 눌러 보세요',
    body: [
      '입력이 모두 모이고 충돌이 정리되면 이 버튼이 켜져요. 한 번만 누르면 필수 분리·필수 동반·정원을 모두 지키면서 고르게 나눈 초안을 만들어요.',
      '필수 조건은 프로그램이 마음대로 풀지 않아요.',
    ],
    missingText: '버튼이 아직 꺼져 있다면 [◂ 이전]으로 돌아가 관계 충돌을 먼저 정해 주세요.',
    praise: '좋아요! 편성 초안을 만들었어요 ✓',
  },
  {
    id: 'coord-07-chart',
    label: '7단계 막대그래프 읽기',
    screen: 'S4',
    spot: [sel('s4-grade-chart')],
    solid: true,
    requires: ['planReady'],
    graceMs: 9000,
    waitMs: PLAN_WAIT_MS,
    waitText: WAIT_PLAN,
    missingText: MISSING_PLAN,
    title: '막대그래프로 반별 분포를 읽어요',
    body: [
      '한 줄이 한 반이에요. 왼쪽 −3(집중 지도 필요)부터 오른쪽 +3(탁월한 긍정적 영향력)까지 7단계 학생 수가 이어져 있고, 줄 전체 길이가 그 반 인원이에요.',
      '줄마다 구간 길이가 비슷하면 고르게 나뉜 거예요. 양쪽 끝(−3과 +3)이 한 반에 몰리지 않았는지 먼저 보세요.',
    ],
  },
  {
    id: 'coord-08-deviation',
    label: '차이가 난 이유 카드',
    screen: 'S4',
    spot: [sel('s4-deviation-card')],
    pulse: true,
    action: { type: 'click' },
    stay: true,
    requires: ['planReady'],
    waitMs: PLAN_WAIT_MS,
    waitText: WAIT_PLAN,
    missingText: MISSING_PLAN,
    title: '👆 "반마다 차이가 난 이유"를 펼쳐 보세요',
    body: [
      '반 사이에 남은 차이를 추측이 아니라 실제 계산 결과로 설명해요.',
      '예를 들어 136명을 5개 반으로 나누면 한 반은 28명이 될 수밖에 없어요. 이런 이유가 항목마다 적혀 있어요.',
    ],
    praise: '맞아요! 차이의 이유를 확인했어요 ✓',
  },
  {
    id: 'coord-09-duet',
    label: '듀엣 맞교환과 필수 조건 차단',
    screen: 'S5',
    spot: [sel('s5-student-card-duet')],
    pulse: true,
    action: { type: 'click' },
    requires: ['planReady'],
    waitMs: PLAN_WAIT_MS,
    waitText: WAIT_PLAN,
    missingText: MISSING_PLAN,
    title: '👆 🔗 표시가 있는 학생을 눌러 보세요',
    body: [
      '🔗는 꼭 같은 반이어야 하는 "필수 동반" 친구(듀엣)예요. 한 명만 눌러도 두 명이 함께 선택돼요.',
    ],
    praise: '맞아요! 듀엣이 함께 선택됐어요 ✓',
    then: [
      {
        spot: [sel('s5-preview-panel')],
        free: true,
        pulse: true,
        action: { type: 'observe', includes: ['교환 가능', '가능하지만'] },
        title: '👆 다른 반의 🔗 듀엣도 눌러 보세요',
        body: [
          '다른 반에 있는 또 한 쌍의 🔗 듀엣을 누르면 2명과 2명을 맞바꾸는 교환이 돼요.',
          '노란 테두리의 미리보기에서 결과와 두 반의 전후 수치를 확인해요. 확정을 누르기 전에는 아무것도 바뀌지 않아요.',
        ],
        praise: '맞아요! 듀엣끼리는 맞바꿀 수 있어요 ✓',
      },
      {
        spot: [sel('s5-preview-panel')],
        free: true,
        pulse: true,
        action: { type: 'observe', includes: ['교환 불가'] },
        stay: true,
        title: '👆 이번엔 일부러 막히는 교환을 해 보세요',
        body: [
          '방금 고른 상대 듀엣을 한 번 더 눌러 선택을 풀고, 🔗 표시가 없는 다른 반 학생을 눌러 보세요.',
          '"교환 불가"와 함께 어느 학생이 어떤 필수 조건에 걸리는지 나오고, 확정 버튼은 눌리지 않아요. 협의회에서 이 화면이 나와도 당황하지 않아도 돼요.',
        ],
        praise: '맞아요! 필수 조건에 걸리는 교환은 이렇게 막혀요 ✓',
      },
    ],
  },
  {
    id: 'coord-10-finish',
    label: '협의회·확정·엑셀 출력',
    screen: 'S6',
    spot: [sel('s6-btn-open-whiteboard')],
    solid: true,
    requires: ['planReady'],
    title: '협의회에서는 전자칠판에 띄워요',
    body: [
      '먼저 [협의회 열기]를 누르면 이 버튼이 켜져요(지금은 협의회를 열기 전이라 흐리게 보여요). 켜진 버튼을 누르면 같은 PC의 다른 창(전자칠판이나 보조 모니터)에 반별 인원과 남녀 수가 큰 글씨로 떠요. 맞교환을 확정하면 그 창도 바로 바뀌어요.',
      '등급, 성적, 관계는 전자칠판에 나오지 않아요.',
    ],
    then: [
      {
        screen: 'S9',
        spot: [sel('s9-export-panel')],
        solid: true,
        requires: ['planReady'],
        title: '협의가 끝나면 확정하고 엑셀로 받아요',
        body: [
          '확정 직전에 필수 조건을 한 번 더 검사해요. 그다음 교사용 엑셀과 게시용 엑셀(새 반·새 번호·이름)을 내려받을 수 있어요.',
          '게시용에는 등급·성적 같은 민감한 정보가 들어가지 않아요.',
        ],
      },
      {
        screen: 'S9',
        spot: null,
        finish: true,
        title: '🎉 전체 자동 반편성 가이드를 마쳤어요',
        body: ['가이드를 끝내면 가상 학생은 사라지고, 하던 작업 자료가 그대로 돌아와요.'],
        recap: [
          '명단 준비와 담임별 배포 파일',
          '제출 파일 모으기와 관계 충돌 정리',
          '한 번 눌러 자동 반편성',
          '막대그래프와 차이가 난 이유 읽기',
          '듀엣 맞교환과 필수 조건 차단',
          '전자칠판, 확정, 엑셀 출력',
        ],
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// ▶ 가이드 — 담임 트랙 (6단계)
// ---------------------------------------------------------------------------

const HOMEROOM_STEPS = [
  {
    id: 'home-01-intro',
    label: '담임 입력 순서',
    screen: 'S2',
    spot: null,
    title: '담임 선생님 1분 가이드예요',
    body: [
      '가상의 현재 1반 28명으로 연습해요. 실제 학생 자료는 건드리지 않아요.',
      '담당 선생님이 어느 편성 방식(기존 반편성안 보정·전체 자동 반편성)을 쓰든 담임 입력은 똑같아요. 담임이 할 일은 네 가지예요.',
    ],
    flow: ['학생 고르기', '종합 등급 정하기', '교우관계 적기', '제출 파일 만들기'],
  },
  {
    id: 'home-02-list',
    label: '우리 반 명단과 검토 표시',
    screen: 'S2',
    spot: [sel('s2-student-list')],
    solid: true,
    title: '우리 반 명단과 검토 표시를 봐요',
    body: [
      '담당 선생님이 보낸 배포 파일을 열면 우리 반 명단이 나와요. "검토"는 등급을 확인한 학생, "미검토"는 아직 확인하지 않은 학생이에요.',
      '처음에는 모두 0(일반)·미검토로 시작해요. 지금은 28명 가운데 26명을 검토해 둔 상태예요.',
    ],
  },
  {
    id: 'home-03-select',
    label: '미검토 학생 고르기',
    screen: 'S2',
    spot: [sel('s2-first-unreviewed')],
    pulse: true,
    action: { type: 'click' },
    title: '👆 미검토 학생을 눌러 보세요',
    body: [
      '학생을 누르면 오른쪽에 그 학생의 등급 슬라이더와 관계가 나와요. 눌러 보기만 해서는 검토 완료가 되지 않아요.',
    ],
    praise: '맞아요! 학생을 골랐어요 ✓',
  },
  {
    id: 'home-04-slider',
    label: '7단계 슬라이더로 등급 정하기',
    screen: 'S2',
    spot: [sel('s2-grade-slider')],
    pulse: true,
    action: { type: 'adjust' },
    stay: true,
    title: '👆 슬라이더로 종합 등급을 정해 보세요',
    body: [
      '위가 +3, 아래가 −3이에요. 오른쪽 설명을 읽고 가장 가까운 단계 하나만 골라요. 눈금이나 설명 줄을 눌러도 되고 ↑↓ 키로도 바꿀 수 있어요.',
      '0(일반)이 맞는 학생은 값을 바꾸지 않고 확인만 해도 검토 완료가 돼요.',
    ],
    praise: '맞아요! 등급을 정하면 검토 완료로 바뀌어요 ✓',
  },
  {
    id: 'home-05-relation',
    label: '다른 반 학생까지 교우관계 적기',
    screen: 'S2',
    spot: [sel('s2-relation-search')],
    pulse: true,
    action: { type: 'click' },
    stay: true,
    title: '👆 교우관계는 여기서 적어요',
    body: [
      '꼭 떨어져야 하거나 함께 가야 하는 학생이 있으면 상대를 찾아 등록해요. 다른 반 학생도 찾을 수 있고, 그때는 반·번호·이름만 보여요.',
      '연습으로 이름 칸에 "가상학생059"를 적고, 아래에 나오는 학생을 눌러 보세요. [관계 등록]까지 눌러 봐도 괜찮아요(가상 자료라 안전해요). 메모에는 자세한 사건을 적지 않아요.',
    ],
    praise: '좋아요! 관계를 적는 자리를 확인했어요 ✓',
  },
  {
    id: 'home-06-submit',
    label: '검토 완료와 제출 파일',
    screen: 'S2',
    spot: [sel('s2-btn-submit')],
    solid: true,
    title: '검토를 마치면 제출 파일을 만들어요',
    body: [
      '모든 학생을 검토하면 비밀번호로 잠근 제출 파일을 만들 수 있어요. 미검토가 남아 있으면 임시 저장 파일만 만들 수 있어요.',
      '만든 파일을 담당 선생님께 보내면 담임이 할 일은 끝이에요.',
    ],
    then: [
      {
        spot: null,
        finish: true,
        title: '🎉 담임 가이드를 마쳤어요',
        body: ['가이드를 끝내면 가상 학생은 사라지고, 하던 작업 자료가 그대로 돌아와요.'],
        recap: ['미검토 학생 고르기', '슬라이더로 종합 등급 정하기', '다른 반 학생까지 교우관계 적기', '검토를 마치고 제출 파일 만들기'],
      },
    ],
  },
];

export const COACH_TRACKS = Object.freeze({
  repair: {
    id: 'repair',
    title: '기존 반편성안 보정 가이드',
    summary: '기초 반편성안을 최대한 그대로 두고 문제만 고치는 흐름 12단계',
    recommended: true,
    startScreen: 'S1',
    steps: REPAIR_STEPS,
  },
  coordinator: {
    id: 'coordinator',
    title: '전체 자동 반편성 가이드',
    summary: '명단 준비부터 자동 반편성·확정·엑셀 출력까지 10단계',
    startScreen: 'S1',
    steps: COORDINATOR_STEPS,
  },
  homeroom: {
    id: 'homeroom',
    title: '담임 선생님 1분 가이드',
    summary: '우리 반 등급·관계 입력과 제출 6단계',
    startScreen: 'S2',
    steps: HOMEROOM_STEPS,
  },
});

// ---------------------------------------------------------------------------
// ? 설명 보기 — 화면별 짚어 주기
//   항목: { id, targets(선택자 배열 | null = 화면 가운데 안내), title, body }
//   targets 에 여러 선택자를 넣으면 한 덩어리로 묶어 강조한다. 화면에 없는 항목은 건너뛴다.
// ---------------------------------------------------------------------------

const help = (id, targets, title, body) => ({ id, targets: targets ? targets.map(sel) : null, title, body });

const HEADER_HELP = help(
  'common-header', ['btn-open-help', 'btn-open-tutorial'],
  '도움이 더 필요하면',
  '"? 설명 보기"는 지금 화면의 버튼과 순서를 짚어 주고, "▶ 가이드"는 가상 학생으로 전체 흐름을 직접 해 보며 알려 줘요.',
);

const HOME_HELP = help(
  'common-home', ['btn-go-home'],
  '처음 화면으로 돌아가기',
  '역할을 다시 고르고 싶으면 "← 처음 화면"을 누르세요. 지금까지 입력한 내용은 지워지지 않아요.',
);

export const SCREEN_HELP_TITLES = Object.freeze({
  S0: '처음 화면',
  S1: '담당자 준비',
  S2: '담임 입력',
  S3: '수합 현황판',
  S4: '결과 현황판',
  S5: '수동 편집기',
  S6: '협의회 진행',
  S7: '참여 교사 화면',
  S9: '확정과 출력',
});

export const SCREEN_HELP_TOURS = Object.freeze({
  S0: [
    help('s0-intro', null, '처음 화면이에요', '하려는 일에 맞는 역할을 고르면 그 역할에 필요한 화면만 나와요. 학생 자료는 이 PC 안에서만 처리되고 인터넷으로 나가지 않아요.'),
    help('s0-coordinator', ['s0-role-coordinator'], '반편성 담당자', '명단을 준비하고, 담임 입력을 모아 자동 반편성과 협의회를 진행하는 선생님이 골라요.'),
    help('s0-homeroom', ['s0-role-homeroom'], '담임 선생님', '담당 선생님께 받은 배포 파일로 우리 반 학생의 종합 등급과 교우관계를 입력해요.'),
    help('s0-participant', ['s0-role-participant'], '협의회 참여 교사', '협의회가 열리는 동안 편성 결과를 내 기기에서 함께 봐요. 보기만 할 수 있어요.'),
    help('s0-whiteboard', ['s0-btn-whiteboard'], '전자칠판 창 열기', '같은 PC의 다른 창이나 보조 모니터에 큰 글씨 화면을 띄워요. 등급·성적·관계는 나오지 않아요.'),
    help('s0-load', ['s0-btn-load-workspace'], '작업 파일 불러오기', '전에 저장해 둔 암호화 작업 파일을 열어 하던 일을 이어서 해요.'),
    help('s0-tours', ['btn-start-repair-tour', 'btn-start-coordinator-tour', 'btn-start-homeroom-tour'], '가상 학생으로 먼저 연습하기', '가상 학생 136명으로 두 가지 편성 방식(기존 반편성안 보정·전체 자동 반편성)과 담임 입력을 미리 해 볼 수 있어요. 처음이라면 추천 방식인 보정 연습부터 해 보세요. 하던 작업 자료는 그대로 보관돼요.'),
    help('s0-help', ['btn-open-help'], '? 설명 보기', '어느 화면에서든 누르면 지금처럼 그 화면의 버튼과 순서를 하나씩 짚어 줘요. 작업 자료는 바뀌지 않아요.'),
    help('s0-tutorial', ['btn-open-tutorial'], '▶ 가이드', '가상 학생으로 직접 눌러 보며 배우는 연습이에요. 끝내면 하던 작업으로 돌아와요.'),
  ],
  S1: [
    help('s1-intro', null, '담당자 준비 화면이에요', '먼저 편성 방식을 고르고 위에서 아래로 차례대로 하면 돼요. 보정 방식은 기초 반편성 엑셀 하나로 명단·새 학급·기초 배정안을 만들고, 전체 자동 방식은 명단 → 성적 → 새 학급 설정 순서예요. 마지막에 담임별 배포 파일을 만들어요.'),
    help('s1-mode', ['s1-mode-chooser'], '편성 방식 고르기', '두 방식 가운데 하나를 골라요. 고른 방식에 맞춰 아래 준비 순서가 바뀌고, 편성안을 만들기 전까지는 바꿀 수 있어요.'),
    help('s1-mode-repair', ['s1-mode-repair'], '기존 반편성안 보정 (추천)', '평가 담당자가 석차로 만든 기초 반편성 엑셀을 최대한 그대로 두고, 담임 입력으로 드러난 문제만 학생을 되도록 적게 옮겨서 풀어요.'),
    help('s1-mode-full', ['s1-mode-full'], '전체 자동 반편성', '학생 명단과 성적, 담임 입력을 바탕으로 반을 처음부터 새로 나눠요. 기초 반편성안이 없을 때 써요.'),
    help('s1-import-baseplan', ['s1-import-baseplan'], '① 기초 반편성 엑셀 가져오기', '이름·성별·현재 반·번호·석차(또는 성적)·배정 반이 있는 엑셀을 넣어요. 한 시트에 "배정 반" 열이 있는 양식과 배정 반마다 시트가 있는 양식 모두 읽어요. 같은 이름·빠진 학생·두 번 나온 학생이 있으면 반영하지 않고 무엇을 확인할지 알려 줘요.'),
    help('s1-import-roster', ['s1-import-roster'], '① 명단 가져오기', '엑셀이나 CSV 파일을 끌어다 놓거나 표를 붙여 넣어요. 학년·반·번호·이름·성별 열을 자동으로 찾아 주고, 틀리면 고칠 수 있어요.'),
    help('s1-import-scores', ['s1-import-scores'], '② 성적 가져오기', '성적 파일을 따로 가져와 반·번호로 짝을 맞춰요. 성적을 쓰지 않으려면 "성적 미사용"을 켜요. 빠진 성적은 0점으로 바꾸지 않아요.'),
    help('s1-roster-summary', ['s1-roster-summary'], '명단·성적 요약과 학급 설정', '가져온 인원과 남녀 수, 동명이인·제외 학생 점검 결과, 새 학급 수와 반별 정원을 확인해요.'),
    help('s1-class-settings', ['s1-class-settings'], '새 학급과 정원', '전체 자동 방식에서는 새 학급 수를 정하면 반별 최소·최대 인원을 자동으로 제안하고, 필요하면 고쳐요. 보정 방식에서는 기초 배정안의 반 이름과 인원을 그대로 보여 주고, 반마다 기초 인원 ±2명이 꼭 지킬 정원이에요.'),
    help('s1-fixed', ['s1-fixed-assignments'], '학급 고정', '학교에서 이미 반을 정한 학생만 여기에 적어요. 적은 학생은 자동 반편성이 옮기지 않아요.'),
    help('s1-distribute', ['s1-btn-distribute'], '④ 담임별 배포 파일', '반마다 비밀번호로 잠근 파일을 만들어 담임 선생님께 전달해요. 비밀번호는 저장되지 않으니 따로 알려 주세요.'),
    HOME_HELP,
    HEADER_HELP,
  ],
  S2: [
    help('s2-intro', null, '담임 입력 화면이에요', '왼쪽 명단에서 학생을 고르고, 오른쪽에서 종합 등급과 교우관계를 입력해요. 모두 검토하면 제출 파일을 만들어요.'),
    help('s2-list', ['s2-student-list'], '우리 반 명단', '학생마다 지금 등급과 검토 여부가 보여요. 학생을 누르면 오른쪽에 자세한 입력 칸이 나와요.'),
    help('s2-unreviewed', ['s2-first-unreviewed'], '미검토 학생', '아직 확인하지 않은 학생이에요. 미검토 0은 확인한 0과 다르게 취급돼요.'),
    help('s2-slider', ['s2-grade-slider'], '세로 7단계 슬라이더', '위가 +3, 아래가 −3이에요. 오른쪽 설명을 읽고 학생에게 가장 가까운 단계 하나만 골라요. 값을 정하면 검토 완료가 돼요.'),
    help('s2-relation', ['s2-relation-search'], '교우관계 등록', '떨어져야 하거나 함께 가야 하는 학생을 찾아 관계 종류를 골라요. 다른 반 학생은 반·번호·이름만 보여요.'),
    help('s2-distribution', ['s2-class-distribution'], '우리 반 등급 분포', '등급을 바꾸면 바로 바뀌어요. 한쪽으로 지나치게 쏠리지 않았는지 살펴보는 용도예요.'),
    help('s2-bulk', ['s2-bulk-confirm'], '미검토 일괄 확인', '남은 미검토 학생을 한꺼번에 0(일반)으로 확인해요. 누르기 전에 인원과 이름을 다시 보여 줘요.'),
    help('s2-submit', ['s2-btn-submit'], '검토 완료와 제출 파일', '모든 학생을 검토하면 비밀번호로 잠근 제출 파일을 만들어 담당 선생님께 보내요. 미검토가 남으면 임시 저장만 돼요.'),
    HOME_HELP,
    HEADER_HELP,
  ],
  S3: [
    help('s3-intro', null, '수합 현황판이에요', '담임이 보낸 파일을 모으고 관계 충돌을 정리해요. 그다음 보정 방식은 기초 배정안의 문제를 확인하고 자동 보정을, 전체 자동 방식은 버튼 하나로 자동 반편성을 해요.'),
    help('s3-dropzone', ['s3-dropzone'], '제출 파일 넣기', '받은 파일 여러 개를 한 번에 끌어다 놓아요. 반별 비밀번호를 차례로 맞춰 보고, 안 열리는 파일만 따로 물어봐요.'),
    help('s3-table', ['s3-collect-table'], '학급별 수합 현황', '반마다 검토 인원, 관계 건수, 제출 상태, 마지막으로 확인한 시각이 보여요.'),
    help('s3-conflict', ['s3-conflict-panel'], '관계 충돌 검토', '같은 두 학생에게 반대되는 요청이 들어오면 여기에 나와요. 남길 관계와 결정한 사람 이름을 직접 정해요. 자동으로 고르지 않아요.'),
    help('s3-status', ['s3-status-banner'], '준비 상태 안내', '자동 반편성을 할 수 있는지, 안 된다면 무엇이 남았는지 한 문장으로 알려 줘요.'),
    help('s3-oneclick', ['s3-btn-oneclick'], '자동 반편성 생성', '모든 반이 제출을 마치고 충돌이 정리되면 켜져요. 필수 조건을 모두 지키면서 고르게 나눈 초안을 만들어요.'),
    help('s3-diagnosis', ['s3-base-diagnosis'], '무엇이 문제인가', '기초 배정안을 담임 입력에 비춰 꼭 고쳐야 할 문제(필수 조건), 되도록 풀 요청(권장 조건), 지도 부담이 몰린 반으로 나눠 보여 줘요.'),
    help('s3-criteria', ['s3-repair-criteria'], '보정 기준', '반 인원·남녀 수·반 평균이 기초 배정에서 얼마나 달라져도 되는지 선생님이 정해요. 자동 보정은 이 기준 안에서만 옮기고, 기준을 스스로 넓히지 않아요.'),
    help('s3-repair', ['s3-btn-repair'], '자동 보정', '꼭 고쳐야 할 문제를 학생을 되도록 적게 옮겨서 풀어요. 필수 조건은 어떤 경우에도 풀지 않아요. 결과는 결과 현황판에서 기초 배정과 비교해 보여 줘요.'),
    HOME_HELP,
    HEADER_HELP,
  ],
  S4: [
    help('s4-intro', null, '결과 현황판이에요', '만든 안이 얼마나 고르게 나뉘었는지 확인해요. 보정 방식이면 기초 배정과 무엇이 달라졌는지도 위쪽에 먼저 보여 줘요.'),
    help('s4-repair-summary', ['s4-repair-summary'], '기초 배정안과 비교', '전체 가운데 기초 배정 그대로인 학생과 바꾼 학생 수, 그 비율이 나와요. 바꾼 학생 수가 가장 적은지까지 확인됐는지는 막대 아래의 안내 문장을 확인하세요.'),
    help('s4-repair-exchanges', ['s4-repair-exchanges'], '누구를 교환하면 해결되는가', '함께 옮겨야 풀리는 학생끼리 묶어서, 어떤 문제가 풀렸는지 근거와 함께 보여 줘요.'),
    help('s4-repair-verify', ['s4-repair-verify'], '교환 이후 다른 문제는 없는가', '편성 계산과 따로 만든 검증기가 지금 안을 처음부터 다시 검사한 결과예요. 필수 조건 위반과 새로 생긴 문제를 확인해요.'),
    help('s4-repair-class-table', ['s4-repair-class-table'], '반별 전후 비교', '반마다 인원·남녀 수·반 평균·등급 분포가 기초 배정과 어떻게 다른지 보여 줘요. 교육적으로 알맞은지는 선생님이 판단해요.'),
    help('s4-chart', ['s4-grade-chart'], '학급별 7단계 막대그래프', '한 줄이 한 반이고, 왼쪽 −3부터 오른쪽 +3까지 등급별 학생 수가 이어져 있어요. 구간을 누르면 아래에 자세한 내용이 나와요.'),
    help('s4-table', ['s4-metrics-table'], '핵심 지표 표', '반별 인원, 남녀 수, 양·음 학생 수와 합계, +3·−3 인원을 숫자로 비교해요.'),
    help('s4-hard', ['s4-hard-summary'], '필수 조건 검증 결과', '필수 분리·필수 동반·학급 고정·정원을 모두 지켰는지 다시 계산한 결과예요.'),
    help('s4-deviation', ['s4-deviation-card'], '반마다 차이가 난 이유', '남은 차이가 왜 생겼는지 실제 계산 결과로 설명해요. 펼치면 항목별 이유와 예시가 나와요.'),
    help('s4-more', ['s4-btn-more-candidates'], '비교할 안 더 만들기', '원하면 다른 안을 2~3개 더 만들어 나란히 비교할 수 있어요. 꼭 해야 하는 단계는 아니에요.'),
    HOME_HELP,
    HEADER_HELP,
  ],
  S5: [
    help('s5-intro', null, '수동 편집기예요', '학생을 눌러 고르고, 다른 반 학생을 눌러 상대를 고르면 미리보기가 나와요. 확정을 눌러야 실제로 바뀌어요.'),
    help('s5-search', ['s5-search'], '학생 찾기', '이름이나 기존 반, 새 반으로 학생을 찾아요.'),
    help('s5-board', ['s5-board'], '새 학급별 명단', '한 열이 새 반 하나예요. 학생을 눌러 고르고, 같은 학생을 다시 누르면 선택이 풀려요. 보정 방식에서는 기초 배정과 반이 달라진 학생 카드에 "기초 ○반"이 붙어요.'),
    help('s5-duet', ['s5-student-card-duet'], '🔗 필수 동반 묶음', '🔗 표시는 꼭 같은 반이어야 하는 친구들이에요. 한 명을 누르면 묶음이 통째로 선택되고, 통째로 움직여요.'),
    help('s5-preview', ['s5-preview-panel'], '맞교환 미리보기', '교환할 수 있는지와 두 반의 전후 수치를 보여 줘요. 필수 조건에 걸리면 어느 학생이 왜 걸리는지 나오고 확정할 수 없어요. 보정 방식에서는 위에 "기초 배정과 달라지는 학생 수"도 함께 나와요.'),
    help('s5-undo', ['s5-btn-undo'], '되돌리기', '방금 확정한 변경을 되돌려요. 되돌린 것도 기록에 남아요.'),
    help('s5-clone', ['s5-btn-clone'], '편성안 복제', '지금 편성안을 복사해 두고 다른 시도를 따로 해 볼 수 있어요.'),
    HOME_HELP,
    HEADER_HELP,
  ],
  S6: [
    help('s6-intro', null, '협의회 진행 화면이에요', '학년 선생님들과 결과를 함께 보며 협의할 때 써요. 전자칠판에 띄우거나 각자 기기로 참여하게 할 수 있어요.'),
    help('s6-connection', ['s6-connection-banner'], '연결 상태 안내', '다른 기기 연결이 이 학교망에서 되는지 알려 줘요. 안 되면 같은 PC 전자칠판으로 진행해요.'),
    help('s6-whiteboard', ['s6-btn-open-whiteboard'], '전자칠판 창 열기', '같은 PC의 다른 창에 반별 인원과 남녀 수를 큰 글씨로 띄워요. 등급·성적·관계는 나오지 않아요.'),
    help('s6-code', ['s6-join-code'], '참여 코드', '참여할 선생님께 알려 주는 코드예요. 코드만으로는 들어올 수 없고 아래에서 승인해야 해요.'),
    help('s6-pending', ['s6-pending-list'], '승인 대기', '참여를 요청한 선생님 이름을 보고 승인하거나 거절해요.'),
    help('s6-visibility', ['s6-visibility'], '공개 범위', '전자칠판과 참여 교사 화면에 어디까지 보여 줄지 정해요. 기본은 인원과 남녀 수만이에요.'),
    help('s6-end', ['s6-btn-end'], '협의회 종료', '끝내면 참여한 선생님 화면의 자료가 모두 지워져요.'),
    HOME_HELP,
    HEADER_HELP,
  ],
  S7: [
    help('s7-intro', null, '참여 교사 화면이에요', '협의회가 열리는 동안 편성 결과를 보기만 하는 화면이에요. 여기서는 아무것도 바꿀 수 없어요.'),
    help('s7-status', ['s7-status-line'], '실시간 상태', '"실시간"일 때만 최신 화면이에요. "확인 중"이나 "연결 끊김"이면 표가 회색으로 바뀌고 최신이 아닐 수 있어요.'),
    help('s7-tabs', ['s7-tabs'], '보기 방식', '전체 학급, 새 반별, 최근 변경 가운데 골라서 봐요.'),
    help('s7-my-class', ['s7-my-class-tab'], '내 기존 반 학생은 어디로?', '지금 담임인 반을 고르면 그 반 학생들이 새로 어느 반에 갔는지 모아서 보여 줘요.'),
    help('s7-table', ['s7-table'], '편성 결과 표', '담당 선생님이 맞교환을 확정하면 바뀐 학생과 이동 방향이 잠깐 강조돼요.'),
    HOME_HELP,
    HEADER_HELP,
  ],
  S9: [
    help('s9-intro', null, '확정과 출력 화면이에요', '협의를 마친 뒤 편성을 확정하고 엑셀 파일로 내려받는 마지막 단계예요.'),
    help('s9-validate', ['s9-validate'], '확정 전 다시 검사', '확정 직전에 필수 조건을 한 번 더 계산해요. 입력이 바뀌었다면 먼저 다시 맞추라고 알려 줘요. 보정 방식에서는 기초 배정안 대비 유지·변경 학생 수도 함께 보여 줘요.'),
    help('s9-confirm', ['s9-confirm-check'], '확정 확인', '"학년 협의를 마치고 확정합니다"에 표시해야 확정할 수 있어요.'),
    help('s9-export', ['s9-export-panel'], '엑셀 내려받기', '교사용과 게시용(새 반·새 번호·이름) 두 가지예요. 교사용에 등급·성적을 넣으려면 경고를 확인하고 직접 켜야 해요. 기초 배정안이 있으면 교사용에 "기초 배정 반"·"변경" 열과 "변경 내역" 시트가 더해져요.'),
    help('s9-end', ['s9-end-session'], '끝내기', '작업 파일을 암호화해 저장할지, 저장하지 않고 이 PC의 자료를 비울지 골라요.'),
    HOME_HELP,
    HEADER_HELP,
  ],
});

/** 가이드·설명이 가리키는 모든 `data-tour` 값(통합 점검용). */
export function collectTourIds() {
  const ids = new Set();
  const take = (selectors) => {
    for (const s of selectors || []) {
      const m = /^\[data-tour="([^"]+)"\]$/.exec(s);
      if (m) ids.add(m[1]);
    }
  };
  for (const track of Object.values(COACH_TRACKS)) {
    for (const step of track.steps) {
      for (const part of [step, ...(step.then || [])]) {
        take(part.spot);
        take(part.action?.target);
      }
    }
  }
  for (const steps of Object.values(SCREEN_HELP_TOURS)) for (const s of steps) take(s.targets);
  return [...ids].sort();
}
