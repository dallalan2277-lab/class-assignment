// config.mjs — 공동 저장소(Firebase) 연결 설정. 비밀값이 아니다(접근은 firestore.rules 가 막는다).
// 교사가 Firebase 프로젝트를 만든 뒤 콘솔의 "웹 앱 설정"(apiKey·authDomain·projectId·appId 등)을 아래 firebaseConfig 에 넣는다.
// 서비스 계정 키·관리자 키는 절대 여기에 넣지 않는다.

/** 운영 설정(2026-12-17 연결, 저장 위치 서울 asia-northeast3). null 이면 화면은 "아직 공동 저장소가 연결되지 않았습니다"를 보여 준다. */
export const firebaseConfig = Object.freeze({
  apiKey: 'AIzaSyAYJgtY8p5ptgj7waZAgTvvmVCjJLKeXAk',
  authDomain: 'class-assign-18e0ae.firebaseapp.com',
  projectId: 'class-assign-18e0ae',
  appId: '1:856619919262:web:010cef0d61fff83f77188f',
});

/** 방(학년)은 하나만 쓴다. 보안 규칙도 'main' 만 만들 수 있게 막는다. */
export const ROOM_ID = 'main';

/** 에뮬레이터(시험용 가짜 서버) 설정 — 실제 클라우드에 닿지 않는 demo- 프로젝트. */
export const EMULATOR = Object.freeze({
  projectId: 'demo-class-assignment',
  host: '127.0.0.1',
  authPort: 9099,
  firestorePort: 8080,
});

/**
 * 에뮬레이터 모드 판정: 주소가 localhost/127.0.0.1 이고 ?emu 가 있을 때만.
 * 운영 주소(github.io 등)에서는 ?emu 를 붙여도 절대 켜지지 않는다.
 */
export function isEmulatorMode(loc = globalThis.location) {
  if (!loc) return false;
  const host = String(loc.hostname ?? '');
  if (host !== 'localhost' && host !== '127.0.0.1') return false;
  return new URLSearchParams(loc.search ?? '').has('emu');
}

/** 에뮬레이터 모드에서 ?as=<이메일> 로 넘긴 시험 계정(소문자). 운영 모드에서는 늘 null. */
export function emulatorLoginEmail(loc = globalThis.location) {
  if (!isEmulatorMode(loc)) return null;
  const as = new URLSearchParams(loc.search ?? '').get('as');
  return as && /^[^@\s]+@[^@\s]+$/.test(as) ? as.trim().toLowerCase() : null;
}

/** 이번 주소에서 쓸 Firebase 설정. 에뮬레이터 모드면 demo 설정, 아니면 운영 설정(없으면 null). */
export function activeFirebaseConfig(loc = globalThis.location) {
  if (isEmulatorMode(loc)) {
    return { apiKey: 'demo-api-key', authDomain: `${EMULATOR.projectId}.firebaseapp.com`, projectId: EMULATOR.projectId, appId: 'demo-app' };
  }
  return firebaseConfig;
}
