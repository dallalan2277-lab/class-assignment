// 빌드 후 로컬 auth·firestore 에뮬레이터의 빈 데모 프로젝트에서만 실행한다.
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { serveDist, launchBrowser } from './helpers.mjs';

const fs = 'http://127.0.0.1:8080';
const docs = fs + '/v1/projects/demo-class-assignment/databases/(default)/documents';
const out = path.join(os.tmpdir(), 'ca_shots', 'astra2');
const server = await serveDist(undefined, { extraConnectSrc: [fs, 'http://127.0.0.1:9099'] });
const { browser } = await launchBrowser();
const page = await browser.newPage({ reducedMotion: 'reduce' });
const panel = page.getByTestId('owner-panel');
const criteria = page.getByTestId('balance-emphasis');
const run = page.getByTestId('auto-run');
const problems = [];
const modal = page.getByRole('alertdialog');
const settings = panel.getByRole('button', { name: '편성 기준', exact: true });
page.setDefaultTimeout(12000);
page.on('pageerror', err => problems.push(err.message));
async function capture(state) {
  for (const [width, height] of [[1366, 768], [1024, 768], [390, 800]]) {
    await page.setViewportSize({ width, height });
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.fonts.ready);
    if (state === 'd' && !await page.getByTestId('auto-preview').isVisible()) {
      await page.getByRole('button', { name: '자동 편성 결과' }).click();
    }
    if (state === 'e') await page.locator('#balance-rows').evaluate(el => {
      el.scrollLeft = el.scrollWidth;
      el.scrollIntoView({ block: 'center' });
    });
    await page.waitForTimeout(250);
    const report = await panel.evaluate(el => {
      const groups = [...el.querySelectorAll('.seg--fill')].filter(g => g.offsetWidth);
      const aligned = groups.every(g => {
        const buttons = [...g.querySelectorAll('button')];
        return buttons.every(b => b.offsetTop === buttons[0].offsetTop && b.scrollWidth <= b.clientWidth &&
          Math.abs(b.offsetWidth - buttons[0].offsetWidth) <= 1);
      });
      const tables = [...document.querySelectorAll('.balance-table,.plan-ranges')].every(t => {
        const wrap = t.parentElement;
        return !t.offsetWidth || (wrap.getBoundingClientRect().right <= innerWidth && getComputedStyle(wrap).overflowX === 'auto');
      });
      const clipped = [...document.querySelectorAll('.modal > .stack, .plan-side-body, .modal button, .plan-settings button, .balance-table td')]
        .some(e => e.clientWidth && e.scrollWidth > e.clientWidth + 1);
      return { aligned, tables, clipped, overflow: document.documentElement.scrollWidth - innerWidth };
    });
    console.log(state, width, JSON.stringify(report));
    if (!report.tables || !report.aligned || report.clipped || report.overflow) problems.push([state, width, report]);
    if (state === 'e') {
      const visible = await page.locator('.balance-table').evaluate(table => {
        const header = table.querySelector('thead tr');
        const last = header.querySelector('th:first-child').getBoundingClientRect().right;
        return [...header.cells].slice(11, 14).every(th => th.getBoundingClientRect().left >= last &&
          th.getBoundingClientRect().right <= innerWidth);
      });
      assert.ok(visible, `반 이름과 세 점수 제목을 함께 읽을 수 있어야 함 (${width})`);
    }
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
  await settings.click();
  await page.getByTestId('repair-criteria').waitFor();
  await capture('a');
  await page.fill('#plan-class-count', '7');
  await page.press('#plan-class-count', 'Enter');
  await page.getByTestId('resize-notice').waitFor();
  await page.keyboard.press('Escape');
  await run.click();
  await criteria.waitFor();
  assert.equal(await criteria.evaluate(el => el.open), false);
  await capture('b');
  await criteria.locator('summary').click();
  const mixing = criteria.getByRole('group', { name: '이전 반 섞기' });
  await mixing.getByText('보통').press('ArrowRight');
  assert.ok(await mixing.getByText('강하게').evaluate(b => b.matches(':focus-visible') && getComputedStyle(b).outlineWidth !== '0px'));
  await capture('c');
  await page.setViewportSize({ width: 389, height: 800 });
  await page.waitForFunction(() => [...document.querySelectorAll('.seg--fill')].every(el =>
    getComputedStyle(el).flexDirection === 'column' && el.scrollWidth <= el.clientWidth));
  await modal.locator('.stack').evaluate(el => { el.scrollTop = el.scrollHeight; });
  assert.ok(await modal.locator('.stack > p').last().evaluate(el =>
    el.getBoundingClientRect().bottom <= el.parentElement.getBoundingClientRect().bottom + 1));
  await modal.getByRole('button', { name: '학급 수 변경 재편성' }).click();
  await page.getByTestId('auto-preview').waitFor({ timeout: 90000 });
  await capture('d');
  await page.getByTestId('auto-apply').click();
  await modal.getByRole('button', { name: '표에 반영' }).click();
  await page.getByTestId('plan-ok').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[aria-controls="balance-rows"]').click();
  await page.getByTestId('class-stats').waitFor();
  await capture('e');
  await settings.click();
  await panel.getByRole('button', { name: '전체 자동 편성' }).click();
  await page.getByTestId('resize-notice').waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await run.click();
  await criteria.waitFor();
  assert.equal(await page.getByTestId('resize-level').count(), 0);
  await capture('f');
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  await server.close();
}
