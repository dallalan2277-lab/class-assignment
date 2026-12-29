// 반편성 결과. 선택과 미리 보기는 내 화면에만, 적용한 새 반 칸만 공동 표에 남는다.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { friendlyError } from '../../collab/backend.mjs';
import { buildPlanOperation, computeSheetBundles, previewMoves, previewUndo, problemKey, resolvePlanPair } from '../../collab/swapPreview.mjs';
import { ConfirmModal } from '../components/common.jsx';
import { PlanActionBar, useAutoAssign } from './PlanOwner.jsx';
import { ClassBalanceTable, PlanKpis, PlanMain } from './PlanBoard.jsx';
import { PlanSidePanel } from './PlanSidePanel.jsx';
import { jumpToRows, readPlanView, readScorePref, relationsByStudent, studentLabel, writePlanView } from './shared.jsx';
import { useDocked } from './shell.jsx';

function calculate(sheet, selection, bundles) {
  const { a, b, target, gather } = selection;
  if (!a || (!b && !target)) return {};
  const mode = b ? 'swap' : gather ? 'gather' : bundles.get(a.id)?.incomplete ? 'assign' : 'move';
  const operation = buildPlanOperation({ ...sheet, mode, sourceIds: [a.id], targetIds: b ? [b.id] : [], targetClassNo: target });
  const preview = operation.ok ? previewMoves({ ...sheet, moves: operation.moves }) : null;
  return { operation, preview };
}

const reverse = (moves) => moves.map(({ studentId, from, to }) => ({ studentId, from: to, to: from }));
const newProblems = ({ hard }) => [...hard.introduced, ...hard.worsened, ...hard.revealed];
const warningsFor = (check) => newProblems(check).map((p) => p.text).join(' ');

