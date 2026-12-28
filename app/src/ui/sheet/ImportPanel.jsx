// ImportPanel.jsx — 담당자의 "명단 가져오기" 판(입력 표 담당자 도구 아래로 펼쳐짐).
// 파일 고르기·끌어다 놓기 또는 엑셀에서 복사해 붙여 넣기 → 미리 보기(학생 수·반별 인원·기초 반 수·앞 5줄) + 오류·경고
// → 오류가 없을 때만 채우기. 파일은 서버로 보내지 않고 이 창에서만 읽는다.
// 가져오기 모듈(importSheet)·엑셀 도구(xlsx)는 쓸 때 import() 로 불러온다.
import { useEffect, useRef, useState } from 'preact/hooks';
import { friendlyError } from '../../collab/backend.mjs';
import { MARKS, RELATION_LABELS, RELATION_TYPES } from '../../collab/cells.mjs';
import { normalizeSheet } from '../../collab/toInstance.mjs';
import { Banner, ConfirmModal, Dropzone, FileButton } from '../components/common.jsx';
import { downloadBytes, loadXlsx, settingsPatch } from './shared.jsx';

const loadImporter = () => import('../../collab/importSheet.mjs');
const refText = (ref) => (ref ? [ref.sheet, ref.row ? `${ref.row}번째 줄` : ''].filter(Boolean).join(' ') : '');
const ISSUES_SHOWN = 12;
const KIND_TEXT = { roster: '학생 명단', basePlan: '기초 배정안(새 반이 정해진 명단)' };

