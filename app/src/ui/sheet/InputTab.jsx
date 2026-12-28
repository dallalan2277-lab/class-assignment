// InputTab.jsx — 첫째 탭 "학생 입력"(담임이 주로 쓰는 곳).
// 위: 이전 반 진행 칩(반 고르기 겸 진행률) → 표 카드(도구 줄 + 학생 표) + 오른쪽 "학생 상세" 패널(등급·교우관계·메모).
// 담당자 도구(명단 가져오기·담임 초대·학생 추가·가상 명단·모두 지우기)는 머리의 [담당자 도구] 서랍에 모은다.
// 표 칸: (전체일 때) 이전 반 · 번호 · 이름 · 성별 · (있을 때) 표시 · 학교생활 등급 · 관계 · 메모 · (있을 때) 성적/석차. 새 반은 둘째 탭에서 본다.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { friendlyError } from '../../collab/backend.mjs';
import { FIELDS, MARK_KEYS, nameKey, relationMates, sortStudents, groupByPrevClass } from '../../collab/cells.mjs';
import {
  classProgressSummary, duplicateNameSet, filterInputStudents, findNextUnreviewed, markLabels, practiceSummary,
} from '../../collab/derived.mjs';
import { Banner, ConfirmModal, GRADE_META, Icon } from '../components/common.jsx';
import { Cell } from './Cell.jsx';
import { ImportPanel } from './ImportPanel.jsx';
import { OwnerDrawer } from './OwnerDrawer.jsx';
import { StudentPanel } from './StudentPanel.jsx';
import { Dialog, SidePanel, useDocked } from './shell.jsx';
import { classOptions, inClass, jumpToRows, studentLabel, readScorePref, relationsByStudent, useStableGroups, useTyping, writeScorePref } from './shared.jsx';

const FIELD = Object.fromEntries(FIELDS.map((f) => [f.key, f]));
const ZERO = `${GRADE_META[0].num} ${GRADE_META[0].name}`;
const isInt = (v) => Number.isInteger(v);

const rangeText = (r) => (r === 'all' ? '전체' : r === 'none' ? '이전 반 미입력' : `이전 ${r}반`);

