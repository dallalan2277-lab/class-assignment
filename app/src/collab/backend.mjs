// backend.mjs — Firebase(인증·Firestore)를 아는 유일한 파일.
// 동시 저장·실시간 전달·재연결·재시도는 모두 Firestore SDK 가 한다. 여기서 잠금·판 번호·폴링·충돌 처리를 만들지 않는다.
// - 칸 하나를 고치면 그 필드 하나 + 수정자 표시만 updateDoc 으로 보낸다(문서 전체를 다시 쓰지 않음).
// - 로컬 디스크 캐시(IndexedDB persistence)는 켜지 않는다(기본 메모리 캐시).
import { initializeApp } from 'firebase/app';
import {
  getAuth, connectAuthEmulator, GoogleAuthProvider, signInWithPopup, signInWithCredential, signOut as fbSignOut, onAuthStateChanged,
} from 'firebase/auth';
import {
  getFirestore, connectFirestoreEmulator, doc, collection, getDoc, getDocFromServer, getDocs, setDoc, updateDoc, deleteDoc,
  onSnapshot, serverTimestamp, writeBatch,
} from 'firebase/firestore';
import { ROOM_ID, EMULATOR, isEmulatorMode, emulatorLoginEmail, activeFirebaseConfig } from './config.mjs';
import { FIELD_KEYS, emptyStudent, demoStudents } from './cells.mjs';

/** 오류를 쉬운 말로. */
export function friendlyError(e) {
  const code = e?.code ?? '';
  if (code.endsWith('permission-denied')) return '권한이 없습니다. 담당 선생님께 초대를 확인해 주세요.';
  if (code.endsWith('not-found')) return '이 학생 행은 다른 선생님이 지웠습니다. 방금 고친 내용은 저장되지 않았습니다.';
  if (code.endsWith('unavailable')) return '저장소에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return '로그인 창이 닫혔습니다. 다시 눌러 주세요.';
  if (code === 'auth/popup-blocked') return '브라우저가 로그인 창을 막았습니다. 팝업 허용 후 다시 눌러 주세요.';
  if (code === 'auth/unauthorized-domain') return '이 주소는 아직 로그인 허용 주소로 등록되지 않았습니다(담당자 설정 필요).';
  return '문제가 생겼습니다. 잠시 뒤 다시 해 주세요.';
}
const isDenied = (e) => String(e?.code ?? '').endsWith('permission-denied');

/**
 * 연결. 설정이 없으면 { configured:false } 만 돌려준다.
 * @returns {object} backend
 */
