// shared_sheet.spec.mjs — 공동 편집 표 합격 조건 1~7 + 2단계 화면(탭 "입력 표"/"새 반 보기") 새 시험 ①~⑨ 자동 시험(합성 자료만).
// Firebase 에뮬레이터(auth 9099 · firestore 8080) + 빌드된 dist + 시스템 Chrome/Edge(playwright-core).
// 실행: npm.cmd run test:sheet  (빌드 → firebase-tools emulators:exec 가 에뮬레이터를 띄우고 이 파일을 돌린다)
// 서로 분리된 브라우저 문맥 2개(A = 담당자, B = 담임)로 합격 조건을 그대로 재현하고 조건 번호별로 통과·실패를 찍는다.
// ※ 이것은 한 PC 안의 자동 시험이다. "실제 두 대 PC" 검증과 실제 구글 로그인 팝업은 따로 확인해야 한다.
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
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
/** 학생 전체(관리자 조회): [{ id, ...칸 }] */
async function serverStudents() {
  const out = []; let token = '';
  do {
    const r = await fetch(`${DOCS}/rooms/main/students?pageSize=300${token ? `&pageToken=${token}` : ''}`, { headers: { Authorization: 'Bearer owner' } });
    const j = await r.json();
    for (const d of j.documents ?? []) out.push({ id: d.name.split('/').pop(), ...Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]) => [k, decode(v)])) });
    token = j.nextPageToken ?? '';
  } while (token);
  return out;
}
async function serverRelations() {
  const r = await fetch(`${DOCS}/rooms/main/relations?pageSize=300`, { headers: { Authorization: 'Bearer owner' } });
  const j = await r.json();
  return (j.documents ?? []).map((d) => ({
    id: d.name.split('/').pop(), type: d.fields?.type?.stringValue,
    members: (d.fields?.members?.arrayValue?.values ?? []).map((v) => v.stringValue),
  }));
}
async function serverSettings() {
  const r = await fetch(`${DOCS}/rooms/main`, { headers: { Authorization: 'Bearer owner' } });
  const f = (await r.json()).fields?.settings?.mapValue?.fields;
  return f ? Object.fromEntries(Object.entries(f).filter(([, v]) => !('mapValue' in v)).map(([k, v]) => [k, decode(v)])) : null;
}
/** 저장된 보정 기준(rooms/main.settings.repair). 없으면 null. */
async function serverRepair() {
  const r = await fetch(`${DOCS}/rooms/main`, { headers: { Authorization: 'Bearer owner' } });
  const f = (await r.json()).fields?.settings?.mapValue?.fields?.repair?.mapValue?.fields;
  return f ? Object.fromEntries(Object.entries(f).map(([k, v]) => [k, decode(v)])) : null;
}
async function adminDelete(docPath) {
  await fetch(`${DOCS}/${docPath}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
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
/** 탭 바꾸기("입력 표" = input / "새 반 보기" = plan). 주소 해시도 따라 바뀐다. */
async function gotoTab(page, tab) {
  await page.click(`#tab-${tab}`);
  await page.waitForSelector(`[data-tab="${tab}"]`, { timeout: T });
}
const summaryOf = (page) => page.$eval('[data-testid="plan-summary"]', (el) => ({ hard: Number(el.dataset.hard), prefer: Number(el.dataset.prefer), assigned: Number(el.dataset.assigned) }));
const classSizes = (page) => page.$$eval('[data-testid="class-stats"] tr[data-class-no]', (trs) => Object.fromEntries(trs.map((tr) => [tr.dataset.classNo, Number(tr.dataset.size)])));
/** 가상 엑셀 파일(시험이 만든다). rows = [[반, 번호, 이름, 성별], …] */
function xlsxBuffer(rows, header = ['반', '번호', '이름', '성별']) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...rows]), '학년명단');
  return Buffer.from(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
}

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

    // 새 반 칸은 둘째 탭("새 반 보기")에 있다. 지금 값과 다른 반을 골라야 실제 저장이 일어난다(가상 명단은 새 반 = 기초 반으로 시작).
    await gotoTab(st.pB, 'plan');
    const cur5 = Number(await cell(st.pB, s5.id, 'newClass').inputValue());
    st.newClass5 = String((cur5 % 5) + 1);
    await cell(st.pA, s5.id, 'note').click(); await cell(st.pA, s5.id, 'note').fill('A 메모(가상)');
    await Promise.all([cell(st.pA, s5.id, 'note').press('Enter'), cell(st.pB, s5.id, 'newClass').selectOption(st.newClass5)]);
    await waitValue(st.pA, s5.id, 'note', 'A 메모(가상)'); await waitValue(st.pB, s5.id, 'newClass', st.newClass5);
    await gotoTab(st.pA, 'plan'); await waitValue(st.pA, s5.id, 'newClass', st.newClass5);
    await gotoTab(st.pB, 'input'); await waitValue(st.pB, s5.id, 'note', 'A 메모(가상)');
    await gotoTab(st.pA, 'input');
    const v5 = await serverStudent(s5.id);
    check(v5.note === 'A 메모(가상)' && v5.newClass === Number(st.newClass5) && v5.updatedBy, '같은 학생의 서로 다른 칸(메모·새 반)도 둘 다 남음(두 화면·서버)', { note: v5.note, newClass: v5.newClass });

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
      [st.rows[3].id, 'score', '78.5'], [st.rows[4].id, 'note', 'A 메모(가상)'], [st.rows[4].id, 'newClass', st.newClass5], [st.rows[5].id, 'note', '끊긴 동안 적음(가상)']];
    await st.ctxA.close(); await st.ctxB.close();
    await browser.close();
    ({ browser } = await launchBrowser());
    check(true, '두 문맥과 브라우저 프로세스를 모두 닫고 새로 실행');
    const ctxA2 = await newCtx(browser); const ctxB2 = await newCtx(browser);
    const [pA2, pB2] = [await ctxA2.newPage(), await ctxB2.newPage()];
    await pA2.goto(url(A)); await pB2.goto(url(B));
    for (const p of [pA2, pB2]) {
      await p.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 136, null, { timeout: T });
      for (const [id, f, v] of want.filter((w) => w[1] !== 'newClass')) await waitValue(p, id, f, v);
      await gotoTab(p, 'plan'); // 새 반 칸은 "새 반 보기" 탭
      for (const [id, f, v] of want.filter((w) => w[1] === 'newClass')) await waitValue(p, id, f, v);
      await gotoTab(p, 'input');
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

  // ───────────── 2단계 화면(탭 2개) 새 시험 ①~⑨ — 깨끗한 새 방에서 다시 시작(가상 명단: 기초 반·관계 포함) ─────────────
  const s2 = { pA: null, pB: null, ctxA: null, ctxB: null, rows: [], x: null, y: null, pre: null, moved: null, hardBefore: null };
  const newClassMap = async () => Object.fromEntries((await serverStudents()).map((v) => [v.id, v.newClass ?? null]));

  await runner.scenario('새 준비 — 새 방·가상 명단(기초 반·관계 포함)·B 초대', async () => {
    for (const c of browser.contexts()) await c.close().catch(() => {});
    await resetEmulators();
    s2.ctxA = await newCtx(); s2.ctxB = await newCtx();
    s2.pA = await s2.ctxA.newPage(); s2.pB = await s2.ctxB.newPage();
    await s2.pA.goto(url(A));
    await s2.pA.getByRole('button', { name: '이 학년 반편성 시작하기' }).click();
    await s2.pA.waitForSelector('[data-screen="sheet"][data-empty="true"]', { timeout: T });
    check(await s2.pA.locator('[data-testid="import-open"].btn--primary').count() === 1, '빈 표: 담당자에게 "명단 가져오기"가 첫 행동(강조 단추)');
    await s2.pA.getByRole('button', { name: '연습용 가상 명단 채우기' }).click();
    await s2.pA.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 136, null, { timeout: T });
    await s2.pA.waitForSelector('[data-save-state="synced"]', { timeout: T });
    await s2.pA.getByRole('button', { name: /담임 초대/ }).click();
    await s2.pA.fill('[data-testid="invite-email"]', B);
    await s2.pA.getByLabel('초대할 선생님 이름').fill(B_NAME);
    await s2.pA.click('[data-testid="invite-add"]');
    await s2.pA.waitForSelector(`[data-member="${B}"]`, { timeout: T });
    await s2.pA.getByRole('button', { name: /담임 초대/ }).click();
    await s2.pB.goto(url(B));
    await s2.pB.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 136, null, { timeout: T });
    s2.rows = await s2.pA.$$eval('tbody tr[data-id]', (trs) => trs.map((tr) => ({
      id: tr.dataset.id, name: tr.querySelector('[data-col="name"]').value,
      prevClass: Number(tr.querySelector('[data-col="prevClass"]').value), number: Number(tr.querySelector('[data-col="number"]').value),
    })));
    const rels = await serverRelations();
    check(rels.length >= 4, 'A·B 같은 표 136명, 가상 관계가 함께 들어감', `관계 ${rels.length}건`);
    await s2.pB.evaluate(() => { window.__noReload = 'B-2'; });
  });

  await runner.scenario('새 ⑨ — 등급을 안 본 학생이 있으면 자동 편성이 꺼지고 이유와 가는 단추가 보임', async () => {
    await gotoTab(s2.pA, 'plan');
    check(new URL(s2.pA.url()).hash === '#plan', '탭이 주소(#plan)와 맞음');
    const run = s2.pA.locator('[data-testid="auto-run"]');
    check(await run.isDisabled(), '자동 편성 단추가 꺼져 있음');
    // 가상 명단은 모두 기초 반이 있다 → 설정을 저장하기 전에도 기본 방식은 "기초 배정안 보정"
    const note = await s2.pA.locator('[data-testid="owner-panel"] .plan-note').first().innerText();
    check(note.includes('기본값(새 학급 5개 · 기초 배정안 보정 · 성적)') && await run.innerText() === '자동 보정', '설정 저장 전 기본값: 기초 반이 모두 있으면 보정 방식·학급 수 = 기초 반 수', note);
    const why = await s2.pA.locator('[data-testid="auto-blockers"]').innerText();
    check(/등급을 아직 안 본 학생이 136명/.test(why) && /이전 1반 \d+명/.test(why), '바로 옆에 이유(안 본 학생 수와 이전 반별 인원)', why.split('\n').slice(0, 3).join(' / '));
    await s2.pA.locator('[data-testid="auto-blockers"]').getByRole('button', { name: '입력 표에서 보기' }).click();
    await s2.pA.waitForSelector('[data-tab="input"]', { timeout: T });
    check(new URL(s2.pA.url()).hash === '#input' && await s2.pA.locator('[data-testid="unseen-only"]').isChecked(), '[입력 표에서 보기] → 입력 표 + "안 본 학생만" 켜짐');
    await s2.pA.goBack();
    await s2.pA.waitForSelector('[data-tab="plan"]', { timeout: T });
    check(true, '뒤로 가기 → 다시 "새 반 보기" 탭');
    await gotoTab(s2.pA, 'input');
  });

  await runner.scenario('새 ② — 담임(B)에게는 담당자 판·명단 가져오기가 없고, SDK로 설정 쓰기를 해도 거부', async () => {
    check(await s2.pB.locator('[data-testid="import-open"]').count() === 0 && await s2.pB.getByRole('region', { name: '담당자 도구' }).count() === 0, 'B 입력 표: 명단 가져오기·담당자 도구 없음');
    await gotoTab(s2.pB, 'plan');
    check(await s2.pB.locator('[data-testid="owner-panel"]').count() === 0 && await s2.pB.locator('[data-testid="auto-run"]').count() === 0
      && await s2.pB.locator('[data-testid="plan-homeroom-note"]').count() === 1, 'B 새 반 보기: 담당자 판·자동 편성·내려받기 없음, 안내 문장만');
    const before = await serverSettings();
    const probe = await s2.pB.evaluate(() => window.__collabProbe('probe-x'));
    check(/permission-denied/.test(probe.updateSettings), 'B 가 SDK 로 편성 설정 쓰기 → 거부', probe.updateSettings);
    check(JSON.stringify(await serverSettings()) === JSON.stringify(before), '서버 설정은 그대로', before);
    for (const r of await serverRelations()) if (r.members.some((m) => m.startsWith('probe-x'))) await adminDelete(`rooms/main/relations/${r.id}`); // 시험 도구가 만든 빈 관계 정리
  });

  await runner.scenario('새 ① — A 가 관계를 넣으면 B 화면 그 학생 줄에 새로고침 없이 보임(중복·반대 관계는 막음)', async () => {
    const rels = await serverRelations();
    const cnt = (id) => rels.filter((r) => r.members.includes(id)).length;
    s2.x = s2.rows.find((r) => r.prevClass === 1 && cnt(r.id) === 0);
    s2.y = s2.rows.find((r) => r.prevClass === 3 && cnt(r.id) === 0);
    const { x, y } = s2;
    await gotoTab(s2.pB, 'input');
    check(await s2.pB.locator(`[data-relbtn="${x.id}"]`).innerText() === '넣기', `B: ${x.name} 관계 칸 "넣기"(아직 없음)`);
    await s2.pA.click(`[data-relbtn="${x.id}"]`);
    await s2.pA.waitForSelector(`[data-rel-for="${x.id}"]`, { timeout: T });
    const search = s2.pA.locator(`[data-rel-for="${x.id}"] [data-testid="rel-search"]`);
    await search.fill(`${y.prevClass}-${y.number}`);
    await search.press('Enter');
    await s2.pA.locator(`[data-rel-for="${x.id}"] [data-testid="rel-add"]`).click();
    await s2.pB.waitForFunction(([a, b]) => document.querySelector(`[data-relbtn="${a}"]`)?.textContent === '1건' && document.querySelector(`[data-relbtn="${b}"]`)?.textContent === '1건', [x.id, y.id], { timeout: T });
    check(await s2.pB.evaluate(() => window.__noReload) === 'B-2', `B: ${x.name}·${y.name} 두 줄 모두 "1건"으로 바뀜(새로고침 없음)`);
    const made = (await serverRelations()).find((r) => r.members.includes(x.id) && r.members.includes(y.id));
    check(made?.type === 'must_separate', '서버에 꼭 다른 반 관계 1건', made);
    await s2.pB.click(`[data-relbtn="${x.id}"]`);
    const shown = await s2.pB.locator(`[data-rel-for="${x.id}"] .rel-item`).innerText();
    check(shown.includes('꼭 다른 반') && shown.includes(y.name), 'B 가 펼치면 "꼭 다른 반 · 상대 이름" 이 보임', shown.split('\n')[0]);
    await s2.pB.keyboard.press('Escape');
    await s2.pB.waitForSelector(`[data-rel-for="${x.id}"]`, { state: 'detached', timeout: T });
    check(await s2.pB.evaluate((id) => document.activeElement?.dataset?.relbtn === id, x.id), 'Esc → 접히고 초점은 관계 칸 단추로');
    // 같은 관계를 다시 넣거나, 반대 관계(꼭 같은 반)를 넣으면 막는다
    await search.fill(`${y.prevClass}-${y.number}`); await search.press('Enter');
    await s2.pA.locator(`[data-rel-for="${x.id}"] [data-testid="rel-add"]`).click();
    const dup = await s2.pA.locator(`[data-rel-for="${x.id}"] .rel-msg[role="alert"]`).innerText({ timeout: T });
    await s2.pA.locator(`[data-rel-for="${x.id}"]`).getByRole('button', { name: '꼭 같은 반' }).click();
    await search.fill(`${y.prevClass}-${y.number}`); await search.press('Enter');
    await s2.pA.locator(`[data-rel-for="${x.id}"] [data-testid="rel-add"]`).click();
    await s2.pA.waitForFunction((id) => /함께 넣을 수 없습니다/.test(document.querySelector(`[data-rel-for="${id}"] .rel-msg`)?.textContent ?? ''), x.id, { timeout: T });
    const opp = await s2.pA.locator(`[data-rel-for="${x.id}"] .rel-msg`).innerText();
    check(/이미 '꼭 다른 반' 관계가 있습니다/.test(dup) && /함께 넣을 수 없습니다/.test(opp), '같은 관계 다시 넣기·반대 관계 넣기는 막고 알림', `${dup} / ${opp}`);
    check((await serverRelations()).filter((r) => r.members.includes(x.id)).length === 1, '서버에는 그대로 1건');
    await s2.pA.keyboard.press('Escape');
  });

  await runner.scenario('새 ③ — 가상 명단으로 자동 보정 → 미리 보기 → 반영 → A·B 꼭 고칠 문제 0건, 변경 수 = 미리 보기', async () => {
    await s2.pA.click('[data-testid="mark-zero"]');
    await s2.pA.locator('.modal').getByRole('button', { name: /명 넣기$/ }).click();
    await s2.pA.waitForFunction(() => /136\/136명/.test(document.querySelector('[data-testid="input-progress"]')?.textContent ?? ''), null, { timeout: T });
    check((await serverStudents()).every((v) => v.grade === 0), "남은 136명을 '0 일반'으로(확인 창) → 서버 등급 모두 0");
    await gotoTab(s2.pA, 'plan');
    await s2.pA.getByRole('button', { name: '기초 배정안 보정(추천)' }).click();
    for (let i = 0; i < 50 && (await serverSettings())?.mode !== 'repair'; i++) await sleep(100);
    check((await serverSettings())?.mode === 'repair', '편성 방식 "기초 배정안 보정" → 바로 저장', await serverSettings());
    // 보정 기준(허용 폭): 접어 둔 상자를 열어 반별 인원 ±1명 → 저장 → 다시 그대로
    const crit = s2.pA.locator('[data-testid="repair-criteria"]');
    check(/반별 인원 그대로 · 남녀 수 그대로/.test(await crit.locator('summary').innerText()), '보정 기준 한 줄 요약(반별 인원 그대로 · 남녀 수 그대로)');
    await crit.locator('summary').click();
    await crit.locator('[aria-labelledby="plan-tol-size"]').getByText('±1명', { exact: true }).click();
    for (let i = 0; i < 50 && (await serverRepair())?.sizeTolerance !== 1; i++) await sleep(100);
    const rep1 = await serverRepair();
    check(rep1?.sizeTolerance === 1 && rep1?.genderTolerance === 0, '보정 기준 "반별 인원 ±1명" → 바로 저장', rep1);
    await s2.pA.waitForFunction(() => /반별 인원 ±1명까지 · 남녀 수 ±1명까지/.test(document.querySelector('[data-testid="repair-criteria"] summary')?.textContent ?? ''), null, { timeout: T });
    check(/남녀 수도 같은 폭/.test(await crit.innerText()), '인원을 넓히면 남녀 수도 함께 넓어진다는 안내');
    await crit.locator('[aria-labelledby="plan-tol-size"]').getByText('그대로', { exact: true }).click();
    for (let i = 0; i < 50 && (await serverRepair())?.sizeTolerance !== 0; i++) await sleep(100);
    check((await serverRepair())?.sizeTolerance === 0, '보정 기준을 다시 "그대로"로');
    await crit.locator('summary').click();
    s2.hardBefore = (await summaryOf(s2.pA)).hard;
    check(s2.hardBefore > 0, '반영 전: 꼭 고칠 문제가 있음', s2.hardBefore);
    const run = s2.pA.locator('[data-testid="auto-run"]');
    await run.waitFor({ timeout: T });
    check(await run.innerText() === '자동 보정' && await run.isEnabled(), '"자동 보정" 단추가 켜짐');
    s2.pre = await newClassMap();
    await run.click();
    await s2.pA.waitForSelector('[data-testid="auto-preview"]', { timeout: 90000 });
    const moved = Number(await s2.pA.getAttribute('[data-testid="auto-preview"]', 'data-moved'));
    const head = (await s2.pA.locator('.plan-preview-head, .plan-preview-head + p').allInnerTexts()).join(' ');
    const minimal = await s2.pA.locator('[data-testid="auto-minimal"]').innerText();
    check(moved > 0 && head.includes(`${moved}명 변경`) && /꼭 고칠 문제 \d+ → 0건/.test(head), '미리 보기: 변경 학생 수 · 꼭 고칠 문제 n → 0건', head);
    check(/가장 적게 옮기는 방법/.test(minimal), '최소 이동 문장(증명 여부에 맞춘 문장)', minimal);
    check(JSON.stringify(await newClassMap()) === JSON.stringify(s2.pre), '미리 보기만으로는 표가 바뀌지 않음');
    await s2.pA.click('[data-testid="auto-apply"]');
    await s2.pA.locator('.modal').getByRole('button', { name: '표에 반영' }).click();
    await s2.pA.waitForFunction(() => document.querySelector('[data-testid="plan-summary"]')?.dataset.hard === '0', null, { timeout: T });
    await s2.pA.waitForSelector('[data-save-state="synced"]', { timeout: T });
    await gotoTab(s2.pB, 'plan');
    await s2.pB.waitForFunction(() => document.querySelector('[data-testid="plan-summary"]')?.dataset.hard === '0', null, { timeout: T });
    check(await s2.pB.locator('[data-testid="tab-problems"]').count() === 0, 'A·B 모두 꼭 고칠 문제 0건(B 탭 이름 옆 숫자도 사라짐)');
    const after = await newClassMap();
    const changed = Object.keys(after).filter((id) => after[id] !== s2.pre[id]).length;
    check(changed === moved, '서버에서 새 반이 바뀐 학생 수 = 미리 보기의 변경 수', { changed, moved });
    s2.moved = moved;
  });

  await runner.scenario('새 ④ — 반영 직후 "되돌리기" → 반영 전 새 반으로', async () => {
    await s2.pA.locator('.undo-toast').getByRole('button', { name: '되돌리기' }).click();
    for (let i = 0; i < 100; i++) { if (JSON.stringify(await newClassMap()) === JSON.stringify(s2.pre)) break; await sleep(100); }
    check(JSON.stringify(await newClassMap()) === JSON.stringify(s2.pre), '서버의 새 반이 반영 전과 같아짐');
    await s2.pB.waitForFunction((n) => document.querySelector('[data-testid="plan-summary"]')?.dataset.hard === String(n), s2.hardBefore, { timeout: T });
    const label = await s2.pB.locator('#tab-plan').getAttribute('aria-label');
    check(label === `새 반 보기, 꼭 고칠 문제 ${s2.hardBefore}건`, 'B 화면도 꼭 고칠 문제가 반영 전 수로 돌아옴(탭 이름 옆 숫자, 읽어 주는 이름 포함)', label);
  });

  await runner.scenario('새 ⑤ — B 가 새 반 칸을 바꾸면 A 의 문제 목록·반별 현황이 따라 바뀜', async () => {
    const { x, y } = s2;
    const xc = Number(await cell(s2.pB, x.id, 'newClass').inputValue());
    const yc = Number(await cell(s2.pB, y.id, 'newClass').inputValue());
    const target = xc === yc ? (xc % 5) + 1 : xc; // 같은 반이면 갈라 놓고, 다른 반이면 같은 반으로
    const sizes0 = await classSizes(s2.pA);
    const hasProblem = (page) => page.$$eval('[data-testid="plan-problems"] .plan-problem', (bs, n) => bs.some((b) => b.textContent.includes(n) && /꼭 다른 반/.test(b.textContent)), y.name);
    const had = await hasProblem(s2.pA);
    await cell(s2.pB, y.id, 'newClass').selectOption(String(target));
    await s2.pA.waitForFunction(([no, n]) => Number(document.querySelector(`[data-testid="class-stats"] tr[data-class-no="${no}"]`)?.dataset.size) === n, [target, sizes0[target] + 1], { timeout: T });
    const sizes1 = await classSizes(s2.pA);
    check(sizes1[yc] === sizes0[yc] - 1 && sizes1[target] === sizes0[target] + 1, `A 반별 현황: 새 ${yc}반 −1, 새 ${target}반 +1`, { before: sizes0, after: sizes1 });
    for (let i = 0; i < 50 && (await hasProblem(s2.pA)) === had; i++) await sleep(100);
    check((await hasProblem(s2.pA)) === (xc !== yc), `A 문제 목록: ${y.name} 의 "꼭 다른 반" 문제가 ${xc !== yc ? '생김' : '사라짐'}`, { had });
    const by = await s2.pA.locator(`td:has([data-cell="${y.id}:newClass"]) [data-testid="cell-by"]`).textContent({ timeout: T });
    check(by.includes(B_NAME), 'A 화면 새 반 칸에 B 가 고쳤다고 보임(입력 표와 같은 방식)', by);
    // 문제 문장을 누르면 그 학생 줄로 간다
    if (xc !== yc) {
      await s2.pA.locator('[data-testid="plan-problems"] .plan-problem', { hasText: y.name }).first().click();
      await s2.pA.waitForSelector(`tr.is-target[data-plan-id]`, { timeout: T });
      check(true, '문제 문장 → 아래 표의 그 학생 줄로 가서 강조');
    }
  });

  await runner.scenario('새 ⑩ — 가상 136명 5→7→5, 반별 점수와 등급 수정·이동·맞교환', async () => {
    const page = s2.pA;
    const changeCount = async k => {
      await page.fill('#plan-class-count', String(k));
      await page.press('#plan-class-count', 'Enter');
      await page.waitForFunction(n => document.querySelectorAll('.plan-stats tbody tr').length === n, k, { timeout: T });
    };
    const apply = async k => {
      await page.click('[data-testid="auto-run"]');
      await page.waitForSelector('[data-testid="auto-preview"]', { timeout: 90000 });
      if (k === 7) {
        const preview = await page.locator('[data-testid="auto-preview"]').innerText();
        check(preview.includes('기초 배정에서 38명 변경') && preview.includes('적어도 38명') &&
          preview.includes('가장 적게 옮기는 방법임을 확인'), '정원 하한에 도달한 절충 미리 보기와 최소 이동 확인');
      }
      await page.click('[data-testid="auto-apply"]');
      await page.locator('.modal').getByRole('button', { name: '표에 반영' }).click();
      await page.waitForSelector('[data-testid="auto-preview"]', { state: 'detached', timeout: T });
      await page.waitForSelector('[data-save-state="synced"]', { timeout: T });
      const sizes = Object.values(await classSizes(page));
      const summary = await summaryOf(page);
      check(sizes.length === k && sizes.every(n => n >= Math.floor(136/k) && n <= Math.ceil(136/k))
        && summary.assigned === 136 && summary.hard === 0, `${k}개 반 정원과 필수 조건 충족`, sizes);
    };
    const scores = async (rows, label) => {
      const expected = Array.from({ length: 7 }, (_, i) => {
        const grades = rows.filter(r => r.newClass === i + 1).map(r => r.grade);
        const sum = list => list.reduce((a, b) => a + b, 0);
        return [sum(grades.filter(g => g < 0)), sum(grades.filter(g => g > 0)), sum(grades)];
      });
      await page.waitForFunction(want => want.every((values, i) => {
        const row = document.querySelector(`.plan-stats tr[data-class-no="${i+1}"]`);
        return ['neg', 'pos', 'total'].every((key, j) => Number(row?.dataset[key]) === values[j]);
      }), expected, { timeout: T });
      const actual = await page.$$eval('.plan-stats tbody tr', trs => trs.map(tr => [...tr.cells].slice(-3).map(td => td.textContent)));
      const signed = expected.map(row => row.map(n => n > 0 ? '+' + n : String(n)));
      check(JSON.stringify(actual) === JSON.stringify(signed), label);
    };
    await gotoTab(page, 'input');
    await page.uncheck('[data-testid="unseen-only"]');
    const initial = (await serverStudents()).slice(0, 6);
    for (const [i, grade] of [-3, -2, -1, 1, 2, 3].entries()) await cell(page, initial[i].id, 'grade').selectOption(String(grade));
    await page.waitForSelector('[data-save-state="synced"]', { timeout: T });
    await gotoTab(page, 'plan');
    await changeCount(7);
    const notice = await page.locator('[data-testid="resize-notice"]').innerText();
    check(notice.includes('19~20명') && notice.includes('38명') && await page.locator('[data-testid="auto-run"]').innerText() === '학급 수 변경 재편성', '정원·최소 인원 안내와 재편성 단추');
    check((await summaryOf(page)).hard > 0 && !await page.locator('[data-testid="plan-ok"]').count()
      && (await page.locator('[data-testid="plan-problems"]').innerText()).includes('새 7반에 배정된 학생이 없습니다'), '빈 반이 필수 문제로 표시됨');
    const level = name => page.locator('[data-testid="resize-level"]').getByRole('button', { name, exact: true });
    check(await level('절충').getAttribute('aria-pressed') === 'true', '기본값은 절충');
    await page.click('[data-testid="auto-run"]');
    await page.waitForSelector('[data-testid="auto-preview"]', { timeout: 90000 });
    const ranges = await page.locator('[data-testid="resize-ranges"]').innerText();
    check(['인원', '남', '여', '음의 합계', '양의 합계', '총합', '평균', '이전 반 출신'].every(key => ranges.includes(key)), '미리 보기에서 반별 지표 차이 확인');
    await level('균형 먼저').click();
    check(!await page.locator('[data-testid="auto-preview"]').count(), '단계 변경으로 이전 미리 보기 지움');
    await page.click('[data-testid="auto-run"]');
    await page.waitForSelector('[data-testid="auto-preview"]', { timeout: 90000 });
    const history = await page.locator('[data-testid="resize-history"]').innerText();
    const balanced = Number(history.match(/균형 먼저 (\d+)명/)?.[1]);
    check(history.includes('절충 38명') && balanced > 38 &&
      (await page.locator('[data-testid="auto-preview"]').innerText()).includes('기초 배정에서 ' + balanced + '명 변경'),
      '두 단계의 이동 수가 다르고 비교할 수 있음', history);
    await level('절충').click();
    await apply(7);
    const done = await page.locator('[data-testid="resize-notice"]').innerText();
    check(done.includes('이미 7개 반') && done.includes('38명 변경') && !done.includes('적어도'), '반영 뒤 완료 안내');
    const rows = await serverStudents();
    const blank = rows.find(r => r.newClass === 7);
    await cell(page, blank.id, 'newClass').selectOption('');
    await page.waitForSelector('[data-testid="plan-summary"][data-assigned="135"]', { timeout: T });
    check(!await page.locator('[data-testid="plan-ok"]').count() && (await summaryOf(page)).hard === 0 &&
      (await page.locator('[data-testid="plan-summary"]').innerText()).includes('아직 새 반이 없는 학생 1명'), '미배정은 문제 없음 표시 대신 따로 안내');
    await cell(page, blank.id, 'newClass').selectOption('7');
    await page.waitForSelector('[data-testid="plan-ok"]', { timeout: T });
    await scores(rows, '반별 점수 세 열과 부호가 서버 자료와 일치');
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    const fits = await page.$eval('.plan-stats', el => {
      const wrap = el.parentElement;
      return wrap.getBoundingClientRect().right <= innerWidth && wrap.scrollWidth > wrap.clientWidth && getComputedStyle(wrap).overflowX === 'auto';
    });
    await page.setViewportSize(viewport);
    check(fits, '390px 화면에서 표 안에서만 가로로 스크롤 가능');
    const a = rows.find(r => r.grade === -3);
    const b = rows.find(r => r.newClass !== a.newClass && r.grade === 0);
    const from = a.newClass, to = b.newClass;
    await gotoTab(s2.pB, 'input');
    await cell(s2.pB, a.id, 'grade').selectOption('3');
    a.grade = 3;
    await scores(rows, '다른 담임이 등급을 고치면 해당 반 점수 갱신');
    const move = async (r, n) => {
      await cell(page, r.id, 'newClass').selectOption(String(n));
      r.newClass = n;
      await page.waitForSelector('[data-save-state="synced"]', { timeout: T });
    };
    await move(a, to);
    await scores(rows, '이동 직후 두 반 점수 갱신');
    await move(a, from);
    await move(b, from);
    await move(a, to);
    await scores(rows, '새 반 칸 맞교환 직후 두 반 점수 갱신');
    await changeCount(5);
    check((await page.locator('[data-testid="plan-summary"]').innerText()).includes('학급 수 범위를 벗어난 학생') &&
      !await page.locator('[data-testid="plan-ok"]').count(), '범위 밖 새 반을 따로 안내');
    // 기초 반은 처음부터 5개이므로 5개로 돌아오면 기존 보정으로 처리한다.
    check(await page.locator('[data-testid="auto-run"]').innerText() === '자동 보정' && (await summaryOf(page)).hard > 0, '범위 밖 새 반은 필수 문제, 기초 5개 반 보정으로 복귀');
    await apply(5);
  });

  await runner.scenario('새 ⑪ — 균형 선택은 보정에서 숨고, 바꾸면 다시 계산하고 새로 열면 초기화', async () => {
    const page = s2.pA;
    const box = page.getByTestId('balance-emphasis');
    const summary = box.locator('summary');
    const run = page.getByTestId('auto-run');
    const preview = page.getByTestId('auto-preview');
    check(await page.getByTestId('repair-criteria').isVisible() && !await box.count(), '같은 학급 수 보정에는 보정 기준만 보임');
    await page.getByRole('button', { name: '전체 자동 편성' }).click();
    await summary.waitFor();
    check((await summary.innerText()).includes('모두 보통') && !await box.evaluate(el => el.open), '기본값은 모두 보통, 상자는 접힘');
    await summary.click();
    check(!await box.locator('#emphasis-academic').count(), '성적이 없으면 성적 선택 숨김');
    await run.click();
    await preview.waitFor();
    await box.getByRole('group', { name: '지도 부담' }).getByText('보통').press('ArrowRight');
    check(!await preview.count() && (await summary.innerText()).includes('지도 부담 강하게'), '키보드로 바꾸면 요약 갱신과 미리 보기 초기화');
    await run.click();
    await preview.waitFor();
    check(await preview.locator('table.plan-ranges td').count() === 8, '다시 계산하면 반별 차이 여덟 칸');
    await page.reload();
    await summary.waitFor();
    check((await summary.innerText()).includes('모두 보통') && !await preview.count(), '새로 열면 선택이 초기화됨');
  });

  await runner.scenario('새 ⑥ — 전체 자동 편성(등급을 다 채운 뒤) → 반별 인원이 정원 안', async () => {
    await s2.pA.getByRole('button', { name: '전체 자동 편성' }).click();
    for (let i = 0; i < 50 && (await serverSettings())?.mode !== 'full'; i++) await sleep(100);
    const note = await s2.pA.locator('.plan-run').innerText();
    check(/처음부터 다시 짜므로/.test(note), '새 반이 이미 있을 때 "처음부터 다시 짠다"고 미리 알림');
    const run = s2.pA.locator('[data-testid="auto-run"]');
    check(await run.innerText() === '자동 편성', '"자동 편성" 단추');
    await run.click();
    await s2.pA.waitForSelector('[data-testid="auto-preview"]', { timeout: 90000 });
    await s2.pA.click('[data-testid="auto-apply"]');
    await s2.pA.locator('.modal').getByRole('button', { name: '표에 반영' }).click();
    await s2.pA.waitForSelector('[data-testid="auto-preview"]', { state: 'detached', timeout: T });
    await s2.pA.waitForSelector('[data-save-state="synced"]', { timeout: T });
    const lo = Math.floor(136 / 5), hi = Math.ceil(136 / 5);
    await s2.pA.waitForFunction(([a, b]) => [...document.querySelectorAll('[data-testid="class-stats"] tr[data-class-no]')].every((tr) => Number(tr.dataset.size) >= a && Number(tr.dataset.size) <= b), [lo, hi], { timeout: T });
    const sizes = await classSizes(s2.pA);
    const sum = await summaryOf(s2.pA);
    const server = await serverStudents();
    const per = {}; for (const v of server) per[v.newClass] = (per[v.newClass] ?? 0) + 1;
    check(Object.values(sizes).every((n) => n >= lo && n <= hi) && sum.assigned === 136 && sum.hard === 0, `반별 인원 ${lo}~${hi}명 안, 136명 모두 배정, 꼭 고칠 문제 0건`, sizes);
    const norm = (o) => JSON.stringify(Object.entries(o).map(([k, v]) => [String(k), v]).sort());
    check(norm(per) === norm(sizes), '서버의 반별 인원 = 화면 반별 현황', per);
  });

  await runner.scenario('새 ⑧ — 교사용·게시용 엑셀 내려받기 파일을 다시 읽으면 표와 같고, 게시용에는 등급·성적이 없음', async () => {
    const server = await serverStudents();
    const key = (name, prev, num) => `${name}|${prev}|${num}`;
    const want = new Map(server.map((v) => [key(v.name, v.prevClass, v.number), v.newClass]));
    const screen = Object.fromEntries(await s2.pA.$$eval('[data-cell$=":newClass"]', (els) => els.map((e) => [e.dataset.cell.split(':')[0], Number(e.value)])));
    check(server.every((v) => screen[v.id] === v.newClass), '화면의 새 반 칸 = 서버(내려받기 비교 기준)');
    const grab = async (testid) => {
      const [dl] = await Promise.all([s2.pA.waitForEvent('download', { timeout: T }), s2.pA.click(`[data-testid="${testid}"]`)]);
      const file = path.join(OUT, `sheet_${testid}.xlsx`);
      await dl.saveAs(file);
      const book = XLSX.read(fs.readFileSync(file));
      const grid = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, defval: '', raw: true });
      fs.rmSync(file, { force: true });
      return { name: dl.suggestedFilename(), grid };
    };
    await s2.pA.check('[data-testid="export-grade"]');
    const t = await grab('export-teacher');
    const p = await grab('export-public');
    const same = (grid) => {
      const h = grid[0];
      const ix = (label) => h.indexOf(label);
      const body = grid.slice(1);
      return body.length === 136 && body.every((r) => want.get(key(r[ix('이름')], r[ix('이전 반')], r[ix('이전 번호')])) === r[ix('새 반')]);
    };
    check(same(t.grid) && t.grid[0].includes('등급') && t.grid[0].includes('기초 반'), `교사용(${t.name}): 136줄 모두 표의 새 반과 같음, 등급·기초 반 열 있음`, t.grid[0]);
    check(same(p.grid) && JSON.stringify(p.grid[0]) === JSON.stringify(['새 반', '새 번호', '이름', '성별', '이전 반', '이전 번호']), `게시용(${p.name}): 136줄 모두 표와 같음, 여섯 열뿐`, p.grid[0]);
    check(!/등급|성적|석차|메모|관계|기초/.test(JSON.stringify(p.grid[0])), '게시용에 등급·성적·메모·관계·기초 반 없음');
  });

  await runner.scenario('새 ⑦ — 엑셀 파일 가져오기 → 미리 보기 → 채우기, 오류 있는 파일은 채우기 단추가 꺼짐', async () => {
    await gotoTab(s2.pA, 'input');
    await s2.pA.click('[data-testid="import-open"]');
    await s2.pA.waitForSelector('[data-testid="import-panel"]', { timeout: T });
    const xmime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const bad = xlsxBuffer([[1, 1, '오류가상가', '남'], [1, 1, '오류가상나', '여']]);
    await s2.pA.setInputFiles('[data-testid="import-panel"] input[type=file]', { name: '오류명단(가상).xlsx', mimeType: xmime, buffer: bad });
    await s2.pA.waitForSelector('[data-testid="import-preview"]', { timeout: T });
    const errs = await s2.pA.locator('[data-testid="import-errors"]').innerText();
    check(await s2.pA.getAttribute('[data-testid="import-preview"]', 'data-ok') === 'false' && await s2.pA.locator('[data-testid="import-replace"]').isDisabled(), '오류 있는 파일: 미리 보기 + 오류 목록, 채우기 단추 꺼짐', errs.split('\n')[0]);
    const good = xlsxBuffer([[1, 1, '가져온가상가', '남'], [1, 2, '가져온가상나', '여'], [1, 3, '가져온가상다', '여'], [2, 1, '가져온가상라', '남'], [2, 2, '가져온가상마', '여'], [2, 3, '가져온가상바', '남']]);
    await s2.pA.setInputFiles('[data-testid="import-panel"] input[type=file]', { name: '명단(가상).xlsx', mimeType: xmime, buffer: good });
    await s2.pA.waitForSelector('[data-testid="import-preview"][data-ok="true"]', { timeout: T });
    const sum = await s2.pA.locator('[data-testid="import-summary"]').innerText();
    check(/학생 6명/.test(sum) && /1반 3명, 2반 3명/.test(sum), '바른 파일: 미리 보기(학생 수·반별 인원)', sum);
    await s2.pA.click('[data-testid="import-replace"]');
    await s2.pA.locator('.modal').getByRole('button', { name: '지우고 새로 채우기' }).click();
    for (const pg of [s2.pA, s2.pB]) {
      await gotoTab(pg, 'input');
      await pg.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 6, null, { timeout: T });
    }
    await s2.pA.waitForSelector('[data-save-state="synced"]', { timeout: T });
    const names = (await serverStudents()).map((v) => v.name).sort();
    check(names.length === 6 && names.every((n) => n.startsWith('가져온가상')) && (await serverRelations()).length === 0, 'A·B 표와 서버 모두 가져온 6명(기존 명단·관계는 지워짐)', names);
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

  const COND = ['조건 1', '조건 2', '조건 3', '조건 4', '조건 5', '조건 6', '조건 7', '덤', '화면', '부가',
    '새 준비', '새 ①', '새 ②', '새 ③', '새 ④', '새 ⑤', '새 ⑥', '새 ⑦', '새 ⑧', '새 ⑨', '새 ⑩', '새 ⑪'];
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
