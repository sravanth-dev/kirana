// sync.js: keep two or three phones in step through Firebase (Cloud Firestore), with
// no server of our own.
//
// Each phone still works on its own database, offline or not. Every record a phone
// makes (a bill, a purchase, an undo, an item change) is a document in Firestore at
// shops/{account}/events/{record uid}, where {account} is the signed-in Google account's
// Firebase id. So one Google account is one shop: every phone signed in with the same
// account shares the same records, and another account sees none of them. Firestore's
// rules (firestore.rules) let an account read and add only its own records, and never
// change one, so the shared log is append-only just like the one on each phone. Syncing is:
//   1. upload: this phone's records it has not sent yet (a cursor on local seq);
//   2. download: every record added after the last one fetched (a cursor on the
//      server's arrival time "at"), merged into the phone's database by db.mergeRemote.
//
// Sign-in: Google's "Sign in with Google" button gives an ID token once; Firebase's
// REST API turns it into a refresh token that keeps working, so after that one sign-in
// the phone syncs by itself whenever the app is open and online.

import * as CONFIG from './config.js';
import { loadGis } from './drive.js';
import { uuid } from './db.js';

const FB = CONFIG.FIREBASE || {};
const PAGE = 300;
const LS = {
  auth: 'kirana.sync.auth', up: 'kirana.sync.up', down: 'kirana.sync.down', last: 'kirana.sync.last', dev: 'kirana.dev',
};

export function syncEnabled() {
  return !!(CONFIG.GOOGLE_CLIENT_ID && FB.apiKey && FB.projectId);
}

// This phone's short id, stamped on its records. Made once, kept in localStorage.
export function deviceId() {
  let d = localStorage.getItem(LS.dev);
  if (!d) {
    d = uuid().replace(/-/g, '').slice(0, 10);
    localStorage.setItem(LS.dev, d);
  }
  return d;
}

// ---- status, for the Today screen and the banner ----

export const status = { state: 'off', email: '', last: Number(localStorage.getItem(LS.last) || 0), waiting: 0, error: '' };
const listeners = [];
export function onSyncStatus(fn) { listeners.push(fn); }
function emit() { for (const fn of listeners) { try { fn(status); } catch (e) { /* a screen failed to draw: not sync's problem */ } } }

function savedAuth() {
  try { return JSON.parse(localStorage.getItem(LS.auth) || 'null'); } catch (e) { return null; }
}
export function signedInEmail() {
  const a = savedAuth();
  return a ? a.email : '';
}

class SyncError extends Error {
  constructor(message, kind) { super(message); this.kind = kind; }
}

// ---- sign-in ----

let idToken = null;
let idTokenExpires = 0;

async function postJson(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || ('Sign-in failed (' + r.status + ')'));
  return j;
}

async function signInWithGoogleCredential(credential) {
  const r = await postJson('https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=' + FB.apiKey, {
    postBody: 'id_token=' + encodeURIComponent(credential) + '&providerId=google.com',
    requestUri: location.origin + '/',
    returnSecureToken: true,
    returnIdpCredential: true,
  });
  localStorage.setItem(LS.auth, JSON.stringify({ refresh: r.refreshToken, email: r.email || '', uid: r.localId }));
  idToken = r.idToken;
  idTokenExpires = Date.now() + Number(r.expiresIn || 3600) * 1000;
  status.email = r.email || '';
  status.state = 'idle';
  status.error = '';
  emit();
}

async function getIdToken() {
  if (idToken && Date.now() < idTokenExpires - 60000) return idToken;
  const a = savedAuth();
  if (!a) throw new SyncError('Not signed in', 'signed-out');
  const r = await fetch('https://securetoken.googleapis.com/v1/token?key=' + FB.apiKey, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(a.refresh),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 400 || r.status === 403) {
    signOut(); // the sign-in was withdrawn (account removed, password changed): sign in again
    throw new SyncError('Signed out: sign in again', 'signed-out');
  }
  if (!r.ok) throw new Error('Could not renew the sign-in (' + r.status + ')');
  idToken = j.id_token;
  idTokenExpires = Date.now() + Number(j.expires_in || 3600) * 1000;
  if (j.refresh_token && j.refresh_token !== a.refresh) {
    a.refresh = j.refresh_token;
    localStorage.setItem(LS.auth, JSON.stringify(a));
  }
  return idToken;
}

