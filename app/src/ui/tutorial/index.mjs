// index.mjs — 튜토리얼 묶음 (D-007). 화면 쪽에서는 이 파일 하나만 import 하면 된다.
//   import { TourOverlay, useTourState } from './tutorial/index.mjs';
// 주의: 이 파일은 화면 컴포넌트(.jsx)와 CSS 를 함께 싣기 때문에 Vite(브라우저 빌드)에서만 불러올 수 있다.
//       Node 에서 자료·계산만 쓰려면 tourSteps.mjs / tourSandbox.mjs / tourLogic.mjs 를 직접 불러온다.

export { TourOverlay, CoachOverlay, HelpSpotlight, WelcomeModal, FreeExploreBar, useTourState } from './TourOverlay.jsx';
export {
  COACH_TRACKS, SCREEN_HELP_TOURS, SCREEN_HELP_TITLES, SCREEN_CODES,
  TOUR_CONTRACT_IDS, TOUR_REPAIR_CONTRACT_IDS, TOUR_OPTIONAL_IDS, COACH_REQUIREMENTS, COACH_ACTION_TYPES,
  COACH_RIBBON_TEXT, COACH_RIBBON_EXIT, SOLID_NUDGE, OUTSIDE_NUDGE, collectTourIds,
  FREE_EXPLORE_BUTTON, FREE_BAR_TEXT, FREE_BAR_FOLLOW, FREE_BAR_END, FREE_TRACK_LABELS, FREE_RESUME_NOTE, FREE_RESTART_NOTE,
} from './tourSteps.mjs';
export {
  createTutorialSandbox, TUTORIAL_TRACKS, SANDBOX_KIND, SANDBOX_TOTALS,
  SANDBOX_STUDENT_ID_PREFIX, SANDBOX_NAME_PREFIX, isTutorialStudentId, isTutorialStudentName,
} from './tourSandbox.mjs';
export { WELCOME_STORAGE_KEY, SPOT_COLOR, tourSelector, hasSeenWelcome, markWelcomeSeen, practiceFits, resumePoint } from './tourLogic.mjs';
