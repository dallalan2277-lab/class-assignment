// 두 편성 방식에서 같은 화면과 파일을 조작하는 도우미
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sleep } from './helpers.mjs';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-e2e-'));

const NO_WELCOME = () => { try { sessionStorage.setItem('ca_seen_welcome', '1'); } catch { /* about:blank 등 */ } };

async function download(page, click, dir = WORK) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), click()]);
  const file = path.join(dir, `${Date.now()}-${d.suggestedFilename()}`);
  await d.saveAs(file);
  return { file, name: d.suggestedFilename(), bytes: fs.readFileSync(file) };
}


async function waitScreen(page, code, timeout = 15000) { await page.waitForFunction((c) => document.querySelector('.app')?.dataset.screen === c, code, { timeout }); }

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
  await page.goto(`${origin}/?classic`);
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

export { WORK, NO_WELCOME, download, waitScreen, boardMap, card, homeroomOpen, selectHomeroomStudent, setGradeBySlider, addRelation, homeroomSubmit, importSubmissions };
