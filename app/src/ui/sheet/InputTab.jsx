// InputTab.jsx — 첫째 탭 "입력 표"(담임이 주로 쓰는 곳).
// 도구 줄(이전 반 고르기·진행·안 본 학생만·남은 학생 '0 일반') → (담당자) 담당자 도구·명단 가져오기 → 표.
// 표 칸: 이전 반·번호·이름·성별·성적(석차)·등급·관계·메모 (+ 담당자 삭제). 새 반은 둘째 탭에서 본다.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { FIELDS, sortStudents, groupByPrevClass } from '../../collab/cells.mjs';
import { Banner, ConfirmModal, SlidingSeg, GRADE_META } from '../components/common.jsx';
import { Cell } from './Cell.jsx';
import { RelationEditor } from './RelationEditor.jsx';
import { ImportPanel } from './ImportPanel.jsx';
import { classOptions, inClass, jumpToRows, studentLabel, useStableGroups, useTyping, relationsByStudent } from './shared.jsx';

const INPUT_FIELDS = FIELDS.filter((f) => f.key !== 'newClass');

export function InputTab({
  backend, students, relations, analysis, rawSettings, members, me, isOwner, who, flashes,
  view, setView, importOpen, setImportOpen, busy, run, jump, clearJump,
}) {
  const [openRel, setOpenRel] = useState(null); // 관계 줄을 펼친 학생 id(한 번에 한 명)
  const [askZero, setAskZero] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [zeroMsg, setZeroMsg] = useState('');
  const [unseenSnap, setUnseenSnap] = useState(null); // '안 본 학생만'을 켤 때의 학생들(등급을 넣어도 바로 사라지지 않게)
  const [frozen, onTyping] = useTyping();

  const cls = view.cls;
  const settings = analysis.settings;
  const rank = settings.scoreKind === 'rank';
  const relBy = useMemo(() => relationsByStudent(relations), [relations]);
  const rows = useMemo(() => { const blank = new Set(analysis.blankRows); return students.filter((s) => !blank.has(s.id)); }, [students, analysis]);
  const byId = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);
  const opts = classOptions(analysis.input.classes);
  const clsOk = opts.some((o) => o.value === cls);
  const range = clsOk ? cls : 'all';

  // 그 범위의 진행: 등급 넣은 수/학생 수 · 관계 수
  const prog = useMemo(() => {
    const list = analysis.input.classes.filter((c) => range === 'all' || (range === 'none' ? c.prevClass == null : c.prevClass === range));
    const total = list.reduce((n, c) => n + c.total, 0);
    const done = list.reduce((n, c) => n + c.gradeDone, 0);
    const rel = range === 'all' ? relations.length : list.reduce((n, c) => n + c.relationCount, 0);
    return { total, done, rel };
  }, [analysis, range, relations]);
  const unseenIds = useMemo(() => {
    const set = new Set(analysis.input.unreviewedIds);
    return rows.filter((s) => set.has(s.id) && inClass(range)(s)).map((s) => s.id);
  }, [analysis, rows, range]);

  const unseenOnly = view.unseen;
  const setUnseen = (on) => setView({ ...view, unseen: on });
  // 켤 때(다른 탭의 '입력 표에서 보기'로 켜진 때 포함)의 안 본 학생을 기억한다. 등급을 넣어도 그 줄이 바로 사라지지 않게.
  useEffect(() => {
    if (unseenOnly && !unseenSnap) setUnseenSnap(new Set(analysis.input.unreviewedIds));
    else if (!unseenOnly && unseenSnap) setUnseenSnap(null);
  }, [unseenOnly]);
  const visible = useMemo(() => {
    const unseen = new Set(analysis.input.unreviewedIds);
    const snap = unseenOnly ? unseenSnap : null;
    return students.filter((s) => inClass(range)(s) && (!unseenOnly || unseen.has(s.id) || snap?.has(s.id)));
  }, [students, range, unseenOnly, unseenSnap, analysis]);
  const groups = useStableGroups(visible, (list) => groupByPrevClass(sortStudents(list)), frozen);

  // 다른 탭에서 넘어온 "그 학생 줄로 가기"(예: 이름·번호가 빈 학생)
  useEffect(() => {
    if (jump?.tab !== 'input' || !jump.ids?.length) return undefined;
    const t = setTimeout(() => { jumpToRows(jump.ids.map((id) => `tr[data-id="${id}"]`)); clearJump(); }, 30);
    return () => clearTimeout(t);
  }, [jump]);

  const cols = INPUT_FIELDS.length + 1 + (isOwner ? 1 : 0);
  const pickClass = (v) => { setView({ ...view, cls: v }); };
  const markZero = async () => {
    setAskZero(false); setZeroMsg('');
    await run(async () => {
      const n = await backend.markGradeZero(unseenIds);
      setZeroMsg(n === unseenIds.length ? `${n}명을 '${GRADE_META[0].num} ${GRADE_META[0].name}'(으)로 넣었습니다.`
        : `${n}명을 '${GRADE_META[0].num} ${GRADE_META[0].name}'(으)로 넣었습니다. 그사이 다른 선생님이 등급을 넣은 ${unseenIds.length - n}명은 그대로 두었습니다.`);
    });
  };

  const fieldLabel = (f) => (f.key === 'score' && rank ? '석차' : f.label);

  return (
    <div class="stack" data-tab="input">
      <section class="sheet-toolbar" aria-label="입력 표 도구">
        {opts.length > 1 ? (
          <SlidingSeg class="sheet-classes" aria-label="이전 반 고르기" value={range} onChange={pickClass} options={opts} />
        ) : null}
        <p class="sheet-progress" data-testid="input-progress">
          <span>등급 <strong>{prog.done}/{prog.total}명</strong></span>
          <span aria-hidden="true"> · </span>
          <span>관계 <strong>{prog.rel}건</strong></span>
        </p>
        <label class="check">
          <input type="checkbox" checked={unseenOnly} onChange={(e) => setUnseen(e.currentTarget.checked)} data-testid="unseen-only" />
          <span>안 본 학생만</span>
        </label>
        {unseenIds.length ? (
          <button type="button" class="btn" disabled={busy} onClick={() => setAskZero(true)} data-testid="mark-zero">
            남은 {unseenIds.length}명을 '{GRADE_META[0].num} {GRADE_META[0].name}'(으)로
          </button>
        ) : null}
      </section>
      {zeroMsg ? <Banner kind="ok">{zeroMsg}</Banner> : null}

      {isOwner ? (
        <OwnerTools backend={backend} members={members} count={students.length} busy={busy} run={run}
          importOpen={importOpen} setImportOpen={setImportOpen}>
          {importOpen ? <ImportPanel backend={backend} students={students} settings={settings} rawSettings={rawSettings} onClose={() => setImportOpen(false)} /> : null}
        </OwnerTools>
      ) : null}

      {!students.length ? (
        <section class="sheet-empty stack" data-screen="sheet" data-empty="true">
          <h2>아직 학생이 없습니다</h2>
          <p class="muted">{isOwner
            ? '위의 "명단 가져오기"로 나이스나 평가 담당 선생님께 받은 엑셀 명단을 넣어 주세요. 써 보기만 할 때는 "연습용 가상 명단 채우기"를 누르세요.'
            : '담당 선생님이 명단을 넣으면 여기에 바로 나타납니다.'}</p>
        </section>
      ) : (
        <section class="sheet-wrap" data-screen="sheet" aria-label="학생 표">
          <table class="sheet">
            <colgroup>
              {INPUT_FIELDS.map((f) => [<col key={f.key} class={`col-${f.key}`} />, f.key === 'grade' ? <col key="rel" class="col-rel" /> : null])}
              {isOwner ? <col class="col-del" /> : null}
            </colgroup>
            <thead>
              <tr>
                {INPUT_FIELDS.map((f) => [
                  <th key={f.key} scope="col" title={f.key === 'score' && rank ? '석차(작을수록 높음)' : f.hint} class={f.kind === 'int' || f.kind === 'number' ? 'num' : undefined}>{fieldLabel(f)}</th>,
                  f.key === 'grade' ? <th key="rel" scope="col" title="꼭 다른 반·꼭 같은 반·되도록 다른 반·되도록 같은 반·새 반 고정">관계</th> : null,
                ])}
                {isOwner ? <th scope="col"><span class="sr-only">행 삭제</span></th> : null}
              </tr>
            </thead>
            {groups.map((g) => {
              const male = g.students.filter((s) => s.gender === '남').length;
              const female = g.students.filter((s) => s.gender === '여').length;
              return (
                <tbody key={g.tkey}>
                  <tr class="sheet-group">
                    <th colSpan={cols} scope="rowgroup">
                      {g.key == null ? '이전 반 미입력' : `이전 ${g.key}반`}
                      <span class="muted small"> · {g.students.length}명 (남 {male} · 여 {female})</span>
                    </th>
                  </tr>
                  {g.students.map((s) => {
                    const rels = relBy.get(s.id) ?? [];
                    const open = openRel === s.id;
                    return [
                      <tr key={s.id} data-id={s.id} class={open ? 'is-open' : undefined}>
                        {INPUT_FIELDS.map((f) => [
                          <Cell key={f.key} backend={backend} student={s} field={f} label={fieldLabel(f)} flash={flashes[`${s.id}:${f.key}`]} who={who} onTyping={onTyping} />,
                          f.key === 'grade' ? (
                            <td key="rel" class="cell cell-rel">
                              <button type="button" class="sheet-relbtn" aria-expanded={open} aria-controls={open ? `rel-${s.id}` : undefined}
                                aria-label={`${s.name || '학생'} 관계 ${rels.length ? `${rels.length}건` : '없음'}, ${open ? '접기' : '펼치기'}`}
                                data-relbtn={s.id} data-testid="rel-count" onClick={() => setOpenRel(open ? null : s.id)}>
                                {rels.length ? `${rels.length}건` : '넣기'}
                              </button>
                            </td>
                          ) : null,
                        ])}
                        {isOwner ? (
                          <td class="cell-del">
                            <button type="button" class="btn btn--ghost sheet-del" aria-label={`${s.name || '이름 없는 학생'} 행 삭제`} onClick={() => setRemoving(s)}>삭제</button>
                          </td>
                        ) : null}
                      </tr>,
                      open ? (
                        <tr key={`${s.id}-rel`} class="rel-row" data-rel-for={s.id}>
                          <td colSpan={cols}>
                            <RelationEditor backend={backend} student={s} rows={rows} byId={byId} selfRels={rels} me={me} isOwner={isOwner}
                              classCount={settings.classCount} who={who}
                              onClose={() => { setOpenRel(null); setTimeout(() => document.querySelector(`[data-relbtn="${s.id}"]`)?.focus(), 0); }} />
                          </td>
                        </tr>
                      ) : null,
                    ];
                  })}
                </tbody>
              );
            })}
          </table>
          {!groups.length ? <p class="sheet-gate muted">{unseenOnly ? '이 범위에는 등급을 안 본 학생이 없습니다.' : '이 반에는 학생이 없습니다.'}</p> : null}
        </section>
      )}

      {askZero ? (
        <ConfirmModal title={`남은 ${unseenIds.length}명을 '${GRADE_META[0].num} ${GRADE_META[0].name}'(으)로 넣을까요?`} confirmLabel={`${unseenIds.length}명 넣기`}
          onCancel={() => setAskZero(false)} onConfirm={markZero}>
          <p>{range === 'all' ? '전체' : range === 'none' ? '이전 반 미입력' : `이전 ${range}반`}에서 등급을 아직 안 본 학생 {unseenIds.length}명의 등급이 '{GRADE_META[0].num} {GRADE_META[0].name}'이 됩니다. 그사이 다른 선생님이 등급을 넣은 학생은 건너뜁니다. 넣은 뒤에도 칸마다 다시 고칠 수 있습니다.</p>
        </ConfirmModal>
      ) : null}
      {removing ? (
        <ConfirmModal title="이 학생 행을 지울까요?" danger confirmLabel="지우기" onCancel={() => setRemoving(null)}
          onConfirm={() => { const id = removing.id; setRemoving(null); backend.deleteStudent(id).catch(() => {}); }}>
          <p>{studentLabel(removing)} 학생이 모든 선생님 화면에서 사라집니다. 이 학생이 든 관계도 함께 지워집니다.</p>
        </ConfirmModal>
      ) : null}
    </div>
  );
}

