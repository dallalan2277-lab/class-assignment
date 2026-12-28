// teacherText.mjs — 계산 쪽(설정 검사·사전 점검·독립 검증기·엔진)의 오류를 교사 화면용 쉬운 문장으로 바꾼다.
// - 오류의 `message` 나 `code` 를 화면에 그대로 내지 않는다. 오류 종류(code)와 함께 온 값(학생·반·숫자)만 읽어 문장을 새로 만든다.
//   (message 안에는 내부 관계 키·학급 ID 같은 개발자 표현이 섞여 있을 수 있다.)
// - 모르는 종류가 와도 내부 표현 없이 쉬운 안내 문장으로 대신한다.
// - 순수 함수(브라우저·Node 공용). names = { student(id) → "1반 3번 김가상", cls(id) → "1반" }

import { DEFAULT_NET_TOLERANCE } from '../../core/schema/schema.mjs';
import { NEGATIVE_TOLERANCE } from '../../core/validator/repairBurden.mjs';

const MAX_NAMES = 8;

function listNames(ids, names) {
  const all = [...new Set(ids ?? [])].map((id) => names.student(id));
  if (all.length <= MAX_NAMES) return all.join(' · ');
  return `${all.slice(0, MAX_NAMES).join(' · ')} 외 ${all.length - MAX_NAMES}명`;
}
const genderWord = (g) => (g === 'M' ? '남학생' : '여학생');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export const GENERIC_PREFLIGHT_TEXT = '지금 설정으로는 반을 나눌 수 없는 곳이 있습니다. 준비 화면의 정원·학급 고정·남녀 수 범위와 담임이 입력한 관계를 확인해 주세요.';
export const GENERIC_VIOLATION_TEXT = '이 편성안에 필수 조건과 맞지 않는 곳이 있습니다. 수합 화면에서 다시 자동 편성해 주세요.';
export const GENERIC_PROJECT_TEXT = '설정에 올바르지 않은 값이 있습니다. 준비 화면의 각 칸을 다시 확인해 주세요.';
export const GENERIC_BLOCKED_TEXT = '편성을 시작하지 못했습니다. 준비 화면의 설정을 확인해 주세요.';
export const GENERIC_RUN_ERROR_TEXT = '계산 중 오류가 났습니다. 다시 눌러 주세요. 계속되면 화면을 새로 고친 뒤 작업 파일을 다시 열어 주세요.';

// ---------------------------------------------------------------------------
// S1 · 설정 오류 (validateProject)
// ---------------------------------------------------------------------------

function genderRuleTexts(project) {
  const rule = project?.targetClassSettings?.genderRule;
  const out = [];
  for (const g of ['M', 'F']) {
    const r = rule?.perClass?.[g];
    const okInt = (v) => Number.isInteger(v) && v >= 0;
    if (!r || !okInt(r.min) || !okInt(r.max)) out.push(`남녀 수 범위: ${genderWord(g)} 최소·최대 인원을 0 이상의 숫자로 적어 주세요.`);
    else if (r.min > r.max) out.push(`남녀 수 범위: ${genderWord(g)} 최소 인원(${r.min}명)이 최대 인원(${r.max}명)보다 많습니다. 최소가 최대보다 크지 않게 고쳐 주세요.`);
  }
  return out.length ? out : ['남녀 수 범위를 다시 확인해 주세요(최소가 최대보다 크지 않아야 합니다).'];
}

function indexIn(path) {
  const m = /\[(\d+)\]/.exec(String(path ?? ''));
  return m ? Number(m[1]) : null;
}

function projectErrorTexts(e, project, names) {
  const path = String(e?.path ?? '');
  const i = indexIn(path);
  if (path === 'targetClassSettings.genderRule') return genderRuleTexts(project);
  if (e?.code === 'BASE_CAPACITY_MISMATCH') return ['새 학급의 정원이 기초 배정안과 맞지 않습니다. 새 학급과 정원은 기초 배정안에서 정해지니, 기초 배정 파일을 다시 가져와 주세요.'];
  if (path.startsWith('targetClassSettings.classes[')) {
    const c = project?.targetClassSettings?.classes?.[i];
    return [`새 반 ${c?.name || `${(i ?? 0) + 1}번째 반`}의 최소·최대 인원을 확인해 주세요(0 이상의 숫자이고, 최소가 최대보다 크지 않아야 합니다).`];
  }
  if (path.startsWith('targetClassSettings')) return ['새 학급 수와 반 이름을 다시 확인해 주세요(새 학급은 2개 이상이어야 합니다).'];
  if (path.startsWith('fixedAssignments[')) {
    const f = project?.fixedAssignments?.[i];
    const who = f && names ? names.student(f.studentId) : '';
    if (e.code === 'EXCLUDED_FIXED') return [`제외(전출 등) 학생은 학급 고정을 할 수 없습니다${who ? `: ${who}` : ''}. 학급 고정에서 빼 주세요.`];
    return [`학급 고정에 지금은 없는 학생이나 없는 반이 들어 있습니다${who ? `: ${who}` : ''}. 학급 고정을 지우고 다시 정해 주세요.`];
  }
  if (path === 'academicSettings.minSubjects') return ['성적: 성적으로 인정할 최소 과목 수가 고른 과목 수보다 많거나 올바르지 않습니다. 과목을 더 고르거나 최소 과목 수를 줄여 주세요.'];
  if (path === 'academicSettings.subjects') return ['성적: 쓸 과목을 다시 골라 주세요(과목 이름이 비었거나 겹칩니다).'];
  if (path.startsWith('academicSettings')) return ['성적 설정을 다시 확인해 주세요. 성적표를 다시 가져오면 바로잡을 수 있습니다.'];
  if (path.startsWith('students[')) {
    const s = project?.students?.[i];
    const who = s?.name ? `${s.name}(명단 ${i + 1}번째 줄)` : `명단 ${(i ?? 0) + 1}번째 줄`;
    if (e.code === 'DUPLICATE_STUDENT_ID') return [`명단에 같은 학생이 두 번 들어 있습니다: ${who}. 명단을 고쳐 다시 가져와 주세요.`];
    if (e.code === 'DUPLICATE_SEAT') return [`같은 반·같은 번호인 학생이 두 명 있습니다: ${who}. 명단을 고쳐 다시 가져와 주세요.`];
    if (e.code === 'UNKNOWN_CLASS') return [`현재 반을 알 수 없는 학생이 있습니다: ${who}. 명단을 고쳐 다시 가져와 주세요.`];
    return [`명단에 확인이 필요한 학생이 있습니다: ${who}(이름·성별·번호·성적 값을 확인해 주세요).`];
  }
  if (path.startsWith('currentClasses')) return ['현재 반 목록에 빠지거나 겹친 반이 있습니다. 명단을 다시 가져와 주세요.'];
  if (path.startsWith('balanceSettings')) return ["'무엇을 더 고르게 맞출까요' 설정을 다시 골라 주세요."];
  if (path.startsWith('optionalRuleSlots')) return ['추가 배정 규칙 자료가 올바르지 않습니다. 명단을 다시 가져와 주세요.'];
  if (e?.code === 'UNSUPPORTED_FORMAT') return ['이 프로그램 버전과 맞지 않는 자료입니다. 명단을 다시 가져와 주세요.'];
  return [GENERIC_PROJECT_TEXT];
}

