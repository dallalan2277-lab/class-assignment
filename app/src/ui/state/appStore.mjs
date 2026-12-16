// appStore.mjs — 화면 전체 상태와 동작을 한곳에 둔다.
// - 순수 ESM: 모듈 최상위에서 Preact·DOM·Worker 를 쓰지 않는다(Node 에서도 불러와 시험할 수 있음).
// - 학생 자료는 이 탭의 메모리에만 있다. 반별 비밀번호(classKeys)도 메모리 전용이며 작업 파일에 넣지 않는다.
// - 튜토리얼 체험: enterTutorialSandbox() 는 지금 상태를 통째로 따로 보관하고 가상 자료로 새 상태를 만든다.
//   exitTutorialSandbox() 는 보관한 상태를 그대로 되돌린다(체험 중에는 보관한 객체를 절대 건드리지 않는다).
import { validateProject, activeStudents, deepClone, canonicalJSON } from '../../core/schema/schema.mjs';
import { importRoster, buildProjectFromRoster } from '../../core/importers/roster.mjs';
import { importScores } from '../../core/importers/scores.mjs';
import { looksLikeXlsx } from '../../core/importers/tableParser.mjs';
import {
  Collector, buildClassPackage, createDraftSubmission, addRelation, markSubmitted, reviseSubmission, batchImportEncryptedSubmissions,
} from '../../core/collect/collector.mjs';
import { packClasspack, unpackClasspack, packWorkspace, unpackWorkspace, MIN_PASSWORD_LENGTH } from '../../core/crypto/crypto_pack.mjs';
import { toEngineInstance, DEFAULT_BALANCE } from '../../core/adapter/toEngineInstance.mjs';
import { validate, validateHard, balanceReport } from '../../core/validator/validator.mjs';
import { computeBundles } from '../../core/editor/bundles.mjs';
import { createSelection, toggleStudent, confirmSwitch, cancelSwitch, selectionToRequest } from '../../core/editor/selection.mjs';
import { buildSwap, buildMove, movesOf } from '../../core/editor/editOps.mjs';
import { previewOp } from '../../core/editor/preview.mjs';
import { createPlan, commitOp, undo, redo, canUndo, canRedo, clonePlan, confirmPlan } from '../../core/editor/history.mjs';
import { HostSession, ParticipantClient } from '../../core/sync/sync_protocol.mjs';
import { exportAssignment } from '../../core/exporters/excel.mjs';
import { BoardBroadcaster, makeBoardChannelName } from '../../transport/broadcast.mjs';
import { RtcHostHub, RtcPeerLink, decodeSignal, RTC_ERRORS, RTC_STATUS } from '../../transport/webrtc.mjs';
import { createDemoData } from './demoData.mjs';

export { MIN_PASSWORD_LENGTH };
export const LOBBY_CHANNEL = 'classAssign.lobby';
const UI_LABELS = 'UI_CLASS_LABELS';
export const PRIORITY_LEVELS = Object.freeze({ low: 0.5, normal: 1, high: 2 });
/** 균형 우선순위 묶음 → 엔진 가중치 이름 (05 §3.4 기본값에 배수를 곱한다) */
const PRIORITY_GROUPS = Object.freeze({
  gender: ['male'],
  life: ['pos', 'neg', 'P', 'N', 'g+3', 'g-3', 'g+2', 'g-2', 'g+1', 'g-1'],
  academic: ['acadDev', 'acadTop', 'acadMid', 'acadLow', 'acadMissing'],
  origin: ['from'],
});

// ---------------------------------------------------------------------------
// 상태 그릇
// ---------------------------------------------------------------------------
function blankState() {
  return {
    rev: 0,
    role: null,            // 'coordinator' | 'homeroom' | 'participant' | 'board'
    screen: 'S0',
    notice: null,          // { kind:'info'|'ok'|'warn'|'error', text, at }
    busy: null,            // 오래 걸리는 일 안내 문장
    helpOpen: false,
    // 담당자
    project: null, projectErrors: [], rosterImport: null, scoresImport: null, studentNoById: {},
    packs: [], keyMode: 'perClass', classKeys: {}, commonKey: '',
    collector: null, importReport: null, pendingFiles: [],
    run: { status: 'idle' },
    generations: [], plans: {}, planOrder: [], planMeta: {}, activePlanId: null, cards: {}, settingsChanged: false,
    selection: createSelection(), moveTarget: null, lastChanged: null, changeLog: [],
    council: null,
    finalCheck: null,
    // 담임
    homeroom: null,        // { pkg, draft, selectedId, dirty, savedNote }
    // 협의회 참여 교사
    participant: null,
    // 튜토리얼
    tutorial: null,        // { active:true, track }
    tourRequest: null,     // { kind, screen, at } — TourOverlay 가 읽는다
  };
}

const listeners = new Set();
let state = blankState();
let stash = null;       // 튜토리얼 동안 보관하는 실제 작업 상태
let epoch = 0;          // 상태가 통째로 바뀔 때마다 +1 (늦게 온 응답이 다른 상태에 들어가지 않게)
let seq = 0;
let tourHandler = null;

function emit() { for (const fn of [...listeners]) { try { fn(state); } catch { /* 화면 오류가 저장소를 멈추지 않게 */ } } }
function set(patch) { state = { ...state, ...patch, rev: state.rev + 1 }; emit(); }
const touch = () => set({});
function say(kind, text) { set({ notice: { kind, text, at: Date.now() } }); }
const uid = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const errText = (e) => String(e?.message || e || '알 수 없는 오류');

// ---------------------------------------------------------------------------
// 엑셀 도구(SheetJS)는 필요할 때만 불러온다 — 외부 요청 없음(앱에 함께 들어 있는 파일)
// ---------------------------------------------------------------------------
let xlsxPromise = null;
export function loadXlsx() {
  if (!xlsxPromise) xlsxPromise = import('xlsx').catch((e) => { xlsxPromise = null; throw e; });
  return xlsxPromise;
}

// ---------------------------------------------------------------------------
// 엔진 Worker
// ---------------------------------------------------------------------------
let engineFactory = () => new Worker(new URL('../../worker/engine.worker.mjs', import.meta.url), { type: 'module' });
let engine = null;
/** 시험용: Worker 대신 { postMessage, terminate, onmessage, onerror } 모양의 객체를 만들어 주는 함수를 끼운다. */
export function setEngineFactory(fn) { killEngine(); engineFactory = fn; }

function getEngine() {
  if (engine) return engine;
  const worker = engineFactory();
  const e = { worker, handlers: new Map(), ready: null };
  e.ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('계산 도구가 시작되지 않았습니다. 화면을 새로 고친 뒤 다시 해 주세요.')), 20000);
    worker.onmessage = (ev) => {
      const m = ev.data;
      if (m?.type === 'READY') { clearTimeout(timer); resolve(); return; }
      e.handlers.get(m?.requestId)?.(m);
    };
    worker.onerror = (ev) => {
      clearTimeout(timer);
      const err = { type: 'ERROR', error: { code: 'WORKER_ERROR', message: ev?.message || '계산 도구에서 오류가 났습니다.' } };
      reject(new Error(err.error.message));
      for (const h of [...e.handlers.values()]) h(err);
    };
  });
  e.ready.catch(() => {});
  engine = e;
  return e;
}
function killEngine() {
  if (!engine) return;
  try { engine.worker.terminate(); } catch { /* 이미 끝남 */ }
  engine = null;
}
/** Worker 에 한 번 묻고 한 번 답을 받는 요청(VALIDATE·EXPLAIN_DEVIATIONS). */
async function askEngine(msg, doneTypes) {
  const e = getEngine();
  await e.ready;
  const requestId = `q-${++seq}`;
  return new Promise((resolve, reject) => {
    e.handlers.set(requestId, (m) => {
      if (m.type === 'ERROR') { e.handlers.delete(requestId); reject(new Error(m.error?.message)); }
      else if (doneTypes.includes(m.type)) { e.handlers.delete(requestId); resolve(m); }
    });
    e.worker.postMessage({ ...msg, requestId });
  });
}

// ---------------------------------------------------------------------------
// 읽기 도우미(선택자) — 화면이 그대로 부른다
// ---------------------------------------------------------------------------
const instCache = new WeakMap();   // snapshot → { project, r, bundles }
const reportCache = new WeakMap(); // plan → { instance, hard, report }
const previewCache = { key: null, value: null };

function instanceOf(s, snapshot) {
  let c = instCache.get(snapshot);
  if (!c || c.project !== s.collector.project) {
    const r = toEngineInstance(s.collector.project, snapshot);
    c = { project: s.collector.project, r, bundles: r.ok ? computeBundles(r.instance) : null };
    instCache.set(snapshot, c);
  }
  return c;
}

/** 편성안 하나를 다루는 데 필요한 묶음: { plan, snapshot, instance, bundles, stale, staleReasons, meta } */
function ctxOf(s = state, planId = s.activePlanId) {
  const plan = s.plans[planId];
  if (!plan || !s.collector) return null;
  const snapshot = s.collector.snapshots.get(plan.snapshotId);
  if (!snapshot) return null;
  const c = instanceOf(s, snapshot);
  if (!c.r.ok) return null;
  const st = s.collector.getPlanStatus(planId);
  return {
    plan, snapshot, instance: c.r.instance, bundles: c.bundles,
    stale: !!st?.isStale || s.settingsChanged, staleReasons: st?.staleReasons ?? [], settingsChanged: s.settingsChanged,
    meta: s.planMeta[planId] ?? { label: planId },
  };
}

