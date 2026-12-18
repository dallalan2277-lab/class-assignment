import { useEffect, useRef } from 'preact/hooks';
import { RELATION_LABELS } from '../../collab/cells.mjs';
import { Banner, fmt1 } from '../components/common.jsx';
import { gradeLabel, studentLabel } from './shared.jsx';
import { Drawer } from './shell.jsx';

const KINDS = { hard: '꼭 고칠 문제', prefer: '되도록 지킬 조건', burden: '지도 부담 쏠림' };
const VERDICT = { BLOCKED: '옮길 수 없음', RESOLVES: '문제 해결', SOFT_WORSE: '주의 필요', OK: '변경 가능' };
const newClass = (n) => n == null ? '미배정' : `새 ${n}반`;

export function PlanSidePanel({ tab, setTab, docked, open, close, ...props }) {
  const { isOwner, error, filter, selection, control } = props;
  const body = useRef(null);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [tab, filter, selection.a?.id, selection.b?.id, selection.target, control.result, error]);
  const content = (
    <aside class="plan-side" aria-label="반편성 검토" style={docked ? undefined : { maxHeight: '78dvh' }}>
      <div class="plan-side-tabs" role="group" aria-label="검토 항목">
        {[['problems', '문제'], ['move', '옮기기'], ...(isOwner ? [['auto', '자동 편성']] : [])].map(([id, label]) => (
          <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      <div class="plan-side-body" ref={body}>
        {error && <Banner kind="error">{error}</Banner>}
        {tab === 'move' ? <MovePreview {...props} /> : tab === 'auto' && isOwner ? <AutoAssignView {...props} /> : <Problems {...props} />}
      </div>
    </aside>
  );
  return docked ? content : <Drawer open={open} onClose={close} title="반편성 검토">{content}</Drawer>;
}

function GatherButtons({ id, bundles, gather }) {
  const bundle = bundles.get(id);
  if (!bundle?.split) return null;
  return (
    <details>
      <summary style={{ cursor: 'pointer' }}>같은 반으로 모으기</summary>
      <div class="row">{bundle.classes.map((n) => (
        <button type="button" key={n} class="btn" onClick={() => gather(id, n)}>새 {n}반으로 모으기</button>
      ))}</div>
    </details>
  );
}

function Problems({ analysis, filter, showProblems, byId, onGo, begin, bundles, gather }) {
  const { plan, skipped } = analysis;
  const { problems } = plan;
  const changes = filter === 'moved' ? plan.compare?.movedStudents ?? [] : null;
  const missing = [...plan.unassignedIds, ...plan.outOfRangeIds];
  return (
    <section class="stack" aria-label="문제 목록" data-testid="plan-problems">
      {filter && <button type="button" class="btn btn--ghost" onClick={() => showProblems(null)}>문제 전체 보기</button>}
      {changes && <div class="stack">
        <h3 class="sheet-sub-head">기초 배정 변경 {changes.length}명</h3>
        {changes.map(({ studentId, from, to }) => <button type="button" key={studentId} class="problem-card"
          onClick={() => onGo({ studentIds: [studentId] })}>{studentLabel(byId.get(studentId))} · 기초 {from}반 → {newClass(to)}</button>)}
      </div>}
      {filter === 'assigned' && <>
        <h3 class="sheet-sub-head">새 반 배정 {plan.assigned}/{analysis.total}명</h3>
        {missing.map((id) => <button key={id} type="button" class="problem-card" onClick={() => begin(id)}>
          {studentLabel(byId.get(id))} · {byId.get(id)?.newClass == null ? '미배정' : '범위 밖'} · 배정하기
        </button>)}
        {!missing.length && plan.classes.map((x) => <button key={x.classNo} type="button" class="problem-card"
          onClick={() => onGo({ classNos: [x.classNo] })}>새 {x.classNo}반 · {x.size}명</button>)}
      </>}
      {Object.entries(KINDS).map(([kind, label]) => (!filter || filter === kind) && (
        <div key={kind} class="plan-problem-group" data-kind={kind}>
          <h3 class="sheet-sub-head">{label} <span class="muted">{kind === 'burden' && plan.assigned !== analysis.total ? '배정 후 확인' : `${problems[kind].length}건`}</span></h3>
          <ul class="problem-list">
            {problems[kind].map((p, i) => (
              <li key={`${p.code}-${p.relationId ?? ''}-${i}`}>
                <button type="button" class={`plan-problem problem-card is-${kind}`} data-code={p.code} onClick={() => onGo(p)}>{p.text}</button>
                {p.code === 'MUST_SEPARATE_VIOLATION' && <div class="row">{p.studentIds.map((id) => (
                  <button type="button" class="btn btn--ghost" key={id} title={studentLabel(byId.get(id))}
                    onClick={() => begin(id)}>{byId.get(id)?.name || '학생'} 옮겨 보기</button>
                ))}</div>}
                {p.code === 'MUST_TOGETHER_VIOLATION' && <GatherButtons id={p.studentIds[0]} bundles={bundles} gather={gather} />}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {skipped.texts.map((t, i) => <p key={i} class="small muted">{t}</p>)}
    </section>
  );
}

function Delta({ label, before, after, compare = false }) {
  const tone = !compare ? '' : before === after ? 'is-same' : before > after ? 'is-better' : 'is-worse';
  return <tr><th scope="row">{label}</th><td class={tone}>{before} → {after}</td></tr>;
}

function Changes({ preview, analysis, anyScore }) {
  const { hard, prefer, burden, classes, baseMoved } = preview;
  const sexes = (x) => `${x.M}/${x.F}`;
  const signs = ({ gradeCounts: g }) => `${g[-3] + g[-2] + g[-1]}/${g[1] + g[2] + g[3]}`;
  return (
    <>
      <table class="delta-table" aria-label="조건 변화"><tbody>
        <Delta label="필수 조건 위반" compare before={hard.beforeCount} after={hard.afterCount} />
        <Delta label="권장 조건 위반" compare before={prefer.beforeCount} after={prefer.afterCount} />
        <Delta label="지도 부담 쏠림" compare before={burden.beforeCount} after={burden.afterCount} />
        {baseMoved && <Delta label="기초 배정 변경" before={baseMoved.before} after={baseMoved.after} />}
      </tbody></table>
      {[[hard.introduced, '새로 생김'], [hard.worsened, '악화'], [hard.revealed, '배정을 다 채워 확인됨'],
        [hard.resolved, '해결'], [prefer.introduced, '권장 조건 위반 증가'],
        [burden.introduced, '쏠림 증가'], [burden.revealed, '배정을 다 채워 확인된 쏠림']].map(([items, label]) => items.length > 0 && (
        <div key={label} class={items === hard.introduced || items === hard.worsened ? 'field-error' : 'small'}>
          <strong>{label} {items.length}건</strong>{items.map((p, i) => <p key={i}>{p.text}</p>)}
        </div>
      ))}
      {Object.entries(classes).map(([no, { before, after }]) => (
        <table key={no} class="delta-table">
          <caption><strong>새 {no}반</strong></caption>
          <tbody>
            <Delta label="인원" before={before.size} after={after.size} />
            <Delta label="남/여" before={sexes(before)} after={sexes(after)} />
            <Delta label="음/양 인원" before={signs(before)} after={signs(after)} />
            {anyScore && <Delta label={analysis.settings.scoreKind === 'rank' ? '평균 석차' : '평균 성적'} before={fmt1(before.scoreMean)} after={fmt1(after.scoreMean)} />}
          </tbody>
        </table>
      ))}
      {preview.criteriaNotices.map((text, i) => <p key={i} class="small plan-note">참고 · {text}</p>)}
    </>
  );
}

export function MovePreview({ selection, operation, preview, analysis, anyScore, byId, relBy, bundles, move, gather, clear,
  apply, offline, busy, history, undo, goInput }) {
  const { a, b, target } = selection;
  const split = [a, b].find((s) => s && bundles.get(s.id)?.split);
  const verdict = preview?.verdict ?? (operation && !operation.ok ? 'BLOCKED' : null);
  const moves = preview?.moves ?? [a, b].filter(Boolean).map((s) => ({ studentId: s.id, from: s.newClass }));
  const related = moves.filter((m) => relBy.get(m.studentId)?.length);
  return (
    <section class="stack" aria-label="옮기기 미리 보기">
      {!a ? <p>보드에서 옮길 학생을 고르세요. 다른 반 학생을 한 명 더 고르면 맞교환 결과를 볼 수 있습니다.</p> : <>
        <div class="preview-box">
          <div class="preview-box-head">
            <strong>{b ? '맞교환' : '이동'} 미리 보기</strong>
            {verdict && <span class="verdict-badge" data-verdict={verdict} role="status">{VERDICT[verdict]}</span>}
          </div>
          <div>{moves.map(({ studentId, from, to }) => {
            const s = byId.get(studentId);
            return <div key={studentId}>
              <strong>{studentLabel(s)}</strong> · {newClass(from)}{to != null && ` → ${newClass(to)}`}
              <span class="small muted"> · {gradeLabel(s.grade)}</span>
            </div>;
          })}</div>
          {!b && <label>옮길 반 <select class="input" value={target ?? ''} onChange={(e) => move(Number(e.currentTarget.value) || null)}>
            <option value="">새 반 선택</option>
            {analysis.plan.classes.map(({ classNo }) => <option key={classNo} value={classNo}
              disabled={a.newClass === classNo && !split && !bundles.get(a.id)?.incomplete}>새 {classNo}반</option>)}
          </select></label>}
          {operation && !operation.ok && <p class="field-error">{operation.message}</p>}
          {split && !preview && <GatherButtons key={split.id} id={split.id} bundles={bundles} gather={gather} />}
          {operation?.notices?.length > 0 && <span class="small">꼭 같은 반 묶음도 함께 배정합니다.</span>}
          {preview?.hard.remaining.length > 0 && <span class="small">남음 {preview.hard.remaining.length}건</span>}
          {offline && <p class="plan-note">연결이 끊겼습니다. 다시 연결하면 적용하거나 되돌릴 수 있습니다.</p>}
          <div class="preview-box-actions">
            <button type="button" class="btn" onClick={clear}>취소</button>
            {preview?.ok && <button type="button" class="btn btn--primary" disabled={offline || busy || !preview.moves.length}
              onClick={apply}>{b ? '교환 적용' : '이동 적용'}</button>}
          </div>
          {preview && <Changes preview={preview} analysis={analysis} anyScore={anyScore} />}
          {related.length > 0 && <details>
            <summary>학생별 관계 보기</summary>
            {related.map(({ studentId }) => <div key={studentId}>
              <strong>{studentLabel(byId.get(studentId))}</strong>
              {relBy.get(studentId).map((r) => <p class="small" key={r.id}>{RELATION_LABELS[r.type]} · {r.type === 'fixed'
                ? newClass(r.classNo) : r.members.filter((id) => id !== studentId).map((id) => studentLabel(byId.get(id))).join(', ')}</p>)}
            </div>)}
          </details>}
        </div>
        <button type="button" class="btn btn--ghost" onClick={() => goInput({ view: { cls: 'all', unseen: false }, ids: [a.id] })}>입력 표에서 보기</button>
      </>}
      {history.length > 0 && <>
        <h3 class="sheet-sub-head">최근 옮긴 기록</h3>
        {history.map((entry) => <div key={entry.id} class="row">
          <span>{entry.label}</span>
          <button type="button" class="btn" disabled={offline || busy} onClick={() => undo(entry)}>되돌리기</button>
        </div>)}
        {offline && !a && <p class="plan-note">연결된 뒤 되돌릴 수 있습니다.</p>}
      </>}
    </section>
  );
}

const FAIL_KIND = { INFEASIBLE: 'error', VERIFY_FAILED: 'error', ERROR: 'error', BLOCKED_BY_CRITERIA: 'warn', UNKNOWN: 'warn', NOT_READY: 'warn', CANCELLED: 'neutral' };

export function AutoAssignView({ analysis, control, byId, goInput, openImport, offline }) {
  const { result, running, stale, applying, doneMsg, error: err, askRun: start } = control;
  const { total, canRun } = analysis;
  const blockers = canRun.blockers;
  const runLabel = analysis.settings.mode === 'repair' ? '자동 보정' : '자동 편성';
  const s = result?.ok ? result.summary : null;
  const perClass = (ids) => {
    const m = new Map();
    for (const id of ids) { const c = byId.get(id)?.prevClass ?? null; m.set(c, (m.get(c) ?? 0) + 1); }
    return [...m].sort((a, b) => (a[0] ?? 99) - (b[0] ?? 99)).map(([c, n]) => `${c == null ? '이전 반 미입력' : `이전 ${c}반`} ${n}명`).join(', ');
  };
  const goFor = (b) => {
    if (b.code === 'UNREVIEWED_GRADES') {
      const classes = [...new Set(b.studentIds.map((id) => byId.get(id)?.prevClass ?? null))];
      goInput({ view: { cls: classes.length === 1 && classes[0] != null ? classes[0] : 'all', unseen: true } });
    } else if (b.code === 'NO_STUDENTS' || b.code === 'BASE_INCOMPLETE') openImport();
    else if (b.code === 'CLASS_COUNT' && !b.studentIds.length) control.settings();
    else goInput({ view: { cls: 'all', unseen: false }, ids: b.studentIds });
  };
  const goLabel = (b) => (b.code === 'NO_STUDENTS' || b.code === 'BASE_INCOMPLETE' ? '명단 가져오기 열기'
    : b.code === 'CLASS_COUNT' && !b.studentIds.length ? '새 학급 수 고치기' : '입력 표에서 보기');

  return (
    <section class="stack" aria-label="자동 편성 검토">
      {running && <p role="status">계산하고 있습니다. 다른 탭을 열어도 계산은 계속됩니다.</p>}
      {canRun.ok && !result && !running && !applying && !doneMsg && <p>편성 기준을 확인한 뒤 위쪽의 {runLabel}을 누르세요. 바뀔 학생을 먼저 보여 드립니다.</p>}
      {!analysis.canRun.ok && blockers.length ? (
        <div class="plan-blockers" data-testid="auto-blockers">
          <p><strong>{runLabel}을 아직 할 수 없습니다.</strong> 아래를 먼저 채워 주세요.</p>
          <ul>
            {blockers.map((b, i) => (
              <li key={i} class="row">
                <span>{b.text}{b.code === 'UNREVIEWED_GRADES' ? ` — ${perClass(b.studentIds)}` : ''}</span>
                <button type="button" class="btn btn--ghost" onClick={() => goFor(b)}>{goLabel(b)}</button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {offline && <p class="small plan-note">다시 연결하면 표에 반영할 수 있습니다.</p>}

      {result && !result.ok ? (
        <div data-testid="auto-diagnosis"><Banner kind={FAIL_KIND[result.status] ?? 'error'} title={result.message}>
          {result.diagnosis?.lines?.length ? <ul>{result.diagnosis.lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : null}
          {result.blockers?.length ? <ul>{result.blockers.map((b, i) => <li key={i}>{b.text}</li>)}</ul> : null}
          {result.status === 'BLOCKED_BY_CRITERIA' && result.diagnosis?.whatIf?.length ? <p class="small">위 "넓히면" 문장은 가정 계산입니다. 기준을 저절로 넓히지 않습니다.</p> : null}
          <button type="button" class="btn" onClick={start} disabled={!analysis.canRun.ok}>다시 시도</button>
        </Banner></div>
      ) : null}

      {result?.ok ? (
        <div class="stack" data-testid="auto-preview" data-moved={result.changes.length}>
          <h3>미리 보기 <span class="small muted">아직 표에는 반영하지 않았습니다</span></h3>
          <p class="plan-preview-head">
            <strong>{total}명 중 {total - result.changes.length}명 그대로, {result.changes.length}명 변경</strong>
            <span> · 꼭 고칠 문제 {s.hardBefore} → {s.hardAfter}건</span>
            <span> · 되도록 조건 {s.preferBefore} → {s.preferAfter}건</span>
            {s.burdenBefore || s.burdenAfter ? <span> · 지도 부담 쏠림 {s.burdenBefore} → {s.burdenAfter}건</span> : null}
            {s.baseMovedCount != null ? <span> · 기초 배정에서 {s.baseMovedCount}명 변경</span> : null}
          </p>
          {result.mode === 'repair' ? (
            <p data-testid="auto-minimal">{s.minimalityProven ? '가장 적게 옮기는 방법임을 확인했습니다.' : '찾은 것 중 가장 적게 옮기는 방법입니다.'}</p>
          ) : null}
          <p class="small muted">{result.mode === 'repair'
            ? '"변경"은 지금 표의 새 반과 견준 것입니다. 보정은 늘 기초 반에서 다시 출발하므로, 손으로 고친 새 반이 기초 반으로 돌아가는 학생도 여기에 나옵니다.'
            : '"변경"은 지금 표의 새 반과 견준 것입니다. 전체 자동 편성은 반을 처음부터 다시 짭니다.'}</p>
          {result.changes.length ? (
            <div class="table-wrap plan-changes" style={{ overflow: 'auto' }}>
              <table class="delta-table">
                <caption class="sr-only">새 반이 바뀌는 학생</caption>
                <thead><tr><th scope="col">학생</th><th scope="col">지금 새 반</th><th scope="col">바뀔 새 반</th></tr></thead>
                <tbody>
                  {result.changes.map((c) => (
                    <tr key={c.studentId}><td>{studentLabel(byId.get(c.studentId))}</td><td>{c.from == null ? '없음' : `새 ${c.from}반`}</td><td><strong>새 {c.to}반</strong></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {stale ? <Banner kind="warn">미리 보기를 만든 뒤 표가 바뀌었습니다(다른 선생님의 수정 포함). 다시 계산해 주세요.</Banner> : null}
          <div class="row">
            <button type="button" class="btn btn--primary" disabled={offline || stale || applying || !result.changes.length} onClick={control.askApply} data-testid="auto-apply">표에 반영</button>
            <button type="button" class="btn" onClick={control.clear} disabled={applying}>취소</button>
            {stale ? <button type="button" class="btn" onClick={start} disabled={!analysis.canRun.ok}>다시 계산</button> : null}
          </div>
        </div>
      ) : null}
      {applying ? <p role="status" class="plan-running">반영 중…</p> : null}
      {doneMsg ? <Banner kind="ok">{doneMsg}</Banner> : null}
      {err ? <Banner kind="error">{err}</Banner> : null}
    </section>
  );
}
