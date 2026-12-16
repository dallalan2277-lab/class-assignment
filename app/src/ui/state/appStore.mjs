// appStore.mjs — 화면 전체 상태와 동작을 한곳에 둔다.
// - 순수 ESM: 모듈 최상위에서 Preact·DOM·Worker 를 쓰지 않는다(Node 에서도 불러와 시험할 수 있음).
// - 학생 자료는 이 탭의 메모리에만 있다. 반별 비밀번호(classKeys)도 메모리 전용이며 작업 파일에 넣지 않는다.
// - 튜토리얼 체험: enterTutorialSandbox() 는 지금 상태를 통째로 따로 보관하고 가상 자료로 새 상태를 만든다.
//   exitTutorialSandbox() 는 보관한 상태를 그대로 되돌린다(체험 중에는 보관한 객체를 절대 건드리지 않는다).
import { validateProject, activeStudents, deepClone, canonicalJSON, fingerprint, assignmentModeOf, defaultRepairSettings, ASSIGNMENT_MODES } from '../../core/schema/schema.mjs';
import { parseBasePlan, buildProjectFromBasePlan, matchBasePlanToProject, applyBasePlan as applyBasePlanToProject } from '../../core/importers/basePlan.mjs';
import { resolveCriteria, diagnoseBase, compareToBase } from '../../core/validator/repairCheck.mjs';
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
import { exportAssignment, exportChangeList } from '../../core/exporters/excel.mjs';
import { exportTemplate } from '../../core/exporters/templates.mjs';
import { BoardBroadcaster, makeBoardChannelName } from '../../transport/broadcast.mjs';
import { RtcHostHub, RtcPeerLink, decodeSignal, RTC_ERRORS, RTC_STATUS } from '../../transport/webrtc.mjs';
import { createDemoData } from './demoData.mjs';
import { changeRowsOf, softTimeLimited, RUN_INPUT_CHANGED_TEXT, EXPORT_BLOCKED_TEXT, MEASURE_CHOICE_NEEDED_TEXT, START_OVER_DONE_TEXT, MODE_LOCKED_TEXT } from './teacherText.mjs';
import { lookupsOf } from './lookups.mjs';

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
    pendingMode: null,     // 프로젝트를 만들기 전에 고른 편성 방식('repair'|'full'). 프로젝트가 생기면 project.assignmentMode 가 기준
    baseImport: null,      // 기초 반편성 엑셀 읽은 결과 { kind:'start'|'attach', input, fileName, mapping, layout, parsed, build|match }
    packs: [], keyMode: 'perClass', classKeys: {}, commonKey: '',
    collector: null, importReport: null, pendingFiles: [],
    run: { status: 'idle' },
    generations: [], plans: {}, planOrder: [], planMeta: {}, activePlanId: null, cards: {}, settingsChanged: false,
    finalPlanId: null,     // [F4] 최종 출력 대상(마지막으로 확정한 안). S9 내보내기는 이 안 하나만 쓴다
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

// ---------------------------------------------------------------------------
// [F4] 지문 도우미 — 같은 객체면 다시 계산하지 않는다(프로젝트·배정표는 바뀔 때마다 새 객체가 된다).
// ---------------------------------------------------------------------------
const hashCache = new WeakMap();
function hashOnce(obj, kind, make) {
  if (!obj || typeof obj !== 'object') return null;
  let m = hashCache.get(obj);
  if (!m) { m = new Map(); hashCache.set(obj, m); }
  if (!m.has(kind)) m.set(kind, make(obj));
  return m.get(kind);
}
/** 보정 기준 지문(빠진 항목은 기본값으로 채운 뒤) — 안마다 만들 때의 값과 비교한다. */
const settingsHashOf = (project) => hashOnce(project, 'settings', (p) => fingerprint(canonicalJSON(repairSettingsOf(p))));
/** 보정 기준·기초 배정안 밖의 설정(새 학급·필수 성비·학급 고정·성적 설정 등) 지문 */
const setupHashOf = (project) => hashOnce(project, 'setup', (p) => fingerprint(canonicalJSON({ ...p, repairSettings: undefined, baseAssignment: undefined, balanceSettings: undefined })));
const projectHashOf = (project) => hashOnce(project, 'project', (p) => fingerprint(canonicalJSON(p)));
const assignmentHashOf = (assignment) => hashOnce(assignment, 'assign', (a) => fingerprint(canonicalJSON(a)));

/**
 * [F4] 계산 입력 지문: 편성 방식 + 프로젝트(기초 배정안·보정 기준·설정 포함) + 제출 자료 + 충돌 결정.
 * 계산을 시작할 때와 결과를 받을 때 같아야 결과를 쓴다. 수합 화면의 끝난 결과도 이 값이 같을 때만 보여 준다.
 */
