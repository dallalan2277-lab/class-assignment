// BasePlanImport.jsx — [G2A] 기초 반편성 엑셀 가져오기(S1·S3 공용).
//   파일 고르기/붙여넣기 → 읽은 결과(양식, 열 맞춤과 수동 변경, 학생 수, 새 반별 인원·남녀 수, 석차/성적, 문제 목록)
//   → 오류가 없을 때만 [이 내용으로 시작] / [결합하기]. 알아서 고치지 않는다(오류가 하나라도 있으면 반영하지 않음).
import { useState } from 'preact/hooks';
import { actions, readFileBytes } from '../state/appStore.mjs';
import { BASE_PLAN_FIELDS, BASE_PLAN_FIELD_LABELS } from '../../core/importers/basePlan.mjs';
import { Banner, ConfirmModal, FileButton } from './common.jsx';
import { RUNNING_LOCK_TEXT } from '../state/teacherText.mjs';

const TABLE_ACCEPT = '.xlsx,.xls,.csv,.tsv,.txt';
const LAYOUT_TEXT = { single: '한 시트(배정 반 열이 있는 표)', perSheet: '반별 시트(배정 반마다 시트 하나)' };
const SEVERITY = { error: ['고쳐야 함', 'badge--err'], warn: ['확인', 'badge--warn'], info: ['알림', 'badge--info'] };
const ORDER = { error: 0, warn: 1, info: 2 };

function whereText(i) {
  const refs = i.refs ?? (i.ref ? [i.ref] : []);
  const one = (r) => (r.row ? `${r.sheet ? `'${r.sheet}' 시트 ` : ''}${r.row}행` : r.sheet ? `'${r.sheet}' 시트` : '');
  const parts = refs.map(one).filter(Boolean);
  return parts.length ? ` (${parts.slice(0, 4).join(', ')}${parts.length > 4 ? ` 외 ${parts.length - 4}곳` : ''})` : '';
}

export function BaseIssueList({ issues, names = null, max = 12 }) {
  if (!issues?.length) return null;
  const sorted = [...issues].sort((a, b) => (ORDER[a.severity] ?? 3) - (ORDER[b.severity] ?? 3));
  const who = (i) => (i.name ? ` — ${i.name}` : i.studentId && names ? ` — ${names(i.studentId)}` : '');
  return (
    <ul class="stack" style={{ listStyle: 'none', padding: 0 }}>
      {sorted.slice(0, max).map((i, k) => {
        const [word, cls] = SEVERITY[i.severity] ?? SEVERITY.info;
        return (
          <li key={k} class="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
            <span class={`badge ${cls}`}>{word}</span>
            <span>{i.code === 'SHEET_SKIPPED' && i.byTeacher ? '선생님이 빼기로 한 시트라 읽지 않았습니다.' : i.message ?? '파일 내용을 확인해 주세요.'}{whereText(i)}{who(i)}</span>
          </li>
        );
      })}
      {sorted.length > max ? <li class="muted">그 밖에 {sorted.length - max}건이 더 있습니다.</li> : null}
    </ul>
  );
}

