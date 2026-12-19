// opus_levels_browser.mjs — 06·07·08 독립 브라우저 검증(Opus). 가상 136명, Firebase 에뮬레이터만(?emu).
// 실행(app\): npx.cmd -y firebase-tools@15.40.0 emulators:exec --project demo-class-assignment --only auth,firestore "node test/review/opus_levels_browser.mjs"
// 스크린샷: 저장소 밖 %TEMP%\opus_levels_out\
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serveDist, launchBrowser, recordContext, createRunner } from '../e2e/helpers.mjs';
import { prng } from './opus_classcount_lib.mjs';

const PROJECT = 'demo-class-assignment';
const EMU_AUTH = 'http://127.0.0.1:9099';
const EMU_FS = 'http://127.0.0.1:8080';
const A = 'owner.a@example.com';
const T = 20000;
const OUT = path.join(os.tmpdir(), 'opus_levels_out');
const DOCS = `${EMU_FS}/v1/projects/${PROJECT}/databases/(default)/documents`;
const VIEWS = [[1366, 768], [1024, 768], [390, 800]];
const LABEL = { minimum: '가장 적게 옮기기', compromise: '절충', balance: '균형 먼저' };

async function reset() {
  await fetch(`${EMU_FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`${EMU_AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
}
const fv = (f) => (f == null ? null : f.integerValue != null ? Number(f.integerValue) : f.doubleValue != null ? Number(f.doubleValue) : f.stringValue ?? null);
async function serverStudents() {
  const out = new Map(); let token = '';
  do {
    const r = await fetch(`${DOCS}/rooms/main/students?pageSize=300${token ? `&pageToken=${token}` : ''}`, { headers: { Authorization: 'Bearer owner' } });
    const j = await r.json();
    for (const d of j.documents ?? []) {
      const f = d.fields ?? {};
      out.set(d.name.split('/').pop(), { gender: fv(f.gender), prevClass: fv(f.prevClass), baseClass: fv(f.baseClass), score: fv(f.score), grade: fv(f.grade) });
    }
    token = j.nextPageToken ?? '';
  } while (token);
  return out;
}
async function adminSetGradeScore(id, grade, score) {
  const q = 'updateMask.fieldPaths=grade&updateMask.fieldPaths=score';
  const r = await fetch(`${DOCS}/rooms/main/students/${id}?${q}`, {
    method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { grade: { integerValue: String(grade) }, score: { doubleValue: score } } }),
  });
  if (!r.ok) throw new Error(`PATCH ${r.status}`);
}
const readCol = (page, col) => page.$$eval(`[data-col="${col}"]`, (els) => els.map((el) => [el.dataset.cell.split(':')[0], el.value]));
const readStats = (page) => page.$$eval('.plan-stats tbody tr[data-class-no]', (trs) => trs.map((tr) => ({
  c: Number(tr.dataset.classNo), size: Number(tr.dataset.size), dneg: Number(tr.dataset.neg), dpos: Number(tr.dataset.pos), dtotal: Number(tr.dataset.total), texts: [...tr.cells].map((td) => td.textContent.trim()),
})));
const signed = (n) => (n > 0 ? `+${n}` : String(n));

