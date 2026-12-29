// 빌드 후 로컬 auth·firestore 에뮬레이터의 빈 데모 프로젝트에서만 실행한다.
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { serveDist, launchBrowser } from './helpers.mjs';

const fs = 'http://127.0.0.1:8080';
const docs = fs + '/v1/projects/demo-class-assignment/databases/(default)/documents';
const out = path.join(os.tmpdir(), 'ca_shots', 'grade-minus4');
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
async function captureGrade(id) {
  const cell = page.locator(`[data-cell="${id}:grade"]`);
  await page.waitForSelector(`tr[data-id="${id}"] .grade-pill.g-m4`);
  for (const [width, height] of [[1366, 768], [768, 1024], [390, 800]]) {
    await page.setViewportSize({ width, height });
    await cell.press('Control+Enter');
    await page.locator('.sp-grade.g-m4[aria-pressed="true"]').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
    const report = await page.locator('.sp-grades').evaluate(grid => {
      const buttons = [...grid.querySelectorAll('.sp-grade:not(.sp-grade-unseen)')];
      const aligned = buttons.length === 8 && buttons[0].textContent === '−4' &&
        buttons.every(b => b.offsetTop === buttons[0].offsetTop) &&
        grid.lastElementChild.offsetTop > buttons[0].offsetTop;
      const cut = [...document.querySelectorAll('.sp-grade,.sp-grade-desc,.grade-pill.g-m4,.grade-pill.g-m4 span')]
        .filter(el => el.clientWidth && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1))
        .map(el => [el.className, el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]);
      return { aligned, clipped: cut.length > 0, cut, overflow: document.documentElement.scrollWidth - innerWidth,
        panelOverflow: grid.closest('.side-panel-body').scrollWidth - grid.closest('.side-panel-body').clientWidth };
    });
    console.log('grade', width, JSON.stringify(report));
    if (!report.aligned || report.clipped || report.overflow || report.panelOverflow) problems.push(['grade', width, report]);
    await page.screenshot({ path: path.join(out, `grade-${width}x${height}.png`) });
    await page.getByRole('button', { name: '학생 상세 닫기' }).click();
  }
  await page.setViewportSize({ width: 1366, height: 768 });
}

