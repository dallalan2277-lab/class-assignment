// full_flow.spec.mjs — Gate 1 실제 브라우저 E2E (시스템 Chrome/Edge + playwright-core, 화면 없이)
//
// 실행:  npm.cmd run build  →  node test/e2e/full_flow.spec.mjs      (app 폴더에서)
//        E2E_BROWSER=msedge 로 Edge 를 고를 수 있다. 결과 JSON: test/e2e/.out/result.json (덮어씀)
//
// 모든 자료는 합성(가상)이다: 이름 '시험학생NNN', 가이드 샌드박스 '가상학생NNN'.
// 검증 대상은 프로덕션 빌드(dist/)이며, 127.0.0.1 정적 서버로만 내준다. 외부 도메인 요청은 0건이어야 한다.
//
// 시나리오(순서대로 이어진다 — 한 담당자 창에서 실제 업무 흐름 그대로)
//   W   첫 진입 환영 카드
//   E1·E2 명단(.xlsx)·성적(CSV) 가져오기 → 학급별 배포 → 담임 5명(각자 다른 '컴퓨터'=다른 브라우저 문맥) 세로 슬라이더·관계 입력 → 일부 미제출 시 원클릭 차단 → 전원 제출 시 활성
//   E3  반별 비밀번호 일괄 수합 · 중복 통합 · 충돌 해소 · 구버전 거부
//   E4  원클릭 자동 편성(첫 초안 → 1안) · 7단계 누적 막대 합계 일치 · 편차 설명 카드 · 2~3안 비교
//   T1  ▶ 가이드(담당자 트랙) — 실제 작업이 있는 상태에서 시작 → 스포트라이트·코치 바·실제 요소 클릭 진행 → 종료 후 원래 작업 100% 복구 + ? 설명 보기
//   T2  ▶ 가이드(담임 트랙) — 미검토 학생 → 세로 슬라이더 → 관계 검색 → 종료·복구
//   SEL 화면별 data-tour 선택자 실제 렌더 확인
//   E5  1:1 맞교환 · 듀엣 맞교환 · 필수 위반 교환 차단 · 되돌리기 · 미리보기=확정 수치 · 전자칠판(BroadcastChannel) 실시간 동기화·민감정보 0건
//   E6  최종 확정 · 게시용/교사용 엑셀·CSV · 누출 0건 · 작업 파일 저장·다시 열기 · 세션 끝내기
//   FX  1차 검수(Astra) 결함 재확인 — 잘못된 설정 중 제출 유지 · 반 수 축소 시 고정 보류 · 배포 중 가이드 보류
//   FN  2차 검수(Neon) 결함 재확인(1280×720) — 파일 만드는 중 입력 잠금 · 오류 문장 쉬운 말 · 세기 다른 관계의 학생 이름 · 출력 열 안내=실제 파일 · 가이드에서 찾은 학생 누르기 · 코치 바 자리
//   HX  성적 미사용 모드 + HiGHS(wasm) 지연 로딩으로 불가능(INFEASIBLE) 증명
//   PERF 실제 브라우저 성능 · NET 외부 요청/콘솔 오류/미처리 예외 0건
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serveDist, launchBrowser, recordContext, createRunner, sleep, APP_ROOT } from './helpers.mjs';
import {
  mainRoster, smallRoster, writeRosterXlsx, writeScoresCsv, gradePlan, MAIN_RELATIONS, MEMO_SECRET, relationFreeNames,
  wheelRelations, classKey, WORKSPACE_KEY, nameOf, readXlsxRows, NAME_PREFIX,
} from './data.mjs';
import { TOUR_CONTRACT_IDS, SCREEN_HELP_TOURS, COACH_RIBBON_TEXT } from '../../src/ui/tutorial/tourSteps.mjs';
import { unpackClasspack } from '../../src/core/crypto/crypto_pack.mjs';

const OUT = path.join(APP_ROOT, 'test', 'e2e', '.out');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-e2e-'));
const VIEW = { width: 1440, height: 900 };
const perf = {};
const notes = [];
let diagPage = null; // 실패 때 화면을 찍어 둘 담당자 창
const r = createRunner({
  onFail: async (name, n) => {
    if (!diagPage) return;
    fs.mkdirSync(OUT, { recursive: true });
    await diagPage.screenshot({ path: path.join(OUT, `fail-${n}.png`) });
    const info = await diagPage.evaluate(() => ({ screen: document.querySelector('.app')?.dataset.screen, coach: document.querySelector('.tcoach')?.innerText.slice(0, 400), main: document.querySelector('main')?.innerText.slice(0, 1500) }));
    fs.writeFileSync(path.join(OUT, `fail-${n}.json`), JSON.stringify(info, null, 2));
  },
});
const { check } = r;

// ---------------------------------------------------------------------------
// 작은 도우미
// ---------------------------------------------------------------------------
const NO_WELCOME = () => { try { sessionStorage.setItem('ca_seen_welcome', '1'); } catch { /* about:blank 등 */ } };
/** BroadcastChannel 로 받은 모든 메시지를 기록(전자칠판 개인정보 검사용). 앱 동작은 바꾸지 않는다. */
const BC_SPY = () => {
  if (typeof BroadcastChannel === 'undefined' || window.__bcSpy) return;
  window.__bcSpy = true;
  window.__bcLog = [];
  const Native = BroadcastChannel;
  class Spy extends Native {
    constructor(name) {
      super(name);
      this.addEventListener('message', (ev) => { try { window.__bcLog.push({ channel: name, data: JSON.parse(JSON.stringify(ev.data)) }); } catch { window.__bcLog.push({ channel: name, data: String(ev.data) }); } });
    }
  }
  window.BroadcastChannel = Spy;
};

async function newContext(browser, origin, { welcome = false, spy = false, viewport = VIEW } = {}) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, locale: 'ko-KR' });
  if (!welcome) await ctx.addInitScript(NO_WELCOME);
  if (spy) await ctx.addInitScript(BC_SPY);
  const rec = recordContext(ctx, origin);
  ctx.__rec = rec;
  return ctx;
}

async function download(page, click, dir = WORK) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), click()]);
  const file = path.join(dir, `${Date.now()}-${d.suggestedFilename()}`);
  await d.saveAs(file);
  return { file, name: d.suggestedFilename(), bytes: fs.readFileSync(file) };
}

const screenOf = (page) => page.evaluate(() => document.querySelector('.app')?.dataset.screen ?? (document.querySelector('.wb') ? 'S8' : null));
const textOf = async (loc) => ((await loc.count()) ? (await loc.first().innerText()).trim() : '');
async function waitScreen(page, code, timeout = 15000) { await page.waitForFunction((c) => document.querySelector('.app')?.dataset.screen === c, code, { timeout }); }
const containsName = (buf) => Buffer.from(buf).includes(Buffer.from(NAME_PREFIX, 'utf8'));

/** 화면 안에서 performance.now() 로 시각을 찍는 감시기(CSP 를 건드리지 않게 정해진 조건 종류만 쓴다). */
async function armWatch(page, conds, clickSel = null) {
  await page.evaluate(({ conds, clickSel }) => {
    window.__marks = {};
    const test = (c) => {
      const els = [...document.querySelectorAll(c.sel)];
      if (c.kind === 'exists') return els.length > 0;
      if (c.kind === 'text') return els.some((e) => new RegExp(c.re).test(e.textContent || ''));
      if (c.kind === 'gone') return els.length === 0;
      return false;
    };
    const run = () => { for (const [k, c] of Object.entries(conds)) if (window.__marks[k] === undefined && test(c)) window.__marks[k] = performance.now(); };
    window.__mo?.disconnect();
    window.__mo = new MutationObserver(run);
    window.__mo.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    if (clickSel) {
      const onClick = (e) => { if (e.target.closest?.(clickSel) && window.__marks.click === undefined) window.__marks.click = performance.now(); };
      document.addEventListener('click', onClick, true);
    }
  }, { conds, clickSel });
}
const readMarks = (page) => page.evaluate(() => ({ ...window.__marks }));

/** 미리보기 표(전→후) 읽기: { 반이름: { 인원:{before,after}, ... } } */
async function readPreview(page) {
  return page.evaluate(() => {
    const t = document.querySelector('[data-tour="s5-preview-panel"] table');
    if (!t) return null;
    const heads = [...t.querySelectorAll('thead th')].slice(1).map((th) => th.textContent.trim());
    const out = Object.fromEntries(heads.map((h) => [h, {}]));
    for (const tr of t.querySelectorAll('tbody tr')) {
      const key = tr.querySelector('th')?.textContent.trim();
      [...tr.querySelectorAll('td')].forEach((td, i) => {
        const nums = (td.textContent.match(/-?\d+(\.\d+)?/g) || []).map(Number);
        if (nums.length) out[heads[i]][key] = { before: nums[0], after: nums.length > 1 ? nums[1] : nums[0] };
      });
    }
    return out;
  });
}
/** S4/S9 반별 지표 표 읽기 */
async function readMetrics(page) {
  return page.evaluate(() => {
    const t = [...document.querySelectorAll('table')].find((x) => /새 반별 인원/.test(x.querySelector('caption')?.textContent || ''));
    if (!t) return null;
    const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    const rows = {};
    for (const tr of t.querySelectorAll('tbody tr')) {
      const cls = tr.querySelector('th')?.textContent.trim();
      const vals = [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\(쏠림 경고\)/, '').trim());
      rows[cls] = Object.fromEntries(heads.slice(1).map((h, i) => [h, vals[i]]));
    }
    return { heads, rows };
  });
}
/** S5 보드: 학생 이름 → 새 반 이름 */
async function boardMap(page) {
  return page.evaluate(() => {
    const m = {};
    for (const col of document.querySelectorAll('.board-col')) {
      const cls = col.querySelector('.board-head h3 span')?.textContent.trim();
      for (const n of col.querySelectorAll('.scard-name')) m[n.textContent.replace('🔗', '').trim()] = cls;
    }
    return m;
  });
}
const card = (page, name) => page.locator('.scard', { has: page.locator('.scard-name', { hasText: new RegExp(`${name}$`) }) });

// ---------------------------------------------------------------------------
// 담임 한 명(다른 PC = 다른 브라우저 문맥)의 입력
// ---------------------------------------------------------------------------
async function homeroomOpen(page, origin, packFile, key) {
  await page.goto(`${origin}/`);
  await page.click('[data-tour="s0-role-homeroom"]');
  await waitScreen(page, 'S2');
  await page.locator('input[type=file][accept=".classpack"]').first().setInputFiles(packFile);
  await page.getByLabel('파일 비밀번호', { exact: true }).fill(key);
  const t0 = Date.now();
  await page.getByRole('button', { name: '열기', exact: true }).click();
  await page.waitForSelector('[data-tour="s2-student-list"] table', { timeout: 30000 });
  return Date.now() - t0;
}
async function selectHomeroomStudent(page, name) {
  await page.locator('[data-tour="s2-student-list"] tbody tr', { has: page.locator('.rowbtn', { hasText: name }) }).click();
  await page.waitForFunction((n) => document.querySelector('.split-side h2')?.textContent.includes(n), name);
}
async function setGradeBySlider(page, name, grade) {
  await selectHomeroomStudent(page, name);
  const slider = page.locator('[data-tour="s2-grade-slider"]');
  await slider.focus();
  if (grade === 3) await page.keyboard.press('Home');
  else if (grade === -3) await page.keyboard.press('End');
  else {
    await page.keyboard.press('0');
    for (let i = 0; i < Math.abs(grade); i++) await page.keyboard.press(grade > 0 ? 'ArrowUp' : 'ArrowDown');
  }
  const now = Number(await slider.getAttribute('aria-valuenow'));
  if (now !== grade) throw new Error(`${name} 슬라이더 값 ${now} ≠ ${grade}`);
  await page.keyboard.press('Enter'); // 이 등급으로 확인 · 다음 학생
}
async function addRelation(page, rel) {
  await selectHomeroomStudent(page, rel.from);
  await page.selectOption('#s2-rel-type', rel.type);
  await page.fill('#s2-rel-q', rel.to);
  await page.locator('ul[aria-label="찾은 학생"] button', { hasText: rel.to }).first().click();
  if (rel.memo) await page.fill('#s2-rel-reason', rel.memo);
  await page.getByRole('button', { name: '관계 등록', exact: true }).click();
  await page.waitForFunction((to) => [...document.querySelectorAll('.split-side .dev-line')].some((li) => li.textContent.includes(to)), rel.to);
}
async function homeroomSubmit(page, key) {
  await page.getByLabel('파일 비밀번호(담당 선생님께 받은 우리 반 비밀번호)').fill(key);
  const btn = page.locator('[data-tour="s2-btn-submit"]');
  await page.waitForFunction(() => !document.querySelector('[data-tour="s2-btn-submit"]')?.disabled);
  const t0 = Date.now();
  const d = await download(page, () => btn.click());
  return { ...d, ms: Date.now() - t0 };
}

// ---------------------------------------------------------------------------
// 담당자 쪽 도우미
// ---------------------------------------------------------------------------
async function coordinatorSetup(page, origin, { rosterFile, scoresFile = null, classCount = null, keys }) {
  await page.goto(`${origin}/`);
  await page.click('[data-tour="s0-role-coordinator"]');
  await waitScreen(page, 'S1');
  await page.locator('[data-tour="s1-import-roster"] input[type=file]').setInputFiles(rosterFile);
  await page.waitForSelector('text=/학생 \\d+명을 읽었습니다/', { timeout: 20000 });
  const readText = await textOf(page.locator('.banner--ok', { hasText: '명을 읽었습니다' }));
  await page.getByRole('button', { name: '이 명단으로 시작하기', exact: true }).click();
  await page.waitForSelector('[data-tour="s1-roster-summary"] table');
  let scoreText = null;
  if (scoresFile) {
    await page.locator('label.check', { hasText: '성적 미사용' }).locator('input').uncheck();
    await page.locator('[data-tour="s1-import-scores"] input[type=file]').setInputFiles(scoresFile);
    await page.waitForSelector('text=/명단과 맞은 학생/', { timeout: 20000 });
    scoreText = await textOf(page.locator('[data-tour="s1-import-scores"] p', { hasText: '명단과 맞은 학생' }));
    await page.getByRole('button', { name: '이 성적 반영하기', exact: true }).click();
    await page.waitForSelector('text=/성적을 사용합니다/');
  }
  if (classCount) {
    await page.fill('#s1-k', String(classCount));
    await page.press('#s1-k', 'Tab');
    await page.waitForFunction((k) => document.querySelectorAll('[data-tour="s1-class-settings"] tbody tr').length === k, classCount);
  }
  const keyInputs = page.locator('section[aria-labelledby="s1-dist"] .grid-auto input');
  const n = await keyInputs.count();
  for (let i = 0; i < n; i++) await keyInputs.nth(i).fill(keys[i]);
  await armWatch(page, { packs: { kind: 'exists', sel: 'section[aria-labelledby="s1-dist"] table tbody tr' } }, '[data-tour="s1-btn-distribute"]');
  await page.click('[data-tour="s1-btn-distribute"]');
  await page.waitForSelector('section[aria-labelledby="s1-dist"] table tbody tr', { timeout: 60000 });
  const m = await readMarks(page);
  const packRows = page.locator('section[aria-labelledby="s1-dist"] table tbody tr');
  const packs = [];
  for (let i = 0; i < (await packRows.count()); i++) {
    packs.push(await download(page, () => packRows.nth(i).getByRole('button', { name: '내려받기', exact: true }).click()));
  }
  return { readText, scoreText, packs, buildPacksMs: m.packs - m.click, classes: n };
}
async function importSubmissions(page, files) {
  // 지난번 '방금 연 결과' 목록을 지워 이번 결과만 읽는다
  const clear = page.locator('section[aria-labelledby="s3-import"]').getByRole('button', { name: '목록 지우기', exact: true });
  if (await clear.count()) await clear.click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-labelledby="s3-import"] .dev-line').length === 0);
  const t0 = await page.evaluate(() => performance.now());
  await page.locator('[data-tour="s3-dropzone"] input[type=file]').setInputFiles(files);
  await page.waitForFunction((n) => document.querySelectorAll('[aria-labelledby="s3-import"] .dev-line').length >= n && !document.querySelector('.busy-bar'), files.length, { timeout: 60000 });
  await sleep(100);
  const t1 = await page.evaluate(() => performance.now());
  const lines = await page.locator('[aria-labelledby="s3-import"] .dev-line').allInnerTexts();
  return { lines, ms: t1 - t0 };
}
/** 앞 시나리오가 실패해 가이드가 켜진 채 남았으면 정리(다음 시나리오가 엉뚱하게 막히지 않게) */
async function ensureNoTour(page) {
  if (await page.locator('.tribbon-exit').count()) { await page.click('.tribbon-exit'); await page.waitForSelector('.tcoach', { state: 'detached' }).catch(() => {}); notes.push('앞 시나리오가 끝나지 않아 가이드를 강제로 종료함'); }
  if (await page.locator('.tip').count()) await page.keyboard.press('Escape');
}
async function oneClickEnabled(page) { return !(await page.locator('[data-tour="s3-btn-oneclick"]').isDisabled()); }