/** 읽은 열 맞춤 표 + 수동으로 바꾸기(머리글 글자로 고른다 — 반별 시트 양식에서도 같은 머리글을 쓴다). */
function MappingTable({ imp, open }) {
  const parsed = imp.parsed;
  const sheet = parsed.sheets[0];
  const headers = [...new Set(parsed.availableColumns.map((c) => c.header))];
  const headerAt = (idx) => parsed.availableColumns.find((c) => c.sheet === sheet?.name && c.index === idx)?.header ?? null;
  const current = (f) => {
    if (imp.mapping && Object.prototype.hasOwnProperty.call(imp.mapping, f)) return imp.mapping[f] === null ? '__none' : String(imp.mapping[f]);
    const idx = sheet?.mapping?.[f];
    return idx === undefined ? '' : headerAt(idx) ?? '';
  };
  const [draft, setDraft] = useState({});
  const [layout, setLayout] = useState(imp.layout ?? 'auto');
  const value = (f) => (Object.prototype.hasOwnProperty.call(draft, f) ? draft[f] : current(f));
  const reread = () => {
    const mapping = {};
    for (const f of BASE_PLAN_FIELDS) {
      const v = value(f);
      if (v === '__none') mapping[f] = null;
      else if (v) mapping[f] = v;
    }
    actions.rereadBaseImport({ mapping, layout });
    setDraft({});
  };
  return (
    <details class="panel panel--muted" open={open}>
      <summary><strong>열 맞춤 확인·바꾸기</strong></summary>
      <div class="stack">
        <p class="small muted">프로그램이 머리글을 보고 맞춘 결과입니다. 틀렸으면 고른 뒤 [이 맞춤으로 다시 읽기]를 눌러 주세요. '반'처럼 현재 반인지 배정 반인지 알 수 없는 열은 짐작하지 않습니다.</p>
        <div class="row">
          <span class="strong">파일 양식</span>
          <div class="seg" role="group" aria-label="파일 양식">
            {[['auto', '자동으로 알아내기'], ['single', '한 시트'], ['perSheet', '반별 시트']].map(([k, t]) => (
              <button type="button" class="seg-btn" key={k} aria-pressed={layout === k} onClick={() => setLayout(k)}>{t}</button>
            ))}
          </div>
        </div>
        <div class="grid-auto">
          {BASE_PLAN_FIELDS.map((f) => (
            <div class="field" key={f}>
              <label for={`bp-map-${f}`}>{BASE_PLAN_FIELD_LABELS[f]}{f === 'name' ? ' (꼭 필요)' : ''}</label>
              <select id={`bp-map-${f}`} class="select" value={value(f)} onChange={(e) => setDraft({ ...draft, [f]: e.currentTarget.value })}>
                <option value="">(자동)</option>
                <option value="__none">(이 항목은 쓰지 않음)</option>
                {headers.map((h) => <option key={h} value={h}>{h}</option>)}
              </select>
            </div>
          ))}
        </div>
        <div class="row"><button type="button" class="btn btn--primary" onClick={reread}>이 맞춤으로 다시 읽기</button></div>
      </div>
    </details>
  );
}

/** 시트 이름 목록 → "'1반', '2반'" */
const sheetList = (names) => names.map((n) => `'${n}'`).join(', ');

/**
 * [F3] 교사가 골라야 읽을 수 있는 문제(새 문제 코드)와 고를 단추. 프로그램은 어느 쪽도 대신 고르지 않는다.
 * 고른 값은 baseImport 에 기억하고 같은 파일을 다시 읽는다(파일을 다시 고르지 않아도 된다).
 */
