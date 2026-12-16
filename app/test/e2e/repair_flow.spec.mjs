// 실행: npm.cmd run build 후 node test/e2e/repair_flow.spec.mjs (다른 빌드 폴더는 E2E_DIST)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { isDeepStrictEqual as same } from 'node:util';
import { serveDist, launchBrowser, recordContext, createRunner, APP_ROOT } from './helpers.mjs';
import { NO_WELCOME, download, waitScreen, boardMap, card, homeroomOpen,
  setGradeBySlider, addRelation, homeroomSubmit, importSubmissions } from './flowSteps.mjs';
import { classKey, WORKSPACE_KEY, ensureDir } from './data.mjs';
import { makeBaseStudents, singleSheetAoa, perSheetSheets, sheetsToXlsx, rosterAoa,
  plantProblem, HEADER_SETS } from '../fixtures/basePlanFiles.mjs';

const XLSX = createRequire(import.meta.url)('xlsx');
const out = ensureDir(path.join(APP_ROOT, 'test/e2e/.out/repair'));
const start = Date.now();
const server = await serveDist();
const { browser, kind, version } = await launchBrowser();
console.log(kind, version);
const records = [];
let current;
const r = createRunner({ onFail: async (_, n) => {
  await current.screenshot({ path: path.join(out, 'fail-' + n + '.png') });
} });
const { check } = r;
const tour = (p, id) => p.locator('[data-tour="' + id + '"]');
const button = (p, name) => p.getByRole('button', { name, exact: true });
const body = p => p.locator('body').innerText();
const ban = s => s.target + '반';
const names = list => list.map(s => s.name);
const students = options => makeBaseStudents(options).map(s => ({ ...s, name: '가상' + String(s.seq).padStart(3, '0') }));
const main = students();
const small = () => students({ total: 8, male: 4, currentClassCount: 2, targetClassCount: 2 });
const members = (list, t) => list.filter(s => s.target === t);
const pair = (type, a, b) => ({ type, from: a.name, to: b.name });
const relations = [
  pair('must_separate', ...members(main, 1)),
  pair('must_separate', ...members(main, 2)),
  pair('must_together', members(main, 3)[0], members(main, 4)[0]),
  pair('prefer_separate', ...members(main, 5)),
];
const file = (rows, name = '기초', sheets = [{ name: '배정', rows }]) => ({
  name: name + '.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  buffer: Buffer.from(sheetsToXlsx(XLSX, sheets)),
});