/** 독립 검증기로 다시 계산한 편성안 지표 { hard, report } */
function reportOf(s = state, planId = s.activePlanId) {
  const c = ctxOf(s, planId);
  if (!c) return null;
  let r = reportCache.get(c.plan);
  if (!r || r.instance !== c.instance) {
    const hard = validateHard(c.instance, c.plan.assignment);
    r = { instance: c.instance, hard, report: balanceReport(c.instance, c.plan.assignment, { hard }) };
    reportCache.set(c.plan, r);
  }
  return r;
}

function currentOp(s = state) {
  const c = ctxOf(s);
  if (!c) return null;
  const req = selectionToRequest(s.selection, { moveToClassId: s.moveTarget });
  if (!req) return null;
  return req.command === 'MOVE'
    ? buildMove(c.plan.assignment, c.bundles, req.sideAIds, req.toClassId)
    : buildSwap(c.plan.assignment, c.bundles, req.sideAIds, req.sideBIds);
}

/** 지금 고른 학생들로 만든 미리보기: null(고른 것 없음) | { built:{ok:false,message} } | { built, op, preview } */
function previewOf(s = state) {
  const c = ctxOf(s);
  if (!c) return null;
  if (previewCache.key && previewCache.key[0] === c.plan && previewCache.key[1] === s.selection && previewCache.key[2] === s.moveTarget) return previewCache.value;
  const built = currentOp(s);
  let value = null;
  if (built && !built.ok) value = { built };
  else if (built) value = { built, op: built.op, preview: previewOp(c.instance, c.plan.assignment, built.op) };
  previewCache.key = [c.plan, s.selection, s.moveTarget];
  previewCache.value = value;
  return value;
}

function labelsOf(project) {
  const current = new Map((project?.currentClasses ?? []).map((c) => [c.currentClassId, c.label]));
  const target = new Map((project?.targetClassSettings?.classes ?? []).map((c) => [c.classId, c.name || c.classId]));
  return { current: (id) => current.get(id) ?? id, target: (id) => target.get(id) ?? id };
}

function historyFlags(s = state) {
  const c = ctxOf(s);
  if (!c) return { canUndo: false, canRedo: false };
  if (s.council && s.council.planId === c.plan.planId) return { canUndo: s.council.host._undoStack.length > 0, canRedo: s.council.host._redoStack.length > 0 };
  return { canUndo: canUndo(c.plan), canRedo: canRedo(c.plan) };
}

export const selectors = { ctx: ctxOf, report: reportOf, preview: previewOf, labels: labelsOf, history: historyFlags };

// ---------------------------------------------------------------------------
// 공통 동작
// ---------------------------------------------------------------------------
function go(screen) { set({ screen, notice: null, helpOpen: false }); }
function setRole(role) {
  const first = { coordinator: state.project ? (state.planOrder.length ? 'S4' : 'S3') : 'S1', homeroom: 'S2', participant: 'S7', board: 'S8' }[role] ?? 'S0';
  set({ role, screen: first, notice: null, helpOpen: false });
}
function goHome() { set({ role: null, screen: 'S0', notice: null, helpOpen: false }); }
function clearNotice() { if (state.notice) set({ notice: null }); }
function toggleHelp() { set({ helpOpen: !state.helpOpen }); }

/** 브라우저 내려받기(서버로 보내지 않음). */
export function downloadBytes(bytes, fileName, mimeType = 'application/octet-stream') {
  if (typeof document === 'undefined') return false;
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const a = document.createElement('a');
  a.href = url; a.download = fileName; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return true;
}
export async function readFileBytes(file) { return new Uint8Array(await file.arrayBuffer()); }

// ---------------------------------------------------------------------------
// S1 · 프로젝트 준비
// ---------------------------------------------------------------------------
function defaultTargetSettings(students, k) {
  const n = students.filter((s) => s.excluded !== true).length;
  const classIds = Array.from({ length: k }, (_, i) => `N${i + 1}`);
  const lo = Math.floor(n / k), hi = Math.ceil(n / k);
  return { classIds, classes: classIds.map((id, i) => ({ classId: id, name: `${i + 1}반`, minSize: lo, maxSize: hi })), genderRule: null };
}

function weightsFromPriorities(priorities) {
  const w = { ...DEFAULT_BALANCE.weights };
  for (const [group, names] of Object.entries(PRIORITY_GROUPS)) {
    const mul = PRIORITY_LEVELS[priorities?.[group]] ?? 1;
    for (const name of names) w[name] = DEFAULT_BALANCE.weights[name] * mul;
  }
  return w;
}

/**
 * 프로젝트를 바꾼다.
 * - 새 명단(resetAll)일 때만 수합·편성안을 처음부터 다시 시작한다.
 * - 그 밖의 설정 변경은 "설정 초안"으로 먼저 검사한다. 고칠 곳이 있으면 state.project(초안)와 오류만 바꾸고
 *   수합기(제출·결정)와 편성안은 마지막으로 맞았던 설정 그대로 둔다. 오류를 고치면 그때 수합기에 반영한다.
 * - 바뀐 설정으로 수합 자료를 다시 맞추지 못하면 바꾸지 않고 알린다(빈 수합기로 바꾸지 않는다).
 */
function commitProject(project, { resetAll = false } = {}) {
  const errors = validateProject(project);
  if (resetAll || !state.collector) {
    const collector = errors.length ? null : new Collector(project);
    const patch = { project, projectErrors: errors, collector, packs: [] };
    if (resetAll || !collector) Object.assign(patch, { plans: {}, planOrder: [], planMeta: {}, activePlanId: null, cards: {}, generations: [], settingsChanged: false, run: { status: 'idle' }, selection: createSelection(), moveTarget: null, finalCheck: null, importReport: null, pendingFiles: [] });
    set(patch);
    return { ok: errors.length === 0, errors };
  }
  const markChanged = state.planOrder.length ? { settingsChanged: true, finalCheck: null } : {};
  if (errors.length) {
    // 잘못된 초안: 수합기·편성안은 건드리지 않는다.
    set({ project, projectErrors: errors, packs: [], ...markChanged });
    return { ok: false, errors };
  }
  const ws = state.collector.toWorkspace();
  ws.project = deepClone(project);
  const r = Collector.fromWorkspace(ws);
  if (!r.ok) {
    say('error', '바꾼 설정으로는 지금까지 모은 제출 자료를 다시 맞출 수 없어 설정을 바꾸지 않았습니다. 모은 자료와 편성안은 그대로 있습니다.');
    return { ok: false, errors: [], code: 'COLLECTOR_REBUILD_FAILED' };
  }
  set({ project, projectErrors: [], collector: r.collector, packs: [], ...markChanged });
  return { ok: true, errors: [] };
}
function updateProject(mutator) {
  if (!state.project) return { ok: false };
  const next = deepClone(state.project);
  mutator(next);
  return commitProject(next);
}

async function importRosterInput(input, { mapping = null, fileName = null } = {}) {
  try {
    const bytes = input instanceof Uint8Array ? input : null;
    const XLSX = bytes && looksLikeXlsx(bytes) ? await loadXlsx() : null;
    const result = importRoster(input, { mapping, XLSX });
    set({ rosterImport: { result, input, fileName, mapping } });
    return result;
  } catch (e) { say('error', `명단을 읽지 못했습니다: ${errText(e)}`); return null; }
}

/** 가져온 명단을 프로젝트로 확정. 이미 프로젝트가 있으면 명단 버전을 올리고 수합·편성안을 처음부터 다시 시작한다. */
function applyRoster() {
  const imp = state.rosterImport?.result;
  if (!imp?.ok) return { ok: false };
  const prev = state.project;
  const k = prev?.targetClassSettings?.classIds?.length || Math.max(2, imp.currentClasses.length);
  const ver = prev ? `r${(Number(String(prev.rosterVersion).replace(/\D/g, '')) || 1) + 1}` : 'r1';
  // 성적은 따로 가져와 반영해야 켜진다(S1 의 '성적 미사용' 기본값과 같게). 비워 두면 엔진이 '성적 사용'으로 보므로 명시한다.
  const built = buildProjectFromRoster(imp, { projectId: prev?.projectId ?? uid('prj'), rosterVersion: ver, targetClassIds: [], academicSettings: { enabled: false } });
  const project = built.project;
  project.targetClassSettings = defaultTargetSettings(project.students, k);
  project.numberingRule = 'name_ko';
  if (prev?.balanceSettings) project.balanceSettings = deepClone(prev.balanceSettings);
  const r = commitProject(project, { resetAll: true });
  set({ studentNoById: imp.studentNoById ?? {}, scoresImport: null, classKeys: {}, commonKey: '' });
  if (r.ok) say('ok', `명단 ${imp.summary.active}명을 불러왔습니다(남 ${imp.summary.male}명, 여 ${imp.summary.female}명).`);
  return r;
}

async function importScoresInput(input, opts = {}) {
  if (!state.project) return null;
  try {
    const bytes = input instanceof Uint8Array ? input : null;
    const XLSX = bytes && looksLikeXlsx(bytes) ? await loadXlsx() : null;
    const result = importScores(input, {
      students: state.project.students, currentClasses: state.project.currentClasses, studentNoById: state.studentNoById, XLSX,
      subjects: opts.subjects ?? null, direction: opts.direction ?? 'higher_better', minSubjects: opts.minSubjects ?? null, mapping: opts.mapping ?? null,
    });
    set({ scoresImport: { result, input, fileName: opts.fileName ?? null, subjects: opts.subjects ?? null, direction: opts.direction ?? 'higher_better', minSubjects: opts.minSubjects ?? null } });
    return result;
  } catch (e) { say('error', `성적표를 읽지 못했습니다: ${errText(e)}`); return null; }
}
function applyScores() {
  const imp = state.scoresImport?.result;
  if (!imp?.academicSettings || !imp.students?.length) return { ok: false };
  const r = updateProject((p) => { p.students = deepClone(imp.students); p.academicSettings = deepClone(imp.academicSettings); });
  if (r.ok) say('ok', `성적을 반영했습니다(성적 있음 ${imp.summary.validScore}명, 성적 없음 ${imp.summary.missingScore}명 — 없음은 0점이 아닙니다).`);
  return r;
}
/** 성적을 쓰지 않기로 한다(가져온 성적도 지운다). 성적을 다시 쓰려면 성적표를 가져와 반영한다. */
function setAcademicOff() {
  return updateProject((p) => {
    p.academicSettings = { enabled: false };
    for (const s of p.students) { s.score = null; delete s.scores; }
  });
}