/** 설정 오류 목록 → 겹치지 않는 쉬운 문장 목록(최대 max 줄). */
export function projectErrorLines(errors, project, names = null, max = 6) {
  const out = [];
  for (const e of errors ?? []) for (const t of projectErrorTexts(e, project, names)) if (!out.includes(t)) out.push(t);
  return out.slice(0, max);
}

// ---------------------------------------------------------------------------
// S3 · 사전 점검(preflight) 불가능 사유
// ---------------------------------------------------------------------------

export function preflightIssueText(issue, names) {
  const i = issue ?? {};
  const who = () => listNames(i.studentIds, names);
  switch (i.code) {
    case 'UNREVIEWED_GRADES':
      return `아직 검토하지 않은 등급이 ${i.studentIds?.length ? `${i.studentIds.length}명` : '일부'} 있습니다(검토 전 0은 확정 0이 아닙니다).`;
    case 'INVALID_GRADE':
      return `등급 값이 올바르지 않은 학생이 있습니다: ${who()}. 담임 선생님께 제출 파일을 다시 받아 주세요.`;
    case 'INVALID_REFERENCE':
      if (i.reason === 'FIXED_CLASS') return `학급 고정에 지금은 없는 반이 들어 있습니다: ${who()}. 준비 화면의 학급 고정을 다시 정해 주세요.`;
      if (i.reason === 'FIXED_STUDENT') return '학급 고정에 명단에 없는 학생이 들어 있습니다. 준비 화면의 학급 고정을 다시 정해 주세요.';
      return `명단에 없는 학생이 들어간 관계가 있습니다${i.memberIds?.length ? `(상대 학생: ${listNames(i.memberIds, names)})` : ''}. 담임 선생님께 제출 파일을 다시 받아 주세요.`;
    case 'SELF_RELATION':
      return `같은 학생이 두 번 들어간 관계가 있습니다${i.studentIds?.length ? `: ${who()}` : ''}. 담임 선생님께 관계를 고쳐 다시 제출해 달라고 해 주세요.`;
    case 'FIXED_CONFLICT':
      if (i.reason === 'DOUBLE_FIXED' && i.classIds?.length === 2) return `${who()} 학생이 ${names.cls(i.classIds[0])}과(와) ${names.cls(i.classIds[1])} 두 반에 동시에 고정되어 있습니다. 준비 화면의 학급 고정에서 하나만 남겨 주세요.`;
      if (i.reason === 'BUNDLE_SPLIT' && i.classIds?.length === 2) {
        const [a, b] = i.fixedStudentIds ?? [];
        const detail = a && b ? `(${names.student(a)} → ${names.cls(i.classIds[0])}, ${names.student(b)} → ${names.cls(i.classIds[1])})` : `(${names.cls(i.classIds[0])}, ${names.cls(i.classIds[1])})`;
        return `꼭 같은 반이어야 하는(필수 동반) 학생들이 서로 다른 반에 고정되어 있습니다${detail}. 함께 가야 하는 학생: ${who()}. 학급 고정이나 필수 동반 관계를 고쳐 주세요.`;
      }
      if (i.reason === 'SEPARATE_SAME_CLASS' && i.classId) return `${who()} 두 학생은 꼭 다른 반이어야 하는데(필수 분리), 둘 다 ${names.cls(i.classId)}에 고정되어 있습니다(함께 움직이는 묶음의 고정 포함). 준비 화면의 학급 고정을 바꾸거나 담임 선생님과 상의해 관계를 고쳐 주세요.`;
      return `학급 고정이 다른 필수 조건과 맞지 않습니다${i.studentIds?.length ? `: ${who()}` : ''}. 준비 화면의 학급 고정을 확인해 주세요.`;
    case 'CAPACITY_MISMATCH':
      if (i.reason === 'MIN_OVER_MAX' && i.classId) return `${names.cls(i.classId)}의 최소 인원(${i.min}명)이 최대 인원(${i.max}명)보다 많습니다. 준비 화면에서 정원을 고쳐 주세요.`;
      if (isNum(i.students) && isNum(i.sumMin) && isNum(i.sumMax)) return `학생 ${i.students}명을 지금 정원으로는 나눌 수 없습니다(반별 최소 인원 합계 ${i.sumMin}명, 최대 인원 합계 ${i.sumMax}명). 준비 화면에서 정원을 고쳐 주세요.`;
      return '정원이 학생 수와 맞지 않습니다. 준비 화면에서 정원을 고쳐 주세요.';
    case 'TOGETHER_SEPARATE_CONFLICT': {
      const pair = i.pair?.length === 2 ? listNames(i.pair, names) : null;
      return pair
        ? `${pair} 두 학생은 꼭 다른 반이어야 하는데(필수 분리), 꼭 같은 반이어야 하는(필수 동반) 묶음에도 함께 들어 있습니다. 묶음: ${who()}. 담임 선생님과 상의해 둘 중 하나를 고쳐 주세요.`
        : `필수 분리와 필수 동반이 같은 학생들에게 함께 걸려 있습니다: ${who()}. 담임 선생님과 상의해 둘 중 하나를 고쳐 주세요.`;
    }
    case 'FIXED_OVER_CAPACITY':
      return i.classId
        ? `${names.cls(i.classId)}에 고정된 학생(함께 가야 하는 학생 포함)이 ${i.count}명이라 최대 인원 ${i.max}명을 넘습니다. 학급 고정을 줄이거나 정원을 늘려 주세요.`
        : '한 반에 고정된 학생이 그 반의 최대 인원보다 많습니다. 학급 고정을 줄이거나 정원을 늘려 주세요.';
    case 'GROUP_TOO_LARGE':
      return `꼭 같은 반이어야 하는(필수 동반) 학생이 ${i.count ?? i.studentIds?.length ?? '여러'}명이라 한 반 최대 인원${isNum(i.max) ? ` ${i.max}명` : ''}을 넘습니다: ${who()}. 필수 동반 관계를 줄이거나 정원을 늘려 주세요.`;
    case 'SEPARATION_GROUP_EXCEEDS_CLASSES':
      return `서로 모두 다른 반이어야 하는 학생들을 나누려면 ${isNum(i.need) ? `반이 ${i.need}개 필요한데` : '반이 더 필요한데'} 새 학급은 ${isNum(i.classCount) ? `${i.classCount}개` : '그보다 적은 수'}뿐입니다: ${who()}. 새 학급 수를 늘리거나 담임 선생님과 상의해 필수 분리를 줄여 주세요.`;
    case 'GENDER_RULE_MISMATCH':
      return i.gender && isNum(i.total)
        ? `${genderWord(i.gender)} ${i.total}명은 '반마다 ${i.min}~${i.max}명' 범위로 ${i.classCount}개 반에 나눌 수 없습니다(나눌 수 있는 인원은 ${i.min * i.classCount}~${i.max * i.classCount}명). 준비 화면에서 남녀 수 범위를 고쳐 주세요.`
        : '꼭 지킬 남녀 수 범위로는 학생을 나눌 수 없습니다. 준비 화면에서 남녀 수 범위를 고쳐 주세요.';
    default:
      return GENERIC_PREFLIGHT_TEXT;
  }
}

