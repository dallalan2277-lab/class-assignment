// backend.mjs — Firebase(인증·Firestore)를 아는 유일한 파일.
// 동시 저장·실시간 전달·재연결·재시도는 모두 Firestore SDK 가 한다. 여기서 잠금·판 번호·폴링·충돌 처리를 만들지 않는다.
// - 칸 하나를 고치면 그 필드 하나 + 수정자 표시만 updateDoc 으로 보낸다(문서 전체를 다시 쓰지 않음).
// - 로컬 디스크 캐시(IndexedDB persistence)는 켜지 않는다(기본 메모리 캐시).
import { initializeApp } from 'firebase/app';
import {
  getAuth, connectAuthEmulator, GoogleAuthProvider, signInWithPopup, signInWithCredential, signOut as fbSignOut, onAuthStateChanged,
} from 'firebase/auth';
import {
  getFirestore, connectFirestoreEmulator, doc, collection, getDoc, getDocFromServer, getDocs, getDocsFromServer, setDoc, updateDoc, deleteDoc,
  onSnapshot, serverTimestamp, writeBatch, query, where, runTransaction,
} from 'firebase/firestore';
import { ROOM_ID, EMULATOR, isEmulatorMode, emulatorLoginEmail, activeFirebaseConfig } from './config.mjs';
import { FIELD_KEYS, LIMITS, BASE_FIELD, GROUP_SEPARATE, MARK_KEYS, emptyStudent, demoSheet, relationGroups, relationProblem } from './cells.mjs';

const BATCH_MAX = 400; // writeBatch 는 한 번에 500건까지 — 여유를 둔다
const chunks = (list, n = BATCH_MAX) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
const okClass = (v) => v === null || (Number.isInteger(v) && v >= 1 && v <= LIMITS.classMax);
/** 화면에 그대로 보여 줄 쉬운 문장을 가진 오류(friendlyError 가 문장을 그대로 돌려준다). */
const friendly = (message, cause, extra = {}) => Object.assign(new Error(message), { code: 'friendly', friendly: true, cause, ...extra });
const MUST_TYPES = ['must_separate', 'must_together', GROUP_SEPARATE];

/** 관계 문서 모양(보안 규칙과 같은 필드만). createdBy·createdAt 은 쓰는 쪽에서 붙인다. */
function relationData(rel) {
  const problem = relationProblem(rel);
  if (problem) throw Object.assign(new Error(problem), { code: 'invalid-relation' });
  return {
    type: rel.type, members: rel.members.slice(), note: String(rel.note ?? ''),
    ...(rel.type === 'fixed' ? { classNo: rel.classNo } : {}),
    ...(rel.type === GROUP_SEPARATE ? { splitAt: rel.splitAt } : {}),
  };
}

