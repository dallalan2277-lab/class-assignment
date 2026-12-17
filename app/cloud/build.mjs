// 배포 폴더는 반드시 공개 저장소 밖에 둔다. 계정별 인증 설정과 .clasp.json은 만들거나 복사하지 않는다.
import { rolldown } from 'rolldown';
import { writeFile, copyFile } from 'node:fs/promises';
import { resolve, relative, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('.', import.meta.url));
const dest = resolve(process.argv[2] ?? '.');
if (!relative(resolve(root,'../..'),dest).startsWith('..')) throw Error('저장소 밖 배포 폴더를 지정해 주세요.');
// Apps Script의 소스 파서는 BigInt 리터럴을 읽지 못한다. 두 32비트 정수로 같은 FNV-1a를 계산한다.
function fnv64(value) {
  const bytes = new TextEncoder().encode(typeof value === 'string' ? value : canonicalJSON(value));
  let hi = 0xcbf29ce4, lo = 0x84222325;
  for (const byte of bytes) {
    lo = (lo ^ byte) >>> 0;
    const low = lo * 435;
    hi = (hi * 435 + lo * 256 + Math.floor(low / 4294967296)) >>> 0;
    lo = low >>> 0;
  }
  return hi.toString(16).padStart(8,'0') + lo.toString(16).padStart(8,'0');
}
const b = await rolldown({input:join(root,'service.mjs'), platform:'neutral', plugins:[{
  name:'gas-fingerprint',
  transform(code, id) {
    if (!/[/\\](schema|toEngineInstance)\.mjs$/.test(id)) return;
    return code.replace(/function fingerprint\(value\) \{[\s\S]*?\n\}/, fnv64.toString().replace('fnv64','fingerprint'));
  }
}]});
const {output} = await b.generate({format:'iife',name:'DemoService',codeSplitting:false});
if (output.length !== 1) throw Error('bundle');
const header = `
if (!Object.hasOwn) Object.hasOwn = function(o,k) { return Object.prototype.hasOwnProperty.call(o,k); };
if (!Array.prototype.at) Object.defineProperty(Array.prototype,'at',{value:function(i){return this[i<0?this.length+i:i];}});
var TextEncoder = class { encode(text) {
  const raw = unescape(encodeURIComponent(String(text)));
  const bytes = new Uint8Array(raw.length);
  for (let i=0; i<bytes.length; i++) bytes[i]=raw.charCodeAt(i);
  return bytes;
}};
`;
await writeFile(join(dest,'Service.gs'), header + output[0].code);
await copyFile(join(root,'storage.gs'),join(dest,'Storage.gs'));
await copyFile(join(root,'web.gs'),join(dest,'Web.gs'));
await writeFile(join(dest,'appsscript.json'), JSON.stringify({
  timeZone:'Asia/Seoul',runtimeVersion:'V8',exceptionLogging:'NONE',
  oauthScopes:['https://www.googleapis.com/auth/spreadsheets'],
  webapp:{executeAs:'USER_DEPLOYING',access:'ANYONE_ANONYMOUS'}
},null,2));
await b.close();