/** 담당자 도구: 명단 가져오기·담임 초대·학생 추가·가상 명단 채우기·모두 지우기. */
function OwnerTools({ backend, members, count, busy, run, importOpen, setImportOpen, children }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState(null); // 'fill' | 'clear1' | 'clear2'

  const invite = () => {
    const e = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { setErr('이메일 주소를 확인해 주세요(예: teacher@school.kr).'); return; }
    setErr('');
    run(async () => { await backend.addMember(e, name); setEmail(''); setName(''); });
  };
  const fill = () => run(() => backend.fillDemo());
  const siteUrl = `${globalThis.location?.origin ?? ''}${globalThis.location?.pathname ?? ''}`;
  const [copied, setCopied] = useState(false);
  const copyUrl = async () => {
    try { await globalThis.navigator.clipboard.writeText(siteUrl); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { /* 복사가 막힌 브라우저: 주소 칸을 눌러 직접 복사 */ }
  };

  return (
    <section class="sheet-tools" aria-label="담당자 도구">
      <div class="row">
        <button type="button" class={`btn${count === 0 ? ' btn--primary' : ''}`} aria-expanded={importOpen} onClick={() => setImportOpen(!importOpen)} data-testid="import-open">명단 가져오기</button>
        <button type="button" class="btn" aria-expanded={open} onClick={() => setOpen(!open)}>담임 초대 ({members.length}명)</button>
        <button type="button" class="btn" disabled={busy} onClick={() => run(() => backend.addStudent({}))}>학생 추가</button>
        <button type="button" class="btn" disabled={busy} onClick={() => (count > 0 ? setConfirm('fill') : fill())}>연습용 가상 명단 채우기</button>
        <button type="button" class="btn btn--danger row-end" disabled={busy || count === 0} onClick={() => setConfirm('clear1')}>모두 지우기</button>
      </div>
      {children}
      {open ? (
        <div class="sheet-invite stack">
          <p class="small muted">초대한 이메일로 로그인한 선생님만 표를 보고 고칠 수 있습니다. 학생 추가·삭제와 초대는 담당자만 할 수 있습니다.</p>
          <p class="small" data-testid="invite-howto"><strong>초대 메일은 보내지지 않습니다.</strong> 이메일을 등록한 뒤 아래 주소를 메신저로 직접 알려 주세요. 그 선생님이 주소를 열고 등록한 구글 계정으로 로그인하면 바로 표가 보입니다.</p>
          <div class="row">
            <input class="input input--mid" readOnly value={siteUrl} aria-label="담임 선생님께 알려 줄 사이트 주소" onFocus={(e) => e.currentTarget.select()} data-testid="invite-url" />
            <button type="button" class="btn" onClick={copyUrl}>{copied ? '복사했습니다' : '주소 복사'}</button>
          </div>
          <div class="row">
            <input class="input input--mid" type="email" placeholder="담임 선생님 구글 이메일" aria-label="초대할 이메일" value={email}
              onInput={(e) => setEmail(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') invite(); }} data-testid="invite-email" />
            <input class="input input--mid" placeholder="이름(선택, 예: 2반 담임)" aria-label="초대할 선생님 이름" value={name} maxLength={50}
              onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') invite(); }} />
            <button type="button" class="btn btn--primary" disabled={busy} onClick={invite} data-testid="invite-add">초대하기</button>
          </div>
          {err ? <p class="field-error" role="alert">{err}</p> : null}
          {members.length ? (
            <ul class="sheet-members">
              {members.map((m) => (
                <li key={m.email} class="row" data-member={m.email}>
                  <span>{m.email}</span>{m.name ? <span class="muted small">{m.name}</span> : null}
                  <button type="button" class="btn btn--ghost row-end" disabled={busy} onClick={() => run(() => backend.removeMember(m.email))}>빼기</button>
                </li>
              ))}
            </ul>
          ) : <p class="small muted">아직 초대한 선생님이 없습니다.</p>}
        </div>
      ) : null}
      {confirm === 'fill' ? (
        <ConfirmModal title="가상 명단을 더 넣을까요?" confirmLabel="136명 더 넣기" onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); fill(); }}>
          <p>이미 학생 {count}명이 있습니다. 연습용 가상 학생 136명이 더 들어갑니다.</p>
        </ConfirmModal>
      ) : null}
      {confirm === 'clear1' ? (
        <ConfirmModal title="학생을 모두 지울까요?" danger confirmLabel="계속" onCancel={() => setConfirm(null)} onConfirm={() => setConfirm('clear2')}>
          <p>표의 학생 {count}명과 관계가 모든 선생님 화면에서 사라집니다.</p>
        </ConfirmModal>
      ) : null}
      {confirm === 'clear2' ? (
        <ConfirmModal title="정말 모두 지울까요? 되돌릴 수 없습니다" danger confirmLabel="모두 지우기" onCancel={() => setConfirm(null)}
          onConfirm={() => { setConfirm(null); run(() => backend.clearAll()); }}>
          <p>한 번 더 확인합니다. 지운 학생 정보는 되살릴 수 없습니다.</p>
        </ConfirmModal>
      ) : null}
    </section>
  );
}