/** 오류를 쉬운 말로. */
export function friendlyError(e) {
  const code = e?.code ?? '';
  if (e?.friendly) return String(e.message);
  if (code === 'invalid-relation') return String(e.message); // relationProblem 의 쉬운 문장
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
  const relationsCol = collection(db, 'rooms', ROOM_ID, 'relations');
  /** 마지막으로 받은 학생 사본(subscribeStudents) — 바뀐 학생만 쓰거나, 그사이 등급이 들어온 학생을 건너뛸 때 쓴다. */
  let lastStudents = null;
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

  // ── 여러 건 쓰기 도우미 ──
  // 한 batch 는 전부 되거나 전부 안 된다. 400건이 넘어 나눠 보낼 때만 "앞부분만 된" 상태가 생길 수 있어서,
  // 그때는 어디까지 됐는지 알리거나(다시 하면 이어서 되는 일) 넣던 것을 되돌린다(새로 만드는 일).
  /** 나눠 쓰기. write(part) 는 commit Promise. 중간에 실패하면 done/total 을 붙인 쉬운 오류. */
  async function inParts(items, write, what, size = BATCH_MAX) {
    let done = 0;
    for (const part of chunks(items, size)) {
      try { await track(write(part)); } catch (e) {
        if (!done) throw e;
        throw friendly(`${what} ${items.length}건 가운데 ${done}건까지만 저장됐습니다. 인터넷 연결을 확인하고 같은 일을 한 번 더 해 주세요(이미 된 것은 건너뜁니다).`, e, { done, total: items.length });
      }
      done += part.length;
    }
    return done;
  }
  /** 문서 지우기(여러 번 해도 결과가 같다). */
  function removeRefs(refs, what = '지우기') {
    return inParts(refs, (part) => { const b = writeBatch(db); for (const ref of part) b.delete(ref); return b.commit(); }, what);
  }
  /** 새 문서 만들기 [[ref, data]]. 400건 이하는 한 번에(전부 아니면 전무). 나눠 보내다 실패하면 넣던 것을 되돌린다. */
  async function createAll(writes, what) {
    const made = [];
    try {
      for (const part of chunks(writes)) {
        const b = writeBatch(db);
        for (const [ref, data] of part) b.set(ref, data);
        await track(b.commit());
        made.push(...part.map(([ref]) => ref));
      }
    } catch (e) {
      if (!made.length) throw e;
      const undone = await removeRefs(made).then(() => true, () => false);
      throw friendly(undone
        ? `${what} 중간에 멈춰서, 넣던 것을 모두 되돌렸습니다. 인터넷 연결을 확인하고 다시 해 주세요.`
        : `${what} 중간에 멈췄고, 먼저 들어간 ${made.length}건이 표에 남아 있을 수 있습니다. 인터넷 연결을 확인한 뒤 남은 줄을 지우고 다시 해 주세요.`, e, { done: undone ? 0 : made.length, total: writes.length });
    }
    return writes.length;
  }
  const stampCreate = () => ({ updatedBy: myEmail(), updatedAt: serverTimestamp(), updatedField: 'create' });
  /** 서버가 한 번 답하기 전의 사본(메모리에 남은 값)은 넘기지 않는 구독. */
  function serverFirst(target, onNext, onError) {
    let serverSeen = false;
    return onSnapshot(target, { includeMetadataChanges: true }, (snap) => {
      if (!snap.metadata.fromCache) serverSeen = true;
      if (serverSeen) onNext(snap);
    }, (e) => onError?.(e));
  }
  /** 학생 하나를 지울 때 그 학생이 든 관계를 정리하는 쓰기 묶음(관계마다 한 묶음 = 지우기 + 필요하면 다시 만들기). */
  function relationCleanup(studentId, docs) {
    return docs.map((d) => (b) => {
      b.delete(d.ref);
      const r = d.data();
      const rest = Array.isArray(r.members) ? r.members.filter((m) => m !== studentId) : [];
      // '꼭' 관계에 두 명 이상 남으면 남은 학생끼리의 조건은 그대로 지킨다(관계는 수정이 없어 새로 만든다).
      if (!MUST_TYPES.includes(r.type) || rest.length < 2) return;
      // 그룹 대 그룹은 나누는 자리도 다시 센다. 한 그룹이 비면 지킬 조건이 없으므로 모양 검사에 걸려 만들지 않는다.
      const splitAt = r.type === GROUP_SEPARATE ? relationGroups(r)?.[0].filter((m) => m !== studentId).length : undefined;
      let data;
      try { data = relationData({ type: r.type, members: rest, note: r.note, splitAt }); } catch { return; }
      b.set(doc(relationsCol), { ...data, createdBy: myEmail(), createdAt: serverTimestamp() });
    });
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
    /** 방 문서 실시간 구독(제목·담당자·편성 설정). cb(room|null) */
    subscribeRoom(cb, onError) {
      return serverFirst(roomRef, (snap) => cb(snap.exists() ? snap.data({ serverTimestamps: 'estimate' }) : null), onError);
    },
    /** 편성 설정 저장(담당자만 — 보안 규칙이 모양을 검사한다). */
    updateSettings(settings) {
      const s = settings ?? {};
      const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));
      const repair = s.repair ? pick(s.repair, ['sizeTolerance', 'genderTolerance', 'limitAcademic', 'softMoveBudget', 'netTolerance', 'resolvePreferred', 'relieveBurden']) : null;
      const emphasis = s.emphasis ? pick(s.emphasis, ['academic', 'burden', 'net', 'mixing']) : null;
      const clean = { ...pick(s, ['classCount', 'mode', 'scoreKind']), ...(repair ? { repair } : {}), ...(emphasis ? { emphasis } : {}) };
      return track(updateDoc(roomRef, { settings: clean }));
    },

    // ── 관계(꼭/되도록 같은 반·다른 반, 그룹 대 그룹, 새 반 고정) ──
    /** 실시간 구독. cb(relations:[{ id, type, members, classNo?, splitAt?, note, createdBy, createdAt }]) */
    subscribeRelations(cb, onError) {
      return serverFirst(relationsCol, (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }))), onError);
    },
    /** 관계 하나 만들기(구성원 누구나). @returns {Promise<string>} 새 관계 id */
    addRelation(rel) {
      let data;
      try { data = relationData(rel); } catch (e) { return Promise.reject(e); }
      const ref = doc(relationsCol);
      return track(setDoc(ref, { ...data, createdBy: myEmail(), createdAt: serverTimestamp() })).then(() => ref.id);
    },
    /** 관계 지우기(만든 사람 또는 담당자). */
    deleteRelation(id) { return track(deleteDoc(doc(relationsCol, String(id)))); },
    /** 관계 바꾸기 = 한 batch 로 지우고 새로 만들기(관계는 수정하지 않는다). @returns {Promise<string>} 새 관계 id */
    replaceRelation(id, rel) {
      let data;
      try { data = relationData(rel); } catch (e) { return Promise.reject(e); }
      const batch = writeBatch(db);
      const ref = doc(relationsCol);
      batch.delete(doc(relationsCol, String(id)));
      batch.set(ref, { ...data, createdBy: myEmail(), createdAt: serverTimestamp() });
      return track(batch.commit()).then(() => ref.id);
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
        const students = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }), _local: d.metadata.hasPendingWrites }));
        lastStudents = new Map(students.map((s) => [s.id, s]));
        cb({ students, fromCache: snap.metadata.fromCache });
      }, (e) => onError?.(e));
    },
    /** 칸 하나 저장: 그 필드 하나 + updatedBy·updatedAt(서버 시각)·updatedField 만 updateDoc. */
    updateCell(studentId, field, value) {
      if (!FIELD_KEYS.includes(field) && !MARK_KEYS.includes(field)) return Promise.reject(new Error(`없는 칸: ${field}`));
      return track(updateDoc(doc(studentsCol, studentId), {
        [field]: value, updatedBy: myEmail(), updatedAt: serverTimestamp(), updatedField: field,
      }));
    },
    addStudent(cells = {}) {
      const ref = doc(studentsCol);
      return track(setDoc(ref, { ...emptyStudent(), ...cells, updatedBy: myEmail(), updatedAt: serverTimestamp(), updatedField: 'create' })).then(() => ref.id);
    },
    /**
     * 학생 행 지우기(담당자). 그 학생이 든 관계도 함께 정리한다(보통 한 batch).
     * - 지울 관계는 서버에서 읽는다(끊긴 동안의 사본으로 정하지 않는다). 읽지 못하면 아무것도 지우지 않는다.
     * - '꼭 같은 반·꼭 다른 반'에 두 명 이상 남으면 남은 학생끼리의 관계로 다시 만든다(그룹 대 그룹은 두 그룹에 모두 남을 때).
     * - 지우는 사이 다른 선생님이 이 학생에게 건 관계는 지운 뒤 한 번 더 찾아 정리한다.
     */
    async deleteStudent(studentId) {
      const q = query(relationsCol, where('members', 'array-contains', studentId));
      const rels = await track(getDocsFromServer(q)); // 못 읽으면 저장 상태 줄에 이유가 뜬다
      const units = [...relationCleanup(studentId, rels.docs), (b) => b.delete(doc(studentsCol, studentId))]; // 학생은 맨 끝 묶음에서
      await inParts(units, (part) => { const b = writeBatch(db); for (const u of part) u(b); return b.commit(); }, '학생 지우기', BATCH_MAX / 2);
      try {
        const late = await getDocsFromServer(q);
        if (late.size) await inParts(relationCleanup(studentId, late.docs), (part) => { const b = writeBatch(db); for (const u of part) u(b); return b.commit(); }, '관계 정리', BATCH_MAX / 2);
      } catch { /* 학생은 이미 지워졌다. 남은 관계는 계산에서 건너뛰고 화면이 알려 준다 */ }
    },
    /**
     * 새 반 칸 한꺼번에 쓰기(자동 편성 결과 반영 등). { [studentId]: classNo|null }.
     * 마지막으로 받은 표와 값이 같은 학생은 건너뛰고, 문서마다 newClass 한 칸만 쓴다(batch 400건씩).
     * @returns {Promise<number>} 실제로 쓴 학생 수
     */
    async applyNewClasses(map) {
      // 표를 받은 뒤라면: 그사이 지워진 학생은 빼고(없는 문서를 고치면 묶음 전체가 실패한다), 값이 같은 학생도 뺀다.
      const entries = Object.entries(map ?? {}).filter(([id, v]) => okClass(v)
        && !(lastStudents && !lastStudents.has(id))
        && !(lastStudents?.has(id) && lastStudents.get(id).newClass === v));
      await inParts(entries, (part) => {
        const batch = writeBatch(db);
        for (const [id, v] of part) batch.update(doc(studentsCol, id), { newClass: v, updatedBy: myEmail(), updatedAt: serverTimestamp(), updatedField: 'newClass' });
        return batch.commit();
      }, '새 반 반영');
      return entries.length;
    },
    /** 맞교환·이동·되돌리기. 한 묶음 안에서는 전원의 원래 반이 맞을 때만 쓴다. */
    async applyMovesChecked(moves) {
      if (moves.some((m) => !okClass(m.to ?? null))) throw friendly('새 반 번호를 확인해 주세요.');
      if (new Set(moves.map((m) => m.studentId)).size !== moves.length) throw friendly('같은 학생을 두 번 옮길 수 없습니다.');
      let count = 0;
      for (const part of chunks(moves)) {
        let conflicts;
        try {
          conflicts = await track(runTransaction(db, async (tx) => {
            const refs = part.map((m) => doc(studentsCol, m.studentId));
            const snaps = await Promise.all(refs.map((ref) => tx.get(ref)));
            const changed = [];
            snaps.forEach((snap, i) => {
              const missing = !snap.exists();
              const data = missing ? null : snap.data();
              const expected = part[i].from ?? null, actual = data?.newClass ?? null;
              if (missing || actual !== expected) {
                const by = data?.updatedField === 'newClass' ? data.updatedBy ?? '' : '';
                changed.push({ studentId: part[i].studentId, expected, actual, by, missing });
              }
            });
            if (!changed.length) part.forEach((m, i) => {
              tx.update(refs[i], { newClass: m.to ?? null, updatedBy: myEmail(), updatedAt: serverTimestamp(), updatedField: 'newClass' });
            });
            return changed;
          }));
        } catch (e) {
          if (!count) throw e;
          throw friendly(`새 반 ${moves.length}건 가운데 ${count}건까지만 저장됐습니다. 표를 다시 확인해 주세요.`, e, { done: count, total: moves.length });
        }
        if (conflicts.length) return { ok: false, conflicts, ...(moves.length > BATCH_MAX ? { count } : {}) };
        count += part.length;
      }
      return { ok: true, count };
    },
    /** 내가 마지막으로 '0 일반'을 넣은 등급만 빈칸으로 되돌린다. */
    async revertGradeZero(studentIds) {
      const ids = [...new Set(studentIds)];
      let reverted = 0;
      await inParts(ids, async (part) => {
        const changed = await runTransaction(db, async (tx) => {
          const refs = part.map((id) => doc(studentsCol, id));
          const snaps = await Promise.all(refs.map((ref) => tx.get(ref)));
          const me = myEmail();
          let n = 0;
          snaps.forEach((snap, i) => {
            if (!snap.exists()) return;
            const data = snap.data();
            if (data.grade !== 0 || data.updatedBy !== me || data.updatedField !== 'grade') return;
            tx.update(refs[i], { grade: null, updatedBy: me, updatedAt: serverTimestamp(), updatedField: 'grade' });
            n++;
          });
          return n;
        });
        reverted += changed; // 트랜잭션이 재시도돼도 확정된 인원만 센다.
      }, '등급 되돌리기');
      return { reverted, skipped: ids.length - reverted };
    },
    /**
     * 등급을 안 본(빈칸) 학생을 '0 일반'으로. 서버에서 다시 읽어 그사이 다른 선생님이 등급을 넣은 학생은 건너뛴다(트랜잭션).
     * @returns {Promise<number>} 0으로 바꾼 학생 수
     */
    async markGradeZero(studentIds) {
      let changed = 0;
      const ids = [...new Set(studentIds ?? [])];
      let seen = 0;
      for (const part of chunks(ids)) {
        const tracked = track(runTransaction(db, async (tx) => {
          const refs = part.map((id) => doc(studentsCol, id));
          const snaps = [];
          for (const ref of refs) snaps.push(await tx.get(ref));
          let n = 0;
          snaps.forEach((snap, i) => {
            if (!snap.exists() || snap.data().grade !== null) return;
            tx.update(refs[i], { grade: 0, updatedBy: myEmail(), updatedAt: serverTimestamp(), updatedField: 'grade' });
            n += 1;
          });
          return n;
        }));
        try { changed += await tracked; } catch (e) {
          if (!seen) throw e;
          throw friendly(`등급 확인 ${ids.length}명 가운데 ${seen}명까지만 처리됐습니다. 인터넷 연결을 확인하고 한 번 더 눌러 주세요(이미 된 학생은 건너뜁니다).`, e, { done: seen, total: ids.length });
        }
        seen += part.length;
      }
      return changed;
    },
    /**
     * 명단 가져오기(담당자). rows = [{ prevClass, number, name, gender, score?, baseClass?, newClass?, 학생 표시? }] (importSheet.parseForSheet 결과 줄).
     * relations = [{ type, members, splitAt?, classNo?, note? }] 도 함께 넣는다(members 는 rows 의 자리 번호).
     * replace=true 면 지금 있는 학생·관계를 새 명단으로 바꾼다. 기초 반이 있으면 새 반도 기초 반으로 시작한다.
     * 원래 자료를 잃지 않는 순서로 한다:
     *  - 가져올 줄을 먼저 다 만들고(여기서 틀리면 아무것도 안 건드림), 지울 대상은 서버에서 읽는다(못 읽으면 시작 안 함).
     *  - 지우기 + 만들기가 400건 이하면 한 batch(전부 아니면 전무).
     *  - 더 크면 새 명단을 먼저 다 넣은 뒤에야 이전 자료를 지운다. 넣다가 실패하면 넣던 것을 되돌린다.
     * @returns {Promise<number>} 만든 학생 수
     */
    async importStudents(rows, { replace = false, relations = [] } = {}) {
      const list = (rows ?? []).map((r) => {
        const baseClass = okClass(r.baseClass ?? null) ? (r.baseClass ?? null) : null;
        const newClass = okClass(r.newClass ?? null) && r.newClass != null ? r.newClass : baseClass;
        return {
          ...emptyStudent(),
          prevClass: r.prevClass ?? null, number: r.number ?? null, name: String(r.name ?? ''), gender: r.gender ?? '',
          score: typeof r.score === 'number' ? r.score : null,
          ...(baseClass != null ? { [BASE_FIELD.key]: baseClass } : {}),
          ...Object.fromEntries(MARK_KEYS.filter((k) => r[k] === true).map((k) => [k, true])),
          newClass,
        };
      });
      const refs = list.map(() => doc(studentsCol));
      const fresh = [
        ...list.map((s, i) => [refs[i], { ...s, ...stampCreate() }]),
        ...relations.map((r) => [doc(relationsCol), { ...relationData({ ...r, members: r.members.map((i) => refs[i].id) }), createdBy: myEmail(), createdAt: serverTimestamp() }]),
      ];
      if (!replace) { await createAll(fresh, '명단 가져오기'); return list.length; }

      const [snap, rels] = await track(Promise.all([getDocsFromServer(studentsCol), getDocsFromServer(relationsCol)]));
      const old = [...rels.docs, ...snap.docs].map((d) => d.ref);
      if (old.length + fresh.length <= BATCH_MAX) {
        if (!old.length && !fresh.length) return 0;
        const batch = writeBatch(db);
        for (const ref of old) batch.delete(ref);
        for (const [ref, data] of fresh) batch.set(ref, data);
        await track(batch.commit());
        return list.length;
      }
      await createAll(fresh, '명단 가져오기'); // 실패하면 여기서 끝 — 이전 명단은 그대로
      try { await removeRefs(old); } catch {
        try { await removeRefs(old); } catch (e) {
          throw friendly('새 명단은 모두 저장했지만 이전 명단 일부를 지우지 못해, 지금 표에 이전 학생이 섞여 있습니다. 인터넷 연결을 확인한 뒤 \'모두 지우기\'를 누르고 명단을 다시 가져와 주세요.', e, { leftover: true });
        }
      }
      return list.length;
    },
    /**
     * 기초 배정 반영(담당자): 이미 있는 학생에 기초 반·새 반(·성적)을 넣는다. updatedField 'import'.
     * @param {{ id, baseClass, newClass, score? }[]} updates
     */
    async applyBaseRows(updates) {
      const list = (updates ?? []).filter((u) => u && typeof u.id === 'string' && !(lastStudents && !lastStudents.has(u.id)));
      await inParts(list, (part) => {
        const batch = writeBatch(db);
        for (const u of part) {
          batch.update(doc(studentsCol, u.id), {
            [BASE_FIELD.key]: u.baseClass ?? null, newClass: u.newClass ?? null,
            ...(u.score !== undefined ? { score: u.score } : {}),
            updatedBy: myEmail(), updatedAt: serverTimestamp(), updatedField: 'import',
          });
        }
        return batch.commit();
      }, '기초 배정 반영');
      return list.length;
    },
    /**
     * 연습용 가상 명단 채우기(136명의 학교생활 등급·기초 반·새 반과 가상 관계, cells.demoSheet).
     * 학생·관계·석차 설정을 한 번에 넣는다(전부 아니면 전무).
     */
    async fillDemo() {
      const { students: list, relations, classCount } = demoSheet();
      const refs = list.map(() => doc(studentsCol));
      const writes = [
        ...list.map((s, i) => [refs[i], { ...s, ...stampCreate() }]),
        ...relations.map((r) => [doc(relationsCol), {
          ...relationData({ type: r.type, members: r.memberIdx.map((i) => refs[i].id), classNo: r.classNo, note: r.note }),
          createdBy: myEmail(), createdAt: serverTimestamp(),
        }]),
      ];
      await track(runTransaction(db, async (tx) => {
        // 새 방은 기초 배정안 보정으로 시작하고, 기존 방은 다른 편성 기준을 보존한다.
        const settings = (await tx.get(roomRef)).data()?.settings ?? { classCount, mode: 'repair' };
        for (const [ref, data] of writes) tx.set(ref, data);
        tx.update(roomRef, { settings: { ...settings, scoreKind: 'rank' } });
      }));
      return list.length;
    },
    /** 모두 지우기(담당자): 학생과 관계. 지울 대상은 서버에서 읽는다(못 읽으면 아무것도 안 지움). @returns {Promise<number>} 지운 학생 수 */
    async clearAll() {
      const [snap, rels] = await track(Promise.all([getDocsFromServer(studentsCol), getDocsFromServer(relationsCol)]));
      await removeRefs([...rels.docs, ...snap.docs].map((d) => d.ref), '모두 지우기');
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
        listRelations: await run(() => getDocs(relationsCol)),
        addRelation: await run(() => setDoc(doc(relationsCol), { type: 'must_separate', members: [studentId, `${studentId}-2`], note: '', createdBy: myEmail(), createdAt: serverTimestamp() })),
        updateSettings: await run(() => updateDoc(roomRef, { settings: { classCount: 5, mode: 'full', scoreKind: 'rank' } })),
      };
    };
  }
  return backend;
}
