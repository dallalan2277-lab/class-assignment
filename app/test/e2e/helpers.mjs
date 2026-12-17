// helpers.mjs — 실제 브라우저 E2E 공용 도구 (Gate 1 W5)
//  - dist/ 정적 서버(127.0.0.1, 임의 포트, 올바른 MIME — .wasm 은 application/wasm)
//  - 시스템 Chrome/Edge 를 playwright-core 로 화면 없이 실행
//  - 문맥(context) 단위 기록기: 모든 요청(Worker·팝업 포함)·콘솔 오류·미처리 예외
//  - 아주 작은 시험 실행기(순서대로, 이름·통과/실패·걸린 시간 기록)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = path.resolve(here, '..', '..');
export const DIST = path.resolve(APP_ROOT, process.env.E2E_DIST || 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

/**
 * dist/ 를 정적으로 내준다. 반환: { origin, close(), hits: Map<경로, 횟수> }
 * extraConnectSrc: 시험에서만 index.html CSP 의 connect-src 에 더할 주소(예: 로컬 Firebase 에뮬레이터). 운영 CSP 는 그대로 둔다.
 */
export async function serveDist(root = DIST, { extraConnectSrc = [] } = {}) {
  if (!fs.existsSync(path.join(root, 'index.html'))) throw new Error(`빌드 결과가 없습니다: ${root} (먼저 npm.cmd run build)`);
  const hits = new Map();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.normalize(path.join(root, rel));
    hits.set(rel, (hits.get(rel) ?? 0) + 1);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    if (extraConnectSrc.length && path.extname(file) === '.html') {
      res.end(fs.readFileSync(file, 'utf8').replace(/connect-src ([^;"]*)/, (m, list) => `connect-src ${list} ${extraConnectSrc.join(' ')}`));
      return;
    }
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address();
  return { origin: `http://127.0.0.1:${port}`, hits, close: () => new Promise((ok) => server.close(() => ok())) };
}

export const BROWSER_CANDIDATES = [
  ['chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'],
  ['chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'],
  ['msedge', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'],
  ['msedge', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'],
];

/** 시스템 브라우저 실행. E2E_BROWSER=msedge|chrome 으로 고를 수 있다. */
export async function launchBrowser() {
  const want = process.env.E2E_BROWSER;
  const found = BROWSER_CANDIDATES.filter(([k, p]) => (!want || k === want) && fs.existsSync(p));
  if (!found.length) throw new Error('시스템 Chrome/Edge 를 찾지 못했습니다.');
  const [kind, executablePath] = found[0];
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-extensions', '--no-first-run', '--no-default-browser-check'] });
  return { browser, kind, executablePath, version: browser.version() };
}

/**
 * 문맥 단위 기록기. Worker·팝업 창의 요청·콘솔·예외까지 모은다.
 * allowConsole: 의도한 실패 경로에서 브라우저가 스스로 남기는 오류 문구(정규식) — 쓰면 보고서에 이유를 적는다.
 */
export function recordContext(context, origin, { allowConsole = [] } = {}) {
  const rec = { requests: [], external: [], consoleErrors: [], pageErrors: [], allowed: [], wasm: [] };
  const isLocal = (u) => u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:') || u === 'about:blank';
  context.on('request', (r) => {
    const u = r.url();
    rec.requests.push(u);
    if (!isLocal(u)) rec.external.push(u);
  });
  context.on('response', (r) => { if (r.url().endsWith('.wasm')) rec.wasm.push({ url: r.url(), status: r.status(), type: r.headers()['content-type'] }); });
  const onConsole = (where) => (m) => {
    if (m.type() !== 'error') return;
    const text = `${where}: ${m.text()}`;
    if (allowConsole.some((re) => re.test(m.text()))) rec.allowed.push(text); else rec.consoleErrors.push(text);
  };
  const watchPage = (page) => {
    page.on('console', onConsole(`page ${page.url()}`));
    page.on('pageerror', (e) => rec.pageErrors.push(`page: ${e?.message ?? e}`));
    page.on('worker', (w) => {
      rec.requests.push(`worker:${w.url()}`);
      if (typeof w.on === 'function') {
        try { w.on('console', onConsole(`worker ${w.url()}`)); } catch { /* 옛 버전 */ }
      }
    });
  };
  context.on('page', watchPage);
  if (typeof context.on === 'function') { try { context.on('weberror', (e) => rec.pageErrors.push(`weberror: ${e.error()?.message ?? e}`)); } catch { /* 옛 버전 */ } }
  for (const p of context.pages()) watchPage(p);
  return rec;
}

/** 순서대로 도는 아주 작은 시험 실행기. */
export function createRunner({ onFail } = {}) {
  const results = [];
  let current = null;
  const checks = [];
  return {
    results,
    checks,
    /** 한 묶음(시나리오) 실행. 실패하면 오류를 기록하고 다음 묶음으로 간다(앞 묶음에 의존하는 묶음은 스스로 건너뛴다). */
    async scenario(name, fn) {
      const t0 = Date.now();
      current = { name, checks: [] };
      process.stdout.write(`\n▶ ${name}\n`);
      try {
        await fn();
        results.push({ name, ok: true, ms: Date.now() - t0, checks: current.checks });
        process.stdout.write(`✔ ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s, 확인 ${current.checks.length}개)\n`);
      } catch (e) {
        results.push({ name, ok: false, ms: Date.now() - t0, error: String(e?.stack ?? e), checks: current.checks });
        process.stdout.write(`✖ ${name}: ${String(e?.message ?? e)}\n`);
        if (onFail) { try { await onFail(name, results.length); } catch { /* 진단용 */ } }
      }
    },
    /** 확인 하나. 거짓이면 바로 실패(throw). */
    check(cond, label, detail) {
      const item = { label, ok: !!cond, detail };
      (current?.checks ?? checks).push(item);
      if (!cond) throw new Error(`확인 실패: ${label}${detail !== undefined ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
      process.stdout.write(`   · ${label}${detail !== undefined ? ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}\n`);
    },
  };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