/** 사전 점검 문장 목록(같은 문장은 한 번만). */
export function preflightIssueLines(issues, names) {
  const out = [];
  for (const i of issues ?? []) { const t = preflightIssueText(i, names); if (!out.includes(t)) out.push(t); }
  return out;
}

// ---------------------------------------------------------------------------
// S3 · 편성을 시작하지 못함(어댑터) / 계산으로 확인한 충돌(솔버)
// ---------------------------------------------------------------------------

export function blockedRunText(run) {
  switch (run?.code) {
    case 'OPTIONAL_RULE_NOT_SUPPORTED': return '켜져 있는 추가 배정 규칙이 있습니다. 지금 버전은 추가 규칙을 쓰지 않으므로, 끄고 다시 눌러 주세요.';
    case 'PROJECT_MISMATCH':
    case 'ROSTER_VERSION_MISMATCH': return '모은 제출 자료가 지금 명단과 맞지 않습니다. 담임 선생님께 새 배포 파일로 다시 입력해 달라고 요청해 주세요.';
    case 'UNKNOWN_RELATION_TYPE': return '이 프로그램이 모르는 종류의 관계가 들어 있습니다. 담임 선생님께 제출 파일을 다시 받아 주세요.';
    case 'SCHEMA_INVALID': return '새 학급 설정을 확인해 주세요(새 학급은 2개 이상, 정원은 숫자여야 합니다).';
    case 'COLLECT_NOT_READY': return '아직 제출하지 않은 반이나 정하지 않은 관계 충돌이 있습니다. 위 수합 현황을 확인해 주세요.';
    default: return GENERIC_BLOCKED_TEXT;
  }
}

const ENGINE_REL = { MUST_SEPARATE: '필수 분리(꼭 다른 반)', MUST_TOGETHER: '필수 동반(꼭 같은 반)', PREFER_SEPARATE: '분리 권장', PREFER_TOGETHER: '동반 권장' };

export function solverConflictText(c, names) {
  if (c?.kind === 'relation') return `${ENGINE_REL[c.type] ?? '관계'}: ${listNames(c.members, names)}`;
  if (c?.kind === 'fixed' && c.studentId) return `학급 고정: ${names.student(c.studentId)} → ${names.cls(c.classId)}`;
  if (c?.kind === 'genderRule') return '꼭 지킬 남녀 수 범위(준비 화면의 남녀 수 설정)';
  return '정원 같은 그 밖의 필수 조건';
}

// ---------------------------------------------------------------------------
// S9 · 독립 검증기 위반 (validateHard)
// ---------------------------------------------------------------------------

export function violationText(v, names) {
  const who = () => listNames(v?.studentIds, names);
  switch (v?.code) {
    case 'MUST_SEPARATE_VIOLATION':
      return `${who()}: ${v.betweenGroups ? '그룹 대 그룹으로 꼭 다른 반이어야 하는데' : '꼭 다른 반이어야 하는데(필수 분리)'} 같은 반${v.classId ? `(${names.cls(v.classId)})` : ''}에 있습니다.`;
    case 'MUST_TOGETHER_VIOLATION':
      return `${who()}: 꼭 같은 반이어야 하는데(필수 동반) 서로 다른 반${v.classIds?.length ? `(${v.classIds.map(names.cls).join(', ')})` : ''}에 있습니다.`;
    case 'FIXED_VIOLATION':
      return `${who()}: ${names.cls(v.fixedClassId)} 고정 학생인데 ${names.cls(v.classId)}에 배정되어 있습니다.`;
    case 'CAPACITY_VIOLATION':
      return `${names.cls(v.classId)} 인원이 ${v.count}명으로, 허용 범위(${v.min}~${v.max}명)를 벗어납니다.`;
    case 'GENDER_RULE_VIOLATION':
      return `${names.cls(v.classId)} ${genderWord(v.gender)}이 ${v.count}명으로, 꼭 지킬 남녀 수 범위(${v.min}~${v.max}명)를 벗어납니다.`;
    case 'MISSING_ASSIGNMENT':
      return `${who()}: 아직 새 반이 정해지지 않았습니다.`;
    case 'DUPLICATE_ASSIGNMENT':
      return `${who()}: 두 반에 겹쳐 배정되어 있습니다.`;
    case 'EXCLUDED_ASSIGNED':
      return `${who()}: 제외(전출 등) 학생인데 새 반에 배정되어 있습니다.`;
    case 'UNKNOWN_STUDENT':
      return '지금 명단에 없는 학생이 편성안에 들어 있습니다.';
    case 'UNKNOWN_CLASS':
      return `${who()}: 지금은 없는 반에 배정되어 있습니다.`;
    default:
      return GENERIC_VIOLATION_TEXT;
  }
}

