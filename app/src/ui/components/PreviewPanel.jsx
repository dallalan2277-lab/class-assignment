// PreviewPanel.jsx — S5 고정 미리보기. 바꾸기 전에 독립 검증기로 먼저 계산해 보여 주고,
// 필수 조건에 하나라도 걸리면 [확정] 버튼을 끈다(교사 승인 없이 필수 조건을 풀지 않는다).
import { comparisonLine } from '../../core/editor/selection.mjs';
import { Icon, MiniGradeBar, fmtGrade, fmt1 } from './common.jsx';
import { warningText } from './MetricsTable.jsx';
import { academicMeanLabel, criteriaPreviewText, preferPreviewText, repairPreviewResolvedText } from '../state/teacherText.mjs';

const ROWS = [
  ['size', '인원'], ['M', '남'], ['F', '여'], ['pos', '양(+) 학생 수'], ['neg', '음(−) 학생 수'],
  ['P', '양의 합계'], ['N', '음의 강도 합계'], ['g3', '+3 학생'], ['g-3', '−3 학생'],
];
const valueOf = (m, key) => (key === 'g3' ? m.grade[3] ?? 0 : key === 'g-3' ? m.grade[-3] ?? 0 : m[key]);

function Change({ before, after, digits = 0 }) {
  const f = (v) => (digits ? fmt1(v) : v);
  if (before === after || (before == null && after == null)) return <span class="delta-same">{f(before)}</span>;
  return <span class="delta-chip"><span class="muted">{f(before)}</span> → <strong>{f(after)}</strong></span>;
}

/**
 * [F4] 미리보기 경고 문장. 쏠림 경고는 균형표와 같은 함수(warningText)로 쓴다 — 기대보다 적은 쪽은 '…명뿐입니다'.
 * preview.warnings 에는 수치가 없으므로 바꾼 뒤 지표(preview.report.warnings)에서 같은 경고의 수치를 찾아 붙인다.
 */
function previewWarningText(w, preview, className) {
  if (w.text) return w.text;
  const k = (x) => `${x.code}|${x.classId ?? ''}|${x.grade ?? ''}|${x.key ?? ''}`;
  const full = (preview.report?.warnings ?? []).find((x) => k(x) === k(w));
  if (full && Number.isFinite(full.count) && Number.isFinite(full.expected)) return warningText({ ...w, ...full }, className);
  if (w.code === 'EXTREME_CONCENTRATION') return `${className(w.classId)}의 ${fmtGrade(w.grade)} 학생 수가 고르게 나눈 것과 크게 달라집니다.`;
  if (w.code === 'POS_NEG_COUNT_IMBALANCE') return `${className(w.classId)}의 ${w.key === 'pos' ? '양(+)' : '음(−)'} 등급 학생 수가 다른 반과 크게 달라집니다.`;
  return '합계는 비슷해 보여도 학생 수 분포가 한쪽으로 쏠립니다.';
}

