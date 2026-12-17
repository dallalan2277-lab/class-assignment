// 설치 계정에서 최초 한 번 실행한다. 기존 자료는 유지한다.
function setup() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try { setupStorage_(); } finally { lock.releaseLock(); }
}

function json_(result) {
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

function equal_(a,b) {
  if (typeof a !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i=0;i<b.length;i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function authenticate_(msg, epoch) {
  if (typeof msg.code !== 'string' || !/^[A-Za-z0-9_-]{22,64}$/.test(msg.code)) return false;
  if (msg.role === 0) {
    const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, msg.code, Utilities.Charset.UTF_8);
    return equal_(Utilities.base64Encode(digest), ownerHash_());
  }
  return !!epoch && Number.isInteger(msg.role) && msg.role >= 1 && msg.role <= 5 &&
    equal_(msg.code, classCode_(msg.role,epoch));
}

function classCode_(role,epoch) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(
    'demo:'+epoch+':'+role,ownerHash_(), Utilities.Charset.UTF_8)).slice(0,22);
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = e.postData.contents;
    if (!body || body.length > 120000) return json_({error:'invalid'});
    const msg = JSON.parse(body);
    const props = PropertiesService.getScriptProperties();
    let epoch = props.getProperty('DEMO_EPOCH');
    if (!authenticate_(msg, epoch)) return json_({error:'denied'});
    if (!lock.tryLock(12000)) return json_({error:'busy'});
    if (epoch !== props.getProperty('DEMO_EPOCH')) return json_({error:'denied'});
    if (msg.role === 0 && msg.op === 'init') {
      setupStorage_();
      if (!epoch) {
        epoch = Utilities.getUuid();
        props.setProperty('DEMO_EPOCH',epoch);
      }
    }
    if (!epoch) return json_({error:'empty'});
    if (msg.role === 0 && msg.op !== 'init' && msg.epoch !== epoch) return json_({error:'denied'});
    const result = DemoService.request(msg,msg.role,{
      revision:cloudRevision_,read:cloudRead_,write:cloudWrite_,clear:cloudClear_
    });
    if (result.cleared) props.deleteProperty('DEMO_EPOCH');
    if (result.rev && msg.role === 0) {
      result.codes = [1,2,3,4,5].map(n=>classCode_(n,epoch));
      result.epoch = epoch;
    }
    return json_(result);
  } catch (_) {
    return json_({error:'server'});
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}