function runInputKeyOf(s = state) {
  const c = s.collector;
  if (!c) return null;
  const resolutions = [...c.resolutions.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  return fingerprint(canonicalJSON({ mode: assignmentModeOf(c.project), project: projectHashOf(c.project), basis: c._inputBasis(), resolutions }));
}
/** 수합 화면에 남은 끝난 계산 결과가 지금 자료로 계산한 것인지(지문이 없는 옛 결과·끝나지 않은 상태는 그대로 보인다). */
function runFreshOf(s = state) {
  if (s.run?.status === 'outdated') return false;
  if (s.run?.status !== 'done' || !s.run.inputKey) return true;
  return s.run.inputKey === runInputKeyOf(s);
}
/** 입력이 바뀐 뒤 남은 끝난 결과(불가능 진단·가정 계산 포함)를 비운다. 화면에는 "자료가 바뀌었습니다"만 남는다. */
function retireStaleRun() {
  if (state.run?.status !== 'done' || runFreshOf(state)) return;
  set({ run: { status: 'outdated', ...(state.run.kind ? { kind: state.run.kind } : {}) } });
}

/**
 * [F4] 지금 학급 구성과 맞지 않는 안: 배정에 지금 없는 학급이 있거나, 지금 학급이 빠진 안.
 * (만들 때의 학급 목록을 기억한 안은 그 목록과 지금 목록을 비교한다.)
 */
function incompatibleOf(plan, meta, project) {
  const ids = project?.targetClassSettings?.classIds ?? [];
  const now = new Set(ids);
  const used = new Set(Object.values(plan.assignment ?? {}));
  for (const c of used) if (!now.has(c)) return true;
  if (Array.isArray(meta?.classIds)) return canonicalJSON([...meta.classIds].sort()) !== canonicalJSON([...ids].sort());
  for (const c of ids) if (!used.has(c)) return true;
  return false;
}

/**
 * [F4] 자동 보정 직후 배정과 지금 배정이 같은가. → { edited, autoDiff(자동 보정 직후와 반이 다른 학생 수 | null) }
 * 복제본도 원안의 autoHash 를 물려받으므로, 직접 고친 안의 복제본은 계속 '직접 고친 안'이다.
 */
function editInfoOf(plan, meta, project) {
  if (!meta?.autoHash) return { edited: (plan.version ?? 0) > 0, autoDiff: null };
  const edited = assignmentHashOf(plan.assignment) !== meta.autoHash;
  if (!edited) return { edited, autoDiff: 0 };
  const base = project?.baseAssignment;
  if (!meta.autoChanges || !base || meta.baseHash !== base.contentHash) return { edited, autoDiff: null };
  const autoDiff = hashOnce(plan.assignment, `diff:${meta.autoHash}:${base.contentHash}`, (a) => {
    let n = 0;
    for (const [id, cls] of Object.entries(a)) {
      const auto = meta.autoChanges[id] ?? base.assignment[id];
      if (auto !== undefined && auto !== cls) n += 1;
    }
    return n;
  });
  return { edited, autoDiff };
}

/**
 * 편성안 하나를 다루는 데 필요한 묶음:
 * { plan, snapshot, instance, bundles, stale, staleReasons, settingsChanged, settingsStale, baseStale, incompatible, edited, autoDiff, meta }
 * [F4] incompatible(예전 학급 구성으로 만든 안)이면 instance·bundles 는 null 이다(화면은 내용을 그리지 않는다).
 */
function ctxOf(s = state, planId = s.activePlanId) {
  const plan = s.plans[planId];
  if (!plan || !s.collector) return null;
  const snapshot = s.collector.snapshots.get(plan.snapshotId);
  if (!snapshot) return null;
  const project = s.collector.project;
  const st = s.collector.getPlanStatus(planId);
  const meta = s.planMeta[planId] ?? { label: planId };
  // [G2A] 보정안은 만들 때의 기초 배정안 지문을 기억한다. 기초 배정안을 다시 가져오면 "예전 기초 배정안으로 만든 안"
  const baseStale = !!meta.baseHash && meta.baseHash !== (project.baseAssignment?.contentHash ?? null);
  // [F4] 보정안은 만들 때의 보정 기준·설정 지문과 지금 값을 안마다 비교한다(작업 파일 왕복·다시 보정·복제 뒤에도 그대로).
  //      지문이 없는 옛 기록과 전체 자동 안은 예전처럼 메모리의 settingsChanged 를 쓴다.
  const tracked = meta.mode === 'repair' && !!meta.settingsHash;
  const settingsStale = tracked && meta.settingsHash !== settingsHashOf(project);
  const setupStale = tracked && !!meta.setupHash && meta.setupHash !== setupHashOf(project);
  const settingsChanged = tracked ? (settingsStale || setupStale) : !!s.settingsChanged;
  const incompatible = incompatibleOf(plan, meta, project);
  const { edited, autoDiff } = editInfoOf(plan, meta, project);
  const common = {
    plan, snapshot, stale: !!st?.isStale || settingsChanged || baseStale || incompatible, staleReasons: st?.staleReasons ?? [],
    settingsChanged, settingsStale, baseStale, incompatible, edited, autoDiff, meta,
  };
  if (incompatible) return { ...common, instance: null, bundles: null };
  const c = instanceOf(s, snapshot);
  if (!c.r.ok) return null;
  return { ...common, instance: c.r.instance, bundles: c.bundles };
}

/** 독립 검증기로 다시 계산한 편성안 지표 { hard, report } */
function reportOf(s = state, planId = s.activePlanId) {
  const c = ctxOf(s, planId);
  if (!c || c.incompatible) return null;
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
  if (!c || c.incompatible) return null;
  const req = selectionToRequest(s.selection, { moveToClassId: s.moveTarget });
  if (!req) return null;
  return req.command === 'MOVE'
    ? buildMove(c.plan.assignment, c.bundles, req.sideAIds, req.toClassId)
    : buildSwap(c.plan.assignment, c.bundles, req.sideAIds, req.sideBIds);
}

/** 지금 고른 학생들로 만든 미리보기: null(고른 것 없음) | { built:{ok:false,message} } | { built, op, preview } */
function previewOf(s = state) {
  const c = ctxOf(s);
  if (!c || c.incompatible) return null;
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

// ---------------------------------------------------------------------------
// [G2A] 편성 방식 · 기초 배정안 진단 · 기초 대비 비교(선택자)
// ---------------------------------------------------------------------------
/** 지금 편성 방식. 프로젝트가 있으면 project.assignmentMode(없으면 'full' — 옛 자료), 없으면 고른 방식(기본 'repair'). */
function modeOf(s = state) {
  if (s.project) return assignmentModeOf(s.project);
  return s.pendingMode ?? 'repair';
}
/** 보정 기준(교사 설정): 저장된 값 + 빠진 항목은 기본값. */
function repairSettingsOf(project) {
  return { ...defaultRepairSettings(), ...(project?.repairSettings ?? {}) };
}

/**
 * 수합이 끝났으면 스냅샷을 만들어 본다(편성용 등록은 하지 않는다: 이미 같은 스냅샷이 있으면 원래 객체를 그대로 둔다 —
 * 편성안이 가리키는 스냅샷 객체가 바뀌면 화면 계산 캐시가 모두 다시 돌기 때문).
 */
const peekCache = { collector: null, rev: -1, value: null };
function peekSnapshot(s = state) {
  const { collector } = s;
  if (!collector) return null;
  if (peekCache.collector === collector && peekCache.rev === s.rev) return peekCache.value;
  const before = new Map(collector.snapshots);
  const r = collector.createSnapshot();
  if (r.ok && before.has(r.snapshot.snapshotId)) collector.snapshots.set(r.snapshot.snapshotId, before.get(r.snapshot.snapshotId));
  const snapshot = r.ok ? collector.snapshots.get(r.snapshot.snapshotId) : null;
  const value = r.ok ? { ok: true, snapshot } : { ok: false, blockers: r.blockers ?? [] };
  Object.assign(peekCache, { collector, rev: s.rev, value });
  return value;
}

/**
 * "무엇이 문제인가": 기초 배정안 진단.
 * → null(보정 방식이 아니거나 기초 배정안 없음) | { ready:false, reason:'COLLECT_NOT_READY'|'INSTANCE', blockers?, code? }
 *   | { ready:true, diagnosis(diagnoseBase), criteria(resolveCriteria), instance, snapshot }
 */
const diagCache = { key: null, value: null };
function baseDiagnosisOf(s = state) {
  const project = s.collector?.project;
  const base = project?.baseAssignment;
  if (!base || assignmentModeOf(project) !== 'repair') return null;
  const peek = peekSnapshot(s);
  if (!peek?.ok) return { ready: false, reason: 'COLLECT_NOT_READY', blockers: peek?.blockers ?? [] };
  const c = instanceOf(s, peek.snapshot);
  if (!c.r.ok) return { ready: false, reason: 'INSTANCE', code: c.r.code, studentIds: c.r.studentIds ?? [] };
  const settings = repairSettingsOf(project);
  const key = [c.r.instance, base.contentHash, canonicalJSON(settings)];
  if (diagCache.key && diagCache.key.every((k, i) => k === key[i])) return diagCache.value;
  const criteria = resolveCriteria(c.r.instance, settings);
  const value = { ready: true, diagnosis: diagnoseBase(c.r.instance, base.assignment, criteria), criteria, settings, instance: c.r.instance, snapshot: peek.snapshot };
  diagCache.key = key;
  diagCache.value = value;
  return value;
}

/**
 * 기초 배정안 대비 편성안 비교(검증기 compareToBase 재계산). 직접 고친 뒤에도 언제나 지금 편성안으로 다시 계산한다.
 * → null(기초 배정안이 없거나 편성안이 없음) | { comparison, criteria, base, changeRows }
 */
const compareCache = new WeakMap(); // plan → { instance, baseHash, settingsKey, value }
function baseCompareOf(s = state, planId = s.activePlanId) {
  const c = ctxOf(s, planId);
  const base = s.collector?.project?.baseAssignment;
  if (!c || !base || c.incompatible) return null;
  const settings = repairSettingsOf(s.collector.project);
  const settingsKey = canonicalJSON(settings);
  const hit = compareCache.get(c.plan);
  if (hit && hit.instance === c.instance && hit.baseHash === base.contentHash && hit.settingsKey === settingsKey) return hit.value;
  const criteria = resolveCriteria(c.instance, settings);
  const comparison = compareToBase(c.instance, base.assignment, c.plan.assignment, settings);
  const L = lookupsOf(s.collector.project);
  const value = { comparison, criteria, base, changeRows: changeRowsOf(comparison, { student: L.studentFull, cls: L.target }, criteria) };
  compareCache.set(c.plan, { instance: c.instance, baseHash: base.contentHash, settingsKey, value });
  return value;
}
/** 직접 고치기 미리보기: 기초 배정과 반이 달라지는 학생 수 a명 → b명. 기초 배정안이 없거나 고른 변경이 없으면 null. */
function baseMovedPreviewOf(s = state) {
  const pv = previewOf(s);
  const cmp = baseCompareOf(s);
  if (!pv?.op || !cmp) return null;
  const base = cmp.base.assignment;
  let after = cmp.comparison.moved;
  for (const m of movesOf(pv.op)) {
    if (!Object.prototype.hasOwnProperty.call(base, m.studentId)) continue;
    after += (base[m.studentId] !== m.toClassId ? 1 : 0) - (base[m.studentId] !== m.fromClassId ? 1 : 0);
  }
  return { before: cmp.comparison.moved, after };
}
/**
 * [F6] 보정 방식의 직접 고치기 미리보기. 전체 자동용 균형 점수 대신 현황판과 같은 잣대(보정 기준·권장 조건·지도 부담)로
 * "이 변경을 하면 새로 생기는 것 / 풀리는 것"을 검증기(compareToBase)로 다시 계산한다.
 * → null(보정 방식이 아니거나 기초 배정안·미리보기 없음)
 *   | { check, criteria:{created,resolved}, prefer:{created,resolved}, burden:{created,resolved}, moved:{before,after}, unit }
 */
const repairPreviewCache = new WeakMap(); // preview → { compare, value }
function repairPreviewOf(s = state) {
  const project = s.collector?.project;
  if (!project || assignmentModeOf(project) !== 'repair') return null;
  const pv = previewOf(s);
  const cmp = baseCompareOf(s);
  const c = ctxOf(s);
  if (!pv?.preview || !cmp || !c || c.incompatible) return null;
  const hit = repairPreviewCache.get(pv.preview);
  if (hit && hit.compare === cmp) return hit.value;
  const before = cmp.comparison;
  const after = compareToBase(c.instance, cmp.base.assignment, pv.preview.next, repairSettingsOf(project));
  const split = (was, now, key) => {
    const old = new Set(was.map(key)), cur = new Set(now.map(key));
    return { created: now.filter((v) => !old.has(key(v))), resolved: was.filter((v) => !cur.has(key(v))) };
  };
  const criteria = split(before.criteriaCheck.violations, after.criteriaCheck.violations, (v) => `${v.code}|${v.classId}`);
  const prefer = split(before.prefer.after, after.prefer.after, (b) => JSON.stringify([b.type, b.relationId, b.studentIds]));
  const burden = split(before.burden.after, after.burden.after, (w) => `${w.code}|${w.classId}|${w.grade ?? ''}|${w.key ?? ''}`);
  const value = {
    check: criteria.created.length + prefer.created.length + burden.created.length > 0,
    criteria, prefer, burden, moved: { before: before.moved, after: after.moved }, unit: cmp.criteria.academicUnit ?? null,
  };
  repairPreviewCache.set(pv.preview, { compare: cmp, value });
  return value;
}

export const selectors = {
  ctx: ctxOf, report: reportOf, preview: previewOf, labels: labelsOf, history: historyFlags,
  mode: modeOf, repairSettings: (s = state) => repairSettingsOf(s.project), baseDiagnosis: baseDiagnosisOf, baseCompare: baseCompareOf, baseMovedPreview: baseMovedPreviewOf, repairPreview: repairPreviewOf,
  // [F4]
  runFresh: runFreshOf, finalPlanId: finalPlanIdOf, exportReady: exportReadyOf,
};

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

/** 가져오기용 엑셀 양식(머리글 + 예시 줄) 내려받기. kind: 'roster' | 'scores' | 'basePlan' */
async function downloadTemplate(kind) {
  try {
    const r = exportTemplate(kind, { XLSX: await loadXlsx() });
    if (!r.ok) { say('error', r.message); return r; }
    downloadBytes(r.bytes, r.fileName, r.mimeType);
    say('ok', `${r.fileName} 을(를) 내려받았습니다. 예시 줄은 지우고 실제 내용을 넣어 주세요.`);
    return r;
  } catch (e) { say('error', `양식을 만들지 못했습니다: ${errText(e)}`); return { ok: false }; }
}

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
    if (resetAll || !collector) Object.assign(patch, { plans: {}, planOrder: [], planMeta: {}, activePlanId: null, finalPlanId: null, cards: {}, generations: [], settingsChanged: false, run: { status: 'idle' }, selection: createSelection(), moveTarget: null, finalCheck: null, importReport: null, pendingFiles: [] });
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
  retireStaleRun();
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
function applyRoster({ mode = null } = {}) {
  const imp = state.rosterImport?.result;
  if (!imp?.ok) return { ok: false };
  const prev = state.project;
  // [G2A] 편성 방식: 이미 프로젝트가 있으면 그 방식을 잇고, 처음이면 고른 방식(화면이 넘김). 아무것도 고르지 않았으면 예전처럼 필드를 두지 않는다(= 전체 자동).
  const chosenMode = prev ? (prev.assignmentMode ?? null) : (ASSIGNMENT_MODES.includes(mode) ? mode : state.pendingMode);
  const k = prev?.targetClassSettings?.classIds?.length || Math.max(2, imp.currentClasses.length);
  const ver = prev ? `r${(Number(String(prev.rosterVersion).replace(/\D/g, '')) || 1) + 1}` : 'r1';
  // 성적은 따로 가져와 반영해야 켜진다(S1 의 '성적 미사용' 기본값과 같게). 비워 두면 엔진이 '성적 사용'으로 보므로 명시한다.
  const built = buildProjectFromRoster(imp, { projectId: prev?.projectId ?? uid('prj'), rosterVersion: ver, targetClassIds: [], academicSettings: { enabled: false } });
  const project = built.project;
  project.targetClassSettings = defaultTargetSettings(project.students, k);
  project.numberingRule = 'name_ko';
  if (prev?.balanceSettings) project.balanceSettings = deepClone(prev.balanceSettings);
  if (chosenMode) project.assignmentMode = chosenMode;
  // 명단이 바뀌면 학생 ID 가 달라지므로 예전 기초 배정안은 쓸 수 없다(보정 기준은 남긴다).
  if (chosenMode === 'repair' && prev?.repairSettings) project.repairSettings = deepClone(prev.repairSettings);
  const r = commitProject(project, { resetAll: true });
  set({ studentNoById: imp.studentNoById ?? {}, scoresImport: null, classKeys: {}, commonKey: '', baseImport: null, pendingMode: null });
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

// ---------------------------------------------------------------------------
// [G2A] 편성 방식 · 기초 반편성 엑셀 · 보정 기준
// ---------------------------------------------------------------------------
/**
 * 편성 방식 고르기('repair' | 'full').
 * - 프로젝트가 없으면 고른 값만 기억한다(명단·기초 배정 파일로 프로젝트를 만들 때 넣는다).
 * - 편성안이 하나라도 있으면 바꾸지 않는다({ ok:false, code:'HAS_PLANS' }).
 * - 보정 → 전체 자동으로 바꾸면 기초 배정안을 지운다(전체 자동은 예전과 완전히 같게 동작해야 하므로).
 */
function chooseMode(mode) {
  if (!ASSIGNMENT_MODES.includes(mode)) return { ok: false, code: 'BAD_MODE' };
  if (!state.project) { set({ pendingMode: mode, baseImport: null }); return { ok: true }; }
  if (state.planOrder.length) {
    say('warn', MODE_LOCKED_TEXT);
    return { ok: false, code: 'HAS_PLANS' };
  }
  if (assignmentModeOf(state.project) === mode) return { ok: true };
  const r = updateProject((p) => {
    p.assignmentMode = mode;
    if (mode === 'full') { delete p.baseAssignment; }
    else if (!p.repairSettings) p.repairSettings = defaultRepairSettings();
  });
  if (r.ok) set({ baseImport: null });
  return r;
}

/**
 * 기초 반편성 엑셀(또는 붙여 넣은 글) 읽기. 반영하지 않고 읽은 결과만 보여 준다.
 * 프로젝트가 없으면 '파일로 시작'(명단·석차·새 학급·기초 배정안을 한 번에), 있으면 '이미 있는 명단에 결합'.
 * [F3] 교사가 고른 값(classLabelFrom: 'sheet'|'title', skipSheets: [시트 이름])도 함께 기억한다. 프로그램이 대신 고르지 않는다.
 */
async function importBasePlanInput(input, { fileName = null, mapping = null, layout = 'auto', classLabelFrom = null, skipSheets = [], measure = null } = {}) {
  try {
    const bytes = input instanceof Uint8Array ? input : null;
    const XLSX = bytes && looksLikeXlsx(bytes) ? await loadXlsx() : null;
    const from = classLabelFrom === 'sheet' || classLabelFrom === 'title' ? classLabelFrom : null;
    const skip = [...new Set((Array.isArray(skipSheets) ? skipSheets : []).filter((x) => typeof x === 'string' && x))];
    const parsed = parseBasePlan(input, { XLSX, mapping, layout, classLabelFrom: from, skipSheets: skip });
    const sourceLabel = fileName ?? '';
    // [F4] 석차·성적을 무엇으로 쓸지: 교사가 고른 값('rank'|'score'|'none'). 둘 다 있으면 고르기 전에는 반영하지 않는다.
    const chosen = MEASURES.includes(measure) ? measure : null;
    const m = parsed.measures ?? {};
    const needMeasureChoice = !!(m.rankColumn && m.scoreColumn) && !chosen;
    const usable = chosen && ((chosen === 'rank' && !m.rankColumn) || (chosen === 'score' && !m.scoreColumn)) ? null : chosen;
    const common = { input, fileName, mapping, layout, classLabelFrom: from, skipSheets: skip, parsed, measure: usable, needMeasureChoice };
    const measureOpt = usable ?? 'auto';
    let baseImport;
    if (!state.project) {
      const build = buildProjectFromBasePlan(parsed, { projectId: uid('prj'), rosterVersion: 'r1', sourceLabel, measure: measureOpt });
      baseImport = { kind: 'start', ...common, build };
    } else {
      const match = matchBasePlanToProject(parsed, state.project, { studentNoById: state.studentNoById, measure: measureOpt });
      baseImport = { kind: 'attach', ...common, match };
    }
    set({ baseImport });
    return baseImport;
  } catch (e) { say('error', `기초 반편성 파일을 읽지 못했습니다: ${errText(e)}`); return null; }
}
/**
 * [F3] 이미 읽은 같은 파일을 교사가 고른 값으로 다시 읽는다(파일을 다시 고르지 않아도 된다).
 * patch: { mapping?, layout?, classLabelFrom?, skipSheets?, measure? } — 주지 않은 값은 지난번 값을 그대로 쓴다.
 */
function rereadBaseImport(patch = {}) {
  const imp = state.baseImport;
  if (!imp) return Promise.resolve(null);
  const pick = (k) => (Object.prototype.hasOwnProperty.call(patch, k) ? patch[k] : imp[k]);
  return importBasePlanInput(imp.input, {
    fileName: imp.fileName, mapping: pick('mapping') ?? null, layout: pick('layout') ?? 'auto',
    classLabelFrom: pick('classLabelFrom') ?? null, skipSheets: pick('skipSheets') ?? [], measure: pick('measure') ?? null,
  });
}
const MEASURES = ['rank', 'score', 'none'];
function clearBaseImport() { set({ baseImport: null }); }

/**
 * 읽은 기초 배정안을 반영한다. 오류가 하나라도 있으면 아무것도 바꾸지 않는다(부분 반영 금지).
 * - 'start': 새 프로젝트(보정 방식)를 만든다.
 * - 'attach': 지금 명단에 결합한다. 학생 ID·명단 버전은 그대로라 이미 받은 제출이 그대로 유효하다.
 *   이미 만든 편성안은 '예전 기초 배정안으로 만든 안'으로 표시된다(다시 보정해야 확정 가능).
 */
function applyBasePlan() {
  const imp = state.baseImport;
  if (!imp) return { ok: false };
  // [F4] 석차·성적 열이 둘 다 있으면 교사가 고르기 전에는 반영하지 않는다(프로그램이 대신 고르지 않는다).
  if (imp.needMeasureChoice) { say('warn', MEASURE_CHOICE_NEEDED_TEXT); return { ok: false, code: 'MEASURE_CHOICE_NEEDED' }; }
  if (imp.kind === 'start') {
    if (!imp.build?.ok) return { ok: false, code: 'BASE_PLAN_NOT_OK', issues: imp.build?.issues ?? [] };
    if (state.project) return { ok: false, code: 'PROJECT_EXISTS' };
    const r = commitProject(deepClone(imp.build.project), { resetAll: true });
    set({ studentNoById: { ...(imp.build.studentNoById ?? {}) }, rosterImport: null, scoresImport: null, classKeys: {}, commonKey: '', baseImport: null, pendingMode: null });
    if (r.ok) {
      const p = state.project;
      const n = activeStudents(p).length;
      say('ok', `기초 반편성안으로 시작했습니다 — 학생 ${n}명, 새 학급 ${p.targetClassSettings.classIds.length}개 반. 이제 담임 선생님께 배포 파일을 만들어 드리면 됩니다.`);
    }
    return r;
  }
  if (!imp.match?.ok || !state.project) return { ok: false, code: 'BASE_PLAN_NOT_OK', issues: imp.match?.issues ?? [] };
  let next;
  try {
    next = applyBasePlanToProject(state.project, imp.match, { sourceLabel: imp.fileName ?? '', sizeTolerance: repairSettingsOf(state.project).sizeTolerance });
  } catch (e) {
    const text = e?.code === 'ROSTER_CHANGED' ? '그사이 명단이 바뀌었습니다. 기초 반편성 파일을 다시 읽어 주세요.'
      : e?.code === 'FIXED_CLASS_UNKNOWN' ? '학급 고정에 쓴 새 반이 기초 배정안에 없습니다. 학급 고정을 풀거나 다시 정한 뒤 반영해 주세요.'
        : '기초 배정안을 반영하지 못했습니다. 파일 내용을 다시 확인해 주세요.';
    say('error', text);
    return { ok: false, code: e?.code ?? 'APPLY_FAILED', issues: e?.issues ?? [] };
  }
  const hadBase = !!state.project.baseAssignment;
  const hadPlans = state.planOrder.length > 0;
  const r = commitProject(next);
  if (r.ok) {
    set({ baseImport: null });
    say('ok', `${hadBase ? '기초 배정안을 새 파일로 바꿨습니다' : '기초 배정안을 결합했습니다'} — 새 학급 ${next.targetClassSettings.classIds.length}개 반. 이미 받은 제출 자료는 그대로입니다.${hadPlans ? ' 이미 만든 안은 예전 기초 배정안으로 만든 안이라 다시 보정해야 확정할 수 있습니다.' : ''}`);
  }
  return r;
}

/** 보정 기준 바꾸기. 반 평균 제한 해제는 limitAcademic:false 로만 저장한다(academicTolerance:null 은 언제나 '자동'). [개정 1] */
function setRepairSettings(patch) {
  if (!state.project) return { ok: false };
  const clean = { ...(patch ?? {}) };
  return updateProject((p) => { p.repairSettings = { ...repairSettingsOf(p), ...clean }; });
}
/** 엔진의 가정 계산(whatIf.change)을 교사가 고른 경우에만 보정 기준에 합친다. 옛 표현 { academicTolerance:null } = 평균 제한 해제. */
function whatIfToSettings(change) {
  const c = { ...(change ?? {}) };
  if (Object.prototype.hasOwnProperty.call(c, 'academicTolerance') && c.academicTolerance === null) { delete c.academicTolerance; c.limitAcademic = false; }
  return c;
}
/** "이 기준으로 바꾸고 다시 보정" — 교사가 누른 경우에만 부른다. */
function applyWhatIf(change, opts = {}) {
  const r = setRepairSettings(whatIfToSettings(change));
  if (!r.ok) return r;
  runRepair(opts);
  return { ok: true };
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
/**
 * [F3] 보정 방식에서 기초 배정안이 있으면 새 학급 수·이름·정원을 바꾸지 않는다(기초 배정안에서 정해진다).
 * validateProject 가 BASE_CAPACITY_MISMATCH 로 막기 전에 여기서 먼저 막는다. → null(바꿔도 됨) | { ok:false, code, message }
 */
export const REPAIR_CLASS_FIXED_TEXT = '새 학급과 정원은 기초 배정안에서 정해집니다. 바꾸려면 기초 배정 파일을 다시 가져와 주세요.';
function repairClassLocked() {
  const p = state.project;
  if (!p || assignmentModeOf(p) !== 'repair' || !p.baseAssignment) return null;
  say('warn', REPAIR_CLASS_FIXED_TEXT);
  return { ok: false, code: 'REPAIR_CLASS_FIXED', message: REPAIR_CLASS_FIXED_TEXT };
}
function setTargetClassCount(k, { fixedDecisions = null } = {}) {
  if (!state.project) return { ok: false };
  const locked = repairClassLocked();
  if (locked) return locked;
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
  const locked = repairClassLocked();
  if (locked) return locked;
  return updateProject((p) => {
    const c = p.targetClassSettings.classes.find((x) => x.classId === classId);
    if (c) Object.assign(c, patch);
  });
}
function setAllClassSizes(minSize, maxSize) {
  const locked = repairClassLocked();
  if (locked) return locked;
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
    retireStaleRun();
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
  retireStaleRun();
  return r;
}
function withdrawResolution(conflictKey) {
  const r = state.collector.withdrawResolution(conflictKey);
  set({ finalCheck: null });
  retireStaleRun();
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
  const inputKey = runInputKeyOf(state);
  set({ run: { status: 'running', requestId, phase: 'starting', startedAt: Date.now(), mode, timeLimitMs, firstDraftMs: null, inputKey }, notice: null });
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
      // [F4] 계산하는 동안 입력(방식·기초 배정안·설정·제출)이 바뀌었으면 결과를 쓰지 않는다
      if (runInputKeyOf(state) !== inputKey) { discardChangedRun(null); return; }
      acceptResult(m.result, snap.snapshot, { mode, timeLimitMs, inputKey });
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

/** [F4] 계산하는 동안 입력이 바뀌어 결과를 버린다(편성안을 만들지 않는다). kind: 'repair' | null(전체 자동) */
function discardChangedRun(kind) {
  set({ run: { status: 'discarded', ...(kind ? { kind } : {}) }, notice: { kind: 'warn', text: RUN_INPUT_CHANGED_TEXT[kind === 'repair' ? 'repair' : 'full'], at: Date.now() } });
}

function acceptResult(result, snapshot, { mode, timeLimitMs, inputKey = null }) {
  const run = { status: 'done', resultStatus: result.status, engine: result.engine, diagnosis: result.diagnosis, timings: result.timings, mode, timeLimitMs, candidateCount: result.candidates.length, inputKey };
  if (!result.candidates.length) { set({ run }); return; }
  const genNo = state.generations.length + 1;
  const generationId = `g${genNo}`;
  const classIds = state.collector.project.targetClassSettings?.classIds ?? [];
  const planMeta = { ...state.planMeta };
  const cards = { ...state.cards };
  const created = result.candidates.map((c, i) => {
    const plan = createPlan({ planId: `${generationId}-${c.label}`, snapshotId: snapshot.snapshotId, assignment: c.assignment });
    planMeta[plan.planId] = { label: genNo === 1 ? `${c.label}안` : `${c.label}안(${genNo}차)`, generationId, engine: c.engine, status: c.status, elapsedMs: c.elapsedMs, warnings: c.validation?.warnings ?? [], classIds: [...classIds] };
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

/**
 * [G2A] 자동 보정(기존 반편성안 보정 방식). 기초 배정안에서 담임 입력으로 드러난 문제만 가장 적은 이동으로 푼다.
 * 필수 조건은 절대 풀지 않고, 보정 기준도 교사가 바꾸기 전에는 넓히지 않는다(whatIf 는 가정 계산일 뿐).
 * 결과: REPAIRED → '보정안', NO_CHANGE_NEEDED → '기초 배정안 그대로' 편성안을 만든다. 그 밖의 상태는 편성안을 만들지 않는다.
 */
async function runRepair({ timeLimitMs = 10000 } = {}) {
  const { collector } = state;
  if (!collector || state.run.status === 'running') return;
  if (state.projectErrors.length) { say('error', '준비 단계의 설정에 고칠 곳이 있어 자동 보정을 할 수 없습니다. 준비 화면에서 먼저 고쳐 주세요.'); return; }
  const project = collector.project;
  if (assignmentModeOf(project) !== 'repair' || !project.baseAssignment) {
    set({ run: { status: 'blocked', kind: 'repair', code: 'NO_BASE_ASSIGNMENT' } });
    return;
  }
  const snap = collector.createSnapshot();
  if (!snap.ok) { set({ run: { status: 'blocked', kind: 'repair', code: 'COLLECT_NOT_READY', blockers: snap.blockers } }); return; }
  const inst = toEngineInstance(project, snap.snapshot);
  if (!inst.ok) { set({ run: { status: 'blocked', kind: 'repair', code: inst.code, message: inst.message, studentIds: inst.studentIds ?? [] } }); return; }
  const settings = repairSettingsOf(project);
  const base = project.baseAssignment;
  const requestId = `rep-${++seq}`;
  const myEpoch = epoch;
  const mine = () => myEpoch === epoch && state.run.requestId === requestId;
  const inputKey = runInputKeyOf(state);
  const marks = { settingsHash: settingsHashOf(project), setupHash: setupHashOf(project), classIds: [...(project.targetClassSettings?.classIds ?? [])], baseAssignment: base.assignment };
  set({ run: { status: 'running', kind: 'repair', requestId, phase: 'starting', startedAt: Date.now(), timeLimitMs, inputKey }, notice: null });
  let e;
  try {
    e = getEngine();
    await e.ready;
  } catch (err) {
    if (mine()) set({ run: { status: 'error', kind: 'repair', message: errText(err) } });
    killEngine();
    return;
  }
  if (!mine()) return;
  e.handlers.set(requestId, (m) => {
    if (!mine()) { e.handlers.delete(requestId); return; }
    if (m.type === 'PROGRESS') set({ run: { ...state.run, phase: m.phase } });
    else if (m.type === 'RESULT') {
      e.handlers.delete(requestId);
      // [F4] 계산하는 동안 입력(방식·기초 배정안·보정 기준·제출)이 바뀌었으면 결과를 쓰지 않는다
      if (runInputKeyOf(state) !== inputKey) { discardChangedRun('repair'); return; }
      acceptRepairResult(m.result, snap.snapshot, { settings, baseHash: base.contentHash, timeLimitMs, inputKey, ...marks });
    } else if (m.type === 'CANCELLED') {
      e.handlers.delete(requestId);
      set({ run: { status: 'cancelled', kind: 'repair' } });
    } else if (m.type === 'ERROR') {
      e.handlers.delete(requestId);
      set({ run: { status: 'error', kind: 'repair', message: m.error?.message ?? '계산 중 오류가 났습니다.' } });
    }
  });
  e.worker.postMessage({ type: 'RUN_REPAIR', requestId, instance: inst.instance, baseAssignment: base.assignment, criteria: settings, timeLimitMs });
}

const PLAN_MAKING = new Set(['REPAIRED', 'NO_CHANGE_NEEDED']);
function acceptRepairResult(result, snapshot, { settings, baseHash, timeLimitMs, inputKey = null, settingsHash = null, setupHash = null, classIds = null, baseAssignment = null }) {
  const minimality = result.minimality ?? { proven: false, method: null, lowerBound: null };
  const run = {
    status: 'done', kind: 'repair', resultStatus: result.status, diagnosis: result.diagnosis ?? null, minimality,
    stages: result.stages ?? null, movedCount: result.movedCount ?? null, timings: result.timings, timeLimitMs, settings, inputKey,
  };
  if (!PLAN_MAKING.has(result.status) || !result.assignment) { set({ run }); return; }
  const genNo = state.generations.length + 1;
  const generationId = `g${genNo}`;
  const repairNo = state.generations.filter((g) => g.mode === 'repair' && PLAN_MAKING.has(g.status)).length + 1;
  const head = result.status === 'NO_CHANGE_NEEDED' ? '기초 배정안 그대로' : '보정안';
  const label = repairNo === 1 ? head : `${head}(${repairNo}차)`;
  const plan = createPlan({ planId: `${generationId}-R`, snapshotId: snapshot.snapshotId, assignment: result.assignment });
  // [F4] 자동 보정 직후 배정(기초 배정과 달라진 학생만)과 그 지문 — 직접 고친 뒤·복제한 뒤에도 자동 설명과 지금 안을 구분한다
  const autoChanges = {};
  if (baseAssignment) for (const [id, cls] of Object.entries(plan.assignment)) if (baseAssignment[id] !== undefined && baseAssignment[id] !== cls) autoChanges[id] = cls;
  const meta = {
    label, generationId, mode: 'repair', status: result.status, engine: result.engineVersion ?? null,
    proven: !!minimality.proven, movedCount: result.movedCount ?? 0, hardMovedCount: result.stages?.hard?.movedCount ?? null, baseHash,
    settingsHash, setupHash, classIds: classIds ? [...classIds] : null, autoHash: assignmentHashOf(plan.assignment), autoChanges,
    // [F3] 같은 인원 안의 비교를 다 했는지, 2단계를 시간 때문에 끝까지 못 했는지(문장 고르기용)
    tieBreakProven: minimality.tieBreakProven === false ? false : minimality.tieBreakProven === true ? true : null,
    softTimeLimited: softTimeLimited(result.stages),
  };
  const generation = {
    generationId, snapshotId: snapshot.snapshotId, createdAt: new Date().toISOString(), mode: 'repair', status: result.status, engine: result.engineVersion ?? null,
    proven: !!minimality.proven, minimality: { ...minimality }, movedCount: result.movedCount ?? 0, hardMovedCount: result.stages?.hard?.movedCount ?? null,
    settings: { ...settings }, baseHash, settingsHash, setupHash, planIds: [plan.planId],
  };
  const notice = result.status === 'NO_CHANGE_NEEDED'
    ? { kind: 'ok', text: '옮길 학생이 없습니다. 기초 배정안을 그대로 쓸 수 있습니다(같은 편성안을 만들어 두었습니다).', at: Date.now() }
    : { kind: 'ok', text: `${label}을 만들었습니다 — 학생 ${result.movedCount}명을 바꿨습니다.`, at: Date.now() };
  putPlans([plan], {
    run, planMeta: { ...state.planMeta, [plan.planId]: meta }, generations: [...state.generations, generation], planOrder: [...state.planOrder, plan.planId],
    activePlanId: state.council ? state.activePlanId : plan.planId, settingsChanged: false, selection: createSelection(), moveTarget: null, finalCheck: null,
    screen: state.screen === 'S3' ? 'S4' : state.screen, notice,
  });
}

/** 실행 중 취소: Worker 를 바로 멈추고 다음 실행 때 새로 만든다. */
function cancelRun() {
  if (state.run.status !== 'running') return;
  killEngine();
  set({ run: { status: 'cancelled', ...(state.run.kind ? { kind: state.run.kind } : {}) } });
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
  if (!c || c.incompatible) return;
  // [F4] 편차 설명 카드는 전체 자동 방식 전용이다(가중치 점수로 교환을 추천하므로 보정 방식의 원칙과 맞지 않는다).
  if (c.meta?.mode === 'repair' || modeOf(state) === 'repair') return;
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
  if (!c || c.incompatible || c.plan.status === 'confirmed') return;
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
  if (c.incompatible) { say('warn', '예전 학급 구성으로 만든 안은 복제할 수 없습니다. 수합 화면에서 다시 만들어 주세요.'); return; }
  if (state.council) { say('warn', '협의회가 열려 있는 동안에는 편성안을 복제할 수 없습니다.'); return; }
  const planId = `${c.plan.planId}-c${++seq}`;
  const plan = clonePlan(c.plan, planId);
  // 복제본은 원안의 기록(만들 때의 기초 배정안·보정 기준·설정 지문, 자동 보정 직후 배정 지문)을 그대로 물려받는다.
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
  if (c.incompatible) { say('warn', '예전 학급 구성으로 만든 안으로는 협의회를 열 수 없습니다. 수합 화면에서 다시 만들어 주세요.'); return { ok: false, code: 'INCOMPATIBLE' }; }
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
  if (!c || c.incompatible) return null;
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
  // [F4] 마지막으로 확정한 안이 최종 출력 대상이다(확정안이 여럿이어도 내보내기는 이 안 하나만 쓴다).
  set({ plans, finalPlanId: r.plan.planId, selection: createSelection(), moveTarget: null, notice: { kind: 'ok', text: `${c.meta.label}을 최종 확정했습니다. 이제 엑셀로 내려받을 수 있습니다.`, at: Date.now() } });
  return { ok: true };
}

/**
 * [F4] 최종 출력 대상(마지막으로 확정한 안)의 id. 기억한 값이 없으면(옛 작업 파일)
 * "지금 자료와 맞는 확정안 중 가장 나중 것", 그것도 없으면 가장 나중에 확정한 안. 확정안이 없으면 null.
 */
function finalPlanIdOf(s = state) {
  if (s.finalPlanId && s.plans[s.finalPlanId]?.status === 'confirmed') return s.finalPlanId;
  return latestConfirmedOf(s, { valid: true }) ?? latestConfirmedOf(s, { valid: false });
}
function latestConfirmedOf(s, { valid }) {
  let best = null;
  s.planOrder.forEach((id, i) => {
    const p = s.plans[id];
    if (p?.status !== 'confirmed') return;
    if (valid) { const c = ctxOf(s, id); if (!c || c.stale) return; }
    const at = Date.parse(p.confirmedAt ?? '') || 0;
    if (!best || at > best.at || (at === best.at && i > best.i)) best = { id, at, i };
  });
  return best?.id ?? null;
}
/**
 * [F4] 내보내도 되는가: 최종 출력 대상이 확정돼 있고, 지금 자료(기초 배정안·제출·보정 기준·학급 구성)와 맞아야 한다.
 * → { ok:true, ctx } | { ok:false, code:'NOT_CONFIRMED'|'STALE', ctx?, message }
 */
function exportReadyOf(s = state) {
  const id = finalPlanIdOf(s);
  const c = id ? ctxOf(s, id) : null;
  if (!c || c.plan.status !== 'confirmed') return { ok: false, code: 'NOT_CONFIRMED', message: '편성안을 최종 확정하면 내려받을 수 있습니다.' };
  if (c.stale) return { ok: false, code: 'STALE', ctx: c, message: EXPORT_BLOCKED_TEXT[c.meta?.mode === 'repair' ? 'repair' : 'full'] };
  return { ok: true, ctx: c };
}

async function exportResult({ kind, format = 'xlsx', approvedSensitiveFields = [] }) {
  // [F4] 화면의 단추와 별개로 여기서도 다시 검사한다: 확정 뒤 자료가 바뀐 안은 어떤 파일도 만들지 않는다.
  const ready = exportReadyOf(state);
  if (!ready.ok) { say('error', ready.message); return { ok: false, code: ready.code, message: ready.message }; }
  const c = ready.ctx;
  try {
    const XLSX = format === 'xlsx' ? await loadXlsx() : null;
    const hostState = { project: state.collector.project, snapshot: c.snapshot, plan: { planId: c.plan.planId, version: c.plan.version, assignment: c.plan.assignment } };
    // [G2A] 교사용: 기초 배정안이 있으면 '변경 내역' 근거 문장(현황판과 같은 문장)을 함께 넘긴다.
    const changeRows = kind === 'teacher' ? baseCompareOf(state, c.plan.planId)?.changeRows ?? null : null;
    // 연습(가상 자료) 중에 내려받는 파일은 이름 앞에 '연습_'을 붙여 실제 결과 파일과 헷갈리지 않게 한다.
    const fileBaseName = stash ? (kind === 'teacher' ? '연습_반편성_교사용' : '연습_반편성_게시용') : null;
    const r = exportAssignment(hostState, { kind, format, approvedSensitiveFields, XLSX, changeRows, fileBaseName });
    if (!r.ok) { say('error', r.message); return r; }
    downloadBytes(r.bytes, r.fileName, r.mimeType);
    say('ok', `${r.fileName} 을(를) 내려받았습니다(${r.rowCount}명, 열: ${r.columns.join('·')}).`);
    return r;
  } catch (e) { say('error', `내보내지 못했습니다: ${errText(e)}`); return { ok: false }; }
}
/** [F4] 교사용 변경 내역만 따로 내려받기(CSV 는 시트가 하나라 별도 파일). 기초 배정안이 있을 때만. 게시용에는 없다. */
async function exportChanges({ format = 'csv' } = {}) {
  const ready = exportReadyOf(state);
  if (!ready.ok) { say('error', ready.message); return { ok: false, code: ready.code, message: ready.message }; }
  const c = ready.ctx;
  if (!state.collector.project.baseAssignment) { say('error', '기초 배정안이 없어 변경 내역이 없습니다.'); return { ok: false, code: 'NO_BASE_ASSIGNMENT' }; }
  try {
    const XLSX = format === 'xlsx' ? await loadXlsx() : null;
    const hostState = { project: state.collector.project, snapshot: c.snapshot, plan: { planId: c.plan.planId, version: c.plan.version, assignment: c.plan.assignment } };
    const changeRows = baseCompareOf(state, c.plan.planId)?.changeRows ?? null;
    const r = exportChangeList(hostState, { format, changeRows, XLSX, fileBaseName: stash ? '연습_반편성_변경내역' : null });
    if (!r.ok) { say('error', r.message ?? '변경 내역을 만들지 못했습니다.'); return r; }
    downloadBytes(r.bytes, r.fileName, r.mimeType);
    say('ok', `${r.fileName} 을(를) 내려받았습니다(변경 ${r.rowCount}명).`);
    return r;
  } catch (e) { say('error', `내보내지 못했습니다: ${errText(e)}`); return { ok: false }; }
}

/** 담당자 작업 파일 저장(암호화). 비밀번호·토큰은 들어가지 않는다. */
async function saveWorkspace(key) {
  if (stash) { say('warn', PRACTICE_NO_WORKSPACE_TEXT); return { ok: false, code: 'IN_PRACTICE' }; }
  const { collector } = state;
  if (!collector) return { ok: false };
  if (!key || key.length < MIN_PASSWORD_LENGTH) { say('error', `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`); return { ok: false, code: 'WEAK_PASSWORD' }; }
  const myEpoch = epoch;
  set({ busy: '작업 파일을 암호화하는 중입니다…' });
  try {
    const generations = state.generations.map((g) => ({ ...g, planMeta: Object.fromEntries(state.planOrder.filter((id) => state.planMeta[id]?.generationId === g.generationId).map((id) => [id, state.planMeta[id]])) }));
    const ws = collector.toWorkspace({ generations, changeLog: state.changeLog });
    // [F4] 지금 보고 있는 안과 최종 출력 대상(마지막으로 확정한 안)을 함께 저장해, 열 때 그대로 되살린다.
    ws.view = { activePlanId: state.activePlanId ?? null, finalPlanId: finalPlanIdOf(state) };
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
  if (stash) { say('warn', PRACTICE_NO_WORKSPACE_TEXT); return { ok: false, code: 'IN_PRACTICE' }; }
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
  const generations = back.generations.map(({ planMeta: _m, ...g }) => g);
  // [F4] 저장할 때 보던 안·최종 출력 대상을 되살린다. 그 기록이 없는 옛 파일은 지금 자료와 맞는 확정안 중 가장 나중 것을 먼저 연다.
  const view = r.workspace?.view ?? {};
  const has = (id) => typeof id === 'string' && !!plans[id];
  const draft = { ...blankState(), collector, plans, planOrder, planMeta, settingsChanged: false };
  const finalPlanId = has(view.finalPlanId) && plans[view.finalPlanId].status === 'confirmed' ? view.finalPlanId : finalPlanIdOf(draft);
  const firstConfirmed = planOrder.find((id) => plans[id].status === 'confirmed');
  const activePlanId = has(view.activePlanId) ? view.activePlanId
    : (latestConfirmedOf(draft, { valid: true }) ?? firstConfirmed ?? planOrder[planOrder.length - 1] ?? null);
  state = {
    ...blankState(), rev: state.rev + 1, role: 'coordinator', tutorial: state.tutorial,
    project: deepClone(collector.project), collector, plans, planOrder, planMeta, activePlanId, finalPlanId,
    generations, changeLog: back.changeLog,
    screen: planOrder.length ? 'S4' : 'S3',
    notice: { kind: 'ok', text: '작업 파일을 불러왔습니다. 반별 비밀번호는 파일에 저장되지 않으므로, 제출 파일을 더 받으려면 다시 입력해 주세요.', at: Date.now() },
  };
  emit();
  return { ok: true };
}
/**
 * [F4] 처음부터 새로 시작: 이 창의 명단·제출·편성안을 지우고 준비 화면으로 간다(편성 방식은 다시 고를 수 있다).
 * 작업 파일로 저장해 둔 것은 그대로 남는다. 화면이 확인 창을 거친 뒤에만 부른다.
 */
function startOver() {
  killEngine();
  disposeCouncil(state.council);
  epoch += 1;
  const mode = modeOf(state);
  state = { ...blankState(), rev: state.rev + 1, role: 'coordinator', screen: 'S1', tutorial: state.tutorial, pendingMode: mode, notice: { kind: 'ok', text: START_OVER_DONE_TEXT, at: Date.now() } };
  emit();
  return { ok: true };
}
/** 세션 끝내기: 이 탭 메모리의 모든 자료를 지운다. */
function wipeAll() {
  if (stash) { say('warn', PRACTICE_NO_WIPE_TEXT); return { ok: false, code: 'IN_PRACTICE' }; }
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
  // 'repair'(기존 반편성안 보정 · 담당자) | 'coordinator'(전체 자동 반편성 · 담당자) | 'homeroom'(담임)
  const track = d.track === 'homeroom' || d.role === 'homeroom' ? 'homeroom' : d.track === 'repair' ? 'repair' : 'coordinator';
  // view: 'coach'(가이드를 따라가는 중) | 'free'(가이드 없이 연습 자료로 자유롭게 살펴보는 중)
  const base = { ...blankState(), tutorial: { active: true, track, view: d.view === 'free' ? 'free' : 'coach' } };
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
    studentNoById: { ...(demo.studentNoById ?? {}) }, pendingMode: ASSIGNMENT_MODES.includes(demo.pendingMode) ? demo.pendingMode : null,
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

/** 연습 중 가이드 ↔ 자유롭게 살펴보기 전환을 적어 둔다(연습 자료는 그대로 둔다). */
function setTutorialView(view) {
  if (!stash || !state.tutorial) return { ok: false };
  const v = view === 'free' ? 'free' : 'coach';
  if (state.tutorial.view !== v) set({ tutorial: { ...state.tutorial, view: v } });
  return { ok: true };
}
/**
 * 지금 연습 자료의 상태 요약(가이드로 돌아올 때 멈췄던 장면을 이어 볼 수 있는지 판단: tourLogic.practiceFits).
 * 학생 이름 등 자료 내용은 담지 않는다.
 */
function practiceFacts(s = state) {
  const dash = s.collector ? s.collector.dashboard() : null;
  return {
    active: !!stash && !!s.tutorial?.active,
    track: s.tutorial?.track ?? null,
    view: s.tutorial?.view ?? null,
    role: s.role,
    hasHomeroom: !!s.homeroom,
    hasCollector: !!s.collector,
    mode: modeOf(s),
    hasBase: !!s.collector?.project?.baseAssignment,
    planCount: s.planOrder.length,
    allSubmitted: !!dash && dash.notSubmittedClasses.length === 0,
  };
}
/** 연습 중에 보관해 둔 선생님 자료에 아직 저장하지 않은 작업이 있는가(창 닫기 확인용). */
const practiceHidesUnsaved = () => !!stash && (!!stash.homeroom?.dirty || !!stash.project);
/** 연습 중에는 작업 파일 저장·불러오기·모두 지우기를 하지 않는다(연습 자료가 선생님 자료·작업 파일과 섞이지 않게). */
const PRACTICE_NO_WORKSPACE_TEXT = '연습 중에는 작업 파일을 저장하거나 불러오지 않습니다. 연습 자료가 선생님 작업 파일과 섞이지 않게 하려는 것입니다. 연습을 끝내면 다시 쓸 수 있습니다.';
const PRACTICE_NO_WIPE_TEXT = '연습 중에는 자료 지우기를 하지 않습니다. 연습을 끝내면 연습 자료는 모두 버려지고 선생님 원래 자료가 그대로 돌아옵니다.';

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
  if (key === 'planReady' && !state.planOrder.length && state.run.status !== 'running') {
    if (modeOf(state) === 'repair' && state.collector.project.baseAssignment) runRepair();
    else generate({ mode: 'single' });
  }
  return { ok: true };
}

/** 가이드/설명 요청. TourOverlay 가 연결돼 있으면 그쪽이 처리하고, 없으면 내장 동작(설명 펼치기·가상 자료 체험)으로 대신한다. */
const TOUR_TRACKS = ['repair', 'coordinator', 'homeroom'];
/**
 * [▶ 가이드](kind 'tutorial')를 눌렀을 때 고를 트랙: 담임 → 담임 트랙, 담당자 → 지금 편성 방식의 트랙
 * (보정 → 'repair', 전체 자동 → 'coordinator'. 프로젝트가 없으면 고른 방식, 고르지 않았으면 추천인 보정).
 */
function tutorialTrackOf(s = state) {
  if (s.role === 'homeroom') return 'homeroom';
  return modeOf(s) === 'repair' ? 'repair' : 'coordinator';
}
/**
 * @param {'help'|'tutorial'|'repair'|'coordinator'|'homeroom'} kind
 * @param {{ view?:'coach'|'free' }} [opts] view 'free' = 가이드 없이 연습 자료로 자유롭게 살펴보기(트랙을 고른 요청만)
 */
function requestTour(kind, opts = {}) {
  if (kind !== 'help' && tourBlockedBy()) { say('warn', TOUR_BUSY_TEXT(state.busy)); return; }
  const track = TOUR_TRACKS.includes(kind) ? kind : kind === 'tutorial' ? tutorialTrackOf() : null;
  const view = track && opts?.view === 'free' ? 'free' : track ? 'coach' : null;
  const req = { kind, track, view, screen: state.screen, role: state.role, at: Date.now() };
  set({ tourRequest: req });
  let handled = false;
  if (tourHandler) { try { handled = tourHandler(req) !== false; } catch { handled = false; } }
  if (handled) return;
  if (kind === 'help') toggleHelp();
  else if (track) enterTutorialSandbox({ track, view });
}
function clearTourRequest() { if (state.tourRequest) set({ tourRequest: null }); }

export const actions = {
  go, setRole, goHome, clearNotice, toggleHelp, say,
  importRosterInput, applyRoster, importScoresInput, applyScores, setAcademicOff,
  chooseMode, importBasePlanInput, rereadBaseImport, clearBaseImport, applyBasePlan, setRepairSettings, applyWhatIf, runRepair,
  setTargetClassCount, setTargetClass, setAllClassSizes, setGenderRule, setPriorities, addFixed, removeFixed,
  setKeyMode, setClassKey, setCommonKey, buildPacks, downloadPack,
  openHomeroomFile, selectHomeroomStudent, setGrade, confirmGrade, unreviewGrade, confirmAllUnreviewed, addHomeroomRelation, removeHomeroomRelation, exportHomeroom, closeHomeroom,
  importSubmissionFiles, retryPendingFiles, dropPendingFile, clearImportReport, previewResolution, resolveConflict, withdrawResolution,
  generate, cancelRun, resetRun, selectPlan, requestCard, previewSuggestion,
  toggleSelect, clearSelect, confirmSwitchSel, cancelSwitchSel, setMoveTarget, commitEdit, undoEdit, redoEdit, duplicatePlan,
  openCouncil, endCouncil, approveClient, denyClient, rotateJoinCode, setBoardLevel, setStatsLevel, openBoardWindow, addPeer, acceptPeerAnswer, removePeer,
  participantConnect, participantRejoin, participantLeave, participantReset,
  runFinalCheck, confirmFinal, exportResult, exportChanges, downloadTemplate, saveWorkspace, loadWorkspace, wipeAll, startOver,
  enterTutorialSandbox, exitTutorialSandbox, tutorialEnsure, requestTour, clearTourRequest, setTutorialView,
};

export const store = {
  get: () => state,
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  actions,
  selectors,
  isTutorialActive,
  /** 연습 자료 상태 요약(가이드로 돌아올 장면 판단용) */
  practiceFacts: () => practiceFacts(),
  /** 연습 중인데 보관해 둔 선생님 자료에 저장하지 않은 작업이 있는가 */
  practiceHidesUnsaved,
  /** 지금 가이드(체험)를 시작할 수 없는 이유(진행 중인 일 안내 문장) 또는 null */
  tourBlockedBy,
  /** TourOverlay 연결용: (req:{kind,screen,role}) => false 를 돌려주면 내장 동작으로 넘어간다. */
  setTourHandler(fn) { tourHandler = typeof fn === 'function' ? fn : null; },
};

export { enterTutorialSandbox, exitTutorialSandbox, isTutorialActive };
