// teacherText.mjs — 계산 쪽(설정 검사·사전 점검·독립 검증기·엔진)의 오류를 교사 화면용 쉬운 문장으로 바꾼다.
// - 오류의 `message` 나 `code` 를 화면에 그대로 내지 않는다. 오류 종류(code)와 함께 온 값(학생·반·숫자)만 읽어 문장을 새로 만든다.
//   (message 안에는 내부 관계 키·학급 ID 같은 개발자 표현이 섞여 있을 수 있다.)
// - 모르는 종류가 와도 내부 표현 없이 쉬운 안내 문장으로 대신한다.
// - 순수 함수(브라우저·Node 공용). names = { student(id) → "1반 3번 김가상", cls(id) → "1반" }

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
      return `${who()}: 꼭 다른 반이어야 하는데(필수 분리) 같은 반${v.classId ? `(${names.cls(v.classId)})` : ''}에 있습니다.`;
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
