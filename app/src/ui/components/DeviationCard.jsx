// DeviationCard.jsx — "반 사이에 왜 차이가 남았는가"를 설명하는 카드(D-005). 담당자(호스트) 화면에서만 쓴다.
// 기본은 한 줄 요약으로 접혀 있고, 펼치면 까닭별로 묶어 보여 준다. 수식·가중치 숫자는 내지 않는다.
import { Icon } from './common.jsx';
import { useState } from 'preact/hooks';

const GROUPS = [
  { key: 'division', title: '① 나누어떨어지지 않아 피할 수 없는 차이' },
  { key: 'hard', title: '② 필수 조건을 지키느라 생긴 차이' },
  { key: 'tradeoff', title: '③ 다른 균형과 맞바꾼 차이' },
  { key: 'improvable', title: '더 고르게 바꿀 수 있는 차이' },
  { key: 'unverified', title: '까닭을 확인하지 못한 차이' },
];
const LINK_TEXT = '[미리보기에서 보기]';

export function DeviationCard({ card, onRequest, onPreview, tour = 's4-deviation-card', disabledReason = null }) {
  const [open, setOpen] = useState(false);
  const ready = card && card.kind === 'DeviationCard';
  const summary = !card ? '반 사이 차이의 까닭을 아직 계산하지 않았습니다.'
    : card.loading ? '반 사이 차이의 까닭을 계산하는 중입니다…'
      : card.failed ? '차이의 까닭을 계산하지 못했습니다.'
        : card.summary.total === 0 ? '반 사이에 설명할 만한 차이가 없습니다.' : card.summary.text;

  return (
    <section class="devcard" data-tour={tour} aria-label="반 사이 차이 설명">
      <button type="button" class="devcard-toggle" aria-expanded={open} onClick={() => { setOpen(!open); if (!card && !open) onRequest?.(); }}>
        <span><strong>남은 차이 설명</strong> · {summary}</span>
        <span class="dev-action nowrap" aria-hidden="true"><span>{open ? '접기' : '펼치기'}<span class="sr-only">{open ? ' ▲' : ' ▼'}</span></span><Icon name="down" /></span>
      </button>
      {open ? (
        <div class="devcard-body devcard-body--open">
          {!card ? <button type="button" class="btn" onClick={onRequest}>지금 계산하기</button> : null}
          {card?.loading ? <div class="progress" role="progressbar" aria-label="계산 중" /> : null}
          {card?.failed ? (
            <div class="banner banner--error" role="alert">
              <p>{card.message || '계산 중 오류가 났습니다.'}</p>
              <button type="button" class="btn" onClick={onRequest}>다시 계산하기</button>
            </div>
          ) : null}
          {ready && card.summary.total === 0 ? <p>모든 항목이 반마다 고르게 나뉘었습니다.</p> : null}
          {ready ? GROUPS.map((g) => {
            const lines = card.lines.filter((l) => l.category === g.key);
            if (!lines.length) return null;
            return (
              <div class="dev-group" key={g.key}>
                <h3>{g.title} <span class="muted small">{lines.length}건</span></h3>
                <ul>
                  {lines.map((l, i) => {
                    const rec = g.key === 'improvable' ? l.evidence?.improving?.[0] : null;
                    return (
                      <li class="dev-line" key={i}>
                        <span>{String(l.text).replace(LINK_TEXT, '').trim()}</span>
                        {rec && onPreview ? (
                          <button type="button" class="btn" disabled={!!disabledReason} title={disabledReason ?? undefined} onClick={() => onPreview(rec)}>미리보기에서 보기</button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          }) : null}
          {ready ? <p class="dev-foot">{card.footnote}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