/** 반 수를 바꾸면 사라지는 새 반에 고정된 학생 목록 [{ studentId, targetClassId }] */
function fixedLostByClassCount(project, k) {
  const keep = new Set(Array.from({ length: k }, (_, i) => `N${i + 1}`));
  return (project?.fixedAssignments ?? []).filter((f) => !keep.has(f.targetClassId)).map((f) => ({ ...f }));
}
/**
 * 새 학급 수를 바꾼다. 고정은 교사 승인 없이 풀지 않는다:
 * 사라지는 반에 고정된 학생이 있으면 아무것도 바꾸지 않고 { ok:false, code:'FIXED_AFFECTED', affected, classCount } 를 돌려준다.
 * 교사가 학생마다 남는 새 반(classId) 또는 'release'(고정 풀기)를 정해 fixedDecisions 로 다시 부르면 그때 바꾼다.
 */
function setTargetClassCount(k, { fixedDecisions = null } = {}) {
  if (!state.project) return { ok: false };
  const n = Math.max(2, Math.min(30, Math.floor(Number(k) || 0)));
  const affected = fixedLostByClassCount(state.project, n);
  const newIds = new Set(Array.from({ length: n }, (_, i) => `N${i + 1}`));
  const decided = (f) => {
    const d = fixedDecisions?.[f.studentId];
    return d === 'release' || newIds.has(d);
  };
  if (affected.length && !affected.every(decided)) return { ok: false, code: 'FIXED_AFFECTED', affected, classCount: n };
  return updateProject((p) => {
    const rule = p.targetClassSettings?.genderRule ?? null;
    p.targetClassSettings = defaultTargetSettings(p.students, n);
    p.targetClassSettings.genderRule = rule;
    p.fixedAssignments = (p.fixedAssignments ?? []).flatMap((f) => {
      if (newIds.has(f.targetClassId)) return [f];
      const d = fixedDecisions[f.studentId];
      return d === 'release' ? [] : [{ ...f, targetClassId: d }];
    });
  });
}
function setTargetClass(classId, patch) {
  return updateProject((p) => {
    const c = p.targetClassSettings.classes.find((x) => x.classId === classId);
    if (c) Object.assign(c, patch);
  });
}
function setAllClassSizes(minSize, maxSize) {
  return updateProject((p) => { for (const c of p.targetClassSettings.classes) { c.minSize = minSize; c.maxSize = maxSize; } });
}
function setGenderRule(rule) { return updateProject((p) => { p.targetClassSettings.genderRule = rule; }); }
function setPriorities(priorities) {
  return updateProject((p) => { p.balanceSettings = { ...(p.balanceSettings ?? {}), priorities: { ...priorities }, weights: weightsFromPriorities(priorities) }; });
}
function addFixed(studentId, targetClassId) {
  return updateProject((p) => { p.fixedAssignments = [...(p.fixedAssignments ?? []).filter((f) => f.studentId !== studentId), { studentId, targetClassId }]; });
}
function removeFixed(studentId) {
  return updateProject((p) => { p.fixedAssignments = (p.fixedAssignments ?? []).filter((f) => f.studentId !== studentId); });
}

function setKeyMode(keyMode) { set({ keyMode }); }
function setClassKey(classId, value) { set({ classKeys: { ...state.classKeys, [classId]: value } }); }
function setCommonKey(value) { set({ commonKey: value }); }
const classNoOf = (label) => (String(label ?? '').match(/(\d+)\s*반/) ?? [])[1] ?? null;
function packFileName(project, cls, kind, version) {
  const grade = (String(cls.label ?? '').match(/(\d+)\s*학년/) ?? [])[1];
  const no = classNoOf(cls.label);
  const head = no ? `${grade ? `${grade}학년` : ''}${no}반` : String(cls.label ?? cls.currentClassId).replace(/\s+/g, '');
  return `${head}_${kind}_v${String(version).replace(/^\D+/, '') || version}.classpack`;
}

/** 학급별 배포 파일 만들기(암호화). 비밀번호는 메모리에만 두고 파일·작업 파일에 넣지 않는다. */
async function buildPacks() {
  const { project, keyMode, classKeys, commonKey } = state;
  if (!project || state.projectErrors.length) return { ok: false };
  const myEpoch = epoch;
  set({ busy: '학급별 배포 파일을 암호화하는 중입니다…' });
  try {
    const packs = [];
    for (const cls of project.currentClasses) {
      const key = keyMode === 'common' ? commonKey : classKeys[cls.currentClassId];
      const pkg = buildClassPackage(project, cls.currentClassId);
      const bytes = await packClasspack(pkg, key, { payloadType: 'ClassDistributionPackage' });
      packs.push({ classId: cls.currentClassId, label: cls.label, count: pkg.ownStudents.length, fileName: packFileName(project, cls, '배포', project.rosterVersion), bytes });
    }
    if (myEpoch !== epoch) return { ok: false };
    set({ packs, busy: null, notice: { kind: 'ok', text: `배포 파일 ${packs.length}개를 만들었습니다. 내려받아 각 담임 선생님께 전달하고, 비밀번호는 따로(전화·메신저) 알려 주세요.`, at: Date.now() } });
    return { ok: true };
  } catch (e) {
    if (myEpoch !== epoch) return { ok: false };
    set({ busy: null, notice: { kind: 'error', text: e?.code === 'WEAK_PASSWORD' ? `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.` : `배포 파일을 만들지 못했습니다: ${errText(e)}`, at: Date.now() } });
    return { ok: false };
  }
}
function downloadPack(classId) {
  const p = state.packs.find((x) => x.classId === classId);
  if (p) downloadBytes(p.bytes, p.fileName);
}

// ---------------------------------------------------------------------------
// S2 · 담임 입력
// ---------------------------------------------------------------------------
async function openHomeroomFile(bytes, key) {
  if (state.busy) { say('warn', `${state.busy} 이 일이 끝난 뒤에 다시 열어 주세요.`); return { ok: false, code: 'BUSY' }; }
  set({ busy: '파일을 여는 중입니다…' });
  const myEpoch = epoch;
  const r = await unpackClasspack(bytes, key);
  if (myEpoch !== epoch) return { ok: false };
  if (!r.ok) {
    const text = r.code === 'WRONG_PASSWORD' ? '비밀번호가 맞지 않습니다. 담당 선생님께 받은 비밀번호를 다시 확인해 주세요.'
      : r.code === 'TAMPERED_OR_CORRUPTED' ? '파일이 손상되었거나 바뀌었습니다. 파일을 다시 받아 주세요.'
        : '반편성 파일(.classpack)이 아니거나 열 수 없는 파일입니다.';
    set({ busy: null, notice: { kind: 'error', text, at: Date.now() } });
    return { ok: false, code: r.code };
  }
  if (r.header.payloadType === 'ClassDistributionPackage') {
    const pkg = r.payload;
    const draft = createDraftSubmission(pkg);
    const first = draft.evaluations.find((e) => !e.reviewed)?.studentId ?? draft.evaluations[0]?.studentId ?? null;
    set({ busy: null, homeroom: { pkg, draft, selectedId: first, dirty: false, savedNote: null }, notice: { kind: 'ok', text: `${pkg.classLabel} 명단 ${pkg.ownStudents.length}명을 열었습니다.`, at: Date.now() } });
    return { ok: true };
  }
  if (r.header.payloadType === 'HomeroomSubmission') {
    const hr = state.homeroom;
    const sub = r.payload;
    if (!hr) { set({ busy: null, notice: { kind: 'warn', text: '먼저 담당 선생님께 받은 배포 파일을 열어 주세요. 그다음에 저장해 둔 파일을 이어서 열 수 있습니다.', at: Date.now() } }); return { ok: false, code: 'NEED_PACKAGE' }; }
    if (sub.projectId !== hr.pkg.projectId || sub.rosterVersion !== hr.pkg.rosterVersion || sub.currentClassId !== hr.pkg.currentClassId) {
      set({ busy: null, notice: { kind: 'error', text: '지금 연 배포 파일과 다른 반(또는 다른 명단 버전)의 저장 파일입니다.', at: Date.now() } });
      return { ok: false, code: 'MISMATCH' };
    }
    const first = sub.evaluations.find((e) => !e.reviewed)?.studentId ?? sub.evaluations[0]?.studentId ?? null;
    set({ busy: null, homeroom: { ...hr, draft: sub, selectedId: first, dirty: false, savedNote: null }, notice: { kind: 'ok', text: `저장해 둔 입력(v${sub.submissionVersion})을 이어서 엽니다.`, at: Date.now() } });
    return { ok: true };
  }
  set({ busy: null, notice: { kind: 'error', text: '담임용 파일이 아닙니다(담당자 작업 파일입니다).', at: Date.now() } });
  return { ok: false, code: 'WRONG_PAYLOAD_TYPE' };
}

