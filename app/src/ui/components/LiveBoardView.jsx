// LiveBoardView — 실시간 현황판의 본문(보기 전용). 담임 화면(SLiveView)과 담당자 미리보기(S6)가 같이 쓴다.
// 보이는 항목: 이름·성별·기존 반·번호·기초 배정 반·지금 반·학교생활 종합 등급·성적(석차)·관계.
import { useState } from 'preact/hooks';
import { byNewClass, oldClassesOf, movedOf, matches, hasGrades, relationsByStudent, GRADE_STEPS } from '../../core/liveboard/snapshot.mjs';
import { genderText, fmtTime, fmt1, GradeToken, useId, SlidingTabs, SlidingSeg, RollingNumber } from './common.jsx';

const OLD_CLASS_KEY = 'ca.live.oldClass';
const remembered = () => { try { return localStorage.getItem(OLD_CLASS_KEY) ?? ''; } catch { return ''; } };
const remember = (v) => { try { localStorage.setItem(OLD_CLASS_KEY, v); } catch { /* 저장이 막힌 브라우저: 기억하지 않는다 */ } };

const oldSeat = (s) => `${s.oldClass} ${s.oldNo}번`;
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');
const scoreWord = (unit) => (unit === 'rank' ? '석차' : '성적');
const meanWord = (unit) => (unit === 'rank' ? '평균 석차' : '성적 평균');
// 석차는 정수면 그대로, 여러 과목 평균이라 소수면 한 자리까지 보여 준다.
const scoreText = (s, unit) => (s.score === null ? '—' : unit === 'rank' && Number.isInteger(s.score) ? String(s.score) : fmt1(s.score));

function FreshBadge({ on }) {
  return on ? <span class="badge badge--info">방금 바뀜</span> : null;
}

function Grade({ s }) {
  return s.grade === null ? <span class="muted">—</span> : <GradeToken grade={s.grade} />;
}

/** 학생이 들어 있는 관계 표시(어긋난 관계가 있으면 경고색) */
function RelMark({ rels }) {
  if (!rels?.length) return null;
  const broken = rels.filter((r) => !r.ok).length;
  const title = rels.map((r) => `${r.label}: ${r.members.map((m) => m.name).join(' · ')}${r.ok ? '' : ' (지금 어긋남)'}`).join('\n');
  return <span class={`badge ${broken ? 'badge--warn' : ''}`} title={title}>관계 {rels.length}건{broken ? ` · 어긋남 ${broken}건` : ''}</span>;
}

