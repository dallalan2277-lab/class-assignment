/**
 * 독립형 Apps Script. 배포자 계정으로 초기 설정을 실행할 때 setupStorage_() 호출.
 * 필요한 OAuth 범위는 https://www.googleapis.com/auth/spreadsheets 이다.
 * 만든 파일과 스크립트는 공유하지 않는다. Base64는 암호화가 아니다.
 * 호출자가 설정 및 읽기·변경·저장 전체에서 스크립트 잠금을 유지한다.
 */
const STORAGE_KEY_ = 'CLASS_ASSIGNMENT_SHEET_ID';
const STORAGE_TAB_ = '반편성 자료';
const STORAGE_FORMAT_ = '반편성 v1';
const STORAGE_PARTS_ = [
  ['기본자료', 'project'], ['담임 입력', 'submissions'],
  ['편성안', 'plans'], ['수정 이력', 'changeLog']
];

function setupStorage_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(STORAGE_KEY_)) {
    storageSheet_(); // 접근 실패 시 새 저장소로 바꿔치기하지 않는다.
    return;
  }
  const book = SpreadsheetApp.create('반편성 공동 저장소 (가상 학생 연습 전용)', 1000, 3);
  book.getSheets()[0].setName(STORAGE_TAB_);
  SpreadsheetApp.flush();
  props.setProperty(STORAGE_KEY_, book.getId());
}

function storageSheet_() {
  const id = PropertiesService.getScriptProperties().getProperty(STORAGE_KEY_);
  if (!id) throw new Error('공동 저장소 초기 설정이 필요합니다.');
  try {
    const sheet = SpreadsheetApp.openById(id).getSheetByName(STORAGE_TAB_);
    if (sheet) return sheet;
  } catch (_) { /* 파일 식별자가 포함될 수 있는 원본 오류를 전달하지 않는다. */ }
  throw new Error('공동 저장소 파일과 접근 권한을 확인해 주세요.');
}

function storageCheck_(ok) {
  if (!ok) throw new Error('공동 저장 자료 형식 또는 내용이 손상되었습니다.');
}

function storageRevision_(header) {
  storageCheck_(header[0] === STORAGE_FORMAT_ && Number.isSafeInteger(header[1]) && header[1] > 0);
  return header[1];
}

function cloudRevision_() {
  const sheet = storageSheet_();
  const header = sheet.getRange(1, 1, 1, 2).getValues()[0];
  if (header[0] === '' && sheet.getLastRow() === 0) return 0;
  return storageRevision_(header);
}

function storageChecksum_(rows) {
  return 'sha256:' + Utilities.base64Encode(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, JSON.stringify(rows), Utilities.Charset.UTF_8));
}

function cloudWrite_(value) {
  const { workspace, ...meta } = value;
  const basic = { ...workspace };
  const parts = STORAGE_PARTS_.map(([label, key]) => {
    delete basic[key];
    return [label, { [key]: workspace[key] }];
  });
  parts.unshift(['저장 정보', { ...meta, workspace: basic }]);
  const rows = [];
  for (const [label, part] of parts) {
    const encoded = Utilities.base64Encode(JSON.stringify(part), Utilities.Charset.UTF_8);
    for (let i = 0; i < encoded.length; i += 40000) {
      rows.push([label, i / 40000 + 1, 'b64:' + encoded.slice(i, i + 40000)]);
    }
  }
  const header = [STORAGE_FORMAT_, value.rev, storageChecksum_(rows)];
  storageRevision_(header);
  rows.unshift(header);
  const sheet = storageSheet_();
  const before = sheet.getLastRow();
  const capacity = sheet.getMaxRows();
  if (rows.length > capacity) sheet.insertRowsAfter(capacity, rows.length - capacity);
  // 이전보다 작아진 경우 꼬리도 같은 요청으로 지운다.
  while (rows.length < before) rows.push(['', '', '']);
  sheet.getRange(1, 1, rows.length, 3).setValues(rows);
  SpreadsheetApp.flush();
}

function cloudRead_() {
  const sheet = storageSheet_();
  const count = sheet.getLastRow();
  if (!count) return null;
  const rows = sheet.getRange(1, 1, count, 3).getValues();
  const header = rows.shift();
  const rev = storageRevision_(header);
  storageCheck_(header[2] === storageChecksum_(rows));
  let i = 0;
  function readPart(label) {
    let encoded = '';
    while (i < rows.length && rows[i][0] === label) encoded += rows[i++][2].slice(4);
    try {
      return JSON.parse(Utilities.newBlob(Utilities.base64Decode(encoded)).getDataAsString('UTF-8'));
    } catch (_) {
      storageCheck_(false); // JSON 오류에는 원문 일부가 들어갈 수 있다.
    }
  }
  const result = readPart('저장 정보');
  for (const [label] of STORAGE_PARTS_) Object.assign(result.workspace, readPart(label));
  storageCheck_(i === rows.length && result.rev === rev);
  return result;
}

function cloudClear_() {
  storageSheet_().clearContents();
  SpreadsheetApp.flush();
}