export function violationLines(violations, names) {
  const out = [];
  for (const v of violations ?? []) { const t = violationText(v, names); if (!out.includes(t)) out.push(t); }
  return out;
}

// ---------------------------------------------------------------------------
// [G2A] 기존 반편성안 보정 — 근거 문장·보정 기준 요약·가정 계산 문장
// 근거는 검증기(compareToBase)가 다시 계산한 reasons 에서만 만든다. 등급·석차·성적 값과 관계 메모는 문장에 넣지 않는다.
// ---------------------------------------------------------------------------

/** 반 평균 단위: 'rank' → 석차(등), 'score' → 성적(점), null → 성적 미사용 */
export function academicWord(unit) { return unit === 'rank' ? '석차' : unit === 'score' ? '성적' : null; }
/** 낱말 + 주격 조사: '석차가' / '성적이'. */
export function academicSubject(unit) { return unit === 'rank' ? '석차가' : '성적이'; }
const fmtTol = (v, unit) => {
  if (!isNum(v)) return '';
  return `${(Math.round(v * 100) / 100).toFixed(2).replace(/\.?0+$/, '')}${unit === 'rank' ? '등' : '점'}`;
};

/** 검증기 reasons 한 건 → 문장. */
export function repairReasonText(r, names) {
  const who = () => listNames(r?.studentIds, names);
  const cls = () => (r?.classId ? names.cls(r.classId) : '한 반');
  switch (r?.code) {
    case 'MUST_SEPARATE_RESOLVED': return `${who()}: 꼭 다른 반이어야 하는데(필수 분리) 같은 반이던 문제를 풀었습니다.`;
    case 'MUST_TOGETHER_RESOLVED': return `${who()}: 꼭 같은 반이어야 하는데(필수 동반) 다른 반이던 문제를 풀었습니다.`;
    case 'FIXED_RESOLVED': return `${r?.studentIds?.length ? who() : '학급 고정 학생'}: 고정한 반으로 옮겼습니다.`;
    case 'CAPACITY_RESOLVED': return `${cls()} 인원이 정원을 벗어난 문제를 풀었습니다.`;
    case 'GENDER_RULE_RESOLVED': return `${cls()} 남녀 수가 꼭 지킬 범위를 벗어난 문제를 풀었습니다.`;
    case 'PREFER_SEPARATE_RESOLVED': return `${who()}: 되도록 떨어뜨려 달라는 요청(분리 권장)대로 다른 반으로 나눴습니다.`;
    case 'PREFER_TOGETHER_RESOLVED': return `${who()}: 되도록 함께 두어 달라는 요청(동반 권장)대로 같은 반으로 모았습니다.`;
    case 'BURDEN_RELIEVED': return `${cls()}에 몰려 있던 지도 부담을 덜었습니다.`;
    case 'BURDEN_REDUCED': return `${cls()}의 합계 부담이 줄었습니다. 아직 허용 폭을 넘습니다.`;
    default: return '기초 배정안의 문제를 풀었습니다.';
  }
}

/** 함께 바꾼 상대(counterpart)의 근거 문장 */
export function counterpartText(unit) {
  const w = academicWord(unit);
  return `인원·남녀 수${w ? `·${w}` : ''} 균형을 맞추려고 함께 바꾼 학생입니다.`;
}
export const MANUAL_CHANGE_TEXT = '직접 고친 변경입니다(이 변경으로 풀린 기초 배정안의 문제는 없습니다).';

/** 교환 묶음 안의 한 학생 근거 문장들 */
export function studentReasonTexts(exchange, studentId, names, unit) {
  const reasons = exchange?.reasons ?? [];
  if (!reasons.length) return [MANUAL_CHANGE_TEXT];
  if (exchange.roles?.[studentId] === 'counterpart') return [counterpartText(unit)];
  const own = reasons.filter((r) => r.studentIds?.includes(studentId));
  const list = own.length ? own : reasons.filter((r) => !r.studentIds?.length);
  const texts = [...new Set((list.length ? list : reasons).map((r) => repairReasonText(r, names)))];
  return texts;
}

/**
 * compareToBase 결과 → [{ studentId, reason }] (현황판 학생별 표와 교사용 엑셀 '변경 내역'이 같은 문장을 쓴다).
 * @param {object} criteria resolveCriteria 결과(academicUnit 만 읽음)
 */
export function changeRowsOf(comparison, names, criteria = null) {
  const unit = criteria?.academicUnit ?? null;
  const out = [];
  const seen = new Set();
  for (const ex of comparison?.exchanges ?? []) {
    for (const id of ex.studentIds ?? []) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ studentId: id, reason: studentReasonTexts(ex, id, names, unit).join(' ') });
    }
  }
  for (const m of comparison?.movedStudents ?? []) if (!seen.has(m.studentId)) out.push({ studentId: m.studentId, reason: MANUAL_CHANGE_TEXT });
  return out;
}

export const EXCHANGE_KIND_TEXT = Object.freeze({ swap: '맞교환', cycle: '순환 교환', chain: '연쇄 이동', move: '이동' });

export function sumBurdenText(w, cls) {
  const why = w.negativeExcess && w.netShortfall ? '음의 합계가 크고 종합이 낮습니다'
    : w.negativeExcess ? '음의 합계가 큽니다' : '종합이 낮습니다';
  return `${cls}은 고르게 나눴을 때보다 ${why}.`;
}

export function burdenCriteriaText(criteria) {
  return `반 인원에 비례해 고르게 나눴을 때보다 −3·−4 학생 수나 음(−) 등급 학생 수가 많은지 봅니다. 음의 합계가 ${NEGATIVE_TOLERANCE}점 넘게 크거나 음 등급 학생이 있는 반의 종합 점수가 ${criteria?.netTolerance ?? DEFAULT_NET_TOLERANCE}점 넘게 낮으면 합계 부담을 한 건 셉니다.`;
}