/** 제출한 뒤 다시 고치면 새 버전(+1)의 입력 중 자료로 바꾼다. */
function editableHomeroom() {
  const hr = state.homeroom;
  if (!hr) return null;
  // 파일을 만드는(암호화하는) 동안에는 입력을 받지 않는다 — 저장되는 파일과 화면 내용이 어긋나지 않게(화면도 함께 잠근다).
  if (state.busy) return null;
  const draft = hr.draft.status === 'submitted' ? reviseSubmission(hr.draft) : hr.draft;
  return { ...hr, draft, dirty: true, savedNote: null };
}
/** 저장 파일과 견줄 "입력 내용"(등급·검토 여부·관계)만 뽑는다. */
function inputOf(draft) {
  return { evaluations: draft?.evaluations ?? [], relations: draft?.relations ?? [] };
}
function finishHomeroom(hr) {
  hr.draft.reviewedCount = hr.draft.evaluations.filter((e) => e.reviewed).length;
  hr.draft.savedAt = new Date().toISOString();
  set({ homeroom: hr });
}
function selectHomeroomStudent(studentId) { if (state.homeroom) set({ homeroom: { ...state.homeroom, selectedId: studentId } }); }
/** 등급을 고르면 그 학생은 검토한 것으로 본다(값을 바꾸지 않고 확인만 할 때는 confirmGrade). */
function setGrade(studentId, grade) {
  const hr = editableHomeroom();
  const e = hr?.draft.evaluations.find((x) => x.studentId === studentId);
  if (!e) return;
  e.schoolLifeGrade = grade; e.reviewed = true;
  finishHomeroom(hr);
}
function confirmGrade(studentId, { advance = false } = {}) {
  const hr = editableHomeroom();
  const list = hr?.draft.evaluations ?? [];
  const i = list.findIndex((x) => x.studentId === studentId);
  if (i < 0) return;
  list[i].reviewed = true;
  if (advance) {
    const order = [...list.slice(i + 1), ...list.slice(0, i)];
    hr.selectedId = (order.find((x) => !x.reviewed) ?? list[Math.min(i + 1, list.length - 1)]).studentId;
  }
  finishHomeroom(hr);
}
function unreviewGrade(studentId) {
  const hr = editableHomeroom();
  const e = hr?.draft.evaluations.find((x) => x.studentId === studentId);
  if (!e) return;
  e.schoolLifeGrade = 0; e.reviewed = false;
  finishHomeroom(hr);
}
/** 미검토 학생을 모두 "0(일반)으로 확인"한다 — 화면에서 교사가 직접 확인한 뒤에만 부른다. */
function confirmAllUnreviewed() {
  const hr = editableHomeroom();
  if (!hr) return 0;
  let n = 0;
  for (const e of hr.draft.evaluations) if (!e.reviewed) { e.reviewed = true; n += 1; }
  finishHomeroom(hr);
  return n;
}
function addHomeroomRelation({ relationType, studentIds, relationReason }) {
  const hr = editableHomeroom();
  if (!hr) return { ok: false, code: state.busy ? 'BUSY' : 'NO_HOMEROOM' };
  const reason = String(relationReason ?? '').trim();
  const rel = addRelation(hr.draft, { relationType, studentIds, relationReason: reason || undefined });
  // 지웠다가 다시 넣어도 관계 ID 가 겹치지 않게 한다
  const used = new Set(hr.draft.relations.filter((r) => r !== rel).map((r) => r.relationId));
  let n = hr.draft.relations.length;
  while (used.has(rel.relationId)) { n += 1; rel.relationId = `${hr.draft.currentClassId}-r${n}`; }
  finishHomeroom(hr);
  return { ok: true, relation: rel };
}
function removeHomeroomRelation(relationId) {
  const hr = editableHomeroom();
  if (!hr) return;
  hr.draft.relations = hr.draft.relations.filter((r) => r.relationId !== relationId);
  finishHomeroom(hr);
}
/** 임시 저장(submit=false) 또는 제출 파일 내보내기(submit=true, 미검토가 있으면 거부). */
async function exportHomeroom(key, { submit = false } = {}) {
  const hr = state.homeroom;
  if (!hr) return { ok: false };
  if (state.busy) return { ok: false, code: 'BUSY' };
  if (!key || key.length < MIN_PASSWORD_LENGTH) { say('error', `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`); return { ok: false, code: 'WEAK_PASSWORD' }; }
  const draft = deepClone(hr.draft);
  const startInput = deepClone(hr.draft);
  draft.reviewedCount = draft.evaluations.filter((e) => e.reviewed).length;
  draft.savedAt = new Date().toISOString();
  if (submit && draft.status !== 'submitted') {
    const r = markSubmitted(draft);
    if (!r.ok) { say('warn', `아직 검토하지 않은 학생이 ${r.unreviewed.length}명 있어 제출 파일을 만들 수 없습니다.`); return { ok: false, code: r.code, unreviewed: r.unreviewed }; }
  }
  const myEpoch = epoch;
  set({ busy: '파일을 암호화하는 중입니다…' });
  try {
    const bytes = await packClasspack(draft, key, { payloadType: 'HomeroomSubmission' });
    if (myEpoch !== epoch) return { ok: false };
    const cls = { label: hr.pkg.classLabel, currentClassId: hr.pkg.currentClassId };
    const fileName = packFileName(null, cls, submit ? '제출' : '임시저장', draft.submissionVersion);
    downloadBytes(bytes, fileName);
    const savedText = submit ? `제출 파일 ${fileName} 을(를) 내려받았습니다. 담당 선생님께 전달해 주세요.` : `임시 저장 파일 ${fileName} 을(를) 내려받았습니다.`;
    // 저장을 시작할 때의 입력이 지금도 그대로일 때만 "저장됨"으로 바꾼다. 그사이 고른 학생 같은 화면 상태는 지금 것을 그대로 둔다.
    // (입력은 암호화 동안 잠겨 있지만, 혹시 그사이 입력이 바뀌었거나 다른 파일을 열었다면 그 내용을 덮어쓰지 않고 '저장 안 됨' 표시도 지우지 않는다.)
    const now = state.homeroom;
    const unchanged = !!now && now.pkg === hr.pkg && now.draft === hr.draft && canonicalJSON(inputOf(now.draft)) === canonicalJSON(inputOf(startInput));
    if (unchanged) {
      set({ busy: null, homeroom: { ...now, draft, dirty: false, savedNote: { submit, fileName, at: Date.now() } }, notice: { kind: 'ok', text: savedText, at: Date.now() } });
    } else if (now && now.pkg === hr.pkg) {
      // 같은 반 입력이 그사이 바뀌었다: 바뀐 입력을 그대로 두고 '저장 안 됨'으로 남긴다.
      // 제출 파일은 이미 그 버전 번호로 나갔으므로, 남은 입력은 다음 버전으로 올려 같은 번호·다른 내용 파일이 생기지 않게 한다.
      const bump = submit && now.draft.status !== 'submitted' && now.draft.submissionVersion === draft.submissionVersion;
      const liveDraft = bump ? { ...now.draft, submissionVersion: draft.submissionVersion + 1 } : now.draft;
      set({ busy: null, homeroom: { ...now, draft: liveDraft, dirty: true, savedNote: null }, notice: { kind: 'warn', text: `${savedText} 다만 파일을 만드는 동안 바뀐 입력은 이 파일에 들어 있지 않습니다. 다시 저장해 주세요.`, at: Date.now() } });
    } else {
      set({ busy: null, notice: { kind: 'ok', text: savedText, at: Date.now() } });
    }
    return { ok: true, fileName, bytes, unchanged };
  } catch (e) {
    if (myEpoch === epoch) set({ busy: null, notice: { kind: 'error', text: `파일을 만들지 못했습니다: ${errText(e)}`, at: Date.now() } });
    return { ok: false };
  }
}
function closeHomeroom() { set({ homeroom: null }); }

// ---------------------------------------------------------------------------
// S3 · 수합과 원클릭 편성
// ---------------------------------------------------------------------------
/** 제출 파일 여러 개를 한 번에 연다. 열리지 않은 파일은 pendingFiles 로 남겨 파일별 비밀번호를 받는다. */
async function importSubmissionFiles(files, { fileKeys = null } = {}) {
  const { collector } = state;
  if (!collector) return null;
  const myEpoch = epoch;
  set({ busy: `제출 파일 ${files.length}개를 여는 중입니다…` });
  try {
    const res = await batchImportEncryptedSubmissions({
      files, collector,
      classPasswords: state.keyMode === 'perClass' ? state.classKeys : null,
      commonPassword: state.keyMode === 'common' ? state.commonKey : null,
      filePasswords: fileKeys,
    });
    if (myEpoch !== epoch) return null;
    const stillNeeded = new Set(res.needsPassword);
    const prev = state.importReport?.report ?? [];
    const names = new Set(res.report.map((r) => r.file));
    set({
      busy: null,
      importReport: { report: [...prev.filter((r) => !names.has(r.file)), ...res.report], summary: res.summary, at: Date.now() },
      pendingFiles: [...state.pendingFiles.filter((f) => !names.has(f.name)), ...files.filter((f) => stillNeeded.has(f.name))],
      finalCheck: null,
    });
    return res;
  } catch (e) {
    if (myEpoch === epoch) set({ busy: null, notice: { kind: 'error', text: `제출 파일을 열지 못했습니다: ${errText(e)}`, at: Date.now() } });
    return null;
  }
}
function retryPendingFiles(fileKeys) {
  const files = state.pendingFiles.filter((f) => typeof fileKeys[f.name] === 'string' && fileKeys[f.name].length);
  return files.length ? importSubmissionFiles(files, { fileKeys }) : null;
}
function dropPendingFile(name) { set({ pendingFiles: state.pendingFiles.filter((f) => f.name !== name) }); }
function clearImportReport() { set({ importReport: null }); }

