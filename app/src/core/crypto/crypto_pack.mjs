// crypto_pack.mjs — .classpack 암호화 파일 (WebCrypto: PBKDF2-SHA256 + AES-256-GCM)
// Gate 0 PoC 이관 + [G1 추가] 담당자 작업 파일(ProjectWorkspace) 암호화 저장·열기.
// 브라우저 window.crypto.subtle 과 Node globalThis.crypto.subtle 에서 같은 코드로 동작한다.
//
// 파일 구조 (바이트):
//   [0..8]   매직 "CLASSPACK" (9바이트)
//   [9]      파일 형식 버전 (1)
//   [10..11] 머리글 길이 L (big-endian uint16)
//   [12..12+L) 머리글 JSON(UTF-8): {alg,kdf,iter,salt,iv,kc,payloadType,createdAt}  ← 학생 정보 없음
//   [12+L..]  AES-GCM 암호문 + 16바이트 인증 태그
// 매직·버전·머리글 전체를 AES-GCM 추가 인증 데이터(AAD)로 묶어, 머리글을 몰래 바꿔도 복호화가 실패한다.
//
// 보안 범위(정직하게): 비밀번호를 모르는 사람이 내용을 읽거나 몰래 바꾸는 것을 막는다(기밀성·무결성).
// 같은 비밀번호를 아는 사람끼리 "누가 보냈는지"는 증명하지 못한다(발신자 인증 아님).
// 다른 반 평가 끼워 넣기 같은 무단 변경은 collector.mjs 의 명단 대조 검증이 막는다.

import { validateWorkspace, findSecretLikeKeys } from '../schema/schema.mjs';

const MAGIC = new TextEncoder().encode('CLASSPACK');
const FILE_VERSION = 1;
export const DEFAULT_PBKDF2_ITERATIONS = 600_000; // OWASP 2023 권고치(PBKDF2-HMAC-SHA256)
const MIN_ITERATIONS = 1_000;        // 시험용 하한 (실사용 기본값은 위 600,000)
const MAX_ITERATIONS = 5_000_000;    // 일부러 큰 값을 넣어 화면을 멈추게 하는 파일 방지
export const MIN_PASSWORD_LENGTH = 8;
export const PAYLOAD_TYPES = Object.freeze(['HomeroomSubmission', 'ClassDistributionPackage', 'ProjectWorkspace']);

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('지금 주소나 브라우저에서는 파일을 암호로 잠그는 기능을 쓸 수 없습니다. 주소가 https:// 로 시작하는지 확인하고, 최신 크롬·엣지·웨일로 열어 주세요.');
  return s;
};

function toB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function fromB64(text) {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

/** PBKDF2 로 512비트를 뽑아 앞 256비트는 AES 키, 뒤 256비트는 비밀번호 확인값(kc)에 쓴다. */
async function deriveKeyAndCheck(password, salt, iterations) {
  const base = await subtle().importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 512));
  const key = await subtle().importKey('raw', bits.slice(0, 32), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const check = new Uint8Array(await subtle().digest('SHA-256', bits.slice(32))).slice(0, 16);
  bits.fill(0);
  return { key, check };
}

/**
 * 객체를 .classpack 바이트로 암호화한다.
 * @returns {Promise<Uint8Array>}
 */
export async function packClasspack(payload, password, { payloadType = payload?.kind, iterations = DEFAULT_PBKDF2_ITERATIONS, createdAt = new Date().toISOString() } = {}) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    const e = new Error(`비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`); e.code = 'WEAK_PASSWORD'; throw e;
  }
  if (!PAYLOAD_TYPES.includes(payloadType)) { const e = new Error('지원하지 않는 자료 종류입니다.'); e.code = 'UNSUPPORTED_PAYLOAD'; throw e; }
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) { const e = new Error('반복 횟수 범위 오류'); e.code = 'BAD_KDF_PARAMS'; throw e; }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12)); // 파일마다 새 IV
  const { key, check } = await deriveKeyAndCheck(password, salt, iterations);
  const header = { alg: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iter: iterations, salt: toB64(salt), iv: toB64(iv), kc: toB64(check), payloadType, createdAt };
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  if (headerBytes.length > 0xffff) throw new Error('머리글이 너무 깁니다.');
  const prefix = new Uint8Array(MAGIC.length + 3 + headerBytes.length);
  prefix.set(MAGIC, 0);
  prefix[MAGIC.length] = FILE_VERSION;
  prefix[MAGIC.length + 1] = headerBytes.length >> 8;
  prefix[MAGIC.length + 2] = headerBytes.length & 0xff;
  prefix.set(headerBytes, MAGIC.length + 3);
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: prefix, tagLength: 128 }, key, plain));
  const out = new Uint8Array(prefix.length + cipher.length);
  out.set(prefix, 0);
  out.set(cipher, prefix.length);
  return out;
}

/**
 * .classpack 바이트를 복호화한다. 예외를 던지지 않고 결과 코드를 돌려준다.
 * 코드: OK / NOT_CLASSPACK / UNSUPPORTED_FORMAT / CORRUPT_HEADER / WRONG_PASSWORD / TAMPERED_OR_CORRUPTED / PAYLOAD_INVALID
 *  - WRONG_PASSWORD: 비밀번호 확인값 불일치(비밀번호가 틀렸거나 머리글의 확인값이 손상됨)
 *  - TAMPERED_OR_CORRUPTED: 비밀번호는 맞지만 내용·머리글이 바뀌었거나 잘림(AES-GCM 인증 실패)
 */
