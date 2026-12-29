// shared_sheet.spec.mjs — 공동 편집 표 합격 조건 1~7 + 2단계 화면(탭 "학생 입력"/"반편성 결과") 새 시험 ①~⑨ 자동 시험(합성 자료만).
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
    ...(d.fields?.splitAt ? { splitAt: Number(d.fields.splitAt.integerValue) } : {}),
  }));
}
async function serverSettings() {
  const r = await fetch(`${DOCS}/rooms/main`, { headers: { Authorization: 'Bearer owner' } });
  const f = (await r.json()).fields?.settings?.mapValue?.fields;
  return f ? Object.fromEntries(Object.entries(f).filter(([key, v]) => key === 'emphasis' || !('mapValue' in v))
    .map(([k, v]) => [k, k === 'emphasis' ? Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([key, level]) => [key, decode(level)])) : decode(v)])) : null;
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
/** 탭 바꾸기("학생 입력" = input / "반편성 결과" = plan). 주소 해시도 따라 바뀐다. */
async function gotoTab(page, tab, { overview = true } = {}) {
  await page.click(`#tab-${tab}`);
  await page.waitForSelector(`[data-tab="${tab}"]`, { timeout: T });
  // 기존 시나리오는 반별 통계와 담당자 도구를 펼친 상태에서 진행한다.
  if (tab === 'plan' && overview && await page.locator('.plan-focused .plan-focus').isVisible()) {
    await page.locator('.plan-focus').click();
  }
}