async function captureRanks() {
  const main = page.locator('.plan-main');
  const close = page.locator('.undo-toast button[aria-label="닫기"]');
  if (await close.isVisible()) await close.click();
  for (const [view, name] of [['board', '보드'], ['table', '표']]) {
    await main.getByRole('button', { name, exact: true }).click();
    const board = view === 'board';
    const scores = main.locator(board ? '.card-score' : '.plan-sheet [data-plan-id] td:nth-child(5)');
    assert.equal(await scores.count(), 136);
    if (board) assert.equal(await main.locator('.class-lane').count(), 7);
    else assert.equal(await main.locator('thead th:nth-child(5)').innerText(), '석차');
    for (const [width, height] of [[1366, 768], [768, 1024], [390, 800]]) {
      await page.setViewportSize({ width, height });
      const tools = main.locator('.roster-toggle[aria-expanded="false"]');
      if (board && await tools.isVisible()) await tools.click();
      await page.mouse.move(1, 1);
      await page.evaluate(() => document.fonts.ready);
      await main.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await scores.first().evaluate(el => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
      await page.waitForTimeout(250);
      const report = await main.evaluate(el => {
        const all = selector => [...el.querySelectorAll(selector)];
        const clipped = all('.plan-main-head, .plan-filters, .card-top, .card-seat, .card-score, .card-grade, .plan-sheet thead th, .plan-sheet .plan-cell')
          .filter(n => !n.clientWidth || n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1).length;
        const wrapped = all('.card-score').filter(n => {
          const row = n.parentElement;
          return [...row.children].some(child => Math.abs(child.offsetTop + child.offsetHeight / 2 - n.offsetTop - n.offsetHeight / 2) > 2);
        }).length;
        const wrap = el.querySelector('.class-board, .sheet-wrap');
        const overflow = Math.max(document.documentElement.scrollWidth - innerWidth, el.scrollWidth - el.clientWidth,
          innerWidth === 1366 ? wrap.scrollWidth - wrap.clientWidth : 0);
        const visible = el.querySelector('.card-score, .plan-sheet [data-plan-id] td:nth-child(5)').getBoundingClientRect();
        const inView = wrap.scrollLeft === 0 && visible.left >= 0 && visible.right <= innerWidth && visible.top >= 0 && visible.bottom <= innerHeight;
        return { clipped, wrapped, overflow, inView, scrollable: getComputedStyle(wrap).overflowX === 'auto' };
      });
      console.log('rank-' + view, width, JSON.stringify(report));
      if (report.clipped || report.wrapped || report.overflow || !report.inView || !report.scrollable) problems.push([view, width, report]);
      await page.screenshot({ path: path.join(out, `rank-${view}-${width}x${height}.png`) });
    }
  }
}

async function capture(state) {
  for (const [width, height] of [[1366, 768], [1024, 768], [768, 1024], [390, 800]]) {
    await page.setViewportSize({ width, height });
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.fonts.ready);
    if (state === 'd' && !await page.getByTestId('auto-preview').isVisible()) {
      await page.getByRole('button', { name: '자동 편성 결과' }).click();
    }
    if (state === 'e') await page.locator('#balance-rows').evaluate(el => {
      const worst = [...el.querySelectorAll('.div-neg .g-m4')].find(s => s.offsetWidth);
      if (!worst) throw new Error('−4 분포 막대 없음');
      worst.closest('tr').scrollIntoView({ block: 'center' });
      // 점수 세 칸 뒤에 학업 상·중·하 칸이 더 있으므로, 총합 점수 칸의 오른쪽 끝에 맞춰 민다.
      const total = [...el.querySelectorAll('thead th')].find(th => th.textContent === '총합 점수');
      el.scrollLeft += Math.max(0, total.getBoundingClientRect().right - el.getBoundingClientRect().right);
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
      const clipped = [...document.querySelectorAll('.modal > .stack, .plan-side-body, .modal button, .plan-settings button, .balance-table td, .balance-table th, .plan-sheet td:has(.grade.g-m4)')]
        .some(e => e.clientWidth && e.scrollWidth > e.clientWidth + 1);
      return { aligned, tables, clipped, overflow: document.documentElement.scrollWidth - innerWidth };
    });
    console.log(state, width, JSON.stringify(report));
    if (!report.tables || !report.aligned || report.clipped || report.overflow) problems.push([state, width, report]);
    if (state === 'e') {
      const visible = await page.locator('.balance-table').evaluate(table => {
        const header = table.querySelector('thead tr');
        const last = header.querySelector('th:first-child').getBoundingClientRect().right;
        const scores = [...header.cells].filter(th => ['음의 합계', '양의 합계', '총합 점수'].includes(th.textContent));
        return header.cells[3].textContent === '−4' && scores.length === 3 && scores.every(th => th.getBoundingClientRect().left >= last &&
          th.getBoundingClientRect().right <= innerWidth);
      });
      assert.ok(visible, `반 이름과 세 점수 제목을 함께 읽을 수 있어야 함 (${width})`);
    }
    await page.screenshot({ path: path.join(out, `${state}-${width}x${height}.png`) });
    if (state === 'e') {
      await page.locator('#balance-rows').evaluate(el => { el.scrollLeft = 0; });
      await page.screenshot({ path: path.join(out, `balance-${width}x${height}.png`) });
      // 학업 상·중·하: 숫자 칸과 막대가 반마다 있고, 오른쪽 끝까지 밀면 막대와 평균이 화면 안에 들어온다.
      const acad = await page.locator('#balance-rows').evaluate(el => {
        el.scrollLeft = el.scrollWidth;
        const rows = [...el.querySelectorAll('tbody tr')];
        const ok = rows.every(tr => {
          const counts = tr.querySelector('[data-bands]').dataset.bands.split('/').map(Number);
          const segs = [...tr.querySelectorAll('.acad-bar .acad-seg')];
          const box = tr.querySelector('.acad-bar').getBoundingClientRect();
          return counts.length === 3 && segs.length === 3 && segs.every((seg, i) => (seg.offsetWidth > 0) === (counts[i] > 0)) &&
            box.left >= tr.querySelector('th').getBoundingClientRect().right && box.right <= innerWidth;
        });
        return { ok, rows: rows.length, key: el.querySelector('.acad-key')?.textContent };
      });
      console.log('acad', width, JSON.stringify(acad));
      if (!acad.ok || !acad.rows || acad.key !== '학업상중하') problems.push(['acad', width, acad]);
      await page.screenshot({ path: path.join(out, `acad-${width}x${height}.png`) });
      await page.locator('#balance-rows').evaluate(el => { el.scrollLeft = 0; });
    }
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
        grade: { integerValue: String(i === 0 ? -4 : i * 3 % 7 - 3) },
      } }, updateMask: { fieldPaths: ['grade'] },
    })) }),
  });
  assert.ok(res.ok);
  await page.waitForFunction(() => document.querySelector('[data-testid="input-progress"]')?.textContent.includes('136/136명'));
  await captureGrade(ids[0]);
  await page.click('#tab-plan');
  await page.locator('.plan-focused .plan-focus').click();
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
  const mixing = criteria.getByRole('group', { name: '이전 반별 학생 분산' });
  await criteria.locator('#emphasis-mixing-hint').waitFor({ state: 'visible' });
  assert.equal(await criteria.locator('#emphasis-mixing-hint').innerText(), '같은 반이었던 학생들이 특정 새 반에 몰리지 않도록 합니다.');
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
  await page.locator('[aria-controls="balance-rows"]').click();
  await captureRanks();
  await settings.click();
  await panel.getByRole('button', { name: '전체 자동 편성' }).click();
  await page.getByTestId('resize-notice').waitFor({ state: 'detached' });
  await criteria.waitFor();
  await criteria.getByRole('group', { name: '종합점수' }).waitFor();
  assert.equal(await page.getByTestId('resize-level').count(), 0);
  await capture('f');
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  await server.close();
}
