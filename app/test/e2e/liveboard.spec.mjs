// 실시간 현황판 E2E: 담당자가 공유를 켜고 학생을 옮기면, 다른 기기(다른 브라우저 문맥)의 담임 화면이 암호를 거쳐 따라 바뀌는지 본다.
// 실행: npm.cmd run build 후 node test/e2e/liveboard.spec.mjs (다른 빌드 폴더는 E2E_DIST)
// 저장소(Apps Script)는 실제 서버 대신 Code.gs 를 Node 안에서 돌리는 가짜 서버로 대신한다. 자료는 모두 합성 학생이다.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { serveDist, launchBrowser, recordContext, createRunner, APP_ROOT } from './helpers.mjs';
import { NO_WELCOME, download, waitScreen, boardMap, card, homeroomOpen, setGradeBySlider, addRelation, homeroomSubmit, importSubmissions } from './flowSteps.mjs';
import { classKey, ensureDir } from './data.mjs';
import { makeBaseStudents, singleSheetAoa, sheetsToXlsx } from '../fixtures/basePlanFiles.mjs';
import { createFakeBoardServer } from '../support/fakeBoardServer.mjs';

const XLSX = createRequire(import.meta.url)('xlsx');
const out = ensureDir(path.join(APP_ROOT, 'test/e2e/.out/liveboard'));
const ID = 'AKfycbE2Etest_liveboard-0123456789abcdefXYZ';
const STORE_URL = `https://script.google.com/macros/s/${ID}/exec`;
const PASSWORD = '합성암호-2026';
const start = Date.now();
const server = await serveDist();
const fake = createFakeBoardServer();
const net = { down: false };
const { browser, kind, version } = await launchBrowser();
console.log(kind, version);
const records = [];
let current;
const r = createRunner({ onFail: async (_, n) => { await current?.screenshot({ path: path.join(out, `fail-${n}.png`) }); } });
const { check } = r;
const tour = (p, id) => p.locator(`[data-tour="${id}"]`);
const tid = (p, id) => p.locator(`[data-testid="${id}"]`);
const button = (p, name) => p.getByRole('button', { name, exact: true });
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ');
const ban = (s) => `${s.target}반`;

const list = makeBaseStudents({ total: 8, male: 4, currentClassCount: 2, targetClassCount: 2 }).map((s) => ({ ...s, name: `가상${String(s.seq).padStart(3, '0')}` }));
const inTarget = (t) => list.filter((s) => s.target === t);
const relation = { type: 'must_separate', from: inTarget(1)[0].name, to: inTarget(1)[1].name };

async function openPage(viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ locale: 'ko-KR', viewport, acceptDownloads: true });
  records.push(recordContext(ctx, server.origin));
  await ctx.route('**/*', (route) => {
    const req = route.request();
    const u = req.url();
    if (u.startsWith(`${server.origin}/`)) return route.continue();
    if (u.startsWith(STORE_URL) && !net.down) {
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: fake.handle(req.method(), u, req.postData()) });
    }
    return route.abort();
  });
  await ctx.addInitScript(NO_WELCOME);
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  return page;
}
const nav = async (p, title, screen) => { await button(p, title).click(); await waitScreen(p, screen); };
const shot = (p, name) => p.screenshot({ path: path.join(out, `${name}.png`), animations: 'disabled', fullPage: true });

let host;      // 담당자 화면
let viewer;    // 담임 화면(다른 문맥)
let link = '';
let movedAtStart = 0;