// Draw Google's "Sign in with Google" button into el. done(error) runs after sign-in.
export function renderSignInButton(el, done) {
  loadGis().then(() => {
    window.google.accounts.id.initialize({
      client_id: CONFIG.GOOGLE_CLIENT_ID,
      callback: (resp) => {
        signInWithGoogleCredential(resp.credential).then(() => done(null), (e) => done(e));
      },
    });
    window.google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', text: 'signin_with', width: 280 });
  }, (e) => done(e));
}

export function signOut() {
  localStorage.removeItem(LS.auth);
  idToken = null;
  status.email = '';
  status.state = syncEnabled() ? 'signed-out' : 'off';
  emit();
}

// ---- Firestore REST ----

const DOCS = () => 'https://firestore.googleapis.com/v1/projects/' + FB.projectId + '/databases/(default)/documents';
const NAME = (path) => 'projects/' + FB.projectId + '/databases/(default)/documents/' + path;

// The signed-in account's shop, and the upload/download cursors for it (kept per account,
// so signing in with another account starts that shop's cursors from the beginning).
function shop() {
  const a = savedAuth();
  if (!a || !a.uid) throw new SyncError('Not signed in', 'signed-out');
  return 'shops/' + a.uid;
}
function cursorKey(k) {
  const a = savedAuth();
  return k + '.' + (a && a.uid ? a.uid : '');
}
const DENIED = 'Firebase refused this account. The rules in Firebase need updating (see HANDOFF.md).';
// Firebase's own words and the step that failed, so a screenshot of the phone says what went wrong.
const why = (step, msg) => ' [' + step + ': ' + String(msg || 'no reason given').slice(0, 200) + ']';

async function firestore(method, url, body, step) {
  const t = await getIdToken();
  const r = await fetch(url, {
    method: method,
    headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) idToken = null;
  const msg = (j.error && j.error.message) || '';
  if (r.status === 403) throw new SyncError(DENIED + why(step, msg), 'denied');
  if (r.status === 404 && method === 'GET') return null;
  if (!r.ok) {
    const err = new Error('Firebase error ' + r.status + why(step, msg));
    const code = (j.error && j.error.status) || '';
    err.exists = code === 'ALREADY_EXISTS' || code === 'FAILED_PRECONDITION' || r.status === 409;
    throw err;
  }
  return j;
}

// A record as a Firestore document: a few readable fields, and the whole record as JSON
// (so integers, nulls and nested bill lines come back exactly as they went).
function encode(e) {
  const copy = Object.assign({}, e);
  copy.oseq = e.oseq != null ? e.oseq : e.seq;
  delete copy.seq;
  delete copy.via;
  return {
    uid: { stringValue: e.uid },
    dev: { stringValue: e.dev || '' },
    type: { stringValue: e.type },
    ts: { integerValue: String(e.ts) },
    j: { stringValue: JSON.stringify(copy) },
  };
}

async function upload(K) {
  const UP = cursorKey(LS.up);
  const base = shop();
  let up = Number(localStorage.getItem(UP) || 0);
  for (;;) {
    const page = await K.eventsAfter(up, PAGE);
    if (!page.events.length) {
      if (page.last > up) localStorage.setItem(UP, String(page.last));
      return;
    }
    const writes = page.events.map((e) => ({
      update: { name: NAME(base + '/events/' + e.uid), fields: encode(e) },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }],
    }));
    // commit, not batchWrite: the real Firestore refused every batchWrite from the phones
    // ("Missing or insufficient permissions") even with rules that allow the writes; Firebase's
    // own web library uses commit. A commit is all or nothing, so when some of these
    // records were already sent (the answer was lost last time), send them one at a time and
    // skip the ones that are there.
    try {
      await firestore('POST', DOCS() + ':commit', { writes: writes }, 'upload');
    } catch (e) {
      if (!e.exists) throw e;
      for (let i = 0; i < writes.length; i++) {
        try {
          await firestore('POST', DOCS() + ':commit', { writes: [writes[i]] }, 'upload ' + page.events[i].type);
        } catch (e1) {
          if (!e1.exists) {
            if (i > 0) localStorage.setItem(UP, String(page.events[i - 1].seq));
            throw e1;
          }
        }
      }
    }
    up = page.last;
    localStorage.setItem(UP, String(up));
    if (page.events.length < PAGE) return;
  }
}

