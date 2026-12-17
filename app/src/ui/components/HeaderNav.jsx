// HeaderNav.jsx — 머리 줄: 역할 표시, 단계 이동, 설명·가이드, 작업 파일 저장/불러오기, 개인정보 안내
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { actions, selectors, readFileBytes } from '../state/appStore.mjs';
import { FileButton, SecretField, Icon, SyncCloudBadge } from './common.jsx';
import { useLiveShare } from '../state/useLiveShare.mjs';

const ROLE_LABEL = { coordinator: '반편성 담당자', homeroom: '담임 선생님' };
const COORDINATOR_STEPS = [
  ['S1', '① 준비'], ['S3', '② 수합·자동 편성'], ['S4', '③ 결과 보기'], ['S5', '④ 직접 고치기'], ['S6', '⑤ 현황판'], ['S9', '⑥ 최종 확정'],
];

function WorkspacePanel({ state, onClose }) {
  const [saveKey, setSaveKey] = useState('');
  const [loadKey, setLoadKey] = useState('');
  const [file, setFile] = useState(null);
  const canSave = !!state.collector && saveKey.length >= 8;
  return (
    <div class="header-pop panel" role="dialog" aria-label="작업 파일 저장과 불러오기">
      <div class="row">
        <h2>작업 파일</h2>
        <button type="button" class="btn btn--ghost row-end" onClick={onClose}>닫기</button>
      </div>
      <p class="small muted">작업 파일은 비밀번호로 잠근 파일입니다. 이 PC에만 내려받고, 서버로 보내지 않습니다. 반별 비밀번호는 파일에 들어가지 않습니다.</p>
      <div class="stack">
        <h3>저장하기</h3>
        {state.collector
          ? <>
            <SecretField label="작업 파일 비밀번호(8자 이상)" value={saveKey} onInput={setSaveKey} hint="잊어버리면 파일을 열 수 없습니다." />
            <button type="button" class="btn btn--primary" disabled={!canSave} onClick={async () => { const r = await actions.saveWorkspace(saveKey); if (r.ok) { setSaveKey(''); onClose(); } }}>작업 파일 내려받기</button>
          </>
          : <p class="muted">아직 저장할 작업이 없습니다. 명단을 불러온 뒤부터 저장할 수 있습니다.</p>}
      </div>
      <div class="subblock">
        <h3>불러오기</h3>
        <div class="row">
          <FileButton label="작업 파일 고르기" accept=".classpack" onFiles={(files) => setFile(files[0])} />
          <span class="muted">{file ? file.name : '고른 파일 없음'}</span>
        </div>
        <SecretField label="작업 파일 비밀번호" value={loadKey} onInput={setLoadKey} minLength={1} />
        <button
          type="button" class="btn" disabled={!file || !loadKey}
          onClick={async () => { const r = await actions.loadWorkspace(await readFileBytes(file), loadKey); if (r.ok) { setLoadKey(''); setFile(null); onClose(); } }}
        >불러오기(지금 화면의 작업을 바꿉니다)</button>
      </div>
    </div>
  );
}