function previewResolution(conflictKey, keepRelationKeys) { return state.collector?.previewResolution(conflictKey, { keepRelationKeys }) ?? { ok: false, code: 'UNKNOWN_CONFLICT' }; }
function resolveConflict(conflictKey, { keepRelationKeys, resolvedBy, note }) {
  const r = state.collector.resolveConflict(conflictKey, { keepRelationKeys, resolvedBy: String(resolvedBy ?? '').trim(), note: String(note ?? '').trim() });
  set({ finalCheck: null });
  return r;
}
function withdrawResolution(conflictKey) {
  const r = state.collector.withdrawResolution(conflictKey);
  set({ finalCheck: null });
  return r;
}

function putPlans(list, extra = {}) {
  const plans = { ...state.plans };
  for (const p of list) { plans[p.planId] = p; state.collector.registerPlan(p); }
  set({ plans, ...extra });
}

/** 원클릭 자동 반편성. mode 'single'(기본 1안) | 'multi'(비교용 2~3안). 필수 조건은 절대 풀지 않는다. */
async function generate({ mode = 'single', timeLimitMs = 5000, candidateCount = 3 } = {}) {
  const { collector } = state;
  if (!collector || state.run.status === 'running') return;
  if (state.projectErrors.length) { say('error', '준비 단계의 설정에 고칠 곳이 있어 자동 편성을 할 수 없습니다. 준비 화면에서 먼저 고쳐 주세요.'); return; }
  const snap = collector.createSnapshot();
  if (!snap.ok) { set({ run: { status: 'blocked', code: 'COLLECT_NOT_READY', blockers: snap.blockers } }); return; }
  const inst = toEngineInstance(collector.project, snap.snapshot);
  if (!inst.ok) { set({ run: { status: 'blocked', code: inst.code, message: inst.message, studentIds: inst.studentIds ?? [] } }); return; }
  const requestId = `run-${++seq}`;
  const myEpoch = epoch;
  const mine = () => myEpoch === epoch && state.run.requestId === requestId;
  set({ run: { status: 'running', requestId, phase: 'starting', startedAt: Date.now(), mode, timeLimitMs, firstDraftMs: null }, notice: null });
  let e;
  try {
    e = getEngine();
    await e.ready;
  } catch (err) {
    if (mine()) set({ run: { status: 'error', message: errText(err) } });
    killEngine();
    return;
  }
  if (!mine()) return;
  e.handlers.set(requestId, (m) => {
    if (!mine()) { e.handlers.delete(requestId); return; }
    if (m.type === 'PROGRESS') {
      const patch = { phase: m.phase };
      if (m.phase === 'first_draft') patch.firstDraftMs = m.elapsedMs;
      if (m.phase === 'candidate') patch.candidateLabel = m.label;
      set({ run: { ...state.run, ...patch } });
    } else if (m.type === 'RESULT') {
      e.handlers.delete(requestId);
      acceptResult(m.result, snap.snapshot, { mode, timeLimitMs });
    } else if (m.type === 'CANCELLED') {
      e.handlers.delete(requestId);
      set({ run: { status: 'cancelled' } });
    } else if (m.type === 'ERROR') {
      e.handlers.delete(requestId);
      set({ run: { status: 'error', message: m.error?.message ?? '계산 중 오류가 났습니다.' } });
    }
  });
  e.worker.postMessage({ type: 'RUN_ASSIGNMENT', requestId, instance: inst.instance, mode, candidateCount, timeLimitMs, explain: true });
}

function acceptResult(result, snapshot, { mode, timeLimitMs }) {
  const run = { status: 'done', resultStatus: result.status, engine: result.engine, diagnosis: result.diagnosis, timings: result.timings, mode, timeLimitMs, candidateCount: result.candidates.length };
  if (!result.candidates.length) { set({ run }); return; }
  const genNo = state.generations.length + 1;
  const generationId = `g${genNo}`;
  const planMeta = { ...state.planMeta };
  const cards = { ...state.cards };
  const created = result.candidates.map((c, i) => {
    const plan = createPlan({ planId: `${generationId}-${c.label}`, snapshotId: snapshot.snapshotId, assignment: c.assignment });
    planMeta[plan.planId] = { label: genNo === 1 ? `${c.label}안` : `${c.label}안(${genNo}차)`, generationId, engine: c.engine, status: c.status, elapsedMs: c.elapsedMs, warnings: c.validation?.warnings ?? [] };
    if (i === 0 && result.deviationCard) cards[`${plan.planId}@0`] = result.deviationCard;
    return plan;
  });
  const generation = {
    generationId, snapshotId: snapshot.snapshotId, createdAt: new Date().toISOString(), status: result.status, engine: result.engine,
    settings: result.settings, planIds: created.map((p) => p.planId),
  };
  putPlans(created, {
    run, planMeta, cards, generations: [...state.generations, generation], planOrder: [...state.planOrder, ...created.map((p) => p.planId)],
    activePlanId: state.council ? state.activePlanId : created[0].planId, settingsChanged: false, selection: createSelection(), moveTarget: null, finalCheck: null,
    screen: state.screen === 'S3' ? 'S4' : state.screen,
  });
}

/** 실행 중 취소: Worker 를 바로 멈추고 다음 실행 때 새로 만든다. */
function cancelRun() {
  if (state.run.status !== 'running') return;
  killEngine();
  set({ run: { status: 'cancelled' } });
}
function resetRun() { set({ run: { status: 'idle' } }); }

// ---------------------------------------------------------------------------
// S4 · 결과 대시보드
// ---------------------------------------------------------------------------
function selectPlan(planId) {
  if (!state.plans[planId] || planId === state.activePlanId) return;
  if (state.council) { say('warn', '협의회가 열려 있는 동안에는 편성안을 바꿀 수 없습니다. 협의회를 끝낸 뒤 바꿔 주세요.'); return; }
  set({ activePlanId: planId, selection: createSelection(), moveTarget: null, finalCheck: null });
}
const cardKey = (plan) => `${plan.planId}@${plan.version}`;
/** 편차 설명 카드 계산(Worker). 같은 편성안·같은 버전이면 다시 계산하지 않는다. */
async function requestCard(planId = state.activePlanId) {
  const c = ctxOf(state, planId);
  if (!c) return;
  const key = cardKey(c.plan);
  if (state.cards[key]) return;
  const myEpoch = epoch;
  set({ cards: { ...state.cards, [key]: { loading: true } } });
  try {
    const m = await askEngine({ type: 'EXPLAIN_DEVIATIONS', instance: c.instance, assignment: c.plan.assignment, planId, version: c.plan.version }, ['DEVIATION_CARD']);
    if (myEpoch === epoch) set({ cards: { ...state.cards, [key]: m.card } });
  } catch (e) {
    if (myEpoch === epoch) set({ cards: { ...state.cards, [key]: { failed: true, message: errText(e) } } });
  }
}
function cardOf(s = state, planId = s.activePlanId) {
  const p = s.plans[planId];
  return p ? s.cards[cardKey(p)] ?? null : null;
}
selectors.card = cardOf;

/** 편차 카드의 "개선 가능" 후보를 편집 화면 미리보기로 보낸다. */
function previewSuggestion(planId, rec) {
  if (planId !== state.activePlanId) selectPlan(planId);
  if (state.activePlanId !== planId) return;
  const selection = Object.freeze({
    sideA: { classId: rec.fromClassId, studentIds: [...rec.studentIdsA] },
    sideB: rec.studentIdsB?.length ? { classId: rec.toClassId, studentIds: [...rec.studentIdsB] } : null,
    pendingSwitch: null, notice: null,
  });
  set({ selection, moveTarget: rec.studentIdsB?.length ? null : rec.toClassId, screen: 'S5', notice: null });
}

// ---------------------------------------------------------------------------
// S5 · 편집
// ---------------------------------------------------------------------------
function toggleSelect(studentId) {
  const c = ctxOf();
  if (!c || c.plan.status === 'confirmed') return;
  const selection = toggleStudent(state.selection, studentId, { assignment: c.plan.assignment, bundles: c.bundles, instance: c.instance });
  const keepTarget = selection.sideA && !selection.sideB && state.moveTarget !== selection.sideA.classId ? state.moveTarget : null;
  set({ selection, moveTarget: keepTarget });
}
function clearSelect() { set({ selection: createSelection(), moveTarget: null }); }
function confirmSwitchSel() { set({ selection: confirmSwitch(state.selection), moveTarget: null }); }
function cancelSwitchSel() { set({ selection: cancelSwitch(state.selection) }); }
/** 단순 이동할 반 고르기(상대 쪽 학생을 고르지 않았을 때만). 같은 반을 다시 누르면 해제. */
function setMoveTarget(classId) {
  const sel = state.selection;
  if (!sel.sideA || sel.sideB || sel.sideA.classId === classId) return;
  set({ moveTarget: state.moveTarget === classId ? null : classId });
}

function afterEdit(plan, changedIds, changedClassIds, entry) {
  const plans = { ...state.plans, [plan.planId]: plan };
  state.collector.registerPlan(plan);
  const council = state.council;
  if (council && council.planId === plan.planId) {
    try { council.broadcaster.publish(council.host.state, { changedClassIds }); } catch { /* 누출 검사에 걸리면 보내지 않는다 */ }
  }
  set({
    plans, selection: createSelection(), moveTarget: null, finalCheck: null,
    lastChanged: { planId: plan.planId, version: plan.version, studentIds: changedIds, classIds: changedClassIds, at: Date.now() },
    changeLog: entry ? [...state.changeLog, entry] : state.changeLog,
  });
}

/** 협의회가 열려 있으면 HostSession 이 편성안의 주인이다: 거기서 확정하고 그 결과를 그대로 옮겨 온다. */
function mirrorFromHost(plan, host) {
  return Object.freeze({ ...plan, version: host.version, assignment: Object.freeze({ ...host.state.plan.assignment }), undoStack: Object.freeze([]), redoStack: Object.freeze([]) });
}

