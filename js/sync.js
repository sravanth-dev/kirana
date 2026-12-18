// sync.js: keep two or three phones in step through Firebase (Cloud Firestore), with
// no server of our own.
//
// Each phone still works on its own database, offline or not. Every record a phone
// makes (a bill, a purchase, an undo, an item change) is a document in Firestore's
// "events" collection, named by the record's uid. Firestore's rules (firestore.rules)
// let only the shop's people read them and only ever add new ones, so the shared log is
// append-only just like the one on each phone. Syncing is:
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

async function firestore(method, url, body) {
  const t = await getIdToken();
  const r = await fetch(url, {
    method: method,
    headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) idToken = null;
  if (r.status === 403) throw new SyncError(status.email + ' is not allowed in this shop. Ask the owner to add it.', 'denied');
  if (r.status === 404 && method === 'GET') return null;
  if (!r.ok) throw new Error((j.error && j.error.message) || ('Firebase error ' + r.status));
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
  let up = Number(localStorage.getItem(LS.up) || 0);
  for (;;) {
    const page = await K.eventsAfter(up, PAGE);
    if (!page.events.length) {
      if (page.last > up) localStorage.setItem(LS.up, String(page.last));
      return;
    }
    const writes = page.events.map((e) => ({
      update: { name: NAME('events/' + e.uid), fields: encode(e) },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }],
    }));
    const r = await firestore('POST', DOCS() + ':batchWrite', { writes: writes });
    const st = r.status || [];
    for (let i = 0; i < page.events.length; i++) {
      const code = (st[i] && st[i].code) || 0;
      // 0 saved; 6 or 9: already there (sent before, but the answer was lost)
      if (code === 0 || code === 6 || code === 9) continue;
      if (i > 0) localStorage.setItem(LS.up, String(page.events[i - 1].seq));
      if (code === 7) throw new SyncError(status.email + ' is not allowed in this shop. Ask the owner to add it.', 'denied');
      throw new Error((st[i] && st[i].message) || ('Upload failed (' + code + ')'));
    }
    up = page.last;
    localStorage.setItem(LS.up, String(up));
    if (page.events.length < PAGE) return;
  }
}

async function download(K) {
  let cur = null;
  try { cur = JSON.parse(localStorage.getItem(LS.down) || 'null'); } catch (e) { cur = null; }
  const out = { added: 0, outOfOrder: false };
  for (;;) {
    const q = {
      from: [{ collectionId: 'events' }],
      orderBy: [{ field: { fieldPath: 'at' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: PAGE,
    };
    if (cur) q.startAt = { values: [{ timestampValue: cur.at }, { referenceValue: cur.name }], before: false };
    const rows = await firestore('POST', DOCS() + ':runQuery', { structuredQuery: q });
    const docs = (rows || []).filter((row) => row.document).map((row) => row.document);
    if (!docs.length) return out;
    const r = await K.mergeRemote(docs.map((d) => JSON.parse(d.fields.j.stringValue)));
    out.added += r.added;
    if (r.outOfOrder) out.outOfOrder = true;
    const last = docs[docs.length - 1];
    cur = { at: last.fields.at.timestampValue, name: last.name };
    localStorage.setItem(LS.down, JSON.stringify(cur));
    if (docs.length < PAGE) return out;
  }
}

async function countWaiting(K) {
  const page = await K.eventsAfter(Number(localStorage.getItem(LS.up) || 0), 1000);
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

// ---- the shop's people (Firestore document config/members; only the owner may change it) ----

export async function getMembers() {
  const d = await firestore('GET', DOCS() + '/config/members');
  const vals = d && d.fields && d.fields.emails && d.fields.emails.arrayValue && d.fields.emails.arrayValue.values;
  return (vals || []).map((v) => v.stringValue);
}

export async function setMembers(emails) {
  const clean = [];
  for (const e of emails) {
    const x = String(e || '').trim().toLowerCase();
    if (x && clean.indexOf(x) < 0) clean.push(x);
  }
  try {
    await firestore('PATCH', DOCS() + '/config/members?updateMask.fieldPaths=emails', {
      fields: { emails: { arrayValue: clean.length ? { values: clean.map((x) => ({ stringValue: x })) } : {} } },
    });
  } catch (e) {
    if (e.kind === 'denied') throw new Error('Only the shop owner can change this list');
    throw e;
  }
  return clean;
}
