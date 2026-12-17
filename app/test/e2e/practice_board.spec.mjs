// 같은 화면에서 가상 담임 입력과 학년 현황판을 오간다. 외부 요청은 허용하지 않는다.
import assert from 'node:assert/strict';
import { launchBrowser, serveDist } from './helpers.mjs';

const server = await serveDist();
const { browser } = await launchBrowser();
try {
  for (const [width, guided] of [[1366, true], [390, false], [390, true]]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.name));
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === server.origin) return route.continue();
      errors.push('external request');
      return route.abort();
    });
    const click = name => page.getByRole('button', { name, exact: true }).first().click();
    await page.goto(server.origin);
    await click('바로 시작하기');
    if (guided) {
      await page.click('[data-tour="btn-start-homeroom-tour"]');
      for (let i = 0; i < 4; i++) await click('다음 ▸');
      await page.locator('.tcoach-title:visible, .tcoach-folded-title:visible').filter({hasText:'교우관계'}).waitFor();
    } else {
      await page.click('[data-free-track="homeroom"]');
    }
    const memo = '연습용 사유'.padEnd(100, '가');
    await page.click('#s2-rel-q');
    await page.fill('#s2-rel-q', '가상학생059');
    await page.locator('ul[aria-label="찾은 학생"] button').first().click();
    await page.fill('#s2-rel-reason', memo);
    await click('관계 등록');
    const row = page.locator('li.dev-line').filter({hasText:memo});
    await row.waitFor();
    await click('학년 현황판 보기');
    const board = page.getByRole('dialog', {name:'학년 현황판'});
    await board.locator('.live-rel-note').filter({hasText:memo}).waitFor();
    assert.ok(await board.locator('.live-rel-note').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    assert.ok(await board.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await board.getByRole('tab', {name:'관계', selected:true}).waitFor();
    if (process.env.CAPTURE_PRACTICE) await page.screenshot({path:process.env.CAPTURE_PRACTICE+width+'.png'});
    await board.getByRole('tab',{name:'새 반별'}).click();
    await board.locator('.live-classes').waitFor();
    await click('우리 반 입력으로');
    await board.waitFor({state:'detached'});
    const remove = row.getByRole('button', {name:'지우기'});
    if (width < 700) await remove.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
    await remove.click();
    await page.fill('#s2-rel-reason', '아직 등록 전');
    await click('학년 현황판 보기');
    await board.waitFor();
    assert.equal(await board.locator('.live-rel-note').count(), 0);
    await page.keyboard.press('Escape');
    await board.waitFor({state:'detached'});
    assert.equal(await page.inputValue('#s2-rel-reason'), '아직 등록 전');
    if (guided) {
      await click('다음 ▸');
      await page.locator('.tcoach-title').filter({hasText:'제출'}).waitFor();
    } else {
      await click('연습 끝내기');
      await page.locator('[data-free-track="homeroom"]').waitFor();
    }
    assert.deepEqual(errors, []);
    console.log(width, guided ? '담임 가이드' : '담임 자유 연습', '현황판 왕복 확인');
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