// ---------------------------------------------------------------------------
// 실행
// ---------------------------------------------------------------------------
const server = await serveDist();
const { browser, kind: browserKind, executablePath, version: browserVersion } = await launchBrowser();
const contexts = [];
const state = {}; // 시나리오 사이에 넘기는 값
console.log(`브라우저: ${browserKind} ${browserVersion} (${executablePath})\n서버: ${server.origin}\n임시 폴더: ${WORK}`);

try {
  // 합성 자료 파일
  const roster = mainRoster();
  const rosterFile = writeRosterXlsx(roster, path.join(WORK, '합성명단_136명.xlsx'));
  const scoresFile = writeScoresCsv(roster, path.join(WORK, '합성성적.csv'));
  const keys = [1, 2, 3, 4, 5].map(classKey);

  const coordCtx = await newContext(browser, server.origin, { spy: true });
  contexts.push(coordCtx);
  const page = await coordCtx.newPage();
  diagPage = page;

  // -------------------------------------------------------------------------
  await r.scenario('W. 첫 진입 환영 카드(처음 접속) — 바로 시작 / 다시 안 뜸', async () => {
    const ctx = await newContext(browser, server.origin, { welcome: true });
    contexts.push(ctx);
    const p = await ctx.newPage();
    await p.goto(`${server.origin}/`);
    await p.waitForSelector('.twelcome', { timeout: 10000 });
    check(await p.locator('.twelcome-group', { hasText: '처음이에요 — 가이드와 함께 시작' }).isVisible(), '환영 카드: "🌱 처음이에요 — 가이드와 함께 시작" 표시');
    check((await p.locator('.twelcome-choice').count()) === 2, '환영 카드: 담당자·담임 가이드 2가지 선택지');
    await p.getByRole('button', { name: '바로 시작하기', exact: true }).click();
    await p.waitForSelector('.twelcome', { state: 'detached' });
    const stored = await p.evaluate(() => ({ s: { ...sessionStorage }, l: { ...localStorage } }));
    check(stored.s.ca_seen_welcome === '1' && Object.keys(stored.s).length === 1 && Object.keys(stored.l).length === 0, '브라우저 저장소에는 ca_seen_welcome=1 하나만', stored);
    await p.reload();
    await p.waitForSelector('.app');
    await sleep(500);
    check((await p.locator('.twelcome').count()) === 0, '새로 고쳐도 환영 카드가 다시 뜨지 않음');
    // 환영 카드에서 담임 가이드 고르기 → 코치 시작
    const ctx2 = await newContext(browser, server.origin, { welcome: true });
    contexts.push(ctx2);
    const p2 = await ctx2.newPage();
    await p2.goto(`${server.origin}/`);
    await p2.waitForSelector('.twelcome');
    await p2.locator('.twelcome-choice').nth(1).click();
    await p2.waitForSelector('.tcoach-bar');
    check((await textOf(p2.locator('.tcoach-title'))).includes('담임'), '환영 카드 → 담임 가이드 시작', await textOf(p2.locator('.tcoach-title')));
    await p2.close(); await p.close();
  });

  // -------------------------------------------------------------------------
  await r.scenario('E1·E2. 명단·성적 가져오기 → 학급별 배포 → 담임 입력(세로 슬라이더·타 학급 관계) → 일부 미제출 차단 → 전원 제출 시 활성', async () => {
    const s = await coordinatorSetup(page, server.origin, { rosterFile, scoresFile, keys });
    check(/학생 137명을 읽었습니다 — 편성 대상 136명\(남 67명, 여 69명\), 제외 1명/.test(s.readText), '엑셀(.xlsx) 명단 읽기: 137명 중 편성 대상 136명(남 67·여 69), 전출 제외 1명', s.readText);
    check(/맞은 학생 136명/.test(s.scoreText) && /성적 없음 2명/.test(s.scoreText), '성적표(CSV) 반영: 136명 매칭, 성적 없음 2명은 0점이 아닌 "성적 없음"', s.scoreText);
    const summary = await textOf(page.locator('[data-tour="s1-roster-summary"]'));
    check(summary.includes('편성 대상 136명') && summary.includes('남 67명 · 여 69명'), '명단 요약 136명(남 67·여 69)');
    check(s.packs.length === 5 && s.packs.every((p) => p.name.endsWith('.classpack')), '학급별 배포 파일 5개 내려받기', s.packs.map((p) => p.name));
    check(s.packs.every((p) => !containsName(p.bytes)), '배포 파일 안에 학생 이름 평문 0건(암호화)');
    perf.buildPacks5Ms = s.buildPacksMs;
    perf.packEncryptPerFileMs = s.buildPacksMs / 5;
    state.packs = s.packs;

    // 담임 5명: 각자 다른 브라우저 문맥(다른 PC 와 같음)
    state.submissions = {};
    perf.homeroomOpenMs = [];
    perf.homeroomSubmitMs = [];
    const sizes = [27, 27, 27, 27, 28];
    for (let c = 1; c <= 5; c++) {
      const ctx = await newContext(browser, server.origin);
      contexts.push(ctx);
      const hp = await ctx.newPage();
      perf.homeroomOpenMs.push(await homeroomOpen(hp, server.origin, s.packs[c - 1].file, keys[c - 1]));
      const head = await textOf(hp.locator('.page-head p'));
      check(head.includes(`0/${sizes[c - 1]}명`), `${c}반 담임: 배포 파일 열기 — 처음에는 모두 미검토(0/${sizes[c - 1]})`, head);
      if (c === 1) check((await hp.locator('[data-tour="s2-first-unreviewed"]').count()) === 1, '첫 미검토 학생 표시(s2-first-unreviewed)');
      // 미검토 상태에서는 제출 버튼이 꺼져 있음
      await hp.getByLabel('파일 비밀번호(담당 선생님께 받은 우리 반 비밀번호)').fill(keys[c - 1]);
      check(await hp.locator('[data-tour="s2-btn-submit"]').isDisabled(), `${c}반: 미검토 학생이 남아 있으면 [제출 파일 만들기] 꺼짐`);
      for (const g of gradePlan(c, sizes[c - 1])) await setGradeBySlider(hp, g.name, g.grade);
      for (const rel of MAIN_RELATIONS[c]) await addRelation(hp, rel);
      const dist = await textOf(hp.locator('[data-tour="s2-class-distribution"]'));
      const plan = gradePlan(c, sizes[c - 1]);
      const cnt = (g) => plan.filter((x) => x.grade === g).length;
      check(dist.includes(`+3 · ${cnt(3)}명`) && dist.includes(`−3 · ${cnt(-3)}명`) && dist.includes('미검토 · 0명'), `${c}반: 세로 슬라이더로 ${sizes[c - 1]}명 모두 입력(+3 ${cnt(3)}명, −3 ${cnt(-3)}명, 미검토 0)`, dist);
      if (c === 1) {
        const sub1 = await homeroomSubmit(hp, keys[0]);
        check(/1반_제출_v1\.classpack$/.test(sub1.name), '1반: 제출 파일 v1', sub1.name);
        // 제출 뒤 고치기 → v2 (구버전 거부 시험용)
        await setGradeBySlider(hp, nameOf(1, 10), 1);
        const sub2 = await homeroomSubmit(hp, keys[0]);
        check(/1반_제출_v2\.classpack$/.test(sub2.name), '1반: 제출 뒤 고쳐 다시 만들면 v2', sub2.name);
        state.submissions[1] = sub2;
        state.oldV1 = sub1;
        perf.homeroomSubmitMs.push(sub1.ms, sub2.ms);
      } else {
        const sub = await homeroomSubmit(hp, keys[c - 1]);
        state.submissions[c] = sub;
        perf.homeroomSubmitMs.push(sub.ms);
      }
      check(!containsName(state.submissions[c].bytes), `${c}반 제출 파일 안에 이름 평문 0건(암호화)`);
      await hp.close();
    }

    // 담당자: 1~4반만 먼저 수합 → 원클릭 꺼짐
    await page.getByRole('button', { name: '다음: 제출 모으기로', exact: true }).click();
    await waitScreen(page, 'S3');
    const first = await importSubmissions(page, [1, 2, 3, 4].map((c) => state.submissions[c].file));
    perf.import4FilesMs = first.ms;
    check(first.lines.filter((l) => l.startsWith('✔')).length === 4, '제출 파일 4개를 반별 비밀번호로 한 번에 자동으로 열어 받음', first.lines);
    check(!(await oneClickEnabled(page)), '5반 미제출 → [자동 반편성 생성] 꺼짐');
    const status = await textOf(page.locator('section[aria-labelledby="s3-run"]'));
    check(status.includes('5반의 제출 완료가 필요합니다'), '미제출 반 안내: "5반의 제출 완료가 필요합니다"');
  });

  // -------------------------------------------------------------------------
  await r.scenario('E3. 반별 비밀번호 일괄 수합 · 중복 통합 · 충돌 해소 · 구버전 거부', async () => {
    if (!state.submissions) throw new Error('E1·E2 결과가 없어 건너뜀');
    const old = await importSubmissions(page, [state.oldV1.file]);
    const oldLine = old.lines.find((l) => l.includes('v1')) ?? old.lines.join(' / ');
    check(oldLine.startsWith('✖') && oldLine.includes('오래된 버전'), '구버전(1반 v1) 파일은 거부하고 최신(v2)을 그대로 둠', oldLine);
    const table = await textOf(page.locator('[data-tour="s3-collect-table"]'));
    check(/1반\s+제출 완료\s+27\/27명[\s\S]*v2/.test(table), '수합 현황: 1반은 v2 유지', table.split('\n').slice(0, 3).join(' | '));
    const last = await importSubmissions(page, [state.submissions[5].file]);
    check(last.lines.some((l) => l.startsWith('✔') && l.includes('5반')), '5반 제출 받음');
    const head = await textOf(page.locator('#s3-table + span, section[aria-labelledby="s3-table"] .section-head span'));
    check(head.includes('제출 완료 5/5반'), '수합 현황: 제출 완료 5/5반', head);
    const dup = await textOf(page.locator('section[aria-labelledby="s3-dup"]'));
    check(dup.includes('똑같이 입력한 관계 1건은 하나로 합쳤습니다') && dup.includes(nameOf(1, 3)) && dup.includes(nameOf(2, 1)), '중복 통합: 1반·2반이 똑같이 입력한 필수 동반(103·201) 1건을 하나로', dup.split('\n').slice(0, 3).join(' | '));
    check(!(await oneClickEnabled(page)), '열린 관계 충돌 1건 → 원클릭 여전히 꺼짐');
    check((await textOf(page.locator('section[aria-labelledby="s3-run"]'))).includes('관계 충돌 1건을 먼저 정해 주세요'), '충돌 안내 문구');
    // 충돌 해소: 필수 분리는 남기고, 동반 권장은 뺀다(사람이 직접)
    const item = page.locator('[data-tour="s3-conflict-panel"] li.subblock').first();
    const txt = await item.innerText();
    check(txt.includes(nameOf(3, 1)) && txt.includes(nameOf(4, 1)), '충돌: 3반 "필수 분리" ↔ 4반 "동반 권장" (301·401)');
    const segs = item.locator('.seg');
    for (let i = 0; i < (await segs.count()); i++) {
      const label = await segs.nth(i).getAttribute('aria-label');
      await segs.nth(i).getByRole('button', { name: label.includes('필수 분리') ? '남김' : '뺌' }).click();
    }
    check((await item.innerText()).includes('이렇게 정하면'), '확정 전 영향 미리보기 표시');
    check(await item.getByRole('button', { name: '이 결정 확정', exact: true }).isDisabled(), '결정한 사람 이름이 없으면 확정 불가');
    await item.locator('input[id^="res-by-"]').fill('합성 학년부장');
    await item.getByRole('button', { name: '이 결정 확정', exact: true }).click();
    await page.waitForSelector('[data-tour="s3-conflict-panel"] .badge--ok');
    check(await oneClickEnabled(page), '충돌을 정하자 [자동 반편성 생성] 켜짐');
    const keyBadge = await textOf(page.locator('section[aria-labelledby="s3-import"] .subblock .badge').first());
    check(keyBadge.includes('기억하고 있습니다'), '반별 비밀번호는 이 창 메모리에만 기억', keyBadge);
    state.keyBadge = keyBadge;
  });

  // -------------------------------------------------------------------------
  await r.scenario('E4. 원클릭 자동 편성 → 첫 초안 → 최선 1안 · 7단계 누적 막대 합계 일치 · 편차 설명 카드 · 2~3안 비교', async () => {
    if (!(await oneClickEnabled(page))) throw new Error('원클릭이 켜지지 않아 건너뜀');
    await armWatch(page, {
      firstDraft: { kind: 'text', sel: 'section[aria-labelledby="s3-run"] .banner-title', re: '첫 초안' },
      chart: { kind: 'exists', sel: '[data-tour="s4-grade-chart"].gbar' },
      card: { kind: 'text', sel: '[data-tour="s4-deviation-card"] .devcard-toggle', re: '차이 \\d+건|설명할 만한 차이가 없습니다' },
    }, '[data-tour="s3-btn-oneclick"]');
    await page.click('[data-tour="s3-btn-oneclick"]');
    await page.waitForSelector('[data-tour="s4-grade-chart"].gbar', { timeout: 60000 });
    await page.waitForFunction(() => /차이 \d+건|설명할 만한/.test(document.querySelector('[data-tour="s4-deviation-card"] .devcard-toggle')?.textContent || ''), null, { timeout: 30000 });
    const m = await readMarks(page);
    perf.firstDraftMs = m.firstDraft !== undefined ? m.firstDraft - m.click : null;
    perf.plan1Ms = m.chart - m.click;
    perf.plan1WithCardMs = m.card - m.click;
    check(perf.plan1Ms < 20000, `1안 완성(검증·편차 카드 포함) ${Math.round(perf.plan1Ms)}ms`);
    if (perf.firstDraftMs != null) check(perf.firstDraftMs < perf.plan1Ms, `첫 초안 안내가 1안보다 먼저(${Math.round(perf.firstDraftMs)}ms)`);
    else notes.push('첫 초안 단계 문구가 화면에 그려지기 전에 다음 단계로 넘어가 시각을 잡지 못함');
    await waitScreen(page, 'S4');
    const head = await textOf(page.locator('.page-head'));
    check(/결과 보기 — A안/.test(head), '첫 결과 A안 표시', head.split('\n')[0]);

    // 7단계 누적 막대: 구간 합 = 막대 옆 인원 = 지표 표 인원, 전체 136
    const bars = await page.evaluate(() => [...document.querySelectorAll('[data-tour="s4-grade-chart"] .gbar-row')].map((row) => ({
      label: row.querySelector('.gbar-label')?.textContent.trim(),
      total: Number((row.querySelector('.gbar-total')?.textContent.match(/\d+/) || [0])[0]),
      segs: [...row.querySelectorAll('.gbar-seg')].map((b) => Number((b.getAttribute('aria-label').match(/· (\d+)명\(/) || [0, 0])[1])),
      gaps: row.querySelectorAll('.gbar-gap').length,
    })));
    const metrics = await readMetrics(page);
    check(bars.length === 5, '막대 5개(새 반 5개)');
    check(bars.every((b) => b.segs.reduce((a, x) => a + x, 0) === b.total), '각 막대: 7단계 구간 인원 합 = 그 반 인원', bars.map((b) => `${b.label}:${b.segs.join('+')}=${b.total}`).join(' '));
    check(bars.reduce((a, b) => a + b.total, 0) === 136, '막대 전체 합 136명');
    check(bars.every((b) => Number(metrics.rows[b.label]?.['인원']) === b.total), '막대 인원 = 반별 지표 표 인원');
    check(bars.every((b) => b.gaps === 2), '음 | 0 | 양 경계 틈 2개');
    check(['양(+) 학생 수', '음(−) 학생 수', '양의 합계', '음의 강도 합계', '+3', '−3'].every((h) => metrics.heads.includes(h)), 'P−N 순합 하나가 아니라 양·음 학생 수·P·N·+3·−3 을 따로 표시', metrics.heads.join(','));
    check(metrics.heads.some((h) => h.startsWith('성적 평균')), '성적 사용 모드: 성적 평균 열 표시');
    const sizes = Object.values(metrics.rows).map((x) => Number(x['인원']));
    check(Math.max(...sizes) - Math.min(...sizes) <= 1, '반별 인원 27~28명', sizes.join(','));
    // 구간 누르면 학생 이름
    await page.locator('[data-tour="s4-grade-chart"] .gbar-seg').first().click();
    check((await page.locator('.gbar-detail .name-chip').count()) > 0, '막대 구간을 누르면 그 학생들 이름 표시');

    // 편차 설명 카드
    await page.click('[data-tour="s4-deviation-card"] .devcard-toggle');
    const dev = await textOf(page.locator('[data-tour="s4-deviation-card"]'));
    check(dev.includes('① 나누어떨어지지 않아 피할 수 없는 차이') && dev.includes('136명 ÷ 5개 반'), '편차 설명 카드: 나눗셈 근거(136명 ÷ 5개 반) 제시', dev.split('\n').slice(0, 4).join(' | '));
    check(!/가중치|weight/i.test(dev), '편차 설명에 가중치 숫자·수식 노출 없음');
    state.devText = dev;

    // 2~3안 비교
    await armWatch(page, { compare: { kind: 'exists', sel: 'section[aria-labelledby="s4-compare"] thead th:nth-child(4)' } }, '[data-tour="s4-btn-more-candidates"]');
    await page.click('[data-tour="s4-btn-more-candidates"]');
    await page.waitForSelector('section[aria-labelledby="s4-compare"]', { timeout: 60000 });
    const mm = await readMarks(page);
    perf.multi3Ms = (mm.compare ?? (await page.evaluate(() => performance.now()))) - mm.click;
    const cmpHeads = await page.locator('section[aria-labelledby="s4-compare"] thead th').allInnerTexts();
    check(cmpHeads.length >= 4, `편성안 나란히 비교: ${cmpHeads.length - 1}개 안`, cmpHeads.join(' | '));
    const cmp = await textOf(page.locator('section[aria-labelledby="s4-compare"]'));
    check(cmp.includes('양의 합계 차이') && cmp.includes('음의 강도 합계 차이') && cmp.includes('성적 평균 차이'), '비교 항목: 양·음 따로 + 성적 평균 차이');
    check((await page.locator('[role=tablist][aria-label="편성안 고르기"] [role=tab]').count()) >= 4, '편성안 탭 4개 이상(A안 + 비교안)');
    // A안으로 돌아가 작업
    await page.locator('[role=tab]', { hasText: /^A안/ }).first().click();
    await page.waitForFunction(() => /결과 보기 — A안/.test(document.querySelector('.page-head h1')?.textContent || ''));
    state.planReady = true;
  });

  // -------------------------------------------------------------------------
  await r.scenario('T1. ▶ 가이드(담당자 트랙) — 실제 작업 보관 → 스포트라이트·코치 바·실제 요소 클릭으로 진행 → 종료 후 원복 + ? 설명 보기', async () => {
    if (!state.planReady) throw new Error('E4 결과가 없어 건너뜀');
    // 지금 작업의 지문
    const fp = async () => ({
      head: (await textOf(page.locator('.page-head h1'))),
      tabs: await page.locator('[role=tablist][aria-label="편성안 고르기"] [role=tab]').count(),
      metrics: JSON.stringify((await readMetrics(page))?.rows),
    });
    const before = await fp();
    await page.click('.brand');
    await waitScreen(page, 'S0');
    check((await textOf(page.locator('.banner--info'))).includes('하던 작업이 남아 있습니다'), 'S0: 하던 작업이 남아 있음');
    await page.click('[data-tour="btn-start-coordinator-tour"]');
    await page.waitForSelector('.tcoach-bar');
    check((await textOf(page.locator('.tribbon'))).includes(COACH_RIBBON_TEXT), '위쪽 띠: "가상 학생 136명으로 가이드 체험 중… 안전하게 보관"');
    check(await page.evaluate(() => document.documentElement.classList.contains('tour-coach-active')), '<html> 에 tour-coach-active');
    const headerTop = await page.evaluate(() => { const h = document.querySelector('.app-header').getBoundingClientRect(); const rb = document.querySelector('.tribbon').getBoundingClientRect(); return { h: h.top, rb: rb.bottom }; });
    check(headerTop.h >= headerTop.rb - 1, '머리 줄이 위쪽 띠에 가리지 않음(띠 아래로 내려감)', headerTop);
    const next = () => page.getByRole('button', { name: '다음 ▸', exact: true }).click();
    const title = () => textOf(page.locator('.tcoach-title'));
    await next(); // ② 명단 확인(설명 단계)
    await waitScreen(page, 'S1');
    await page.waitForFunction(() => (document.querySelector('.tdim')?.style.clipPath || '').includes('evenodd'));
    const spot = await page.evaluate(() => {
      const ring = document.querySelector('.tring'); const cs = getComputedStyle(ring);
      const t = document.querySelector('[data-tour="s1-roster-summary"]').getBoundingClientRect(); const rr = ring.getBoundingClientRect();
      return { clip: document.querySelector('.tdim').style.clipPath.slice(0, 30), color: cs.borderTopColor, display: cs.display, around: rr.left <= t.left && rr.top <= t.top + 1 && rr.right >= t.right - 1 };
    });
    check(spot.clip.startsWith('polygon(evenodd'), 'clip-path: polygon(evenodd …) 컷아웃 딤드', spot.clip);
    check(spot.color === 'rgb(255, 210, 63)' && spot.display !== 'none' && spot.around, '노란 테두리(#FFD23F)가 대상 둘레에 표시', spot);
    check((await textOf(page.locator('.tcoach-count, .tcoach-meta'))).length > 0 && (await page.locator('[aria-label="가이드 진행률"]').count()) === 1, '하단 코치 바: 진행률 표시');
    const realLeak = await page.evaluate((p) => document.body.innerText.includes(p), NAME_PREFIX);
    check(!realLeak, '가이드 중 화면에 실제 작업 학생(시험학생…) 0명 — 가상 자료만');
    // 설명 단계: 대상을 눌러도 진행되지 않음
    const c = await page.evaluate(() => { const b = document.querySelector('[data-tour="s1-roster-summary"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + Math.min(40, b.height / 2), hit: document.elementFromPoint(b.left + b.width / 2, b.top + Math.min(40, b.height / 2))?.className }; });
    await page.mouse.click(c.x, c.y);
    await sleep(300);
    check(String(c.hit).includes('tshield'), '설명 단계: 대상 위를 투명 방패가 덮어 실제 화면이 눌리지 않음', c.hit);
    check((await title()).includes('명단과 성적'), '설명 단계: 대상을 눌러도 다음으로 넘어가지 않음');
    check((await textOf(page.locator('.tcoach-note'))).includes('이 단계는 설명이에요'), '설명 단계 안내 문구("이 단계는 설명이에요…")', await textOf(page.locator('.tcoach-note')));
    await next(); // ③ 배포
    await next(); // ④ 수합 현황
    await waitScreen(page, 'S3');
    await next(); // ⑤ 충돌
    await page.waitForFunction(() => document.querySelector('.tcoach-title')?.textContent.includes('충돌'));
    // ⑤ 충돌을 실제 화면에서 정한다
    const item = page.locator('[data-tour="s3-conflict-panel"] li.subblock').first();
    const segs = item.locator('.seg');
    for (let i = 0; i < (await segs.count()); i++) {
      const label = await segs.nth(i).getAttribute('aria-label');
      await segs.nth(i).getByRole('button', { name: label.includes('필수 분리') ? '남김' : '뺌' }).click();
    }
    await item.locator('input[id^="res-by-"]').fill('가상 담당자');
    await item.getByRole('button', { name: '이 결정 확정', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.tcoach-title')?.textContent.includes('자동 반편성'), null, { timeout: 10000 });
    check(true, '실제 충돌을 정하자 [자동 반편성 생성]이 켜지고 다음 단계로 자동 진행');
    // ⑥ 구멍 밖 클릭은 막힘
    await page.waitForFunction(() => (document.querySelector('.tdim')?.style.clipPath || '').includes('evenodd'));
    const pt = await page.evaluate(() => { const b = document.querySelector('[data-tour="s3-collect-table"]').getBoundingClientRect(); return { x: b.left + 30, y: Math.min(b.top + 30, innerHeight - 200) }; });
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.className, pt);
    await page.mouse.click(pt.x, pt.y);
    await sleep(200);
    check(String(hit).includes('tdim') && (await screenOf(page)) === 'S3', '구멍 바깥을 누르면 어두운 막이 받아 화면이 반응하지 않음', hit);
    check((await textOf(page.locator('.tcoach-note'))).includes('노란 테두리 안쪽'), '바깥 클릭 시 "노란 테두리 안쪽을 눌러 주세요" 안내');
    // ⑥ 하이라이트된 실제 버튼 클릭(구멍 안은 통과)
    await page.click('[data-tour="s3-btn-oneclick"]');
    await page.waitForFunction(() => document.querySelector('.tcoach-title')?.textContent.includes('막대그래프'), null, { timeout: 40000 });
    await waitScreen(page, 'S4');
    await page.waitForSelector('[data-tour="s4-grade-chart"].gbar', { timeout: 40000 });
    check(true, '원클릭 편성 → 7단계 막대그래프 단계');
    await next(); // ⑧ 편차 설명
    await page.waitForFunction(() => document.querySelector('.tcoach-title')?.textContent.includes('이유'));
    await page.click('[data-tour="s4-deviation-card"] .devcard-toggle');
    await page.waitForFunction(() => document.querySelector('.tcoach-praise, .tcoach-note')?.textContent.length > 0);
    check(await page.locator('[data-tour="s4-deviation-card"] .devcard-body').isVisible(), '편차 설명 카드 펼침');
    await next(); // ⑨ 듀엣
    await waitScreen(page, 'S5');
    const duet = page.locator('[data-tour="s5-student-card-duet"]');
    await duet.waitFor({ timeout: 20000 });
    await duet.click();
    await page.waitForFunction(() => document.querySelector('.tcoach-title')?.textContent.includes('다른 반의'), null, { timeout: 10000 });
    check((await page.locator('.scard[aria-pressed="true"]').count()) === 2, '듀엣 한 명을 누르면 두 명이 함께 선택');
    const colA = await duet.evaluate((el) => el.closest('.board-col').getAttribute('aria-label'));
    const cols = page.locator('.board-col');
    let other = null; let plain = null;
    for (let i = 0; i < (await cols.count()); i++) {
      const c = cols.nth(i);
      if ((await c.getAttribute('aria-label')) === colA) continue;
      if (!other && (await c.locator('.scard', { hasText: '🔗' }).count())) other = c.locator('.scard', { hasText: '🔗' }).first();
      if (!plain && (await c.locator('.scard:not(:has-text("🔗"))').count())) plain = c.locator('.scard:not(:has-text("🔗"))').first();
    }
    await other.click();
    await page.waitForFunction(() => document.querySelector('.tcoach-title')?.textContent.includes('일부러'), null, { timeout: 10000 });
    check(true, '다른 반 듀엣 선택 → 2:2 듀엣 맞교환 미리보기 "교환 가능" 판정 후 진행');
    await other.click();
    await plain.click();
    await page.waitForSelector('[data-tour="s5-preview-panel"] .verdict--blocked');
    check(await page.locator('[data-tour="s5-preview-panel"] button.btn--primary').isDisabled(), '일부러 위반: "교환 불가" + 확정 버튼 꺼짐');
    await page.waitForFunction(() => /맞아요/.test(document.querySelector('.tcoach-praise')?.textContent || document.querySelector('.tcoach')?.textContent || ''));
    await next(); // ⑩ 협의회
    await waitScreen(page, 'S6');
    await next();
    await waitScreen(page, 'S9');
    await next();
    await page.getByRole('button', { name: '가이드 마치고 돌아가기', exact: true }).click();
    await page.waitForSelector('.tcoach-bar', { state: 'detached' });
    check((await page.locator('.tribbon').count()) === 0 && !(await page.evaluate(() => document.documentElement.classList.contains('tour-coach-active'))), '가이드 종료: 띠·딤드 제거');
    // 원래 작업 복구
    await waitScreen(page, 'S0');
    check((await textOf(page.locator('.banner--info'))).includes('하던 작업이 남아 있습니다'), '종료 뒤 S0: 원래 작업이 그대로 있음');
    await page.getByRole('button', { name: '담당자 작업으로 돌아가기', exact: true }).click();
    await waitScreen(page, 'S4');
    const after = await fp();
    check(JSON.stringify(after) === JSON.stringify(before), '원래 편성안·탭 수·반별 지표가 가이드 전과 100% 같음', { before: before.head, after: after.head, tabs: [before.tabs, after.tabs] });
    check(!(await page.evaluate(() => document.body.innerText.includes('가상학생'))), '가상 학생 자료가 하나도 남지 않음');
    await page.click('[data-tour="btn-open-help"]'); // ? 설명 보기 (S4)
    await page.waitForSelector('.tip');
    const c1 = await textOf(page.locator('.tip-count'));
    check(/\b1\s*\/\s*\d+/.test(c1), `? 설명 보기: 말풍선 ${c1}`);
    await page.getByRole('button', { name: '다음 ▶', exact: true }).click();
    const c2 = await textOf(page.locator('.tip-count'));
    check(/\b2\s*\//.test(c2), '다음 ▶ → 2번째', c2);
    await page.getByRole('button', { name: '◀ 이전', exact: true }).click();
    check(/\b1\s*\//.test(await textOf(page.locator('.tip-count'))), '◀ 이전 → 1번째');
    await page.keyboard.press('ArrowRight');
    check(/\b2\s*\//.test(await textOf(page.locator('.tip-count'))), '→ 키로 넘기기');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.tip', { state: 'detached' });
    check(JSON.stringify(await fp()) === JSON.stringify(before), 'Esc 로 닫힘 · 작업 자료 변화 없음');
    // S3 화면 설명 보기에서도 동작
    await page.getByRole('button', { name: '② 수합·자동 편성', exact: true }).click();
    await waitScreen(page, 'S3');
    await page.click('[data-tour="btn-open-help"]');
    await page.waitForSelector('.tip');
    const n3 = await textOf(page.locator('.tip-count'));
    check(/\b1\s*\/\s*\d+/.test(n3), `S3 설명 보기 ${n3}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.tip', { state: 'detached' });
    check((await textOf(page.locator('section[aria-labelledby="s3-import"] .subblock .badge').first())) === state.keyBadge, '반별 비밀번호 기억 상태도 그대로');
  });

  // -------------------------------------------------------------------------
  await r.scenario('T2. ▶ 가이드(담임 트랙) — 미검토 학생 클릭 → 세로 슬라이더 → 관계 검색 → 종료·원복', async () => {
    await ensureNoTour(page);
    await page.click('.brand');
    await waitScreen(page, 'S0');
    await page.click('[data-tour="btn-start-homeroom-tour"]');
    await page.waitForSelector('.tcoach-bar');
    const title = () => textOf(page.locator('.tcoach-title'));
    check((await title()).includes('담임'), '담임 가이드 시작', await title());
    await waitScreen(page, 'S2');
    await page.getByRole('button', { name: '다음 ▸', exact: true }).click(); // 명단
    await page.getByRole('button', { name: '다음 ▸', exact: true }).click(); // 미검토 학생
    await page.waitForFunction(() => document.querySelector('.tcoach-title')?.textContent.includes('미검토'));
    const firstName = await textOf(page.locator('[data-tour="s2-first-unreviewed"]'));
    await page.click('[data-tour="s2-first-unreviewed"]');
    await page.waitForFunction(() => document.querySelector('.tcoach-title')?.textContent.includes('슬라이더'), null, { timeout: 10000 });
    check((await textOf(page.locator('.split-side h2'))).includes(firstName), `미검토 학생(${firstName}) 클릭 → 오른쪽 입력 패널`);
    const slider = page.locator('[data-tour="s2-grade-slider"]');
    const v0 = Number(await slider.getAttribute('aria-valuenow'));
    await slider.focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    const v1 = Number(await slider.getAttribute('aria-valuenow'));
    check(v1 === Math.min(3, v0 + 2), `세로 7단계 슬라이더 조작 ${v0} → ${v1}`);
    await page.waitForFunction(() => /맞아요/.test(document.querySelector('.tcoach')?.textContent || ''));
    await page.getByRole('button', { name: '다음 ▸', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.tcoach-title')?.textContent.includes('교우관계'));
    await page.click('#s2-rel-q'); // 가이드 표식(s2-relation-search)은 검색 칸·찾은 학생·[관계 등록]을 함께 감싼다
    await page.keyboard.type('가상학생1');
    await sleep(300);
    check((await page.locator('ul[aria-label="찾은 학생"] button').count()) > 0, '관계 검색: 다른 반 학생까지 찾기');
    await page.getByRole('button', { name: '다음 ▸', exact: true }).click(); // 제출
    await page.getByRole('button', { name: '다음 ▸', exact: true }).click(); // 마침
    await page.getByRole('button', { name: '가이드 마치고 돌아가기', exact: true }).click();
    await page.waitForSelector('.tcoach-bar', { state: 'detached' });
    await waitScreen(page, 'S0');
    await page.getByRole('button', { name: '담당자 작업으로 돌아가기', exact: true }).click();
    await waitScreen(page, 'S4');
    check(!(await page.evaluate(() => document.body.innerText.includes('가상학생'))) && (await textOf(page.locator('.page-head h1'))).includes('A안'), '담임 가이드 종료 뒤에도 담당자 작업(A안) 그대로');
  });

  // -------------------------------------------------------------------------
  await r.scenario('SEL. data-tour 선택자가 실제 화면에 렌더되는지(계약 20개 + 설명 보기 대상)', async () => {
    await ensureNoTour(page);
    const counts = async () => page.evaluate((ids) => Object.fromEntries(ids.map((id) => [id, document.querySelectorAll(`[data-tour="${id}"]`).length])), [...new Set([...TOUR_CONTRACT_IDS, ...Object.values(SCREEN_HELP_TOURS).flat().flatMap((h) => (h.targets || []).map((t) => (t.match(/data-tour="([^"]+)"/) || [])[1]).filter(Boolean))])]);
    const seen = {};
    const visit = async (code, nav) => { await nav(); await waitScreen(page, code); await sleep(300); for (const [k, v] of Object.entries(await counts())) if (v) seen[k] = (seen[k] ?? 0) + v; };
    await visit('S0', () => page.click('.brand'));
    await visit('S4', () => page.getByRole('button', { name: '담당자 작업으로 돌아가기', exact: true }).click());
    await visit('S1', () => page.getByRole('button', { name: '① 준비', exact: true }).click());
    await visit('S3', () => page.getByRole('button', { name: '② 수합·자동 편성', exact: true }).click());
    await visit('S5', () => page.getByRole('button', { name: '④ 직접 고치기', exact: true }).click());
    await visit('S6', () => page.getByRole('button', { name: '⑤ 협의회', exact: true }).click());
    await visit('S9', () => page.getByRole('button', { name: '⑥ 최종 확정', exact: true }).click());
    // 담임 화면(S2)
    const hctx = await newContext(browser, server.origin);
    contexts.push(hctx);
    const hp = await hctx.newPage();
    await homeroomOpen(hp, server.origin, state.packs[1].file, keys[1]);
    for (const [k, v] of Object.entries(await hp.evaluate((ids) => Object.fromEntries(ids.map((id) => [id, document.querySelectorAll(`[data-tour="${id}"]`).length])), [...TOUR_CONTRACT_IDS, 's2-class-distribution', 's2-bulk-confirm']))) if (v) seen[k] = (seen[k] ?? 0) + v;
    await hp.click('[data-tour="s2-first-unreviewed"]');
    if (await hp.locator('[data-tour="s2-grade-slider"]').count()) seen['s2-grade-slider'] = 1;
    if (await hp.locator('[data-tour="s2-relation-search"]').count()) seen['s2-relation-search'] = 1;
    await hp.close();
    const missingContract = TOUR_CONTRACT_IDS.filter((id) => !seen[id]);
    check(missingContract.length === 0, `계약 data-tour ${TOUR_CONTRACT_IDS.length}개 모두 실제 화면에 렌더`, missingContract.length ? missingContract : undefined);
    const helpIds = [...new Set(Object.entries(SCREEN_HELP_TOURS).filter(([s]) => s !== 'S7').flatMap(([, list]) => list.flatMap((h) => (h.targets || []).map((t) => (t.match(/data-tour="([^"]+)"/) || [])[1]).filter(Boolean))))];
    const missingHelp = helpIds.filter((id) => !seen[id]);
    state.helpMissing = missingHelp;
    check(missingHelp.filter((id) => !['s6-join-code', 's6-pending-list', 's6-visibility', 's6-connection-banner', 's6-btn-end', 's3-status-banner', 's4-hard-summary'].includes(id)).length === 0, `설명 보기 대상(S0~S6·S9) ${helpIds.length}개 렌더 확인(협의회를 열어야 보이는 S6 항목 등은 E5 에서 확인)`, missingHelp);
    state.seenTour = seen;
  });

  // -------------------------------------------------------------------------
  await r.scenario('E5. 1:1 맞교환 · 듀엣 맞교환 · 필수 위반 차단 · 되돌리기 · 미리보기=확정 수치 · 전자칠판 실시간 동기화·민감정보 0건', async () => {
    await ensureNoTour(page);
    if (!state.planReady) throw new Error('E4 결과가 없어 건너뜀');
    await page.getByRole('button', { name: '④ 직접 고치기', exact: true }).click();
    await waitScreen(page, 'S5');
    let where = await boardMap(page);
    check(Object.keys(where).length === 136 && !where[nameOf(5, 29)], '보드: 136명(전출 제외 학생 없음)');
    // 필수 조건이 결과에 지켜졌는지(듀엣 같은 반, 분리 다른 반)
    check(where[nameOf(1, 1)] === where[nameOf(1, 2)] && where[nameOf(1, 3)] === where[nameOf(2, 1)] && where[nameOf(5, 1)] === where[nameOf(5, 2)], '필수 동반 듀엣 3쌍 모두 같은 반');
    check(where[nameOf(1, 1)] !== where[nameOf(1, 3)] && where[nameOf(5, 3)] !== where[nameOf(5, 4)] && where[nameOf(3, 1)] !== where[nameOf(4, 1)], '필수 분리 3쌍 모두 다른 반(충돌 해소로 남긴 분리 포함)');

    // (1) 1:1 맞교환 — 관계 없는 두 학생
    const free = relationFreeNames();
    const a = free[10];
    const b = free.find((n) => where[n] !== where[a]);
    const clsA = where[a]; const clsB = where[b];
    await card(page, a).click();
    await card(page, b).click();
    await page.waitForSelector('[data-tour="s5-preview-panel"] .verdict');
    const verdict = await textOf(page.locator('[data-tour="s5-preview-panel"] .verdict'));
    check(/교환 가능|가능하지만/.test(verdict), `1:1 맞교환 미리보기(${a} ↔ ${b}): ${verdict}`);
    const pv = await readPreview(page);
    await armWatch(page, {}, null);
    await page.getByRole('button', { name: '이대로 교환 확정', exact: true }).click();
    await page.waitForFunction(({ a, clsB }) => [...document.querySelectorAll('.board-col')].some((c) => c.querySelector('.board-head h3 span')?.textContent.trim() === clsB && [...c.querySelectorAll('.scard-name')].some((n) => n.textContent.trim() === a)), { a, clsB });
    where = await boardMap(page);
    check(where[a] === clsB && where[b] === clsA, '확정 → 두 학생 반이 바뀜');
    const heads = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.board-col')].map((c) => [c.querySelector('.board-head h3 span').textContent.trim(), c.querySelector('.board-head .small').textContent])));
    const genderOk = [clsA, clsB].every((cls) => heads[cls].includes(`남 ${pv[cls]['남'].after} · 여 ${pv[cls]['여'].after}`));
    // 지표 표(S4)와 미리보기 '후' 값 비교
    await page.getByRole('button', { name: '결과 보기로', exact: true }).click();
    await waitScreen(page, 'S4');
    await armWatch(page, { card: { kind: 'text', sel: '[data-tour="s4-deviation-card"] .devcard-toggle', re: '차이 \\d+건|설명할 만한' } });
    const t0 = await page.evaluate(() => performance.now());
    await page.waitForFunction(() => /차이 \d+건|설명할 만한/.test(document.querySelector('[data-tour="s4-deviation-card"] .devcard-toggle')?.textContent || ''), null, { timeout: 30000 });
    const cm = await readMarks(page);
    perf.deviationCardAfterEditMs = (cm.card ?? (await page.evaluate(() => performance.now()))) - t0;
    const met = await readMetrics(page);
    const map = { 인원: '인원', 남: '남', 여: '여', '양(+) 학생 수': '양(+) 학생 수', '음(−) 학생 수': '음(−) 학생 수', '양의 합계': '양의 합계', '음의 강도 합계': '음의 강도 합계', '+3 학생': '+3', '−3 학생': '−3' };
    const diffs = [];
    for (const cls of [clsA, clsB]) for (const [pk, mk] of Object.entries(map)) if (Number(met.rows[cls][mk]) !== pv[cls][pk]?.after) diffs.push(`${cls} ${pk}: 미리보기 ${pv[cls][pk]?.after} vs 확정 ${met.rows[cls][mk]}`);
    check(diffs.length === 0 && genderOk, '미리보기 "후" 수치 = 확정 뒤 독립 검증기 수치(인원·남·여·양/음 수·P·N·+3·−3)', diffs.length ? diffs : undefined);
    check((await textOf(page.locator('.page-head p'))).includes('직접 1번 고쳤습니다'), '고친 횟수 1번 기록');

    // (2) 되돌리기
    await page.getByRole('button', { name: '직접 고치기', exact: true }).click();
    await waitScreen(page, 'S5');
    await page.click('[data-tour="s5-btn-undo"]');
    await page.waitForFunction(({ a, clsA }) => [...document.querySelectorAll('.board-col')].some((c) => c.querySelector('.board-head h3 span')?.textContent.trim() === clsA && [...c.querySelectorAll('.scard-name')].some((n) => n.textContent.trim() === a)), { a, clsA });
    where = await boardMap(page);
    check(where[a] === clsA && where[b] === clsB, '되돌리기 → 두 학생 원래 반으로');

    // (3) 듀엣 ↔ 듀엣 맞교환 (A: 101+102, B: 103+201 — 필수 분리 101↔103 이라 반드시 다른 반)
    const dA = where[nameOf(1, 1)]; const dB = where[nameOf(1, 3)];
    await card(page, nameOf(1, 1)).click();
    check((await page.locator('.scard[aria-pressed="true"]').count()) === 2, '듀엣 한 명을 누르면 묶음 2명 함께 선택(101+102)');
    await card(page, nameOf(1, 3)).click();
    await page.waitForSelector('[data-tour="s5-preview-panel"] .verdict');
    const dv = await textOf(page.locator('[data-tour="s5-preview-panel"] .verdict'));
    check(/교환 가능|가능하지만/.test(dv) && (await page.locator('.scard[aria-pressed="true"]').count()) === 4, `듀엣 2:2 맞교환 미리보기: ${dv}`);
    await page.getByRole('button', { name: '이대로 교환 확정', exact: true }).click();
    await page.waitForFunction(({ n, cls }) => [...document.querySelectorAll('.board-col')].some((c) => c.querySelector('.board-head h3 span')?.textContent.trim() === cls && [...c.querySelectorAll('.scard-name')].some((x) => x.textContent.replace('🔗', '').trim() === n)), { n: nameOf(1, 1), cls: dB });
    where = await boardMap(page);
    check(where[nameOf(1, 1)] === dB && where[nameOf(1, 2)] === dB && where[nameOf(1, 3)] === dA && where[nameOf(2, 1)] === dA, '듀엣 묶음 단위로 맞교환 완료(묶음이 깨지지 않음)');

    // (4) 필수 분리 위반 교환 차단: 503 을 504 의 반 학생(묶음·관계 없는)과 교환
    const s503 = nameOf(5, 3); const s504 = nameOf(5, 4);
    const mate = free.find((n) => where[n] === where[s504]);
    await card(page, s503).click();
    await card(page, mate).click();
    await page.waitForSelector('[data-tour="s5-preview-panel"] .verdict--blocked');
    const block = await textOf(page.locator('[data-tour="s5-preview-panel"]'));
    check(block.includes('교환 불가') && /필수 조건 \d+건에 걸립니다/.test(block), `필수 분리 위반 교환(${s503} ↔ ${mate}) → "교환 불가" + 걸린 조건 표시`);
    check(await page.locator('[data-tour="s5-preview-panel"] button.btn--primary').isDisabled(), '필수 위반이면 확정 버튼이 눌리지 않음');
    await page.getByRole('button', { name: '선택 취소', exact: true }).click();
    check((await boardMap(page))[s503] === where[s503], '차단된 교환은 적용되지 않음');

    // (5) 협의회 + 전자칠판(같은 PC 다른 창, BroadcastChannel)
    await page.getByRole('button', { name: '⑤ 협의회', exact: true }).click();
    await waitScreen(page, 'S6');
    await page.getByRole('button', { name: '협의회 열기', exact: true }).click();
    await page.waitForSelector('[data-tour="s6-join-code"]');
    for (const id of ['s6-join-code', 's6-pending-list', 's6-visibility', 's6-btn-end']) if (await page.locator(`[data-tour="${id}"]`).count()) state.seenTour[id] = 1;
    const [board] = await Promise.all([coordCtx.waitForEvent('page'), page.click('[data-tour="s6-btn-open-whiteboard"]')]);
    await board.waitForSelector('.wb-class', { timeout: 15000 });
    const boardView = async () => board.evaluate(() => [...document.querySelectorAll('.wb-class')].map((s) => ({ label: s.querySelector('h2').childNodes[0].textContent.trim(), total: Number(s.querySelector('.wb-count').childNodes[0].textContent), gender: s.querySelector('.wb-gender').textContent, names: [...s.querySelectorAll('.wb-names li')].map((li) => li.textContent), changed: s.classList.contains('is-changed') })));
    let bv = await boardView();
    check(bv.length === 5 && bv.reduce((x, c) => x + c.total, 0) === 136 && bv.every((c) => c.names.length === 0), '전자칠판: 반별 인원·남녀 수만(이름 없음 — 기본)', bv.map((c) => `${c.label} ${c.total}명 ${c.gender}`).join(' / '));
    // 이름 공개로 바꾸기
    await page.locator('label.check', { hasText: '반별 학생 이름도 함께' }).locator('input').check();
    await board.waitForFunction(() => document.querySelectorAll('.wb-names li').length === 136, null, { timeout: 10000 });
    check(true, '진행자가 켜면 전자칠판에 이름 목록(136명)');
    await page.locator('label.check', { hasText: '반별 인원·남녀 수만' }).locator('input').check();
    await board.waitForFunction(() => document.querySelectorAll('.wb-names li').length === 0, null, { timeout: 10000 });
    // 협의회 중 이동 → 실시간 반영
    await page.getByRole('button', { name: '직접 고치기로', exact: true }).click();
    await waitScreen(page, 'S5');
    const sizesNow = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.board-col')].map((c) => [c.querySelector('.board-head h3 span').textContent.trim(), Number(c.querySelector('.board-head h3 .num').textContent.match(/\d+/)[0])])));
    const big = Object.keys(sizesNow).find((k) => sizesNow[k] === 28);
    const small = Object.keys(sizesNow).find((k) => sizesNow[k] === 27);
    const mover = free.find((n) => (await0(where)[n] ?? null) === big && n !== a && n !== b) ?? free.find((n) => where[n] === big);
    await card(page, mover).click();
    const colSmall = page.locator('.board-col', { has: page.locator('.board-head h3 span', { hasText: new RegExp(`^${small}$`) }) });
    await colSmall.getByRole('button', { name: '여기로 옮기기', exact: true }).click();
    await page.waitForSelector('[data-tour="s5-preview-panel"] .verdict');
    const mv = await textOf(page.locator('[data-tour="s5-preview-panel"] .verdict'));
    check(/이동 가능|가능하지만/.test(mv), `한쪽만 골라 [여기로 옮기기] → 이동 미리보기(${mover}: ${big} → ${small}) ${mv}`);
    const tMove = Date.now();
    await page.getByRole('button', { name: '이대로 이동 확정', exact: true }).click();
    await board.waitForFunction(({ big, small }) => { const m = Object.fromEntries([...document.querySelectorAll('.wb-class')].map((s) => [s.querySelector('h2').childNodes[0].textContent.trim(), Number(s.querySelector('.wb-count').childNodes[0].textContent)])); return m[big] === 27 && m[small] === 28; }, { big, small }, { timeout: 10000 });
    perf.boardSyncMs = Date.now() - tMove;
    bv = await boardView();
    check(bv.filter((c) => c.changed).map((c) => c.label).sort().join() === [big, small].sort().join(), `전자칠판 실시간 반영(${perf.boardSyncMs}ms 이내) + 바뀐 두 반 "방금 바뀜" 표시`, bv.filter((c) => c.changed).map((c) => c.label));
    // 민감정보 0건: 전자칠판 창이 받은 모든 BroadcastChannel 메시지 + 화면 글자
    const log = await board.evaluate(() => window.__bcLog || []);
    const keysSeen = new Set();
    const walk = (o) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { keysSeen.add(k); walk(v); } };
    log.forEach((m) => walk(m.data));
    const bad = [...keysSeen].filter((k) => /grade|score|relation|reason|memo|studentId|academic|등급|성적|관계/i.test(k));
    const flat = JSON.stringify(log);
    check(log.length > 0 && bad.length === 0 && !flat.includes(MEMO_SECRET) && !/schoolLife|must_|prefer_/.test(flat), `전자칠판이 받은 메시지 ${log.length}건: 등급·성적·관계·메모 키/값 0건`, { keys: [...keysSeen].sort().join(',') });
    const boardText = await board.evaluate(() => document.body.innerText);
    check(!/[+−-][123]\b|등급|성적|분리|동반/.test(boardText.replace(/\d+번째 수정본/, '')), '전자칠판 화면 글자에 등급·성적·관계 0건');
    // 협의회 끝내기 → 전자칠판 자료 지움
    await page.getByRole('button', { name: '⑤ 협의회', exact: true }).click();
    await waitScreen(page, 'S6');
    await page.click('[data-tour="s6-btn-end"]');
    await page.locator('.modal').getByRole('button', { name: '협의회 끝내기', exact: true }).click();
    await board.waitForSelector('text=협의회가 끝났습니다', { timeout: 10000 });
    check((await board.locator('.wb-class').count()) === 0, '협의회를 끝내면 전자칠판 창의 자료가 지워짐');
    await board.close();
    state.editedVersion = 3;

    function await0(w) { return w; }
  });

  // -------------------------------------------------------------------------
  await r.scenario('E6. 최종 확정 · 게시용/교사용 엑셀·CSV 출력 · 누출 0건 · 작업 파일 저장·다시 열기 · 세션 끝내기', async () => {
    await ensureNoTour(page);
    if (!state.planReady) throw new Error('E4 결과가 없어 건너뜀');
    await page.getByRole('button', { name: '⑥ 최종 확정', exact: true }).click();
    await waitScreen(page, 'S9');
    check(await page.locator('[data-tour="s9-export-panel"] button', { hasText: '게시용 내려받기' }).isDisabled(), '확정 전에는 내려받기 꺼짐');
    await page.getByRole('button', { name: '독립 검증 실행', exact: true }).click();
    await page.waitForSelector('text=필수 조건 모두 지킴 ✔');
    check(await page.locator('text=최신 제출 자료로 만든 안 ✔').isVisible(), '독립 검증: 필수 조건 모두 지킴 + 최신 자료');
    await page.locator('[data-tour="s9-confirm-check"] input').check();
    await page.locator('section[aria-labelledby="s9-confirm"]').getByRole('button', { name: '최종 확정', exact: true }).click();
    await page.locator('.modal').getByRole('button', { name: '최종 확정', exact: true }).click();
    await page.waitForSelector('text=/을 최종 확정했습니다/');
    check((await textOf(page.locator('.page-head h1'))).includes('확정됨'), '최종 확정 완료');

    // 게시용 xlsx
    const pub = await download(page, () => page.getByRole('button', { name: '게시용 내려받기', exact: true }).click());
    const pubX = readXlsxRows(pub.file);
    const headPub = pubX.rows[0].map(String);
    check(pub.name.endsWith('.xlsx') && pubX.rows.length - 1 === 136, `게시용 엑셀 ${pub.name}: 136명`, headPub.join(','));
    const allPub = JSON.stringify(pubX.rows);
    check(!/등급|성적|관계|국어|수학|영어/.test(headPub.join()) && !allPub.includes(MEMO_SECRET) && !allPub.includes(nameOf(5, 29)), '게시용: 등급·성적·관계·메모 열/값 0건, 전출 학생 0명');
    // 게시용 CSV
    await page.locator('[data-tour="s9-export-panel"] .seg-btn', { hasText: 'CSV' }).click();
    const csv = await download(page, () => page.getByRole('button', { name: '게시용 내려받기', exact: true }).click());
    const csvText = csv.bytes.toString('utf8').replace(/^﻿/, '');
    const csvLines = csvText.trim().split(/\r?\n/);
    check(csv.name.endsWith('.csv') && csvLines.length - 1 === 136 && !/등급|성적|관계/.test(csvLines[0]) && !csvText.includes(MEMO_SECRET), `게시용 CSV ${csv.name}: 136명·민감 열 0건`, csvLines[0]);
    // 교사용(등급·성적 포함, 동의 필요)
    await page.locator('[data-tour="s9-export-panel"] .seg-btn', { hasText: '엑셀' }).click();
    const panel = page.locator('[data-tour="s9-export-panel"]');
    await panel.locator('label.check', { hasText: '학교생활 종합 등급 열 넣기' }).locator('input').check();
    await panel.locator('label.check', { hasText: '성적 열 넣기' }).locator('input').check();
    check(await panel.getByRole('button', { name: '교사용 내려받기', exact: true }).isDisabled(), '민감 항목을 넣으면 확인 체크 전까지 교사용 내려받기 꺼짐');
    await panel.locator('label.check', { hasText: '민감한 항목이 들어가며' }).locator('input').check();
    const tea = await download(page, () => panel.getByRole('button', { name: '교사용 내려받기', exact: true }).click());
    const teaX = readXlsxRows(tea.file);
    const headTea = teaX.rows[0].map(String).join(',');
    check(teaX.rows.length - 1 === 136 && /등급/.test(headTea) && /성적|국어|평균/.test(headTea) && !JSON.stringify(teaX.rows).includes(MEMO_SECRET), `교사용 엑셀: 승인한 등급·성적 열만 추가, 관계 메모 0건`, headTea);
    // 작업 파일 저장 → 지우기 → 다시 열기(PBKDF2 600k 복호화)
    await page.getByLabel(/작업 파일 비밀번호\(8자 이상\)/).fill(WORKSPACE_KEY);
    const t0 = Date.now();
    const ws = await download(page, () => page.getByRole('button', { name: '작업 파일 저장', exact: true }).click());
    perf.workspaceSaveMs = Date.now() - t0;
    state.workspaceFile = ws.file;
    check(ws.name.endsWith('.classpack') && !containsName(ws.bytes) && !ws.bytes.includes(Buffer.from(keys[0])), '작업 파일: 이름 평문·반별 비밀번호 0건');
    await page.getByRole('button', { name: '세션 끝내기(이 창의 자료 지우기)', exact: true }).click();
    await page.locator('.modal').getByRole('button', { name: '모두 지우고 끝내기', exact: true }).click();
    await waitScreen(page, 'S0');
    check(!(await page.evaluate((p) => document.body.innerText.includes(p), NAME_PREFIX)) && (await page.locator('text=하던 작업이 남아 있습니다').count()) === 0, '세션 끝내기: 화면·메모리에서 학생 자료 지움');
    const storage = await page.evaluate(() => ({ s: Object.keys(sessionStorage), l: Object.keys(localStorage) }));
    check(storage.s.every((k) => k === 'ca_seen_welcome') && storage.l.length === 0, '브라우저 저장소에 학생 자료 0건', storage);
    await page.locator('[data-tour="s0-btn-load-workspace"] input[type=file]').setInputFiles(ws.file);
    await page.locator('section[aria-labelledby="s0-load"]').getByLabel('작업 파일 비밀번호').fill(WORKSPACE_KEY);
    const t1 = Date.now();
    await page.locator('section[aria-labelledby="s0-load"]').getByRole('button', { name: '불러오기', exact: true }).click();
    await waitScreen(page, 'S4', 30000);
    perf.workspaceOpenMs = Date.now() - t1;
    check((await textOf(page.locator('.page-head h1'))).includes('(최종 확정)'), `작업 파일 다시 열기: 확정한 안 그대로(${perf.workspaceOpenMs}ms)`);
    await page.getByRole('button', { name: '⑥ 최종 확정', exact: true }).click();
    await waitScreen(page, 'S9');
    await page.getByRole('button', { name: '세션 끝내기(이 창의 자료 지우기)', exact: true }).click();
    await page.locator('.modal').getByRole('button', { name: '모두 지우고 끝내기', exact: true }).click();
    await waitScreen(page, 'S0');
    check(!(await page.evaluate((p) => document.body.innerText.includes(p), NAME_PREFIX)), '마지막 세션 끝내기');
  });

  // -------------------------------------------------------------------------
  await r.scenario('FX. 1차 검수 결함 재확인 — 잘못된 성비 입력 후 수정해도 제출 5건 유지 · 반 수 축소 시 고정 보류·재지정·해제 승인 · 배포 중 가이드 보류', async () => {
    if (!state.workspaceFile) throw new Error('E6 작업 파일이 없어 건너뜀');
    const ctx = await newContext(browser, server.origin);
    contexts.push(ctx);
    const p = await ctx.newPage();
    await p.goto(`${server.origin}/`);
    await p.locator('[data-tour="s0-btn-load-workspace"] input[type=file]').setInputFiles(state.workspaceFile);
    await p.locator('section[aria-labelledby="s0-load"]').getByLabel('작업 파일 비밀번호').fill(WORKSPACE_KEY);
    await p.locator('section[aria-labelledby="s0-load"]').getByRole('button', { name: '불러오기', exact: true }).click();
    await waitScreen(p, 'S4', 30000);
    const tabs = () => p.locator('[role=tablist][aria-label="편성안 고르기"] [role=tab]').count();
    const tabsBefore = await tabs();
    const s3Summary = async () => {
      await p.getByRole('button', { name: '② 수합·자동 편성', exact: true }).click();
      await waitScreen(p, 'S3');
      return textOf(p.locator('section[aria-labelledby="s3-table"] .section-head span'));
    };
    const toS1 = async () => { await p.getByRole('button', { name: '① 준비', exact: true }).click(); await waitScreen(p, 'S1'); };
    const sumBefore = await s3Summary();
    check(sumBefore.includes('제출 완료 5/5반'), '작업 파일 다시 열기: 제출 5/5반', sumBefore);

    // (1) 필수 성비 남 18~15(잘못) → 12~15(바로잡기)
    await toS1();
    await p.getByRole('button', { name: '범위를 꼭 지키기(필수)', exact: true }).click();
    const setNum = async (label, v) => { await p.getByLabel(label, { exact: true }).fill(String(v)); await p.getByLabel(label, { exact: true }).press('Tab'); };
    await setNum('남학생 최대', 15); await setNum('여학생 최소', 12); await setNum('여학생 최대', 15);
    await setNum('남학생 최소', 18);
    await p.waitForSelector('section[aria-labelledby="s1-dist"] .banner--error');
    check((await p.locator('section[aria-labelledby="s1-dist"] .banner--error').count()) === 1, '잘못된 성비: 설정 오류 안내가 보임');
    check(!(await p.getByRole('button', { name: '② 수합·자동 편성', exact: true }).isDisabled()), '잘못된 설정 중에도 수합 단계가 꺼지지 않음(수합기 유지)');
    const sumBad = await s3Summary();
    check(sumBad.includes('제출 완료 5/5반'), '잘못된 설정 중에도 제출 5/5반 유지', sumBad);
    check((await p.locator('section[aria-labelledby="s3-run"] .banner--error').count()) === 1 && (await p.locator('[data-tour="s3-btn-oneclick"]').isDisabled()), '잘못된 설정 중 자동 편성 버튼 꺼짐 + 안내');
    await toS1();
    await setNum('남학생 최소', 12);
    await p.waitForFunction(() => !document.querySelector('section[aria-labelledby="s1-dist"] .banner--error'));
    const sumFixed = await s3Summary();
    check(sumFixed.includes('제출 완료 5/5반'), '남학생 최소를 12로 고친 뒤 제출 5/5반 그대로', sumFixed);
    check(!(await p.locator('[data-tour="s3-btn-oneclick"]').isDisabled()), '고친 뒤 자동 편성 버튼 다시 켜짐');
    await p.getByRole('button', { name: '③ 결과 보기', exact: true }).click();
    await waitScreen(p, 'S4');
    const tabsAfter = await tabs();
    check(tabsAfter === tabsBefore && tabsBefore > 0, `편성안 탭 ${tabsBefore}개 그대로`, { before: tabsBefore, after: tabsAfter });

    // (2) 마지막 반 고정 → 반 수 4: 보류 → 취소 / 재지정 / 해제 승인
    await toS1();
    const rowsK = () => p.locator('[data-tour="s1-class-settings"] tbody tr').count();
    const fixedRows = () => p.locator('[data-tour="s1-fixed-assignments"] table tbody tr');
    const fixOne = async (name, cls) => {
      await p.fill('#s1-fixed-q', name);
      await p.locator('[role=listbox][aria-label="찾은 학생"] [role=option]').first().click();
      await p.selectOption('#s1-fixed-c', { label: cls });
      await p.getByRole('button', { name: '고정 추가', exact: true }).click();
    };
    const setK = async (k) => { await p.fill('#s1-k', String(k)); await p.press('#s1-k', 'Tab'); };
    const who = nameOf(1, 1);
    await fixOne(who, '5반');
    await p.waitForFunction(() => document.querySelectorAll('[data-tour="s1-fixed-assignments"] table tbody tr').length === 1);
    await setK(4);
    await p.waitForSelector('[data-testid="s1-fixed-lost"]');
    check((await rowsK()) === 5 && (await p.inputValue('#s1-k')) === '5' && (await fixedRows().count()) === 1, '반 수 4 시도: 고정이 사라지는 학생이 있어 보류(반 5개·고정 1건 그대로)');
    check((await textOf(p.locator('[data-testid="s1-fixed-lost"]'))).includes(who), '보류 안내에 영향받는 학생 이름 표시');
    check(await p.getByRole('button', { name: /정한 대로 반 수 4개로 바꾸기/ }).isDisabled(), '학생마다 처리를 고르기 전에는 바꿀 수 없음');
    await p.getByRole('button', { name: '취소(반 수·고정 그대로)', exact: true }).click();
    await p.waitForSelector('[data-testid="s1-fixed-lost"]', { state: 'detached' });
    check((await rowsK()) === 5 && (await fixedRows().count()) === 1 && (await textOf(fixedRows().first())).includes('5반'), '취소: 반 수 5·고정(5반) 그대로');
    await setK(4);
    await p.waitForSelector('[data-testid="s1-fixed-lost"]');
    await p.locator('[data-testid="s1-fixed-lost"] select').selectOption({ label: '2반에 고정' });
    await p.getByRole('button', { name: /정한 대로 반 수 4개로 바꾸기/ }).click();
    await p.waitForFunction(() => document.querySelectorAll('[data-tour="s1-class-settings"] tbody tr').length === 4);
    check((await fixedRows().count()) === 1 && (await textOf(fixedRows().first())).includes('2반'), '재지정 승인: 반 4개, 고정은 2반으로 옮겨 유지');
    await setK(5);
    await p.waitForFunction(() => document.querySelectorAll('[data-tour="s1-class-settings"] tbody tr').length === 5);
    check((await fixedRows().count()) === 1 && (await textOf(fixedRows().first())).includes('2반'), '다시 5개로 늘려도 고정 1건(2반) 유지');
    await fixOne(who, '5반');
    await p.waitForFunction(() => /5반/.test(document.querySelector('[data-tour="s1-fixed-assignments"] table tbody tr')?.textContent || ''));
    await setK(4);
    await p.waitForSelector('[data-testid="s1-fixed-lost"]');
    await p.locator('[data-testid="s1-fixed-lost"] select').selectOption({ label: '고정 풀기' });
    await p.getByRole('button', { name: /정한 대로 반 수 4개로 바꾸기/ }).click();
    await p.waitForFunction(() => document.querySelectorAll('[data-tour="s1-class-settings"] tbody tr').length === 4);
    check((await fixedRows().count()) === 0, '"고정 풀기"를 직접 고른 경우에만 해제');
    await setK(5);
    await p.waitForFunction(() => document.querySelectorAll('[data-tour="s1-class-settings"] tbody tr').length === 5);
    const sumAfterK = await s3Summary();
    check(sumAfterK.includes('제출 완료 5/5반'), '반 수를 바꾼 뒤에도 제출 5/5반 유지', sumAfterK);

    // (3) 배포 파일 만들기 직후 ▶ 가이드
    await toS1();
    const keyInputs = p.locator('section[aria-labelledby="s1-dist"] .grid-auto input');
    for (let i = 0; i < (await keyInputs.count()); i++) await keyInputs.nth(i).fill(keys[i]);
    await p.click('[data-tour="s1-btn-distribute"]');
    const during = await p.evaluate(() => ({ busy: !!document.querySelector('.busy-bar'), guideDisabled: document.querySelector('[data-tour="btn-open-tutorial"]')?.disabled }));
    if (during.busy) check(during.guideDisabled === true, '배포 파일을 만드는 중: ▶ 가이드 버튼 잠시 꺼짐(끝나면 열 수 있음)');
    else notes.push('FX(3): 배포 파일 생성이 너무 빨리 끝나 진행 중 상태를 보지 못함');
    await p.locator('[data-tour="btn-open-tutorial"]').click({ force: true, timeout: 3000 }).catch(() => {});
    check((await p.locator('.tcoach-bar').count()) === 0, '처리 중 가이드를 눌러도 체험으로 바뀌지 않음');
    await p.waitForFunction(() => document.querySelectorAll('section[aria-labelledby="s1-dist"] table tbody tr').length === 5 && !document.querySelector('.busy-bar'), null, { timeout: 60000 });
    check(!(await p.locator('[data-tour="s1-btn-distribute"]').isDisabled()), '작업이 끝나면 배포 파일 5개 · 진행 표시 없음 · 배포 버튼 다시 켜짐');
    // 끝난 뒤 가이드 → 종료 → 복귀: 결과·버튼 그대로
    await p.click('[data-tour="btn-open-tutorial"]');
    await p.waitForSelector('.tcoach-bar');
    await p.click('.tribbon-exit');
    await p.waitForSelector('.tcoach-bar', { state: 'detached' });
    if ((await screenOf(p)) === 'S0') await p.getByRole('button', { name: '담당자 작업으로 돌아가기', exact: true }).click();
    await toS1();
    const after = await p.evaluate(() => ({ busy: !!document.querySelector('.busy-bar'), packs: document.querySelectorAll('section[aria-labelledby="s1-dist"] table tbody tr').length, dis: document.querySelector('[data-tour="s1-btn-distribute"]')?.disabled }));
    check(!after.busy && after.dis === false, '가이드 종료 뒤 진행 표시 없음 · 배포 버튼 켜짐(다시 만들 수 있음)', after);
    await p.click('[data-tour="s1-btn-distribute"]');
    await p.waitForFunction(() => document.querySelectorAll('section[aria-labelledby="s1-dist"] table tbody tr').length === 5 && !document.querySelector('.busy-bar'), null, { timeout: 60000 });
    check(true, '복귀 후 배포 파일 다시 만들기: 5개');
  });

  // -------------------------------------------------------------------------
  await r.scenario('FN. 2차 검수 결함 재확인(노트북 화면 1280×720) — ① 파일 만드는 중 입력 잠금 ② 오류 문장 쉬운 말 ③ 세기 다른 관계의 학생 이름 ④ 출력 열 안내=실제 파일 ⑤ 가이드에서 찾은 학생 누르기 · 코치 바 자리', async () => {
    const NB = { width: 1280, height: 720 };
    // 교사 화면 문장에 나오면 안 되는 개발자 표현(내부 키·학급 ID·JSON 문법·그래프 용어)
    const DEV = /must_|separate_|together_|prefer_|\||\bN\d+\b|\bC\d+\b|stu-|클리크|genderRule|perClass|mode|null|undefined|NaN|[{}]/;
    const A = nameOf(1, 1); const B = nameOf(2, 1);
    const fullA = `1반 1번 ${A}`; const fullB = `2반 1번 ${B}`;
    const flat = (t) => String(t).replace(/\s*\n\s*/g, ' | ');
    const prevDiag = diagPage; // 실패하면 이 시나리오의 창을 찍어 두도록, 끝까지 통과했을 때만 되돌린다
    {
      const cctx = await newContext(browser, server.origin, { viewport: NB });
      contexts.push(cctx);
      const p = await cctx.newPage();
      diagPage = p;
      const nkeys = [1, 2, 3].map((c) => `검수-${c}반-키-2026`);
      const s = await coordinatorSetup(p, server.origin, { rosterFile: writeRosterXlsx(smallRoster(), path.join(WORK, '합성명단_검수_30명.xlsx')), keys: nkeys });
      check(s.packs.length === 3, '1280×720 화면에서 명단 30명·배포 파일 3개 준비');
      const nav = async (label, code) => { await p.getByRole('button', { name: label, exact: true }).click(); await waitScreen(p, code); };
      const toS1 = () => nav('① 준비', 'S1');
      const toS3 = () => nav('② 수합·자동 편성', 'S3');
      const setNum = async (label, v) => { await p.getByLabel(label, { exact: true }).fill(String(v)); await p.getByLabel(label, { exact: true }).press('Tab'); };
      const distError = 'section[aria-labelledby="s1-dist"] .banner--error';

      // 경미 ④ 성적표를 읽고 과목을 하나 뺀 뒤, 과목이 다른 성적표를 새로 읽는다(반영하지는 않는다)
      const scores = p.locator('[data-tour="s1-import-scores"]');
      const readPasted = async (text) => { await p.fill('#s1-score-paste', text); await scores.getByRole('button', { name: '붙여 넣은 내용 읽기', exact: true }).click(); };
      const subjectBoxes = () => scores.locator('fieldset label.check').evaluateAll((ls) => ls.map((l) => `${l.textContent.trim()}:${l.querySelector('input').checked ? '선택' : '빼기'}`));
      await scores.locator('label.check', { hasText: '성적 미사용' }).locator('input').uncheck();
      await readPasted('반,번호,국어,수학\n1,1,80,70\n1,2,90,60\n');
      await p.waitForFunction(() => document.querySelectorAll('[data-tour="s1-import-scores"] fieldset label.check').length === 2);
      await scores.locator('fieldset label.check', { hasText: '수학' }).locator('input').uncheck();
      await p.waitForFunction(() => document.querySelector('[data-tour="s1-import-scores"] fieldset label.check:nth-child(2) input')?.checked === false);
      await readPasted('반,번호,과학,영어\n1,1,80,70\n1,2,90,60\n');
      await p.waitForFunction(() => /과학/.test(document.querySelector('[data-tour="s1-import-scores"] fieldset')?.textContent || ''), null, { timeout: 10000 });
      const boxes2 = await subjectBoxes();
      const scoreText2 = await textOf(scores.locator('p', { hasText: '명단과 맞은 학생' }));
      const canApply = !(await scores.getByRole('button', { name: '이 성적 반영하기', exact: true }).isDisabled());
      check(boxes2.join(',') === '과학:선택,영어:선택' && /맞은 학생 2명/.test(scoreText2) && canApply, '경미 ④ 과목을 뺀 뒤 과목이 다른 성적표를 새로 읽어도 앞의 과목 선택이 남지 않음(새 과목 모두 선택 · 바로 반영 가능)', { 과목: boxes2.join(','), 요약: scoreText2 });
      await scores.locator('label.check', { hasText: '성적 미사용' }).locator('input').check();

      // ② -A  S1: 남학생 최소 8 · 최대 5 (검수 재현)
      await p.getByRole('button', { name: '범위를 꼭 지키기(필수)', exact: true }).click();
      await setNum('남학생 최대', 5); await setNum('남학생 최소', 8);
      await p.waitForSelector(distError);
      const e1 = await textOf(p.locator(distError));
      check(e1.includes('남학생 최소 인원(8명)이 최대 인원(5명)보다 많습니다') && e1.includes('고쳐 주세요') && !DEV.test(e1), '② S1 남학생 최소 8·최대 5: 무엇을 고칠지 쉬운 말로 안내(JSON·내부 이름 없음)', flat(e1));
      const inline = await p.locator('.field-error').allInnerTexts();
      check(inline.some((t) => t.includes('남학생 최소 인원(8명)이 최대 인원(5명)보다 많습니다')), '② S1 남녀 수 입력 칸 바로 아래에도 같은 안내', inline.join(' / '));
      await p.getByRole('button', { name: '되도록 비슷하게(권장)', exact: true }).click();
      await p.waitForFunction((sel) => !document.querySelector(sel), distError);

      // ① 담임 1반: 파일을 만드는 바로 그 순간에 슬라이더를 +3 으로 바꾸려 한다
      const openHomeroom = async (c) => {
        const ctx = await newContext(browser, server.origin, { viewport: NB });
        contexts.push(ctx);
        const hp = await ctx.newPage();
        await homeroomOpen(hp, server.origin, s.packs[c - 1].file, nkeys[c - 1]);
        return hp;
      };
      const bulkConfirm = async (hp) => { await hp.click('[data-tour="s2-bulk-confirm"]'); await hp.locator('.modal').getByRole('button', { name: '모두 0(일반)으로 확인', exact: true }).click(); };
      /** 버튼을 누르는 것과 같은 순간(같은 작업 안)에 슬라이더에서 Home(+3) 키를 누르고, 진행 표시가 뜬 순간의 화면 상태를 적어 둔다 */
      const saveWhileEditing = async (hp, buttonText) => {
        await hp.evaluate(() => {
          window.__lock = null;
          const btnOf = (t) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(t));
          const snap = () => {
            if (window.__lock || !document.querySelector('.busy-bar')) return;
            const sl = document.querySelector('[data-tour="s2-grade-slider"]');
            window.__lock = {
              slider: sl?.getAttribute('aria-disabled') ?? null, value: sl?.getAttribute('aria-valuenow') ?? null,
              confirm: btnOf('이 등급으로 확인')?.disabled ?? null, relType: document.querySelector('#s2-rel-type')?.disabled ?? null,
              remove: btnOf('지우기')?.disabled ?? null,
            };
          };
          window.__lockMo?.disconnect();
          window.__lockMo = new MutationObserver(snap);
          window.__lockMo.observe(document.body, { subtree: true, childList: true, attributes: true });
        });
        const d = await download(hp, () => hp.evaluate((t) => {
          const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === t);
          const sl = document.querySelector('[data-tour="s2-grade-slider"]');
          btn.click();
          sl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
        }, buttonText));
        await hp.waitForFunction(() => !document.querySelector('.busy-bar'));
        const lock = await hp.evaluate(() => { window.__lockMo.disconnect(); return window.__lock; });
        return { ...d, lock };
      };
      const homeroomNow = (hp) => hp.evaluate(() => {
        const sl = document.querySelector('[data-tour="s2-grade-slider"]');
        const has = (cls, t) => [...document.querySelectorAll(cls)].some((b) => b.textContent.includes(t));
        return { value: sl?.getAttribute('aria-valuenow'), disabled: sl?.getAttribute('aria-disabled'), unsaved: has('.banner--warn', '아직 파일로 저장하지 않은 입력'), savedTemp: has('.banner--ok', '임시 저장 파일'), savedSubmit: has('.banner--ok', '제출 파일'), head: document.querySelector('.page-head p')?.textContent ?? '' };
      });
      const gradesIn = async (bytes, key) => { const u = await unpackClasspack(new Uint8Array(bytes), key); return { ok: u.ok, status: u.payload?.status, relations: u.payload?.relations?.length, grades: (u.payload?.evaluations ?? []).map((e) => e.schoolLifeGrade) }; };

      const h1 = await openHomeroom(1);
      diagPage = h1;
      await selectHomeroomStudent(h1, A);
      const slider = h1.locator('[data-tour="s2-grade-slider"]');
      await slider.focus();
      await h1.keyboard.press('End');
      check((await slider.getAttribute('aria-valuenow')) === '-3', `① ${A} 등급을 End 키로 −3 으로`);
      await h1.getByLabel('파일 비밀번호(담당 선생님께 받은 우리 반 비밀번호)').fill(nkeys[0]);
      const tmp = await saveWhileEditing(h1, '임시 저장(파일로 내려받기)');
      check(!!tmp.lock && tmp.lock.slider === 'true' && tmp.lock.value === '-3' && tmp.lock.confirm === true && tmp.lock.relType === true, '① 임시 저장 파일을 만드는 동안: 슬라이더·[이 등급으로 확인]·관계 종류가 잠기고, 그 순간 누른 +3 은 받지 않음(−3 그대로)', tmp.lock);
      const afterTmp = await homeroomNow(h1);
      check(afterTmp.value === '-3' && afterTmp.disabled !== 'true' && !afterTmp.unsaved && afterTmp.savedTemp, '① 임시 저장이 끝난 뒤: 화면 −3 · 잠금 풀림 · "임시 저장 파일을 내려받았습니다"', afterTmp);
      const tmpFile = await gradesIn(tmp.bytes, nkeys[0]);
      check(tmpFile.ok && tmpFile.grades.filter((x) => x === -3).length === 1 && !tmpFile.grades.includes(3), '① 내려받은 임시 저장 파일을 열어 보면 화면과 같은 값(−3 한 명, +3 없음)', { status: tmpFile.status, grades: tmpFile.grades.join(',') });
      await slider.focus();
      await h1.keyboard.press('Home');
      const edited = await homeroomNow(h1);
      check(edited.value === '3' && edited.unsaved, '① 저장이 끝난 뒤에는 다시 고칠 수 있고(+3), "아직 저장하지 않은 입력" 안내가 다시 뜸', edited);
      await h1.keyboard.press('End');
      await h1.keyboard.press('Enter'); // −3 으로 확인 · 다음 학생
      await bulkConfirm(h1);
      await addRelation(h1, { from: A, to: B, type: 'must_separate' });
      check((await slider.getAttribute('aria-valuenow')) === '-3', `① 제출 전 ${A} 등급 −3 · 필수 분리 1건 등록`);
      await h1.waitForFunction(() => !document.querySelector('[data-tour="s2-btn-submit"]')?.disabled);
      const sub1 = await saveWhileEditing(h1, '검토 완료 — 제출 파일 만들기');
      check(!!sub1.lock && sub1.lock.slider === 'true' && sub1.lock.value === '-3' && sub1.lock.confirm === true && sub1.lock.remove === true, '① 제출 파일을 만드는 동안: 슬라이더·확인·관계 [지우기]가 잠기고, 그 순간 누른 +3 은 받지 않음', sub1.lock);
      const afterSub = await homeroomNow(h1);
      check(afterSub.value === '-3' && !afterSub.unsaved && afterSub.savedSubmit && afterSub.head.includes('제출 파일을 만든 상태'), '① 제출이 끝난 뒤: 화면 −3 · 제출 상태 · 미저장 안내 없음', { ...afterSub, head: afterSub.head.slice(-40) });
      const subFile = await gradesIn(sub1.bytes, nkeys[0]);
      check(subFile.ok && subFile.status === 'submitted' && subFile.relations === 1 && subFile.grades.filter((x) => x === -3).length === 1 && !subFile.grades.includes(3), '① 제출 파일을 열어 보면 화면과 같은 값(제출 상태 · −3 한 명 · 관계 1건)', { status: subFile.status, relations: subFile.relations, grades: subFile.grades.join(',') });
      await h1.close();

      // ③ 2반 담임은 같은 두 학생을 "분리 권장"으로
      const h2 = await openHomeroom(2);
      await bulkConfirm(h2);
      await addRelation(h2, { from: B, to: A, type: 'prefer_separate' });
      const sub2 = await homeroomSubmit(h2, nkeys[1]);
      await h2.close();
      const h3 = await openHomeroom(3);
      await bulkConfirm(h3);
      const sub3 = await homeroomSubmit(h3, nkeys[2]);
      await h3.close();
      diagPage = p;
      await toS3();
      const imp = await importSubmissions(p, [sub1.file, sub2.file, sub3.file]);
      check(imp.lines.filter((l) => l.startsWith('✔')).length === 3, '제출 파일 3개 수합', imp.lines);
      const dup = await textOf(p.locator('section[aria-labelledby="s3-dup"]'));
      check(dup.includes('세기가 다른 요청이 함께 들어온 1건') && dup.includes(fullA) && dup.includes(fullB) && !dup.includes('명단에 없는 학생'), '③ 겹쳐 들어온 관계(필수 분리 + 분리 권장): 두 학생의 반·번호·이름이 정상으로 나옴', flat(dup));

      // ② -B  필수 분리인 두 학생을 둘 다 1반에 고정 → 자동 편성(검수 재현)
      const fixedRows = () => p.locator('[data-tour="s1-fixed-assignments"] table tbody tr');
      const fixOne = async (name, cls) => {
        const before = await fixedRows().count();
        await p.fill('#s1-fixed-q', name);
        await p.locator('[role=listbox][aria-label="찾은 학생"] [role=option]').first().click();
        await p.selectOption('#s1-fixed-c', { label: cls });
        await p.getByRole('button', { name: '고정 추가', exact: true }).click();
        await p.waitForFunction((n) => document.querySelectorAll('[data-tour="s1-fixed-assignments"] table tbody tr').length === n, before + 1);
      };
      await toS1();
      await fixOne(A, '1반'); await fixOne(B, '1반');
      await toS3();
      await p.click('[data-tour="s3-btn-oneclick"]');
      await p.waitForSelector('text=지금 조건으로는 반을 나눌 수 없습니다', { timeout: 60000 });
      const inf = await textOf(p.locator('section[aria-labelledby="s3-run"] .banner--error'));
      check(inf.includes(fullA) && inf.includes(fullB) && inf.includes('필수 분리') && inf.includes('둘 다 1반에 고정') && !DEV.test(inf), '② S3 사전 점검 불가능 안내: 두 학생 이름·"1반"으로 설명(내부 키·학급 ID 없음)', flat(inf));
      check(inf.includes('필수 조건은 자동으로 풀지 않습니다'), '② 필수 조건을 자동으로 풀지 않는다는 안내 유지');

      // ② -B  S9 독립 검증 위반 목록: 편성안을 만든 뒤 꼭 지킬 남녀 수 범위를 그 안과 어긋나게 바꾼다
      await toS1();
      while (await fixedRows().count()) { const n = await fixedRows().count(); await fixedRows().first().getByRole('button', { name: '고정 풀기', exact: true }).click(); await p.waitForFunction((k) => document.querySelectorAll('[data-tour="s1-fixed-assignments"] table tbody tr').length === k, n - 1); }
      await toS3();
      await p.click('[data-tour="s3-btn-oneclick"]');
      await waitScreen(p, 'S4', 60000);
      await p.waitForSelector('[data-tour="s4-grade-chart"].gbar', { timeout: 60000 });
      await toS1();
      await p.getByRole('button', { name: '범위를 꼭 지키기(필수)', exact: true }).click();
      await setNum('남학생 최대', 9); await setNum('남학생 최소', 8);
      await nav('⑥ 최종 확정', 'S9');
      await p.getByRole('button', { name: '독립 검증 실행', exact: true }).click();
      await p.waitForSelector('.viol-list li', { timeout: 15000 });
      const viol = await p.locator('section[aria-labelledby="s9-check"] .viol-list li').allInnerTexts();
      check(viol.length >= 1 && viol.every((t) => /^\d반 남학생이 \d+명으로, 꼭 지킬 남녀 수 범위\(8~9명\)를 벗어납니다\.$/.test(t) && !DEV.test(t)), '② S9 독립 검증 위반 목록: 반 이름과 쉬운 말로만 표시', viol.join(' / '));
      check((await textOf(p.locator('section[aria-labelledby="s9-check"] .badge--err').first())).includes('필수 조건 위반'), '② S9 위반이 있으면 확정할 수 없음(필수 조건 위반 표시)');

      // ④ 규칙을 되돌리고 새로 편성 → 확정 → 화면 안내와 실제 CSV 머리글 비교
      await toS1();
      await p.getByRole('button', { name: '되도록 비슷하게(권장)', exact: true }).click();
      await toS3();
      await p.click('[data-tour="s3-btn-oneclick"]');
      await waitScreen(p, 'S4', 60000);
      await p.waitForSelector('[data-tour="s4-grade-chart"].gbar', { timeout: 60000 });
      await nav('⑥ 최종 확정', 'S9');
      await p.getByRole('button', { name: /^(독립 검증 실행|다시 검증하기)$/ }).click();
      await p.waitForSelector('text=필수 조건 모두 지킴 ✔');
      await p.locator('[data-tour="s9-confirm-check"] input').check();
      await p.locator('section[aria-labelledby="s9-confirm"]').getByRole('button', { name: '최종 확정', exact: true }).click();
      await p.locator('.modal').getByRole('button', { name: '최종 확정', exact: true }).click();
      await p.waitForSelector('text=/을 최종 확정했습니다/');
      const pubNote = await textOf(p.locator('[data-export-columns="public"]'));
      const teaNote = await textOf(p.locator('[data-export-columns="teacher"]'));
      await p.locator('[data-tour="s9-export-panel"] .seg-btn', { hasText: 'CSV' }).click();
      const headOf = (d) => d.bytes.toString('utf8').replace(/^﻿/, '').split(/\r?\n/)[0];
      const pubHead = headOf(await download(p, () => p.getByRole('button', { name: '게시용 내려받기', exact: true }).click()));
      const teaHead = headOf(await download(p, () => p.getByRole('button', { name: '교사용 내려받기', exact: true }).click()));
      check(pubHead === '새 반,새 번호,이름' && pubNote.startsWith(`${pubHead.split(',').join('·')}만 들어갑니다.`) && /성별·이전 반·이전 번호·등급·성적·관계는 들어가지 않습니다/.test(pubNote), '④ 게시용: 화면 안내에 적힌 열 = 실제 CSV 머리글(새 반·새 번호·이름)', { 파일: pubHead, 화면: pubNote });
      check(teaHead === '새 반,새 번호,이름,성별,이전 반,이전 번호' && teaNote.startsWith(`기본으로 ${teaHead.split(',').join('·')}가 들어갑니다.`), '④ 교사용: 화면 안내에 적힌 기본 열 = 실제 CSV 머리글(6개 열)', { 파일: teaHead, 화면: teaNote });
      await p.close();

      // ⑤ 담임 가이드(1280×720): 4단계 슬라이더 · 5단계 찾은 학생 누르기
      const gctx = await newContext(browser, server.origin, { viewport: NB });
      contexts.push(gctx);
      const g = await gctx.newPage();
      diagPage = g;
      await g.goto(`${server.origin}/`);
      await g.click('[data-tour="btn-start-homeroom-tour"]');
      await g.waitForSelector('.tcoach-bar');
      await waitScreen(g, 'S2');
      const gnext = () => g.getByRole('button', { name: '다음 ▸', exact: true }).click();
      const titleHas = (t) => g.waitForFunction((x) => document.querySelector('.tcoach-title')?.textContent.includes(x), t, { timeout: 15000 });
      /** 코치 바와 대상이 겹치는지(화면 좌표) */
      const geo = (sel) => g.evaluate((q) => {
        const box = (el) => { const b = el.getBoundingClientRect(); return { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom) }; };
        const bar = document.querySelector('.tcoach'); const b = box(bar); const t = box(document.querySelector(q));
        return { bar: b, target: t, side: bar.className.replace('tcoach', '').trim() || 'bottom', overlap: Math.min(b.right, t.right) > Math.max(b.left, t.left) && Math.min(b.bottom, t.bottom) > Math.max(b.top, t.top), view: `${innerWidth}×${innerHeight}` };
      }, sel);
      /** 요소 한가운데를 실제로 누를 수 있는지(어두운 막·코치 바가 덮고 있지 않은지) */
      const hitAt = (loc) => loc.evaluate((el) => {
        const b = el.getBoundingClientRect(); const x = b.left + b.width / 2; const y = b.top + b.height / 2;
        const top = document.elementFromPoint(x, y);
        return { x, y, clear: !!top && (top === el || el.contains(top)), top: top ? String(top.className || top.tagName) : null, inView: b.top >= 0 && b.bottom <= innerHeight };
      });
      await gnext(); await gnext();
      await titleHas('미검토');
      await g.click('[data-tour="s2-first-unreviewed"]');
      await titleHas('슬라이더');
      await sleep(700);
      const g4 = await geo('[data-tour="s2-grade-slider"]');
      check(g4.view === '1280×720' && !g4.overlap, `경미 ① 담임 가이드 4단계(1280×720): 코치 바가 슬라이더를 가리지 않음(자리: ${g4.side})`, g4);
      const gslider = g.locator('[data-tour="s2-grade-slider"]');
      const spoken = await gslider.evaluate((el) => ({ hidden: el.querySelectorAll('.sr-only').length, rows: [...el.querySelectorAll('.gs-row')].map((r) => { const name = r.querySelector('.gs-name')?.textContent.trim() ?? ''; return r.textContent.split(name).length - 1; }) }));
      check(spoken.hidden === 0 && spoken.rows.length === 7 && spoken.rows.every((n) => n === 1), '경미 ③ 슬라이더 7줄: 등급 이름이 줄마다 한 번만 들어 있음(화면 낭독기가 두 번 읽지 않음)', spoken);
      const lastRow = gslider.locator('.gs-row').last();
      await lastRow.scrollIntoViewIfNeeded();
      await sleep(400);
      const rowHit = await hitAt(lastRow);
      check(rowHit.clear && rowHit.inView, '경미 ① 맨 아래 −3 줄 한가운데가 코치 바·어두운 막에 덮여 있지 않음', rowHit);
      await g.mouse.click(rowHit.x, rowHit.y);
      await g.waitForFunction(() => document.querySelector('[data-tour="s2-grade-slider"]')?.getAttribute('aria-valuenow') === '-3', null, { timeout: 5000 });
      check(true, '경미 ① 가이드 중 −3 줄을 마우스로 눌러 고를 수 있음');
      const barH = () => g.evaluate(() => Math.round(document.querySelector('.tcoach').getBoundingClientRect().height));
      const openH = await barH();
      await g.getByRole('button', { name: /설명 접기/ }).click();
      await sleep(200);
      const foldedState = await g.evaluate(() => ({ h: Math.round(document.querySelector('.tcoach').getBoundingClientRect().height), textHidden: document.querySelector('.tcoach-text')?.hidden === true, title: document.querySelector('.tcoach-folded-title')?.textContent ?? '', next: !![...document.querySelectorAll('.tcoach button')].find((b) => b.textContent.includes('다음')) }));
      check(foldedState.h < openH * 0.6 && foldedState.textHidden && foldedState.title.includes('슬라이더') && foldedState.next, `경미 ① [설명 접기]: 코치 바 높이 ${openH}px → ${foldedState.h}px, 제목과 [다음]은 남음`, foldedState);
      await g.getByRole('button', { name: /설명 펴기/ }).click();
      await gnext();
      await titleHas('교우관계');
      await sleep(700);
      const body5 = await textOf(g.locator('.tcoach-text'));
      check(body5.includes('"가상학생059"') && body5.includes('아래에 나오는 학생을 눌러 보세요'), '⑤ 5단계 안내: "가상학생059"를 적고 아래에 나오는 학생을 눌러 보라고 안내');
      await g.click('#s2-rel-q', { timeout: 5000 });
      await g.keyboard.type('가상학생059');
      const found = g.locator('ul[aria-label="찾은 학생"] button', { hasText: '가상학생059' }).first();
      await found.waitFor({ timeout: 5000 });
      await found.scrollIntoViewIfNeeded();
      await sleep(500);
      const foundHit = await hitAt(found);
      check(foundHit.clear && foundHit.inView, '⑤ 찾은 학생 버튼 한가운데가 어두운 막(.tdim)·코치 바에 덮여 있지 않음', foundHit);
      await g.mouse.click(foundHit.x, foundHit.y);
      await g.waitForFunction(() => [...document.querySelectorAll('.split-side .badge')].some((b) => b.textContent.includes('가상학생059')), null, { timeout: 5000 });
      const note5 = await textOf(g.locator('.tcoach-note'));
      check(!note5.includes('노란 테두리 안쪽'), '⑤ 찾은 학생을 실제 마우스로 눌러 "고른 학생"에 들어감("노란 테두리 안쪽을…" 경고 없음)', note5);
      const reg = g.getByRole('button', { name: '관계 등록', exact: true });
      await reg.scrollIntoViewIfNeeded();
      await sleep(500);
      const regHit = await hitAt(reg);
      check(regHit.clear && regHit.inView && !(await reg.isDisabled()), '⑤ [관계 등록] 버튼도 덮이지 않고 켜져 있음', regHit);
      await g.mouse.click(regHit.x, regHit.y);
      await g.waitForFunction(() => [...document.querySelectorAll('.split-side .dev-line')].some((li) => li.textContent.includes('가상학생059')), null, { timeout: 5000 });
      check(true, '⑤ 가이드 안에서 [관계 등록]까지 눌러 관계 1건이 등록됨(가상 자료)');
      const g5 = await geo('[data-tour="s2-relation-search"]');
      check(!g5.overlap, `⑤ 5단계: 코치 바가 관계 입력 칸 묶음을 가리지 않음(자리: ${g5.side})`, g5);
      await g.click('.tribbon-exit');
      await g.waitForSelector('.tcoach-bar', { state: 'detached' });
      if ((await screenOf(g)) !== 'S0') { await g.click('.brand'); await waitScreen(g, 'S0'); }
      check(!(await g.evaluate(() => document.body.innerText.includes('가상학생'))), '가이드를 끝내면 가상 학생·연습으로 등록한 관계가 남지 않음');

      // 경미 ①·② 담당자 가이드(1280×720): 9단계 미리보기 패널 · 10단계 꺼진 버튼 안내
      await g.click('[data-tour="btn-start-coordinator-tour"]');
      await g.waitForSelector('.tcoach-bar');
      const jump = async (n) => { await g.locator('.tcoach-toc-toggle').first().click(); await g.locator('.tcoach-toc li').nth(n - 1).locator('button').click(); };
      await jump(9);
      await waitScreen(g, 'S5', 60000);
      const duet = g.locator('[data-tour="s5-student-card-duet"]');
      await duet.waitFor({ timeout: 60000 });
      await duet.click();
      await titleHas('다른 반의');
      await sleep(700);
      const g9 = await geo('[data-tour="s5-preview-panel"]');
      check(!g9.overlap, `경미 ① 담당자 가이드 9단계(1280×720): 코치 바가 미리보기 패널을 가리지 않음(자리: ${g9.side})`, g9);
      await jump(10);
      await waitScreen(g, 'S6', 20000);
      await titleHas('전자칠판');
      const body10 = await textOf(g.locator('.tcoach-text'));
      const wbDisabled = await g.locator('[data-tour="s6-btn-open-whiteboard"]').isDisabled();
      check(body10.includes('먼저 [협의회 열기]를 누르면 이 버튼이 켜져요') && wbDisabled, '경미 ② 담당자 가이드 10단계: 꺼져 보이는 [전자칠판 창 열기] 버튼의 이유를 안내', flat(body10).slice(0, 90));
      await g.click('.tribbon-exit');
      await g.waitForSelector('.tcoach-bar', { state: 'detached' });
      await g.close();
      diagPage = prevDiag;
    }
  });

  // -------------------------------------------------------------------------
  await r.scenario('HX. 성적 미사용 모드 + HiGHS(wasm) 지연 로딩 불가능 증명(INFEASIBLE)', async () => {
    const ctx = await newContext(browser, server.origin);
    contexts.push(ctx);
    const p = await ctx.newPage();
    const small = smallRoster();
    const f = writeRosterXlsx(small, path.join(WORK, '합성명단_30명.xlsx'));
    const skeys = [1, 2, 3].map((c) => `소규모-${c}반-키-2026`);
    const s = await coordinatorSetup(p, server.origin, { rosterFile: f, classCount: 4, keys: skeys });
    check(s.packs.length === 3, '소규모: 30명·현재 3개 반 → 새 4개 반, 배포 파일 3개');
    const wasmBefore = ctx.__rec.wasm.length;
    const subs = [];
    for (let c = 1; c <= 3; c++) {
      const hctx = await newContext(browser, server.origin);
      contexts.push(hctx);
      const hp = await hctx.newPage();
      await homeroomOpen(hp, server.origin, s.packs[c - 1].file, skeys[c - 1]);
      await hp.click('[data-tour="s2-bulk-confirm"]');
      await hp.locator('.modal').getByRole('button', { name: '모두 0(일반)으로 확인', exact: true }).click();
      if (c === 1) for (const rel of wheelRelations()) await addRelation(hp, rel);
      subs.push(await homeroomSubmit(hp, skeys[c - 1]));
      await hp.close();
    }
    await p.getByRole('button', { name: '다음: 제출 모으기로', exact: true }).click();
    await waitScreen(p, 'S3');
    const imp = await importSubmissions(p, subs.map((x) => x.file));
    check(imp.lines.filter((l) => l.startsWith('✔')).length === 3, '소규모 제출 3개 수합');
    const dash = await textOf(p.locator('section[aria-labelledby="s3-table"] .section-head span'));
    check(dash.includes('모은 관계 10건'), '바퀴 모양 필수 분리 10건 수합', dash);
    await p.click('[data-tour="s3-btn-oneclick"]');
    await p.waitForSelector('[data-tour="s4-grade-chart"].gbar', { timeout: 60000 });
    const met = await readMetrics(p);
    check(!met.heads.some((h) => /성적/.test(h)), '성적 미사용 모드: 지표 표에 성적 열 없음', met.heads.join(','));
    check(Object.keys(met.rows).length === 4, '새 4개 반으로 편성(4색이면 가능)');
    check(ctx.__rec.wasm.length === wasmBefore, '유효안이 나오면 HiGHS(wasm)를 불러오지 않음(지연 로딩)');
    // 학급 수를 3으로 줄이면 바퀴 W5 는 수학적으로 불가능 — 사전 점검은 통과, 담금질 UNKNOWN → HiGHS 가 증명
    await p.getByRole('button', { name: '① 준비', exact: true }).click();
    await waitScreen(p, 'S1');
    await p.fill('#s1-k', '3');
    await p.press('#s1-k', 'Tab');
    await p.waitForFunction(() => document.querySelectorAll('[data-tour="s1-class-settings"] tbody tr').length === 3);
    await p.getByRole('button', { name: '② 수합·자동 편성', exact: true }).click();
    await waitScreen(p, 'S3');
    const plansBefore = await p.locator('[role=tablist][aria-label="편성안 고르기"] [role=tab]').count();
    await armWatch(p, {
      highs: { kind: 'text', sel: 'section[aria-labelledby="s3-run"] .banner-title', re: '정밀 계산 도구를 불러오는' },
      done: { kind: 'text', sel: 'section[aria-labelledby="s3-run"]', re: '계산으로 확인한 결과' },
    }, '[data-tour="s3-btn-oneclick"]');
    await p.click('[data-tour="s3-btn-oneclick"]');
    await p.waitForSelector('text=계산으로 확인한 결과', { timeout: 90000 });
    const hm = await readMarks(p);
    perf.highsInfeasibleMs = hm.done - hm.click;
    perf.highsLoadPhaseSeen = hm.highs !== undefined;
    const msg = await textOf(p.locator('section[aria-labelledby="s3-run"]'));
    check(msg.includes('동시에 지키는 편성은 없습니다') && msg.includes('필수 조건은 자동으로 풀지 않습니다'), 'INFEASIBLE(계산으로 증명)과 함께 걸린 관계 목록 표시, 필수 조건 자동 완화 없음', msg.split('\n').slice(0, 4).join(' | '));
    const conflictLines = await p.locator('section[aria-labelledby="s3-run"] .banner--error li').allInnerTexts();
    check(conflictLines.length >= 1 && conflictLines.every((t) => t.includes(NAME_PREFIX) && t.includes('필수 분리') && !/must_|separate_|\||\bN\d+\b|\bC\d+\b|stu-|클리크|[{}]/.test(t)), '계산으로 확인한 충돌 목록도 학생 이름과 쉬운 말로만 표시(내부 키·학급 ID 없음)', conflictLines.slice(0, 2).join(' / '));
    check(hm.highs !== undefined, '진행 문구 "정밀 계산 도구를 불러오는 중" 확인(HiGHS 지연 로딩)');
    const w = ctx.__rec.wasm.slice(wasmBefore);
    check(w.length >= 1 && w.every((x) => x.status === 200 && x.url.startsWith(server.origin) && /application\/wasm/.test(x.type)), 'highs.wasm 을 같은 출처(dist/assets)에서 200·application/wasm 으로 받음(locateFile)', w.map((x) => `${x.url.replace(server.origin, '')} ${x.status}`));
    check((await p.locator('[role=tablist][aria-label="편성안 고르기"] [role=tab]').count()) === plansBefore, '불가능일 때 새 편성안을 만들지 않음');
    await p.close();
  });

  // -------------------------------------------------------------------------
  await r.scenario('PERF. 실제 브라우저 WebCrypto PBKDF2-SHA256 600,000회 + AES-256-GCM 실측', async () => {
    const p = await coordCtx.newPage();
    await p.goto(`${server.origin}/`);
    const m = await p.evaluate(async () => {
      const enc = new TextEncoder();
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = crypto.getRandomValues(new Uint8Array(64 * 1024));
      const runs = [];
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        const base = await crypto.subtle.importKey('raw', enc.encode('합성비밀번호-2026!'), 'PBKDF2', false, ['deriveBits']);
        const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, base, 512);
        const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
        const t1 = performance.now();
        const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
        const t2 = performance.now();
        await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
        const t3 = performance.now();
        runs.push({ pbkdf2: t1 - t0, enc64k: t2 - t1, dec64k: t3 - t2 });
      }
      return runs;
    });
    perf.pbkdf2_600k_runsMs = m.map((x) => Math.round(x.pbkdf2));
    perf.aesGcm64kMs = m.map((x) => +(x.enc64k + x.dec64k).toFixed(2));
    check(m.every((x) => x.pbkdf2 > 20), `PBKDF2 600k 3회: ${perf.pbkdf2_600k_runsMs.join(', ')}ms`);
    await p.close();
  });
} finally {
  // 네트워크·콘솔·예외 종합
  const all = contexts.map((c) => c.__rec).filter(Boolean);
  const external = all.flatMap((x) => x.external);
  const consoleErrors = all.flatMap((x) => x.consoleErrors);
  const pageErrors = all.flatMap((x) => x.pageErrors);
  const requests = all.reduce((n, x) => n + x.requests.length, 0);
  await r.scenario('NET. 외부 네트워크 요청 0건 · 콘솔 오류 0건 · 미처리 예외 0건(모든 창·Worker)', async () => {
    check(requests > 0, `기록한 요청 ${requests}건(모두 ${server.origin})`);
    check(external.length === 0, '외부 도메인 요청 0건', external.slice(0, 5));
    check(consoleErrors.length === 0, '브라우저 콘솔 오류 0건', consoleErrors.slice(0, 5));
    check(pageErrors.length === 0, '미처리 예외 0건', pageErrors.slice(0, 5));
  });
  for (const c of contexts) await c.close().catch(() => {});
  await browser.close().catch(() => {});
  await server.close();
  const failed = r.results.filter((x) => !x.ok);
  const out = {
    at: new Date().toISOString(), browser: { kind: browserKind, version: browserVersion, executablePath, headless: true }, origin: server.origin,
    perf, notes, results: r.results.map((x) => ({ name: x.name, ok: x.ok, ms: x.ms, error: x.error?.split('\n')[0], checks: x.checks.map((c) => c.label) })),
    totals: { scenarios: r.results.length, passed: r.results.length - failed.length, failed: failed.length, checks: r.results.reduce((n, x) => n + x.checks.length, 0) },
    requests, external: external.length, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length, helpMissing: state.helpMissing ?? null,
  };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(out, null, 2));
  try { fs.rmSync(WORK, { recursive: true, force: true }); } catch { /* 임시 폴더 */ }
  console.log(`\n성능: ${JSON.stringify(perf)}`);
  console.log(`\n시나리오 ${out.totals.passed}/${out.totals.scenarios} 통과 · 확인 ${out.totals.checks}개 · 외부 요청 ${external.length} · 콘솔 오류 ${consoleErrors.length} · 예외 ${pageErrors.length}`);
  if (failed.length) { for (const f of failed) console.log(`실패: ${f.name}\n${f.error}`); process.exitCode = 1; } else process.exitCode = 0;
}