async function openPage() {
  const ctx = await browser.newContext({ locale: 'ko-KR', viewport: { width: 1280, height: 720 }, acceptDownloads: true });
  records.push(recordContext(ctx, server.origin));
  await ctx.route('**/*', route => route.request().url().startsWith(server.origin + '/') ? route.continue() : route.abort());
  await ctx.addInitScript(NO_WELCOME);
  await ctx.addInitScript(() => {
    // 화면의 증명 문구를 실제 계산 결과와 대조한다. RC 시간 초과 때만 계산 예산을 0으로 설정한다.
    window.repairs = [];
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (msg, ...rest) {
      if (msg.type === 'RUN_REPAIR') {
        if (window.zeroBudget) msg = { ...msg, timeLimitMs: 0 };
        const listen = ({ data }) => {
          if (data.type !== 'RESULT' || data.requestId !== msg.requestId) return;
          const { status, minimality, movedCount } = data.result;
          window.repairs.push({ status, proven: minimality?.proven, movedCount });
          this.removeEventListener('message', listen);
        };
        this.addEventListener('message', listen);
      }
      return send.call(this, msg, ...rest);
    };
    window.jargon = [];
    new MutationObserver(() => {
      const hit = document.body?.innerText.match(/HiGHS|MILP|LNS|가중치|목적\s*함수/i);
      if (hit && !window.jargon.includes(hit[0])) window.jargon.push(hit[0]);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  return page;
}
const terms = [];
async function audit(p) {
  terms.push(...await p.evaluate(() => window.jargon));
}
async function shot(p, name, anchor) {
  if (anchor) await anchor.evaluate(el => window.scrollBy({ top: el.getBoundingClientRect().top - document.querySelector('header').offsetHeight - 12, behavior: 'instant' }));
  await p.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' });
}
async function nav(p, title, screen) {
  await button(p, title).click();
  await waitScreen(p, screen);
}
async function setup(capture = false) {
  const p = current = await openPage();
  await p.goto(server.origin);
  await tour(p, 's0-role-coordinator').click();
  await waitScreen(p, 'S1');
  await tour(p, 's1-mode-repair').click();
  check(await tour(p, 's1-mode-repair').getAttribute('aria-pressed') === 'true', '보정 방식 선택');
  if (capture) await shot(p, '01-방식선택');
  return p;
}
async function readBase(p, upload) {
  const box = tour(p, 's1-import-baseplan');
  await box.locator('input[type=file]').setInputFiles(upload);
  await box.getByText(upload.name, { exact: true }).first().waitFor();
  await button(box, '읽은 결과 지우기').waitFor();
  return box;
}
async function startBase(p, list, capture = false) {
  const box = await readBase(p, file(singleSheetAoa(list)));
  if (capture) await shot(p, '02-가져오기', box.locator('.banner').first());
  await button(box, '이 내용으로 시작').click();
  const settings = tour(p, 's1-class-settings');
  await settings.locator('table').waitFor();
  check(await settings.locator('tbody tr').count() === new Set(list.map(s => s.target)).size
    && !(await settings.locator('input,select,button,[contenteditable]').count()), '새 반 수와 읽기 전용 표');
}
async function collect(p, list, rels = []) {
  const dist = p.locator('section[aria-labelledby="s1-dist"]');
  const keys = dist.locator('.grid-auto input');
  const count = new Set(list.map(s => s.classNo)).size;
  for (let i = 0; i < count; i++) await keys.nth(i).fill(classKey(i + 1));
  await tour(p, 's1-btn-distribute').click();
  const rows = dist.locator('table tbody tr');
  await rows.nth(count - 1).waitFor({ timeout: 60000 });
  const files = [];
  for (let i = 1; i <= count; i++) {
    const pack = await download(p, () => button(rows.nth(i - 1), '내려받기').click());
    const hp = await openPage();
    try {
      await homeroomOpen(hp, server.origin, pack.file, classKey(i));
      const group = list.filter(s => s.classNo === i).sort((a, b) => a.number - b.number);
      for (const s of group) await setGradeBySlider(hp, s.name, list === main ? (s.seq % 5) - 2 : 0);
      for (const rel of rels) if (names(group).includes(rel.from)) await addRelation(hp, rel);
      files.push((await homeroomSubmit(hp, classKey(i))).file);
    } finally { await audit(hp); await hp.context().close(); }
  }
  await nav(p, '다음: 제출 모으기로', 'S3');
  await importSubmissions(p, files);
  const text = await body(p);
  check(text.includes('제출 완료 ' + count + '/' + count + '반') && text.includes('모은 관계 ' + rels.length + '건'), '모든 담임 제출과 관계 수합');
}
async function run(p, status) {
  const before = await p.evaluate(() => window.repairs.length);
  await tour(p, 's3-btn-repair').click();
  await p.waitForFunction(n => window.repairs.length > n, before, { timeout: 30000 });
  const result = await p.evaluate(() => window.repairs.at(-1));
  check(result.status === status, '계산 판정 ' + status, result);
  if (['REPAIRED', 'NO_CHANGE_NEEDED'].includes(status)) await waitScreen(p, 'S4');
  return result;
}
async function summary(p, list) {
  const text = await tour(p, 's4-repair-summary').innerText();
  const match = text.match(/전체\s*(\d+)명 중\s*(\d+)명은 기초 배정 그대로,\s*(\d+)명을 바꿨습니다\(유지 ([\d.]+)%/);
  const [total, kept, moved, ratio] = (match?.slice(1) ?? []).map(Number);
  check(total === list.length && kept + moved === total && Math.round(1000 * kept / total) === 10 * ratio,
    '전체·유지·변경 인원과 유지율', { total, kept, moved, ratio });
  return { kept, moved, ratio };
}
async function changes(p) {
  const section = tour(p, 's4-repair-class-table');
  const details = section.locator('details');
  if (!(await details.evaluate(el => el.open))) await details.locator('summary').click();
  return details.locator('tbody tr').evaluateAll(rows => rows.map(row => [...row.cells].map(c => c.innerText.trim())));
}
async function checkResult(p, result) {
  const stats = await summary(p, main);
  const text = await body(p);
  check(/보정안입니다|보정안을 만들었습니다/.test(text) && stats.moved > 0 && stats.moved === result.movedCount, '보정 결과 문장과 실제 이동 수');
  check(records[0].wasm.some(w => /highs.*\.wasm/i.test(w.url) && w.status === 200), '실제 HiGHS 계산 파일 응답');
  const proof = await tour(p, 's4-repair-summary').innerText();
  check(typeof result.proven === 'boolean' && /확인되었습니다|확인됐습니다/.test(proof) === result.proven
    && (result.proven || /이보다 적게 옮기는 방법이 없는지는 확인하지 못했습니다/.test(proof)), '최소 이동 확인 문구와 증명 여부 일치');
  const rows = await changes(p);
  check(rows.length === stats.moved && new Set(rows.map(row => row[0])).size === stats.moved, '변경 표 학생 수와 변경 인원 일치');
  const lines = await tour(p, 's4-repair-exchanges').locator('.dev-line').allInnerTexts();
  check(lines.length === rows.length && rows.every(([name, , from, to, reason]) =>
    from === ban(main.find(s => s.name === name)) && from !== to && reason &&
    lines.some(line => line.includes(name) && line.includes('기초 ' + from + ' → 지금 ' + to) && line.includes(reason))),
  '모든 교환의 학생·기초 반·새 반·근거가 변경 표 및 원본과 일치');
  check((await tour(p, 's4-repair-verify').innerText()).includes('필수 조건 위반 0건'), '필수 위반 없음');
  const counts = await tour(p, 's4-repair-class-table').locator('table').first().locator('tbody tr').evaluateAll(rows =>
    rows.map(row => row.cells[1].innerText.match(/\d+/g).map(Number)));
  check(counts.length === 5 && [0, -1].every(i => counts.reduce((sum, a) => sum + a.at(i), 0) === main.length), '5개 반 보정 전후 인원 합계');
  return stats;
}

let page, stats, autoBoard, saved, finalBoard, finalRows;
async function RA() {
  page = await setup(true);
  await startBase(page, main, true);
  await collect(page, main, relations);
  const diagnosis = tour(page, 's3-base-diagnosis');
  await shot(page, '03-점검', diagnosis);
  const issues = await diagnosis.locator('li').allInnerTexts();
  check(relations.every(({ from, to }) => issues.some(line => line.includes(from) && line.includes(to)))
    && (await diagnosis.innerText()).includes('3건'), '필수 3쌍과 권장 1쌍의 실제 이름이 점검에 표시됨');
  const criteria = tour(page, 's3-repair-criteria');
  await criteria.locator('summary').click();
  await shot(page, '04-기준', criteria);
  const result = await run(page, 'REPAIRED');
  await shot(page, '05-현황판', page.locator('h1').first());
  await shot(page, '06-교환', tour(page, 's4-repair-exchanges'));
  await shot(page, '07-검증', tour(page, 's4-repair-verify'));
  await shot(page, '07-반별전후', tour(page, 's4-repair-class-table'));
  stats = await checkResult(page, result);
}
async function RB() {
  const p = await setup();
  const list = small();
  await startBase(p, list);
  await collect(p, list);
  await run(p, 'NO_CHANGE_NEEDED');
  check((await summary(p, list)).moved === 0 && /아무도 옮기지 않았습니다|옮길 학생이 없습니다/.test(await body(p)), '기초안 유지·변경 0명');
  await nav(p, '② 수합·자동 보정', 'S3');
  check((await body(p)).includes('옮길 학생이 없습니다'), '수합 화면에도 이동 불필요 안내');
}

async function fix(p, s) {
  await p.fill('#s1-fixed-q', s.name);
  await p.getByRole('option', { name: new RegExp(s.name) }).click();
  await p.selectOption('#s1-fixed-c', { label: ban(s) });
  await button(p, '고정 추가').click();
}
async function RC() {
  const p = await setup();
  const list = small();
  const [a, b] = members(list, 1);
  await startBase(p, list);
  await fix(p, a);
  await fix(p, b);
  await collect(p, list, [pair('must_separate', a, b)]);
  const panel = p.locator('section[aria-labelledby="s3-run"]');
  const noPlan = async () => check(!await button(p, '만든 안 보기').count()
    && !await p.getByRole('tablist', { name: '편성안 고르기' }).count(), '편성안 생성 안 됨');
  await run(p, 'INFEASIBLE');
  const err = panel.locator('.banner--error').filter({ hasText: '불가능' });
  await err.waitFor();
  await shot(p, '10-불가능', err);
  const text = await err.innerText();
  check(text.includes(a.name) && text.includes(b.name) && /분리/.test(text) && /고정/.test(text), '불가능 안내에 두 학생과 충돌 조건');
  await noPlan();
  await nav(p, '① 준비', 'S1');
  const fixed = tour(p, 's1-fixed-assignments').locator('tbody tr');
  check(await fixed.count() === 2, '고정 2건 그대로');
  // 분리 대상 중 한 명만 이동 가능하게 해 인원 유지 기준과 충돌시킨다.
  await button(fixed.filter({ hasText: b.name }), '고정 풀기').click();
  for (const s of list) if (s !== a && s !== b) await fix(p, s);
  await nav(p, '② 수합·자동 보정', 'S3');
  const criteria = tour(p, 's3-repair-criteria');
  await criteria.locator('summary').click();
  const sizes = criteria.getByRole('group', { name: '반별 인원', exact: true });
  await button(sizes, '그대로').click();
  await button(criteria, '제한 없음').click();
  const before = await criteria.innerText();
  const picked = () => criteria.locator('[aria-pressed=true]').allInnerTexts();
  const initial = await picked();
  await run(p, 'BLOCKED_BY_CRITERIA');
  const apply = button(p, '이 기준으로 바꾸고 다시 보정').first();
  await apply.waitFor();
  await shot(p, '11-가정계산', panel.locator('.banner--warn').filter({ hasText: '가정 계산' }));
  check((await panel.innerText()).includes('가정 계산') && same(initial, await picked()) && before === await criteria.innerText(),
    '가정 계산 후 교사가 승인하기 전까지 기준 유지');
  await noPlan();
  await p.evaluate(() => { window.zeroBudget = true; });
  await run(p, 'UNKNOWN');
  const timeout = panel.locator('.banner--warn').filter({ hasText: '시간 안에' });
  check(/불가능하다는 뜻은 아닙니다|확인된 것은 아/.test(await timeout.innerText()), '시간 만료는 불가능과 구별');
  await noPlan();
  await p.evaluate(() => { window.zeroBudget = false; });
  await run(p, 'BLOCKED_BY_CRITERIA');
  await apply.click();
  await waitScreen(p, 'S4');
  check((await summary(p, list)).moved === 1, '교사가 승인한 뒤에만 1명 이동');
}
async function RD() {
  const p = await setup();
  const list = plantProblem(small(), 'homonym');
  await p.locator('summary', { hasText: '명단만 먼저' }).click();
  await tour(p, 's1-import-roster').locator('input[type=file]').setInputFiles(file(rosterAoa(list, { withStudentNo: true }), '명단'));
  await button(p, '이 명단으로 시작하기').click();
  await tour(p, 's1-roster-summary').locator('table').waitFor();
  await collect(p, list);
  const received = await tour(p, 's3-collect-table').innerText();
  await nav(p, '① 준비', 'S1');
  const noId = { ...HEADER_SETS.standard, studentNo: null, classNo: null, number: null };
  const mismatch = list.map(s => ({ ...s }));
  [mismatch[2].number, mismatch[4].number] = [list[4].number, list[2].number];
  const sheets = perSheetSheets(list, { addSummarySheet: false });
  sheets[0].rows.unshift(['2027학년도 2반 기초 배정 명단(가상)'], []);
  const invalid = [
    [file(singleSheetAoa(list, { headers: noId }), '동명이인'), /이름만으로는 연결/, /배정.*행/],
    [file(singleSheetAoa(plantProblem(list, 'duplicateSame')), '중복'), /같은 학생이 두 줄/, /배정.*7행.*10행/],
    [file(singleSheetAoa(plantProblem(list, 'missing', { at: 2 })), '누락'), /기초 배정에 없는/, new RegExp(list[2].name)],
    [file(singleSheetAoa(mismatch), '식별충돌'), /학번과 현재 반·번호/, /배정.*4행/],
    [file(null, '제목충돌', sheets), /시트 이름의 반과 표 위 제목/, /1반.*시트/],
  ];
  const failures = [];
  for (const [upload, why, where] of invalid) {
    const box = await readBase(p, upload);
    const lines = await box.locator('li').allInnerTexts();
    const blocked = await button(box, '이 기초 배정안 결합하기').isDisabled();
    if (!blocked || !lines.some(line => why.test(line) && where.test(line.replace(/\s+/g, ' ')))) {
      failures.push({ file: upload.name, blocked, lines: lines.slice(0, 3) });
    }
    await button(box, '읽은 결과 지우기').click();
  }
  const box = await readBase(p, file(singleSheetAoa(list), '수정본'));
  await button(box, '이 기초 배정안 결합하기').click();
  await tour(p, 's1-class-settings').locator('table').waitFor();
  await nav(p, '② 수합·자동 보정', 'S3');
  check(received === await tour(p, 's3-collect-table').innerText() && await tour(p, 's3-btn-repair').isEnabled(),
    '수정본 결합 후 담임 제출이 그대로이고 보정 가능');
  check(!failures.length, '오류 5종 모두 결합 차단 및 문제 위치 안내', failures);
}

async function RE() {
  const p = current = page;
  if (!stats) throw new Error('RA의 보정 결과가 필요합니다.');
  await nav(p, '④ 직접 고치기', 'S5');
  autoBoard = await boardMap(p);
  const changed = main.filter(s => autoBoard[s.name] !== ban(s));
  const badges = await tour(p, 's5-board').locator('.scard').evaluateAll(cards =>
    cards.map(c => [c.querySelector('.scard-name').innerText.replace('🔗', '').trim(), [...c.querySelectorAll('.scard-sub')].map(e => e.innerText).join(' ')]));
  check(changed.length === stats.moved && badges.length === main.length && changed.every(s =>
    badges.some(([name, label]) => name === s.name && label.includes('기초 ' + ban(s)))), '바뀐 학생의 카드에 정확한 기초 반 표시');
  check(relations.slice(0, 3).every(rel => (autoBoard[rel.from] === autoBoard[rel.to]) === (rel.type === 'must_together')),
    '실제 카드 배치로 필수 분리·동반 재확인');
  // 글자가 DOM에만 있고 카드 밖으로 넘치는 경우도 기록한다.
  const overflow = await tour(p, 's5-board').locator('.scard-sub', { hasText: '기초' }).evaluateAll(labels =>
    labels.filter(label => {
      const range = document.createRange();
      range.selectNodeContents(label);
      return range.getBoundingClientRect().right > label.closest('.scard').getBoundingClientRect().right + 1;
    }).length);
  check(overflow === 0, '기초 반 문구가 카드 너비를 넘지 않음', overflow);
  const free = main.filter(s => !changed.includes(s) && !relations.some(rel => [rel.from, rel.to].includes(s.name)));
  const { from, to } = relations[0];
  await card(p, from).click();
  await card(p, free.find(s => ban(s) === autoBoard[to]).name).click();
  const preview = tour(p, 's5-preview-panel');
  await preview.locator('.verdict--blocked').waitFor();
  check(await preview.locator('button.btn--primary').isDisabled() && same(autoBoard, await boardMap(p)), '필수 분리 위반 교환 차단');
  await button(p, '선택 취소').click();
  // [F6] 한 명만 옮기는 미리보기: 전체 자동용 '균형 악화'가 아니라 보정 기준(반 인원 허용 폭)으로 알려 준다.
  await card(p, free[0].name).click();
  await p.locator('.board-col', { hasNot: card(p, free[0].name) }).first().getByRole('button', { name: '여기로 옮기기', exact: true }).click();
  await preview.locator('.verdict').waitFor();
  const moveText = (await preview.innerText()).replace(/\s+/g, ' ');
  check(moveText.includes('가능하지만 확인할 점이 있습니다') && moveText.includes('인원이 기초 배정보다 1명 달라져, 정해 둔 허용 폭(±0명)을 벗어납니다') && !moveText.includes('균형 악화'),
    '한 명 이동 미리보기는 보정 기준으로 판정', moveText.slice(0, 160));
  const hint = (await p.locator('.compare-line', { hasText: '기초 배정과 달라지는 학생 수' }).innerText()).replace(/\s+/g, ' ');
  check(hint.includes('기초 배정에서 1명 더 달라집니다.'), '기초 배정에서 몇 명 더 달라지는지 안내', hint);
  await shot(p, '08-이동미리보기', preview);
  await button(p, '선택 취소').click();
  const a = free[0];
  const b = free.find(s => s.target !== a.target && s.gender === a.gender);
  await card(p, a.name).click();
  await card(p, b.name).click();
  const moved = stats.moved + 2;
  await shot(p, '08-직접고치기', tour(p, 's5-board'));
  const previewText = (await p.locator('.compare-line', { hasText: '기초 배정과 달라지는 학생 수' }).innerText()).replace(/\s+/g, ' ');
  check(previewText.includes('기초 배정과 달라지는 학생 수 ' + stats.moved + '명 → ' + moved + '명'), '교환 전 변경 인원 미리보기', previewText);
  await button(p, '이대로 교환 확정').click();
  finalBoard = await boardMap(p);
  check(same(finalBoard, { ...autoBoard, [a.name]: ban(b), [b.name]: ban(a) }), '선택한 두 명만 맞교환');
  await nav(p, '③ 결과 보기', 'S4');
  stats = await summary(p, main);
  finalRows = await changes(p);
  check(stats.moved === moved && finalRows.length === moved && finalRows.every(([name, , base, now, reason]) =>
    base === ban(main.find(s => s.name === name)) && now === finalBoard[name] && base !== now && reason),
  '현황판 수치와 변경 표가 실제 교환 결과와 일치');
  await nav(p, '⑥ 최종 확정', 'S9');
  await button(p, '독립 검증 실행').click();
  const valid = await tour(p, 's9-validate').innerText();
  check(valid.includes('필수 조건 모두 지킴') && valid.includes(stats.kept + '명 유지') && valid.includes(moved + '명 변경'),
    '최종 확정 화면의 독립 검증과 변경 인원 일치');
  await shot(p, '09-최종확정', tour(p, 's9-validate'));
  await p.getByLabel(/작업 파일 비밀번호\(8자 이상\)/).fill(WORKSPACE_KEY);
  saved = await download(p, () => button(p, '작업 파일 저장').click());
}

async function publicViews(p) {
  await nav(p, '⑤ 협의회', 'S6');
  await button(p, '협의회 열기').click();
  const [board] = await Promise.all([p.context().waitForEvent('page'), tour(p, 's6-btn-open-whiteboard').click()]);
  await p.locator('label.check', { hasText: '반별 학생 이름도 함께' }).locator('input').check();
  await board.waitForFunction(n => document.querySelectorAll('.wb-names li').length === n, main.length);
  const privateText = /기초|석차|등수|성적|순위/;
  check(!privateText.test(await body(board)), '전자칠판에 이름을 켜도 기초 반·석차 미노출');
  await button(p, '펼치기').click();
  const errors = [];
  const onError = e => errors.push(e.message === 'Illegal invocation' ? 'Illegal invocation' : e.name);
  p.on('pageerror', onError);
  await button(p, '연결 하나 추가').click();
  const guest = await openPage();
  try {
    await guest.goto(server.origin);
    await tour(guest, 's0-role-participant').click();
    await guest.fill('#s7-name', '가상교사');
    await guest.fill('#s7-code', await p.locator('.joincode').innerText());
    const offer = p.locator('textarea[id^=offer-]');
    await offer.waitFor();
    await guest.fill('#s7-offer', await offer.inputValue());
    await button(guest, '응답 문자열 만들기').click();
    await p.locator('textarea[id^=answer-]').fill(await guest.inputValue('#s7-answer'));
    await button(p, '연결하기').click();
    await button(p, '승인').click();
    const tabs = tour(guest, 's7-tabs').getByRole('tab');
    await tabs.nth(3).waitFor();
    for (let i = 0; i < 4; i++) {
      await tabs.nth(i).click();
      const view = tour(guest, 's7-table');
      check(!privateText.test(await body(guest)) && (i !== 1 || (await view.innerText()).includes('가상')),
        '참여자 화면에 기초 반·석차 미노출 (' + await tabs.nth(i).innerText() + ')');
    }
  } catch (e) {
    await shot(p, '12-협의회연결', p.locator('section[aria-labelledby="s6-remote"]'));
    if (errors.length) throw new Error('협의회 연결 중 브라우저 예외 ' + errors.join(', '));
    throw e;
  } finally {
    p.off('pageerror', onError);
    await audit(guest);
    await audit(board);
    await tour(p, 's6-btn-end').click();
    await button(p.locator('.modal'), '협의회 끝내기').click();
    await guest.context().close();
  }
}
const sheetRows = (book, name = book.SheetNames[0]) => XLSX.utils.sheet_to_json(book.Sheets[name], { defval: '', raw: false });
async function RF() {
  const p = current = page;
  if (!saved) throw new Error('RE에서 검증한 편성안이 필요합니다.');
  let viewError;
  try { await publicViews(p); } catch (e) { viewError = e; }
  await nav(p, '⑥ 최종 확정', 'S9');
  const validate = button(p, '독립 검증 실행');
  if (await validate.isVisible()) await validate.click();
  await tour(p, 's9-confirm-check').locator('input').check();
  await button(p.locator('section[aria-labelledby="s9-confirm"]'), '최종 확정').click();
  await button(p.locator('.modal'), '최종 확정').click();
  const panel = tour(p, 's9-export-panel');
  for (const format of ['엑셀', 'CSV']) {
    await panel.locator('.seg-btn', { hasText: format }).click();
    const get = async label => {
      const d = await download(p, () => button(panel, label + ' 내려받기').click());
      check(d.name.endsWith(format === 'CSV' ? '.csv' : '.xlsx'), label + ' ' + format + ' 파일 형식');
      return XLSX.read(d.bytes, { type: 'buffer', raw: true });
    };
    const pub = await get('게시용');
    const publicRows = sheetRows(pub);
    const matches = rows => rows.length === main.length && new Set(rows.map(row => row.이름)).size === main.length
      && rows.every(row => finalBoard[row.이름] && finalBoard[row.이름] === row['새 반']);
    check(pub.SheetNames.length === 1 && matches(publicRows)
      && same(Object.keys(publicRows[0]), ['새 반', '새 번호', '이름']), '게시용 ' + format + ' 최종 반 일치·허용 열만 포함');
    const book = await get('교사용');
    const rows = sheetRows(book);
    check(matches(rows) && rows.every(row => {
      const original = ban(main.find(s => s.name === row.이름));
      return row['기초 배정 반'] === original && row.변경 === (original === row['새 반'] ? '' : '변경');
    }), '교사용 ' + format + ' 136명 최종 반·기초 반·변경 표시 일치');
    if (format === '엑셀') {
      const changes = sheetRows(book, '변경 내역');
      check(changes.length === finalRows.length && finalRows.every(([name, , base, now, reason]) =>
        changes.some(row => row.이름 === name && row['기초 배정 반'] === base && row['최종 반'] === now && row.근거 === reason)),
      '변경 내역 시트와 현황판 학생·반·근거 일치');
    }
  }
  if (viewError) throw viewError;
}
async function RG() {
  if (!saved) throw new Error('RE에서 저장한 작업 파일이 필요합니다.');
  const p = current = await openPage();
  await p.goto(server.origin);
  const load = tour(p, 's0-btn-load-workspace');
  await load.locator('input[type=file]').setInputFiles(saved.file);
  const panel = p.locator('section[aria-labelledby="s0-load"]');
  await panel.getByLabel('작업 파일 비밀번호').fill(WORKSPACE_KEY);
  await button(panel, '불러오기').click();
  await waitScreen(p, 'S4');
  check(same(stats, await summary(p, main)) && same(finalRows, await changes(p)), '다시 열었을 때 현황판과 변경 표 일치');
  await nav(p, '④ 직접 고치기', 'S5');
  check(same(finalBoard, await boardMap(p)), '직접 교환까지 반영된 학생별 배정 일치');
  await nav(p, '① 준비', 'S1');
  check(await tour(p, 's1-mode-repair').getAttribute('aria-pressed') === 'true' && (await body(p)).includes('기초.xlsx'), '보정 방식과 기초 파일 유지');
  const next = main.map(s => ({ ...s }));
  const a = members(next, 1)[0], b = members(next, 2)[0];
  [a.target, b.target] = [b.target, a.target];
  await p.locator('summary', { hasText: '기초 배정안 다시 가져오기' }).click();
  const box = await readBase(p, file(singleSheetAoa(next), '교체본'));
  await button(box, '이 파일로 기초 배정안 바꾸기').click();
  await button(p.locator('.modal'), '기초 배정안 바꾸기').click();
  await nav(p, '③ 결과 보기', 'S4');
  check(/다시 보정해/.test(await body(p)) && /예전 기초|기초 배정안이 바뀌/.test(await body(p)), '기초안 교체 시 다시 보정 안내');
  await nav(p, '⑥ 최종 확정', 'S9');
  await button(p, '독립 검증 실행').click();
  check((await body(p)).includes('예전 자료로 만든 안') && await button(p, '최종 확정').isDisabled(), '예전 기초안의 최종 확정 차단');
}

try {
  for (const fn of [RA, RB, RC, RD, RE, RF, RG]) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(fn.name)) continue;
    await r.scenario(fn.name, fn);
  }
  await r.scenario('공통', async () => {
    for (const ctx of browser.contexts()) for (const p of ctx.pages()) await audit(p);
    check(!terms.length, '화면에 알고리즘 용어 없음', [...new Set(terms)]);
    for (const key of ['external', 'consoleErrors', 'pageErrors']) {
      const total = records.reduce((n, rec) => n + rec[key].length, 0);
      check(total === 0, key + ' 0건', total);
    }
  });
} finally {
  await browser.close();
  await server.close();
  const seconds = (Date.now() - start) / 1000;
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ seconds, results: r.results }, null, 2));
  console.log(r.results.filter(a => a.ok).length + '/' + r.results.length, seconds + '초');
  if (r.results.some(a => !a.ok)) process.exitCode = 1;
}

