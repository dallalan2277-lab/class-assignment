// tutorial_repair.spec.mjs — G2A W4-T: ▶ 가이드 "기존 반편성안 보정" 트랙 실제 브라우저 E2E (화면 없이 실행)
// 실행: npm.cmd run build  →  node test/e2e/tutorial_repair.spec.mjs  (다른 빌드 폴더는 환경 변수 E2E_DIST 로 지정 — 다른 E2E 와 같다)
//  - 실제 작업(보관 확인용 합성 학생 20명, 보정 방식)을 만든 뒤 S0 [기존 반편성안 보정 연습 (추천)]으로 가이드를 시작한다.
//  - 12단계(15장면)를 처음부터 끝까지 진행한다. 실습 단계는 실제 요소를 눌러서 넘어간다([자동 보정], 🔗 학생, 다른 반 학생).
//  - 장면마다 1280×720 화면을 test/e2e/.out/tour-repair/NN.png 로 저장한다(총괄 검수용).
//  - 보정 방식 화면에서 TOUR_REPAIR_CONTRACT_IDS 가 모두 보이는지, 끝낸 뒤 실제 작업이 그대로 돌아오는지,
//    외부 요청 0건·콘솔 오류 0건·미처리 예외 0건인지 확인한다.
// 자료는 모두 합성(가상학생NNN, 보관확인학생NN). 기존 helpers.mjs 를 import 만 한다.
import fs from 'node:fs';
import path from 'node:path';
import { serveDist, launchBrowser, recordContext, createRunner, sleep, APP_ROOT } from './helpers.mjs';
import { TOUR_REPAIR_CONTRACT_IDS, COACH_RIBBON_TEXT, COACH_TRACKS } from '../../src/ui/tutorial/tourSteps.mjs';
import { flattenTrack } from '../../src/ui/tutorial/tourLogic.mjs';

const OUT = path.join(APP_ROOT, 'test', 'e2e', '.out');
const SHOTS = path.join(OUT, 'tour-repair');
const DIST = process.env.E2E_DIST ? path.resolve(process.env.E2E_DIST) : path.join(APP_ROOT, 'dist');
const VIEW = { width: 1280, height: 720 };
const REAL_PREFIX = '보관확인학생';
const NO_WELCOME = () => { try { sessionStorage.setItem('ca_seen_welcome', '1'); } catch { /* about:blank */ } };

let page = null;
const r = createRunner({
  onFail: async (name, n) => {
    if (!page) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, `fail-${n}.png`) }).catch(() => {});
    const info = await page.evaluate(() => ({ screen: document.querySelector('.app')?.dataset.screen, coach: document.querySelector('.tcoach')?.innerText.slice(0, 500), main: document.querySelector('main')?.innerText.slice(0, 800) })).catch(() => null);
    fs.writeFileSync(path.join(SHOTS, `fail-${n}.json`), JSON.stringify(info, null, 2));
  },
});
const { check } = r;