/** 이전 반 진행 칩: 반 고르기(라디오) + 반마다 등급 넣은 수. 반이 많으면 한 줄 가로 스크롤 + 끝 단추. */
function ProgressChips({ summary, range, onPick }) {
  const box = useRef(null);
  const [over, setOver] = useState({ left: false, right: false });
  const chips = [
    { value: 'all', label: '전체', total: summary.total, done: summary.done, remaining: summary.remaining, pct: summary.pct, complete: summary.total > 0 && summary.remaining === 0 },
    ...summary.classes.map((c) => ({ value: c.prevClass == null ? 'none' : c.prevClass, label: c.prevClass == null ? '이전 반 미입력' : `${c.prevClass}반`, ...c })),
  ];
  const measure = () => {
    const el = box.current;
    if (!el) return;
    setOver({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
  };
  useLayoutEffect(() => {
    measure();
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [chips.length]);
  // 고른 칩이 보이게
  useEffect(() => { box.current?.querySelector('[aria-checked="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, [range]);
  const scrollBy = (dir) => box.current?.scrollBy({ left: dir * Math.max(200, (box.current.clientWidth ?? 400) * 0.7), behavior: 'smooth' });
  const onKey = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const i = chips.findIndex((c) => c.value === range);
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? chips.length - 1 : (Math.max(i, 0) + (back ? -1 : 1) + chips.length) % chips.length;
    onPick(chips[n].value);
    setTimeout(() => box.current?.querySelectorAll('[role="radio"]')[n]?.focus(), 0);
  };
  return (
    <div class="progress-chips">
      {over.left ? (
        <button type="button" class="pc-end is-left" onClick={() => scrollBy(-1)} aria-label="앞쪽 반 보기" tabIndex={-1}><Icon name="down" size={16} /></button>
      ) : null}
      <div class="pc-scroll" role="radiogroup" aria-label="이전 반 고르기" ref={box} onScroll={measure} onKeyDown={onKey}>
        {chips.map((c) => {
          const on = c.value === range;
          const status = c.complete ? '완료' : c.total ? `${c.remaining}명 남음` : '학생 없음';
          return (
            <button key={String(c.value)} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1}
              class={`pc-chip${on ? ' is-on' : ''}${c.complete ? ' is-done' : ''}${c.value === 'all' ? ' is-all' : ''}`}
              aria-label={`${c.value === 'all' ? '학년 전체' : c.label}, 등급 ${c.done}/${c.total}명, ${status}${on && c.value !== 'all' ? ', 내 반' : ''}`}
              onClick={() => onPick(c.value)}>
              <span class="pc-top">
                <span class="pc-name">{c.label}{on && c.value !== 'all' ? <span class="pc-mine" title="이 PC에서 고른 반">내 반</span> : null}</span>
                <span class="pc-num">{c.done}/{c.total}</span>
              </span>
              <span class="pc-bottom">
                <span class="pc-bar" aria-hidden="true"><span style={{ width: `${c.pct}%` }} /></span>
                <span class="pc-status">{c.complete ? <><Icon name="check" size={12} />완료</> : status}</span>
              </span>
            </button>
          );
        })}
      </div>
      {over.right ? (
        <button type="button" class="pc-end is-right" onClick={() => scrollBy(1)} aria-label="뒤쪽 반 보기" tabIndex={-1}><Icon name="down" size={16} /></button>
      ) : null}
    </div>
  );
}

export function InputTab({
  backend, students, relations, analysis, rawSettings, members = [], me, isOwner, who, flashes = {},
  view, setView, importOpen = false, setImportOpen, ownerOpen: ownerOpenProp, setOwnerOpen: setOwnerOpenProp,
  busy, run, jump, clearJump, selectedId: selectedProp, setSelectedId: setSelectedProp, practice: practiceProp, offline = false, onToast,
  onUnsavedDraft,
}) {
  // 부모가 아직 넘기지 않는 값(이전 화면)도 이 탭 안에서 돌아가게 한다
  const [selLocal, setSelLocal] = useState(null);
  const selId = setSelectedProp ? (selectedProp ?? null) : selLocal;
  const setSel = setSelectedProp ?? setSelLocal;
  const [ownerLocal, setOwnerLocal] = useState(false);
  const ownerOpen = setOwnerOpenProp ? !!ownerOpenProp : ownerLocal;
  const setOwnerOpen = setOwnerOpenProp ?? setOwnerLocal;

  const [askZero, setAskZero] = useState(false);
  const [zeroMsg, setZeroMsg] = useState('');
  const [unseenSnap, setUnseenSnap] = useState(null); // '아직 안 본 학생만'을 켤 때의 학생들(등급을 넣어도 바로 사라지지 않게)
  const [query, setQuery] = useState('');
  const [scorePref, setScorePref] = useState(readScorePref);
  const [relTrigger, setRelTrigger] = useState({ id: null, n: 0 }); // 관계 칸 단추로 연 학생
  const [detailOpen, setDetailOpen] = useState(false); // 좁은 화면: 겹침 서랍을 열었는가
  const [noteEditingId, setNoteEditingId] = useState(null);
  const [askSwitch, setAskSwitch] = useState(null); // { go, rel, note, closing } 넣지 않은 관계·저장을 멈춘 메모를 두고 떠나기
  const [pendingFocus, setPendingFocus] = useState(null); // 학생 추가 뒤 이름 칸으로
  const pendingRel = useRef(false);
  const noteConflict = useRef(false); // 메모가 다른 선생님 수정과 부딪혀 저장을 멈춘 상태
  const quiet = useRef(false); // 프로그램이 옮긴 초점으로는 학생을 고르지 않는다
  const [frozen, onTyping] = useTyping();
  const docked = useDocked();

  const settings = analysis.settings;
  const rank = settings.scoreKind === 'rank';
  const relBy = useMemo(() => relationsByStudent(relations), [relations]);
  const rows = useMemo(() => { const blank = new Set(analysis.blankRows); return students.filter((s) => !blank.has(s.id)); }, [students, analysis]);
  const byId = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);
  const practice = practiceProp ?? practiceSummary(students);
  const summary = useMemo(() => classProgressSummary(analysis), [analysis]);
  const dupNames = useMemo(() => duplicateNameSet(rows), [rows]);
  const unseenSet = useMemo(() => new Set(analysis.input.unreviewedIds), [analysis]);

  const cls = view?.cls ?? 'all';
  const opts = classOptions(analysis.input.classes);
  const range = opts.some((o) => o.value === cls) ? cls : 'all';
  const searching = query.trim() !== '';

  // 그 범위의 진행: 등급 넣은 수/학생 수 · 관계 수
  const prog = useMemo(() => {
    const list = analysis.input.classes.filter((c) => range === 'all' || (range === 'none' ? c.prevClass == null : c.prevClass === range));
    const total = list.reduce((n, c) => n + c.total, 0);
    const done = list.reduce((n, c) => n + c.gradeDone, 0);
    const rel = range === 'all' ? relations.length : list.reduce((n, c) => n + c.relationCount, 0);
    return { total, done, rel };
  }, [analysis, range, relations]);
  const unseenIds = useMemo(() => rows.filter((s) => unseenSet.has(s.id) && inClass(range)(s)).map((s) => s.id), [rows, unseenSet, range]);

  const unseenOnly = !!view?.unseen;
  const setUnseen = (on) => setView({ ...view, unseen: on });
  // 켤 때(다른 탭의 '입력 표에서 보기'로 켜진 때 포함)의 안 본 학생을 기억한다. 등급을 넣어도 그 줄이 바로 사라지지 않게.
  useEffect(() => {
    if (unseenOnly && !unseenSnap) setUnseenSnap(new Set(analysis.input.unreviewedIds));
    else if (!unseenOnly && unseenSnap) setUnseenSnap(null);
  }, [unseenOnly]);
  const { items, outsideMatchCount } = useMemo(
    () => filterInputStudents(students, { range, unseenOnly, unseenIds: analysis.input.unreviewedIds, unseenSnap: unseenOnly ? unseenSnap : null, query }),
    [students, range, unseenOnly, unseenSnap, analysis, query],
  );
  const groups = useStableGroups(items, (list) => groupByPrevClass(sortStudents(list)), frozen);
  const flat = useMemo(() => groups.flatMap((g) => g.students), [groups]);

  const anyScore = useMemo(() => rows.some((s) => typeof s.score === 'number'), [rows]);
  const showScore = scorePref ?? anyScore;
  const scoreLabel = rank ? '석차' : '성적';
  const showPrev = range === 'all' || range === 'none';
  const showGroups = range === 'all' && groups.length > 0;
  // 표시: 다문화·특수반·동명이인, 그리고 관계 가운데 남친/여친. 아무도 없으면 열을 두지 않는다.
  const marksOf = useMemo(() => new Map(students.map((s) => {
    const marks = markLabels(s, dupNames).map((text) => ({ text }));
    const partners = new Set((relBy.get(s.id) ?? []).filter((r) => r.type === 'couple').flatMap((r) => relationMates(r, s.id)).filter((id) => byId.has(id)));
    if (partners.size) marks.push({ text: '남친/여친', title: [...partners].map((id) => studentLabel(byId.get(id))).join(', ') });
    return [s.id, marks];
  })), [students, dupNames, relBy, byId]);
  const showMarks = [...marksOf.values()].some((m) => m.length);
  const cols = [...(showPrev ? ['prevClass'] : []), 'number', 'name', 'gender', ...(showMarks ? ['marks'] : []), 'grade', 'rel', 'note', ...(showScore ? ['score'] : [])];

  const selected = selId ? byId.get(selId) ?? null : null;
  const panelOpen = docked || (detailOpen && !!selected);

  // ── 학생 고르기 ──
  const doSelect = (id, via = 'row') => {
    if (via === 'rel') setRelTrigger((t) => ({ id, n: t.n + 1 }));
    else if (id !== selId) setRelTrigger((t) => (t.id === id ? t : { id: null, n: t.n }));
    if (via !== 'row') setDetailOpen(true);
    setSel(id);
  };
  /** 지금 학생을 떠나기 전에: 넣지 않은 관계나 저장을 멈춘 메모가 있으면 먼저 묻는다(학생 전환·패널 닫기·다음 미검토 모두 같은 절차). */
  const leave = (go, { closing = false } = {}) => {
    if (selId && (pendingRel.current || noteConflict.current)) {
      setAskSwitch({ go, rel: pendingRel.current, note: noteConflict.current, closing });
      return;
    }
    go();
  };
  const select = (id, via = 'row') => {
    if (!id) return;
    if (id === selId) { if (via !== 'row') doSelect(id, via); return; }
    leave(() => doSelect(id, via));
  };
  const focusQuiet = (el) => {
    if (!el) return;
    quiet.current = true;
    el.focus({ preventScroll: false });
    setTimeout(() => { quiet.current = false; }, 0);
  };
  /** 패널 닫기(넓은 화면: 고른 학생 풀기). 초점은 표의 그 학생 줄로 돌아간다(관계 단추로 열었으면 그 단추로). */
  const closePanel = () => leave(closeNow, { closing: true });
  const closeNow = () => {
    const id = selId;
    const via = relTrigger.id === id ? 'rel' : 'row';
    setDetailOpen(false);
    setSel(null);
    setRelTrigger((t) => ({ id: null, n: t.n }));
    if (id) setTimeout(() => focusQuiet(document.querySelector(via === 'rel' ? `[data-relbtn="${id}"]` : `[data-cell="${id}:name"]`)), 0);
  };
  const openDetail = (id) => {
    select(id, 'detail');
    setTimeout(() => {
      const panel = document.querySelector('.student-panel:not(.is-empty)');
      (panel?.querySelector('.sp-grade[aria-pressed="true"]') ?? panel?.querySelector('.sp-grade'))?.focus();
    }, 30);
  };

  // 다른 탭에서 넘어온 "그 학생 줄로 가기"(예: 이름·번호가 빈 학생)
  useEffect(() => {
    if (jump?.tab !== 'input' || !jump.ids?.length) return undefined;
    const t = setTimeout(() => {
      if (jumpToRows(jump.ids.map((id) => `tr[data-id="${id}"]`))) select(jump.ids[0]);
      clearJump?.();
    }, 30);
    return () => clearTimeout(t);
  }, [jump]);

  // 학생 추가 뒤: 그 줄이 표에 나타나면 이름 칸으로
  useEffect(() => {
    if (!pendingFocus) return undefined;
    const t = setTimeout(() => {
      const el = document.querySelector(`[data-cell="${pendingFocus}:name"]`);
      if (!el) return;
      el.scrollIntoView({ block: 'center' });
      doSelect(pendingFocus);
      focusQuiet(el);
      setPendingFocus(null);
    }, 30);
    return () => clearTimeout(t);
  }, [pendingFocus, students]);

  const pickClass = (v) => { setView({ ...view, cls: v }); };
  const nextUnseen = () => {
    const id = findNextUnreviewed(flat, selId, unseenSet);
    if (!id) return;
    leave(() => {
      doSelect(id);
      const el = document.querySelector(`[data-cell="${id}:grade"]`);
      el?.scrollIntoView({ block: 'center' });
      focusQuiet(el);
    });
  };
  const markZero = async () => {
    const ids = [...unseenIds];
    setAskZero(false); setZeroMsg('');
    let n = null;
    await run(async () => { n = await backend.markGradeZero(ids); });
    if (n === null) return;
    const text = n === ids.length ? `${n}명을 '${ZERO}'(으)로 넣었습니다.`
      : `${n}명을 '${ZERO}'(으)로 넣었습니다. 그사이 다른 선생님이 등급을 넣은 ${ids.length - n}명은 그대로 두었습니다.`;
    if (!onToast) { setZeroMsg(text); return; }
    onToast({
      message: text,
      undoAction: async () => {
        try {
          const r = await backend.revertGradeZero(ids);
          onToast({ message: r.reverted === n ? `${r.reverted}명을 다시 '아직 안 봄'으로 되돌렸습니다.`
            : `${r.reverted}명을 '아직 안 봄'으로 되돌렸습니다. 그사이 다시 고친 학생은 그대로 두었습니다.` });
        } catch (e) { onToast({ message: friendlyError(e) }); }
      },
    });
  };
  const toggleScore = () => { const next = !showScore; setScorePref(next); writeScorePref(next); };
  const fieldLabel = (key) => (key === 'score' && rank ? '석차' : FIELD[key]?.label);

  const openImport = () => { setOwnerOpen(false); setImportOpen?.(true); };
  const onAdded = (id) => {
    setOwnerOpen(false);
    setQuery('');
    setView({ ...view, cls: 'all', unseen: false });
    setPendingFocus(id);
  };

  // ── 표 머리 ──
  const head = (key) => {
    if (key === 'rel') return <th key="rel" scope="col" class="th-rel" title="꼭 다른 반·꼭 같은 반·되도록 다른 반·되도록 같은 반·남친/여친·그룹 대 그룹 꼭 다른 반·새 반 고정">관계</th>;
    if (key === 'marks') return <th key="marks" scope="col" class="th-marks" title="다문화·특수반은 학생 상세에서 고칩니다. 동명이인은 이름이 같으면 저절로 붙고, 남친/여친은 관계에서 옵니다.">표시</th>;
    const f = FIELD[key];
    const num = f.kind === 'int' || f.kind === 'number';
    return (
      <th key={key} scope="col" class={`th-${key}${num ? ' num' : ''}`} title={key === 'score' && rank ? '석차(작을수록 높음)' : f.hint}>{fieldLabel(key)}</th>
    );
  };
  const rowCells = (s) => cols.map((key) => {
    if (key === 'rel') {
      const rels = relBy.get(s.id) ?? [];
      const open = panelOpen && selId === s.id;
      return (
        <td key="rel" class="cell cell-rel">
          <button type="button" class={`sheet-relbtn${rels.length ? '' : ' is-empty'}`} aria-expanded={open} aria-controls={open ? `rel-${s.id}` : undefined}
            aria-label={`${s.name || '학생'} 관계 ${rels.length ? `${rels.length}건` : '없음'}, ${open ? '상세 패널에서 보는 중' : '상세 패널에서 열기'}`}
            data-relbtn={s.id} data-testid="rel-count" onClick={() => select(s.id, 'rel')}>
            {rels.length ? `${rels.length}건` : '넣기'}
          </button>
        </td>
      );
    }
    if (key === 'marks') {
      const flash = MARK_KEYS.map((k) => flashes[`${s.id}:${k}`]).filter(Boolean).sort((a, b) => b.until - a.until)[0];
      return (
        <td key="marks" class={`cell cell-marks${flash ? ' is-remote' : ''}`}>
          {marksOf.get(s.id)?.map(({ text, title }) => <span key={text} class="mark-chip" title={title}>{text}</span>)}
          {flash ? <span class="cell-by" data-testid="cell-by">{who(flash.by)}</span> : null}
        </td>
      );
    }
    const extra = key === 'name' && dupNames.has(nameKey(s.name))
      ? <span class="cell-dup" title="같은 이름의 학생이 더 있습니다. 이전 반·번호로 구분하세요.">{isInt(s.prevClass) ? s.prevClass : '?'}-{isInt(s.number) ? s.number : '?'}</span>
      : null;
    return (
      <Cell key={key} backend={backend} student={s} field={FIELD[key]} label={fieldLabel(key)} flash={flashes[`${s.id}:${key}`]} who={who}
        onTyping={onTyping} onOpenDetail={openDetail} readOnlyNote={noteEditingId === s.id} extra={extra} />
    );
  });

  const zeroDisabled = busy || offline || searching;
  const zeroTitle = searching ? '찾기를 지운 뒤 쓸 수 있습니다(찾은 학생만이 아니라 범위 전체에 넣기 때문)' : offline ? '연결이 끊긴 동안에는 쓸 수 없습니다' : undefined;

  return (
    <div class="input-tab" data-tab="input">
      {students.length ? <ProgressChips summary={summary} range={range} onPick={pickClass} /> : null}
      {zeroMsg ? <Banner kind="ok">{zeroMsg}</Banner> : null}

      {!students.length ? (
        <section class="sheet-empty" data-screen="sheet" data-empty="true">
          <h2>아직 학생이 없습니다</h2>
          <p class="muted">{isOwner
            ? '나이스나 평가 담당 선생님께 받은 엑셀 명단을 "명단 가져오기"로 넣어 주세요. 연습용 가상 명단은 학교생활 등급까지 채워져 자동 보정과 자동 편성을 바로 해 볼 수 있습니다.'
            : '담당 선생님이 명단을 넣으면 여기에 바로 나타납니다. 이 화면을 열어 두면 새로 고치지 않아도 됩니다.'}</p>
          {isOwner ? (
            <div class="row">
              <button type="button" class="btn btn--primary" onClick={() => setImportOpen?.(true)} data-testid="import-open">명단 가져오기</button>
              <button type="button" class="btn" disabled={busy || offline} onClick={() => run(() => backend.fillDemo())}>연습용 가상 명단 채우기</button>
            </div>
          ) : null}
        </section>
      ) : (
        <div class={`input-workspace${panelOpen && docked ? ' has-panel' : ''}`}>
          <section class="sheet-card" aria-label="학생 표">
            <div class="input-toolbar" role="toolbar" aria-label="학생 표 도구">
              <p class="tb-progress" data-testid="input-progress">
                <span class="tb-range">{rangeText(range)}</span>
                <span aria-hidden="true"> · </span>
                <span>등급 <strong>{prog.done}/{prog.total}명</strong></span>
                <span aria-hidden="true"> · </span>
                <span>관계 <strong>{prog.rel}건</strong></span>
              </p>
              <div class="tb-search">
                <input type="search" class="input tb-input" value={query} placeholder="이름 또는 2-15" aria-label="학생 찾기(이름 또는 이전 반-번호)"
                  onInput={(e) => setQuery(e.currentTarget.value)}
                  onKeyDown={(e) => { if (e.key === 'Escape' && query && !e.isComposing) { e.preventDefault(); setQuery(''); } }} />
                {searching && outsideMatchCount > 0 && range !== 'all' ? (
                  <button type="button" class="btn btn--ghost tb-mini" onClick={() => pickClass('all')}>전체에서 {outsideMatchCount}명 더 · 전체 보기</button>
                ) : null}
              </div>
              <label class="check tb-check">
                <input type="checkbox" checked={unseenOnly} onChange={(e) => setUnseen(e.currentTarget.checked)} data-testid="unseen-only" />
                <span>아직 안 본 학생만</span>
              </label>
              {unseenIds.length ? (
                <>
                  <button type="button" class="btn tb-btn" onClick={nextUnseen}>다음 미검토</button>
                  <button type="button" class="btn tb-btn" disabled={zeroDisabled} title={zeroTitle} onClick={() => setAskZero(true)} data-testid="mark-zero">
                    남은 {unseenIds.length}명을 '{ZERO}'(으)로
                  </button>
                </>
              ) : null}
              <button type="button" class="btn btn--ghost tb-btn tb-end" aria-pressed={showScore} onClick={toggleScore}>
                {scoreLabel} 열 {showScore ? '숨기기' : '보이기'}
              </button>
            </div>

            <div class="sheet-wrap" data-screen="sheet">
              <table class={`sheet sheet--input${showPrev ? ' has-prev' : ''}`}>
                <colgroup>
                  {cols.map((key) => <col key={key} class={`col-${key}`} />)}
                </colgroup>
                <thead><tr>{cols.map(head)}</tr></thead>
                {groups.map((g) => {
                  const male = g.students.filter((s) => s.gender === '남').length;
                  const female = g.students.filter((s) => s.gender === '여').length;
                  return (
                    <tbody key={g.tkey}>
                      {showGroups ? (
                        <tr class="sheet-group">
                          <th colSpan={cols.length} scope="rowgroup">
                            <span class="sheet-group-label">
                              {g.key == null ? '이전 반 미입력' : `이전 ${g.key}반`}
                              <span class="muted small"> · {g.students.length}명 (남 {male} · 여 {female})</span>
                            </span>
                          </th>
                        </tr>
                      ) : null}
                      {g.students.map((s) => (
                        <tr key={s.id} data-id={s.id} class={selId === s.id ? 'is-selected' : undefined} aria-selected={selId === s.id ? 'true' : undefined}
                          onFocusIn={() => { if (!quiet.current) select(s.id); }}
                          onClick={(e) => { if (e.target === e.currentTarget || e.target.tagName === 'TD' || e.target.classList.contains('mark-chip')) select(s.id); }}>
                          {rowCells(s)}
                        </tr>
                      ))}
                    </tbody>
                  );
                })}
              </table>
              {!groups.length ? (
                <div class="sheet-none">
                  <p class="muted">{searching ? `"${query.trim()}"에 맞는 학생이 ${range === 'all' ? '없습니다' : '이 범위에 없습니다'}.`
                    : unseenOnly ? '이 범위에는 등급을 안 본 학생이 없습니다.' : '이 반에는 학생이 없습니다.'}</p>
                  {searching ? <button type="button" class="btn btn--ghost" onClick={() => setQuery('')}>찾기 지우기</button> : null}
                </div>
              ) : null}
            </div>
          </section>

          <SidePanel open={panelOpen} title="학생 상세" docked={docked} class="input-side"
            onClose={selected || !docked ? closePanel : undefined}>
            <StudentPanel backend={backend} student={selected} rows={rows} byId={byId} relations={relations} selfRels={selected ? relBy.get(selected.id) ?? [] : []}
              me={me} isOwner={isOwner} who={who} classCount={settings.classCount} offline={offline} dupNames={dupNames}
              relFocusTrigger={selected && relTrigger.id === selected.id ? relTrigger.n : 0}
              onNoteEditing={setNoteEditingId} onPendingRel={(on) => { pendingRel.current = on; }}
              onNoteUnsaved={(unsaved, conflict) => { noteConflict.current = !!conflict; onUnsavedDraft?.(!!unsaved); }}
              onClose={closePanel} onDeleted={() => { setSel(null); setDetailOpen(false); }} />
          </SidePanel>
        </div>
      )}

      {isOwner ? (
        <>
          <OwnerDrawer open={ownerOpen} onClose={() => setOwnerOpen(false)} backend={backend} members={members} students={students} relations={relations}
            busy={busy} run={run} offline={offline} practice={practice} onOpenImport={openImport} onAddedStudent={onAdded} />
          <Dialog open={importOpen} title="명단 가져오기" wide onClose={() => setImportOpen?.(false)}>
            {practice.practiceCount > 0 ? (
              <Banner kind={practice.isMixed ? 'warn' : 'info'}>
                지금 표에 연습용 가상 학생 {practice.practiceCount}명이 있습니다. 실제 명단은 "지우고 새로 채우기"로 넣어야 가상 학생이 남지 않습니다.
              </Banner>
            ) : null}
            <ImportPanel backend={backend} students={students} settings={settings} rawSettings={rawSettings} onClose={() => setImportOpen?.(false)} />
          </Dialog>
        </>
      ) : null}

      {askZero ? (
        <ConfirmModal title={`남은 ${unseenIds.length}명을 '${ZERO}'(으)로 넣을까요?`} confirmLabel={`${unseenIds.length}명 넣기`}
          onCancel={() => setAskZero(false)} onConfirm={markZero}>
          <p>{rangeText(range)}에서 등급을 아직 안 본 학생 {unseenIds.length}명의 등급이 '{ZERO}'이 됩니다. 그사이 다른 선생님이 등급을 넣은 학생은 건너뜁니다. 넣은 뒤에도 칸마다 다시 고칠 수 있습니다.</p>
        </ConfirmModal>
      ) : null}
      {askSwitch ? (
        <ConfirmModal title={askSwitch.rel && askSwitch.note ? '아직 저장하지 않은 관계와 메모가 있습니다'
          : askSwitch.note ? '아직 저장하지 않은 메모가 있습니다' : '아직 넣지 않은 관계가 있습니다'}
          confirmLabel={askSwitch.closing ? '저장하지 않고 닫기' : '저장하지 않고 옮기기'} cancelLabel="돌아가기"
          onCancel={() => {
            const note = askSwitch.note && !askSwitch.rel;
            setAskSwitch(null);
            const at = (q) => document.querySelector(`.student-panel ${q}`);
            setTimeout(() => (note ? at('.sp-remote button') : at('[data-testid="rel-add"]:enabled') ?? at('[data-testid="rel-search"]'))?.focus(), 0);
          }}
          onConfirm={() => { const t = askSwitch; setAskSwitch(null); pendingRel.current = false; noteConflict.current = false; t.go(); }}>
          {askSwitch.rel ? <p>학생을 골라 놓고 [넣기]를 누르지 않았습니다. 이대로 {askSwitch.closing ? '닫으면' : '다른 학생으로 옮기면'} 고른 관계는 저장되지 않습니다.</p> : null}
          {askSwitch.note ? <p>메모를 고치는 사이 다른 선생님이 같은 메모를 바꿔서 내 글을 저장하지 않고 멈춰 두었습니다. 이대로 {askSwitch.closing ? '닫으면' : '옮기면'} 내 글은 사라집니다. 남기려면 [돌아가기]를 누른 뒤 [내 글로 저장]을 눌러 주세요.</p> : null}
        </ConfirmModal>
      ) : null}
    </div>
  );
}
