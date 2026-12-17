// 반편성 실시간 현황판 저장소 (Google Apps Script 웹 앱)
//
// 하는 일: 담당자 프로그램이 올린 현황판 자료 한 벌을 보관하고, 암호가 맞는 담임 화면에만 돌려준다.
// 붙여 넣는 곳: script.google.com → 새 프로젝트 → 이 내용 전체를 Code.gs 에 붙여 넣기
// 배포: 배포 → 새 배포 → 유형 "웹 앱" → 실행 계정 "나", 액세스 권한 "모든 사용자" → 배포 → 웹 앱 주소 복사
// 암호는 반편성 프로그램에서 담당자가 정한다(여기에는 암호 글자가 아니라 암호로 만든 확인값만 들어온다).
// 자료는 이 스크립트의 "스크립트 속성"에만 들어간다. 지우려면 프로그램의 [현황판 비우기]를 누르거나 이 프로젝트를 삭제한다.

var CHUNK = 2000;          // 속성 하나에 담는 글자 수(속성 값 크기 제한을 넘지 않게 나눠 담는다)
var META_CACHE_SECONDS = 600;
var LOCK_WAIT_MS = 10000;

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function remember_(meta) {
  CacheService.getScriptCache().put('meta', JSON.stringify(meta), META_CACHE_SECONDS);
}

// 판 번호(rev)와 암호 확인값(key). 몇 초마다 묻는 화면이 많아도 속성을 매번 읽지 않도록 잠깐 기억해 둔다.
// 기억이 없을 때는 잠금을 잡고 속성을 읽어, 올리는 중인 옛 값이 기억에 남지 않게 한다. 잠금을 못 잡으면 null.
function meta_() {
  var hit = CacheService.getScriptCache().get('meta');
  if (hit) { try { return JSON.parse(hit); } catch (err) { /* 아래에서 다시 읽는다 */ } }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) return null;
  try {
    var props = PropertiesService.getScriptProperties();
    var meta = { rev: props.getProperty('rev') || '', key: props.getProperty('key') || '' };
    remember_(meta);
    return meta;
  } finally {
    lock.releaseLock();
  }
}

// 담임 화면이 몇 초마다 부른다. ?key=암호 확인값&rev=지금 가진 판 번호
// 판 번호가 그대로면 자료를 다시 보내지 않는다. 자료를 보낼 때는 잠금을 잡고 속성의 암호 확인값으로 한 번 더 확인한다.
function doGet(e) {
  var q = (e && e.parameter) || {};
  var meta = meta_();
  if (!meta) return out_({ ok: true, same: true, rev: q.rev || '' });
  if (!meta.rev) return out_({ ok: true, empty: true });
  if (!q.key || q.key !== meta.key) return out_({ ok: false, error: 'WRONG_PASSWORD' });
  if (q.rev && q.rev === meta.rev) return out_({ ok: true, same: true, rev: meta.rev });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) return out_({ ok: true, same: true, rev: q.rev || '' });
  try {
    var all = PropertiesService.getScriptProperties().getProperties();
    if (!all.rev) { remember_({ rev: '', key: '' }); return out_({ ok: true, empty: true }); }
    if (meta.rev !== all.rev || meta.key !== all.key) remember_({ rev: all.rev, key: all.key || '' });
    if (q.key !== all.key) return out_({ ok: false, error: 'WRONG_PASSWORD' });
    var n = Number(all.n || 0), text = '';
    for (var i = 0; i < n; i++) text += all['c' + i] || '';
    return out_({ ok: true, rev: all.rev, board: JSON.parse(text) });
  } catch (err) {
    return out_({ ok: true, same: true, rev: q.rev || '' });
  } finally {
    lock.releaseLock();
  }
}

// 담당자 프로그램이 부른다.
//   { action: 'put', key, newKey?, board }  자료 올리기(newKey 가 있으면 암호도 바꾼다)
//   { action: 'clear', key }                비우기(암호도 함께 지운다)
// 이미 암호가 걸려 있으면 key 가 맞아야 한다.
// 공동 입력 연결 전용. 암호화된 WebRTC 연결 정보만 90초간 임시 보관한다.
// 현황판 저장소와 키 공간을 공유하지 않으며, 학생 자료를 받을 동작은 없다.
function signal_(body) {
  var keys = body.slots;
  if (!Array.isArray(keys) || keys.length > 100 || keys.some(function(k) {
    return typeof k !== 'string' || !/^rtc-[a-zA-Z0-9_-]{43}$/.test(k);
  })) return out_({ok:false});
  var cache = CacheService.getScriptCache();
  if (body.packet !== undefined) {
    if (keys.length !== 1 || typeof body.packet !== 'string' || !/^[a-zA-Z0-9_-]{40,48000}$/.test(body.packet)) return out_({ok:false});
    cache.put(keys[0], body.packet, 90);
    return out_({rtc:1});
  }
  return out_({rtc:1, packets:keys.length ? cache.getAll(keys) : {}});
}

function doPost(e) {
  var body = null;
  try { body = JSON.parse(e.postData.contents); } catch (err) { /* 아래에서 거절 */ }
  if (!body || typeof body !== 'object') return out_({ ok: false, error: 'BAD_REQUEST' });
  if (body.action === 'signal') return signal_(body);
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_MS);
  try {
    var props = PropertiesService.getScriptProperties();
    var stored = props.getProperty('key') || '';
    if (stored && body.key !== stored) return out_({ ok: false, error: 'WRONG_PASSWORD' });
    if (body.action === 'clear') {
      props.deleteAllProperties();
      remember_({ rev: '', key: '' });
      return out_({ ok: true, empty: true });
    }
    if (body.action !== 'put' || !body.board || typeof body.board !== 'object') return out_({ ok: false, error: 'BAD_REQUEST' });
    var key = String(body.newKey || body.key || '');
    if (!key) return out_({ ok: false, error: 'NEED_PASSWORD' });
    var text = JSON.stringify(body.board);
    var n = Math.ceil(text.length / CHUNK);
    var next = {};
    for (var i = 0; i < n; i++) next['c' + i] = text.substr(i * CHUNK, CHUNK);
    // 같은 순간에 두 번 올라와도 판 번호가 겹치지 않게 뒤에 무작위 글자를 붙인다.
    var rev = String(new Date().getTime()) + '-' + Math.random().toString(36).slice(2, 8);
    next.n = String(n);
    next.rev = rev;
    next.key = key;
    props.setProperties(next, true);
    remember_({ rev: rev, key: key });
    return out_({ ok: true, rev: rev });
  } finally {
    lock.releaseLock();
  }
}