// ── 새 화면 틀(2026-12-18: 한 줄 머리 · 담당자 도구 서랍 · 편성 기준 서랍 · 내보내기 대화상자 · 보드/표 전환)에 맞춘 도우미 ──
// 화면 구조가 바뀌면 이 묶음만 고친다. 시험의 단언(무엇을 확인하는지)은 이 도우미와 상관없이 그대로다.
const UI = {
  ownerDrawer: '[role="dialog"][aria-label="담당자 도구"]',
  planSettingsDrawer: '[role="dialog"][aria-label="편성 기준"]',
  exportDialog: '.sheet-dialog:has([data-testid="export-teacher"])',
  ownerToolsBtn: (p) => p.locator('.sheet-header').getByRole('button', { name: '담당자 도구', exact: true }),
  inviteToggle: (p) => p.locator('[role="dialog"][aria-label="담당자 도구"]').getByRole('button', { name: /^담임 초대/ }),
  planSettingsBtn: (p) => p.locator('[data-testid="owner-panel"]').getByRole('button', { name: '편성 기준', exact: true }),
  exportBtn: (p) => p.locator('[data-testid="owner-panel"]').getByRole('button', { name: '내보내기', exact: true }),
  planViewTable: (p) => p.locator('.plan-main [aria-label="보기 방식"]').getByRole('button', { name: '표', exact: true }),
  sideTab: (p, name) => p.locator('.plan-side-tabs').getByRole('button', { name, exact: true }),
};
/** 겹쳐 뜬 판(서랍·대화상자)이 열려 있으면 Esc 로 닫고 사라질 때까지 기다린다. */
async function closeOverlay(page, sel) {
  if (!(await page.locator(sel).count())) return;
  await page.keyboard.press('Escape');
  await page.waitForSelector(sel, { state: 'detached', timeout: T });
}
/** 머리의 [담당자 도구] → 오른쪽 서랍(명단 가져오기·담임 초대·학생 추가·가상 명단·모두 지우기). */
async function openOwnerTools(page) {
  if (await page.locator(UI.ownerDrawer).count()) return;
  await UI.ownerToolsBtn(page).click();
  await page.waitForSelector(UI.ownerDrawer, { timeout: T });
}
const closeOwnerTools = (page) => closeOverlay(page, UI.ownerDrawer);
/** 담당자 도구 서랍의 "담임 초대" 칸을 펼친다(이메일 칸이 보일 때까지). */
async function openInvite(page) {
  await openOwnerTools(page);
  if (await page.locator('[data-testid="invite-email"]').count()) return;
  await UI.inviteToggle(page).click();
  await page.waitForSelector('[data-testid="invite-email"]', { timeout: T });
}
/** 반편성 결과의 [편성 기준] → 서랍(새 학급 수·편성 방식·성적 종류·보정 기준). */
async function openPlanSettings(page) {
  if (await page.locator(UI.planSettingsDrawer).count()) return;
  await UI.planSettingsBtn(page).click();
  await page.waitForSelector(UI.planSettingsDrawer, { timeout: T });
}
const closePlanSettings = (page) => closeOverlay(page, UI.planSettingsDrawer);
/** 반편성 결과의 [내보내기] → 대화상자(교사용·게시용 엑셀). */
async function openExport(page) {
  if (await page.locator('[data-testid="export-teacher"]').count()) return;
  await UI.exportBtn(page).click();
  await page.waitForSelector('[data-testid="export-teacher"]', { timeout: T });
}
const closeExport = (page) => closeOverlay(page, UI.exportDialog);
/** 반편성 결과를 [보드 | 표] 중 "표"로(새 반 칸 <select data-cell="id:newClass"> 가 있는 보기). 고른 보기는 그 브라우저에 기억된다. */
async function showPlanTable(page) {
  if (await page.locator('[data-testid="plan-students"]').count()) return;
  await UI.planViewTable(page).click();
  await page.waitForSelector('[data-testid="plan-students"]', { timeout: T });
}
/** 반편성 결과 오른쪽 검토 판의 칸 고르기("문제" / "옮기기" / "자동 편성"). */
async function showSide(page, name) {
  const b = UI.sideTab(page, name);
  if (!await b.isVisible()) {
    await page.locator('.plan-main, .plan-review-tools').getByRole('button', {
      name: name === '자동 편성' ? '자동 편성 결과' : name, exact: true,
    }).click();
  }
  if (await b.getAttribute('aria-pressed') !== 'true') await b.click();
}
/** 확인 창(.modal)의 단추 누르기. */
const confirmModal = (page, name) => page.locator('.modal').getByRole('button', { name, exact: true }).click();
/** 성적이 없는 명단은 성적 열을 숨긴다 → 성적 칸을 고치는 시험 전에 [성적 열 보이기](이 브라우저에 기억됨). */
async function ensureScoreColumn(page) {
  if (await page.locator('[data-col="score"]').count()) return;
  await page.getByRole('button', { name: /^(성적|석차) 열 보이기$/ }).click();
  await page.waitForSelector('[data-col="score"]', { timeout: T });
}
const summaryOf = (page) => page.$eval('[data-testid="plan-summary"]', (el) => ({ hard: Number(el.dataset.hard), prefer: Number(el.dataset.prefer), assigned: Number(el.dataset.assigned) }));
const classSizes = (page) => page.$$eval('[data-testid="class-stats"] tr[data-class-no]', (trs) => Object.fromEntries(trs.map((tr) => [tr.dataset.classNo, Number(tr.dataset.size)])));
/** 가상 엑셀 파일(시험이 만든다). rows = [[반, 번호, 이름, 성별], …] */
function xlsxBuffer(rows, header = ['반', '번호', '이름', '성별'], more = {}) {
  const wb = XLSX.utils.book_new();
  for (const [name, table] of Object.entries({ 학년명단: [header, ...rows], ...more })) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(table), name);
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
    await openInvite(st.pA); // 머리의 [담당자 도구] 서랍 → 담임 초대
    await st.pA.fill('[data-testid="invite-email"]', B);
    await st.pA.getByLabel('초대할 선생님 이름').fill(B_NAME);
    await st.pA.click('[data-testid="invite-add"]');
    await st.pA.waitForSelector(`[data-member="${B}"]`, { timeout: T });
    check(true, 'A: B 이메일 초대');
    check(await st.pA.locator('[data-testid="invite-howto"]').innerText().then((t) => t.includes('메일은 보내지지 않습니다')) && (await st.pA.inputValue('[data-testid="invite-url"]')) === `${server.origin}/`,
      'A: 초대 칸에 "메일은 보내지지 않음 + 알려 줄 주소" 안내(물음표 뒤 시험용 표시는 뺀 주소)');
    await closeOwnerTools(st.pA);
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
    // 두 화면 모두 성적 열이 보이는 상태에서 고친다.
    await ensureScoreColumn(st.pA); await ensureScoreColumn(st.pB);
    // 두 문맥이 미리 칸을 눌러 둔 뒤 같은 순간 Enter
    await cell(st.pA, s3.id, 'score').click(); await cell(st.pA, s3.id, 'score').fill('91');
    await cell(st.pB, s4.id, 'score').click(); await cell(st.pB, s4.id, 'score').fill('78.5');
    await Promise.all([cell(st.pA, s3.id, 'score').press('Enter'), cell(st.pB, s4.id, 'score').press('Enter')]);
    for (const p of [st.pA, st.pB]) { await waitValue(p, s3.id, 'score', '91'); await waitValue(p, s4.id, 'score', '78.5'); }
    check(true, '두 화면 모두 3번째 학생 성적 91 · 4번째 학생 성적 78.5');
    const [v3, v4] = [await serverStudent(s3.id), await serverStudent(s4.id)];
    check(v3.score === 91 && v3.updatedBy === A && v4.score === 78.5 && v4.updatedBy === B, '서버에도 둘 다 남음', { s3: v3.score, s4: v4.score });

    // 새 반 칸은 둘째 탭("반편성 결과")의 "표" 보기에 있다. 지금 값과 다른 반을 골라야 실제 저장이 일어난다(가상 명단은 새 반 = 기초 반으로 시작).
    await gotoTab(st.pB, 'plan'); await showPlanTable(st.pB);
    const cur5 = Number(await cell(st.pB, s5.id, 'newClass').inputValue());
    st.newClass5 = String((cur5 % 5) + 1);
    await cell(st.pA, s5.id, 'note').click(); await cell(st.pA, s5.id, 'note').fill('A 메모(가상)');
    await Promise.all([cell(st.pA, s5.id, 'note').press('Enter'), cell(st.pB, s5.id, 'newClass').selectOption(st.newClass5)]);
    await waitValue(st.pA, s5.id, 'note', 'A 메모(가상)'); await waitValue(st.pB, s5.id, 'newClass', st.newClass5);
    await gotoTab(st.pA, 'plan'); await showPlanTable(st.pA); await waitValue(st.pA, s5.id, 'newClass', st.newClass5);
    await openPlanSettings(st.pA);
    await st.pA.locator(UI.planSettingsDrawer).getByRole('button', { name: '성적(높을수록 좋음)' }).click();
    await closePlanSettings(st.pA);
    await st.pA.getByLabel('정렬', { exact: true }).selectOption({ label: '성적 높은 순' });
    await st.pA.locator('.plan-main [aria-label="보기 방식"]').getByRole('button', { name: '보드', exact: true }).click();
    const card = id => st.pA.locator(`.student-card[data-plan-id="${id}"]`);
    check(await card(s3.id).locator('.card-score').innerText() === '91' && await card(s4.id).locator('.card-score').innerText() === '78.5'
      && (await card(s4.id).getAttribute('aria-label')).includes('성적 78.5'), '성적 보드에서 정수와 소수 한 자리 표시');
    await showPlanTable(st.pA);
    await gotoTab(st.pB, 'input'); await waitValue(st.pB, s5.id, 'note', 'A 메모(가상)');
    await gotoTab(st.pA, 'input');
    const v5 = await serverStudent(s5.id);
    check(v5.note === 'A 메모(가상)' && v5.newClass === Number(st.newClass5) && v5.updatedBy, '같은 학생의 서로 다른 칸(메모·새 반)도 둘 다 남음(두 화면·서버)', { note: v5.note, newClass: v5.newClass });

    // 학생 20명을 A·B 가 번갈아 한꺼번에(서로 다른 학생)
    const pairs = await Promise.all(st.rows.slice(10, 30).map(async ({ id }, i) => {
      const input = cell(i % 2 ? st.pB : st.pA, id, 'grade');
      const grade = Number(await input.inputValue());
      return { id, input, next: grade === 3 ? -3 : grade + 1 };
    }));
    await Promise.all(pairs.map(({ input, next }) => input.selectOption(String(next))));
    for (const { id, next } of pairs) for (const p of [st.pA, st.pB]) await waitValue(p, id, 'grade', String(next));
    const vals = await Promise.all(pairs.map((s) => serverStudent(s.id)));
    check(vals.every((v, i) => v.grade === pairs[i].next), `A·B 가 번갈아 동시에 고친 ${pairs.length}명 등급이 두 화면과 서버에 모두 남음`);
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
    const original = (await serverStudent(s8.id)).score;
    await sc.click(); await sc.fill('1500'); await sc.press('Enter');
    const msg = await st.pB.locator(`td:has([data-cell="${s8.id}:score"]) .cell-error`).textContent({ timeout: T });
    check(/0~1000/.test(msg) && await sc.getAttribute('aria-invalid') === 'true', '잘못된 성적(1500) → 그 칸에 쉬운 말로 알림', msg);
    await sleep(300);
    check((await serverStudent(s8.id)).score === original, '잘못된 값은 서버에 저장되지 않음');
    await sc.press('Escape');
    check(await st.pB.locator(`td:has([data-cell="${s8.id}:score"]) .cell-error`).count() === 0 && await sc.inputValue() === String(original), 'Esc → 알림이 사라지고 원래 값으로');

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
      await gotoTab(p, 'plan'); await showPlanTable(p); // 새 반 칸은 "반편성 결과" 탭의 "표" 보기(새 문맥이라 보기 선택은 다시)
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

    // 명단에서 B 빼기(담당자 화면의 [담당자 도구] 서랍 → 담임 초대)
    await openInvite(st.pA);
    await st.pA.locator(`[data-member="${B}"] button`).click();
    await st.pA.waitForSelector(`[data-member="${B}"]`, { state: 'detached', timeout: T });
    check(true, 'A 가 B 를 명단에서 뺌');
    await closeOwnerTools(st.pA);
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
    await openInvite(s2.pA);
    await s2.pA.fill('[data-testid="invite-email"]', B);
    await s2.pA.getByLabel('초대할 선생님 이름').fill(B_NAME);
    await s2.pA.click('[data-testid="invite-add"]');
    await s2.pA.waitForSelector(`[data-member="${B}"]`, { timeout: T });
    await closeOwnerTools(s2.pA);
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

  await runner.scenario('반편성 — 전체 명단에서 반 제목으로 확대하고 선택·정렬·검색을 유지한다', async () => {
    const page = s2.pA;
    const before = await serverStudents();
    const assigned = (list) => list.map((s) => [s.id, s.newClass]).sort(([a], [b]) => a.localeCompare(b));
    await gotoTab(page, 'plan', { overview: false });
    const board = page.locator('.plan-focused .class-board');
    const card = board.locator('.student-card');
    check(await card.count() === 136 && !await page.locator('.roster-tabs').count(), '기본 화면은 모든 반의 명단');
    const id = await card.first().getAttribute('data-plan-id');
    const who = before.find((s) => s.id === id);
    await card.first().click();
    await board.locator(`[data-zoom-class="${who.newClass}"]`).click();
    const one = page.locator('.roster-tabs');
    check(await card.count() === before.filter((s) => s.newClass === who.newClass).length &&
      await board.locator('.is-picked-a').count() === 1, '반 제목은 배정하지 않고 선택한 학생의 반만 확대');
    await one.locator('[aria-pressed="false"]').first().click();
    check(await page.locator('.plan-main-foot .roster-move').isVisible(), '다른 반을 열어도 학생 선택을 유지');
    await page.getByRole('button', { name: '선택 해제', exact: true }).click();
    const sort = page.getByLabel('정렬', { exact: true });
    await sort.selectOption('name');
    const search = page.getByLabel('학생 검색', { exact: true });
    await search.fill(`${who.prevClass}-${who.number}`);
    await board.locator(`[data-plan-id="${id}"]`).waitFor();
    await page.getByLabel('이름만 보기').check();
    check(!await board.locator('.card-score, .card-grade').count(), '이름만 보기에는 등급·석차를 표시하지 않음');
    await page.getByLabel('이름만 보기').uncheck();
    await page.locator('.plan-main [aria-label="보기 방식"]').getByRole('button', { name: '보드', exact: true }).click();
    check(await card.count() === 1 && await sort.inputValue() === 'name', '전체 보드에 검색·정렬 유지');
    await page.locator('.roster-results button').click();
    check(await card.count() === 136 && JSON.stringify(assigned(before)) === JSON.stringify(assigned(await serverStudents())),
      '반 확대·전환·표시 변경은 공동 배정을 건드리지 않음');
    await gotoTab(page, 'input');
  });

  await runner.scenario('반편성 — 가상 명단의 석차, 새 반 안 정렬과 입력 탭 숨김 연동', async () => {
    const page = s2.pA;
    const students = await serverStudents();
    const byId = new Map(students.map(s => [s.id, s]));
    check((await serverSettings())?.scoreKind === 'rank' && students.length === 136 &&
      students.map(s => s.score).sort((a, b) => a - b).every((v, i) => v === i + 1), '가상 명단 채우기 직후 석차 1~136등 저장');
    await gotoTab(page, 'plan');
    const board = page.locator('.plan-main [aria-label="보기 방식"]').getByRole('button', { name: '보드', exact: true });
    await board.click();
    const cards = await page.locator('.student-card').evaluateAll(els => els.map(el => ({
      id: el.dataset.planId, text: el.querySelector('.card-score')?.textContent, title: el.title, label: el.getAttribute('aria-label'),
    })));
    check(cards.length === 136 && cards.every(c => c.text === `${byId.get(c.id).score}등` &&
      c.title.includes(`석차 ${c.text}`) && c.label === c.title), '카드와 읽기용 설명에 학생별 석차 표시');
    const sort = page.getByLabel('정렬', { exact: true });
    await sort.selectOption({ label: '등급 낮은 순' });
    const lanes = await page.locator('.class-lane').evaluateAll(els => els.map(el => ({
      no: Number(el.dataset.classNo), ids: [...el.querySelectorAll('.student-card')].map(c => c.dataset.planId),
    })));
    check(lanes.length === 5 && lanes.every(({ no, ids }) => {
      const group = students.filter(s => s.newClass === no);
      return ids.length === group.length && ids.every(id => byId.get(id).newClass === no)
        && byId.get(ids[0]).grade === Math.min(...group.map(s => s.grade));
    }), '각 새 반 첫 카드는 그 반 최저 등급');
    await showPlanTable(page);
    const rank = page.getByTestId('plan-students').getByRole('columnheader', { name: '석차', exact: true });
    check(await rank.isVisible() && await sort.inputValue() === 'gradeLow', '표에도 석차 열과 정렬 유지');
    await sort.selectOption({ label: '석차 앞선 순' });
    const sorted = await page.locator('.plan-sheet tbody').evaluateAll(groups =>
      groups.map(g => [...g.querySelectorAll('[data-plan-id]')].map(tr => tr.dataset.planId)));
    check(sorted.length === 5 && sorted.every(ids => ids.every((id, i) => !i || byId.get(ids[i - 1]).score < byId.get(id).score)), '표에서 각 반 석차순');
    await gotoTab(page, 'input');
    await page.getByRole('button', { name: '석차 열 숨기기' }).click();
    await gotoTab(page, 'plan');
    check(await rank.count() === 0 && await sort.locator('option[value="score"]').count() === 0 && await sort.inputValue() === 'seat', '입력에서 숨기면 석차 열·정렬도 사라짐');
    await board.click();
    check(await page.locator('.student-card').count() === 136 && await page.locator('.card-score, .student-card[title*="석차"], .student-card[aria-label*="석차"]').count() === 0, '보드와 읽기용 설명에서도 석차 숨김');
    await gotoTab(page, 'input');
    await page.getByRole('button', { name: '석차 열 보이기' }).click();
  });

  await runner.scenario('학교생활 −4 — 학생 상세에서 선택, 반별 합계와 새로고침 후 저장 확인', async () => {
    const page = s2.pA;
    const { id, newClass } = (await serverStudents()).find(s => s.grade === 0);
    await gotoTab(s2.pB, 'plan');
    const row = s2.pB.locator(`[data-testid="class-stats"] tr[data-class-no="${newClass}"]`);
    const [neg, total] = await row.evaluate(tr => [Number(tr.dataset.neg), Number(tr.dataset.total)]);
    await page.click(`[data-relbtn="${id}"]`);
    await page.getByRole('button', { name: '−4 특별 지도 필요', exact: true }).click();
    await waitValue(page, id, 'grade', '-4');
    const pill = page.locator(`tr[data-id="${id}"] .grade-pill-num`);
    check(await pill.innerText() === '−4', '입력 표에 −4가 표시됨');
    await s2.pB.waitForSelector(`tr[data-class-no="${newClass}"][data-neg="${neg - 4}"][data-total="${total - 4}"]`, { timeout: T });
    check(await row.locator('td').nth(2).innerText() === '1', '다른 교사 표에 −4 한 명, 음의 합계와 총합 각각 4점 감소');
    await page.waitForSelector('[data-save-state="synced"]', { timeout: T });
    await page.reload();
    await waitValue(page, id, 'grade', '-4');
    check(await pill.innerText() === '−4', '새로고침 뒤에도 −4가 남음');
    await cell(page, id, 'grade').selectOption('0');
    await gotoTab(s2.pB, 'input');
    await waitValue(s2.pB, id, 'grade', '0');
    await page.waitForSelector('[data-save-state="synced"]', { timeout: T });
  });

  await runner.scenario('새 ⑨ — 등급을 안 본 학생이 있으면 자동 편성이 꺼지고 이유와 가는 단추가 보임', async () => {
    const before = await serverStudents();
    check(before.length === 136 && before.every((s) => Number.isInteger(s.grade) && Math.abs(s.grade) <= 3), '연습용 136명 모두 학교생활 등급이 있음');
    await gotoTab(s2.pA, 'plan');
    check(new URL(s2.pA.url()).hash === '#plan', '탭이 주소(#plan)와 맞음');
    const run = s2.pA.locator('[data-testid="auto-run"]');
    check(await run.isEnabled(), '가상 명단을 넣고 바로 자동 보정 가능');
    await gotoTab(s2.pA, 'input');
    const cleared = [1, 2].map((c) => before.filter((s) => s.prevClass === c && s.grade !== 0).sort((a, b) => a.number - b.number)[0].id);
    for (const id of cleared) {
      await cell(s2.pA, id, 'grade').selectOption('');
      await waitValue(s2.pB, id, 'grade', '');
    }
    await gotoTab(s2.pA, 'plan');
    check(await run.isDisabled(), '자동 편성 단추가 꺼져 있음');
    const note = await s2.pA.locator('[data-testid="owner-panel"] .plan-bar-title').innerText();
    check(note.includes('기초 배정안 보정 · 새 학급 5개 · 석차') && await run.innerText() === '자동 보정', '가상 명단의 기초 반 수와 보정 방식·석차 확인', note);
    await showSide(s2.pA, '자동 편성'); // 편성할 수 없는 이유는 오른쪽 검토 판의 "자동 편성" 칸에 있다
    const why = await s2.pA.locator('[data-testid="auto-blockers"]').innerText();
    check(/등급을 아직 안 본 학생이 2명/.test(why) && /이전 1반 1명/.test(why) && /이전 2반 1명/.test(why), '바로 옆에 이유(안 본 학생 수와 이전 반별 인원)', why.split('\n').slice(0, 3).join(' / '));
    await s2.pA.locator('[data-testid="auto-blockers"]').getByRole('button', { name: '입력 표에서 보기' }).click();
    await s2.pA.waitForSelector('[data-tab="input"]', { timeout: T });
    check(new URL(s2.pA.url()).hash === '#input' && await s2.pA.locator('[data-testid="unseen-only"]').isChecked(), '[입력 표에서 보기] → 학생 입력 탭 + "안 본 학생만" 켜짐');
    const unseen = await rowsOf(s2.pA);
    check(unseen.length === 2 && unseen.every((s) => cleared.includes(s.id)), '등급을 비운 두 명만 보임');
    await s2.pA.click('[data-testid="mark-zero"]');
    await s2.pA.locator('.modal').getByRole('button', { name: '2명 넣기' }).click();
    await s2.pA.waitForFunction(() => /136\/136명/.test(document.querySelector('[data-testid="input-progress"]')?.textContent ?? ''), null, { timeout: T });
    for (const id of cleared) await waitValue(s2.pB, id, 'grade', '0');
    const after = new Map((await serverStudents()).map((s) => [s.id, s.grade]));
    check(before.every((s) => after.get(s.id) === (cleared.includes(s.id) ? 0 : s.grade)), "미검토 두 명만 '0 일반'으로 바뀌고 나머지 134명은 원래 등급 유지");
    await s2.pA.uncheck('[data-testid="unseen-only"]');
    await s2.pA.goBack();
    await s2.pA.waitForSelector('[data-tab="plan"]', { timeout: T });
    check(true, '뒤로 가기 → 다시 "반편성 결과" 탭');
    await gotoTab(s2.pA, 'input');
  });

  await runner.scenario('새 ② — 담임(B)에게는 담당자 판·명단 가져오기가 없고, SDK로 설정 쓰기를 해도 거부', async () => {
    check(await s2.pB.locator('[data-testid="import-open"]').count() === 0 && await UI.ownerToolsBtn(s2.pB).count() === 0
      && await s2.pB.locator(UI.ownerDrawer).count() === 0 && await s2.pB.locator('.sheet-header .sh-owner-tag').count() === 0,
    'B 학생 입력: 명단 가져오기·[담당자 도구] 단추·서랍·"담당자" 꼬리표 없음');
    await gotoTab(s2.pB, 'plan');
    check(await s2.pB.locator('[data-testid="owner-panel"]').count() === 0 && await s2.pB.locator('[data-testid="auto-run"]').count() === 0
      && await s2.pB.getByRole('button', { name: '편성 기준', exact: true }).count() === 0
      && await s2.pB.getByRole('button', { name: '내보내기', exact: true }).count() === 0
      && await s2.pB.locator('[data-testid="export-teacher"], [data-testid="export-public"]').count() === 0
      && await s2.pB.locator('[data-testid="plan-homeroom-note"]').count() === 1, 'B 반편성 결과: 담당자 판·편성 기준·자동 편성·내보내기(내려받기) 없음, 안내 문장만');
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
    // 넣기를 거절한 상대가 아직 선택돼 있어 닫기 확인이 뜬다.
    await confirmModal(s2.pA, '저장하지 않고 닫기');
    await s2.pA.locator(`[data-rel-for="${x.id}"]`).waitFor({ state: 'detached', timeout: T });
  });

  await runner.scenario('새 ①-2 — 그룹 대 그룹: A 가 두 그룹을 한 번에 넣으면 B 화면 네 학생 줄에 보이고, 지우면 함께 사라짐', async () => {
    const rels = await serverRelations();
    const free = (cls) => s2.rows.filter((r) => r.prevClass === cls && !rels.some((q) => q.members.includes(r.id))).slice(0, 2);
    const [a1, a2] = free(1), [b1, b2] = free(3);
    const four = [a1, a2, b1, b2].map((r) => r.id);
    const onB = (text) => s2.pB.waitForFunction(([ids, t]) => ids.every((id) => document.querySelector(`[data-relbtn="${id}"]`)?.textContent === t), [four, text], { timeout: T });
    await onB('넣기');
    await s2.pA.click(`[data-relbtn="${a1.id}"]`);
    const panel = s2.pA.locator(`[data-rel-for="${a1.id}"]`);
    await panel.getByRole('button', { name: '그룹 대 그룹 꼭 다른 반', exact: true }).click();
    for (const [box, r] of [['rel-mate-search', a2], ['rel-search', b1], ['rel-search', b2]]) {
      await panel.getByTestId(box).fill(`${r.prevClass}-${r.number}`);
      await panel.getByTestId(box).press('Enter');
    }
    await panel.getByTestId('rel-add').click();
    await onB('1건');
    const made = (await serverRelations()).find((r) => r.type === 'must_separate_groups');
    check(JSON.stringify([made?.members, made?.splitAt]) === JSON.stringify([four, 2]), '서버에 관계 1건(앞 2명이 한 그룹, 뒤 2명이 상대 그룹)', made);
    await s2.pB.click(`[data-relbtn="${b1.id}"]`);
    const [facing, same] = await s2.pB.locator(`[data-rel-for="${b1.id}"] .rel-side`).allInnerTexts();
    check(/^상대 그룹/.test(facing) && facing.includes(a1.name) && facing.includes(a2.name) && /^같은 그룹/.test(same) && same.includes(b2.name),
      'B 가 상대 그룹 학생을 펼치면 두 그룹이 나뉘어 보임', `${facing} / ${same}`);
    await s2.pB.keyboard.press('Escape');
    await panel.locator('.rel-del').click();
    await onB('넣기');
    check((await serverRelations()).length === rels.length, 'A 가 지우면 네 학생 줄에서 함께 사라짐');
    await panel.getByTestId('rel-search').press('Escape');
    await panel.waitFor({ state: 'detached', timeout: T });
  });

  await runner.scenario('새 ①-3 — 학생 표시와 남친/여친: A 가 넣으면 B 화면 그 줄에 글자로 보이고, 빼면 사라짐', async () => {
    const rels = await serverRelations();
    const [c, d] = s2.rows.filter((r) => r.prevClass === 2 && !rels.some((q) => q.members.includes(r.id)));
    const chipsOnB = (want) => s2.pB.waitForFunction((list) => list.every(([id, text]) => [...document.querySelectorAll(`tr[data-id="${id}"] .cell-marks .mark-chip`)].map((e) => e.textContent).join('·') === text),
      want.map(([r, text]) => [r.id, text]), { timeout: T });
    check(await s2.pB.locator('.cell-marks').count() === 0, 'B: 표시가 하나도 없으면 표시 열이 없음');
    await s2.pA.click(`[data-relbtn="${c.id}"]`);
    const panel = s2.pA.locator(`[data-rel-for="${c.id}"]`);
    await s2.pA.getByTestId('mark-multicultural').click();
    await s2.pA.getByTestId('mark-specialClass').click();
    await chipsOnB([[c, '다문화·특수반'], [d, '']]);
    await panel.getByRole('button', { name: '남친/여친(되도록 다른 반)', exact: true }).click();
    await panel.getByTestId('rel-search').fill(`${d.prevClass}-${d.number}`);
    await panel.getByTestId('rel-search').press('Enter');
    await panel.getByTestId('rel-add').click();
    await chipsOnB([[c, '다문화·특수반·남친/여친'], [d, '남친/여친']]);
    const saved = (await serverStudents()).find((r) => r.id === c.id);
    const made = (await serverRelations()).find((r) => r.type === 'couple');
    check(saved.multicultural === true && saved.specialClass === true && made?.members.join() === [c.id, d.id].join(), 'A 가 넣은 표시와 관계가 서버에 저장되고 B 화면 두 줄에 새로고침 없이 보임', made);
    check(await s2.pB.locator(`tr[data-id="${d.id}"] .mark-chip`).getAttribute('title').then((t) => t.includes(c.name)), 'B: 남친/여친 글자에 마우스를 올리면 상대가 누구인지 나옴');
    await s2.pA.getByTestId('mark-multicultural').click();
    await s2.pA.getByTestId('mark-specialClass').click();
    await panel.locator('.rel-del').click();
    await s2.pB.waitForFunction(() => !document.querySelector('.cell-marks'), null, { timeout: T });
    check((await serverRelations()).length === rels.length, 'A 가 모두 빼면 B 화면의 표시 열도 사라짐');
    await panel.getByTestId('rel-search').press('Escape');
    await panel.waitFor({ state: 'detached', timeout: T });
  });

  await runner.scenario('새 ③ — 가상 명단으로 자동 보정 → 미리 보기 → 반영 → A·B 꼭 고칠 문제 0건, 변경 수 = 미리 보기', async () => {
    await gotoTab(s2.pA, 'plan');
    await openPlanSettings(s2.pA); // 편성 방식·보정 기준은 [편성 기준] 서랍에 있다
    await s2.pA.locator(UI.planSettingsDrawer).getByRole('button', { name: '기초 배정안 보정(추천)' }).click();
    for (let i = 0; i < 50 && (await serverSettings())?.mode !== 'repair'; i++) await sleep(100);
    check((await serverSettings())?.mode === 'repair', '편성 방식 "기초 배정안 보정" → 바로 저장', await serverSettings());
    const net = s2.pA.getByTestId('balance-emphasis').getByRole('group', { name: '종합점수' });
    await net.getByText('강하게').click();
    for (let i = 0; i < 50 && (await serverSettings())?.emphasis?.net !== 'strong'; i++) await sleep(100);
    check((await serverSettings())?.emphasis?.net === 'strong', '보정의 종합점수 중요도를 공유 설정에 저장');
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
    await closePlanSettings(s2.pA);
    s2.hardBefore = (await summaryOf(s2.pA)).hard;
    check(s2.hardBefore > 0, '반영 전: 꼭 고칠 문제가 있음', s2.hardBefore);
    const run = s2.pA.locator('[data-testid="auto-run"]');
    await run.waitFor({ timeout: T });
    check(await run.innerText() === '자동 보정' && await run.isEnabled(), '"자동 보정" 단추가 켜짐');
    s2.pre = await newClassMap();
    await run.click();
    await confirmModal(s2.pA, '자동 보정'); // 계산 전 확인 창(계산만 하고 표에는 아직 반영하지 않음)
    await s2.pA.waitForSelector('[data-testid="auto-preview"]', { timeout: 90000 });
    const moved = Number(await s2.pA.getAttribute('[data-testid="auto-preview"]', 'data-moved'));
    const head = await s2.pA.locator('.plan-preview-head').innerText();
    const minimal = await s2.pA.locator('[data-testid="auto-minimal"]').innerText();
    check(moved > 0 && head.includes(`${moved}명 변경`) && /꼭 고칠 문제 \d+ → 0건/.test(head), '미리 보기: 변경 학생 수 · 꼭 고칠 문제 n → 0건', head);
    check(/가장 적게 옮기는 방법/.test(minimal), '최소 이동 문장(증명 여부에 맞춘 문장)', minimal);
    check(JSON.stringify(await newClassMap()) === JSON.stringify(s2.pre), '미리 보기만으로는 표가 바뀌지 않음');
    await s2.pA.click('[data-testid="auto-apply"]');
    await confirmModal(s2.pA, '표에 반영');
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
    check(label === `반편성 결과, 꼭 고칠 문제 ${s2.hardBefore}건`
      && await s2.pB.locator('[data-testid="tab-problems"]').innerText() === `문제 ${s2.hardBefore}`,
    'B 화면도 꼭 고칠 문제가 반영 전 수로 돌아옴(탭 이름 옆 숫자, 읽어 주는 이름 포함)', label);
  });

  await runner.scenario('새 ⑤ — B 가 새 반 칸을 바꾸면 A 의 문제 목록·반별 현황이 따라 바뀜', async () => {
    const { x, y } = s2;
    // 새 반 칸(<select>)은 "표" 보기에, 문제 목록은 오른쪽 검토 판의 "문제" 칸에 있다
    await showPlanTable(s2.pB); await showPlanTable(s2.pA); await showSide(s2.pA, '문제');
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

  await runner.scenario('새 ⑥ — 전체 자동 편성(등급을 다 채운 뒤) → 반별 인원이 정원 안', async () => {
    await openPlanSettings(s2.pA);
    await s2.pA.locator(UI.planSettingsDrawer).getByRole('button', { name: '전체 자동 편성' }).click();
    for (let i = 0; i < 50 && (await serverSettings())?.mode !== 'full'; i++) await sleep(100);
    const net = s2.pA.getByTestId('balance-emphasis').getByRole('group', { name: '종합점수' });
    check(await net.getByText('강하게').getAttribute('aria-pressed') === 'true', '편성 방식이 달라져도 중요도 유지');
    await net.getByText('보통').click();
    await closePlanSettings(s2.pA);
    await s2.pA.waitForFunction(() => /처음부터 다시 짜므로/.test(document.querySelector('.plan-run')?.textContent ?? ''), null, { timeout: T });
    const note = await s2.pA.locator('.plan-run').innerText();
    check(/처음부터 다시 짜므로/.test(note), '새 반이 이미 있을 때 "처음부터 다시 짠다"고 미리 알림');
    const run = s2.pA.locator('[data-testid="auto-run"]');
    check(await run.innerText() === '자동 편성', '"자동 편성" 단추');
    await run.click();
    check(!await s2.pA.getByTestId('balance-emphasis').count() && !await s2.pA.getByTestId('resize-level').count(), '실행 확인 창은 중요도 요약만 표시');
    await confirmModal(s2.pA, '자동 편성');
    await s2.pA.waitForSelector('[data-testid="auto-preview"]', { timeout: 90000 });
    check(await s2.pA.getByTestId('auto-choices').innerText() === '균형 모두 보통' &&
      await s2.pA.locator('.plan-ranges td').count() === 8, '전체 자동 결과의 균형 선택과 반별 차이 8칸');
    await s2.pA.click('[data-testid="auto-apply"]');
    await confirmModal(s2.pA, '표에 반영');
    await s2.pA.waitForSelector('[data-testid="auto-preview"]', { state: 'detached', timeout: T });
    await s2.pA.waitForSelector('[data-save-state="synced"]', { timeout: T });
    const K = 5; // 편성 기준의 새 학급 수(가상 명단의 기초 반 수)
    const lo = Math.floor(136 / K), hi = Math.ceil(136 / K);
    // 행 수부터: 반별 현황 표가 학급 수만큼 줄을 그려야 "모든 반이 정원 안"이 빈 표로 통과되지 않는다
    await s2.pA.waitForFunction((k) => document.querySelectorAll('[data-testid="class-stats"] tr[data-class-no]').length === k, K, { timeout: T });
    check(await s2.pA.locator('[data-testid="class-stats"] tr[data-class-no]').count() === K, `반별 현황 표의 줄 수 = 새 학급 수(${K})`);
    await s2.pA.waitForFunction(([a, b]) => [...document.querySelectorAll('[data-testid="class-stats"] tr[data-class-no]')].every((tr) => Number(tr.dataset.size) >= a && Number(tr.dataset.size) <= b), [lo, hi], { timeout: T });
    const sizes = await classSizes(s2.pA);
    const sum = await summaryOf(s2.pA);
    const server = await serverStudents();
    const per = {}; for (const v of server) per[v.newClass] = (per[v.newClass] ?? 0) + 1;
    check(Object.keys(sizes).length === K && Object.values(sizes).reduce((n, v) => n + v, 0) === 136, `반별 현황 ${K}개 반 인원 합 = 136명`, sizes);
    check(Object.values(sizes).every((n) => n >= lo && n <= hi) && sum.assigned === 136 && sum.hard === 0, `반별 인원 ${lo}~${hi}명 안, 136명 모두 배정, 꼭 고칠 문제 0건`, sizes);
    const norm = (o) => JSON.stringify(Object.entries(o).map(([k, v]) => [String(k), v]).sort());
    check(norm(per) === norm(sizes), '서버의 반별 인원 = 화면 반별 현황', per);
  });

  await runner.scenario('새 ⑧ — 교사용·게시용 엑셀 내려받기 파일을 다시 읽으면 표와 같고, 게시용에는 등급·성적이 없음', async () => {
    const server = await serverStudents();
    const key = (name, prev, num) => `${name}|${prev}|${num}`;
    const want = new Map(server.map((v) => [key(v.name, v.prevClass, v.number), v.newClass]));
    await showPlanTable(s2.pA);
    const screen =Object.fromEntries(await s2.pA.$$eval('[data-cell$=":newClass"]', (els) => els.map((e) => [e.dataset.cell.split(':')[0], Number(e.value)])));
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
    await openExport(s2.pA); // 내려받기 단추는 [내보내기] 대화상자에 있다
    await s2.pA.check('[data-testid="export-grade"]');
    const t = await grab('export-teacher');
    const p = await grab('export-public');
    await closeExport(s2.pA);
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

  await runner.scenario('새 ⑩ — 보드 맞교환: 미리 보기 → 적용, 꼭 고칠 문제가 생기면 적용 단추 없음, 그사이 바뀌면 최신 표로 다시 계산', async () => {
    const { x, y } = s2;
    const side = s2.pA.locator('.plan-side');
    const card = (id) => s2.pA.locator(`.plan-main [data-plan-id="${id}"]`);
    const applyBtn = () => side.getByRole('button', { name: '교환 적용', exact: true });
    const badge = (v) => `.plan-side .verdict-badge${v ? `[data-verdict="${v}"]` : ''}`;
    const serverClass = async (id) => (await serverStudent(id)).newClass ?? null;
    const waitServer = async (want) => {
      for (let i = 0; i < 100; i++) {
        const now = await Promise.all(Object.keys(want).map(serverClass));
        if (Object.values(want).every((v, k) => now[k] === v)) return true;
        await sleep(100);
      }
      return false;
    };
    await gotoTab(s2.pA, 'plan');
    await s2.pA.locator('.plan-main [aria-label="보기 방식"]').getByRole('button', { name: '보드', exact: true }).click();
    await s2.pA.waitForSelector('.plan-main .class-board', { timeout: T });
    // 관계·고정·묶음이 없는 학생끼리 같은 성별로 맞바꾸면 꼭 고칠 문제가 새로 생기지 않는다
    const inRel = new Set((await serverRelations()).flatMap((r) => r.members));
    const sv = new Map((await serverStudents()).map((v) => [v.id, v]));
    const free = [...sv.values()].filter((v) => !inRel.has(v.id) && Number.isInteger(v.newClass));
    const used = new Set();
    const pickPair = () => {
      for (const a of free) {
        if (used.has(a.id)) continue;
        const b = free.find((v) => !used.has(v.id) && v.id !== a.id && v.gender === a.gender && v.newClass !== a.newClass);
        if (b) { used.add(a.id); used.add(b.id); return [a, b]; }
      }
      throw new Error('맞교환할 학생 둘을 찾지 못함(가상 명단 확인)');
    };

    // ① 바른 맞교환: 미리 보기(판정·적용 단추) → 미리 보기만으로는 서버 그대로 → 적용하면 두 학생 새 반이 서로 바뀜
    const [p, q] = pickPair();
    await card(p.id).click();
    await card(q.id).click();
    await s2.pA.waitForSelector(badge(), { timeout: T });
    const v1 = await s2.pA.getAttribute(badge(), 'data-verdict');
    check(v1 !== 'BLOCKED' && await applyBtn().count() === 1, `맞교환 미리 보기(${p.name} ↔ ${q.name}): 판정 ${v1}, [교환 적용] 단추 있음`, v1);
    check(await serverClass(p.id) === p.newClass && await serverClass(q.id) === q.newClass, '미리 보기만으로는 서버의 새 반이 그대로');
    await applyBtn().click();
    check(await waitServer({ [p.id]: q.newClass, [q.id]: p.newClass }), `[교환 적용] → 서버에서 새 ${p.newClass}반 ↔ 새 ${q.newClass}반이 서로 바뀜`);
    await s2.pA.waitForSelector(badge(), { state: 'detached', timeout: T });

    // ② 필수 위반: "꼭 다른 반"인 x 를 y 의 반 학생과 맞바꾸면 판정 "옮길 수 없음", [교환 적용] 단추 없음, 서버 그대로
    const xs = sv.get(x.id), ys = sv.get(y.id);
    check(Number.isInteger(xs.newClass) && xs.newClass !== ys.newClass, `시작: ${x.name}·${y.name}(꼭 다른 반)이 다른 반`, { x: xs.newClass, y: ys.newClass });
    const z = free.find((v) => !used.has(v.id) && v.newClass === ys.newClass && v.gender === xs.gender);
    used.add(z.id);
    await card(x.id).click();
    await card(z.id).click();
    await s2.pA.waitForSelector(badge('BLOCKED'), { timeout: T });
    check(await applyBtn().count() === 0, `${x.name} ↔ ${z.name}: 판정 "옮길 수 없음", [교환 적용] 단추 없음`);
    check(await serverClass(x.id) === xs.newClass && await serverClass(z.id) === z.newClass, '막힌 미리 보기는 서버에 아무것도 쓰지 않음');
    await side.getByRole('button', { name: '취소', exact: true }).click();
    await s2.pA.waitForSelector(badge(), { state: 'detached', timeout: T });

    // ③ 그사이 바뀜: A 가 미리 보기를 띄운 사이 B 가 한 학생을 상대 반으로 옮기면, A 의 미리 보기가 최신 표로 다시 계산돼 적용 단추가 사라지고 B 의 수정은 그대로
    const [r, t] = pickPair();
    await card(r.id).click();
    await card(t.id).click();
    await s2.pA.waitForSelector(badge(), { timeout: T });
    check(await applyBtn().count() === 1, `${r.name} ↔ ${t.name}: 처음에는 [교환 적용] 단추 있음`);
    await gotoTab(s2.pB, 'plan');
    await showPlanTable(s2.pB);
    await cell(s2.pB, r.id, 'newClass').selectOption(String(t.newClass));
    check(await waitServer({ [r.id]: t.newClass }), `B 가 ${r.name} 을 새 ${t.newClass}반으로 옮김(서버)`);
    await s2.pA.waitForSelector(badge('BLOCKED'), { timeout: T });
    const why = await side.locator('.field-error').first().innerText();
    check(await applyBtn().count() === 0 && /같은 반/.test(why), 'A 미리 보기: 최신 표로 다시 계산 → 같은 반이 되어 "옮길 수 없음", 적용 단추 없음', why);
    check(await serverClass(r.id) === t.newClass && await serverClass(t.id) === t.newClass, 'B 의 수정은 덮어쓰이지 않음(서버 그대로)');
    await side.getByRole('button', { name: '취소', exact: true }).click();
  });

  await runner.scenario('재편성 — 5개 반에서 7개 반으로, 세 단계 비교와 절충 반영', async () => {
    const page = s2.pA;
    const run = page.getByTestId('auto-run');
    const modal = page.getByRole('alertdialog');
    const preview = page.getByTestId('auto-preview');
    const box = page.getByTestId('balance-emphasis');
    const level = name => page.getByTestId('resize-level').getByRole('button', { name, exact: true });
    const history = page.getByTestId('resize-history');
    await openPlanSettings(page);
    await page.locator(UI.planSettingsDrawer).getByRole('button', { name: '기초 배정안 보정(추천)' }).click();
    await page.getByTestId('repair-criteria').waitFor();
    await page.getByTestId('class-count').fill('7');
    await page.getByTestId('class-count').press('Enter');
    const notice = await page.getByTestId('resize-notice').innerText();
    check(notice.includes('19~20명') && notice.includes('38명') && !await page.getByTestId('repair-criteria').count()
      && !await box.count(), '서랍에는 정원·최소 인원 안내만 표시');
    await closePlanSettings(page);
    check(await run.innerText() === '학급 수 변경 재편성' &&
      await page.getByTestId('resize-summary').innerText() === '기초 배정안 5개 반 → 새 7개 반', '재편성 머리 줄과 실행 단추');
    await showSide(page, '문제');
    const problems = page.getByTestId('plan-problems');
    check(!await page.getByTestId('plan-ok').count() && await problems.locator('[data-code="EMPTY_CLASS"]').count() === 2, '빈 반 두 개는 꼭 고칠 문제');
    await problems.locator('[data-code="EMPTY_CLASS"]').last().click();
    await page.locator('.class-lane.is-target[data-class-no="7"]').waitFor({ timeout: T });
    await showSide(page, '문제');
    await problems.locator('[data-code="CAPACITY_VIOLATION"]').first().click();
    await page.locator('.class-lane.is-target:not([data-class-no="7"])').first().waitFor({ timeout: T });
    const related = new Set((await serverRelations()).flatMap(r => r.members));
    const free = (await serverStudents()).filter(r => !related.has(r.id));
    const a = free[0], b = free.find(r => r.newClass !== a.newClass && r.gender === a.gender);
    const card = r => page.locator(`.student-card[data-plan-id="${r.id}"]`);
    await card(a).click();
    if (!await page.locator('.preview-box').isVisible()) await page.locator('.roster-actions').getByText('미리 보기').click();
    await page.locator('.preview-box select').selectOption('7');
    check(await page.locator('.verdict-badge').innerText() === '문제 해결' && !(await page.locator('.preview-box').innerText()).includes('참고 ·'), '빈 반 이동 미리 보기와 보정 안내 숨김');
    await closeOverlay(page, '.sheet-drawer[aria-label="반편성 검토"]');
    await card(b).click();
    check((await page.locator('.preview-box').innerText()).includes('맞교환') && !await page.locator('.preview-box .plan-note').count(), '재편성 전 맞교환 미리 보기');
    await page.locator('.preview-box').getByText('취소').click();

    // 7개 반의 명단은 검토 창이 서랍으로 뜬다. 여러 차례 결과를 대조할 때는 양쪽이 뜨는 표를 사용한다.
    await showPlanTable(page);
    await run.click();
    await modal.locator('button:focus').waitFor();
    check(await modal.locator('button:focus').innerText() === '취소' && await level('절충').getAttribute('aria-pressed') === 'true'
      && (await box.locator('summary').innerText()).includes('모두 보통') && !await box.evaluate(el => el.open), '처음은 취소에 초점, 절충과 모두 보통, 균형은 접힘');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    check(await level('가장 적게 옮기기').evaluate(el => el === document.activeElement), 'Tab으로 고르기 도달');
    const counts = [];
    for (const label of ['가장 적게 옮기기', '균형 먼저', '절충']) {
      await level(label).click();
      if (counts.length) check(await preview.isVisible(), '단계만 바꿔도 이전 결과 유지');
      await confirmModal(page, '학급 수 변경 재편성');
      await preview.getByTestId('auto-choices').filter({ hasText: label }).waitFor({ timeout: 90000 });
      const n = Number((await preview.innerText()).match(/기초 배정에서 (\d+)명 변경/)?.[1]);
      check(n >= 38 && await preview.locator('.plan-ranges td').count() === 8 && !await preview.getByTestId('auto-minimal').count(),
        `${label} 미리 보기와 반별 차이 8칸`, n);
      counts.push(`${label} ${n}명`);
      await run.click();
      const text = await history.innerText();
      check(counts.every(c => text.includes(c)), '돌려 본 단계별 이동 수 누적', text);
    }
    await level('균형 먼저').click();
    await box.locator('summary').click();
    await box.getByRole('group', { name: '이전 반별 학생 분산' }).getByText('보통').press('ArrowRight');
    check((await box.locator('summary').innerText()).includes('이전 반별 학생 분산 강하게') && !await history.count()
      && (await preview.getByTestId('auto-choices').innerText()).includes('절충 · 균형 모두 보통'), '균형을 바꾸면 기록만 초기화, 미리 보기에는 계산 당시 기준 유지');
    await page.keyboard.press('Escape');
    await page.getByTestId('auto-apply').click();
    await confirmModal(page, '표에 반영');
    await page.getByTestId('plan-ok').waitFor({ timeout: T });
    await page.waitForSelector('[data-save-state="synced"]', { timeout: T });
    const sizes = Object.values(await classSizes(page));
    check(sizes.length === 7 && sizes.every(n => n === 19 || n === 20) && (await summaryOf(page)).assigned === 136, '절충 반영 후 136명, 7개 반 모두 19~20명', sizes);
    await page.reload();
    await page.getByTestId('resize-summary').waitFor({ timeout: T });
    await run.click();
    check(await level('절충').getAttribute('aria-pressed') === 'true' && (await box.locator('summary').innerText()).includes('모두 보통')
      && !await history.count(), '새로 열면 절충·모두 보통, 기록 없음');
    await page.keyboard.press('Escape');
  });

  await runner.scenario('반별 점수 — 등급 수정·이동·맞교환, 7개 반에서 5개 반으로 복귀', async () => {
    const page = s2.pA;
    const stats = page.getByTestId('class-stats');
    if (!await stats.isVisible()) await page.locator('[aria-controls="balance-rows"]').click();
    await showPlanTable(page);
    const scores = async label => {
      const rows = await page.locator('.plan-sheet tr[data-plan-id]').evaluateAll(trs => trs.map(tr => ({
        n: Number(tr.querySelector('select').value), grade: Number(tr.querySelector('.grade span:nth-child(2)').textContent.replace('−', '-')),
      })));
      const expected = Array.from({ length: 7 }, (_, i) => {
        const grades = rows.filter(r => r.n === i + 1).map(r => r.grade);
        const sum = list => list.reduce((a, b) => a + b, 0);
        return [sum(grades.filter(g => g < 0)), sum(grades.filter(g => g > 0)), sum(grades)];
      });
      const actual = await stats.locator('tbody tr').evaluateAll(trs => trs.map(tr => ({
        values: [tr.dataset.neg, tr.dataset.pos, tr.dataset.total].map(Number),
        text: [...tr.querySelectorAll('td.num')].map(td => td.textContent),
      })));
      const signed = expected.map(row => row.map(n => n > 0 ? '+' + n : String(n)));
      check(rows.length === 136 && rows.every(r => Number.isInteger(r.grade)) && actual.length === 7 &&
        actual.every(({ values, text }, i) => JSON.stringify(values) === JSON.stringify(expected[i]) &&
          JSON.stringify(text) === JSON.stringify(signed[i])), label);
    };
    await scores('반영 후 점수 세 열과 부호를 학생 표에서 다시 계산해 대조');
    const related = new Set((await serverRelations()).flatMap(r => r.members));
    const rows = (await serverStudents()).filter(r => !related.has(r.id));
    const a = rows.find(r => r.grade < 0);
    const b = rows.find(r => r.grade !== 3 && r.gender === a.gender && r.newClass !== a.newClass);
    await gotoTab(s2.pB, 'input');
    await s2.pB.uncheck('[data-testid="unseen-only"]');
    await cell(s2.pB, a.id, 'grade').selectOption('3');
    await page.locator(`tr[data-plan-id="${a.id}"] .grade`).filter({ hasText: '+3' }).waitFor({ timeout: T });
    await scores('다른 담임의 등급 수정 직후 갱신');
    await cell(page, a.id, 'newClass').selectOption(String(b.newClass));
    await page.waitForSelector('[data-save-state="synced"]', { timeout: T });
    await scores('이동 직후 갱신');
    await cell(page, a.id, 'newClass').selectOption(String(a.newClass));
    await page.waitForSelector('[data-save-state="synced"]', { timeout: T });
    await page.locator('.plan-main').getByRole('button', { name: '보드', exact: true }).click();
    for (const r of [a, b]) await page.locator(`.student-card[data-plan-id="${r.id}"]`).click();
    await page.locator('.plan-side').getByRole('button', { name: '교환 적용', exact: true }).click();
    await page.locator('.verdict-badge').waitFor({ state: 'detached', timeout: T });
    await showPlanTable(page);
    check(await cell(page, a.id, 'newClass').inputValue() === String(b.newClass) &&
      await cell(page, b.id, 'newClass').inputValue() === String(a.newClass), '맞교환된 두 학생 확인');
    await scores('보드 맞교환 적용 뒤 점수 갱신');
    await openPlanSettings(page);
    await page.getByTestId('class-count').fill('5');
    await page.getByTestId('class-count').press('Enter');
    await page.getByTestId('repair-criteria').waitFor();
    await closePlanSettings(page);
    await showSide(page, '문제');
    await page.locator('[data-code="UNKNOWN_CLASS"]').first().click();
    await page.locator('tr[data-plan-id].is-target').first().waitFor({ timeout: T });
    check(!await page.getByTestId('plan-ok').count() && await page.getByTestId('auto-run').innerText() === '자동 보정', '5개 반 복귀, 범위 밖 학생으로 이동');
    await page.getByTestId('auto-run').click();
    check(!await page.locator('.modal .seg, .modal details').count(), '보정 확인 창에는 고르기 없음');
    await confirmModal(page, '자동 보정');
    await page.getByTestId('auto-minimal').waitFor({ timeout: 90000 });
    await page.getByTestId('auto-apply').click();
    await confirmModal(page, '표에 반영');
    await page.getByTestId('plan-ok').waitFor({ timeout: T });
    check(Object.keys(await classSizes(page)).length === 5 && (await summaryOf(page)).assigned === 136, '5개 반 보정 완료');
  });

  await runner.scenario('새 ⑦ — 엑셀 파일 가져오기 → 미리 보기 → 채우기, 오류 있는 파일은 채우기 단추가 꺼짐', async () => {
    await gotoTab(s2.pA, 'input');
    await openOwnerTools(s2.pA); // 학생이 있으면 명단 가져오기는 [담당자 도구] 서랍에 있다(누르면 서랍이 닫히고 넓은 대화상자가 열림)
    await s2.pA.locator(UI.ownerDrawer).locator('[data-testid="import-open"]').click();
    await s2.pA.waitForSelector(UI.ownerDrawer, { state: 'detached', timeout: T });
    await s2.pA.waitForSelector('[data-testid="import-panel"]', { timeout: T });
    const xmime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const bad = xlsxBuffer([[1, 1, '오류가상가', '남'], [1, 1, '오류가상나', '여']]);
    await s2.pA.setInputFiles('[data-testid="import-panel"] input[type=file]', { name: '오류명단(가상).xlsx', mimeType: xmime, buffer: bad });
    await s2.pA.waitForSelector('[data-testid="import-preview"]', { timeout: T });
    const errs = await s2.pA.locator('[data-testid="import-errors"]').innerText();
    check(await s2.pA.getAttribute('[data-testid="import-preview"]', 'data-ok') === 'false' && await s2.pA.locator('[data-testid="import-replace"]').isDisabled(), '오류 있는 파일: 미리 보기 + 오류 목록, 채우기 단추 꺼짐', errs.split('\n')[0]);
    // 명단 옆 열(학생 표시·구여친/구남친)과 떨어뜨릴 학생 시트도 함께 들어온다
    const good = xlsxBuffer([[1, 1, '가져온가상가', '남', 'O', '', '가져온가상마'], [1, 2, '가져온가상나', '여', 'X', 'O'], [1, 3, '가져온가상다', '여'], [2, 1, '가져온가상라', '남'], [2, 2, '가져온가상마', '여'], [2, 3, '가져온가상바', '남']],
      ['반', '번호', '이름', '성별', '다문화', '특수반', '구여친/구남친'], { 떨어뜨릴_학생: [['그룹명', '학생1', '학생2', '학생3'], ['1', '가져온가상나', '가져온가상다', '가져온가상라']] });
    await s2.pA.setInputFiles('[data-testid="import-panel"] input[type=file]', { name: '명단(가상).xlsx', mimeType: xmime, buffer: good });
    await s2.pA.waitForSelector('[data-testid="import-preview"][data-ok="true"]', { timeout: T });
    const sum = await s2.pA.locator('[data-testid="import-summary"]').innerText();
    check(/학생 6명/.test(sum) && /1반 3명, 2반 3명/.test(sum), '바른 파일: 미리 보기(학생 수·반별 인원)', sum);
    const relText = await s2.pA.locator('[data-testid="import-relations"]').innerText();
    check(/다문화 1명/.test(sum) && /특수반 1명/.test(sum) && /관계 2건/.test(relText), '학생 표시와 관계 수도 미리 보임', { sum, relText });
    await s2.pA.click('[data-testid="import-replace"]');
    await s2.pA.locator('.modal').getByRole('button', { name: '지우고 새로 채우기' }).click();
    // 가져오기는 넓은 대화상자 안에서 한다. 채우기가 끝나면(표 6줄) 대화상자를 닫아야 뒤의 탭을 누를 수 있다.
    await s2.pA.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 6, null, { timeout: T });
    await closeOverlay(s2.pA, '.sheet-dialog:has([data-testid="import-panel"])');
    for (const pg of [s2.pA, s2.pB]) {
      await gotoTab(pg, 'input');
      await pg.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 6, null, { timeout: T });
    }
    await s2.pA.waitForSelector('[data-save-state="synced"]', { timeout: T });
    const saved = await serverStudents();
    const names = saved.map((v) => v.name).sort();
    check(names.length === 6 && names.every((n) => n.startsWith('가져온가상')), 'A·B 표와 서버 모두 가져온 6명(기존 명단은 지워짐)', names);
    const last = (id) => saved.find((v) => v.id === id)?.name.at(-1);
    const rels = (await serverRelations()).map((r) => `${r.type} ${r.members.map(last).join('')}`).sort();
    const marks = saved.filter((v) => v.multicultural || v.specialClass).map((v) => `${v.name.at(-1)}${v.multicultural ? ' 다문화' : ''}${v.specialClass ? ' 특수반' : ''}`).sort();
    check(String(rels) === 'couple 가마,must_separate 나다라' && String(marks) === '가 다문화,나 특수반', '기존 관계는 지워지고 파일의 관계와 표시만 새 학생에게 붙음', { rels, marks });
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
    '새 준비', '새 ①', '새 ②', '새 ③', '새 ④', '새 ⑤', '새 ⑥', '새 ⑦', '새 ⑧', '새 ⑨', '새 ⑩', '재편성', '반별 점수'];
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