function ClassCounts({ rows, board, graded }) {
  const { hasBase, unit } = board;
  return (
    <div class="table-wrap">
      <table class="table live-num" data-testid="live-counts">
        <caption class="sr-only">새 반별 인원{graded ? '·등급 분포' : ''}{unit ? `·${meanWord(unit)}` : ''}</caption>
        <thead>
          <tr>
            <th scope="col">새 반</th><th scope="col">인원</th><th scope="col">남</th><th scope="col">여</th>
            {graded ? GRADE_STEPS.map((g) => <th scope="col" key={g} class="live-grade-col"><GradeToken grade={g} /></th>) : null}
            {unit ? <th scope="col">{meanWord(unit)}</th> : null}
            {hasBase ? <><th scope="col">기초 배정 때</th><th scope="col">들어온 학생</th><th scope="col">나간 학생</th></> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.idx}>
              <th scope="row">{r.name}</th><td>{r.total}명</td><td>{r.male}</td><td>{r.female}</td>
              {graded ? GRADE_STEPS.map((g) => <td key={g} class={`live-grade-col${r.grades[g] ? '' : ' is-zero'}`}>{r.grades[g]}</td>) : null}
              {unit ? <td>{r.scoreMean === null ? '—' : fmt1(r.scoreMean)}</td> : null}
              {hasBase ? (
                <>
                  <td>{r.baseTotal}명{r.total !== r.baseTotal ? <span class="muted"> ({signed(r.total - r.baseTotal)})</span> : null}</td>
                  <td class={r.movedIn.length ? 'cell-changed' : ''}>{r.movedIn.length}명</td>
                  <td class={r.movedOut.length ? 'cell-changed' : ''}>{r.movedOut.length}명</td>
                </>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StudentTable({ list, board, fresh, rels, graded, lead, testid, caption }) {
  const { unit, hasBase } = board;
  return (
    <div class="table-wrap">
      <table class="table" data-testid={testid}>
        <caption class="sr-only">{caption}</caption>
        <thead>
          <tr>
            {lead === 'no' ? <th scope="col">번호</th> : null}
            <th scope="col">이름</th><th scope="col">성별</th>
            {lead === 'seat' ? <th scope="col">기존 반·번호</th> : null}
            {graded ? <th scope="col">등급</th> : null}
            {unit ? <th scope="col">{scoreWord(unit)}</th> : null}
            {hasBase ? <th scope="col">기초 배정 반</th> : null}
            <th scope="col">지금 반</th>
            {board.relations.length ? <th scope="col">관계</th> : null}
          </tr>
        </thead>
        <tbody>
          {list.map((s) => (
            <tr key={s.key} class={fresh.has(s.key) ? 'live-fresh' : ''}>
              {lead === 'no' ? <td class="live-num">{s.oldNo}</td> : null}
              <th scope="row">{s.name} <FreshBadge on={fresh.has(s.key)} /></th>
              <td>{genderText(s.gender)}</td>
              {lead === 'seat' ? <td class="live-num">{oldSeat(s)}</td> : null}
              {graded ? <td><Grade s={s} /></td> : null}
              {unit ? <td class="live-num">{scoreText(s, unit)}</td> : null}
              {hasBase ? <td>{s.base ?? '—'}</td> : null}
              <td class={s.moved ? 'cell-changed' : ''}>{s.now}</td>
              {board.relations.length ? <td><RelMark rels={rels.get(s.key)} /></td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NewClassGrid({ rows, board, query, fresh, rels, graded }) {
  return (
    <div class="live-classes" data-testid="live-new">
      {rows.map((r) => {
        const members = r.members.filter((s) => matches(s, query));
        const out = r.movedOut.filter((s) => matches(s, query));
        return (
          <section class="live-class" key={r.idx} aria-label={`${r.name} 명단`}>
            <h3>{r.name} <span class="live-class-count live-num">{r.total}명 · 남 {r.male} 여 {r.female}{board.unit && r.scoreMean !== null ? ` · ${meanWord(board.unit)} ${fmt1(r.scoreMean)}` : ''}</span></h3>
            <ul class="live-list">
              {members.map((s) => (
                <li key={s.key} class={`${s.moved ? 'is-moved' : ''}${fresh.has(s.key) ? ' live-fresh' : ''}`}>
                  <span class="live-name">{s.name}</span>
                  <span class="live-seat live-num">{oldSeat(s)}</span>
                  {graded ? <Grade s={s} /> : null}
                  {board.unit && s.score !== null ? <span class="live-seat live-num">{scoreWord(board.unit)} {scoreText(s, board.unit)}</span> : null}
                  <RelMark rels={rels.get(s.key)} />
                  {s.moved ? <span class="live-from">기초 {s.base}에서 옮김</span> : null}
                  <FreshBadge on={fresh.has(s.key)} />
                </li>
              ))}
              {!members.length ? <li class="muted">찾는 학생이 없습니다.</li> : null}
            </ul>
            {board.hasBase && out.length ? (
              <p class="live-out">다른 반으로 간 학생: {out.map((s) => `${s.name}(${s.now})`).join(', ')}</p>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

function OldClassTable({ board, query, fresh, rels, graded }) {
  const olds = oldClassesOf(board);
  const [pick, setPick] = useState(() => { const r = remembered(); return olds.includes(r) ? r : (olds[0] ?? ''); });
  const cur = olds.includes(pick) ? pick : (olds[0] ?? '');
  const list = board.students.filter((s) => s.oldClass === cur && matches(s, query));
  return (
    <div class="stack" data-testid="live-old">
      <SlidingSeg class="live-seg" aria-label="기존 반 고르기" value={cur}
        options={olds.map(c => ({ value: c, label: c }))} onChange={c => { setPick(c); remember(c); }} />
      {list.length
        ? <StudentTable list={list} board={board} fresh={fresh} rels={rels} graded={graded} lead="no" caption={`${cur} 학생이 간 새 반`} />
        : <p class="live-empty">찾는 학생이 없습니다.</p>}
    </div>
  );
}

function RelationTable({ board, query, fresh }) {
  const list = board.relations.filter((r) => r.members.some((m) => matches(m, query)));
  if (!list.length) return <p class="live-empty">찾는 학생이 들어 있는 관계가 없습니다.</p>;
  return (
    <div class="table-wrap">
      <table class="table live-relations" data-testid="live-relations">
        <caption class="sr-only">관계와 지금 지켜지는지</caption>
        <thead><tr><th scope="col">종류</th><th scope="col">학생(기존 반·번호 → 지금 반)</th><th scope="col">지금 상태</th></tr></thead>
        <tbody>
          {list.map((r, i) => (
            <tr key={i} class={r.members.some((m) => fresh.has(m.key)) ? 'live-fresh' : ''}>
              <th scope="row">{r.label}</th>
              <td>
                <ul class="live-rel-members">
                  {r.members.map((m) => <li key={m.key}><strong>{m.name}</strong> <span class="live-seat live-num">{oldSeat(m)}</span> → {m.now}</li>)}
                </ul>
                {r.notes?.map(([label, reason], j) => (
                  <p key={j} class="live-rel-note"><strong>메모(사유) · {label}</strong> {reason}</p>
                ))}
              </td>
              <td>{r.ok ? <span class="badge badge--ok">지켜짐</span> : <span class={`badge ${r.must ? 'badge--err' : 'badge--warn'}`}>{r.must ? '어긋남(필수)' : '어긋남(권장)'}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * @param {object} p
 * @param {object} p.board   readBoard() 결과
 * @param {Map<string,string>} [p.fresh]  방금 반이 바뀐 학생: 열쇠 → 바뀌기 전 반
 * @param {string|number|null} [p.freshAt]  방금 바뀐 시각
 */
export function LiveBoardView({ board, fresh = new Map(), freshAt = null, practice = false }) {
  const searchId = useId('live-q');
  const [tab, setTab] = useState(practice ? 'rel' : board.hasBase ? 'moved' : 'new');
  const [query, setQuery] = useState('');
  const rows = byNewClass(board);
  const moved = movedOf(board);
  const graded = hasGrades(board);
  const rels = relationsByStudent(board);
  const broken = board.relations.filter((r) => !r.ok).length;
  const tabs = [
    ...(board.hasBase ? [['moved', `바뀐 학생 ${moved.length}명`]] : []),
    ['new', '새 반별'], ['old', '기존 반별'],
    ...(board.relations.length ? [['rel', practice ? '관계' : `관계 ${board.relations.length}건${broken ? ` · 어긋남 ${broken}` : ''}`]] : []),
  ];
  const cur = tabs.some(([id]) => id === tab) ? tab : tabs[0][0];
  const freshList = board.students.filter((s) => fresh.has(s.key));
  const movedSorted = moved.filter((s) => matches(s, query)).sort((a, b) => a.nowIdx - b.nowIdx);

  return (
    <div class="live-board stack-lg">
      <p class="live-summary live-num">
        전체 <strong><RollingNumber value={board.students.length} />명</strong>
        {board.hasBase ? <> · 기초 배정에서 반이 바뀐 학생 <strong data-testid="live-moved-count"><RollingNumber value={moved.length} />명</strong></> : null}
        {board.relations.length ? <> · 관계 {board.relations.length}건{practice ? ' · 어긋남 ' : ' 가운데 어긋난 것 '}<strong><RollingNumber value={broken} />건</strong></> : null}
      </p>
      {freshList.length ? (
        <p class="live-fresh-note" role="status" aria-live="polite" data-testid="live-fresh-note">
          <strong>방금 바뀐 학생{freshAt ? `(${fmtTime(freshAt)})` : ''}</strong>
          {freshList.map((s) => <span key={s.key}>{s.name} {fresh.get(s.key)} → {s.now}</span>)}
        </p>
      ) : null}
      {practice ? (
        <details>
          <summary>반별 인원과 등급 분포</summary>
          <ClassCounts rows={rows} board={board} graded={graded} />
        </details>
      ) : <ClassCounts rows={rows} board={board} graded={graded} />}
      <div class="stack">
        <div class="row live-tools">
          <SlidingTabs aria-label="현황판 보기 방식" value={cur} onChange={setTab}
            options={tabs.map(([value, label]) => ({ value, label }))} />
          <div class="field row-end live-search">
            <label class="sr-only" for={searchId}>이름으로 찾기</label>
            <input id={searchId} class="input input--mid" type="search" value={query} placeholder="이름으로 찾기" autocomplete="off" onInput={(e) => setQuery(e.currentTarget.value)} />
          </div>
        </div>
        {cur === 'moved' && !moved.length ? <p class="live-empty">기초 배정에서 반이 바뀐 학생이 아직 없습니다.</p> : null}
        {cur === 'moved' && moved.length ? (
          movedSorted.length
            ? <StudentTable list={movedSorted} board={board} fresh={fresh} rels={rels} graded={graded} lead="seat" testid="live-moved" caption="기초 배정에서 반이 바뀐 학생" />
            : <p class="live-empty">찾는 학생 가운데 반이 바뀐 학생이 없습니다.</p>
        ) : null}
        {cur === 'new' ? <NewClassGrid rows={rows} board={board} query={query} fresh={fresh} rels={rels} graded={graded} /> : null}
        {cur === 'old' ? <OldClassTable board={board} query={query} fresh={fresh} rels={rels} graded={graded} /> : null}
        {cur === 'rel' ? <RelationTable board={board} query={query} fresh={fresh} /> : null}
      </div>
    </div>
  );
}
