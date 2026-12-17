// LiveSharePanel — 담당자 화면(⑤ 현황판)의 본문: 저장소 연결 → 암호 정하고 공유 켜기 → 담임에게 보이는 화면 미리보기.
import { useEffect, useRef, useState } from 'preact/hooks';
import { liveActions, previewBoard, previewClassBoard, viewerLink, LIVE_PASSWORD_MIN } from '../state/liveShare.mjs';
import { useLiveShare } from '../state/useLiveShare.mjs';
import { readBoard } from '../../core/liveboard/snapshot.mjs';
import { LiveBoardView } from './LiveBoardView.jsx';
import { ActionButton, Icon, SyncCloudBadge, Banner, ConfirmModal, SecretField, fmtTime, useId } from './common.jsx';
import serverCode from '../../core/liveboard/Code.gs?raw';
export { serverCode };
import '../styles/liveboard.css';

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

export function CopyButton({ text, label, primary = false, testid }) {
  const [state, setState] = useState('');
  const reset = useRef();
  useEffect(() => {
    setState('');
    return () => clearTimeout(reset.current);
  }, [text]);
  const onClick = async () => {
    setState((await copyText(text)) ? 'ok' : 'fail');
    clearTimeout(reset.current);
    reset.current = setTimeout(() => setState(''), 2500);
  };
  return (
    <button type="button" class={`btn${primary ? ' btn--primary' : ''}`} data-testid={testid} onClick={onClick}>
      <Icon key={state} name={state === 'ok' ? 'check' : 'copy'} class={state === 'ok' ? 'copied-check' : ''} />
      {state === 'ok' ? '복사했습니다' : state === 'fail' ? '복사하지 못했습니다' : label}
    </button>
  );
}

export function StorePanel({ share, practice, direct=false }) {
  const urlId = useId('live-url');
  const errId = useId('live-url-err');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(!share.id);
  const connect = () => {
    const r = liveActions.connect(url);
    if (r.ok) { setUrl(''); setError(''); setEditing(false); } else setError(r.error ?? '');
  };

  if (share.id && !editing) {
    return (
      <section class="panel" aria-labelledby="live-store" data-tour="s6-live-store">
        <h2 id="live-store">{direct ? '공동 입력 연결 설정' : '1. 현황판 저장소'}</h2>
        <div class="row">
          <span class="badge badge--ok">연결됨</span>
          <span class="muted">선생님 구글 계정의 저장소에 연결되어 있습니다.</span>
          <button type="button" class="btn btn--ghost row-end" disabled={practice} onClick={() => setEditing(true)}>저장소 주소 바꾸기</button>
        </div>
      </section>
    );
  }
  return (
    <section class="panel" aria-labelledby="live-store" data-tour="s6-live-store">
      <h2 id="live-store">{direct ? '공동 입력 연결 설정' : '1. 현황판 저장소'}</h2>
      <p>{direct ? '학교에서 허용한 구글 계정으로 연결용 웹 앱을 한 번만 만드세요. 기존 현황판이 있다면 같은 프로젝트의 코드를 바꾸고 배포 관리에서 새 버전으로 업데이트하세요.' : '별도의 보기 전용 링크가 필요할 때만 구글 계정에 현황판을 저장합니다.'}</p>
      <ol class="live-steps">
        <li><a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer">script.google.com</a>에서 새 프로젝트를 엽니다.</li>
        <li>편집기에 있는 내용을 모두 지우고, 아래 단추로 복사한 저장소 코드를 붙여 넣은 뒤 저장합니다.</li>
        <li>오른쪽 위 [배포] → [새 배포]를 누르고, 유형으로 "웹 앱"을 고릅니다.</li>
        <li>실행 계정은 "나", 액세스 권한이 있는 사용자는 "모든 사용자"로 두고 [배포]를 누릅니다. 권한을 묻는 창이 나오면 승인합니다.</li>
        <li>나온 "웹 앱 URL"을 복사해 아래 칸에 붙여 넣습니다.</li>
      </ol>
      <p class="small muted">학교에서 웹 앱 배포를 제한하면 파일 방식으로 참여해 주세요.</p>
      <div class="row"><CopyButton text={serverCode} label="저장소 코드 복사" testid="live-copy-code" /></div>
      <div class="field">
        <label for={urlId}>웹 앱 주소</label>
        <div class="live-link">
          <input
            id={urlId} class="input" type="url" value={url} placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off" spellcheck={false}
            aria-invalid={error ? 'true' : undefined} aria-describedby={error ? errId : undefined} disabled={practice}
            onInput={(e) => { setUrl(e.currentTarget.value); if (error) setError(''); }} onKeyDown={(e) => { if (e.key === 'Enter' && url.trim()) connect(); }}
          />
          <button type="button" class="btn btn--primary" disabled={!url.trim() || practice} onClick={connect}>연결</button>
          {share.id ? <button type="button" class="btn btn--ghost" onClick={() => { setUrl(''); setError(''); setEditing(false); }}>그대로 두기</button> : null}
        </div>
        {error
          ? <p class="field-error" id={errId} role="alert">{error}</p>
          : <p class="field-hint">이 주소는 이 PC의 브라우저에만 기억합니다.</p>}
      </div>
    </section>
  );
}