async function download(K) {
  const DOWN = cursorKey(LS.down);
  const base = shop();
  let cur = null;
  try { cur = JSON.parse(localStorage.getItem(DOWN) || 'null'); } catch (e) { cur = null; }
  const out = { added: 0, outOfOrder: false };
  for (;;) {
    const q = {
      from: [{ collectionId: 'events' }],
      orderBy: [{ field: { fieldPath: 'at' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: PAGE,
    };
    if (cur) q.startAt = { values: [{ timestampValue: cur.at }, { referenceValue: cur.name }], before: false };
    const rows = await firestore('POST', DOCS() + '/' + base + ':runQuery', { structuredQuery: q }, 'download');
    const docs = (rows || []).filter((row) => row.document).map((row) => row.document);
    if (!docs.length) return out;
    const r = await K.mergeRemote(docs.map((d) => JSON.parse(d.fields.j.stringValue)));
    out.added += r.added;
    if (r.outOfOrder) out.outOfOrder = true;
    const last = docs[docs.length - 1];
    cur = { at: last.fields.at.timestampValue, name: last.name };
    localStorage.setItem(DOWN, JSON.stringify(cur));
    if (docs.length < PAGE) return out;
  }
}

async function countWaiting(K) {
  const page = await K.eventsAfter(Number(localStorage.getItem(cursorKey(LS.up)) || 0), 1000);
  return page.events.length;
}

// ---- one sync, never two at once ----

let running = null;
let again = false;

// Resolves with { added, outOfOrder } (records that came from other phones), or null.
export function syncNow(K) {
  if (!syncEnabled()) return Promise.resolve(null);
  if (!savedAuth()) { status.state = 'signed-out'; emit(); return Promise.resolve(null); }
  if (running) { again = true; return running; }
  running = (async () => {
    const result = { added: 0, outOfOrder: false };
    status.email = signedInEmail();
    try {
      if (!navigator.onLine) throw new SyncError('No internet: will sync when it is back', 'offline');
      status.state = 'syncing';
      emit();
      do {
        again = false;
        await K.seedItemEvents();
        await upload(K);
        const r = await download(K);
        result.added += r.added;
        if (r.outOfOrder) result.outOfOrder = true;
      } while (again);
      status.last = Date.now();
      localStorage.setItem(LS.last, String(status.last));
      status.state = 'idle';
      status.error = '';
    } catch (e) {
      status.state = e.kind || 'error';
      status.error = e.message;
    }
    try { status.waiting = await countWaiting(K); } catch (e) { /* leave the old count */ }
    running = null;
    emit();
    return result;
  })();
  return running;
}

// ---- automatic sync: on start, every 30 s while the app is on screen, when the
// internet comes back, and a moment after this phone saves something ----

let timer = 0;
let soonTimer = 0;
let ctx = null;

export function startAutoSync(K, onResult) {
  ctx = { K: K, onResult: onResult };
  status.email = signedInEmail();
  status.state = !syncEnabled() ? 'off' : (status.email ? 'idle' : 'signed-out');
  if (!syncEnabled()) return;
  const run = () => {
    if (document.visibilityState === 'hidden') return;
    syncNow(K).then((r) => { if (r && onResult) onResult(r); });
  };
  clearInterval(timer);
  timer = setInterval(run, 30000);
  window.addEventListener('online', run);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') run(); });
  run();
}

// Call after this phone saves anything: sends it within a couple of seconds.
export function syncSoon(delay) {
  if (!ctx || !syncEnabled() || !savedAuth()) return;
  clearTimeout(soonTimer);
  soonTimer = setTimeout(() => {
    syncNow(ctx.K).then((r) => { if (r && ctx.onResult) ctx.onResult(r); });
  }, delay == null ? 1500 : delay);
}
