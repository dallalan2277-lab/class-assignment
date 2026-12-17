// ModeChooser.jsx — [G2A] 편성 방식 고르기(S1 맨 위). 두 방식 문구는 설계 그대로 쓴다.
//   - 프로젝트가 없으면 고른 방식을 기억해 두고, 명단·기초 배정 파일로 프로젝트를 만들 때 넣는다.
//   - 편성안이 없으면 바꿀 수 있고(바꾸면 어떻게 되는지 한 줄 안내), 편성안이 있으면 바꾸지 못한다(이유 안내).
import { useState } from 'preact/hooks';
import { actions, selectors } from '../state/appStore.mjs';
import { ConfirmModal, Icon } from './common.jsx';
import { MODE_LOCKED_TEXT, RUNNING_LOCK_TEXT } from '../state/teacherText.mjs';

export const MODE_TEXT = Object.freeze({
  repair: { name: '기존 반편성안 보정', tag: '추천', desc: '평가 담당자가 작성한 반편성 엑셀을 바탕으로 문제 조합을 해결하고 기존 배정을 최대한 유지합니다.' },
  full: { name: '전체 자동 반편성', tag: null, desc: '학생 명단과 성적, 담임교사 입력 정보를 바탕으로 새로운 반편성안을 자동으로 생성합니다.' },
});

export function ModeChooser({ state }) {
  const mode = selectors.mode(state);
  const locked = state.planOrder.length > 0;
  // [F4] 계산하는 동안에는 방식을 바꾸지 못한다(끝나거나 취소한 뒤에)
  const running = state.run.status === 'running';
  const [asking, setAsking] = useState(null);
  const pick = (m) => {
    if (m === mode || locked || running) return;
    if (m === 'full' && state.project?.baseAssignment) { setAsking(m); return; }
    actions.chooseMode(m);
  };
  const note = locked
    ? MODE_LOCKED_TEXT
    : running
      ? RUNNING_LOCK_TEXT
      : state.project
        ? (mode === 'repair'
          ? '편성안을 만들기 전까지는 바꿀 수 있습니다. 전체 자동으로 바꾸면 가져온 기초 배정안은 쓰지 않고 지웁니다(명단·제출은 그대로).'
          : '편성안을 만들기 전까지는 바꿀 수 있습니다. 보정 방식으로 바꾸면 기초 반편성 엑셀을 결합해야 자동 보정을 할 수 있습니다(명단·제출은 그대로).')
        : '고른 방식에 맞춰 아래 준비 순서가 바뀝니다. 편성안을 만들기 전까지는 바꿀 수 있습니다.';
  return (
    <section class="section" aria-labelledby="s1-mode" data-tour="s1-mode-chooser">
      <div class="section-head">
        <h2 id="s1-mode">편성 방식</h2>
      </div>
      <div class="role-grid" role="group" aria-label="편성 방식 고르기">
        {['repair', 'full'].map((m) => {
          const t = MODE_TEXT[m];
          const on = mode === m;
          return (
            <button
              type="button" key={m} class="role-card mode-card" aria-pressed={on} data-tour={`s1-mode-${m}`}
              disabled={(locked || running) && !on} onClick={() => pick(m)}
            >
              <span class="row mode-card-head">
                <span class="mode-radio" aria-hidden="true">{on && <Icon name="check" size={16} />}</span>
                <strong>{t.name}{t.tag ? <> <span class="badge badge--ok">({t.tag})</span></> : ''}</strong>
                {on ? <span class="badge badge--info">고름</span> : null}
              </span>
              <span>{t.desc}</span>
            </button>
          );
        })}
      </div>
      <p class="small muted">{note}</p>
      {asking ? (
        <ConfirmModal title="전체 자동 반편성으로 바꿀까요?" confirmLabel="전체 자동으로 바꾸기" danger onConfirm={() => { setAsking(null); actions.chooseMode('full'); }} onCancel={() => setAsking(null)}>
          <p>가져온 기초 배정안을 지웁니다. 명단과 받은 제출은 그대로 남습니다.</p>
          <p>다시 보정 방식으로 바꾸려면 기초 반편성 엑셀을 다시 가져와야 합니다.</p>
        </ConfirmModal>
      ) : null}
    </section>
  );
}