export function HeaderNav({ state }) {
  const [wsOpen, setWsOpen] = useState(false);
  const { role, screen } = state;
  const share = useLiveShare();
  const steps = useRef(null);
  useLayoutEffect(() => {
    const bar = steps.current;
    const item = bar?.querySelector('[aria-current="step"]');
    if (!item) return;
    const center = () => {
      const rect = item.getBoundingClientRect();
      bar.scrollLeft += rect.left + rect.width / 2 - bar.getBoundingClientRect().left - bar.clientWidth / 2;
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [screen, role]);
  const stage = COORDINATOR_STEPS.findIndex(([code]) => code === screen);
  const hasPlan = !!state.activePlanId;
  const enabled = { S1: true, S3: !!state.collector, S4: hasPlan, S5: hasPlan, S6: hasPlan, S9: hasPlan };
  const inTutorial = !!state.tutorial?.active;
  const freeExplore = inTutorial && state.tutorial?.view === 'free';
  return (
    <header class="app-header">
      <button type="button" class="brand" onClick={() => actions.goHome()} title="처음 화면(역할 고르기)으로">반편성</button>
      {role ? (
        <button
          type="button" class="btn btn--ghost home-btn" data-tour="btn-go-home"
          title="역할을 다시 고르는 처음 화면으로 갑니다. 입력한 내용은 지워지지 않습니다."
          onClick={() => actions.goHome()}
        >← 처음 화면</button>
      ) : null}
      {role ? <span class="role-tag">{ROLE_LABEL[role] ?? role}</span> : null}
      {role === 'coordinator' ? (
        <nav ref={steps} aria-label="담당자 작업 단계">
          <ol class="steps">
            {COORDINATOR_STEPS.map(([code, fullLabel], i) => {
              // [G2A] 보정 방식에서는 둘째 단계 이름만 '수합·자동 보정'(전체 자동은 지금과 같음)
              const label = code === 'S3' && selectors.mode(state) === 'repair' ? '② 수합·자동 보정' : fullLabel;
              return (
              <li key={code} class={i < stage ? 'is-complete' : i === stage ? 'is-here' : ''}>
                <button
                  type="button" class="step" aria-current={screen === code ? 'step' : undefined} disabled={!enabled[code]}
                  title={enabled[code] ? undefined : (code === 'S3' ? '명단과 설정을 먼저 마쳐 주세요' : '자동 편성으로 안을 먼저 만들어 주세요')}
                  onClick={() => actions.go(code)}
                >{label}{i < stage && <Icon name="check" size={14} />}</button>
              </li>
              );
            })}
          </ol>
        </nav>
      ) : null}
      <div class="header-tools">
        <span class="privacy-badge" title="학생 자료는 이 브라우저 창의 메모리에서 처리합니다. 담당 선생님이 실시간 현황판 공유를 켰을 때만, 현황판 자료가 암호를 걸어 선생님 구글 계정의 저장소로 올라갑니다." tabIndex={0}><svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2 3 6v6q0 6 9 10 9-4 9-10V6zM8 12l3 3 5-6" /></svg><span>학생 자료는 이 PC에서 처리 · 현황판 공유 때만 올라감</span></span>
        {share.on && role === 'coordinator' ? (
          <button type="button" class="btn btn--ghost" title="지금 편성안이 담임 화면에 올라가고 있습니다. 누르면 현황판 화면으로 갑니다." onClick={() => actions.go('S6')}>
            <SyncCloudBadge status={share.sending ? 'syncing' : share.error ? 'offline' : !hasPlan ? 'idle' : share.lastAt ? 'synced' : 'syncing'} label="현황판 공유 중" />
          </button>
        ) : null}
        {role === 'coordinator' ? (
          <button
            type="button" class="btn workspace-btn" aria-expanded={inTutorial ? undefined : wsOpen}
            title={inTutorial ? '연습 중에는 작업 파일을 쓰지 않습니다' : undefined}
            onClick={() => (inTutorial ? actions.say('warn', '연습 중에는 작업 파일을 저장하거나 불러오지 않습니다. 연습 자료가 선생님 작업 파일과 섞이지 않게 하려는 것입니다. 연습을 끝내면 다시 쓸 수 있습니다.') : setWsOpen(!wsOpen))}
          ><span>작업 파일 <span class="nowrap">저장·불러오기</span></span></button>
        ) : null}
        <button type="button" class="btn" data-tour="btn-open-help" aria-pressed={state.helpOpen} onClick={() => actions.requestTour('help')}>? 설명 보기</button>
        <button type="button" class="btn" data-tour="btn-open-tutorial" disabled={!!state.busy && !inTutorial} title={state.busy && !inTutorial ? '진행 중인 작업이 끝나면 가이드를 열 수 있습니다' : freeExplore ? '지금 연습 자료 그대로 가이드를 다시 따라갑니다' : undefined} onClick={() => actions.requestTour('tutorial')}>▶ 가이드</button>
      </div>
      {wsOpen && role === 'coordinator' && !inTutorial ? <WorkspacePanel state={state} onClose={() => setWsOpen(false)} /> : null}
    </header>
  );
}
