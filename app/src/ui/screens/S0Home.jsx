// S0 — 처음 화면: 역할 고르기, 가상 학생 체험, 작업 파일 불러오기
import { useState } from 'preact/hooks';
import { actions, readFileBytes } from '../state/appStore.mjs';
import { FileButton, Icon, SecretField } from '../components/common.jsx';

// 가이드 없이 연습 자료로 자유롭게 살펴보기(S0 연습 구역): [단추 글자, 화면 읽기 이름, 트랙]
const FREE_PRACTICE = [
  ['보정 연습', '기존 반편성안 보정 연습 자료로 자유롭게 살펴보기', 'repair'],
  ['전체 자동 연습', '전체 자동 반편성 연습 자료로 자유롭게 살펴보기', 'coordinator'],
  ['담임 입력 연습', '담임 입력 연습 자료로 자유롭게 살펴보기', 'homeroom'],
];

export function S0Home({ state }) {
  const practicing = !!state.tutorial?.active;
  const [file, setFile] = useState(null);
  const [key, setKey] = useState('');
  const load = async () => {
    if (!file || !key) return;
    const r = await actions.loadWorkspace(await readFileBytes(file), key);
    if (r.ok) { setFile(null); setKey(''); }
  };
  return (
    <div class="page">
      <div class="page-head home-intro">
        <div class="row">
          <h1>중학교 반편성</h1>
          <span class="badge badge--info"><Icon name="check" size={16} />설치 없이 바로 사용</span>
          <span class="badge"><Icon name="check" size={16} />기기 간 직접 연결</span>
        </div>
        <p>담임 선생님의 입력을 모아 반을 나누고, 학년 선생님들과 함께 검토해 확정하세요.</p>
        <p class="small">설치 없이 기기끼리 직접 연결하거나 파일로 참여할 수 있습니다. 별도 보기 전용 공유를 켜면 현황판 자료가 구글 저장소에 올라갑니다.</p>
      </div>

      {state.project || state.homeroom ? (
        <div class="banner banner--info" role="status">
          <p class="banner-title">{practicing ? '연습 자료로 살펴보는 중입니다. 선생님 원래 자료는 연습을 끝내면 그대로 돌아옵니다.' : '이 창에 하던 작업이 남아 있습니다.'}</p>
          <div class="row">
            {state.project ? <button type="button" class="btn btn--primary" onClick={() => actions.setRole('coordinator')}>{practicing ? '담당자 연습 화면으로 돌아가기' : '담당자 작업으로 돌아가기'}</button> : null}
            {state.homeroom ? <button type="button" class="btn btn--primary" onClick={() => actions.setRole('homeroom')}>{practicing ? '담임 연습 화면으로 돌아가기' : '담임 입력으로 돌아가기'}</button> : null}
          </div>
        </div>
      ) : null}

      <section class="section" aria-labelledby="s0-role">
        <h2 id="s0-role">어떤 일을 하시나요?</h2>
        <div class="role-grid">
          <button type="button" class="role-card" data-tour="s0-role-coordinator" onClick={() => actions.setRole('coordinator')}>
            <strong class="row">
              <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="M3 4h18v16H3zM3 9h18M9 9v11M15 9v11" /></svg>
              반편성 담당자<Icon name="down" class="row-end" />
            </strong>
            <span>기초 반편성 엑셀이나 명단을 불러와 담임에게 배포합니다. 제출을 모아 기존 안을 보정하거나 새로 편성합니다.</span>
          </button>
          <button type="button" class="role-card" data-tour="s0-role-homeroom" onClick={() => actions.setRole('homeroom')}>
            <strong class="row">
              <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="M15 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 10l2 2 4-5" /></svg>
              담임 선생님<Icon name="down" class="row-end" />
            </strong>
            <span>담당자가 보낸 링크와 우리 반 암호로 등급과 관계를 입력합니다. 파일로도 참여할 수 있습니다.</span>
          </button>
        </div>
      </section>

      <div class="grid-2">
        <section class="panel" aria-labelledby="s0-try">
          <h2 id="s0-try">가상 학생 136명으로 튜토리얼 체험</h2>
          <p class="muted">실제 학생 자료 없이 연습합니다. 체험을 끝내면 하던 작업으로 돌아옵니다.</p>
          <p class="muted">처음이라면 기존 배정을 최대한 유지하며 문제를 고치는 보정 연습부터 해 보세요.</p>
          <div class="row">
            <button type="button" class="btn btn--primary" data-tour="btn-start-repair-tour" onClick={() => actions.requestTour('repair')}>기존 반편성안 보정 연습 (추천)</button>
          </div>
          <div class="row">
            <button type="button" class="btn" data-tour="btn-start-coordinator-tour" onClick={() => actions.requestTour('coordinator')}>전체 자동 반편성 연습</button>
            <button type="button" class="btn" data-tour="btn-start-homeroom-tour" onClick={() => actions.requestTour('homeroom')}>담임 입력 연습</button>
          </div>
          <div class="subblock">
            <h3>가이드 없이 자유롭게 살펴보기</h3>
            <p class="muted">노란 테두리 안내 없이, 연습 자료가 들어 있는 화면을 선생님이 직접 눌러 봅니다. 위쪽 띠의 [가이드 따라가기]로 언제든 가이드를 켤 수 있습니다.</p>
            <div class="row">
              {FREE_PRACTICE.map(([label, name, track]) => (
                <button type="button" class="btn" key={track} data-free-track={track} aria-label={name} title={name} onClick={() => actions.requestTour(track, { view: 'free' })}>{label}</button>
              ))}
            </div>
          </div>
        </section>

        <section class="panel" aria-labelledby="s0-load">
          <h2 id="s0-load">하던 작업 이어 하기</h2>
          <p class="muted">담당자가 저장해 둔 작업 파일(비밀번호로 잠근 파일)을 불러옵니다.</p>
          <div class="row">
            <FileButton label="작업 파일 고르기" accept=".classpack" onFiles={(files) => setFile(files[0])} tour="s0-btn-load-workspace" />
            <span class="muted">{file ? file.name : '고른 파일 없음'}</span>
          </div>
          <SecretField label="작업 파일 비밀번호" value={key} onInput={setKey} minLength={1} onEnter={load} />
          <div class="row">
            <button type="button" class="btn" disabled={!file || !key} onClick={load}>불러오기</button>
          </div>
        </section>
      </div>
    </div>
  );
}
