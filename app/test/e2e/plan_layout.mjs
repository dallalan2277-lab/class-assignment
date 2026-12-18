// 빌드 후 로컬 auth·firestore 에뮬레이터의 빈 데모 프로젝트에서만 실행한다.
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { serveDist, launchBrowser } from './helpers.mjs';

const fs = 'http://127.0.0.1:8080';
const docs = fs + '/v1/projects/demo-class-assignment/databases/(default)/documents';
const out = path.join(os.tmpdir(), 'ca_shots', 'astra');
const server = await serveDist(undefined, { extraConnectSrc: [fs, 'http://127.0.0.1:9099'] });
const { browser } = await launchBrowser();
const page = await browser.newPage({ reducedMotion: 'reduce' });
const panel = page.getByTestId('owner-panel');
const criteria = page.getByTestId('balance-emphasis');
const run = page.getByTestId('auto-run');
const problems = [];
async function capture(state) {
  for (const [width, height] of [[1366, 768], [1024, 768], [390, 800]]) {
    await page.setViewportSize({ width, height });
    await page.mouse.move(1, 1);
    await page.evaluate(async state => {
      await document.fonts.ready;
      const anchor = document.querySelector(state === 'd' ? '.plan-preview' :
        innerWidth <= 560 && state === 'c' ? '.banner' :
        innerWidth <= 560 && state === 'f' ? '#plan-mode-label' : '.plan-owner');
      const tabs = document.querySelector('.sheet-tabs');
      const top = parseFloat(getComputedStyle(tabs).top) + tabs.offsetHeight + 8;
      scrollBy({ top: anchor.getBoundingClientRect().top - top, behavior: 'instant' });
    }, state);
    await page.waitForTimeout(220);
    const report = await panel.evaluate(el => {
      const folded = el.querySelector('.plan-criteria:not([open])');
      const groups = [...el.querySelectorAll('.seg--fill')].filter(g => g.offsetWidth);
      const aligned = groups.every(g => {
        const buttons = [...g.querySelectorAll('button')];
        return buttons.every(b => b.offsetTop === buttons[0].offsetTop && b.scrollWidth <= b.clientWidth &&
          (innerWidth > 560 || Math.abs(b.offsetWidth - buttons[0].offsetWidth) <= 1));
      });
      const tables = [...document.querySelectorAll('.plan-stats,.plan-ranges')].every(t => {
        const wrap = t.parentElement;
        return wrap.getBoundingClientRect().right <= innerWidth && getComputedStyle(wrap).overflowX === 'auto';
      });
      return { banner: !el.querySelector('.banner :is(button,.seg)'), aligned, tables,
        folded: folded?.offsetHeight ?? null, overflow: document.documentElement.scrollWidth - innerWidth };
    });
    console.log(state, width, JSON.stringify(report));
    if (!report.banner || !report.tables || !report.aligned || report.overflow ||
      (report.folded && (report.folded < 44 || report.folded > 56))) problems.push([state, width, report]);
    await page.screenshot({ path: path.join(out, `${state}-${width}x${height}.png`) });
  }
}

try {
  await page.goto(server.origin + '/?emu&as=owner.a%40example.com');
  await page.getByRole('button', { name: '이 학년 반편성 시작하기' }).click();
  await page.getByRole('button', { name: '연습용 가상 명단 채우기' }).click();
  await page.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 136);
  await page.waitForSelector('[data-save-state="synced"]');
  const ids = await page.locator('tbody tr[data-id]').evaluateAll(rows => rows.map(row => row.dataset.id));
  const res = await fetch(docs + ':commit', {
    method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes: ids.map((id, i) => ({
      update: { name: docs.split('/v1/')[1] + '/rooms/main/students/' + id, fields: {
        grade: { integerValue: String(i * 3 % 7 - 3) }, score: { doubleValue: i * 53 % 136 + 1 },
      } }, updateMask: { fieldPaths: ['grade', 'score'] },
    })) }),
  });
  assert.ok(res.ok);
  await page.waitForFunction(() => document.querySelector('[data-testid="input-progress"]')?.textContent.includes('136/136명'));
  await page.click('#tab-plan');
  await page.getByTestId('repair-criteria').waitFor();
  await capture('a');
  await page.fill('#plan-class-count', '7');
  await page.press('#plan-class-count', 'Enter');
  await criteria.waitFor();
  await capture('b');
  await criteria.locator('summary').click();
  const mixing = criteria.getByRole('group', { name: '이전 반 섞기' });
  await mixing.getByText('보통').press('ArrowRight');
  assert.ok(await mixing.getByText('강하게').evaluate(b => b.matches(':focus-visible') && getComputedStyle(b).outlineWidth !== '0px'));
  await capture('c');
  await criteria.locator('summary').click();
  await run.click();
  await page.getByTestId('auto-progress').waitFor();
  assert.equal(await panel.locator('.plan-settings :is(input,button):enabled').count(), 0);
  await page.getByTestId('auto-preview').waitFor();
  await capture('d');
  await page.getByTestId('auto-apply').click();
  await page.locator('.modal').getByRole('button', { name: '표에 반영' }).click();
  await page.getByTestId('resize-notice').filter({ hasText: /이미 7개 반/ }).waitFor();
  await page.locator('.undo-toast').getByRole('button', { name: '닫기' }).click();
  await capture('e');
  await panel.getByRole('button', { name: '전체 자동 편성' }).click();
  await page.getByTestId('resize-level').waitFor({ state: 'detached' });
  await criteria.locator('summary').click();
  await capture('f');
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  await server.close();
}
