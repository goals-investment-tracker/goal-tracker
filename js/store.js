// Data and sign-in layer. Firebase (Auth + Firestore) when config.js is filled in,
// otherwise a local test mode that keeps everything in this browser.
import { firebaseConfig } from '../config.js';

const V = '10.12.2';
const BASE = `https://www.gstatic.com/firebasejs/${V}/`;
export const COLLS = ['goals', 'holdings', 'lumpsums', 'overrides', 'settings', 'navcache'];
export const isConfigured = !!(firebaseConfig && firebaseConfig.apiKey && !/^PASTE/.test(firebaseConfig.apiKey));
export const mode = isConfigured ? 'firebase' : 'local';

export function newId() {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const b = crypto.getRandomValues(new Uint8Array(20)); let s = '';
  for (const x of b) s += a[x % a.length];
  return s;
}
function clean(o) { return JSON.parse(JSON.stringify(o)); }

/* ============================ Firebase ============================ */
let fb = null; // {auth, db, A, F}
async function loadFirebase() {
  if (fb) return fb;
  const [appM, A, F] = await Promise.all([import(BASE + 'firebase-app.js'), import(BASE + 'firebase-auth.js'), import(BASE + 'firebase-firestore.js')]);
  const app = appM.initializeApp(firebaseConfig);
  const auth = A.getAuth(app);
  let db;
  try {
    db = F.initializeFirestore(app, { ignoreUndefinedProperties: true, localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });
  } catch (e) {
    db = F.initializeFirestore(app, { ignoreUndefinedProperties: true });
  }
  fb = { auth, db, A, F };
  return fb;
}

function friendlyAuthError(e) {
  const c = (e && e.code) || '';
  const map = {
    'auth/invalid-credential': 'Email or password is not correct.',
    'auth/wrong-password': 'Email or password is not correct.',
    'auth/user-not-found': 'No account with that email. Create one first.',
    'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.',
    'auth/weak-password': 'Use a password of at least 8 characters.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/network-request-failed': 'No internet connection. Check your network and try again.',
    'auth/popup-closed-by-user': 'Google sign-in window was closed before finishing.',
    'auth/unauthorized-domain': 'This site address is not yet allowed in Firebase. Add it under Authentication > Settings > Authorized domains.',
    'auth/operation-not-allowed': 'This sign-in method, or new sign-ups, are turned off in Firebase.',
    'auth/admin-restricted-operation': 'New sign-ups are turned off for this app.'
  };
  return map[c] || (e && e.message) || 'Something went wrong.';
}

/* ============================ Local test mode ============================ */
const LK = 'gft-local-';
const localListeners = new Set();
function lget(c) { try { return JSON.parse(localStorage.getItem(LK + c) || '{}'); } catch (e) { return {}; } }
function lset(c, v) { localStorage.setItem(LK + c, JSON.stringify(v)); }
function lemit(c) { const docs = Object.entries(lget(c)).map(([id, d]) => ({ id, ...d })); localListeners.forEach(fn => fn(c, docs)); }

/* ============================ Public API ============================ */
export async function onAuth(cb) {
  if (!isConfigured) {
    const u = localStorage.getItem(LK + 'user');
    cb(u ? { uid: 'local', email: u } : null);
    return;
  }
  const { auth, A } = await loadFirebase();
  try { await A.getRedirectResult(auth); } catch (e) { /* surfaced on next attempt */ }
  A.onAuthStateChanged(auth, u => cb(u ? { uid: u.uid, email: u.email || '' } : null));
}
export async function signIn(email, pw) {
  if (!isConfigured) { localStorage.setItem(LK + 'user', email); location.reload(); return; }
  const { auth, A } = await loadFirebase();
  try { await A.signInWithEmailAndPassword(auth, email, pw); } catch (e) { throw new Error(friendlyAuthError(e)); }
}
export async function signUp(email, pw) {
  if (!isConfigured) { localStorage.setItem(LK + 'user', email); location.reload(); return; }
  const { auth, A } = await loadFirebase();
  try { await A.createUserWithEmailAndPassword(auth, email, pw); } catch (e) { throw new Error(friendlyAuthError(e)); }
}
export async function google() {
  if (!isConfigured) { localStorage.setItem(LK + 'user', 'google.user@gmail.com'); location.reload(); return; }
  const { auth, A } = await loadFirebase();
  const p = new A.GoogleAuthProvider();
  try { await A.signInWithPopup(auth, p); }
  catch (e) {
    if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) {
      try { await A.signInWithRedirect(auth, p); return; } catch (e2) { throw new Error(friendlyAuthError(e2)); }
    }
    throw new Error(friendlyAuthError(e));
  }
}
export async function resetPassword(email) {
  if (!isConfigured) return;
  const { auth, A } = await loadFirebase();
  try { await A.sendPasswordResetEmail(auth, email); } catch (e) { throw new Error(friendlyAuthError(e)); }
}
export async function signOutUser() {
  if (!isConfigured) { localStorage.removeItem(LK + 'user'); location.reload(); return; }
  const { auth, A } = await loadFirebase();
  await A.signOut(auth);
}

let uidNow = null; let unsubs = [];
// Calls onChange(collectionName, docs[]) on first load and on every change (from any device).
export async function subscribe(uid, onChange, onError) {
  uidNow = uid; unsubs.forEach(u => u()); unsubs = [];
  if (!isConfigured) {
    localListeners.clear(); localListeners.add(onChange);
    COLLS.forEach(c => lemit(c));
    const onStorage = e => { if (e.key && e.key.startsWith(LK)) { const c = e.key.slice(LK.length); if (COLLS.includes(c)) lemit(c); } };
    window.addEventListener('storage', onStorage);
    unsubs.push(() => window.removeEventListener('storage', onStorage));
    return;
  }
  const { db, F } = await loadFirebase();
  for (const c of COLLS) {
    const u = F.onSnapshot(F.collection(db, 'users', uid, c), { includeMetadataChanges: false },
      snap => onChange(c, snap.docs.map(d => ({ id: d.id, ...d.data() })), snap.metadata),
      err => onError && onError(c, err));
    unsubs.push(u);
  }
}
// ops: [{type:'set'|'del', coll, id, data}]
export async function write(ops) {
  if (!ops.length) return;
  if (!isConfigured) {
    const touched = new Set();
    for (const op of ops) {
      const all = lget(op.coll);
      if (op.type === 'del') delete all[op.id]; else all[op.id] = clean(op.data);
      lset(op.coll, all); touched.add(op.coll);
    }
    touched.forEach(lemit);
    return;
  }
  const { db, F } = await loadFirebase();
  const jobs = [];
  for (let i = 0; i < ops.length; i += 400) {
    const b = F.writeBatch(db);
    for (const op of ops.slice(i, i + 400)) {
      const ref = F.doc(db, 'users', uidNow, op.coll, op.id);
      if (op.type === 'del') b.delete(ref); else b.set(ref, clean(op.data));
    }
    jobs.push(b.commit());
  }
  await Promise.all(jobs);
}
export const put = (coll, id, data) => write([{ type: 'set', coll, id, data }]);
export const del = (coll, id) => write([{ type: 'del', coll, id }]);
