// opus_classcount_browser.mjs — 독립 검증용 브라우저 시험(Opus). 가상 136명, Firebase 에뮬레이터만(?emu).
// 실행(app\): npx.cmd -y firebase-tools@15.40.0 emulators:exec --project demo-class-assignment --only auth,firestore "node test/review/opus_classcount_browser.mjs"
// 스크린샷은 저장소 밖(%TEMP%\opus_classcount_out)에 저장한다(app\test\review\out 이 .gitignore 에 없으므로).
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
const OUT = path.join(os.tmpdir(), 'opus_classcount_out');
const DOCS = `${EMU_FS}/v1/projects/${PROJECT}/databases/(default)/documents`;

async function reset() {
  await fetch(`${EMU_FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`${EMU_AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
}
async function serverIds() {
  const out = []; let token = '';
  do {
    const r = await fetch(`${DOCS}/rooms/main/students?pageSize=300${token ? `&pageToken=${token}` : ''}`, { headers: { Authorization: 'Bearer owner' } });
    const j = await r.json();
    for (const d of j.documents ?? []) out.push(d.name.split('/').pop());
    token = j.nextPageToken ?? '';
  } while (token);
  return out.sort();
}
async function adminSetGradeScore(id, grade, score) {
  const q = 'updateMask.fieldPaths=grade&updateMask.fieldPaths=score';
  const r = await fetch(`${DOCS}/rooms/main/students/${id}?${q}`, {
    method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { grade: { integerValue: String(grade) }, score: { doubleValue: score } } }),
  });
  if (!r.ok) throw new Error(`PATCH ${r.status}`);
}