const screenOf = () => page.evaluate(() => document.querySelector('.app')?.dataset.screen ?? null);
const textOf = async (loc) => ((await loc.count()) ? (await loc.first().innerText()).trim() : '');
const waitScreen = (code, timeout = 20000) => page.waitForFunction((c) => document.querySelector('.app')?.dataset.screen === c, code, { timeout });
const waitTitle = (part, timeout = 15000) => page.waitForFunction((x) => document.querySelector('.tcoach-title')?.textContent.includes(x), part, { timeout });
const next = () => page.getByRole('button', { name: '다음 ▸', exact: true }).click();
let shotNo = 0;
const shots = [];
async function shot(label) {
  shotNo += 1;
  const file = `${String(shotNo).padStart(2, '0')}.png`;
  await sleep(450); // 테두리·코치 바 자리가 자리 잡을 시간
  await page.screenshot({ path: path.join(SHOTS, file) });
  const coach = await textOf(page.locator('.tcoach-title'));
  shots.push({ file, label, coach, screen: await screenOf() });
}
/** 대상 둘레에 노란 테두리가 있는가(코치가 정말로 그 요소를 짚고 있는가). */
async function ringAround(id) {
  await page.waitForFunction((sel) => {
    const ring = document.querySelector('.tring');
    const t = [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 2 && !e.closest('details:not([open])'));
    if (!ring || !t || getComputedStyle(ring).display === 'none') return false;
    const a = ring.getBoundingClientRect(); const b = t.getBoundingClientRect();
    const vis = { top: Math.max(b.top, 0), bottom: Math.min(b.bottom, innerHeight), left: Math.max(b.left, 0), right: Math.min(b.right, innerWidth) };
    const tol = 8; // 테두리는 화면 가장자리에서 4px 안쪽으로 잘린다(clampRect)
    return a.left <= vis.left + tol && a.top <= vis.top + tol && a.right >= vis.right - tol && a.bottom >= vis.bottom - tol;
  }, `[data-tour="${id}"]`, { timeout: 15000 });
  return true;
}
/** 화면에 보이는(크기가 있는) data-tour 값들. 접힌 <details> 안의 값은 open 으로 펼쳐 보고 다시 접는다(검사용, 앱 상태는 바꾸지 않음). */
const visibleTourIds = (ids) => page.evaluate((list) => {
  const out = {};
  for (const id of list) {
    const el = document.querySelector(`[data-tour="${id}"]`);
    if (!el) { out[id] = 'absent'; continue; }
    const inClosed = () => { for (let d = el.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) if (!d.open && !d.querySelector(':scope > summary')?.contains(el)) return true; return false; };
    const shown = () => { const b = el.getBoundingClientRect(); return b.width > 2 && b.height > 2 && !inClosed(); };
    if (shown()) { out[id] = 'visible'; continue; }
    const closed = [];
    for (let d = el.closest('details'); d; d = d.parentElement?.closest('details')) if (!d.open) { d.open = true; closed.push(d); }
    out[id] = closed.length && shown() ? 'visible-in-details' : 'hidden';
    for (const d of closed) d.open = false;
  }
  return out;
}, ids);