function commitEdit() {
  const c = ctxOf();
  const pv = previewOf();
  if (!c || !pv?.op) return { ok: false };
  if (!pv.preview.ok) return { ok: false, code: 'HARD_VIOLATION' };
  const moves = movesOf(pv.op);
  const ids = moves.map((m) => m.studentId);
  const classIds = [...new Set(moves.flatMap((m) => [m.fromClassId, m.toClassId]))];
  const council = state.council;
  if (council && council.planId === c.plan.planId) {
    const r = council.host.applyEdit(pv.op);
    if (!r.ok) { say('error', '필수 조건에 걸려 적용하지 않았습니다.'); return r; }
    afterEdit(mirrorFromHost(c.plan, council.host), ids, classIds, r.entry);
    return { ok: true };
  }
  const r = commitOp(c.instance, c.plan, pv.op);
  if (!r.ok) { say('error', r.message ?? '필수 조건에 걸려 적용하지 않았습니다.'); return r; }
  afterEdit(r.plan, ids, classIds, r.plan.log[r.plan.log.length - 1]);
  return { ok: true };
}

function stepHistory(kind) {
  const c = ctxOf();
  if (!c) return { ok: false };
  const council = state.council;
  if (council && council.planId === c.plan.planId) {
    const r = kind === 'undo' ? council.host.undo() : council.host.redo();
    if (!r.ok) { say('warn', kind === 'undo' ? '되돌릴 변경이 없습니다.' : '다시 할 변경이 없습니다.'); return r; }
    afterEdit(mirrorFromHost(c.plan, council.host), r.entry.op.studentIds, [...new Set([...r.entry.op.fromClassIds, ...r.entry.op.toClassIds])], r.entry);
    return { ok: true };
  }
  const r = kind === 'undo' ? undo(c.instance, c.plan) : redo(c.instance, c.plan);
  if (!r.ok) { say('warn', r.message); return r; }
  const entry = r.plan.log[r.plan.log.length - 1];
  afterEdit(r.plan, entry.op.studentIds, [...new Set([...entry.op.fromClassIds, ...entry.op.toClassIds])], entry);
  return { ok: true };
}
const undoEdit = () => stepHistory('undo');
const redoEdit = () => stepHistory('redo');

function duplicatePlan() {
  const c = ctxOf();
  if (!c) return;
  if (state.council) { say('warn', '협의회가 열려 있는 동안에는 편성안을 복제할 수 없습니다.'); return; }
  const planId = `${c.plan.planId}-c${++seq}`;
  const plan = clonePlan(c.plan, planId);
  putPlans([plan], {
    planOrder: [...state.planOrder, planId], planMeta: { ...state.planMeta, [planId]: { ...c.meta, label: `${c.meta.label} 복제`, clonedFrom: c.plan.planId } },
    activePlanId: planId, selection: createSelection(), moveTarget: null, finalCheck: null,
    notice: { kind: 'ok', text: `${c.meta.label}을 복제했습니다. 지금부터 고치는 것은 복제한 안입니다.`, at: Date.now() },
  });
}

// ---------------------------------------------------------------------------
// S6 · 협의회(호스트) / S8 전자칠판 방송
// ---------------------------------------------------------------------------
function openCouncil() {
  const c = ctxOf();
  if (!c || state.council) return { ok: false };
  const { instance } = c;
  const project = state.collector.project;
  const council = {
    planId: c.plan.planId, boardLevel: 'aggregate', statsLevel: 'sizeGender', peers: [], openedAt: Date.now(), boardError: null,
    labels: {
      target: Object.fromEntries(instance.classes.map((x) => [x.classId, x.name || x.classId])),
      current: Object.fromEntries((project.currentClasses ?? []).map((x) => [x.currentClassId, x.label || x.currentClassId])),
    },
  };
  const host = new HostSession({
    hostState: { project: state.collector.project, snapshot: c.snapshot, plan: { planId: c.plan.planId, version: c.plan.version, assignment: { ...c.plan.assignment } }, participantStatsLevel: 'sizeGender' },
    send: (clientId, raw) => { council.hub?.sendTo(clientId, raw); },
    canApply: (next) => { const h = validateHard(instance, next); return h.valid ? { ok: true } : { ok: false, code: 'HARD_VIOLATION', violations: h.violations }; },
    summarizeConstraints: (assignment) => {
      const h = validateHard(instance, assignment);
      const soft = balanceReport(instance, assignment, { hard: h }).soft;
      return { mustViolationCount: h.violations.length, preferSatisfiedCount: soft.preferSeparate.satisfied + soft.preferTogether.satisfied, preferTotalCount: soft.preferSeparate.total + soft.preferTogether.total };
    },
    onJoinRequest: () => touch(),
  });
  council.host = host;
  council.hub = new RtcHostHub({
    sessionId: host.sessionId,
    onMessage: (id, raw) => { host.receive(id, raw); touch(); },
    onStatus: (id, st) => { const p = council.peers.find((x) => x.clientId === id); if (p) { p.status = st.status; p.message = st.message; } if (state.council === council) touch(); },
  });
  try {
    council.broadcaster = new BoardBroadcaster({ channelName: makeBoardChannelName(host.sessionId), level: 'aggregate' });
    council.broadcaster.publish(host.state, null);
    council.lobby = new BroadcastChannel(LOBBY_CHANNEL);
    // 전자칠판 창에는 저장소가 없으므로 반 이름(개인정보 아님)만 함께 알려 준다.
    const hello = { type: 'SESSION', sessionId: host.sessionId, classNames: council.labels.target };
    council.lobby.onmessage = (ev) => { if (ev.data?.type === 'WHO' && host.status === 'open') council.lobby.postMessage(hello); };
    council.lobby.postMessage(hello);
  } catch (e) { council.boardError = errText(e); }
  council.timer = setInterval(() => host.heartbeat(), 3000);
  set({ council, notice: null });
  return { ok: true };
}
function disposeCouncil(council) {
  if (!council) return;
  clearInterval(council.timer);
  try { council.host.end(); } catch { /* 이미 끝남 */ }
  try { council.broadcaster?.end(); } catch { /* 닫힘 */ }
  try { council.lobby?.postMessage({ type: 'NONE' }); } catch { /* 닫힘 */ }
  const { broadcaster, lobby, hub } = council;
  setTimeout(() => { try { hub.closeAll(); } catch { /* */ } try { broadcaster?.close(); } catch { /* */ } try { lobby?.close(); } catch { /* */ } }, 400);
}
function endCouncil() {
  const council = state.council;
  if (!council) return;
  disposeCouncil(council);
  set({ council: null, notice: { kind: 'ok', text: '협의회를 끝냈습니다. 참여 코드는 더 쓸 수 없고, 참여 교사 화면과 전자칠판 창의 자료는 지워집니다.', at: Date.now() } });
}
function approveClient(clientId) {
  const council = state.council;
  if (!council) return;
  const r = council.host.approve(clientId);
  // 참여 화면이 반을 이름으로 보여 주도록 반 이름표(개인정보 아님)를 따로 보낸다. 동기화 규약 밖의 화면용 메시지.
  if (r.ok) { try { council.hub.sendTo(clientId, JSON.stringify({ type: UI_LABELS, labels: council.labels })); } catch { /* 연결이 끊겼으면 번호로 보인다 */ } }
  touch();
}
function denyClient(clientId) { state.council?.host.deny(clientId); touch(); }
function rotateJoinCode() { state.council?.host.rotateJoinCode(); touch(); }
function setBoardLevel(level) {
  const council = state.council;
  if (!council?.broadcaster) return;
  try { council.broadcaster.setLevel(level); council.boardLevel = level; } catch (e) { say('error', errText(e)); }
  touch();
}
function setStatsLevel(level) {
  const council = state.council;
  if (!council) return;
  const r = council.host.setParticipantStatsLevel(level);
  if (r.ok) council.statsLevel = level;
  touch();
}
/** 전자칠판 창 열기(같은 PC 다른 창). 창에는 저장소가 없고 BroadcastChannel 로 받은 공개 자료만 보인다. */
function openBoardWindow() {
  if (typeof window === 'undefined') return null;
  const url = `${window.location.pathname}${window.location.search}#board`;
  return window.open(url, 'classAssignBoard', 'popup=yes,width=1280,height=800');
}
/** 다른 기기 참여자 1명 추가: 연결 문자열(제안)을 만든다. QR 그림은 만들지 않는다(복사·붙여넣기). */
async function addPeer() {
  const council = state.council;
  if (!council) return null;
  const clientId = `T${council.peers.length + 1}-${Math.floor(Math.random() * 1e4)}`;
  const peer = { clientId, offer: null, status: RTC_STATUS.GATHERING, message: null };
  council.peers.push(peer);
  touch();
  const r = await council.hub.addPeer(clientId);
  if (r.ok) peer.offer = r.text; else { peer.status = RTC_STATUS.FAILED; peer.message = RTC_ERRORS[r.code] ?? '연결하지 못했습니다. 처음부터 다시 시도해 주세요.'; }
  if (state.council === council) touch();
  return peer;
}
async function acceptPeerAnswer(clientId, text) {
  const council = state.council;
  if (!council) return { ok: false };
  const r = await council.hub.acceptAnswer(clientId, text);
  const peer = council.peers.find((p) => p.clientId === clientId);
  if (peer && !r.ok) peer.message = RTC_ERRORS[r.code] ?? '연결하지 못했습니다. 처음부터 다시 시도해 주세요.';
  if (state.council === council) touch();
  return r;
}
function removePeer(clientId) {
  const council = state.council;
  if (!council) return;
  council.hub.removePeer(clientId);
  council.host.deny(clientId);
  council.peers = council.peers.filter((p) => p.clientId !== clientId);
  touch();
}