/** 보정 기준 한 줄 요약(교사가 정한 값 + 자동 기본값을 푼 실제 숫자). */
export function criteriaSummaryText(criteria, settings) {
  const parts = [];
  const tol = (v, what) => (v ? `${what} ±${v}명까지` : `${what} 그대로`);
  parts.push(tol(criteria?.sizeTolerance ?? 0, '반별 인원'));
  parts.push(tol(criteria?.genderTolerance ?? 0, '남녀 수'));
  const w = academicWord(criteria?.academicUnit);
  if (w) {
    if (settings?.limitAcademic === false) parts.push(`반 평균 ${w} 제한 없음`);
    else if (isNum(criteria?.academicTolerance)) parts.push(`반 평균 ${academicSubject(criteria.academicUnit)} ${fmtTol(criteria.academicTolerance, criteria.academicUnit)} 넘게 달라지지 않게`);
  }
  const extra = (criteria?.resolvePreferred || criteria?.relieveBurden) ? criteria?.softMoveBudget ?? 0 : 0;
  if (criteria?.relieveBurden) parts.push(`종합점수 쏠림 판단 기준 ${criteria.netTolerance ?? DEFAULT_NET_TOLERANCE}점`);
  parts.push(extra ? `권장 조건·지도 부담을 덜려고 최대 ${extra}명 더 옮김` : '권장 조건·지도 부담 때문에 더 옮기지 않음');
  return parts.join(' · ');
}

/**
 * 가정 계산(whatIf.change) 한 건 → "반 인원·남녀 수를 ±1명까지 허용하면" 같은 조건 문장.
 * [F3] 인원 허용 폭을 넓히면 남녀 수 허용 폭도 같이 넓어지므로(D-016) 둘을 함께 쓴다. 옛 표현 { academicTolerance:null } = 평균 제한 해제.
 * [F4] 지금 남녀 수 허용 폭(settings.genderTolerance)이 가정의 인원 허용 폭보다 크면 실제로 적용하는 값을 그대로 쓴다.
 */
export function whatIfChangeText(change, unit, settings = null) {
  const c = change ?? {};
  const out = [];
  const gender = isNum(c.genderTolerance) ? null : (isNum(settings?.genderTolerance) ? settings.genderTolerance : null);
  if (isNum(c.sizeTolerance) && gender !== null && gender > c.sizeTolerance) out.push(`반 인원을 ±${c.sizeTolerance}명까지 허용하면(남녀 수는 지금처럼 ±${gender}명)`);
  else if (isNum(c.sizeTolerance)) out.push(`반 인원·남녀 수를 ±${c.sizeTolerance}명까지 허용하면`);
  if (isNum(c.genderTolerance)) out.push(`남녀 수를 ±${c.genderTolerance}명까지 허용하면`);
  const w = academicWord(unit) ?? '성적';
  if (c.limitAcademic === false || (Object.prototype.hasOwnProperty.call(c, 'academicTolerance') && c.academicTolerance === null)) out.push('반 평균 제한을 두지 않으면');
  else if (isNum(c.academicTolerance)) out.push(`반 평균 ${w} 허용 폭을 ${fmtTol(c.academicTolerance, unit)}로 넓히면`);
  return out.join(', ') || '기준을 바꾸면';
}
export function whatIfResultText(w) {
  if (w?.status === 'REPAIRED') return isNum(w.movedCount) ? `학생 ${w.movedCount}명을 옮겨 풀 수 있습니다.` : '풀 수 있습니다.';
  if (w?.status === 'BLOCKED_BY_CRITERIA') return '그래도 풀 수 없습니다.';
  return '시간 안에 확인하지 못했습니다.';
}
/** 가정 계산 한 건 → 한 문장("반 인원·남녀 수를 ±1명까지 허용하면 학생 4명을 옮겨 풀 수 있습니다.") */
export function whatIfLineText(w, unit, settings = null) { return `${whatIfChangeText(w?.change, unit, settings)} ${whatIfResultText(w)}`; }

// ---------------------------------------------------------------------------
// [F3] 보정 기준 안내 · 결과 문장 고르기(화면은 이 함수들이 고른 문장만 쓴다)
// ---------------------------------------------------------------------------

/**
 * [D-016] 실제로 적용하는 남녀 수 허용 폭은 max(남녀 수, 인원). 교사가 고른 값보다 넓어졌으면 그 까닭 한 문장, 아니면 null.
 * @param {object|null} criteria resolveCriteria 결과(없으면 settings 로 같은 규칙을 계산)
 * @param {object} settings 교사가 저장한 보정 기준
 */
export function genderToleranceNote(criteria, settings = null) {
  const size = isNum(criteria?.sizeTolerance) ? criteria.sizeTolerance : (isNum(settings?.sizeTolerance) ? settings.sizeTolerance : 0);
  const requested = isNum(criteria?.requested?.genderTolerance) ? criteria.requested.genderTolerance : (isNum(settings?.genderTolerance) ? settings.genderTolerance : 0);
  const applied = isNum(criteria?.genderTolerance) ? criteria.genderTolerance : Math.max(requested, size);
  if (applied === requested) return null;
  return `반 인원을 ±${size}명까지 허용하면 남녀 수도 ±${size}명까지 달라질 수 있어, 남녀 수 허용 폭도 ±${applied}명으로 적용합니다.`;
}
export const CRITERIA_INVALID_TEXT = '저장된 기준 값이 올바르지 않아 기본값으로 계산했습니다. 아래 기준을 확인해 주세요.';
/** criteria.invalid 에 항목이 있으면 안내 문장, 없으면 null */
export function criteriaInvalidText(criteria) { return criteria?.invalid?.length ? CRITERIA_INVALID_TEXT : null; }

/** 건너뜀 한 건의 코드. 엔진은 글자('BUDGET')와 { code:'TIME_LIMIT' }를 섞어 보내거나 { code } 로만 보낸다 — 둘 다 받는다. */
export const skippedCode = (x) => (typeof x === 'string' ? x : x?.code ?? null);
/** 2단계(권장 조건·지도 부담 완화)를 시간이 모자라 끝까지 못 했는지. */
export function softTimeLimited(stages) {
  return (stages?.soft?.skipped ?? []).some((x) => skippedCode(x) === 'TIME_LIMIT');
}
export function burdenBudgetText(stages, criteria, remaining) {
  if (!remaining || !criteria?.relieveBurden || !stages?.soft?.skipped?.some(x => skippedCode(x) === 'BUDGET')) return '';
  return `추가 이동 한도를 다 써서 지도 부담 쏠림 ${remaining}개 반이 남았습니다. 한도를 늘려 다시 돌리면 더 줄일 수 있는지 확인해 보세요.`;
}
export const SOFT_TIME_LIMIT_TEXT = '시간이 모자라 권장 조건·지도 부담 완화는 끝까지 해 보지 못했습니다.';