export function connectBackend(loc = globalThis.location) {
  const config = activeFirebaseConfig(loc);
  if (!config) return { configured: false };

  const emulator = isEmulatorMode(loc);
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app); // 기본 = 메모리 캐시
  if (emulator) {
    connectAuthEmulator(auth, `http://${EMULATOR.host}:${EMULATOR.authPort}`, { disableWarnings: true });
    connectFirestoreEmulator(db, EMULATOR.host, EMULATOR.firestorePort);
  }

  const roomRef = doc(db, 'rooms', ROOM_ID);
  const membersCol = collection(db, 'rooms', ROOM_ID, 'members');
  const studentsCol = collection(db, 'rooms', ROOM_ID, 'students');
  const myEmail = () => String(auth.currentUser?.email ?? '').toLowerCase();

  // ── 저장 상태: 서버가 확인(updateDoc 등의 Promise 가 풀림)해야 "저장됨" ──
  const status = { pending: 0, offline: typeof navigator !== 'undefined' ? !navigator.onLine : false, fromCache: false, everServer: false, lastError: null };
  const statusSubs = new Set();
  const emit = () => { const s = { ...status }; for (const f of statusSubs) f(s); };
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => { status.offline = false; emit(); });
    window.addEventListener('offline', () => { status.offline = true; emit(); });
  }
  /** 쓰기 하나를 추적한다. 서버 확인 전까지 pending. */
  async function track(promise) {
    status.pending += 1; status.lastError = null; emit();
    try { return await promise; } catch (e) { status.lastError = friendlyError(e); throw e; } finally { status.pending -= 1; emit(); }
  }

  const backend = {
    configured: true,
    emulator,
    myEmail,
    currentUser: () => auth.currentUser,

    /** 로그인 상태 구독. 에뮬레이터 모드 + ?as=이메일 이면 그 계정으로 자동 로그인(시험용, 운영에서는 동작 안 함). */
    onAuth(cb) {
      const unsub = onAuthStateChanged(auth, (u) => cb(u ? { email: String(u.email ?? '').toLowerCase(), name: u.displayName ?? '', verified: !!u.emailVerified } : null));
      const emuEmail = emulatorLoginEmail(loc);
      // 시험 중 직접 로그아웃한 뒤에는 자동 로그인을 다시 하지 않는다(그 탭에서만 기억).
      const signedOutHere = emulator && typeof sessionStorage !== 'undefined' && sessionStorage.getItem('collab-emu-signed-out') === '1';
      if (emulator && emuEmail && !signedOutHere && myEmail() !== emuEmail) {
        const sub = `emu-${emuEmail.replace(/[^a-z0-9]/g, '-')}`;
        signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub, email: emuEmail, email_verified: true })))
          .catch((e) => console.error('에뮬레이터 로그인 실패', e));
      }
      return unsub;
    },
    async signIn() {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    },
    signOut() {
      if (emulator && typeof sessionStorage !== 'undefined') sessionStorage.setItem('collab-emu-signed-out', '1');
      return fbSignOut(auth);
    },

    // ── 방 ──
    /** @returns {Promise<{status:'none'} | {status:'ok', room} | {status:'forbidden'}>} */
    async getRoom() {
      try {
        // 반드시 서버에 묻는다. 메모리에 남은 이전 사본으로 권한 확인을 통과시키지 않는다.
        const snap = await getDocFromServer(roomRef);
        return snap.exists() ? { status: 'ok', room: snap.data() } : { status: 'none' };
      } catch (e) {
        if (isDenied(e)) return { status: 'forbidden' };
        throw e;
      }
    },
    createRoom(title) {
      return track(setDoc(roomRef, { title: String(title).slice(0, 100), owner: myEmail(), createdAt: serverTimestamp() }));
    },

    // ── 구성원(담임 허용 명단) ──
    subscribeMembers(cb, onError) {
      return onSnapshot(membersCol, (snap) => cb(snap.docs.map((d) => ({ email: d.id, ...d.data() }))), (e) => onError?.(e));
    },
    addMember(email, name = '') {
      const id = String(email).trim().toLowerCase();
      return track(setDoc(doc(membersCol, id), { name: String(name).trim().slice(0, 50), addedAt: serverTimestamp() }));
    },
    removeMember(email) { return track(deleteDoc(doc(membersCol, String(email).toLowerCase()))); },

    // ── 학생 ──
    /** 실시간 구독. cb({ students, fromCache, changes:[{type,id,local}] }) */
    subscribeStudents(cb, onError) {
      // 서버가 한 번 답하기 전(메모리 사본뿐일 때)에는 아무것도 넘기지 않는다.
      let serverSeen = false;
      return onSnapshot(studentsCol, { includeMetadataChanges: true }, (snap) => {
        status.fromCache = snap.metadata.fromCache;
        if (!snap.metadata.fromCache) { status.everServer = true; serverSeen = true; }
        emit();
        if (!serverSeen) return;
        cb({
          students: snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }), _local: d.metadata.hasPendingWrites })),
          fromCache: snap.metadata.fromCache,
        });
      }, (e) => onError?.(e));
    },
    /** 칸 하나 저장: 그 필드 하나 + updatedBy·updatedAt(서버 시각)·updatedField 만 updateDoc. */
    updateCell(studentId, field, value) {
      if (!FIELD_KEYS.includes(field)) return Promise.reject(new Error(`없는 칸: ${field}`));
      return track(updateDoc(doc(studentsCol, studentId), {
        [field]: value, updatedBy: myEmail(), updatedAt: serverTimestamp(), updatedField: field,
      }));
    },
    addStudent(cells = {}) {
      const ref = doc(studentsCol);
      return track(setDoc(ref, { ...emptyStudent(), ...cells, updatedBy: myEmail(), updatedAt: serverTimestamp(), updatedField: 'create' })).then(() => ref.id);
    },
    deleteStudent(studentId) { return track(deleteDoc(doc(studentsCol, studentId))); },
    /** 연습용 가상 명단 채우기(합성 자료 136명). writeBatch 는 한 번에 500건까지라 나눠 보낸다. */
    async fillDemo() {
      const list = demoStudents();
      for (let i = 0; i < list.length; i += 400) {
        const batch = writeBatch(db);
        for (const s of list.slice(i, i + 400)) batch.set(doc(studentsCol), { ...s, updatedBy: myEmail(), updatedAt: serverTimestamp(), updatedField: 'create' });
        await track(batch.commit());
      }
      return list.length;
    },
    async clearAll() {
      const snap = await getDocs(studentsCol);
      for (let i = 0; i < snap.docs.length; i += 400) {
        const batch = writeBatch(db);
        for (const d of snap.docs.slice(i, i + 400)) batch.delete(d.ref);
        await track(batch.commit());
      }
      return snap.size;
    },

    // ── 저장 상태 ──
    onStatus(cb) { statusSubs.add(cb); cb({ ...status }); return () => statusSubs.delete(cb); },
  };

  // 에뮬레이터 모드에서만: 시험이 SDK 로 직접 읽기·쓰기를 시도해 볼 수 있게 한다(운영 주소에서는 만들지 않음).
  if (emulator && typeof window !== 'undefined') {
    window.__collabProbe = async (studentId = 'probe-x') => {
      const run = async (fn) => { try { await fn(); return 'ok'; } catch (e) { return String(e?.code ?? e?.message ?? e); } };
      return {
        email: myEmail() || null,
        getRoom: await run(() => getDoc(roomRef).then((s) => { if (!s.exists()) throw Object.assign(new Error('없음'), { code: 'not-found' }); })),
        listStudents: await run(() => getDocs(studentsCol)),
        getStudent: await run(() => getDoc(doc(studentsCol, studentId))),
        updateStudent: await run(() => updateDoc(doc(studentsCol, studentId), { note: '외부인', updatedBy: myEmail(), updatedAt: serverTimestamp(), updatedField: 'note' })),
        listMembers: await run(() => getDocs(membersCol)),
        addSelf: await run(() => setDoc(doc(membersCol, myEmail() || 'nobody@example.com'), { name: '외부인', addedAt: serverTimestamp() })),
      };
    };
  }
  return backend;
}
