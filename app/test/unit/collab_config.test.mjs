// collab_config.test.mjs — 에뮬레이터 모드는 로컬 주소 + ?emu 일 때만 켜지는지(운영 주소에서는 절대 안 켜짐).
import test from 'node:test';
import assert from 'node:assert/strict';
import { isEmulatorMode, emulatorLoginEmail, activeFirebaseConfig, firebaseConfig, ROOM_ID } from '../../src/collab/config.mjs';

const loc = (href) => { const u = new URL(href); return { hostname: u.hostname, search: u.search }; };

test('에뮬레이터 모드: localhost·127.0.0.1 + ?emu 일 때만', () => {
  assert.equal(isEmulatorMode(loc('http://127.0.0.1:5173/?emu')), true);
  assert.equal(isEmulatorMode(loc('http://localhost:5173/?emu&as=a@example.com')), true);
  assert.equal(isEmulatorMode(loc('http://127.0.0.1:5173/')), false);
  assert.equal(isEmulatorMode(loc('https://someone.github.io/class-assignment/?emu')), false);
  assert.equal(isEmulatorMode(loc('https://localhost.evil.example/?emu')), false);
  assert.equal(isEmulatorMode(undefined), false);
});

test('시험 계정(?as=)은 에뮬레이터 모드에서만 읽힌다', () => {
  assert.equal(emulatorLoginEmail(loc('http://127.0.0.1:1/?emu&as=Owner.A@Example.com')), 'owner.a@example.com');
  assert.equal(emulatorLoginEmail(loc('https://someone.github.io/?emu&as=owner.a@example.com')), null);
  assert.equal(emulatorLoginEmail(loc('http://127.0.0.1:1/?as=owner.a@example.com')), null);
  assert.equal(emulatorLoginEmail(loc('http://127.0.0.1:1/?emu&as=not-an-email')), null);
});

test('설정: 운영은 실제 프로젝트(비밀값 없음), 에뮬레이터는 demo- 프로젝트, 방은 main 하나', () => {
  assert.deepEqual(Object.keys(firebaseConfig).sort(), ['apiKey', 'appId', 'authDomain', 'projectId']);
  assert.equal(firebaseConfig.authDomain, `${firebaseConfig.projectId}.firebaseapp.com`);
  assert.equal(activeFirebaseConfig(loc('https://someone.github.io/?emu')), firebaseConfig); // 운영 주소에서는 ?emu 를 붙여도 운영 설정
  assert.equal(activeFirebaseConfig(loc('http://127.0.0.1:1/?emu')).projectId, 'demo-class-assignment');
  assert.equal(ROOM_ID, 'main');
});