/**
 * 이동 인원 문장. 확인되지 않은 것을 '가장 적은'이라고 단정하지 않는다.
 * @param {object} m { status, proven, tieBreakProven, movedCount, hardMovedCount }
 * @returns {string[]} 문장 목록(빈 배열이면 보일 것 없음)
 */
export function repairMinimalityLines(m) {
  if (!m) return [];
  if (m.status === 'NO_CHANGE_NEEDED') return ['기초 배정안에 꼭 고쳐야 할 문제가 없어 아무도 옮기지 않았습니다.'];
  const total = isNum(m.movedCount) ? m.movedCount : 0;
  const hard = Number.isInteger(m.hardMovedCount) ? m.hardMovedCount : total;
  const out = [];
  if (m.proven === true) {
    out.push(`꼭 고쳐야 할 문제를 푸는 데 필요한 가장 적은 이동(${hard}명)임이 계산으로 확인되었습니다.`);
    if (m.tieBreakProven === false) out.push('같은 인원을 옮기는 여러 방법 가운데 가장 좋은 것인지는 시간 안에 다 비교하지 못했습니다.');
  } else {
    // [F4] 확인되지 않은 결과에는 '가장 적은'·'최소'를 쓰지 않는다.
    out.push(`꼭 고쳐야 할 문제를 푸는 데 ${hard}명을 옮겼습니다. 이보다 적게 옮기는 방법이 없는지는 확인하지 못했습니다.`);
  }
  if (total > hard) out.push(`그다음 권장 조건이나 반별 균형을 위해 ${total - hard}명을 더 옮겼습니다.`);
  return out;
}

const groupPairText = (c, names) => (c.groups ?? []).map((ids) => listNames(ids, names)).join(' ↔ ');

/** 필수 조건 하나(보정 엔진 diagnosis.conflicts 한 건) → 학생 이름·관계 종류·반 고정·정원을 담은 한 줄 */
export function repairConditionText(c, names) {
  const who = c?.studentIds?.length ? listNames(c.studentIds, names) : '';
  const cls = (id) => (id ? names.cls(id) : '');
  switch (c?.kind ?? c?.code) {
    case 'MUST_SEPARATE': return `${who}: 꼭 다른 반이어야 함(필수 분리)`;
    case 'SEPARATE_GROUPS': return `${groupPairText(c, names)}: 그룹 대 그룹으로 꼭 다른 반이어야 함`;
    case 'SEPARATE_GROUPS_VIOLATION': return `${groupPairText(c, names)}: 그룹 대 그룹으로 꼭 다른 반이어야 하는데 같은 반인 학생이 있습니다.`;
    case 'MUST_TOGETHER': return `${who}: 꼭 같은 반이어야 함(필수 동반)`;
    case 'FIXED': return `${who}: ${cls(c.classId ?? c.classIds?.[0]) || '정한 반'}에 고정(학급 고정)`;
    case 'CAPACITY': {
      const r = /(\d+)\D+(\d+)명/.exec(String(c?.text ?? ''));
      return `${cls(c.classId ?? c.classIds?.[0]) || '한 반'} 정원${r ? `(${r[1]}~${r[2]}명)` : ''}`;
    }
    case 'GENDER_RULE': return '반마다 꼭 지킬 남녀 수 범위(필수 성비)';
    default: return repairConflictText(c, names);
  }
}

/** 부딪친 조건 하나 → "선생님이 결정할 일" 문장(학생은 반·번호와 함께). 프로그램은 대신 정하지 않는다. */
export function repairDecisionText(c, names) {
  const who = c?.studentIds?.length ? listNames(c.studentIds, names) : '';
  const cls = (id) => (id ? names.cls(id) : '');
  switch (c?.kind ?? c?.code) {
    case 'MUST_SEPARATE': return `${who}: '꼭 다른 반'을 '되도록 다른 반'으로 낮출지 정해 주세요.`;
    case 'SEPARATE_GROUPS': return `${groupPairText(c, names)}: '그룹 대 그룹 꼭 다른 반' 관계를 지우거나 그룹의 학생을 줄일지 정해 주세요.`;
    case 'MUST_TOGETHER': return `${who}: '꼭 같은 반'을 '되도록 같은 반'으로 낮출지 정해 주세요.`;
    case 'FIXED': return `${who}: ${cls(c.classId ?? c.classIds?.[0]) || '정한 반'} 고정을 풀지 정해 주세요.`;
    case 'CAPACITY': return `${cls(c.classId ?? c.classIds?.[0]) || '해당 반'}: 정원을 바꿀지 정해 주세요(기초 반편성 파일을 고쳐 다시 가져와야 합니다).`;
    case 'GENDER_RULE': return '반마다 꼭 지킬 남녀 수 범위를 넓힐지 정해 주세요.';
    default: return null;
  }
}

/**
 * INFEASIBLE 진단 → 화면에 보일 묶음.
 * → { partial, conditions:[문장], decisions:[문장], baseViolations:[문장], settingKinds:Set('class'|'relation') }
 * 프로그램은 어느 조건도 대신 풀지 않는다(설정 화면으로 가는 단추까지만).
 */
export function infeasibleView(diagnosis, names) {
  const d = diagnosis ?? {};
  const uniq = (list) => [...new Set(list.filter(Boolean))];
  const conflicts = d.conflicts ?? [];
  const settingKinds = new Set();
  for (const c of conflicts) {
    const k = c?.kind ?? c?.code;
    if (k === 'MUST_SEPARATE' || k === 'MUST_TOGETHER' || k === 'SEPARATE_GROUPS') settingKinds.add('relation');
    else settingKinds.add('class');
  }
  return {
    partial: d.partial === true,
    conditions: uniq(conflicts.map((c) => repairConditionText(c, names))),
    decisions: uniq(conflicts.map((c) => repairDecisionText(c, names)).concat(conflicts.length ? [] : (d.teacherDecisions ?? []).map((t) => t?.text))),
    baseViolations: violationLines(d.baseViolations ?? [], names),
    settingKinds,
  };
}
export const INFEASIBLE_PARTIAL_TEXT = '원인을 더 좁히지 못했습니다. 아래 조건들 가운데 일부가 서로 부딪칩니다.';