export function PlanTab({
  backend, students, relations, analysis, rawSettings, isOwner, who, flashes,
  jump, clearJump, selectedId, setSelectedId, practice, offline, goInput, openImport, auto, setAuto, onToast,
}) {
  const { plan, settings } = analysis;
  const [mode, setMode] = useState(() => readPlanView() ?? 'board');
  const [zoom, setZoom] = useState(null);
  // 배정 전에는 편성 도구를 먼저 보여 주고, 배정한 명단은 넓게 펼쳐 시작한다.
  const [focusList, setFocusList] = useState(() => !!plan.assigned);
  const desktop = useDocked();
  const focused = mode === 'board' && focusList;
  // 7개 반 이상은 현황을 펼쳐도 비교할 수 있도록 검토 창을 서랍으로 유지한다.
  const compare = mode === 'board' && (focused || (desktop && settings.classCount >= 7));
  const docked = desktop && !compare;
  const [query, setQuery] = useState('');
  const [planCls, setPlanCls] = useState('all');
  const [order, setOrder] = useState(() => mode === 'board' ? 'gradeLow' : 'seat');
  const [scorePref] = useState(readScorePref);
  const [pending, setPending] = useState(null);
  const [filter, setFilter] = useState(null);
  const [tab, setTab] = useState(isOwner && (auto.running || auto.result || (!analysis.canRun.ok && !plan.assigned)) ? 'auto' : 'problems');
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [warnings, setWarnings] = useState({});
  const [confirm, setConfirm] = useState(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const sheet = useMemo(() => ({ students, relations, settings: rawSettings, before: analysis }), [students, relations, rawSettings, analysis]);
  const rows = useMemo(() => {
    const blank = new Set(analysis.blankRows);
    return students.filter((s) => !blank.has(s.id));
  }, [students, analysis.blankRows]);
  const anyScore = rows.some((s) => typeof s.score === 'number');
  const showScore = anyScore && scorePref !== false;
  useEffect(() => {
    if (!showScore && order === 'score') setOrder('seat');
  }, [showScore, order]);
  const byId = useMemo(() => new Map(rows.map((s) => [s.id, s])), [rows]);
  const relBy = useMemo(() => relationsByStudent(relations), [relations]);
  const bundles = useMemo(() => computeSheetBundles(sheet).byStudent, [sheet]);
  const selection = useMemo(() => {
    const a = byId.get(choice.a), b = byId.get(choice.b);
    const pair = a && b ? resolvePlanPair(a, b, bundles, settings.classCount) : choice;
    return { ...pair, a: byId.get(pair.a), b: byId.get(pair.b) };
  }, [choice, byId, bundles, settings.classCount]);
  const { operation, preview } = useMemo(() => calculate(sheet, selection, bundles), [sheet, selection, bundles]);
  const history = auto.moveHistory ?? [];

  // 다른 담임이 새 반이나 관계를 고쳐 해결한 문제는 표 아래에 계속 남기지 않는다.
  useEffect(() => {
    setWarnings((prev) => {
      if (!Object.keys(prev).length) return prev;
      const keys = new Set(plan.problems.hard.map(problemKey));
      const current = Object.entries(prev).filter(([id, w]) => !w.entry ||
        (byId.get(id)?.newClass === w.entry.moves[0].to && w.keys.some((key) => keys.has(key))));
      return current.length === Object.keys(prev).length ? prev : Object.fromEntries(current);
    });
  }, [plan, byId]);

  const show = (next, reveal = true) => { setTab(next); setOpen(!docked && reveal); setError(''); };
  useEffect(() => { if (docked) setOpen(false); }, [docked]);
  const showProblems = (kind) => { setFilter(kind); show('problems'); };
  const showAuto = () => show('auto');
  const conflictText = ({ conflicts, count }) => {
    const unknown = conflicts.some((c) => !c.missing && !c.by);
    const names = conflicts.map((c) => {
      const name = studentLabel(byId.get(c.studentId));
      if (c.missing) return `${name} · 명단에서 삭제됨`;
      return c.by ? `${name} · ${who(c.by)} 선생님이 수정` : name;
    });
    return [count && `${count}명만 먼저 반영됐습니다.`, unknown && '그사이 다른 곳에서 새 반이 바뀌었습니다.',
      names.join(', ') + '.', '최신 표에서 다시 확인해 주세요.'].filter(Boolean).join(' ');
  };
  const control = useAutoAssign({ backend, auto, setAuto, students, relations, rawSettings, analysis, offline, showAuto, conflictText });
  useEffect(() => {
    if (isOwner && (auto.result || auto.running)) showAuto();
  }, [isOwner, auto.result, !!auto.running]);

  const clear = () => {
    if (choice.a && choice.a === selectedId) setSelectedId?.(null);
    setChoice({}); setError(''); setOpen(false);
  };
  const changeView = (value) => { setZoom(null); setMode(value); writePlanView(value); };
  const onGo = (target) => {
    setOpen(false);
    // 문제 목록에는 여러 반이 함께 올 수 있으므로 모든 대상을 보드에 다시 그린다.
    setZoom(null);
    setQuery('');
    setPlanCls('all');
    setPending({ ...target });
  };
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => {
      const ids = pending.studentIds ?? [];
      const selectors = ids.length ? ids.map((id) => `.plan-main [data-plan-id="${CSS.escape(id)}"]`)
        : (pending.classNos ?? []).map((n) => `.plan-main .class-lane[data-class-no="${n}"], .plan-main tr[data-class-no="${n}"]`);
      jumpToRows(selectors);
    }, 35);
    const reset = setTimeout(() => setPending(null), 2100);
    return () => { clearTimeout(timer); clearTimeout(reset); };
  }, [pending, mode]);
  useEffect(() => {
    if (jump?.tab !== 'plan') return;
    onGo({ studentIds: jump.ids }); clearJump();
  }, [jump]);

  const begin = (id) => {
    setChoice({ a: id }); setSelectedId?.(id);
    show('move', false);
  };
  const pick = (id) => {
    const { a, b } = selection;
    if (id === a?.id) { clear(); return; }
    if (!a || b?.id === id) return begin(b?.id === id ? a.id : id);
    const other = byId.get(id);
    const pair = resolvePlanPair(a, other, bundles, settings.classCount);
    if (pair.b && a.newClass === other.newClass) return begin(id);
    setChoice(pair); setSelectedId?.(pair.a);
    show('move', !pair.hint);
  };
  const gather = (id, target) => {
    setSelectedId?.(id); setChoice({ a: id, target, gather: true }); show('move');
  };
  const move = (target) => {
    const id = selection.a.id;
    if (bundles.get(id)?.split) gather(id, target);
    else { setChoice({ a: id, target }); show('move'); }
  };

  const makeEntry = (moves, label) => ({ moves, label, id: Date.now(), hardKeysBefore: plan.problems.hard.map(problemKey) });
  const write = async (moves, success) => {
    if (offline || busy || auto.applying) return;
    setBusy(true); setError('');
    try {
      const res = await backend.applyMovesChecked(moves);
      if (res.ok) success();
      else setError(conflictText(res));
    } catch (e) { setError(friendlyError(e)); }
    finally { setBusy(false); }
  };

  const apply = () => {
    const current = calculate(sheet, selection, bundles).preview;
    if (!current?.ok || !current.moves.length || current.sig !== preview?.sig) {
      setError('표가 바뀌었습니다. 이동 결과를 다시 확인해 주세요.');
      return;
    }
    const { a, b, target } = selection;
    const label = b ? `${studentLabel(a)} ↔ ${studentLabel(b)}` : `${studentLabel(a)} → 새 ${target}반`;
    const entry = makeEntry(current.moves, label);
    write(current.moves, () => {
      clear();
      setAuto((prev) => ({ ...prev, moveHistory: [entry, ...(prev.moveHistory ?? [])].slice(0, 20) }));
      onToast?.({
        durationMs: 15000,
        message: `${current.moves.length}명의 새 반을 ${b ? '교환했습니다' : '옮겼습니다'}.`,
        onUndo: () => {
          // 토스트가 처음 뜬 때의 학생 표를 붙잡지 않는다. 현재 렌더의 표로 다시 검사한다.
          setAuto((prev) => ({ ...prev, undoRequest: entry }));
          if (!mounted.current) onToast({ message: '반편성 결과를 열면 최신 표를 확인한 뒤 되돌립니다.' });
        },
      });
    });
  };

  const undo = (entry, confirmedSig) => {
    setConfirm(null);
    const undoMoves = reverse(entry.moves);
    const conflicts = undoMoves.filter((m) => !byId.has(m.studentId) || (byId.get(m.studentId).newClass ?? null) !== m.from)
      .map((m) => {
        const student = byId.get(m.studentId);
        return { studentId: m.studentId, missing: !student, by: student?.updatedField === 'newClass' ? student.updatedBy : '' };
      });
    const fail = (text) => { show('move'); setError(text); };
    if (offline) return fail('다시 연결한 뒤 최근 옮긴 기록에서 되돌려 주세요.');
    if (conflicts.length) return fail(conflictText({ conflicts }));
    const check = previewUndo({ ...sheet, undoMoves, hardKeysBefore: entry.hardKeysBefore });
    if (!check.ok) return fail(`필수 문제가 생기거나 더 심해져 되돌릴 수 없습니다. ${warningsFor(check)}`);
    if (check.allowedWithWarn && confirmedSig !== check.sig) {
      setConfirm({ entry, sig: check.sig, message: check.message, detail: warningsFor(check) });
      return;
    }
    write(undoMoves, () => {
      setAuto((prev) => ({ ...prev, moveHistory: (prev.moveHistory ?? []).filter((x) => x !== entry) }));
      setWarnings((prev) => Object.fromEntries(Object.entries(prev).filter(([, w]) => w?.entry !== entry)));
      onToast?.({ message: `${undoMoves.length}명의 새 반을 되돌렸습니다.` });
    });
  };
  useEffect(() => {
    if (!auto.undoRequest || busy || auto.applying) return;
    setAuto((prev) => ({ ...prev, undoRequest: null }));
    if (history.includes(auto.undoRequest)) undo(auto.undoRequest);
  }, [auto.undoRequest, busy, auto.applying]);

  const changeCell = (student, to) => {
    const { id, newClass } = student;
    const entry = makeEntry([{ studentId: id, from: newClass ?? null, to }], studentLabel(student));
    const saving = backend.updateCell(id, 'newClass', to);
    const check = previewMoves({ ...sheet, moves: entry.moves });
    const message = warningsFor(check);
    setWarnings((prev) => {
      const next = { ...prev };
      if (message) next[id] = { entry, keys: newProblems(check).map(problemKey), message: `꼭 고칠 문제 · ${message}` };
      else delete next[id];
      return next;
    });
    saving.catch((e) => setWarnings((prev) => ({ ...prev, [id]: { message: friendlyError(e) } })));
  };

  if (!analysis.total) return (
    <div class="plan-tab" data-tab="plan">
      <section class="sheet-empty stack" data-screen="plan-empty">
        <h2>아직 학생이 없습니다</h2>
        <p class="muted">{isOwner ? '학생 입력에서 명단을 먼저 넣어 주세요.' : '담당 선생님이 명단을 넣으면 여기에 바로 나타납니다.'}</p>
        <div class="row">
          <button type="button" class="btn" onClick={() => goInput({})}>학생 입력으로 가기</button>
          {isOwner && <button type="button" class="btn btn--primary" onClick={openImport}>명단 가져오기</button>}
        </div>
      </section>
    </div>
  );

  const common = { analysis, selection, bundles, relBy, preview, move, clear, offline, busy: busy || auto.applying, undo };
  return (
    <div class={`plan-tab${compare ? ' plan-compare' : ''}${focused ? ' plan-focused' : ''}`} data-tab="plan">
      {(!focused || offline || auto.running || control.dialog) &&
        <PlanActionBar {...{ backend, rows, relations, analysis, rawSettings, isOwner, control, practice, offline, anyScore, openImport }} />}
      <div class="plan-overview">
        <PlanKpis analysis={analysis} onShow={showProblems} />
        {plan.assigned === 0 && <p class="small muted" data-screen="plan-unassigned">아직 새 반이 정해진 학생이 없습니다. {isOwner ? '편성 기준을 확인하고 자동 편성을 시작하거나 직접 배정하세요.' : '담당 선생님이 편성하면 여기에 나타납니다.'}</p>}
        <ClassBalanceTable analysis={analysis} anyScore={showScore} onGo={onGo} />
      </div>
      {!desktop && !focused && <div class="row plan-review-tools">
        <button type="button" class="btn" onClick={() => showProblems(null)}>문제</button>
        <button type="button" class="btn" onClick={() => show('move')}>옮기기</button>
        {isOwner && <button type="button" class="btn" onClick={showAuto}>자동 편성 결과</button>}
      </div>}
      <div class="plan-workspace" style={desktop || focused ? { minHeight: '11rem' } : { height: '75dvh', gridTemplateRows: 'minmax(0, 1fr)' }}>
        <PlanMain {...common} {...{ mode, changeView, planCls, setPlanCls, order, setOrder, showScore, query, setQuery, rows, flashes, who, pick, changeCell, warnings }}
          {...{ zoom, setZoom, compare, focused, isOwner, showAuto }}
          toggleOverview={() => setFocusList(!focused)}
          openProblems={() => showProblems(null)}
          openPreview={docked ? null : () => show('move')}
          targetClass={pending?.classNos?.[0]} />
        <PlanSidePanel {...common} {...{ tab, docked, open, filter, showProblems, onGo, begin, gather, operation, apply,
          error, history, control, anyScore: showScore, byId, isOwner, goInput, openImport }}
          setTab={(next) => next === 'problems' ? showProblems(null) : show(next)} close={() => setOpen(false)} />
      </div>
      {confirm && <ConfirmModal title="이전 새 반으로 되돌릴까요?" confirmLabel="되돌리기" disabled={offline || busy}
        onCancel={() => setConfirm(null)} onConfirm={() => undo(confirm.entry, confirm.sig)}>
        <p>{confirm.message}</p><p>{confirm.detail}</p>
      </ConfirmModal>}
    </div>
  );
}
