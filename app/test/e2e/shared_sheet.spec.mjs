// shared_sheet.spec.mjs — 공동 편집 표 합격 조건 1~7 자동 시험(합성 자료만).
// Firebase 에뮬레이터(auth 9099 · firestore 8080) + 빌드된 dist + 시스템 Chrome/Edge(playwright-core).
// 실행: npm.cmd run test:sheet  (빌드 → firebase-tools emulators:exec 가 에뮬레이터를 띄우고 이 파일을 돌린다)
// 서로 분리된 브라우저 문맥 2개(A = 담당자, B = 담임)로 합격 조건을 그대로 재현하고 조건 번호별로 통과·실패를 찍는다.
// ※ 이것은 한 PC 안의 자동 시험이다. "실제 두 대 PC" 검증과 실제 구글 로그인 팝업은 따로 확인해야 한다.
import fs from 'node:fs';
import path from 'node:path';
import { serveDist, launchBrowser, recordContext, createRunner, sleep, APP_ROOT } from './helpers.mjs';

const PROJECT = 'demo-class-assignment';
const EMU_AUTH = 'http://127.0.0.1:9099';
const EMU_FS = 'http://127.0.0.1:8080';
const A = 'owner.a@example.com';       // 담당자(가상)
const B = 'homeroom.b@example.com';    // 담임(가상)
const C = 'stranger.c@example.com';    // 초대 안 된 외부인(가상)
const B_NAME = '2반 담임(가상)';
const OUT = path.join(APP_ROOT, 'test', 'e2e', '.out');
const T = 20000;