export async function unpackClasspack(bytes, password) {
  const fail = (code, message) => ({ ok: false, code, message });
  if (!(bytes instanceof Uint8Array) || bytes.length < MAGIC.length + 3) return fail('NOT_CLASSPACK', '반편성 제출 파일(.classpack)이 아닙니다.');
  if (!equalBytes(bytes.subarray(0, MAGIC.length), MAGIC)) return fail('NOT_CLASSPACK', '반편성 제출 파일(.classpack)이 아닙니다.');
  if (bytes[MAGIC.length] !== FILE_VERSION) return fail('UNSUPPORTED_FORMAT', '이 프로그램이 모르는 파일 형식 버전입니다.');
  const hlen = (bytes[MAGIC.length + 1] << 8) | bytes[MAGIC.length + 2];
  const hstart = MAGIC.length + 3;
  if (hlen === 0 || hstart + hlen + 16 > bytes.length) return fail('CORRUPT_HEADER', '파일이 잘렸거나 손상되었습니다.');
  let header;
  try {
    header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(hstart, hstart + hlen)));
  } catch {
    return fail('CORRUPT_HEADER', '파일 머리글이 손상되었습니다.');
  }
  let salt, iv, kc;
  try {
    if (header.alg !== 'AES-256-GCM' || header.kdf !== 'PBKDF2-SHA256') throw new Error('alg');
    if (!Number.isInteger(header.iter) || header.iter < MIN_ITERATIONS || header.iter > MAX_ITERATIONS) throw new Error('iter');
    if (!PAYLOAD_TYPES.includes(header.payloadType)) throw new Error('type');
    salt = fromB64(header.salt); iv = fromB64(header.iv); kc = fromB64(header.kc);
    if (salt.length !== 16 || iv.length !== 12 || kc.length !== 16) throw new Error('len');
  } catch {
    return fail('CORRUPT_HEADER', '파일 머리글이 손상되었습니다.');
  }
  if (typeof password !== 'string' || password.length === 0) return fail('WRONG_PASSWORD', '비밀번호가 필요합니다.');
  const { key, check } = await deriveKeyAndCheck(password, salt, header.iter);
  if (!equalBytes(check, kc)) return fail('WRONG_PASSWORD', '비밀번호가 맞지 않습니다.');
  let plain;
  try {
    plain = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: bytes.subarray(0, hstart + hlen), tagLength: 128 }, key, bytes.subarray(hstart + hlen)));
  } catch {
    return fail('TAMPERED_OR_CORRUPTED', '파일 내용이 바뀌었거나 손상되었습니다. 담임에게 다시 받아 주세요.');
  }
  let payload;
  try {
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
  } catch {
    return fail('PAYLOAD_INVALID', '파일 안의 자료를 읽을 수 없습니다.');
  }
  if (payload?.kind !== header.payloadType) return fail('PAYLOAD_INVALID', '파일 종류 정보가 내용과 다릅니다.');
  return { ok: true, code: 'OK', header, payload };
}

// ---------------------------------------------------------------------------
// [G1 추가] 담당자 작업 파일 ProjectWorkspace (05 §2.10, §4.7)
// ---------------------------------------------------------------------------

/**
 * 작업 파일을 암호화한다. 저장 전에 스키마를 검사하고, 비밀번호 같은 비밀값 항목이 섞여 있으면 저장하지 않는다
 * (반별 비밀번호 표는 메모리 전용 — 05 §4.1 ⑥).
 */
export async function packWorkspace(workspace, password, opts = {}) {
  const secrets = findSecretLikeKeys(workspace);
  if (secrets.length) { const e = new Error('작업 파일에 비밀번호 같은 비밀값이 들어 있어 저장하지 않습니다.'); e.code = 'SECRET_FIELD_FORBIDDEN'; e.paths = secrets; throw e; }
  const errors = validateWorkspace(workspace);
  if (errors.length) { const e = new Error(`작업 파일 형식 오류: ${errors[0].message}`); e.code = 'WORKSPACE_INVALID'; e.errors = errors; throw e; }
  return packClasspack(workspace, password, { ...opts, payloadType: 'ProjectWorkspace' });
}

/**
 * 작업 파일을 연다. 복호화 뒤 스키마를 다시 검사한다(brief §11 손상 파일 처리).
 * 코드: unpackClasspack 의 코드 + WRONG_PAYLOAD_TYPE(제출·배포 파일을 작업 파일로 연 경우) + WORKSPACE_INVALID
 */
export async function unpackWorkspace(bytes, password) {
  const r = await unpackClasspack(bytes, password);
  if (!r.ok) return r;
  if (r.header.payloadType !== 'ProjectWorkspace') return { ok: false, code: 'WRONG_PAYLOAD_TYPE', message: '담당자 작업 파일이 아닙니다(담임 제출·배포 파일입니다).' };
  const errors = validateWorkspace(r.payload);
  if (errors.length) return { ok: false, code: 'WORKSPACE_INVALID', message: '작업 파일 내용이 올바르지 않습니다.', errors };
  return { ok: true, code: 'OK', header: r.header, workspace: r.payload };
}