function SharePanel({ share, hasPlan, practice }) {
  const linkId = useId('live-link');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [wiping, setWiping] = useState(false);
  const link = viewerLink();
  const pwOk = pw.length >= LIVE_PASSWORD_MIN;
  const run = async (fn) => { setBusy(true); try { return await fn(); } finally { setBusy(false); } };
  const start = () => run(async () => { const r = await liveActions.start(pw); if (r.ok) setPw(''); });
  const change = () => run(async () => { const r = await liveActions.changePassword(pw); if (r.ok) { setPw(''); setChanging(false); } });

  return (
    <section class="panel" aria-labelledby="live-share" data-tour="s6-live-share">
      <h2 id="live-share">2. 암호 정하고 공유 켜기</h2>
      {practice ? <Banner kind="neutral"><p>연습 자료는 현황판에 올라가지 않습니다. 공유는 연습을 끝낸 뒤 선생님 자료로 켜 주세요.</p></Banner> : null}
      {!practice && !share.id ? <p class="muted">먼저 위에서 저장소를 연결해 주세요.</p> : null}

      {!practice && share.id && !share.on ? (
        <>
          {share.key ? (
            <div class="row">
              <ActionButton loading={busy} class="btn btn--primary" disabled={busy} data-testid="live-resume" onClick={() => run(() => liveActions.resume())}>전에 정한 암호로 공유 다시 켜기</ActionButton>
              <span class="muted">암호를 새로 정하려면 아래 칸에 넣어 주세요.</span>
            </div>
          ) : null}
          <SecretField
            label={`현황판 암호(${LIVE_PASSWORD_MIN}자 이상)`} value={pw} onInput={setPw} minLength={LIVE_PASSWORD_MIN} narrow
            hint="담임 선생님들에게 링크와 함께 알려 줄 암호입니다. 선생님이 정합니다." onEnter={() => { if (pwOk && !busy) start(); }}
          />
          <div class="row">
            <ActionButton loading={busy} class={`btn${share.key ? '' : ' btn--primary'}`} disabled={!pwOk || busy} data-testid="live-start" onClick={start}>공유 켜기</ActionButton>
            <button type="button" class="btn btn--danger" disabled={busy || !share.key} title={share.key ? undefined : '이 브라우저가 암호를 기억하고 있을 때만 비울 수 있습니다. 먼저 공유를 켜 주세요.'} onClick={() => setWiping(true)}>현황판 비우기</button>
          </div>
        </>
      ) : null}

      {!practice && share.on ? (
        <>
          <div class="row" data-testid="live-share-status">
            <SyncCloudBadge status={share.sending ? 'syncing' : share.error ? 'offline' : !hasPlan ? 'idle' : share.lastAt ? 'synced' : 'syncing'} label="공유 중" />
            <span role="status" class={share.lastAt ? 'live-num' : 'muted'}>
              {share.lastAt
                ? `마지막으로 올린 시각 ${fmtTime(share.lastAt)}${share.lastLabel ? ` · ${share.lastLabel}` : ''}`
                : hasPlan ? '올리는 중입니다.' : '편성안을 만들면 바로 올라갑니다.'}
            </span>
          </div>
          <div class="field">
            <label for={linkId}>담임 선생님에게 보낼 링크</label>
            <div class="live-link">
              <input id={linkId} class="input" type="text" readOnly value={link} data-testid="live-link" onFocus={(e) => e.currentTarget.select()} />
              <CopyButton text={link} label="링크 복사" primary />
            </div>
            <p class="field-hint">이 링크와 암호를 담임 선생님들에게 알려 주세요. 학생을 옮기면 몇 초 안에 담임 화면에도 반영됩니다.</p>
          </div>
          {changing ? (
            <div class="subblock">
              <SecretField
                label={`새 암호(${LIVE_PASSWORD_MIN}자 이상)`} value={pw} onInput={setPw} minLength={LIVE_PASSWORD_MIN} narrow
                hint="암호를 바꾸면 담임 선생님들은 새 암호를 다시 넣어야 합니다." onEnter={() => { if (pwOk && !busy) change(); }}
              />
              <div class="row">
                <ActionButton loading={busy} class="btn btn--primary" disabled={!pwOk || busy} onClick={change}>암호 바꾸기</ActionButton>
                <button type="button" class="btn" onClick={() => { setPw(''); setChanging(false); liveActions.dismissError(); }}>취소</button>
              </div>
            </div>
          ) : (
            <div class="row">
              <button type="button" class="btn" disabled={busy} data-testid="live-stop" onClick={() => run(() => liveActions.stop())}>공유 끄기</button>
              <button type="button" class="btn" disabled={busy} onClick={() => { setPw(''); setChanging(true); }}>암호 바꾸기</button>
              <button type="button" class="btn btn--danger" disabled={busy} onClick={() => setWiping(true)}>현황판 비우기</button>
            </div>
          )}
        </>
      ) : null}

      {share.error ? <Banner kind="error"><p>{share.error}</p></Banner> : null}
      <p class="small muted">올라가는 항목: 이름·성별·기존 반·번호·기초 배정 반·지금 반·학교생활 종합 등급·성적(석차)·관계. 암호를 아는 사람만 볼 수 있습니다. 공유를 꺼도 이미 올라간 현황판은 남으니, 회의가 끝나면 [현황판 비우기]를 눌러 주세요.</p>

      {wiping ? (
        <ConfirmModal
          title="올라간 현황판을 지울까요?" confirmLabel="현황판 비우기" danger disabled={busy}
          onConfirm={() => run(async () => { await liveActions.clear(); setWiping(false); })} onCancel={() => setWiping(false)}
        >
          <p>저장소에 올라간 현황판과 암호가 지워지고 공유가 꺼집니다. 담임 화면에는 "아직 올라온 현황판이 없습니다"라고 나옵니다.</p>
          <p class="muted">이 PC의 편성안은 그대로입니다.</p>
        </ConfirmModal>
      ) : null}
    </section>
  );
}