function TeacherChoices({ imp, issues }) {
  const all = [...(imp.parsed.issues ?? []), ...(issues ?? [])];
  const of = (code) => {
    const seen = new Set();
    return all.filter((i) => i.code === code).filter((i) => { const k = `${i.ref?.sheet ?? ''}|${i.ref?.row ?? ''}|${i.message ?? ''}`; if (seen.has(k)) return false; seen.add(k); return true; });
  };
  const titleMismatch = of('SHEET_TITLE_CLASS_MISMATCH');
  const unreadable = of('SHEET_HEADER_UNREADABLE');
  const dupColumn = of('TARGET_CLASS_COLUMN_DUPLICATE');
  const idSeat = of('ID_SEAT_MISMATCH');
  const skipped = imp.skipSheets ?? [];
  const from = imp.classLabelFrom ?? null;
  if (!titleMismatch.length && !unreadable.length && !dupColumn.length && !idSeat.length && !skipped.length && !from) return null;
  const skip = (sheet) => actions.rereadBaseImport({ skipSheets: [...new Set([...skipped, sheet])] });
  return (
    <div class="stack">
      {titleMismatch.length ? (
        <div class="banner banner--warn" role="group" aria-label="반 이름을 어디에서 읽을지 고르기">
          <p class="banner-title">시트 이름과 표 위 제목의 반 이름이 서로 다릅니다. 어느 쪽을 따를지 골라 주세요.</p>
          <ul>
            {titleMismatch.slice(0, 8).map((i, k) => (
              <li key={k}>'{i.ref?.sheet ?? i.sheetLabel}' 시트: 시트 이름은 '{i.sheetLabel}', 표 위 제목{i.ref?.row ? `(${i.ref.row}행)` : ''}은 '{i.titleLabel}'</li>
            ))}
            {titleMismatch.length > 8 ? <li class="muted">그 밖에 {titleMismatch.length - 8}개 시트가 더 있습니다.</li> : null}
          </ul>
          <p class="small">고른 쪽을 모든 시트에 똑같이 씁니다. 어느 쪽도 맞지 않으면 파일을 고친 뒤 다시 읽어 주세요.</p>
          <div class="row">
            <button type="button" class="btn" onClick={() => actions.rereadBaseImport({ classLabelFrom: 'sheet' })}>시트 이름을 따르기</button>
            <button type="button" class="btn" onClick={() => actions.rereadBaseImport({ classLabelFrom: 'title' })}>표 제목을 따르기</button>
          </div>
        </div>
      ) : null}
      {from ? (
        <p class="row small">
          <span><strong>반 이름:</strong> {from === 'sheet' ? '시트 이름을 따르기로 했습니다.' : '표 위 제목을 따르기로 했습니다.'}</span>
          <button type="button" class="btn btn--ghost" onClick={() => actions.rereadBaseImport({ classLabelFrom: null })}>다시 고르기</button>
        </p>
      ) : null}
      {unreadable.length ? (
        <div class="banner banner--warn" role="group" aria-label="읽지 못한 시트">
          <p class="banner-title">반 이름과 학생 줄이 있는데 머리글을 읽지 못한 시트가 있습니다.</p>
          <p class="small">머리글(이름·성별 같은 열 제목)을 고친 뒤 다시 읽거나, 이 반이 기초 배정안에 없어도 되면 그 시트를 빼고 읽어 주세요.</p>
          <ul class="stack" style={{ listStyle: 'none', padding: 0, gap: '6px' }}>
            {unreadable.map((i, k) => (
              <li key={k} class="dev-line">
                <span>'{i.ref?.sheet ?? '이름 없는'}' 시트</span>
                {i.ref?.sheet ? <button type="button" class="btn" onClick={() => skip(i.ref.sheet)}>이 시트 빼고 읽기</button> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {skipped.length ? (
        <p class="row small">
          <span class="badge badge--warn">빼고 읽음</span>
          <span>{sheetList(skipped)} 시트는 선생님이 빼기로 해 읽지 않았습니다. 이 시트의 학생은 기초 배정안에 들어가지 않습니다.</span>
          <button type="button" class="btn btn--ghost" onClick={() => actions.rereadBaseImport({ skipSheets: [] })}>뺀 시트 다시 넣기</button>
        </p>
      ) : null}
      {dupColumn.length ? (
        <div class="banner banner--warn" role="status">
          <p class="banner-title">기초 배정 반으로 볼 수 있는 열이 여럿이고 값이 서로 다릅니다{dupColumn[0].headers?.length ? `(${dupColumn[0].headers.map((h) => `'${h}'`).join(', ')})` : ''}.</p>
          <p class="small">아래 '열 맞춤 확인·바꾸기'에서 '{BASE_PLAN_FIELD_LABELS.targetClass}' 칸에 쓸 열을 골라 [이 맞춤으로 다시 읽기]를 눌러 주세요.</p>
        </div>
      ) : null}
      {idSeat.length ? (
        <div class="banner banner--error" role="status">
          <p class="banner-title">학번과 반·번호가 서로 다른 학생을 가리키는 줄이 {idSeat.length}건 있습니다.</p>
          <p class="small">어느 쪽이 맞는지 프로그램이 정할 수 없습니다. 아래 문제 목록의 시트·줄 위치를 보고 파일이나 명단을 고친 뒤 다시 읽어 주세요.</p>
        </div>
      ) : null}
    </div>
  );
}

const MEASURE_LABEL = { rank: '석차', score: '성적', none: '쓰지 않음' };

/**
 * [F4] 반 평균을 석차로 볼지 성적으로 볼지 교사가 고른다. 두 열이 다 있으면 고르기 전에는 반영할 수 없다.
 * 한 열만 있어도 '쓰지 않음'으로 바꿀 수 있다. 프로그램이 대신 고르지 않는다.
 */
function MeasureChoice({ imp, locked }) {
  const m = imp.parsed.measures ?? {};
  if (!m.rankColumn && !m.scoreColumn) return null;
  const chosen = imp.measure ?? null;
  const pick = (measure) => actions.rereadBaseImport({ measure });
  // 한 열만 있으면 고르지 않아도 그 열을 쓴다(눌린 단추로 보여 준다)
  const effective = imp.needMeasureChoice ? null : chosen ?? (m.rankColumn ? 'rank' : 'score');
  const options = [...(m.rankColumn ? ['rank'] : []), ...(m.scoreColumn ? ['score'] : []), 'none'];
  const buttons = (
    <div class="seg" role="group" aria-label="반 평균에 쓸 값">
      {options.map((k) => (
        <button type="button" class="seg-btn" key={k} aria-pressed={effective === k} disabled={locked} onClick={() => pick(k)}>
          {k === 'none' ? '쓰지 않음' : `${MEASURE_LABEL[k]}로`}
        </button>
      ))}
    </div>
  );
  if (imp.needMeasureChoice) {
    return (
      <div class="banner banner--warn" role="group" aria-label="반 평균에 쓸 값 고르기" data-testid="measure-choice">
        <p class="banner-title">이 파일에는 석차 열과 성적 열이 둘 다 있습니다. 반 평균을 무엇으로 맞출지 골라 주세요.</p>
        <p class="small">고르기 전에는 반영할 수 없습니다. 반 평균을 맞추지 않으려면 '쓰지 않음'을 골라 주세요.</p>
        {buttons}
      </div>
    );
  }
  return (
    <div class="row small" data-testid="measure-choice">
      <span class="strong">반 평균에 쓸 값</span>
      {buttons}
      {chosen ? null : <span class="muted">{m.rankColumn ? '석차' : '성적'} 열을 읽었습니다. 반 평균을 맞추지 않으려면 '쓰지 않음'을 골라 주세요.</span>}
    </div>
  );
}

function ParsedSummary({ imp }) {
  const { parsed } = imp;
  const active = parsed.rows.filter((r) => !r.excluded);
  const per = parsed.targetClasses.map((t) => {
    const list = active.filter((r) => r.targetKey === t.key);
    return { label: t.label, n: list.length, m: list.filter((r) => r.gender === 'M').length, f: list.filter((r) => r.gender === 'F').length };
  });
  const measure = imp.kind === 'start'
    ? (imp.build?.project?.academicSettings?.enabled ? (imp.build.project.academicSettings.direction === 'lower_better' ? '석차' : '성적') : null)
    : (imp.match?.academicSettings ? (imp.match.academicSettings.direction === 'lower_better' ? '석차' : '성적') : null);
  const m = parsed.measures ?? {};
  const measureText = imp.needMeasureChoice
    ? '석차와 성적 열이 둘 다 있어 아직 읽지 않았습니다. 위에서 무엇을 쓸지 골라 주세요.'
    : imp.measure === 'none'
      ? "선생님이 '쓰지 않음'을 골라 석차·성적을 읽지 않았습니다. 반 평균 기준 없이 보정합니다."
      : measure
    ? `${measure}${measure === '석차' ? '를' : '을'} 읽었습니다(${measure === '석차' ? m.rank : m.score}명${(measure === '석차' ? m.rank : m.score) < active.length ? `, 빈 칸 ${active.length - (measure === '석차' ? m.rank : m.score)}명은 '없음'으로 둡니다` : ''}).`
    : (m.rankColumn || m.scoreColumn) ? '석차·성적 열이 있지만 이번에는 읽지 않았습니다.' : '석차·성적 열이 없습니다. 반 평균 기준 없이 보정합니다.';
  return (
    <div class="stack">
      <p>
        <strong>{LAYOUT_TEXT[parsed.layout] ?? '양식을 정하지 못함'}</strong>
        {parsed.rows.length ? ` · 학생 ${active.length}명(남 ${parsed.summary.male ?? 0}명, 여 ${parsed.summary.female ?? 0}명)${parsed.summary.excluded ? `, 제외 ${parsed.summary.excluded}명` : ''} · 새 학급 ${per.length}개 반` : ''}
      </p>
      {parsed.rows.length ? <p class="small">{measureText}</p> : null}
      {per.length ? (
        <div class="table-wrap">
          <table class="table">
            <caption class="sr-only">기초 배정 반별 인원과 남녀 수</caption>
            <thead><tr><th scope="col">기초 배정 반</th><th scope="col" class="num">인원</th><th scope="col" class="num">남</th><th scope="col" class="num">여</th></tr></thead>
            <tbody>{per.map((c) => <tr key={c.label}><th scope="row">{c.label}</th><td class="num">{c.n}명</td><td class="num">{c.m}</td><td class="num">{c.f}</td></tr>)}</tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

/**
 * @param {object} p
 * @param {object} p.state
 * @param {string} [p.tour] data-tour 값(S1: 's1-import-baseplan')
 * @param {Function} [p.names] studentId → 이름(문제 목록용)
 */
export function BasePlanImport({ state, tour, names = null, idPrefix = 'bp', locked = false }) {
  const [paste, setPaste] = useState('');
  const [asking, setAsking] = useState(false);
  const imp = state.baseImport;
  const hasBase = !!state.project?.baseAssignment;
  const kindNow = state.project ? 'attach' : 'start';
  const result = imp && imp.kind === kindNow ? imp : null;
  const issues = result ? (result.kind === 'start' ? result.build?.issues : result.match?.issues) ?? result.parsed.issues : [];
  const ok = result ? (result.kind === 'start' ? !!result.build?.ok : !!result.match?.ok) : false;
  // [F4] 석차·성적을 고르기 전이거나 계산하는 동안에는 반영할 수 없다
  const canApply = ok && !result?.needMeasureChoice && !locked;
  const needMapping = !!result && result.parsed.issues.some((i) => /^(MAPPING_|LAYOUT_|TARGET_CLASS_COLUMN|CURRENT_CLASS_COLUMN|MEASURE_COLUMN)/.test(i.code));
  const onFile = async (files) => { await actions.importBasePlanInput(await readFileBytes(files[0]), { fileName: files[0].name }); };
  const CHOICE = /^(SHEET_TITLE_CLASS_MISMATCH|SHEET_HEADER_UNREADABLE|TARGET_CLASS_COLUMN_DUPLICATE)$/;
  const errors = (issues ?? []).filter((i) => i.severity === 'error');
  const onlyChoices = !ok && errors.length > 0 && errors.every((i) => CHOICE.test(i.code));
  const apply = () => { setAsking(false); actions.applyBasePlan(); };
  const label = result?.kind === 'start' ? '이 내용으로 시작' : hasBase ? '이 파일로 기초 배정안 바꾸기' : '이 기초 배정안 결합하기';
  const planCount = state.planOrder.length;

  return (
    <div class="stack" data-tour={tour}>
      <div class="row">
        <FileButton label="기초 반편성 파일 고르기" accept={TABLE_ACCEPT} onFiles={onFile} primary={!result} disabled={locked} />
        <button type="button" class="btn btn--ghost" title="머리글과 예시 줄이 들어 있는 엑셀 파일을 내려받습니다. 예시 줄은 지우고 쓰세요. 학교에서 쓰던 파일도 열 이름이 비슷하면 그대로 읽습니다." onClick={() => actions.downloadTemplate('basePlan')}>기초 반편성 양식 내려받기</button>
        <span class="muted">{result?.fileName ?? ''}</span>
      </div>
      <div class="field">
        <label for={`${idPrefix}-paste`}>또는 엑셀에서 복사해 붙여 넣기</label>
        <textarea id={`${idPrefix}-paste`} class="textarea" value={paste} onInput={(e) => setPaste(e.currentTarget.value)} placeholder={'반\t번호\t이름\t성별\t석차\t배정 반\n1\t1\t…'} />
      </div>
      <div class="row">
        <button type="button" class="btn" disabled={!paste.trim() || locked} onClick={() => actions.importBasePlanInput(paste, { fileName: '붙여 넣은 기초 반편성' })}>붙여 넣은 내용 읽기</button>
      </div>
      {locked ? <p class="small muted" role="note">{RUNNING_LOCK_TEXT}</p> : null}

      {result ? (
        <div class="subblock" aria-live="polite">
          <h3>읽은 결과</h3>
          {ok
            ? <Banner kind="ok"><p>{result.kind === 'start' ? '이 파일로 명단·현재 반·석차(성적)·새 학급·기초 배정안을 한 번에 만듭니다.' : `명단의 학생 모두를 찾아 연결했습니다(학번 ${result.match.matchedBy.studentNo}명, 반·번호 ${result.match.matchedBy.seat}명, 이름 ${result.match.matchedBy.name}명). 명단과 받은 제출은 그대로 둡니다.`}</p></Banner>
            : onlyChoices
              ? <Banner kind="warn"><p>선생님이 골라 주셔야 이 파일을 읽을 수 있습니다. 아래에서 골라 주세요. 프로그램이 대신 고르지 않습니다.</p></Banner>
              : <Banner kind="error"><p>이 파일은 그대로 쓸 수 없습니다. 아래 문제를 파일에서 고친 뒤 다시 읽어 주세요. 프로그램이 대신 고치거나 일부만 반영하지 않습니다.</p></Banner>}
          <TeacherChoices imp={result} issues={issues} />
          <MeasureChoice imp={result} locked={locked} />
          <ParsedSummary imp={result} />
          <BaseIssueList issues={issues} names={names} />
          {result.parsed.sheets.length || needMapping ? <MappingTable key={`${result.fileName}:${JSON.stringify(result.mapping ?? {})}:${result.layout}:${result.classLabelFrom ?? ''}:${(result.skipSheets ?? []).join('|')}:${result.measure ?? ''}`} imp={result} open={needMapping} /> : null}
          <div class="row">
            <button type="button" class="btn btn--primary" disabled={!canApply} onClick={() => (hasBase ? setAsking(true) : apply())}>{label}</button>
            <button type="button" class="btn btn--ghost" onClick={actions.clearBaseImport}>읽은 결과 지우기</button>
          </div>
        </div>
      ) : null}
      {asking ? (
        <ConfirmModal title="기초 배정안을 이 파일로 바꿀까요?" confirmLabel="기초 배정안 바꾸기" danger onConfirm={apply} onCancel={() => setAsking(false)}>
          <p>지금 기초 배정안(원본)이 이 파일 내용으로 바뀝니다. 명단과 받은 제출은 그대로입니다.</p>
          {planCount ? <p>이미 만든 안 {planCount}개는 다시 보정해야 합니다(새 학급 구성이 다르면 열어 볼 수 없게 됩니다).</p> : null}
        </ConfirmModal>
      ) : null}
    </div>
  );
}
