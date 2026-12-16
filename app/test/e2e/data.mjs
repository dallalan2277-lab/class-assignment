// data.mjs — E2E 용 합성(가상) 자료. 실제 학생 정보는 하나도 없다.
//  - 이름은 모두 '시험학생' + 반 + 번호(예: 시험학생101). 성적·등급·관계도 모두 정해진 규칙으로 만든 가짜 값.
//  - 명단은 실제 .xlsx 파일로 만들어 앱의 SheetJS 가져오기를 실제 브라우저(dist)에서 거치게 한다.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');

export const NAME_PREFIX = '시험학생';
export const nameOf = (cls, no) => `${NAME_PREFIX}${cls}${String(no).padStart(2, '0')}`;

/** 결정적 난수(mulberry32) */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * 본 흐름 명단: 1학년 5개 반, 편성 대상 136명(남 67·여 69) + 전출 제외 1명.
 * 반별 인원 27·27·27·27·28 (+5반 29번 전출).
 */
export function mainRoster() {
  const sizes = [27, 27, 27, 27, 28];
  const rows = [];
  let k = 0;
  sizes.forEach((n, ci) => {
    for (let no = 1; no <= n; no++) {
      const gender = k < 134 ? (k % 2 === 0 ? '남' : '여') : '여';
      rows.push({ cls: ci + 1, no, name: nameOf(ci + 1, no), gender, excluded: '' });
      k += 1;
    }
  });
  rows.push({ cls: 5, no: 29, name: nameOf(5, 29), gender: '남', excluded: 'O' });
  return rows;
}

/** 소규모 명단(HiGHS 불가능 증명·성적 미사용): 3개 반 × 10명, 남 15·여 15 */
export function smallRoster() {
  const rows = [];
  let k = 0;
  for (let c = 1; c <= 3; c++) for (let no = 1; no <= 10; no++) { rows.push({ cls: c, no, name: nameOf(c, no), gender: k % 2 === 0 ? '남' : '여', excluded: '' }); k += 1; }
  return rows;
}

export function writeRosterXlsx(rows, file) {
  const aoa = [['반', '번호', '이름', '성별', '제외'], ...rows.map((r) => [r.cls, r.no, r.name, r.gender, r.excluded])];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), '명단');
  fs.writeFileSync(file, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  return file;
}

/** 성적표 CSV(반·번호·국어·수학·영어). 두 학생은 성적 칸을 비워 '성적 없음'을 시험한다. */
export function writeScoresCsv(rows, file) {
  const r = rng(77);
  const lines = ['반,번호,국어,수학,영어'];
  for (const s of rows) {
    if (s.excluded) continue;
    if ((s.cls === 2 && s.no === 7) || (s.cls === 4 && s.no === 9)) { lines.push(`${s.cls},${s.no},,,`); continue; }
    const v = () => 40 + Math.round(r() * 60);
    lines.push(`${s.cls},${s.no},${v()},${v()},${v()}`);
  }
  fs.writeFileSync(file, `﻿${lines.join('\r\n')}\r\n`, 'utf8');
  return file;
}

/** 학생별 학교생활 종합 등급(−3~+3). 반마다 +3·−3 이 꼭 섞이게 한다. */
export function gradePlan(cls, count) {
  const r = rng(1000 + cls);
  const out = [];
  for (let no = 1; no <= count; no++) {
    const x = r();
    let g = x < 0.5 ? 0 : x < 0.65 ? 1 : x < 0.8 ? -1 : x < 0.87 ? 2 : x < 0.94 ? -2 : x < 0.97 ? 3 : -3;
    if (no === 5) g = 3;
    if (no === 6) g = -3;
    if (no === 8) g = 2;
    if (no === 9) g = -2;
    out.push({ no, name: nameOf(cls, no), grade: g });
  }
  return out;
}

/**
 * 담임별 관계 입력(본 흐름). from = 그 반 담임이 고르는 자기 반 학생, to = 상대(다른 반 가능).
 *  - 듀엣 A(101+102), 듀엣 B(103+201, 반이 다른 두 담임이 똑같이 입력 → 중복 통합), 듀엣 C(501+502)
 *  - 필수 분리 101↔103 (듀엣 A·B 는 반드시 다른 반)
 *  - 3반 '필수 분리 301↔401' vs 4반 '동반 권장 401↔301' → 관계 충돌 1건
 *  - 필수 분리 503↔504 (묶음 아닌 두 학생 — 일부러 막히는 교환 시험용)
 */
export const MEMO_SECRET = '합성메모-분리요청';
export const MAIN_RELATIONS = {
  1: [
    { from: nameOf(1, 1), to: nameOf(1, 2), type: 'must_together' },
    { from: nameOf(1, 3), to: nameOf(2, 1), type: 'must_together' },
    { from: nameOf(1, 1), to: nameOf(1, 3), type: 'must_separate' },
  ],
  2: [{ from: nameOf(2, 1), to: nameOf(1, 3), type: 'must_together' }],
  3: [{ from: nameOf(3, 1), to: nameOf(4, 1), type: 'must_separate', memo: MEMO_SECRET }],
  4: [{ from: nameOf(4, 1), to: nameOf(3, 1), type: 'prefer_together' }],
  5: [
    { from: nameOf(5, 1), to: nameOf(5, 2), type: 'must_together' },
    { from: nameOf(5, 3), to: nameOf(5, 4), type: 'must_separate' },
    { from: nameOf(5, 5), to: nameOf(1, 6), type: 'prefer_separate' },
  ],
};
/** 관계에 한 번도 안 나오는 학생(1:1 교환·이동 시험에 쓴다) */
export function relationFreeNames() {
  const used = new Set(Object.values(MAIN_RELATIONS).flat().flatMap((r) => [r.from, r.to]));
  return mainRoster().filter((s) => !s.excluded && !used.has(s.name)).map((s) => s.name);
}

/** 바퀴 W5(가운데 1 + 둘레 5) 필수 분리 10건 — 3개 반으로는 불가능(4색 필요), 사전 점검(클리크 ≤ 3)은 통과 */
export function wheelRelations() {
  const hub = nameOf(1, 1);
  const rim = [2, 3, 4, 5, 6].map((n) => nameOf(1, n));
  const rel = rim.map((x) => ({ from: hub, to: x, type: 'must_separate' }));
  for (let i = 0; i < rim.length; i++) rel.push({ from: rim[i], to: rim[(i + 1) % rim.length], type: 'must_separate' });
  return rel;
}

export const classKey = (c) => `합성키-${c}반-2026!`;
export const WORKSPACE_KEY = '합성작업파일키-2026';

export function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); return dir; }
export function readXlsxRows(file) {
  const wb = XLSX.read(fs.readFileSync(file), { type: 'buffer' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return { sheets: wb.SheetNames, rows: XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }) };
}
export { path };
