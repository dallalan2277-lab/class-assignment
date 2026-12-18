// OwnerDrawer.jsx — 담당자만 여는 오른쪽 서랍 "담당자 도구".
// 명단 가져오기(넓은 대화상자로) · 담임 초대 · 학생 추가 · 연습용 가상 명단 채우기 · 위험 영역(모두 지우기).
// 담임 화면을 복잡하게 만들지 않도록 표 위가 아니라 서랍에 모은다. 닫혀 있으면 내용을 그리지 않는다.
import { useState } from 'preact/hooks';
import { ConfirmModal } from '../components/common.jsx';
import { Drawer } from './shell.jsx';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** 담임 초대: 사이트 주소 알려 주기 + 이메일 등록 + 등록한 선생님 목록(빼기). */
function InviteBox({ backend, members, busy, run, offline }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const siteUrl = `${globalThis.location?.origin ?? ''}${globalThis.location?.pathname ?? ''}`;
  const invite = () => {
    const e = email.trim().toLowerCase();
    if (!EMAIL_RE.test(e)) { setErr('이메일 주소를 확인해 주세요(예: teacher@school.kr).'); return; }
    setErr('');
    run(async () => { await backend.addMember(e, name); setEmail(''); setName(''); });
  };
  const copyUrl = async () => {
    try { await globalThis.navigator.clipboard.writeText(siteUrl); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { /* 복사가 막힌 브라우저: 주소 칸을 눌러 직접 복사 */ }
  };
  const onEnter = (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) invite(); };
  return (
    <div class="od-invite stack" id="od-invite">
      <p class="small muted">초대한 이메일로 로그인한 선생님만 표를 보고 고칠 수 있습니다. 학생 추가·삭제와 초대는 담당자만 할 수 있습니다.</p>
      <p class="small od-howto" data-testid="invite-howto"><strong>초대 메일은 보내지지 않습니다.</strong> 이메일을 등록한 뒤 아래 주소를 메신저로 직접 알려 주세요. 그 선생님이 주소를 열고 등록한 구글 계정으로 로그인하면 바로 표가 보입니다.</p>
      <div class="od-line">
        <input class="input" readOnly value={siteUrl} aria-label="담임 선생님께 알려 줄 사이트 주소" onFocus={(e) => e.currentTarget.select()} data-testid="invite-url" />
        <button type="button" class="btn" onClick={copyUrl}>{copied ? '복사했습니다' : '주소 복사'}</button>
      </div>
      <div class="od-grid">
        <input class="input" type="email" placeholder="담임 선생님 구글 이메일" aria-label="초대할 이메일" value={email}
          onInput={(e) => setEmail(e.currentTarget.value)} onKeyDown={onEnter} data-testid="invite-email" />
        <input class="input" placeholder="이름(선택, 예: 2반 담임)" aria-label="초대할 선생님 이름" value={name} maxLength={50}
          onInput={(e) => setName(e.currentTarget.value)} onKeyDown={onEnter} />
        <button type="button" class="btn btn--primary" disabled={busy || offline} onClick={invite} data-testid="invite-add">초대하기</button>
      </div>
      {err ? <p class="field-error" role="alert">{err}</p> : null}
      {members.length ? (
        <ul class="od-members">
          {members.map((m) => (
            <li key={m.email} data-member={m.email}>
              <span class="od-member-main"><span class="od-member-email">{m.email}</span>{m.name ? <span class="muted small">{m.name}</span> : null}</span>
              <button type="button" class="btn btn--ghost od-mini" disabled={busy} onClick={() => run(() => backend.removeMember(m.email))}
                aria-label={`${m.name || m.email} 초대 빼기`}>빼기</button>
            </li>
          ))}
        </ul>
      ) : <p class="small muted">아직 초대한 선생님이 없습니다.</p>}
    </div>
  );
}

/**
 * @param onOpenImport 명단 가져오기 대화상자 열기(서랍은 부르는 쪽이 닫는다)
 * @param onAddedStudent(id) 학생 추가 뒤: 서랍을 닫고 그 학생을 고르고 이름 칸에 초점
 */