/** 화면에서 읽은 새 반 + 화면 등급 + (바뀌지 않는) 성별·이전 반·기초 반·성적으로 반별 차이를 다시 센다. */
function recount(rows, k) {
  const per = Array.from({ length: k }, (_, i) => {
    const ss = rows.filter((r) => r.newClass === i + 1);
    const g = ss.map((r) => r.grade).filter((x) => x != null);
    const neg = g.filter((x) => x < 0).reduce((a, b) => a + b, 0), pos = g.filter((x) => x > 0).reduce((a, b) => a + b, 0);
    const sc = ss.map((r) => r.score).filter((x) => typeof x === 'number');
    return { size: ss.length, M: ss.filter((r) => r.gender === '남').length, F: ss.filter((r) => r.gender === '여').length, neg, pos, total: neg + pos, mean: sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : null };
  });
  const rg = (key) => Math.max(...per.map((p) => p[key])) - Math.min(...per.map((p) => p[key]));
  const prevs = [...new Set(rows.map((r) => r.prevClass).filter((x) => x != null))];
  let mixing = 0;
  for (const p of prevs) { const cnt = Array.from({ length: k }, (_, i) => rows.filter((r) => r.prevClass === p && r.newClass === i + 1).length); mixing = Math.max(mixing, Math.max(...cnt) - Math.min(...cnt)); }
  return { per, ranges: { size: rg('size'), M: rg('M'), F: rg('F'), neg: rg('neg'), pos: rg('pos'), total: rg('total'), mean: rg('mean'), mixing }, baseMoved: rows.filter((r) => r.baseClass != null && r.newClass !== r.baseClass).length };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  await reset();
  const server = await serveDist(undefined, { extraConnectSrc: [EMU_AUTH, EMU_FS] });
  const { browser, kind, version } = await launchBrowser();
  console.log(`브라우저 ${kind} ${version} · ${server.origin}`);
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const rec = recordContext(ctx, server.origin);
  const page = await ctx.newPage();
  const runner = createRunner();
  const { check } = runner;
  const st = { layout: [], levels: {} };
  const gotoTab = async (tab) => { await page.click(`#tab-${tab}`); await page.waitForSelector(`[data-tab="${tab}"]`, { timeout: T }); };
  const synced = () => page.waitForSelector('[data-save-state="synced"]', { timeout: T });
  const summary = () => page.$eval('[data-testid="plan-summary"]', (el) => ({ hard: Number(el.dataset.hard), assigned: Number(el.dataset.assigned) }));
  let statics = null;
  async function readRows() {
    await gotoTab('input');
    const g = new Map(await readCol(page, 'grade'));
    await gotoTab('plan');
    const nc = new Map(await readCol(page, 'newClass'));
    return [...nc.keys()].map((id) => ({ id, ...statics.get(id), grade: (g.get(id) ?? '') === '' ? null : Number(g.get(id)), newClass: (nc.get(id) ?? '') === '' ? null : Number(nc.get(id)) }));
  }
  const pressed = (testid) => page.$eval(`[data-testid="${testid}"]`, (el) => [...el.querySelectorAll('button[aria-pressed="true"]')].map((b) => b.textContent.trim()));
  const emphPressed = () => page.$$eval('[data-testid="balance-emphasis"] [role="group"]', (gs) => gs.map((g) => [document.getElementById(g.getAttribute('aria-labelledby'))?.textContent.trim(), g.querySelector('button[aria-pressed="true"]')?.textContent.trim()]));
  const run = async () => {
    await page.click('[data-testid="auto-run"]');
    await page.waitForFunction(() => !document.querySelector('[data-testid="auto-progress"]') && (document.querySelector('[data-testid="auto-preview"]') || document.querySelector('[data-testid="auto-diagnosis"]')
      || /오류가 났습니다|찾지 못했습니다|절충 기준을 모두/.test(document.querySelector('[data-testid="owner-panel"]')?.innerText ?? '')), null, { timeout: 90000 });
  };
  const applyPreview = async () => {
    await page.click('[data-testid="auto-apply"]');
    await page.locator('.modal').getByRole('button', { name: '표에 반영' }).click();
    await page.waitForSelector('[data-testid="auto-preview"]', { state: 'detached', timeout: T });
    await synced();
  };
  const undo = async () => {
    await page.locator('.undo-toast').getByRole('button', { name: '되돌리기' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('.plan-stats tbody tr[data-class-no]')].filter((tr) => tr.dataset.size === '0').length === 2, null, { timeout: T });
    await synced();
  };
  async function readPreview() {
    return page.$eval('[data-testid="auto-preview"]', (el) => {
      const head = [...el.querySelectorAll('[data-testid="resize-ranges"] thead th')].map((t) => t.textContent.trim());
      const cells = [...el.querySelectorAll('[data-testid="resize-ranges"] tbody td')].map((t) => t.textContent.trim());
      const txt = el.innerText;
      return { moved: Number(el.dataset.moved), head, cells, base: Number(txt.match(/기초 배정에서 (\d+)명 변경/)?.[1]), faint: txt.match(/정원 때문에[^\n]*/)?.[0], txt: txt.slice(0, 600) };
    });
  }
  async function capture(state) {
    const prev = page.viewportSize();
    for (const [w, h] of VIEWS) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(250);
      await page.evaluate((state) => {
        const sel = state === 'd' ? '[data-testid="auto-preview"]' : state === 'c' || state === 'f' ? '[data-testid="balance-emphasis"]' : '[data-testid="owner-panel"]';
        const el = document.querySelector(sel);
        const tabs = document.querySelector('.sheet-tabs');
        const top = tabs ? parseFloat(getComputedStyle(tabs).top || '0') + tabs.offsetHeight + 8 : 0;
        if (el) scrollBy({ top: el.getBoundingClientRect().top - top - (state === 'c' || state === 'f' ? 140 : 0), behavior: 'instant' });
      }, state);
      await page.waitForTimeout(150);
      const m = await page.evaluate(() => {
        const panel = document.querySelector('[data-testid="owner-panel"]');
        const banners = [...panel.querySelectorAll('.banner')].filter((b) => !b.closest('.plan-preview'));
        const bannerHasControl = banners.some((b) => b.querySelector('button, .seg, select, input') && b.querySelector('[data-testid="resize-notice"]'));
        const fills = [...panel.querySelectorAll('.seg--fill')].filter((g) => g.offsetWidth).map((g) => {
          const bs = [...g.querySelectorAll('button')];
          const tops = new Set(bs.map((b) => b.offsetTop)), lefts = new Set(bs.map((b) => b.offsetLeft));
          const widths = bs.map((b) => b.offsetWidth);
          return { label: document.getElementById(g.getAttribute('aria-labelledby'))?.textContent.trim(), oneRow: tops.size === 1, oneCol: lefts.size === 1, wSpread: Math.max(...widths) - Math.min(...widths), clipped: bs.filter((b) => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().height > 60).map((b) => b.textContent.trim()), groupRight: g.getBoundingClientRect().right, h: Math.max(...bs.map((b) => b.getBoundingClientRect().height)) };
        });
        const folded = [...panel.querySelectorAll('details.plan-criteria:not([open])')].map((d) => Math.round(d.getBoundingClientRect().height));
        const twoCol = [...panel.querySelectorAll('.seg:not(.seg--fill)')].filter((g) => g.offsetWidth).map((g) => new Set([...g.querySelectorAll('button')].map((b) => b.offsetTop)).size);
        const tables = [...document.querySelectorAll('.plan-stats, .plan-ranges')].map((t) => { const w = t.parentElement; return { right: Math.round(w.getBoundingClientRect().right), ox: getComputedStyle(w).overflowX }; });
        return { bannerHasControl, fills, folded, twoColRows: twoCol, tables, overflow: document.documentElement.scrollWidth - innerWidth, vw: innerWidth };
      });
      st.layout.push({ state, w, ...m });
      await page.screenshot({ path: path.join(OUT, `${state}-${w}x${h}.png`) });
    }
    await page.setViewportSize(prev);
  }

  await runner.scenario('준비 — 새 방·가상 136명·등급/성적(에뮬레이터 관리자 쓰기)', async () => {
    await page.goto(`${server.origin}/?emu&as=${encodeURIComponent(A)}`);
    await page.getByRole('button', { name: '이 학년 반편성 시작하기' }).click();
    await page.waitForSelector('[data-screen="sheet"][data-empty="true"]', { timeout: T });
    await page.getByRole('button', { name: '연습용 가상 명단 채우기' }).click();
    await page.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 136, null, { timeout: T });
    await synced();
    const ids = [...(await serverStudents()).keys()].sort();
    const rnd = prng(5151);
    for (const id of ids) { const u = rnd(); await adminSetGradeScore(id, u < 0.2 ? -3 : u < 0.4 ? 3 : Math.floor(rnd() * 5) - 2, Math.round((200 + rnd() * 700) * 10) / 10); }
    await page.waitForFunction(() => /136\/136명/.test(document.querySelector('[data-testid="input-progress"]')?.textContent ?? ''), null, { timeout: T });
    statics = await serverStudents();
    check(statics.size === 136 && [...statics.values()].every((s) => s.baseClass >= 1 && s.baseClass <= 5), '136명·기초 1~5반', statics.size);
    await gotoTab('plan');
    check(await page.locator('[data-testid="repair-criteria"]').count() === 1 && await page.locator('[data-testid="balance-emphasis"]').count() === 0 && await page.locator('[data-testid="resize-level"]').count() === 0,
      '같은 학급 수(5): 보정 기준만, 균형 상자·옮기는 정도 없음');
    await capture('a');
  });

  await runner.scenario('학급 수 7 → 기본 "절충", 안내 띠는 글만, 균형 상자', async () => {
    await page.fill('#plan-class-count', '7');
    await page.press('#plan-class-count', 'Enter');
    await page.waitForSelector('[data-testid="resize-level"]', { timeout: T });
    check(JSON.stringify(await pressed('resize-level')) === '["절충"]', '기본 단계 = 절충', await pressed('resize-level'));
    const em = await emphPressed();
    check(em.length === 3 && em.every(([, v]) => v === '보통'), '균형 선택 기본 모두 보통(성적·지도 부담·이전 반별 학생 분산)', em);
    check(/모두 보통/.test(await page.locator('[data-testid="balance-emphasis"] summary').innerText()), '요약 줄 "모두 보통"');
    check(await page.locator('[data-testid="repair-criteria"]').count() === 0, '재편성에서는 보정 기준 상자 없음');
    const notice = await page.locator('[data-testid="resize-notice"]').innerText();
    check(/5개 반.*7개/.test(notice) && /19~20명/.test(notice) && /적어도 38명/.test(notice), '안내 띠 문장', notice);
    await capture('b');
  });

  for (const lv of ['compromise', 'minimum', 'balance']) {
    await runner.scenario(`재편성 "${LABEL[lv]}" → 미리 보기 숫자 = 반영 뒤 화면 표에서 다시 센 값 → 되돌리기`, async () => {
      if ((await pressed('resize-level'))[0] !== LABEL[lv]) {
        await page.locator('[data-testid="resize-level"]').getByRole('button', { name: LABEL[lv] }).click();
      }
      check(await page.locator('[data-testid="auto-preview"]').count() === 0, '단계를 고른 직후 미리 보기 없음');
      if (lv === 'balance') {
        await page.evaluate(() => {
          window.__lock = null;
          const mo = new MutationObserver(() => {
            if (!window.__lock && document.querySelector('[data-testid="auto-progress"]')) {
              const panel = document.querySelector('[data-testid="owner-panel"]');
              window.__lock = { segEnabled: [...panel.querySelectorAll('.plan-settings .seg-btn, [data-testid="balance-emphasis"] .seg-btn')].filter((b) => !b.disabled).map((b) => b.textContent.trim()), count: document.querySelector('#plan-class-count').disabled };
              mo.disconnect();
            }
          });
          mo.observe(document.body, { subtree: true, childList: true });
        });
      }
      const t0 = Date.now();
      await run();
      const ms = Date.now() - t0;
      const p = await readPreview();
      if (lv === 'compromise') await capture('d');
      const hist = await page.locator('[data-testid="resize-history"]').innerText().catch(() => '');
      if (lv === 'balance') { const lock = await page.evaluate(() => window.__lock); check(lock && lock.segEnabled.length === 0 && lock.count === true, '계산 중 모든 고르기·학급 수 잠김', lock); }
      await applyPreview();
      const rows = await readRows();
      const rc = recount(rows, 7);
      const want = [`${rc.ranges.size}명`, `${rc.ranges.M}명`, `${rc.ranges.F}명`, `${rc.ranges.neg}점`, `${rc.ranges.pos}점`, `${rc.ranges.total}점`, `${rc.ranges.mean.toFixed(2)}점`, `${rc.ranges.mixing}명`];
      check(JSON.stringify(p.cells) === JSON.stringify(want), '반별 차이 표 8칸 = 다시 센 값', { shown: p.cells, recount: want, head: p.head });
      check(p.base === rc.baseMoved, '"기초 배정에서 N명 변경" = 다시 센 값', [p.base, rc.baseMoved]);
      check(rc.per.every((x) => x.size >= 19 && x.size <= 20) && (await summary()).hard === 0, '반영 뒤 7개 반 19~20명·문제 0', rc.per.map((x) => x.size));
      check(new RegExp(`${LABEL[lv]} ${p.base}명`).test(hist), '돌려 본 결과 줄에 이 단계 이동 수', hist);
      st.levels[lv] = { moved: p.base, ms, faint: p.faint, ranges: p.cells, hist };
      await undo();
    });
  }
  await runner.scenario('세 단계 이동 수 순서·돌려 본 결과 줄', async () => {
    const m = ['minimum', 'compromise', 'balance'].map((l) => st.levels[l]?.moved);
    check(m.every(Number.isFinite) && m[0] <= m[1] && m[1] <= m[2] && m[0] < m[2], '가장 적게 ≤ 절충 ≤ 균형 먼저(그리고 차이 있음)', m);
    const hist = await page.locator('[data-testid="resize-history"]').innerText();
    check(hist.includes(`가장 적게 옮기기 ${m[0]}명`) && hist.includes(`절충 ${m[1]}명`) && hist.includes(`균형 먼저 ${m[2]}명`), '돌려 본 결과 줄에 세 단계', hist);
  });

  await runner.scenario('균형 선택 바꾸기 → 미리 보기·돌려 본 결과 사라짐, 다시 돌릴 수 있음, 키보드·초점', async () => {
    await page.locator('[data-testid="resize-level"]').getByRole('button', { name: '절충' }).click();
    await run();
    check(await page.locator('[data-testid="auto-preview"]').count() === 1, '미리 보기 있음(바꾸기 전)');
    await page.locator('[data-testid="balance-emphasis"] summary').click();
    const box = page.locator('[data-testid="balance-emphasis"]');
    await box.getByRole('group', { name: '성적' }).getByRole('button', { name: '강하게' }).click();
    check(await page.locator('[data-testid="auto-preview"]').count() === 0, '성적 강하게로 바꾸면 미리 보기 사라짐');
    check(await page.locator('[data-testid="resize-history"]').count() === 0, '균형 선택을 바꾸면 돌려 본 결과 줄도 지움(구현 선택)');
    check(/성적 강하게/.test(await box.locator('summary').innerText()), '요약 줄 "성적 강하게"', await box.locator('summary').innerText());
    await capture('c');
    // 키보드: 학급 수 칸에서 Tab 으로 차례로 이동하며 닿는 고르기
    await page.focus('#plan-class-count');
    const reached = new Set(); const outlines = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const a = document.activeElement; const g = a?.closest('[role="group"]');
        const cs = a ? getComputedStyle(a) : null;
        return { group: g ? document.getElementById(g.getAttribute('aria-labelledby'))?.textContent.trim() : null, testid: a?.dataset?.testid, fv: a?.matches(':focus-visible'), outline: cs ? `${cs.outlineStyle} ${cs.outlineWidth}` : '', shadow: cs?.boxShadow };
      });
      if (info.group) { reached.add(info.group); outlines.push(`${info.group}:${info.fv}:${info.outline}`); }
      if (info.testid === 'auto-run') break;
    }
    const need = ['편성 방식', '성적 종류', '옮기는 정도', '성적', '지도 부담', '이전 반별 학생 분산'];
    check(need.every((n) => reached.has(n)), 'Tab 으로 모든 고르기에 닿음', [...reached]);
    check(outlines.every((o) => /:true:/.test(o) && !/none 0px/.test(o)), '초점 표시(focus-visible 외곽선)', outlines.slice(0, 6));
    // 방향키로 값 바꾸기
    const g = box.getByRole('group', { name: '지도 부담' });
    await g.getByRole('button', { name: '보통' }).focus();
    await page.keyboard.press('ArrowRight');
    check((await g.locator('button[aria-pressed="true"]').innerText()) === '강하게', '방향키 → 지도 부담 강하게');
    await page.keyboard.press('ArrowLeft');
    await run();
    check(await page.locator('[data-testid="auto-preview"]').count() === 1 || await page.locator('[data-testid="auto-diagnosis"]').count() === 1, '바꾼 뒤 다시 돌릴 수 있음');
    st.afterEmph = await page.locator('[data-testid="owner-panel"]').innerText().then((t) => t.match(/기초 배정에서 \d+명 변경|절충 기준을[^\n]*/)?.[0]);
  });

  await runner.scenario('새로 고침 → 모두 보통·절충(저장 안 됨)', async () => {
    await page.reload();
    const step = async (name, fn) => { try { await fn(); } catch (e) { await page.screenshot({ path: path.join(OUT, 'reload-fail.png') }); throw new Error(`${name}: ${String(e.message).slice(0, 120)} | url=${page.url()} | body=${(await page.locator('body').innerText()).slice(0, 300).replace(/\s+/g, ' ')}`); } };
    await step('sheet', () => page.waitForSelector('#tab-plan', { timeout: T }));
    await step('tab', () => gotoTab('plan'));
    await step('resize-level', () => page.waitForSelector('[data-testid="resize-level"]', { timeout: T }));
    const em = await emphPressed();
    check(JSON.stringify(await pressed('resize-level')) === '["절충"]' && em.every(([, v]) => v === '보통') && /모두 보통/.test(await page.locator('[data-testid="balance-emphasis"] summary').innerText()), '새로 고침 뒤 절충·모두 보통', em);
    check(await page.locator('[data-testid="resize-history"]').count() === 0, '돌려 본 결과 줄도 사라짐');
  });

  await runner.scenario('절충 반영 → 반별 현황 7행·점수 3열 = 다시 센 값 → 편집 즉시 갱신', async () => {
    await run();
    await applyPreview();
    const statsMatch = async (label) => {
      const rows = await readRows();
      const rc = recount(rows, 7);
      const stats = await readStats(page);
      const head = await page.$$eval('.plan-stats thead th', (ths) => ths.map((th) => th.textContent.trim()));
      const at = (s, h) => s.texts[head.indexOf(h)];
      const bad = stats.filter((s) => { const w = rc.per[s.c - 1]; return s.size !== w.size || at(s, '음의 합계') !== signed(w.neg) || at(s, '양의 합계') !== signed(w.pos) || at(s, '총합 점수') !== signed(w.total) || s.dtotal !== w.total; });
      check(stats.length === 7 && bad.length === 0, label, bad.slice(0, 2));
      return { rows, stats };
    };
    const { rows, stats } = await statsMatch('7행·점수 3열 일치(반영 직후)');
    check(stats.every((s) => s.size >= 19 && s.size <= 20), '7행 19~20명', stats.map((s) => s.size));
    await capture('e');
    const a = rows.find((r) => r.grade === -3);
    await gotoTab('input');
    await page.locator(`[data-cell="${a.id}:grade"]`).selectOption('3');
    await gotoTab('plan');
    await page.waitForFunction(([c, t]) => Number(document.querySelector(`.plan-stats tr[data-class-no="${c}"]`)?.dataset.total) === t, [a.newClass, recount(rows, 7).per[a.newClass - 1].total + 6], { timeout: 5000 });
    await statsMatch('등급 -3→+3 뒤 즉시 일치');
    const rows2 = await readRows();
    const b = rows2.find((r) => r.newClass !== a.newClass);
    await page.locator(`[data-cell="${a.id}:newClass"]`).selectOption(String(b.newClass)); await synced();
    await statsMatch('이동 뒤 일치');
    await page.locator(`[data-cell="${b.id}:newClass"]`).selectOption(String(a.newClass)); await synced();
    await statsMatch('맞교환 뒤 일치');
  });

  await runner.scenario('전체 자동 방식: 균형 상자만(옮기는 정도·보정 기준 없음)', async () => {
    await page.locator('.plan-settings').first().getByRole('button', { name: '전체 자동 편성' }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="auto-run"]')?.textContent.trim() === '자동 편성', null, { timeout: T });
    check(await page.locator('[data-testid="balance-emphasis"]').count() === 1 && await page.locator('[data-testid="resize-level"]').count() === 0 && await page.locator('[data-testid="repair-criteria"]').count() === 0, '균형 상자만 보임');
    await page.locator('[data-testid="balance-emphasis"] summary').click();
    await capture('f');
    const t0 = Date.now();
    await run();
    st.fullMs = Date.now() - t0;
    check(st.fullMs < 10000 && await page.locator('[data-testid="auto-preview"]').count() === 1, '전체 자동 미리 보기 10초 안', st.fullMs);
    await page.locator('[data-testid="auto-preview"]').getByRole('button', { name: '취소' }).click();
    await page.locator('.plan-settings').first().getByRole('button', { name: '기초 배정안 보정(추천)' }).click();
  });

  await runner.scenario('학급 수 5(기초와 같음): 보정 기준만', async () => {
    await page.fill('#plan-class-count', '5');
    await page.press('#plan-class-count', 'Enter');
    await page.waitForSelector('[data-testid="repair-criteria"]', { timeout: T });
    check(await page.locator('[data-testid="balance-emphasis"]').count() === 0 && await page.locator('[data-testid="resize-level"]').count() === 0, '균형 상자·옮기는 정도 없음');
  });

  await runner.scenario('성적 강하게 + 절충, 폭 안에 해가 없는 성적(6명만 1000점) → 막힘 안내여야 함', async () => {
    const ids = [...statics.keys()].sort();
    for (let i = 0; i < ids.length; i++) await adminSetGradeScore(ids[i], statics.get(ids[i]).grade, i < 6 ? 1000 : 300 + (i % 40));
    statics = await serverStudents();
    await synced();
    await page.fill('#plan-class-count', '7');
    await page.press('#plan-class-count', 'Enter');
    await page.waitForSelector('[data-testid="resize-level"]', { timeout: T });
    await page.locator('[data-testid="balance-emphasis"] summary').click();
    await page.locator('[data-testid="balance-emphasis"]').getByRole('group', { name: '성적' }).getByRole('button', { name: '강하게' }).click();
    const t0 = Date.now();
    await page.click('[data-testid="auto-run"]');
    await page.waitForFunction(() => !document.querySelector('[data-testid="auto-progress"]') && (document.querySelector('[data-testid="auto-preview"]') || [...document.querySelectorAll('[data-testid="owner-panel"] .banner')].some((b) => /절충 기준|오류|찾지 못했|불가능/.test(b.textContent))), null, { timeout: 90000 });
    const ms = Date.now() - t0;
    const txt = await page.locator('[data-testid="owner-panel"]').innerText();
    const shown = txt.match(/[^\n]*(절충 기준을 모두|오류가 났습니다|찾지 못했습니다)[^\n]*/)?.[0];
    st.acadStrong = { ms, shown, diag: txt.match(/[^\n]*맞추기 어려운 지표[^\n]*/)?.[0] };
    await page.screenshot({ path: path.join(OUT, 'g-acad-strong-1366.png') });
    check(/절충 기준을 모두 지킬 수 없습니다/.test(txt) && /보통/.test(txt), '막힘 안내(BLOCKED) + "보통으로 낮추거나" 안내', st.acadStrong);
  });

  // 배치 판정
  const L = st.layout;
  check(L.every((x) => !x.bannerHasControl), '08 ③ 안내 띠 안에 고르기·단추 없음(모든 상태·폭)', L.filter((x) => x.bannerHasControl).map((x) => `${x.state}@${x.w}`));
  check(L.every((x) => x.overflow <= 0), '쪽 가로 넘침 0', L.filter((x) => x.overflow > 0).map((x) => `${x.state}@${x.w}:${x.overflow}`));
  const fold = L.flatMap((x) => x.folded.map((h) => `${x.state}@${x.w}:${h}`));
  check(L.every((x) => x.folded.every((h) => h >= 44 && h <= 56)), '접힌 상자 높이 44~56px', fold);
  const ragged = L.flatMap((x) => x.fills.filter((f) => !(f.oneRow || f.oneCol) || f.clipped.length || (x.w <= 560 && f.oneRow && f.wSpread > 1)).map((f) => `${x.state}@${x.w}:${f.label}:${JSON.stringify(f)}`));
  check(ragged.length === 0, '세 칸·네 칸 고르기가 들쭉날쭉 접히지 않음·글자 안 잘림', ragged);
  check(L.every((x) => x.tables.every((t) => t.right <= x.vw + 1)), '표는 표 안에서만 가로로 밀림', L.map((x) => `${x.state}@${x.w}:${JSON.stringify(x.tables)}`).slice(0, 3));
  const ext = rec.external.filter((u) => !u.startsWith(EMU_AUTH) && !u.startsWith(EMU_FS));
  check(ext.length === 0 && rec.pageErrors.length === 0, '바깥 요청·페이지 오류 없음', { external: ext.slice(0, 3), pageErrors: rec.pageErrors.slice(0, 3) });
  console.log(JSON.stringify({ levels: st.levels, fullMs: st.fullMs, afterEmph: st.afterEmph, acadStrong: st.acadStrong, consoleErrors: rec.consoleErrors.slice(0, 5) }));
  for (const x of L) console.log(JSON.stringify({ s: x.state, w: x.w, folded: x.folded, overflow: x.overflow, fills: x.fills.map((f) => `${f.label}:${f.oneRow ? 'row' : f.oneCol ? 'col' : 'RAGGED'}:h${Math.round(f.h)}:spread${f.wSpread}:${f.clipped.join('|')}`), twoColRows: x.twoColRows }));
  const fail = runner.results.filter((r) => !r.ok);
  console.log(`묶음 ${runner.results.length}개 중 통과 ${runner.results.length - fail.length}, 실패 ${fail.length}`);
  await browser.close(); server.close?.();
  process.exit(fail.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