export function ImportPanel({ backend, students, settings, rawSettings, onClose }) {
  const [parsed, setParsed] = useState(null); // parseForSheet 결과 + source
  const [paste, setPaste] = useState('');
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [linkIssues, setLinkIssues] = useState(null);
  const existing = normalizeSheet(students).rows;
  const ref = useRef(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest' }); }, []);

  const read = async (input, source) => {
    setReading(true); setErr(''); setDone(''); setParsed(null); setLinkIssues(null);
    try {
      const { parseForSheet } = await loadImporter();
      const XLSX = typeof input === 'string' ? null : await loadXlsx();
      const r = await parseForSheet(input, { XLSX, fileName: typeof input === 'string' ? '붙여 넣은 글' : source });
      setParsed({ ...r, source });
    } catch { setErr('파일을 읽지 못했습니다. 엑셀(.xlsx)이나 CSV 파일인지 확인해 주세요.'); } finally { setReading(false); }
  };
  const onFiles = async (files) => {
    const f = files[0];
    if (!f) return;
    read(new Uint8Array(await f.arrayBuffer()), f.name);
  };
  const template = async (kind) => {
    setErr('');
    try {
      const [{ templateFor }, XLSX] = await Promise.all([loadImporter(), loadXlsx()]);
      const t = templateFor(kind, { XLSX });
      if (!t.ok) { setErr(t.message); return; }
      downloadBytes(t.bytes, t.fileName, t.mimeType);
    } catch { setErr('빈 양식을 만들지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); }
  };

  /** 기초 배정안이면 편성 설정을 보정 방식·기초 반 수·성적 종류로 맞춘다. 명단이면 성적 종류만. */
  const syncSettings = async (p) => {
    const patch = {};
    if (p.kind === 'basePlan') {
      const maxBase = Math.max(0, ...p.rows.map((r) => r.baseClass ?? 0));
      patch.mode = 'repair';
      patch.classCount = Math.max(p.classCount ?? 0, maxBase); // 반 번호가 띄엄띄엄이면 가장 큰 번호까지
    }
    if (p.scoreKind) patch.scoreKind = p.scoreKind;
    if (Object.keys(patch).length) await backend.updateSettings(settingsPatch(rawSettings, settings, patch));
  };
  const fill = async (replace) => {
    setBusy(true); setErr(''); setConfirm(false);
    try {
      const { rows, relations } = parsed;
      const n = await backend.importStudents(rows, { replace, relations });
      await syncSettings(parsed);
      setDone(`학생 ${n}명${relations.length ? `과 관계 ${relations.length}건` : ''}을 표에 채웠습니다.${parsed.kind === 'basePlan' ? ' 편성 방식을 "기초 배정안 보정"으로 맞췄습니다.' : ''}`);
      setParsed(null); setPaste('');
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(false); }
  };
  const link = async () => {
    setBusy(true); setErr(''); setLinkIssues(null);
    try {
      const { matchBaseToStudents } = await loadImporter();
      const m = matchBaseToStudents(parsed, existing);
      if (!m.ok) { setLinkIssues(m.issues.filter((i) => i.severity === 'error')); return; }
      await backend.applyBaseRows(m.updates);
      await syncSettings(parsed);
      setDone(`지금 명단 ${m.updates.length}명에 기초 반을 연결했습니다. 새 반도 기초 반으로 맞췄습니다.`);
      setParsed(null); setPaste('');
    } catch (e) { setErr(friendlyError(e)); } finally { setBusy(false); }
  };

  const errors = parsed?.issues.filter((i) => i.severity === 'error') ?? [];
  const warns = ['warn', 'info'].flatMap((level) => parsed?.issues.filter((i) => i.severity === level) ?? []);
  const rels = parsed?.relations ?? [];
  const relCounts = RELATION_TYPES.map((t) => [RELATION_LABELS[t], rels.filter((r) => r.type === t).length]).filter(([, n]) => n);
  const markCounts = MARKS.map(({ key, label }) => [label, parsed?.rows.filter((r) => r[key]).length]).filter(([, n]) => n);
  const sum = parsed?.summary;
  const scoreHead = parsed?.scoreKind === 'rank' ? '석차' : '성적';

  return (
    <section class="sheet-import stack" aria-label="명단 가져오기" data-testid="import-panel" ref={ref}>
      <div class="row">
        <h2 class="sheet-sub-head">명단 가져오기</h2>
        <button type="button" class="btn btn--ghost row-end" onClick={onClose}>닫기</button>
      </div>
      <p class="small muted">나이스나 평가 담당 선생님께 받은 엑셀을 그대로 쓰면 됩니다. "반·번호·이름·성별" 열이 있으면 학생 명단, "새 반(배정 반)" 열까지 있으면 기초 배정안으로 읽습니다. "다문화·특수반·구여친/구남친·동명이인·고정 반" 열과, 떨어뜨릴 학생·같은 반이 될 학생을 "학생1·학생2…" 칸에 적은 시트도 함께 읽습니다. 파일은 이 창에서만 읽고 어디에도 올리지 않습니다.</p>
      <div class="sheet-import-src">
        <Dropzone onFiles={onFiles} disabled={reading || busy}>
          <strong>엑셀·CSV 파일을 여기에 끌어다 놓거나</strong>
          <FileButton label="파일 고르기" accept=".xlsx,.xls,.csv,.txt" onFiles={onFiles} disabled={reading || busy} />
        </Dropzone>
        <div class="field">
          <label for="import-paste">또는 엑셀에서 표를 복사해 붙여 넣기</label>
          <textarea id="import-paste" class="textarea" value={paste} rows={4} placeholder={'반\t번호\t이름\t성별\n1\t1\t김가상\t남'}
            onInput={(e) => setPaste(e.currentTarget.value)} />
          <div><button type="button" class="btn" disabled={!paste.trim() || reading || busy} onClick={() => read(paste, '붙여 넣은 글')}>붙여 넣은 표 읽기</button></div>
        </div>
      </div>
      <div class="row small">
        <span class="muted">빈 양식:</span>
        <button type="button" class="btn btn--ghost" onClick={() => template('roster')}>명단 양식 내려받기</button>
        <button type="button" class="btn btn--ghost" onClick={() => template('basePlan')}>기초 배정안 양식 내려받기</button>
      </div>
      {reading ? <p class="muted" role="status">읽는 중…</p> : null}
      {err ? <Banner kind="error">{err}</Banner> : null}
      {done ? <Banner kind="ok">{done}</Banner> : null}

      {parsed ? (
        <div class="sheet-import-preview stack" data-testid="import-preview" data-ok={parsed.ok ? 'true' : 'false'}>
          <h3>읽은 내용 미리 보기 <span class="muted small">({parsed.source})</span></h3>
          <p data-testid="import-summary">
            <strong>{KIND_TEXT[parsed.kind]}</strong> · 학생 {sum.students}명
            {sum.classes.length ? <> · 이전 반 {sum.classes.length}개({sum.classes.map((c) => `${c.prevClass}반 ${c.count}명`).join(', ')})</> : null}
            {parsed.kind === 'basePlan' && sum.baseClasses.length ? <> · 기초 반 {sum.baseClasses.length}개({sum.baseClasses.map((c) => `${c.baseClass}반 ${c.count}명`).join(', ')})</> : null}
            {parsed.scoreKind ? <> · {scoreHead} 열 있음</> : null}
            {markCounts.map(([label, n]) => <span key={label}> · {label} {n}명</span>)}
          </p>
          {rels.length ? (
            <p data-testid="import-relations"><strong>관계 {rels.length}건</strong> · {relCounts.map(([label, n]) => `${label} ${n}건`).join(', ')}</p>
          ) : null}
          {parsed.rows.length ? (
            <div class="table-wrap">
              <table class="table">
                <caption class="sr-only">앞 5줄</caption>
                <thead><tr><th scope="col">이전 반</th><th scope="col">번호</th><th scope="col">이름</th><th scope="col">성별</th>
                  {parsed.scoreKind ? <th scope="col" class="num">{scoreHead}</th> : null}
                  {parsed.kind === 'basePlan' ? <th scope="col" class="num">기초 반</th> : null}</tr></thead>
                <tbody>
                  {parsed.rows.slice(0, 5).map((r, i) => (
                    <tr key={i}><td class="num">{r.prevClass}</td><td class="num">{r.number}</td><td>{r.name}</td><td>{r.gender}</td>
                      {parsed.scoreKind ? <td class="num">{r.score ?? ''}</td> : null}
                      {parsed.kind === 'basePlan' ? <td class="num">{r.baseClass}</td> : null}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {errors.length ? (
            <Banner kind="error" title={`고쳐야 할 곳 ${errors.length}건 — 고친 파일을 다시 읽어 주세요`}>
              <ul data-testid="import-errors">{errors.slice(0, ISSUES_SHOWN).map((i, k) => <li key={k}>{i.message}{refText(i.ref) ? <span class="small"> ({refText(i.ref)})</span> : null}</li>)}</ul>
              {errors.length > ISSUES_SHOWN ? <p class="small">… {errors.length - ISSUES_SHOWN}건 더</p> : null}
            </Banner>
          ) : null}
          {warns.length ? (
            <Banner kind="warn" title="확인해 볼 것">
              <ul data-testid="import-warnings">{warns.slice(0, ISSUES_SHOWN).map((i, k) => <li key={k}>{i.message}{refText(i.ref) ? <span class="small"> ({refText(i.ref)})</span> : null}</li>)}</ul>
              {warns.length > ISSUES_SHOWN ? <p class="small">… {warns.length - ISSUES_SHOWN}건 더</p> : null}
            </Banner>
          ) : null}

          {existing.length === 0 ? (
            <div class="row">
              <button type="button" class="btn btn--primary" disabled={!parsed.ok || busy} onClick={() => fill(false)} data-testid="import-fill">이 명단으로 채우기</button>
              <button type="button" class="btn btn--ghost" onClick={() => setParsed(null)}>취소</button>
            </div>
          ) : (
            <div class="stack">
              <p>표에 이미 학생 {existing.length}명이 있습니다. 어떻게 할까요?</p>
              <div class="row">
                <button type="button" class="btn btn--danger" disabled={!parsed.ok || busy} onClick={() => setConfirm(true)} data-testid="import-replace">기존 명단을 지우고 새로 채우기</button>
                {parsed.kind === 'basePlan' ? (
                  <button type="button" class="btn btn--primary" disabled={!parsed.ok || busy} onClick={link} data-testid="import-link">지금 명단에 기초 반만 연결하기</button>
                ) : null}
                <button type="button" class="btn btn--ghost" onClick={() => setParsed(null)}>취소</button>
              </div>
              {parsed.kind === 'basePlan' ? <p class="small muted">"기초 반만 연결하기"는 담임 선생님들이 넣은 등급·관계·메모를 그대로 두고, 같은 이전 반·번호·이름을 찾아 기초 반과 새 반만 채웁니다{rels.length || markCounts.length ? '(파일의 관계와 표시는 넣지 않습니다)' : ''}.</p> : null}
            </div>
          )}
          {linkIssues ? (
            <Banner kind="error" title="지금 명단과 연결하지 못했습니다">
              <ul>{linkIssues.slice(0, 10).map((i, k) => <li key={k}>{i.message}</li>)}</ul>
            </Banner>
          ) : null}
        </div>
      ) : null}

      {confirm ? (
        <ConfirmModal title="기존 명단을 지우고 새로 채울까요?" danger confirmLabel="지우고 새로 채우기" onCancel={() => setConfirm(false)} onConfirm={() => fill(true)}>
          <p>표의 학생 {existing.length}명과 담임 선생님들이 넣은 <strong>등급·관계·메모가 모두 지워지고</strong>, 읽은 명단 {parsed?.summary.students}명{rels.length ? `과 관계 ${rels.length}건` : ''}으로 새로 채워집니다. 모든 선생님 화면이 바뀌고 되돌릴 수 없습니다.</p>
        </ConfirmModal>
      ) : null}
    </section>
  );
}