export function OwnerDrawer({ open, onClose, backend, members = [], students = [], relations = [], busy, run, offline = false, practice, onOpenImport, onAddedStudent }) {
  const [inviteOpen, setInviteOpen] = useState(false);
  const [confirm, setConfirm] = useState(null); // 'fill' | 'clear1' | 'clear2'
  const count = students.length;
  const fill = () => run(() => backend.fillDemo());
  const addStudent = () => {
    let id = null;
    run(async () => { id = await backend.addStudent({}); }).then(() => { if (id) onAddedStudent?.(id); });
  };

  return (
    <>
      <Drawer open={open} title="담당자 도구" ariaLabel="담당자 도구" onClose={onClose}>
        <div class="owner-drawer">
          <section class="od-item" aria-labelledby="od-import-h">
            <div class="od-item-text">
              <h3 id="od-import-h">명단 가져오기</h3>
              <p class="small muted">나이스·평가 담당 선생님께 받은 엑셀 명단(또는 기초 배정안)을 넣습니다. 미리 보기를 확인한 뒤 채웁니다.</p>
              {practice?.practiceCount > 0 ? <p class="small od-warn">지금 표에 연습용 가상 학생 {practice.practiceCount}명이 있습니다. 실제 명단은 "지우고 새로 채우기"로 넣어 주세요.</p> : null}
            </div>
            <button type="button" class="btn" onClick={() => onOpenImport?.()} data-testid="import-open">명단 가져오기</button>
          </section>

          <section class="od-item od-item--stack" aria-labelledby="od-invite-h">
            <div class="od-item-row">
              <div class="od-item-text">
                <h3 id="od-invite-h">담임 초대</h3>
                <p class="small muted">함께 고칠 담임 선생님의 구글 이메일을 등록합니다.</p>
              </div>
              <button type="button" class="btn" aria-expanded={inviteOpen} aria-controls="od-invite" onClick={() => setInviteOpen(!inviteOpen)}>담임 초대 ({members.length}명)</button>
            </div>
            {inviteOpen ? <InviteBox backend={backend} members={members} busy={busy} run={run} offline={offline} /> : null}
          </section>

          <section class="od-item" aria-labelledby="od-add-h">
            <div class="od-item-text">
              <h3 id="od-add-h">학생 추가</h3>
              <p class="small muted">빈 줄 하나를 만들고 바로 이름 칸으로 옮겨 갑니다(전학생 등).</p>
            </div>
            <button type="button" class="btn" disabled={busy || offline} onClick={addStudent}>학생 추가</button>
          </section>

          <section class="od-item" aria-labelledby="od-demo-h">
            <div class="od-item-text">
              <h3 id="od-demo-h">연습용 가상 명단</h3>
              <p class="small muted">가상 학생 136명의 학교생활 등급까지 채워져 자동 보정과 자동 편성을 바로 해 볼 수 있습니다. 이름 끝에 "(가상)"이 붙습니다.</p>
            </div>
            <button type="button" class="btn" disabled={busy || offline} onClick={() => (count > 0 ? setConfirm('fill') : fill())}>연습용 가상 명단 채우기</button>
          </section>

          <section class="od-danger" aria-labelledby="od-danger-h">
            <h3 id="od-danger-h">위험 영역</h3>
            <div class="od-item-row">
              <p class="small">표의 학생 {count}명과 관계 {relations.length}건을 모든 선생님 화면에서 지웁니다. 되돌릴 수 없습니다.</p>
              <button type="button" class="btn btn--danger" disabled={busy || offline || count === 0} onClick={() => setConfirm('clear1')}
                title={offline ? '연결이 끊긴 동안에는 지울 수 없습니다' : undefined}>모두 지우기</button>
            </div>
            {offline ? <p class="small muted">연결이 끊긴 동안에는 지울 수 없습니다.</p> : null}
          </section>
        </div>
      </Drawer>

      {confirm === 'fill' ? (
        <ConfirmModal title="가상 명단을 더 넣을까요?" confirmLabel="136명 더 넣기" onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); fill(); }}>
          <p>이미 학생 {count}명이 있습니다. 연습용 가상 학생 136명이 더 들어갑니다.</p>
        </ConfirmModal>
      ) : null}
      {confirm === 'clear1' ? (
        <ConfirmModal title="학생을 모두 지울까요?" danger confirmLabel="계속" onCancel={() => setConfirm(null)} onConfirm={() => setConfirm('clear2')}>
          <p>표의 학생 {count}명과 관계 {relations.length}건이 모든 선생님 화면에서 사라집니다.</p>
        </ConfirmModal>
      ) : null}
      {confirm === 'clear2' ? (
        <ConfirmModal title="정말 모두 지울까요? 되돌릴 수 없습니다" danger confirmLabel="모두 지우기" onCancel={() => setConfirm(null)}
          onConfirm={() => { setConfirm(null); run(() => backend.clearAll()); }}>
          <p>한 번 더 확인합니다. 학생 {count}명과 관계 {relations.length}건은 되살릴 수 없습니다.</p>
        </ConfirmModal>
      ) : null}
    </>
  );
}