export function LiveSharePanel({ state, direct=false }) {
  const share = useLiveShare();
  const practice = !!state.tutorial?.active;
  const raw = state.roomOpen ? previewClassBoard(state) : previewBoard(state);
  const board = raw ? readBoard(raw, { classRoom: state.roomOpen }) : null;
  return (
    <>
      {direct ? <details class="panel"><summary>별도 보기 전용 링크로 공유하기 · 구글 저장소 사용</summary>
        <p>공동 입력에 접속한 담임은 이미 현황판을 볼 수 있습니다. 추가로 공유하면 현황판이 구글 저장소에 올라갑니다.</p>
        <StorePanel share={share} practice={practice} />
        <SharePanel share={share} hasPlan={!!board} practice={practice} />
      </details> : <>
        <StorePanel share={share} practice={practice} />
        <SharePanel share={share} hasPlan={!!board} practice={practice} />
      </>}
      <section class="panel" aria-labelledby="live-preview" data-tour="s6-live-preview">
        <h2 id="live-preview">{state.roomOpen ? '공동 입력 현황판' : '담임 선생님에게 보이는 화면'}</h2>
        {state.roomOpen && <p class="muted">‘관계’에서 학년 담임과 공유한 메모(사유)를 볼 수 있습니다. 별도 보기 전용 링크에는 메모가 포함되지 않습니다.</p>}
        {board ? <LiveBoardView board={board} /> : <p class="muted">편성안을 만들면 여기에 미리 보입니다.</p>}
      </section>
    </>
  );
}