// ── 에뮬레이터 직접 조회(보안 규칙을 건너뛰는 관리자 권한: 에뮬레이터 전용 "Bearer owner") ──
const DOCS = `${EMU_FS}/v1/projects/${PROJECT}/databases/(default)/documents`;
const decode = (v) => {
  if ('nullValue' in v) return null;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  return v;
};
async function serverStudent(id) {
  const r = await fetch(`${DOCS}/rooms/main/students/${id}`, { headers: { Authorization: 'Bearer owner' } });
  if (!r.ok) throw new Error(`서버 조회 실패 ${r.status}`);
  const j = await r.json();
  return Object.fromEntries(Object.entries(j.fields ?? {}).map(([k, v]) => [k, decode(v)]));
}
async function serverStudentCount() {
  let n = 0; let token = '';
  do {
    const r = await fetch(`${DOCS}/rooms/main/students?pageSize=300${token ? `&pageToken=${token}` : ''}`, { headers: { Authorization: 'Bearer owner' } });
    const j = await r.json();
    n += (j.documents ?? []).length; token = j.nextPageToken ?? '';
  } while (token);
  return n;
}
async function resetEmulators() {
  await fetch(`${EMU_FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`${EMU_AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
}

// ── 화면 도우미 ──
const cell = (page, id, field) => page.locator(`[data-cell="${id}:${field}"]`);
const rowsOf = (page) => page.$$eval('tbody tr[data-id]', (trs) => trs.map((tr) => ({ id: tr.dataset.id, name: tr.querySelector('[data-col="name"]').value })));
async function waitValue(page, id, field, expected, timeout = T) {
  await page.waitForFunction(([sel, v]) => document.querySelector(sel)?.value === v, [`[data-cell="${id}:${field}"]`, expected], { timeout, polling: 'raf' });
}
async function typeCell(page, id, field, text) {
  const loc = cell(page, id, field);
  await loc.click();
  await loc.fill(text);
  await loc.press('Enter');
}
async function saveState(page) { return page.getAttribute('[data-save-state]', 'data-save-state'); }

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  await resetEmulators();
  const server = await serveDist(undefined, { extraConnectSrc: [EMU_AUTH, EMU_FS] });
  const url = (as) => `${server.origin}/?emu${as ? `&as=${encodeURIComponent(as)}` : ''}`;
  let { browser, kind, version } = await launchBrowser();
  console.log(`브라우저: ${kind} ${version}\n사이트: ${server.origin} · 에뮬레이터: ${EMU_AUTH}, ${EMU_FS}`);

  const runner = createRunner();
  const { check } = runner;
  const records = [];
  const newCtx = async (b = browser) => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); records.push(recordContext(ctx, server.origin)); return ctx; };
  const st = { ctxA: null, ctxB: null, pA: null, pB: null, rows: [], latency: {} };

  // 조건 1: 서로 다른 두 접속(분리된 문맥)이 같은 주소를 연다. A 가 시작 → 가상 명단 → B 초대.
  await runner.scenario('조건 1 — 두 문맥이 같은 사이트에 접속(A 시작·가상 명단·B 초대)', async () => {
    st.ctxA = await newCtx(); st.ctxB = await newCtx();
    st.pA = await st.ctxA.newPage(); st.pB = await st.ctxB.newPage();
    await st.pA.goto(url(A));
    await st.pA.waitForSelector('[data-screen="no-room"]', { timeout: T });
    check(true, 'A: 방이 없어 "이 학년 반편성 시작하기" 화면');
    await st.pA.getByRole('button', { name: '이 학년 반편성 시작하기' }).click();
    await st.pA.waitForSelector('[data-screen="sheet"][data-empty="true"]', { timeout: T });
    check(true, 'A: 시작하기 → 담당자가 되어 빈 표');
    await st.pB.goto(url(B));
    await st.pB.waitForSelector('[data-screen="forbidden"]', { timeout: T });
    const bHtml = await st.pB.content();
    check(bHtml.includes(B) && !bHtml.includes('tbody'), 'B: 초대 전에는 "초대받지 않은 계정" 화면(표 없음, 내 이메일 표시)');
    await st.pA.getByRole('button', { name: '연습용 가상 명단 채우기' }).click();
    await st.pA.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 136, null, { timeout: T });
    await st.pA.waitForSelector('[data-save-state="synced"]', { timeout: T }); // 서버가 확인한 뒤에만 "저장됨"
    const count = await serverStudentCount();
    check(count === 136, 'A: 가상 명단 136명 → "저장됨" 뒤 서버에도 136건', count);
    await st.pA.getByRole('button', { name: /담임 초대/ }).click();
    await st.pA.fill('[data-testid="invite-email"]', B);
    await st.pA.getByLabel('초대할 선생님 이름').fill(B_NAME);
    await st.pA.click('[data-testid="invite-add"]');
    await st.pA.waitForSelector(`[data-member="${B}"]`, { timeout: T });
    check(true, 'A: B 이메일 초대');
    check(await st.pA.locator('[data-testid="invite-howto"]').innerText().then((t) => t.includes('메일은 보내지지 않습니다')) && (await st.pA.inputValue('[data-testid="invite-url"]')) === `${server.origin}/`,
      'A: 초대 칸에 "메일은 보내지지 않음 + 알려 줄 주소" 안내(물음표 뒤 시험용 표시는 뺀 주소)');
    await st.pB.getByRole('button', { name: '다시 확인' }).click();
    await st.pB.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 136, null, { timeout: T });
    check(new URL(st.pA.url()).pathname === new URL(st.pB.url()).pathname, 'A·B 같은 주소에서 같은 표(136명)', st.pB.url().replace(server.origin, ''));
    st.rows = await rowsOf(st.pA);
    const rowsB = await rowsOf(st.pB);
    check(JSON.stringify(st.rows) === JSON.stringify(rowsB), 'A·B 표의 학생 순서·이름이 같음');
    check(st.rows.every((r) => r.name.endsWith('(가상)')), '이름은 모두 (가상)');
    await st.pB.evaluate(() => { window.__noReload = 'B-1'; });
    await st.pA.evaluate(() => { window.__noReload = 'A-1'; });
  });

  // 조건 2: A 가 등급을 바꾸면 B 화면이 새로고침 없이 바뀐다.
  await runner.scenario('조건 2 — A 의 수정이 B 화면에 새로고침 없이 반영', async () => {
    const s = st.rows[0];
    const t0 = Date.now();
    await cell(st.pA, s.id, 'grade').selectOption('2');
    await waitValue(st.pB, s.id, 'grade', '2');
    st.latency.a2b = Date.now() - t0;
    check(true, `B 화면의 ${s.name} 등급이 +2 로 바뀜`, `${st.latency.a2b} ms`);
    check(await st.pB.evaluate(() => window.__noReload) === 'B-1', 'B 는 새로고침되지 않음(페이지 표시값 유지)');
    const by = await st.pB.locator(`td:has([data-cell="${s.id}:grade"]) [data-testid="cell-by"]`).textContent({ timeout: T });
    check(/owner\.a/.test(by), 'B 화면에 누가 고쳤는지 보임', by);
    const sv = await serverStudent(s.id);
    check(sv.grade === 2 && sv.updatedBy === A && sv.updatedField === 'grade', '서버 값: grade=2, updatedBy=A, updatedField=grade', sv);
    await st.pA.waitForSelector('[data-save-state="synced"]', { timeout: T });
    check(true, 'A 저장 상태 "저장됨"');
  });

  // 조건 3: B 도 직접 고칠 수 있다.
  await runner.scenario('조건 3 — B 가 직접 고치고 A 화면에 보임', async () => {
    const s = st.rows[1];
    const t0 = Date.now();
    await typeCell(st.pB, s.id, 'note', 'B가 적은 메모(가상)');
    await waitValue(st.pA, s.id, 'note', 'B가 적은 메모(가상)');
    st.latency.b2a = Date.now() - t0;
    check(true, `A 화면의 ${s.name} 메모가 바뀜`, `${st.latency.b2a} ms`);
    const by = await st.pA.locator(`td:has([data-cell="${s.id}:note"]) [data-testid="cell-by"]`).textContent({ timeout: T });
    check(by.includes(B_NAME), 'A 화면에 B 가 고쳤다고 보임', by);
    check(await st.pA.evaluate(() => window.__noReload) === 'A-1', 'A 는 새로고침되지 않음');
    const sv = await serverStudent(s.id);
    check(sv.note === 'B가 적은 메모(가상)' && sv.updatedBy === B, '서버 값에 B 의 수정', { note: sv.note, updatedBy: sv.updatedBy });
    await st.pA.screenshot({ path: path.join(OUT, 'shared_sheet_A.png') });
  });

  // 조건 4: 같은 순간 서로 다른 학생 / 같은 학생의 다른 칸을 고쳐도 둘 다 남는다.
  await runner.scenario('조건 4 — 동시에 서로 다른 학생(그리고 같은 학생의 다른 칸)을 고쳐도 모두 남음', async () => {
    const [s3, s4, s5] = [st.rows[2], st.rows[3], st.rows[4]];
    // 두 문맥이 미리 칸을 눌러 둔 뒤 같은 순간 Enter
    await cell(st.pA, s3.id, 'score').click(); await cell(st.pA, s3.id, 'score').fill('91');
    await cell(st.pB, s4.id, 'score').click(); await cell(st.pB, s4.id, 'score').fill('78.5');
    await Promise.all([cell(st.pA, s3.id, 'score').press('Enter'), cell(st.pB, s4.id, 'score').press('Enter')]);
    for (const p of [st.pA, st.pB]) { await waitValue(p, s3.id, 'score', '91'); await waitValue(p, s4.id, 'score', '78.5'); }
    check(true, '두 화면 모두 3번째 학생 성적 91 · 4번째 학생 성적 78.5');
    const [v3, v4] = [await serverStudent(s3.id), await serverStudent(s4.id)];
    check(v3.score === 91 && v3.updatedBy === A && v4.score === 78.5 && v4.updatedBy === B, '서버에도 둘 다 남음', { s3: v3.score, s4: v4.score });

    await cell(st.pA, s5.id, 'note').click(); await cell(st.pA, s5.id, 'note').fill('A 메모(가상)');
    await cell(st.pB, s5.id, 'newClass').click(); await cell(st.pB, s5.id, 'newClass').fill('3');
    await Promise.all([cell(st.pA, s5.id, 'note').press('Enter'), cell(st.pB, s5.id, 'newClass').press('Enter')]);
    for (const p of [st.pA, st.pB]) { await waitValue(p, s5.id, 'note', 'A 메모(가상)'); await waitValue(p, s5.id, 'newClass', '3'); }
    const v5 = await serverStudent(s5.id);
    check(v5.note === 'A 메모(가상)' && v5.newClass === 3, '같은 학생의 서로 다른 칸(메모·새 반)도 둘 다 남음', { note: v5.note, newClass: v5.newClass });

    // 학생 20명을 A·B 가 번갈아 한꺼번에(서로 다른 학생)
    const pairs = st.rows.slice(10, 30);
    const jobs = pairs.map((s, i) => async () => {
      const p = i % 2 ? st.pB : st.pA;
      await cell(p, s.id, 'grade').selectOption(String((i % 7) - 3));
    });
    await Promise.all(jobs.map((j) => j()));
    for (const [i, s] of pairs.entries()) for (const p of [st.pA, st.pB]) await waitValue(p, s.id, 'grade', String((i % 7) - 3));
    const vals = await Promise.all(pairs.map((s) => serverStudent(s.id)));
    check(vals.every((v, i) => v.grade === (i % 7) - 3), `A·B 가 번갈아 동시에 고친 ${pairs.length}명 등급이 두 화면과 서버에 모두 남음`);
  });

  // 덤: B 를 끊었다가 다시 연결
  await runner.scenario('덤 — 연결이 끊긴 동안 고친 값이 다시 연결되면 저장되어 A 에 반영', async () => {
    const s = st.rows[5];
    await st.ctxB.setOffline(true);
    await typeCell(st.pB, s.id, 'note', '끊긴 동안 적음(가상)');
    await st.pB.waitForSelector('[data-save-state="offline"]', { timeout: T });
    const label = await st.pB.textContent('[data-save-state]');
    check(/연결 끊김/.test(label), 'B: "연결 끊김 — 다시 연결되면 자동으로 저장합니다" 표시', label.trim());
    await sleep(500);
    check((await serverStudent(s.id)).note !== '끊긴 동안 적음(가상)', '끊긴 동안에는 서버에 아직 없음');
    await st.ctxB.setOffline(false);
    await waitValue(st.pA, s.id, 'note', '끊긴 동안 적음(가상)', 60000);
    await st.pB.waitForSelector('[data-save-state="synced"]', { timeout: 60000 });
    check(true, '다시 연결 → B "저장됨", A 화면에 반영');
  });

  // 화면 동작: 입력 중인 칸 보호, 잘못된 값 알림, Esc 취소.
  await runner.scenario('화면 — 입력 중인 글자는 원격 변경에 지워지지 않음·잘못된 값은 저장 안 함·Esc 취소', async () => {
    const [s7, s8] = [st.rows[6], st.rows[7]];
    const bName = cell(st.pB, s7.id, 'name');
    await bName.click(); await bName.fill('B 입력 중');
    await typeCell(st.pA, s7.id, 'name', 'A가 바꾼 이름(가상)');
    await st.pA.waitForSelector('[data-save-state="synced"]', { timeout: T });
    await sleep(400);
    check((await serverStudent(s7.id)).name === 'A가 바꾼 이름(가상)', 'A 의 이름 수정이 서버에 저장됨');
    check(await bName.inputValue() === 'B 입력 중', 'B 가 입력 중인 글자는 그대로 남음');
    await bName.press('Escape');
    await waitValue(st.pB, s7.id, 'name', 'A가 바꾼 이름(가상)');
    check(true, 'B 가 Esc → 입력 취소, 최신 값(A 의 수정)이 보임');

    const sc = cell(st.pB, s8.id, 'score');
    await sc.click(); await sc.fill('1500'); await sc.press('Enter');
    const msg = await st.pB.locator(`td:has([data-cell="${s8.id}:score"]) .cell-error`).textContent({ timeout: T });
    check(/0~1000/.test(msg) && await sc.getAttribute('aria-invalid') === 'true', '잘못된 성적(1500) → 그 칸에 쉬운 말로 알림', msg);
    await sleep(300);
    check((await serverStudent(s8.id)).score === null, '잘못된 값은 서버에 저장되지 않음');
    await sc.press('Escape');
    check(await st.pB.locator(`td:has([data-cell="${s8.id}:score"]) .cell-error`).count() === 0 && await sc.inputValue() === '', 'Esc → 알림이 사라지고 원래 값으로');

    // 줄 옮김(독립 검수 ③): B 가 메모를 치는 중에 A 가 그 학생의 '이전 반'을 바꿔도
    // B 의 입력 칸·초점·글자가 그대로이고, 반쯤 쓴 메모가 저장되지 않는다.
    const s9 = st.rows[8];
    const bNote = cell(st.pB, s9.id, 'note');
    await bNote.click(); await bNote.fill('쓰는 중');
    await typeCell(st.pA, s9.id, 'prevClass', '5');
    await st.pA.waitForSelector('[data-save-state="synced"]', { timeout: T });
    await waitValue(st.pB, s9.id, 'prevClass', '5');
    await sleep(400);
    const focused = await st.pB.evaluate(() => document.activeElement?.dataset?.cell ?? null);
    check(focused === `${s9.id}:note` && await bNote.inputValue() === '쓰는 중', '다른 선생님이 그 학생의 반을 바꿔도 내가 치던 칸의 초점과 글자가 그대로', focused);
    check((await serverStudent(s9.id)).note === '', '반쯤 쓴 메모가 저절로 저장되지 않음');
    await bNote.press('Escape');
    await typeCell(st.pA, s9.id, 'prevClass', '1');
    await st.pA.waitForSelector('[data-save-state="synced"]', { timeout: T });
    await waitValue(st.pB, s9.id, 'prevClass', '1');
  });

  // 조건 6: 파일 제출·수합 단추가 없다(5 보다 먼저: 열린 화면에서 확인).
  await runner.scenario('조건 6 — 표 화면에 파일 입력·내려받기·제출·수합 단추가 없음', async () => {
    for (const [who, p] of [['A(담당자)', st.pA], ['B(담임)', st.pB]]) {
      const r = await p.evaluate(() => ({
        file: document.querySelectorAll('input[type=file]').length,
        download: document.querySelectorAll('a[download]').length,
        words: [...document.querySelectorAll('button, a, label')].map((e) => e.textContent.trim()).filter((t) => /제출|수합|내려받|다운로드|파일|업로드|올리기|역할/.test(t)),
      }));
      check(r.file === 0 && r.download === 0 && r.words.length === 0, `${who}: 파일 입력 0 · 내려받기 0 · 제출/수합/파일 단추 0`, r);
    }
  });

  // 조건 5: 두 브라우저를 모두 닫았다가 다시 접속해도 남아 있다.
  await runner.scenario('조건 5 — 브라우저를 모두 닫고 다시 접속해도 데이터가 남음', async () => {
    const want = [[st.rows[0].id, 'grade', '2'], [st.rows[1].id, 'note', 'B가 적은 메모(가상)'], [st.rows[2].id, 'score', '91'],
      [st.rows[3].id, 'score', '78.5'], [st.rows[4].id, 'note', 'A 메모(가상)'], [st.rows[4].id, 'newClass', '3'], [st.rows[5].id, 'note', '끊긴 동안 적음(가상)']];
    await st.ctxA.close(); await st.ctxB.close();
    await browser.close();
    ({ browser } = await launchBrowser());
    check(true, '두 문맥과 브라우저 프로세스를 모두 닫고 새로 실행');
    const ctxA2 = await newCtx(browser); const ctxB2 = await newCtx(browser);
    const [pA2, pB2] = [await ctxA2.newPage(), await ctxB2.newPage()];
    await pA2.goto(url(A)); await pB2.goto(url(B));
    for (const p of [pA2, pB2]) {
      await p.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 136, null, { timeout: T });
      for (const [id, f, v] of want) await waitValue(p, id, f, v);
    }
    check(true, `다시 연 A·B 화면에 고친 값 ${want.length}개가 그대로`);
    st.pA = pA2; st.pB = pB2; st.ctxA = ctxA2; st.ctxB = ctxB2;
  });

  // 조건 7: 권한 없는 외부인은 보거나 고칠 수 없다.
  await runner.scenario('조건 7 — 로그인 안 한 사람·초대 안 된 계정·명단에서 뺀 계정은 보거나 고칠 수 없음', async () => {
    const names = st.rows.map((r) => r.name);
    const target = st.rows[0].id;
    const denied = (v) => /permission-denied/.test(v);
    const noNames = async (p) => { const html = await p.content(); return names.filter((n) => html.includes(n)); };

    const ctxN = await newCtx(); const pN = await ctxN.newPage();
    await pN.goto(url(null));
    await pN.waitForSelector('[data-screen="signed-out"]', { timeout: T });
    check((await noNames(pN)).length === 0, '로그인 안 함: 로그인 화면, 학생 이름이 DOM 어디에도 없음');
    const probeN = await pN.evaluate((id) => window.__collabProbe(id), target);
    check(['getRoom', 'listStudents', 'getStudent', 'updateStudent', 'listMembers', 'addSelf'].every((k) => denied(probeN[k])), '로그인 안 함: SDK 직접 읽기·쓰기 모두 거부', probeN);

    const ctxC = await newCtx(); const pC = await ctxC.newPage();
    await pC.goto(url(C));
    await pC.waitForSelector('[data-screen="forbidden"]', { timeout: T });
    check((await noNames(pC)).length === 0, '초대 안 된 계정: "초대받지 않은 계정" 화면, 학생 이름 없음');
    const probeC = await pC.evaluate((id) => window.__collabProbe(id), target);
    check(probeC.email === C && ['getRoom', 'listStudents', 'getStudent', 'updateStudent', 'listMembers', 'addSelf'].every((k) => denied(probeC[k])), '초대 안 된 계정: SDK 직접 읽기·쓰기·스스로 명단 넣기 모두 거부', probeC);

    // 명단에서 B 빼기(담당자 화면에서)
    await st.pA.getByRole('button', { name: /담임 초대/ }).click();
    await st.pA.locator(`[data-member="${B}"] button`).click();
    await st.pA.waitForSelector(`[data-member="${B}"]`, { state: 'detached', timeout: T });
    check(true, 'A 가 B 를 명단에서 뺌');
    // 이미 열려 있던 B 화면: 실시간 구독이 끊기며 표가 사라지는지(정보로 기록)
    const liveGone = await st.pB.waitForSelector('[data-screen="forbidden"]', { timeout: 8000 }).then(() => true, () => false);
    st.liveRevoked = liveGone;
    const cellsLeft = await st.pB.locator('[data-cell]').count();
    check(liveGone && cellsLeft === 0 && (await noNames(st.pB)).length === 0, '열려 있던 B 화면: 빠진 즉시 표가 닫히고 학생 칸 0개', { liveGone, cellsLeft });
    const ctxB3 = await newCtx(); const pB3 = await ctxB3.newPage();
    await pB3.goto(url(B));
    await pB3.waitForSelector('[data-screen="forbidden"]', { timeout: T });
    check((await noNames(pB3)).length === 0, '뺀 계정(B)으로 다시 열면 "초대받지 않은 계정" 화면, 학생 이름 없음');
    const probeB = await pB3.evaluate((id) => window.__collabProbe(id), target);
    check(['getRoom', 'listStudents', 'getStudent', 'updateStudent'].every((k) => denied(probeB[k])), '뺀 계정: SDK 직접 읽기·쓰기 거부', probeB);
    const sv = await serverStudent(target);
    check(sv.note === '', '외부인의 쓰기 시도가 서버 값에 남지 않음');

    // 계정 전환(독립 검수 ①): 표를 보던 계정이 로그아웃 → 그 탭의 통신이 끊김 → 같은 브라우저의 새 탭에서 초대 안 된 계정이 로그인.
    // 기존 탭이 메모리에 남은 이전 계정의 학생 정보를 새 계정에게 보여 주면 안 된다.
    const inputValues = (p) => p.$$eval('input, select, textarea', (els) => els.map((e) => e.value));
    await st.pA.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 136, null, { timeout: T });
    await st.pA.getByRole('button', { name: '로그아웃' }).click();
    await st.pA.waitForSelector('[data-screen="signed-out"]', { timeout: T });
    check((await noNames(st.pA)).length === 0 && await st.pA.locator('[data-cell]').count() === 0, '담당자 A 로그아웃: 로그인 화면, 학생 칸 0개');
    await st.pA.route('**/*', (r) => r.abort()); // 이 탭만 통신 차단
    const pSwitch = await st.ctxA.newPage();
    await pSwitch.goto(url(C));
    await pSwitch.waitForSelector('[data-screen="forbidden"]', { timeout: T });
    await st.pA.waitForFunction((c) => document.querySelector('[data-testid="me"]')?.textContent === c, C, { timeout: T }); // 기존 탭에도 C 로그인이 전해짐
    await sleep(3000);
    const leaked = await noNames(st.pA);
    const vals = (await inputValues(st.pA)).filter((v) => names.includes(v));
    check(leaked.length === 0 && vals.length === 0 && await st.pA.locator('[data-cell]').count() === 0,
      '계정 전환: 통신이 끊긴 기존 탭에 다른 계정(C)이 들어와도 이전 학생 정보가 다시 나타나지 않음', { leaked: leaked.length, vals: vals.length });
  });

  // 외부 요청: 에뮬레이터(127.0.0.1) 밖으로 나간 요청이 없어야 한다(실제 클라우드·구글에 닿지 않음).
  await runner.scenario('부가 — ?emu 없이 열면 운영 로그인 화면, 시험 화면에서 밖으로 나간 요청 없음, 페이지 오류 없음', async () => {
    // 운영 설정으로 여는 화면: 자동 시험이 실제 클라우드에 닿지 않게 이 문맥의 외부 요청은 모두 끊는다(기록 대상에서도 뺀다).
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.route((u) => !String(u).startsWith(server.origin), (r) => r.abort());
    const p = await ctx.newPage();
    await p.goto(`${server.origin}/`);
    await p.waitForSelector('[data-screen="signed-out"]', { timeout: T });
    check(await p.getByRole('button', { name: '구글 계정으로 로그인' }).count() === 1 && await p.locator('[data-cell]').count() === 0,
      '?emu 없이 열면 운영 설정으로 "구글 계정으로 로그인" 화면만 보임(학생 칸 없음)');
    await ctx.close();
    const all = records.flatMap((r) => r.external).filter((u) => !u.startsWith(EMU_AUTH) && !u.startsWith(EMU_FS));
    // Firestore SDK(WebChannel)는 연결이 끊겼을 때 www.google.com/images/cleardot.gif 로 연결 확인을 시도한다(데이터 없음, 운영 CSP img-src 에서 막힘).
    const cleardot = all.filter((u) => u.startsWith('https://www.google.com/images/cleardot.gif'));
    const ext = all.filter((u) => !cleardot.includes(u));
    if (cleardot.length) console.log(`   · (정보) 끊김 확인용 cleardot.gif 시도 ${cleardot.length}건(덤 시험의 오프라인 구간)`);
    check(ext.length === 0, '그 밖의 외부 요청 0건(실제 클라우드·구글 로그인 서버에 닿지 않음)', ext.slice(0, 5));
    const errs = records.flatMap((r) => r.pageErrors);
    check(errs.length === 0, '처리되지 않은 페이지 오류 0건', errs.slice(0, 5));
  });

  await browser.close();
  await server.close();

  const COND = ['조건 1', '조건 2', '조건 3', '조건 4', '조건 5', '조건 6', '조건 7', '덤', '화면', '부가'];
  console.log('\n──── 합격 조건별 결과 (자동 시험, 한 PC 안의 분리된 브라우저 문맥 2개) ────');
  for (const c of COND) {
    const r = runner.results.find((x) => x.name.startsWith(c));
    console.log(`${r?.ok ? '통과' : '실패'}  ${r?.name ?? c}${r && !r.ok ? `\n      ${String(r.error).split('\n')[0]}` : ''}`);
  }
  console.log(`전달 지연: A→B ${st.latency.a2b ?? '-'} ms, B→A ${st.latency.b2a ?? '-'} ms (조작 시작부터 상대 화면 값이 바뀔 때까지)`);
  const failed = runner.results.filter((r) => !r.ok).length;
  console.log(`묶음 ${runner.results.length}개 중 통과 ${runner.results.length - failed}, 실패 ${failed}`);
  fs.writeFileSync(path.join(OUT, 'shared_sheet.json'), JSON.stringify({
    at: new Date().toISOString(), browser: { kind, version }, latencyMs: st.latency, liveRevoked: st.liveRevoked ?? null,
    results: runner.results.map((r) => ({ name: r.name, ok: r.ok, ms: r.ms, error: r.error ? String(r.error).split('\n')[0] : undefined, checks: r.checks.map((c) => c.label) })),
  }, null, 2));
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