/** 보정 기준 이탈 한 건 → 문장 */
export function criteriaViolationText(v, names, unit) {
  const cls = names.cls(v?.classId);
  if (v?.code === 'SIZE_TOLERANCE') return `${cls} 인원이 기초 배정보다 ${isNum(v.value) ? `${v.value}명` : ''} 달라져 허용 폭(±${v.limit}명)을 넘었습니다.`;
  if (v?.code === 'MALE_TOLERANCE') return `${cls} 남학생 수가 기초 배정보다 ${isNum(v.value) ? `${v.value}명` : ''} 달라져 허용 폭(±${v.limit}명)을 넘었습니다.`;
  if (v?.code === 'FEMALE_TOLERANCE') return `${cls} 여학생 수가 기초 배정보다 ${isNum(v.value) ? `${v.value}명` : ''} 달라져 허용 폭(±${v.limit}명)을 넘었습니다.`;
  if (v?.code === 'ACADEMIC_TOLERANCE') return `${cls} 반 평균 ${academicSubject(unit)} 허용 폭(${fmtTol(v.limit, unit)})보다 많이 달라졌습니다.`;
  return `${cls}이(가) 보정 기준을 벗어났습니다.`;
}

/** [F6] 직접 고치기 미리보기(보정 방식): 이 변경을 하면 보정 기준을 벗어나게 되는 곳 한 건 → 문장 */
export function criteriaPreviewText(v, names, unit) {
  const cls = names.cls(v?.classId);
  const by = isNum(v?.value) ? ` ${v.value}명` : '';
  if (v?.code === 'SIZE_TOLERANCE') return `${cls} 인원이 기초 배정보다${by} 달라져, 정해 둔 허용 폭(±${v.limit}명)을 벗어납니다.`;
  if (v?.code === 'MALE_TOLERANCE') return `${cls} 남학생 수가 기초 배정보다${by} 달라져, 정해 둔 허용 폭(±${v.limit}명)을 벗어납니다.`;
  if (v?.code === 'FEMALE_TOLERANCE') return `${cls} 여학생 수가 기초 배정보다${by} 달라져, 정해 둔 허용 폭(±${v.limit}명)을 벗어납니다.`;
  if (v?.code === 'ACADEMIC_TOLERANCE') return `${cls} 반 평균 ${academicSubject(unit)} 정해 둔 허용 폭(${fmtTol(v.limit, unit)})보다 많이 달라집니다.`;
  return `${cls}이(가) 보정 기준을 벗어납니다.`;
}
/** [F6] 직접 고치기 미리보기(보정 방식): 이 변경으로 새로 깨지는 권장 조건 한 쌍 → 문장 */
export function preferPreviewText(b, names) {
  const who = listNames(b?.studentIds, names);
  return b?.type === 'PREFER_SEPARATE'
    ? `${who}: 되도록 떨어뜨려 달라고 했는데(분리 권장) 같은 반${b.classIds?.[0] ? `(${names.cls(b.classIds[0])})` : ''}이 됩니다.`
    : `${who}: 되도록 함께 두어 달라고 했는데(동반 권장) 다른 반이 됩니다.`;
}
/** [F6] 이 변경으로 풀리는 것 한 줄(없으면 null). word: '교환' | '이동' */
export function repairPreviewResolvedText(rp, word) {
  const parts = [];
  if (rp?.criteria?.resolved?.length) parts.push(`보정 기준을 벗어난 곳 ${rp.criteria.resolved.length}건`);
  if (rp?.prefer?.resolved?.length) parts.push(`권장 조건 충돌 ${rp.prefer.resolved.length}건`);
  if (rp?.burden?.resolved?.length) parts.push(`지도 부담이 몰린 반 ${rp.burden.resolved.length}건`);
  return parts.length ? `이 ${word}으로 풀리는 것: ${parts.join(', ')}` : null;
}
/** [F6] 기초 배정과 달라지는 학생 수 a명 → b명 옆에 붙이는 안내 한 줄(경고가 아니라 안내) */
export function baseMovedHintText(before, after) {
  if (!isNum(before) || !isNum(after)) return '';
  if (after > before) return `기초 배정에서 ${after - before}명 더 달라집니다.`;
  if (after < before) return `기초 배정에 ${before - after}명 더 가까워집니다.`;
  return '기초 배정과 달라지는 학생 수는 그대로입니다.';
}

/** 깨진 권장 조건 한 쌍 → 문장. relationType 은 공동 편집 표의 관계 종류(남친/여친이면 까닭을 함께 적는다) */
export function preferBrokenText(b, names) {
  const who = listNames(b?.studentIds, names);
  return b?.type === 'PREFER_SEPARATE'
    ? `${who}: ${b.relationType === 'couple' ? '남친/여친이라 ' : ''}되도록 떨어뜨려 달라고 했는데(분리 권장) 같은 반${b.classIds?.[0] ? `(${names.cls(b.classIds[0])})` : ''}입니다.`
    : `${who}: 되도록 함께 두어 달라고 했는데(동반 권장) 다른 반${b?.classIds?.length ? `(${b.classIds.map(names.cls).join(', ')})` : ''}입니다.`;
}

/** 보정 엔진 diagnosis.conflicts 한 건 → 문장(엔진의 쉬운 문장 + 학생·반 이름) */
export function repairConflictText(c, names) {
  const who = c?.studentIds?.length ? `${listNames(c.studentIds, names)} — ` : '';
  const where = c?.classIds?.length && c.classIds.length <= 3 ? ` (${c.classIds.map(names.cls).join(', ')})` : '';
  return `${who}${c?.text ?? '관련 학생과 학급 설정을 확인해 주세요.'}${where}`;
}