// ---------------------------------------------------------------------------
// S7 · 협의회 참여 교사(읽기 전용)
// ---------------------------------------------------------------------------
function refreshParticipant(p) {
  if (state.participant !== p) return;
  p.display = p.client.display();
  touch();
}
/** 호스트가 준 연결 문자열(제안)을 넣으면 응답 문자열을 만들고, 연결되면 참여 코드로 참여를 요청한다. */
async function participantConnect(offerText, joinCode, displayName) {
  disposeParticipant(state.participant);
  const d = await decodeSignal(offerText);
  if (!d.ok) { say('error', RTC_ERRORS[d.code] ?? '연결 문자열을 읽지 못했습니다.'); return { ok: false }; }
  const p = { sessionId: d.signal.sid, joinCode: String(joinCode ?? '').trim().toUpperCase(), displayName: String(displayName ?? '').trim(), answer: null, rtc: RTC_STATUS.IDLE, rtcMessage: null, display: null, ended: false };
  p.link = new RtcPeerLink({
    role: 'guest',
    onMessage: (raw) => {
      if (typeof raw === 'string' && raw.includes(UI_LABELS)) {
        try { const m = JSON.parse(raw); if (m?.type === UI_LABELS) { p.labels = m.labels ?? null; refreshParticipant(p); return; } } catch { /* 규약 메시지로 넘긴다 */ }
      }
      p.client.receive(raw); refreshParticipant(p);
    },
    onStatus: (st) => {
      p.rtc = st.status; p.rtcMessage = st.message;
      if (st.status === RTC_STATUS.CONNECTED) { p.client.connected = true; if (p.client.status === 'idle') p.client.join(p.sessionId, p.joinCode, p.displayName); }
      if (st.status === RTC_STATUS.FAILED || st.status === RTC_STATUS.CLOSED) p.client.disconnect();
      refreshParticipant(p);
    },
  });
  p.client = new ParticipantClient({ clientId: uid('p'), send: (raw) => { p.link.send(raw); }, onPurge: () => { p.ended = true; } });
  p.display = p.client.display();
  set({ participant: p, notice: null });
  const r = await p.link.acceptOffer(offerText);
  if (!r.ok) { p.rtcMessage = RTC_ERRORS[r.code] ?? '연결하지 못했습니다. 처음부터 다시 시도해 주세요.'; refreshParticipant(p); return { ok: false }; }
  p.answer = r.text;
  p.timer = setInterval(() => { p.client.tick(); refreshParticipant(p); }, 1000);
  refreshParticipant(p);
  return { ok: true, answer: r.text };
}
/** 참여 코드가 틀려 거절됐을 때 다시 요청. */
function participantRejoin(joinCode, displayName) {
  const p = state.participant;
  if (!p || p.rtc !== RTC_STATUS.CONNECTED) return;
  p.joinCode = String(joinCode ?? '').trim().toUpperCase();
  p.displayName = String(displayName ?? '').trim();
  p.client.lastError = null;
  p.client.join(p.sessionId, p.joinCode, p.displayName);
  refreshParticipant(p);
}
function disposeParticipant(p) {
  if (!p) return;
  clearInterval(p.timer);
  try { p.client?.purge(); } catch { /* */ }
  try { p.link?.close(); } catch { /* */ }
}
/** 참여 종료: 받은 자료를 메모리에서 지운다. */
function participantLeave() {
  const p = state.participant;
  disposeParticipant(p);
  set({ participant: p ? { ended: true, left: true } : null });
}
function participantReset() { set({ participant: null }); }

// ---------------------------------------------------------------------------
// S9 · 확정·내보내기·작업 파일
// ---------------------------------------------------------------------------
/** 확정 직전 독립 검증 재실행. 결과는 편성안 버전에 묶인다(뒤에 고치면 다시 해야 함). */
function runFinalCheck() {
  const c = ctxOf();
  if (!c) return null;
  const v = validate(c.instance, c.plan.assignment);
  const finalCheck = { planId: c.plan.planId, version: c.plan.version, at: Date.now(), valid: v.valid, violations: v.violations, warnings: v.balance.warnings, stale: c.stale, staleReasons: c.staleReasons, settingsChanged: c.settingsChanged, ms: v.ms };
  set({ finalCheck });
  return finalCheck;
}
function confirmFinal() {
  const c = ctxOf();
  const fc = state.finalCheck;
  if (!c || !fc || fc.planId !== c.plan.planId || fc.version !== c.plan.version) { say('warn', '확정 전에 독립 검증을 먼저 다시 실행해 주세요.'); return { ok: false }; }
  if (c.stale) { say('warn', '입력 자료나 설정이 바뀌었습니다. 다시 편성하거나 재검토한 뒤 확정해 주세요.'); return { ok: false }; }
  const r = confirmPlan(c.instance, c.plan);
  if (!r.ok) { say('error', '필수 조건 위반이 있어 확정할 수 없습니다.'); return r; }
  const plans = { ...state.plans, [r.plan.planId]: r.plan };
  state.collector.registerPlan(r.plan);
  set({ plans, selection: createSelection(), moveTarget: null, notice: { kind: 'ok', text: `${c.meta.label}을 최종 확정했습니다. 이제 엑셀로 내보낼 수 있습니다.`, at: Date.now() } });
  return { ok: true };
}
async function exportResult({ kind, format = 'xlsx', approvedSensitiveFields = [] }) {
  const c = ctxOf();
  if (!c) return { ok: false };
  try {
    const XLSX = format === 'xlsx' ? await loadXlsx() : null;
    const hostState = { project: state.collector.project, snapshot: c.snapshot, plan: { planId: c.plan.planId, version: c.plan.version, assignment: c.plan.assignment } };
    const r = exportAssignment(hostState, { kind, format, approvedSensitiveFields, XLSX });
    if (!r.ok) { say('error', r.message); return r; }
    downloadBytes(r.bytes, r.fileName, r.mimeType);
    say('ok', `${r.fileName} 을(를) 내려받았습니다(${r.rowCount}명, 열: ${r.columns.join('·')}).`);
    return r;
  } catch (e) { say('error', `내보내지 못했습니다: ${errText(e)}`); return { ok: false }; }
}

/** 담당자 작업 파일 저장(암호화). 비밀번호·토큰은 들어가지 않는다. */
async function saveWorkspace(key) {
  const { collector } = state;
  if (!collector) return { ok: false };
  if (!key || key.length < MIN_PASSWORD_LENGTH) { say('error', `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`); return { ok: false, code: 'WEAK_PASSWORD' }; }
  const myEpoch = epoch;
  set({ busy: '작업 파일을 암호화하는 중입니다…' });
  try {
    const generations = state.generations.map((g) => ({ ...g, planMeta: Object.fromEntries(state.planOrder.filter((id) => state.planMeta[id]?.generationId === g.generationId).map((id) => [id, state.planMeta[id]])) }));
    const ws = collector.toWorkspace({ generations, changeLog: state.changeLog });
    const bytes = await packWorkspace(ws, key);
    if (myEpoch !== epoch) return { ok: false };
    const fileName = `반편성_작업파일_${new Date().toISOString().slice(0, 10)}.classpack`;
    downloadBytes(bytes, fileName);
    set({ busy: null, notice: { kind: 'ok', text: `작업 파일 ${fileName} 을(를) 내려받았습니다. 이 파일과 비밀번호가 있어야 이어서 할 수 있습니다.`, at: Date.now() } });
    return { ok: true, bytes, fileName };
  } catch (e) {
    if (myEpoch === epoch) set({ busy: null, notice: { kind: 'error', text: `작업 파일을 만들지 못했습니다: ${errText(e)}`, at: Date.now() } });
    return { ok: false };
  }
}
async function loadWorkspace(bytes, key) {
  const myEpoch = epoch;
  set({ busy: '작업 파일을 여는 중입니다…' });
  const r = await unpackWorkspace(bytes, key);
  if (myEpoch !== epoch) return { ok: false };
  if (!r.ok) {
    const text = r.code === 'WRONG_PASSWORD' ? '비밀번호가 맞지 않습니다.' : r.code === 'WRONG_PAYLOAD_TYPE' ? '담당자 작업 파일이 아닙니다(담임 제출·배포 파일입니다).' : '작업 파일을 열 수 없습니다(손상되었거나 형식이 다릅니다).';
    set({ busy: null, notice: { kind: 'error', text, at: Date.now() } });
    return { ok: false, code: r.code };
  }
  const back = Collector.fromWorkspace(r.workspace);
  if (!back.ok) { set({ busy: null, notice: { kind: 'error', text: '작업 파일 내용을 다시 검사했더니 맞지 않아 열지 않았습니다.', at: Date.now() } }); return { ok: false, code: back.code }; }
  killEngine();
  disposeCouncil(state.council);
  epoch += 1;
  const collector = back.collector;
  const plans = {}; const planOrder = []; const planMeta = {};
  const metaFromFile = Object.assign({}, ...back.generations.map((g) => g.planMeta ?? {}));
  for (const [planId, rec] of collector.plans) {
    const p = rec.plan;
    plans[planId] = Object.freeze({ ...p, log: p.log ?? [], undoStack: Object.freeze([]), redoStack: Object.freeze([]), clonedFrom: p.clonedFrom ?? null });
    planOrder.push(planId);
    planMeta[planId] = metaFromFile[planId] ?? { label: planId };
  }
  const confirmed = planOrder.find((id) => plans[id].status === 'confirmed');
  state = {
    ...blankState(), rev: state.rev + 1, role: 'coordinator', tutorial: state.tutorial,
    project: deepClone(collector.project), collector, plans, planOrder, planMeta, activePlanId: confirmed ?? planOrder[planOrder.length - 1] ?? null,
    generations: back.generations.map(({ planMeta: _m, ...g }) => g), changeLog: back.changeLog,
    screen: planOrder.length ? 'S4' : 'S3',
    notice: { kind: 'ok', text: '작업 파일을 불러왔습니다. 반별 비밀번호는 파일에 저장되지 않으므로, 제출 파일을 더 받으려면 다시 입력해 주세요.', at: Date.now() },
  };
  emit();
  return { ok: true };
}
/** 세션 끝내기: 이 탭 메모리의 모든 자료를 지운다. */
function wipeAll() {
  killEngine();
  disposeCouncil(state.council);
  disposeParticipant(state.participant);
  epoch += 1;
  state = { ...blankState(), rev: state.rev + 1, notice: { kind: 'ok', text: '이 창의 자료를 모두 지웠습니다. 작업 파일을 저장해 두지 않았다면 이어서 할 수 없습니다.', at: Date.now() } };
  emit();
}