/** 화면에서 학생 줄을 읽는다: 등급은 입력 표, 새 반은 '새 반 보기' 탭의 새 반 칸. */
const readCol = (page, col) => page.$$eval(`[data-col="${col}"]`, (els) => els.map((el) => [el.dataset.cell.split(':')[0], el.value]));
async function readTableRaw(page, gotoTab) {
  await gotoTab('input');
  const g = new Map(await readCol(page, 'grade'));
  await gotoTab('plan');
  const nc = new Map(await readCol(page, 'newClass'));
  return [...g.keys()].map((id) => ({ id, grade: g.get(id) === '' ? null : Number(g.get(id)), newClass: (nc.get(id) ?? '') === '' ? null : Number(nc.get(id)) }));
}
/** 화면의 반별 현황 표. */
const readStats = (page) => page.$$eval('.plan-stats tbody tr[data-class-no]', (trs) => trs.map((tr) => {
  const cells = [...tr.cells];
  const last3 = cells.slice(-4); // 성적 평균 열이 있으면 마지막은 평균
  return { c: Number(tr.dataset.classNo), size: Number(tr.dataset.size), dneg: Number(tr.dataset.neg), dpos: Number(tr.dataset.pos), dtotal: Number(tr.dataset.total), texts: cells.map((td) => td.textContent.trim()), last4: last3.map((td) => td.textContent.trim()) };
}));
function countFrom(rows, k) {
  return Array.from({ length: k }, (_, i) => {
    const g = rows.filter((r) => r.newClass === i + 1).map((r) => r.grade).filter((x) => x != null);
    const neg = g.filter((x) => x < 0).reduce((a, b) => a + b, 0), pos = g.filter((x) => x > 0).reduce((a, b) => a + b, 0);
    return { c: i + 1, size: rows.filter((r) => r.newClass === i + 1).length, neg, pos, total: neg + pos };
  });
}
const signed = (n) => (n > 0 ? `+${n}` : String(n));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  await reset();
  const server = await serveDist(undefined, { extraConnectSrc: [EMU_AUTH, EMU_FS] });
  const { browser, kind, version } = await launchBrowser();
  console.log(`브라우저 ${kind} ${version} · ${server.origin}`);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const rec = recordContext(ctx, server.origin);
  const page = await ctx.newPage();
  const runner = createRunner();
  const { check } = runner;
  const st = {};
  const gotoTab = async (tab) => { await page.click(`#tab-${tab}`); await page.waitForSelector(`[data-tab="${tab}"]`, { timeout: T }); };
  const summary = () => page.$eval('[data-testid="plan-summary"]', (el) => ({ hard: Number(el.dataset.hard), assigned: Number(el.dataset.assigned) }));
  const synced = () => page.waitForSelector('[data-save-state="synced"]', { timeout: T });
  const readTable = () => readTableRaw(page, gotoTab);
  const statsMatchTable = async (label) => {
    const rows = await readTable();
    const stats = await readStats(page);
    const want = countFrom(rows, stats.length);
    const bad = [];
    for (const w of want) {
      const s = stats.find((x) => x.c === w.c);
      const shown = s.texts; // 마지막 3~4칸 중 음·양·총합 위치를 머리글로 찾는다
      const head = await page.$$eval('.plan-stats thead th', (ths) => ths.map((th) => th.textContent.trim()));
      const at = (h) => shown[head.indexOf(h)];
      if (s.size !== w.size || at('음의 합계') !== signed(w.neg) || at('양의 합계') !== signed(w.pos) || at('총합 점수') !== signed(w.total)
        || s.dneg !== w.neg || s.dpos !== w.pos || s.dtotal !== w.total) bad.push({ c: w.c, table: w, shown: [at('음의 합계'), at('양의 합계'), at('총합 점수'), s.size] });
    }
    check(bad.length === 0, label, bad.length ? bad : `${stats.length}개 반 일치`);
    return { rows, stats };
  };

  await runner.scenario('준비 — 새 방·가상 명단 136명·등급/성적(관리자 쓰기, 에뮬레이터)', async () => {
    await page.goto(`${server.origin}/?emu&as=${encodeURIComponent(A)}`);
    await page.getByRole('button', { name: '이 학년 반편성 시작하기' }).click();
    await page.waitForSelector('[data-screen="sheet"][data-empty="true"]', { timeout: T });
    await page.getByRole('button', { name: '연습용 가상 명단 채우기' }).click();
    await page.waitForFunction(() => document.querySelectorAll('tbody tr[data-id]').length === 136, null, { timeout: T });
    await synced();
    const ids = await serverIds();
    const rnd = prng(4242);
    for (const id of ids) await adminSetGradeScore(id, Math.floor(rnd() * 7) - 3, Math.round((300 + rnd() * 600) * 10) / 10);
    await page.waitForFunction(() => /136\/136명/.test(document.querySelector('[data-testid="input-progress"]')?.textContent ?? ''), null, { timeout: T });
    if (await page.locator('[data-testid="unseen-only"]').count()) await page.uncheck('[data-testid="unseen-only"]').catch(() => {});
    check((await readTable()).filter((r) => r.grade != null).length === 136, '화면 표 136명 모두 등급 있음');
  });

  await runner.scenario('학급 수 7 → 안내 띠·꼭 고칠 문제, "문제 없음" 없음', async () => {
    await gotoTab('plan');
    await page.fill('#plan-class-count', '7');
    await page.press('#plan-class-count', 'Enter');
    await page.waitForFunction(() => document.querySelectorAll('.plan-stats tbody tr').length === 7, null, { timeout: T });
    const notice = await page.locator('[data-testid="resize-notice"]').innerText();
    check(/5개 반.*7개/.test(notice) && notice.includes('19~20명') && notice.includes('38명'), '안내 띠(5개→7개, 19~20명, 적어도 38명)', notice);
    check(await page.locator('[data-testid="auto-run"]').innerText() === '학급 수 변경 재편성', '단추 글자 "학급 수 변경 재편성"');
    const s = await summary();
    const probs = await page.locator('[data-testid="plan-problems"]').innerText();
    check(s.hard > 0 && (await page.locator('[data-testid="plan-ok"]').count()) === 0 && !(await page.content()).includes('꼭 고칠 문제가 없습니다'), '꼭 고칠 문제 > 0, "꼭 고칠 문제가 없습니다" 없음', s);
    check(probs.includes('새 6반에 배정된 학생이 없습니다') && probs.includes('새 7반에 배정된 학생이 없습니다'), '빈 6·7반이 문제 목록에', probs.split('\n').slice(0, 4).join(' / '));
    check(!/[+-]?[0-3]\s*등급|성적\s*\d/.test(probs), '문제 문장에 등급·성적 값 없음');
    await page.screenshot({ path: path.join(OUT, '1_before_resize_7.png'), fullPage: false });
  });

  await runner.scenario('재편성 → 미리 보기 → 반영 → 되돌리기 → 다시 반영', async () => {
    await page.click('[data-testid="auto-run"]');
    await page.waitForSelector('[data-testid="auto-preview"]', { timeout: 90000 });
    const moved = Number(await page.getAttribute('[data-testid="auto-preview"]', 'data-moved'));
    const ptxt = await page.locator('[data-testid="auto-preview"]').innerText();
    check(moved >= 38 && moved <= 136, '미리 보기 변경 인원(정원상 최소 38 이상)', moved);
    check(!(await page.locator('[data-testid="auto-minimal"]').count()), '재편성에 "가장 적게 옮김" 주장 없음');
    st.previewText = ptxt.split('\n').slice(0, 4).join(' / ');
    await page.click('[data-testid="auto-apply"]');
    await page.locator('.modal').getByRole('button', { name: '표에 반영' }).click();
    await page.waitForSelector('[data-testid="auto-preview"]', { state: 'detached', timeout: T });
    await synced();
    const sizes = (await readStats(page)).map((x) => x.size);
    const s = await summary();
    check(sizes.length === 7 && sizes.every((n) => n >= 19 && n <= 20) && s.hard === 0 && s.assigned === 136, '7행 모두 19~20명, 꼭 고칠 문제 0', sizes);
    check(await page.locator('[data-testid="plan-ok"]').count() === 1, '이제 "꼭 고칠 문제가 없습니다"');
    const base = await page.locator('[data-testid="plan-summary"]').innerText();
    check(/기초 배정에서 \d+명 변경/.test(base), '기초 대비 변경 표시', base.replace(/\n/g, ' '));
    // 되돌리기
    await page.locator('.undo-toast').getByRole('button', { name: '되돌리기' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('.plan-stats tbody tr[data-class-no]')].some((tr) => tr.dataset.size === '0'), null, { timeout: T });
    await synced();
    const back = (await readStats(page)).map((x) => x.size);
    check(back[5] === 0 && back[6] === 0 && (await summary()).hard > 0, '되돌리기 → 6·7반 0명, 다시 문제 있음', back);
    // 다시 재편성(같은 결과인지)
    await page.click('[data-testid="auto-run"]');
    await page.waitForSelector('[data-testid="auto-preview"]', { timeout: 90000 });
    const moved2 = Number(await page.getAttribute('[data-testid="auto-preview"]', 'data-moved'));
    check(moved2 === moved, '같은 입력 다시 실행 → 같은 변경 인원', [moved, moved2]);
    await page.click('[data-testid="auto-apply"]');
    await page.locator('.modal').getByRole('button', { name: '표에 반영' }).click();
    await page.waitForSelector('[data-testid="auto-preview"]', { state: 'detached', timeout: T });
    await synced();
    // 반영 뒤 다시 눌렀을 때 변경 없음
    await page.click('[data-testid="auto-run"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="auto-preview"]') || /바뀌는 학생이 없습니다|이미/.test(document.querySelector('[data-testid="owner-panel"]')?.innerText ?? ''), null, { timeout: 90000 });
    const again = await page.locator('[data-testid="owner-panel"]').innerText();
    const moved3 = await page.getAttribute('[data-testid="auto-preview"]', 'data-moved').catch(() => null);
    check(moved3 === null || Number(moved3) === 0, '반영 뒤 다시 재편성 → 추가 변경 없음', moved3 ?? again.match(/[^\n]*바뀌는[^\n]*/)?.[0]);
    st.rerunText = again.match(/[^\n]*(바뀌는|옮겨)[^\n]*/g)?.slice(0, 3).join(' / ');
    if (await page.locator('[data-testid="auto-preview"]').count()) await page.keyboard.press('Escape').catch(() => {});
    await page.screenshot({ path: path.join(OUT, '2_after_resize_7.png'), fullPage: true });
  });

  await runner.scenario('반별 점수 3열 = 화면 학생 표에서 다시 센 값, 색·굵기', async () => {
    await statsMatchTable('음·양·총합(글자·data-*)이 입력 표의 새 반·등급과 일치');
    await colorCheck('총합 굵게(≥600), 음수 --err-fg·양수 --ok-fg·0 기본색');
  });
  async function colorCheck(label) {
    const style = await page.$$eval('.plan-stats tbody tr[data-class-no]', (trs) => {
      const head = [...document.querySelectorAll('.plan-stats thead th')].map((th) => th.textContent.trim());
      const iT = head.indexOf('총합 점수'), iN = head.indexOf('음의 합계'), iP = head.indexOf('양의 합계');
      const probe = (v) => { const d = document.createElement('span'); d.style.color = `var(${v})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
      const err = probe('--err-fg'), ok = probe('--ok-fg'), base = getComputedStyle(document.querySelector('.plan-stats td')).color;
      return { err, ok, base, rows: trs.map((tr) => {
        const td = tr.cells[iT]; const strong = td.querySelector('strong');
        return { total: Number(tr.dataset.total), color: getComputedStyle(td).color, weight: strong ? getComputedStyle(strong).fontWeight : getComputedStyle(td).fontWeight,
          negColor: getComputedStyle(tr.cells[iN]).color, posColor: getComputedStyle(tr.cells[iP]).color, neg: Number(tr.dataset.neg), pos: Number(tr.dataset.pos) };
      }) };
    });
    const bad = style.rows.filter((r) => Number(r.weight) < 600
      || (r.total < 0 && r.color !== style.err) || (r.total > 0 && r.color !== style.ok) || (r.total === 0 && (r.color === style.err || r.color === style.ok))
      || (r.neg < 0 && r.negColor !== style.err) || (r.pos > 0 && r.posColor !== style.ok));
    check(bad.length === 0, label, { err: style.err, ok: style.ok, signs: style.rows.map((r) => Math.sign(r.total)), bad });
    (st.signs ??= []).push(style.rows.map((r) => Math.sign(r.total)).join(''));
    st.colors = { err: style.err, ok: style.ok, sample: style.rows.map((r) => r.color + '/' + r.weight).slice(0, 3) };
  }

  await runner.scenario('입력 표에서 등급 수정·이동·맞교환 → 즉시 갱신', async () => {
    const rows = await readTable();
    const a = rows.find((r) => r.grade === -3) ?? rows[0];
    const before = countFrom(rows, 7);
    await gotoTab('input');
    await page.locator(`[data-cell="${a.id}:grade"]`).selectOption('3');
    await gotoTab('plan');
    await page.waitForFunction(([c, t]) => Number(document.querySelector(`.plan-stats tr[data-class-no="${c}"]`)?.dataset.total) === t, [a.newClass, before[a.newClass - 1].total + 6], { timeout: 5000 });
    check(true, `등급 -3→+3: 새 ${a.newClass}반 총합 ${before[a.newClass - 1].total}→${before[a.newClass - 1].total + 6} 즉시`);
    await statsMatchTable('등급 수정 뒤 표와 일치');
    const rows2 = await readTable();
    const b = rows2.find((r) => r.newClass !== a.newClass && r.grade !== 3);
    const from = a.newClass, to = b.newClass;
    await page.locator(`[data-cell="${a.id}:newClass"]`).selectOption(String(to));
    await synced();
    await statsMatchTable(`학생 이동 ${from}→${to}반 뒤 두 반 점수·인원 일치`);
    await page.locator(`[data-cell="${b.id}:newClass"]`).selectOption(String(from));
    await synced();
    const { stats } = await statsMatchTable('맞교환 완료 뒤 두 반 점수·인원 일치');
    check(stats.every((x) => x.size >= 19 && x.size <= 20), '맞교환 뒤 인원 19~20 유지', stats.map((x) => x.size));
    const rows3 = await readTable();
    const c = rows3.find((r) => r.grade === 3 && r.newClass !== to && r.id !== a.id);
    await gotoTab('input');
    await page.locator(`[data-cell="${c.id}:grade"]`).selectOption('-3');
    await synced();
    await gotoTab('plan');
    await statsMatchTable(`+3→-3 등급 수정 뒤(새 ${c.newClass}반) 일치`);
    await colorCheck('편집 뒤 색·굵기(음수 총합 포함)');
  });

  await runner.scenario('390px 화면에서 반별 현황 표', async () => {
    await gotoTab('plan');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const m = await page.$eval('.plan-stats', (el) => {
      const wrap = el.parentElement; const r = wrap.getBoundingClientRect();
      return { wrapRight: r.right, inner: innerWidth, docScroll: document.documentElement.scrollWidth, wrapScroll: wrap.scrollWidth, wrapClient: wrap.clientWidth, ox: getComputedStyle(wrap).overflowX,
        headWrap: [...el.querySelectorAll('thead th')].some((th) => th.getBoundingClientRect().height > 40) };
    });
    check(m.wrapRight <= m.inner + 1 && m.docScroll <= m.inner + 1 && (m.wrapScroll <= m.wrapClient || ['auto', 'scroll'].includes(m.ox)), '표가 화면 밖으로 밀지 않고 표 안에서만 가로 스크롤', m);
    await page.locator('.plan-stats').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, '3_mobile_390.png'), fullPage: false });
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await runner.scenario('학급 수 5 → 보정 → 27~28명', async () => {
    await gotoTab('plan');
    await page.fill('#plan-class-count', '5');
    await page.press('#plan-class-count', 'Enter');
    await page.waitForFunction(() => document.querySelectorAll('.plan-stats tbody tr').length === 5, null, { timeout: T });
    const label = await page.locator('[data-testid="auto-run"]').innerText();
    const s = await summary();
    check(s.hard > 0 && !(await page.locator('[data-testid="plan-ok"]').count()), '6·7반 학생이 범위 밖 → 꼭 고칠 문제', { label, ...s });
    await page.click('[data-testid="auto-run"]');
    await page.waitForSelector('[data-testid="auto-preview"]', { timeout: 90000 });
    await page.click('[data-testid="auto-apply"]');
    await page.locator('.modal').getByRole('button', { name: '표에 반영' }).click();
    await page.waitForSelector('[data-testid="auto-preview"]', { state: 'detached', timeout: T });
    await synced();
    const sizes = (await readStats(page)).map((x) => x.size);
    check(sizes.length === 5 && sizes.every((n) => n >= 27 && n <= 28) && (await summary()).hard === 0, '5개 반 27~28명, 문제 0', { label, sizes });
    await statsMatchTable('5개 반 점수 일치');
  });

  const ext = rec.external.filter((u) => !u.startsWith(EMU_AUTH) && !u.startsWith(EMU_FS));
  check(ext.length === 0 && rec.pageErrors.length === 0, '바깥 요청·페이지 오류 없음', { external: ext.slice(0, 3), emulatorOnly: rec.external.length, pageErrors: rec.pageErrors.slice(0, 3) });
  console.log(JSON.stringify({ previewText: st.previewText, rerunText: st.rerunText, signs: st.signs, colors: st.colors, consoleErrors: rec.consoleErrors.slice(0, 5), out: OUT }));
  const fail = runner.results.filter((r) => !r.ok);
  console.log(`묶음 ${runner.results.length}개 중 통과 ${runner.results.length - fail.length}, 실패 ${fail.length}`);
  await browser.close(); server.close?.();
  process.exit(fail.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