/** 보관 확인용 실제 작업: 합성 학생 20명, 기초 반 2개(붙여 넣기로 보정 방식 시작). */
function realBasePlanText() {
  const rows = ['반\t번호\t이름\t성별\t석차\t배정 반'];
  for (let i = 1; i <= 20; i++) {
    const cls = i <= 10 ? 1 : 2;
    const num = cls === 1 ? i : i - 10;
    rows.push([cls, num, `${REAL_PREFIX}${String(i).padStart(2, '0')}`, i % 2 ? '남' : '여', i, `${(i % 4 < 2) ? 1 : 2}반`].join('\t'));
  }
  return rows.join('\n');
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const f of fs.readdirSync(SHOTS)) if (/\.(png|json)$/.test(f)) fs.rmSync(path.join(SHOTS, f));
  const server = await serveDist(DIST);
  const { browser, kind, version } = await launchBrowser();
  process.stdout.write(`브라우저: ${kind} ${version} · 빌드: ${path.relative(APP_ROOT, DIST)}\n`);
  const ctx = await browser.newContext({ viewport: VIEW, acceptDownloads: false, locale: 'ko-KR' });
  await ctx.addInitScript(NO_WELCOME);
  const rec = recordContext(ctx, server.origin);
  page = await ctx.newPage();
  const beats = flattenTrack(COACH_TRACKS.repair);
  const visibility = {};
  let realBefore = null;

  await r.scenario('R0. 실제 작업(보정 방식, 합성 20명)을 만들고 S0 연습 단추 3개 확인', async () => {
    await page.goto(`${server.origin}/`);
    await waitScreen('S0');
    await page.click('[data-tour="s0-role-coordinator"]');
    await waitScreen('S1');
    check(await page.locator('[data-tour="s1-mode-repair"][aria-pressed="true"]').count() === 1, '새 작업의 기본 편성 방식은 보정(추천)');
    await page.fill('#s1-bp-paste', realBasePlanText());
    await page.getByRole('button', { name: '붙여 넣은 내용 읽기', exact: true }).click();
    await page.waitForSelector('.subblock h3:has-text("읽은 결과")');
    const start = page.getByRole('button', { name: '이 내용으로 시작', exact: true });
    if (await start.isDisabled()) throw new Error(`붙여 넣은 기초 배정안을 쓸 수 없음: ${(await textOf(page.locator('.subblock'))).slice(0, 400)}`);
    await start.click();
    await page.waitForFunction(() => /20명/.test(document.querySelector('[data-tour="s1-roster-summary"]')?.textContent || ''), null, { timeout: 15000 });
    realBefore = {
      roster: await textOf(page.locator('[data-tour="s1-roster-summary"]')),
      classTable: await textOf(page.locator('[data-tour="s1-class-settings"]')),
    };
    check(realBefore.roster.includes('20명') && realBefore.classTable.includes('1반'), '실제 작업: 보정 방식 프로젝트(학생 20명, 기초 반 2개)', realBefore.roster.slice(0, 60));
    await page.click('.brand');
    await waitScreen('S0');
    check((await textOf(page.locator('.banner--info'))).includes('하던 작업이 남아 있습니다'), 'S0: 하던 작업이 남아 있음');
    const btns = await page.evaluate(() => [...document.querySelectorAll('[data-tour^="btn-start-"]')].map((b) => ({ id: b.dataset.tour, text: b.textContent.trim(), primary: b.classList.contains('btn--primary') })));
    check(btns.map((b) => b.id).join(',') === 'btn-start-repair-tour,btn-start-coordinator-tour,btn-start-homeroom-tour', 'S0 연습 단추 3개 — 보정이 첫 번째', btns.map((b) => b.text));
    check(btns[0].text.includes('추천') && btns[0].primary && !btns[1].primary, '보정 연습 단추만 주 단추이고 "추천"은 글자로 표시', btns[0].text);
    check(btns[1].text.includes('전체 자동 반편성'), '전체 자동 연습 단추 글자에 방식이 드러남', btns[1].text);
    visibility.S0 = await visibleTourIds(['btn-start-repair-tour']);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth);
    check(overflow <= VIEW.width, '1280×720 가로 넘침 없음', overflow);
    await page.evaluate(() => document.querySelector('[data-tour="btn-start-repair-tour"]').scrollIntoView({ block: 'center' }));
    await shot('S0 연습 단추');
  });

  await r.scenario('R1. 보정 가이드 1~7단계: 시작 → 방식 카드 → 기초 배정 → 수합 → 무엇이 문제인가 → 보정 기준 → [자동 보정] 실제 클릭', async () => {
    if (!realBefore) throw new Error('R0 실패로 건너뜀');
    await page.click('[data-tour="btn-start-repair-tour"]');
    await page.waitForSelector('.tcoach-bar');
    check((await textOf(page.locator('.tribbon'))).includes(COACH_RIBBON_TEXT), '위쪽 띠: 가상 학생으로 체험 중 · 작업 보관');
    check((await textOf(page.locator('.tcoach-track'))) === COACH_TRACKS.repair.title, `코치 바 트랙 이름: ${COACH_TRACKS.repair.title}`);
    check((await textOf(page.locator('.tcoach-count'))).includes('1 / 12'), '진행: 1 / 12 단계');
    await waitTitle(beats[0].title);
    await shot('① 시작 안내');

    await next();
    await waitTitle(beats[1].title);
    await waitScreen('S1');
    await ringAround('s1-mode-chooser');
    check(await page.locator('[data-tour="s1-mode-repair"][aria-pressed="true"]').count() === 1, '가상 자료는 보정 방식(카드 "고름")');
    const leak = await page.evaluate((p) => document.body.innerText.includes(p), REAL_PREFIX);
    check(!leak, '가이드 중 화면에 실제 작업 학생 0명');
    visibility.S1 = await visibleTourIds(['s1-mode-chooser', 's1-mode-repair', 's1-mode-full', 's1-import-baseplan']);
    await shot('② 편성 방식 카드');

    await next();
    await waitTitle(beats[2].title);
    await ringAround('s1-class-settings');
    check((await textOf(page.locator('[data-tour="s1-class-settings"]'))).includes('1반'), '기초 배정안으로 만든 학급 표(1반~5반)');
    await shot('③ 기초 반편성 엑셀');

    await next();
    await waitTitle(beats[3].title);
    await waitScreen('S3');
    await ringAround('s3-collect-table');
    await shot('④ 수합 현황');

    await next();
    await waitTitle(beats[4].title);
    await ringAround('s3-base-diagnosis');
    const diag = await textOf(page.locator('[data-tour="s3-base-diagnosis"]'));
    check(diag.includes('무엇이 문제인가') && diag.includes('3건'), '진단: 꼭 고쳐야 할 문제 3건', diag.slice(0, 120));
    await shot('⑤ 무엇이 문제인가');

    await next();
    await waitTitle(beats[5].title);
    await ringAround('s3-repair-criteria');
    visibility.S3 = await visibleTourIds(['s3-base-diagnosis', 's3-repair-criteria', 's3-btn-repair']);
    await shot('⑥ 보정 기준');

    await next();
    await waitTitle(beats[6].title);
    await ringAround('s3-btn-repair');
    check(!(await page.locator('[data-tour="s3-btn-repair"]').isDisabled()), '[자동 보정] 버튼이 켜져 있음');
    await shot('⑦ [자동 보정] 누르기 전');
    await page.click('[data-tour="s3-btn-repair"]');
    await waitTitle(beats[7].title, 60000);
    await waitScreen('S4', 60000);
    check(true, '[자동 보정]을 실제로 누르자 결과 화면(S4)과 다음 단계로 자동 진행');
  });

  await r.scenario('R2. 보정 가이드 8~10단계: 요약 → 누구를 바꿨나 → 다시 검사 → 반별 전후', async () => {
    await ringAround('s4-repair-summary');
    const sum = await textOf(page.locator('[data-tour="s4-repair-summary"]'));
    const m = /전체\s*(\d+)명 중\s*(\d+)명은 기초 배정 그대로,\s*(\d+)명을 바꿨습니다/.exec(sum);
    check(m && Number(m[1]) === 136 && Number(m[2]) + Number(m[3]) === 136 && Number(m[3]) <= 10, '요약: 136명 중 유지 + 변경, 바꾼 학생 10명 이하', m?.[0]);
    check((await textOf(page.locator('.tcoach-praise'))).includes('보정안을 만들었어요'), '칭찬: 보정안을 만들었어요 ✓');
    await shot('⑧ 그대로 둔 학생과 바꾼 학생');

    await next();
    await waitTitle(beats[8].title);
    await ringAround('s4-repair-exchanges');
    await shot('⑨ 누구를 바꿨나');

    await next();
    await waitTitle(beats[9].title);
    await ringAround('s4-repair-verify');
    await shot('⑩ 바꾼 뒤 다시 검사');

    await next();
    await waitTitle(beats[10].title);
    await ringAround('s4-repair-class-table');
    visibility.S4 = await visibleTourIds(['s4-repair-summary', 's4-repair-exchanges', 's4-repair-verify', 's4-repair-class-table']);
    await shot('⑩ 반별 전후');
  });

  await r.scenario('R3. 보정 가이드 11~12단계: 🔗 학생 실제 클릭 → 다른 반 학생 클릭(미리보기·기초 대비 학생 수) → 엑셀 출력 → 마침', async () => {
    await next();
    await waitTitle(beats[11].title);
    await waitScreen('S5');
    await ringAround('s5-student-card-duet');
    const baseMarks = await page.evaluate(() => [...document.querySelectorAll('.scard-sub')].filter((e) => /기초 \S+반/.test(e.textContent)).length);
    check(baseMarks >= 1 && baseMarks <= 10, `학생 카드의 "기초 ○반" 표시 ${baseMarks}개(바뀐 학생)`);
    await shot('⑪ 직접 고치기 — 🔗 학생');
    await page.click('[data-tour="s5-student-card-duet"]');
    await waitTitle(beats[12].title, 10000);
    // 🔗 학생과 다른 새 반의, 묶음이 아닌 학생을 누른다
    const target = await page.evaluate(() => {
      const duet = document.querySelector('[data-tour="s5-student-card-duet"]');
      const mine = duet.closest('section');
      const other = [...document.querySelectorAll('button.scard')].find((b) => b.closest('section') !== mine && !b.textContent.includes('🔗') && !b.disabled);
      if (!other) return null;
      other.setAttribute('data-e2e-target', '1');
      return other.textContent.trim().slice(0, 30);
    });
    check(!!target, '다른 반 학생 카드를 찾음', target);
    await page.click('[data-e2e-target="1"]');
    await page.waitForFunction(() => /교환 가능|가능하지만|교환 불가/.test(document.querySelector('[data-tour="s5-preview-panel"]')?.textContent || ''), null, { timeout: 10000 });
    await page.waitForFunction(() => /맞아요|좋아요/.test(document.querySelector('.tcoach-praise')?.textContent || ''), null, { timeout: 5000 });
    const compare = await textOf(page.locator('.compare-line'));
    check(/기초 배정과 달라지는 학생 수\s*\d+명 → \d+명/.test(compare), '미리보기 위에 "기초 배정과 달라지는 학생 수 a명 → b명"', compare);
    check((await textOf(page.locator('.tcoach-title'))) === beats[12].title, '결과를 읽을 시간: 자동으로 넘어가지 않음(stay)');
    await shot('⑪ 미리보기와 기초 대비 학생 수');

    await next();
    await waitTitle(beats[13].title);
    await waitScreen('S9');
    await ringAround('s9-export-panel');
    const exp = await textOf(page.locator('[data-tour="s9-export-panel"]'));
    check(exp.includes('기초 배정'), 'S9 출력 안내에 기초 배정 반 열 안내', exp.slice(0, 100));
    await shot('⑫ 확정·엑셀 출력');

    await next();
    await waitTitle(beats[14].title);
    check((await page.locator('.tcoach-recap li').count()) === beats[14].recap.length, '마침: 되짚기 목록');
    check((await textOf(page.locator('.tcoach-count'))).includes('12 / 12'), '진행: 12 / 12 단계');
    await shot('🎉 마침');
  });

  await r.scenario('R4. 가이드를 마치면 실제 작업이 그대로 돌아온다', async () => {
    await page.getByRole('button', { name: '가이드 마치고 돌아가기', exact: true }).click();
    await page.waitForSelector('.tcoach-bar', { state: 'detached' });
    check(!(await page.evaluate(() => document.documentElement.classList.contains('tour-coach-active'))), '<html> 에서 tour-coach-active 제거');
    if ((await screenOf()) === 'S0') {
      check((await textOf(page.locator('.banner--info'))).includes('하던 작업이 남아 있습니다'), '돌아온 S0: 하던 작업이 남아 있음');
      await page.getByRole('button', { name: '담당자 작업으로 돌아가기', exact: true }).click();
    }
    await page.evaluate(() => [...document.querySelectorAll('nav button, .app-header button')].find((b) => /준비/.test(b.textContent))?.click());
    await waitScreen('S1');
    const after = {
      roster: await textOf(page.locator('[data-tour="s1-roster-summary"]')),
      classTable: await textOf(page.locator('[data-tour="s1-class-settings"]')),
    };
    check(after.roster === realBefore.roster && after.classTable === realBefore.classTable, '명단 요약·기초 배정 학급 표가 가이드 전과 똑같음');
    const names = await page.evaluate(() => document.body.innerText);
    check(!names.includes('가상학생'), '가상 학생 0명(체험 자료가 남지 않음)');
    await shot('가이드 종료 후 실제 작업');
  });

  await r.scenario('R5. 보정 방식 화면의 data-tour 계약(TOUR_REPAIR_CONTRACT_IDS 12개)이 모두 보임', async () => {
    const all = Object.assign({}, ...Object.values(visibility));
    const missing = TOUR_REPAIR_CONTRACT_IDS.filter((id) => !String(all[id] || '').startsWith('visible'));
    check(missing.length === 0, `12개 모두 보임(${Object.keys(all).length}개 검사)`, missing.length ? missing : undefined);
    const inDetails = Object.entries(all).filter(([, v]) => v === 'visible-in-details').map(([k]) => k);
    if (inDetails.length) process.stdout.write(`   · 참고: 접힌 <details> 안에 있어 펼쳐야 보이는 값 ${inDetails.join(', ')}\n`);
  });

  await r.scenario('NET. 외부 요청 0건 · 콘솔 오류 0건 · 미처리 예외 0건', async () => {
    check(rec.external.length === 0, '외부 요청 0건', rec.external.slice(0, 5));
    check(rec.consoleErrors.length === 0, '콘솔 오류 0건', rec.consoleErrors.slice(0, 5));
    check(rec.pageErrors.length === 0, '미처리 예외 0건', rec.pageErrors.slice(0, 5));
  });

  await browser.close();
  await server.close();
  fs.writeFileSync(path.join(SHOTS, 'shots.json'), JSON.stringify({ shots, visibility }, null, 2));
  const ok = r.results.filter((x) => x.ok).length;
  process.stdout.write(`\n시나리오 ${ok}/${r.results.length} 통과 · 화면 ${shots.length}장(${path.relative(APP_ROOT, SHOTS)}) · 외부 요청 ${rec.external.length} · 콘솔 오류 ${rec.consoleErrors.length} · 예외 ${rec.pageErrors.length}\n`);
  process.exitCode = ok === r.results.length ? 0 : 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