// ---------------------------------------------------------------------------
// 튜토리얼 체험(샌드박스)과 가이드 연결
// ---------------------------------------------------------------------------
function sandboxState(data) {
  const d = data && typeof data === 'object' ? data : {};
  const track = d.track === 'homeroom' || d.role === 'homeroom' ? 'homeroom' : 'coordinator';
  const base = { ...blankState(), tutorial: { active: true, track } };
  const demo = d.project || d.pkg || d.classPackage ? d : createDemoData(track);
  const project = demo.project ? deepClone(demo.project) : null;
  if (track === 'homeroom') {
    const pkg = deepClone(demo.pkg ?? demo.classPackage ?? buildClassPackage(project, demo.currentClassId ?? project.currentClasses[0].currentClassId));
    const draft = deepClone(demo.draft ?? demo.draftSubmission ?? demo.submission ?? createDraftSubmission(pkg));
    const first = draft.evaluations.find((e) => !e.reviewed)?.studentId ?? draft.evaluations[0]?.studentId ?? null;
    return { ...base, role: 'homeroom', screen: demo.screen ?? 'S2', homeroom: { pkg, draft, selectedId: first, dirty: false, savedNote: null } };
  }
  const errors = validateProject(project);
  const collector = errors.length ? null : new Collector(project);
  const rejected = [];
  if (collector) for (const sub of demo.submissions ?? []) { const r = collector.ingest(deepClone(sub)); if (!r.accepted) rejected.push(r); }
  return {
    ...base, role: 'coordinator', screen: demo.screen ?? (collector ? 'S3' : 'S1'), project, projectErrors: errors, collector,
    keyMode: demo.keyMode ?? 'perClass', classKeys: { ...(demo.classKeys ?? {}) }, sandboxRejected: rejected,
  };
}

/**
 * 튜토리얼 체험 시작. 지금 작업 상태를 통째로 보관하고 가상 자료로 바꾼다.
 * @param {object} [sandboxData] { track:'coordinator'|'homeroom', project, submissions?:[HomeroomSubmission], pkg?, draft?, screen?, classKeys? }
 *        비워 두면 내장 가상 학생 136명 자료를 쓴다.
 */
const TOUR_BUSY_TEXT = (busy) => `${String(busy).replace(/[…\s]+$/, '')}… 이 일이 끝나면 가이드를 열 수 있습니다. 잠시 뒤 다시 눌러 주세요.`;
/** 오래 걸리는 일(파일 암호화 등)을 하는 중이면 그 안내 문장, 아니면 null. 이때는 가이드(체험)를 시작하지 않는다. */
const tourBlockedBy = () => (state.busy && !stash ? state.busy : null);

function enterTutorialSandbox(sandboxData) {
  if (stash) exitTutorialSandbox();
  if (state.run.status === 'running') { killEngine(); state = { ...state, run: { status: 'cancelled' } }; }
  let next;
  try { next = sandboxState(sandboxData); } catch (e) { say('error', `체험 자료를 만들지 못했습니다: ${errText(e)}`); return { ok: false }; }
  stash = state;
  epoch += 1;
  state = { ...next, rev: stash.rev + 1 };
  emit();
  return { ok: true };
}
/** 튜토리얼 체험 종료. 보관해 둔 실제 작업 상태를 그대로 되돌린다. */
function exitTutorialSandbox() {
  if (!stash) return { ok: false };
  killEngine();
  disposeCouncil(state.council);
  disposeParticipant(state.participant);
  epoch += 1;
  const back = stash;
  stash = null;
  // 체험에 들어갈 때 진행 중이던 일은 결과를 버렸으므로(epoch), 진행 표시가 남지 않게 지우고 다시 하도록 알린다.
  const stopped = back.busy ? { busy: null, notice: { kind: 'warn', text: '가이드를 여느라 진행 중이던 작업이 멈췄습니다. 하던 작업의 버튼을 다시 눌러 주세요.', at: Date.now() } } : {};
  // 편차 설명 카드도 체험 전환으로 답을 버렸으므로 '불러오는 중' 표시를 지워 다시 요청할 수 있게 한다.
  const cards = Object.fromEntries(Object.entries(back.cards ?? {}).filter(([, v]) => !v?.loading));
  state = { ...back, rev: state.rev + 1, tourRequest: null, cards, ...stopped };
  emit();
  return { ok: true };
}
const isTutorialActive = () => stash !== null;

/**
 * 가이드가 단계를 건너뛰어 왔을 때 필요한 준비를 대신 채운다(TourOverlay 의 onEnsure 에 그대로 연결).
 * 체험 중(가상 자료)일 때만 동작한다 — 실제 작업 자료의 충돌을 대신 정하거나 편성을 대신 돌리지 않는다.
 * @param {'conflictsResolved'|'planReady'} key
 */
function tutorialEnsure(key, ctx = {}) {
  if (!stash || !state.collector) return { ok: false };
  const { collector } = state;
  const hint = ctx?.sandbox?.hints?.conflict;
  let changed = false;
  for (const c of collector.dashboard().conflicts) {
    if (c.status !== 'open') continue;
    const sug = hint && hint.conflictKey === c.conflictKey ? hint.suggestedResolution : null;
    const tries = sug ? [sug.keepRelationKeys] : c.relationKeys.map((k) => [k]);
    for (const keepRelationKeys of tries) {
      const r = collector.resolveConflict(c.conflictKey, { keepRelationKeys, resolvedBy: sug?.resolvedBy ?? '가이드 체험(가상)', note: sug?.note ?? '가이드 체험용 가상 결정' });
      if (r.ok) { changed = true; break; }
    }
  }
  if (changed) touch();
  if (key === 'planReady' && !state.planOrder.length && state.run.status !== 'running') generate({ mode: 'single' });
  return { ok: true };
}

/** 가이드/설명 요청. TourOverlay 가 연결돼 있으면 그쪽이 처리하고, 없으면 내장 동작(설명 펼치기·가상 자료 체험)으로 대신한다. */
function requestTour(kind) {
  if (kind !== 'help' && tourBlockedBy()) { say('warn', TOUR_BUSY_TEXT(state.busy)); return; }
  const req = { kind, screen: state.screen, role: state.role, at: Date.now() };
  set({ tourRequest: req });
  let handled = false;
  if (tourHandler) { try { handled = tourHandler(req) !== false; } catch { handled = false; } }
  if (handled) return;
  if (kind === 'help') toggleHelp();
  else if (kind === 'coordinator' || kind === 'homeroom') enterTutorialSandbox({ track: kind });
  else if (kind === 'tutorial') enterTutorialSandbox({ track: state.role === 'homeroom' ? 'homeroom' : 'coordinator' });
}
function clearTourRequest() { if (state.tourRequest) set({ tourRequest: null }); }

export const actions = {
  go, setRole, goHome, clearNotice, toggleHelp, say,
  importRosterInput, applyRoster, importScoresInput, applyScores, setAcademicOff,
  setTargetClassCount, setTargetClass, setAllClassSizes, setGenderRule, setPriorities, addFixed, removeFixed,
  setKeyMode, setClassKey, setCommonKey, buildPacks, downloadPack,
  openHomeroomFile, selectHomeroomStudent, setGrade, confirmGrade, unreviewGrade, confirmAllUnreviewed, addHomeroomRelation, removeHomeroomRelation, exportHomeroom, closeHomeroom,
  importSubmissionFiles, retryPendingFiles, dropPendingFile, clearImportReport, previewResolution, resolveConflict, withdrawResolution,
  generate, cancelRun, resetRun, selectPlan, requestCard, previewSuggestion,
  toggleSelect, clearSelect, confirmSwitchSel, cancelSwitchSel, setMoveTarget, commitEdit, undoEdit, redoEdit, duplicatePlan,
  openCouncil, endCouncil, approveClient, denyClient, rotateJoinCode, setBoardLevel, setStatsLevel, openBoardWindow, addPeer, acceptPeerAnswer, removePeer,
  participantConnect, participantRejoin, participantLeave, participantReset,
  runFinalCheck, confirmFinal, exportResult, saveWorkspace, loadWorkspace, wipeAll,
  enterTutorialSandbox, exitTutorialSandbox, tutorialEnsure, requestTour, clearTourRequest,
};

export const store = {
  get: () => state,
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  actions,
  selectors,
  isTutorialActive,
  /** 지금 가이드(체험)를 시작할 수 없는 이유(진행 중인 일 안내 문장) 또는 null */
  tourBlockedBy,
  /** TourOverlay 연결용: (req:{kind,screen,role}) => false 를 돌려주면 내장 동작으로 넘어간다. */
  setTourHandler(fn) { tourHandler = typeof fn === 'function' ? fn : null; },
};

export { enterTutorialSandbox, exitTutorialSandbox, isTutorialActive };