export function PreviewPanel({ ctx, selection, moveTarget, pv, className, studentName, onCommit, onCancel, onConfirmSwitch, onCancelSwitch, lockedReason = null, tour = 's5-preview-panel', unit = null, repair = null }) {
  const hasSel = !!selection?.sideA;
  const preview = pv?.preview ?? null;
  const isMove = pv?.op?.command === 'MOVE';
  const word = isMove ? '이동' : '교환';
  const classIds = preview ? Object.keys(preview.deltas) : [];
  const acad = !!preview?.report?.academic?.enabled;
  // [F6] 보정 방식(repair 가 넘어옴): 전체 자동용 균형 점수 대신 보정 기준·권장 조건·지도 부담으로 판정한다.
  const rp = preview ? repair : null;
  const verdict = !preview ? null : !rp ? preview.verdict : !preview.ok ? 'BLOCKED' : rp.check ? 'CHECK' : 'OK';
  const names = { cls: className, student: studentName };
  const wKey = (x) => `${x.code}|${x.classId ?? ''}|${x.grade ?? ''}|${x.key ?? ''}`;
  const burdenKeys = new Set((rp?.burden.created ?? []).map(wKey));
  // 보정 방식에서 판정에 쓰지 않는 그 밖의 쏠림 표시는 '참고'로만 보여 준다(균형표에는 그대로 뜨기 때문).
  const otherWarnings = rp ? preview.warnings.filter((w) => w.code !== 'BALANCE_WORSE' && !String(w.code).startsWith('PREFER_') && !burdenKeys.has(wKey(w))) : [];
  const resolvedLine = rp ? repairPreviewResolvedText(rp, word) : null;
  const line = ctx ? comparisonLine(selection, { assignment: ctx.plan.assignment, bundles: ctx.bundles, instance: ctx.instance }) : '';

  return (
    <aside class="panel preview" data-tour={tour} aria-label="바꾸기 전 미리보기" aria-live="polite">
      <h2>미리보기</h2>
      {lockedReason ? <div class="banner banner--neutral" role="status"><p>{lockedReason}</p></div> : null}

      {selection?.pendingSwitch ? (
        <div class="banner banner--warn" role="alertdialog" aria-label="선택을 바꿀까요?">
          <p>{selection.pendingSwitch.question}</p>
          <div class="row">
            <button type="button" class="btn btn--primary" onClick={onConfirmSwitch}>새로 고르기</button>
            <button type="button" class="btn" onClick={onCancelSwitch}>지금 선택 그대로</button>
          </div>
        </div>
      ) : null}
      {selection?.notice ? <div class="banner banner--info" role="status"><p>{selection.notice}</p></div> : null}

      {!hasSel ? (
        <div class="empty">
          <strong>아직 고른 학생이 없습니다.</strong>
          <span>왼쪽 보드에서 학생을 누르면, 반을 바꾸기 전에 결과를 먼저 여기에서 보여 줍니다.</span>
          <span>두 반에서 한 명씩(또는 같은 수만큼) 고르면 맞바꾸기, 한쪽만 고르고 다른 반 이름을 누르면 옮기기입니다. 🔗 표시가 있는 학생은 묶음이 함께 움직입니다.</span>
        </div>
      ) : (
        <div class="compare-line">
          <span class="small muted">지금 고른 학생</span>
          <span>{line}</span>
        </div>
      )}

      {hasSel && !pv ? <p class="muted">상대 반 학생을 고르거나, 옮길 반의 [여기로 옮기기]를 눌러 주세요.</p> : null}
      {pv && pv.built && !pv.built.ok ? <div class="banner banner--warn" role="status"><p>{pv.built.message}</p></div> : null}

      {preview ? (
        <>
          {verdict === 'OK' ? <p class="verdict verdict--ok"><Icon name="ok" size={24} />{word} 가능 ✔</p> : null}
          {verdict === 'WORSE' ? <p class="verdict verdict--worse"><Icon name="worse" size={24} />가능하지만 균형 악화 ⚠</p> : null}
          {verdict === 'CHECK' ? <p class="verdict verdict--worse"><Icon name="worse" size={24} />가능하지만 확인할 점이 있습니다 ⚠</p> : null}
          {verdict === 'BLOCKED' ? <p class="verdict verdict--blocked" role="alert"><Icon name="blocked" size={24} />{word} 불가 ✖</p> : null}

          {preview.blocking.length ? (
            <div class="stack">
              <p class="strong">필수 조건 {preview.blocking.length}건에 걸립니다. 모두 풀려야 적용할 수 있습니다.</p>
              <ul class="viol-list">
                {preview.blocking.map((b, i) => <li key={i}>{b.text}</li>)}
              </ul>
              {Object.keys(preview.blockingByStudent).length ? (
                <details>
                  <summary class="strong">학생별로 보기</summary>
                  <ul>
                    {Object.entries(preview.blockingByStudent).map(([id, texts]) => (
                      <li key={id}><strong>{studentName(id)}</strong>: {texts.length}건
                        <ul>{texts.map((t, i) => <li key={i}>{t}</li>)}</ul>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          ) : null}

          {rp && rp.check ? (
            <div class="banner banner--warn" role="status">
              <p class="banner-title">적용은 할 수 있지만 확인해 주세요</p>
              <ul>
                {rp.criteria.created.map((v, i) => <li key={`c${i}`}>{criteriaPreviewText(v, names, rp.unit)}</li>)}
                {rp.prefer.created.map((b, i) => <li key={`p${i}`}>권장 조건 충돌이 새로 생깁니다 — {preferPreviewText(b, names)}</li>)}
                {rp.burden.created.map((w, i) => <li key={`b${i}`}>지도 부담이 한 반에 몰립니다 — {warningText(w, className)}</li>)}
              </ul>
            </div>
          ) : null}
          {resolvedLine ? <p class="small" role="status">{resolvedLine}</p> : null}
          {otherWarnings.length ? (
            <div class="banner banner--neutral" role="status">
              <p class="banner-title">참고: 균형표에 새로 표시되는 쏠림</p>
              <ul>
                {otherWarnings.map((w, i) => <li key={i}>{previewWarningText(w, preview, className)}</li>)}
              </ul>
            </div>
          ) : null}

          {!rp && preview.warnings.length ? (
            <div class="banner banner--warn" role="status">
              <p class="banner-title">적용은 할 수 있지만 확인해 주세요</p>
              <ul>
                {preview.warnings.map((w, i) => <li key={i}>{previewWarningText(w, preview, className)}</li>)}
              </ul>
            </div>
          ) : null}

          <div class="table-wrap">
            <table class="table">
              <caption class="sr-only">두 반의 바꾸기 전과 후</caption>
              <thead>
                <tr><th scope="col">항목</th>{classIds.map((cid) => <th scope="col" class="num" key={cid}>{className(cid)}</th>)}</tr>
              </thead>
              <tbody>
                {ROWS.map(([key, label]) => (
                  <tr key={key}>
                    <th scope="row">{label}</th>
                    {classIds.map((cid) => {
                      const d = preview.deltas[cid];
                      return <td class="num" key={cid}><Change before={valueOf(d.before, key)} after={valueOf(d.after, key)} /></td>;
                    })}
                  </tr>
                ))}
                {acad ? (
                  <tr>
                    <th scope="row">{academicMeanLabel(unit)}</th>
                    {classIds.map((cid) => <td class="num" key={cid}><Change before={preview.deltas[cid].before.acadMean} after={preview.deltas[cid].after.acadMean} digits={1} /></td>)}
                  </tr>
                ) : null}
                <tr>
                  <th scope="row">등급 분포(전)</th>
                  {classIds.map((cid) => <td key={cid}><MiniGradeBar grade={preview.deltas[cid].before.grade} label={`${className(cid)} 바꾸기 전`} /></td>)}
                </tr>
                <tr>
                  <th scope="row">등급 분포(후)</th>
                  {classIds.map((cid) => <td key={cid}><MiniGradeBar grade={preview.deltas[cid].after.grade} label={`${className(cid)} 바꾼 뒤`} /></td>)}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {hasSel ? (
        <div class="row">
          <button type="button" class="btn btn--primary" disabled={!preview || !preview.ok || !!lockedReason} onClick={onCommit}>
            {preview && !preview.ok ? '필수 조건 때문에 적용할 수 없음' : `이대로 ${word} 확정`}
          </button>
          <button type="button" class="btn" onClick={onCancel}>선택 취소</button>
        </div>
      ) : null}
    </aside>
  );
}