// ---------------------------------------------------------------------------
// [F4] 최종 교차 검수(R4·R5) 반영 문장
// ---------------------------------------------------------------------------
const redo = (mode) => (mode === 'repair' ? '다시 보정해' : '다시 자동 편성해');
/** 계산하는 동안 입력이 바뀌어 결과를 버렸을 때 */
export const RUN_INPUT_CHANGED_TEXT = Object.freeze({
  repair: '계산하는 동안 자료가 바뀌어 결과를 쓰지 않았습니다. 다시 보정해 주세요.',
  full: '계산하는 동안 자료가 바뀌어 결과를 쓰지 않았습니다. 다시 자동 편성해 주세요.',
});
/** 수합 화면에 남은 끝난 결과가 지금 자료와 맞지 않을 때 */
export const RUN_RESULT_OUTDATED_TEXT = Object.freeze({
  repair: '자료가 바뀌었습니다. 다시 보정해 주세요.',
  full: '자료가 바뀌었습니다. 다시 자동 편성해 주세요.',
});
/** 확정 뒤 자료가 바뀐 안의 내보내기를 막을 때(화면 안내와 저장소 오류 문장 공통) */
export const EXPORT_BLOCKED_TEXT = Object.freeze({
  repair: '확정한 안이 지금 자료(기초 배정안·제출·보정 기준)와 맞지 않아 내려받을 수 없습니다. 수합 화면에서 다시 보정하고 다시 확정해 주세요.',
  full: '확정한 안이 지금 자료(제출·설정)와 맞지 않아 내려받을 수 없습니다. 수합 화면에서 다시 자동 편성하고 다시 확정해 주세요.',
});
/** 예전 학급 구성으로 만든 안 */
export function incompatiblePlanText(mode) { return `이 안은 예전 학급 구성으로 만든 안입니다. 수합 화면에서 ${redo(mode)} 주세요.`; }
/** 계산 중에는 입력을 바꾸지 않는다 */
export const RUNNING_LOCK_TEXT = '계산이 끝나거나 [취소]한 뒤에 바꿀 수 있습니다.';
export const MEASURE_CHOICE_NEEDED_TEXT = '이 파일에는 석차와 성적이 둘 다 있습니다. 무엇을 쓸지(석차로 / 성적으로 / 쓰지 않음) 먼저 골라 주세요.';
export const MODE_LOCKED_TEXT = "이미 편성안을 만들어 편성 방식을 바꿀 수 없습니다. 다른 방식으로 하려면 준비 화면 아래 '처음부터 새로 시작'에서 명단부터 새로 시작해 주세요.";
export const START_OVER_CONFIRM_TEXT = '지금까지의 명단·제출·편성안이 이 화면에서 지워집니다. 먼저 작업 파일로 저장해 두세요.';
export const START_OVER_DONE_TEXT = '처음부터 새로 시작합니다. 편성 방식을 고른 뒤 명단이나 기초 반편성 파일을 가져와 주세요.';

/** 반 평균 열·행 이름: 석차를 쓰면 '평균 석차', 그 밖에는 '성적 평균' */
export function academicMeanLabel(unit) { return unit === 'rank' ? '평균 석차' : '성적 평균'; }
/** 프로젝트의 성적 설정 → 'rank' | 'score' | null */
export function academicUnitOf(project) {
  const a = project?.academicSettings;
  if (a?.enabled !== true) return null;
  return a.direction === 'lower_better' ? 'rank' : 'score';
}

/**
 * 보정안 상단 설명 한 문장(S4). 필수 단계에서 옮긴 수와 그 뒤 더 옮긴 수를 구분한다. '가장 적은'이라고 단정하지 않는다.
 * @param {object} meta planMeta { status, movedCount, hardMovedCount }
 */
export function repairPlanSummaryText(meta) {
  if (meta?.status === 'NO_CHANGE_NEEDED') return '기초 배정안에 꼭 고쳐야 할 문제가 없어 기초 배정안 그대로인 안입니다.';
  const total = isNum(meta?.movedCount) ? meta.movedCount : 0;
  const hard = Number.isInteger(meta?.hardMovedCount) ? meta.hardMovedCount : total;
  if (total > hard && hard === 0) return `꼭 고쳐야 할 문제는 없었고, 권장 조건·지도 부담을 덜려고 ${total}명을 옮긴 보정안입니다. 나머지 배정은 그대로입니다.`;
  if (total > hard) return `꼭 고쳐야 할 문제를 풀고(${hard}명), 권장 조건·지도 부담을 덜려고 ${total - hard}명을 더 옮긴 보정안입니다. 나머지 배정은 그대로입니다.`;
  return `꼭 고쳐야 할 문제를 풀려고 ${hard}명을 옮긴 보정안입니다. 나머지 배정은 그대로입니다.`;
}

/**
 * 직접 고친 안(또는 그 복제본)에서 자동 보정 설명 앞에 붙일 문장. 자동 보정 직후와 같으면 null.
 * @param {{ edited:boolean, autoDiff:number|null }} info selectors.ctx 의 edited·autoDiff
 */
export function repairEditedNote(info) {
  if (!info?.edited) return null;
  return isNum(info.autoDiff) && info.autoDiff > 0
    ? `그 뒤 직접 ${info.autoDiff}명을 더 옮겼습니다(자동 보정 직후와 반이 달라진 학생 수, 지금 비교표 기준).`
    : '그 뒤 직접 고쳤습니다(지금 비교표 기준).';
}

/**
 * 반 평균 전후 칸(R4 #8). 반올림하면 같은 숫자인데 실제로는 달라졌으면 소수 둘째 자리까지,
 * 그래도 같으면 '거의 같음(0.1 미만)'. 원값이 같으면 same:true.
 * → { same:true, text } | { same:false, before, after } | { same:false, tiny:true, text }
 */
export function meanChangeCell(a, b) {
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  const f1 = (v) => (num(v) ? v.toFixed(1) : '—');
  if (a === b || (num(a) && num(b) && Math.abs(a - b) < 1e-9) || (!num(a) && !num(b))) return { same: true, text: f1(a) };
  if (!num(a) || !num(b) || f1(a) !== f1(b)) return { same: false, before: f1(a), after: f1(b) };
  const f2 = (v) => v.toFixed(2);
  if (f2(a) !== f2(b)) return { same: false, before: f2(a), after: f2(b) };
  return { same: false, tiny: true, text: `${f1(a)} (거의 같음, 0.1 미만)` };
}