async function LA() {
  const p = host = current = await openPage();
  await p.goto(server.origin);
  await tour(p, 's0-role-coordinator').click();
  await waitScreen(p, 'S1');
  await tour(p, 's1-mode-repair').click();
  const box = tour(p, 's1-import-baseplan');
  const upload = { name: '기초.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(sheetsToXlsx(XLSX, [{ name: '배정', rows: singleSheetAoa(list) }])) };
  await box.locator('input[type=file]').setInputFiles(upload);
  await button(box, '이 내용으로 시작').click();
  await tour(p, 's1-class-settings').locator('table').waitFor();

  const dist = p.locator('section[aria-labelledby="s1-dist"]');
  const keys = dist.locator('.grid-auto input');
  for (let i = 0; i < 2; i += 1) await keys.nth(i).fill(classKey(i + 1));
  await tour(p, 's1-btn-distribute').click();
  const rows = dist.locator('table tbody tr');
  await rows.nth(1).waitFor({ timeout: 60000 });
  const files = [];
  for (let i = 1; i <= 2; i += 1) {
    const pack = await download(p, () => button(rows.nth(i - 1), '내려받기').click());
    const hp = await openPage();
    try {
      await homeroomOpen(hp, server.origin, pack.file, classKey(i));
      const group = list.filter((s) => s.classNo === i).sort((a, b) => a.number - b.number);
      for (const s of group) await setGradeBySlider(hp, s.name, (s.seq % 5) - 2);
      if (group.some((s) => s.name === relation.from)) await addRelation(hp, relation);
      files.push((await homeroomSubmit(hp, classKey(i))).file);
    } finally { await hp.context().close(); }
  }
  await nav(p, '다음: 제출 모으기로', 'S3');
  await importSubmissions(p, files);
  await tour(p, 's3-btn-repair').click();
  // 학생이 8명뿐이라 기본 보정 기준으로는 풀리지 않는다. 프로그램이 내놓는 첫 완화안(인원·남녀 ±1명)으로 다시 보정한다.
  await button(p, '이 기준으로 바꾸고 다시 보정').first().click();
  await waitScreen(p, 'S4', 60000);
  check((await text(tour(p, 's4-repair-summary'))).includes('바꿨습니다'), '보정안이 만들어짐');
}

async function LB() {
  const p = current = host;
  await nav(p, '⑤ 현황판', 'S6');
  const page = tid(p, 's6-liveboard');
  check((await text(page)).includes('담임 선생님에게 보이는 화면') && await tid(p, 'live-counts').isVisible(), '공유 전에도 미리보기가 보임');
  check(fake.props.size === 0 && fake.calls === fake.calls && !records[0].external.length, '공유를 켜기 전에는 아무것도 올라가지 않음');

  const url = page.locator('input[type="url"]');
  await url.fill('https://example.com/not-a-store');
  await button(page, '연결').click();
  check((await text(page)).includes('웹 앱 주소를 알아볼 수 없습니다'), '엉뚱한 주소는 받지 않음');
  await url.fill(STORE_URL);
  await button(page, '연결').click();
  await page.getByText('연결됨', { exact: true }).waitFor();

  const pw = page.locator('input[type="password"]');
  await pw.fill('짧음');
  check(await tid(p, 'live-start').isDisabled(), '짧은 암호로는 공유를 켤 수 없음');
  await pw.fill(PASSWORD);
  await tid(p, 'live-start').click();
  await tid(p, 'live-share-status').getByText('마지막으로 올린 시각').waitFor();
  link = await tid(p, 'live-link').inputValue();
  check(link === `${server.origin}/#live=${ID}`, '담임용 링크', link);
  const stored = JSON.stringify(Object.fromEntries(fake.props));
  check(fake.props.get('rev') && !stored.includes(PASSWORD) && /^[0-9a-f]{64}$/.test(fake.props.get('key')), '저장소에는 암호 글자가 아니라 확인값만 있음');
  check(list.every((s) => stored.includes(s.name)), '학생 전원이 올라감');
  await shot(p, '01-담당자-현황판');
}

async function LC() {
  const p = viewer = current = await openPage();
  await p.goto(link);
  await p.getByRole('heading', { name: '현황판 암호를 넣어 주세요' }).waitFor();
  check(!(await p.locator('header.app-header, nav').count()) && !(await text(p.locator('body'))).includes(list[0].name), '암호 전에는 학생 자료도 담당자 메뉴도 없음');
  const pw = p.locator('input[type="password"]');
  await pw.fill('틀린암호-9999');
  await button(p, '현황판 보기').click();
  await p.getByText('암호가 맞지 않습니다').waitFor();
  check(!(await tid(p, 'live-counts').count()), '틀린 암호로는 볼 수 없음');
  await p.locator('input[type="password"]').fill(PASSWORD);
  await button(p, '현황판 보기').click();
  await tid(p, 'live-counts').waitFor();
  check((await text(tid(p, 'live-status'))).includes('실시간'), '실시간 표시');

  const hostBoard = await (async () => { await nav(host, '④ 직접 고치기', 'S5'); return boardMap(host); })();
  const changed = list.filter((s) => hostBoard[s.name] !== ban(s));
  movedAtStart = changed.length;
  check((await text(tid(p, 'live-moved-count'))) === `${movedAtStart}명` && movedAtStart > 0, '기초 배정에서 바뀐 학생 수가 담당자 화면과 같음', movedAtStart);
  const rows = await tid(p, 'live-moved').locator('tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((c) => c.innerText.trim())));
  check(rows.length === movedAtStart && changed.every((s) => rows.some((row) => row[0].startsWith(s.name) && row.includes(ban(s)) && row.includes(hostBoard[s.name]))), '바뀐 학생의 기초 반 → 지금 반');
  check(await tid(p, 'live-moved').locator('.grade').count() === movedAtStart, '등급이 함께 보임');
  check((await text(tid(p, 'live-moved').locator('thead'))).includes('석차'), '석차가 함께 보임');

  await p.getByRole('tab', { name: /^관계 1건/ }).click();
  const rel = await text(tid(p, 'live-relations'));
  check(rel.includes('필수 분리') && rel.includes(relation.from) && rel.includes(relation.to) && rel.includes('지켜짐'), '관계와 지금 상태', rel.slice(0, 120));
  await p.getByRole('tab', { name: '새 반별' }).click();
  const names = await tid(p, 'live-new').locator('.live-name').allInnerTexts();
  check(names.length === list.length, '새 반별 명단에 전원', names.length);
  await p.getByRole('tab', { name: '기존 반별' }).click();
  await tid(p, 'live-old').getByRole('button', { name: /2반$/ }).click();
  const oldRows = await tid(p, 'live-old').locator('tbody tr th').allInnerTexts();
  const second = list.filter((s) => s.classNo === 2);
  check(oldRows.length === second.length && second.every((s) => oldRows.some((t) => t.startsWith(s.name))), '기존 2반 학생만');
  await shot(p, '02-담임-기존반별');

  await p.reload();
  await tid(p, 'live-counts').waitFor();
  check(!(await p.locator('input[type="password"]').count()), '새로고침해도 암호를 다시 묻지 않음');
  await p.getByRole('tab', { name: '기존 반별' }).click();
  check(await tid(p, 'live-old').getByRole('button', { name: /2반$/ }).getAttribute('aria-pressed') === 'true', '고른 기존 반을 기억함');
  await p.getByRole('tab', { name: /^바뀐 학생/ }).click();
  await shot(p, '03-담임-바뀐학생');
}

async function LD() {
  const p = current = host;
  const board = await boardMap(p);
  const free = list.filter((s) => board[s.name] === ban(s) && ![relation.from, relation.to].includes(s.name));
  const a = free[0];
  const b = free.find((s) => s.target !== a.target && s.gender === a.gender) ?? free.find((s) => s.target !== a.target);
  await card(p, a.name).click();
  await card(p, b.name).click();
  await button(p, '이대로 교환 확정').click();
  const after = await boardMap(p);
  check(after[a.name] === ban(b) && after[b.name] === ban(a), '담당자가 두 학생을 맞바꿈', [a.name, b.name]);

  current = viewer;
  const note = tid(viewer, 'live-fresh-note');
  await note.waitFor({ timeout: 15000 });
  const noteText = await text(note);
  check(noteText.includes(`${a.name} ${ban(a)} → ${ban(b)}`) && noteText.includes(`${b.name} ${ban(b)} → ${ban(a)}`), '담임 화면에 방금 바뀐 학생이 뜸', noteText);
  check((await text(tid(viewer, 'live-moved-count'))) === `${movedAtStart + 2}명`, '바뀐 학생 수가 늘어남');
  check(await tid(viewer, 'live-moved').locator('tr.live-fresh').count() === 2, '바뀐 줄 표시');
  await shot(viewer, '04-담임-방금바뀜');

  await button(host, '되돌리기').click();
  await viewer.waitForFunction((n) => document.querySelector('[data-testid="live-moved-count"]')?.textContent === n, `${movedAtStart}명`, { timeout: 15000 });
  check(true, '되돌리기도 담임 화면에 반영');
}

async function LE() {
  const p = current = viewer;
  net.down = true;
  await tid(p, 'live-status').getByText('연결이 끊겼습니다').waitFor({ timeout: 15000 });
  check(await tid(p, 'live-counts').isVisible(), '연결이 끊겨도 마지막 현황판은 그대로 보임');
  net.down = false;
  await tid(p, 'live-status').getByText('실시간', { exact: true }).waitFor({ timeout: 15000 });
  check(true, '연결이 돌아오면 다시 실시간');

  const phone = await openPage({ width: 390, height: 780 });
  try {
    await phone.goto(link);
    await phone.locator('input[type="password"]').fill(PASSWORD);
    await button(phone, '현황판 보기').click();
    await tid(phone, 'live-counts').waitFor();
    const wide = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(wide <= 1, '휴대전화 너비에서 화면이 옆으로 넘치지 않음', wide);
    await phone.getByRole('tab', { name: '새 반별' }).click();
    await shot(phone, '05-담임-휴대전화');
  } finally { await phone.context().close(); }
}

async function LF() {
  const p = current = host;
  await nav(p, '⑤ 현황판', 'S6');
  await button(p, '현황판 비우기').click();
  await button(p.locator('.modal'), '현황판 비우기').click();
  await tid(p, 'live-start').waitFor();
  check(fake.props.size === 0, '저장소가 비워짐(암호도 함께)');
  await viewer.getByText('아직 올라온 현황판이 없습니다.').waitFor({ timeout: 15000 });
  check(!(await tid(viewer, 'live-counts').count()), '담임 화면에서도 사라짐');

  // 다른 암호로 다시 켜면, 예전 암호를 기억한 담임 화면은 암호를 다시 묻는다.
  await p.locator('input[type="password"]').fill('새로정한암호-77');
  await tid(p, 'live-start').click();
  await tid(p, 'live-share-status').getByText('마지막으로 올린 시각').waitFor();
  await viewer.getByRole('heading', { name: '현황판 암호를 넣어 주세요' }).waitFor({ timeout: 15000 });
  check((await text(viewer.locator('body'))).includes('암호가 맞지 않습니다') && !(await tid(viewer, 'live-counts').count()), '암호가 바뀌면 예전 암호로는 볼 수 없음');
  await button(p, '공유 끄기').click();
  const calls = fake.calls.length;
  await nav(p, '④ 직접 고치기', 'S5');
  check(fake.calls.length === calls, '공유를 끄면 더 올리지 않음');

  // 기억한 암호로 다시 켜면 머리글에 공유 중 표시가 뜨고, 자료를 통째로 지우면(처음부터 새로 시작) 공유가 스스로 꺼진다.
  await nav(p, '⑤ 현황판', 'S6');
  await tid(p, 'live-resume').click();
  await tid(p, 'live-share-status').getByText('마지막으로 올린 시각').waitFor();
  const badge = p.locator('header').getByText('현황판 공유 중');
  check(await badge.isVisible(), '공유 중에는 머리글에 표시');
  await nav(p, '① 준비', 'S1');
  await p.locator('summary', { hasText: '처음부터 새로 시작' }).click();
  await button(p, '처음부터 새로 시작').click();
  await button(p.locator('.modal'), '지우고 새로 시작').click();
  await badge.waitFor({ state: 'hidden' });
  const after = fake.calls.length;
  await p.waitForTimeout(1500);
  check(fake.calls.length === after, '자료를 지운 뒤에는 올리지 않음');
}

try {
  for (const fn of [LA, LB, LC, LD, LE, LF]) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(fn.name)) continue;
    await r.scenario(fn.name, fn);
  }
  await r.scenario('공통', async () => {
    for (const key of ['consoleErrors', 'pageErrors']) {
      const items = records.flatMap((rec) => rec[key]).filter((t) => !/net::ERR_FAILED|Failed to load resource/.test(t));
      check(items.length === 0, `${key} 0건`, items.slice(0, 3));
    }
    const outside = records.flatMap((rec) => rec.external).filter((u) => !u.startsWith(STORE_URL));
    check(outside.length === 0, '현황판 저장소 말고는 밖으로 나가는 요청 없음', outside.slice(0, 3));
  });
} finally {
  await browser.close();
  await server.close();
  const seconds = (Date.now() - start) / 1000;
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ seconds, results: r.results }, null, 2));
  console.log(`${r.results.filter((a) => a.ok).length}/${r.results.length}`, `${seconds}초`);
  if (r.results.some((a) => !a.ok)) process.exitCode = 1;
}
