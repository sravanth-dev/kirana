// drive.js: backup to and restore from the shop's own Google Drive.
//
// Sign-in uses Google Identity Services (the "token model"): one tap opens Google's small
// sign-in window, which closes itself after the first time, and returns an access token
// that lasts about an hour. The app has no server, so Google requires that tap; there is
// no silent background backup.
//
// Scope drive.file: the app sees only the files it made itself (the "Kirana backups"
// folder and its backups), never anything else in that Drive.
// Each backup is a new .txt file of JSON, the same format as BACKUP file downloads.
// After each upload the app moves all but the newest KEEP backups to Drive's trash.

import { GOOGLE_CLIENT_ID } from './config.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS = 'https://accounts.google.com/gsi/client';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'Kirana backups';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
export const KEEP = 30;

export function driveEnabled() {
  return !!GOOGLE_CLIENT_ID;
}

// ---- sign-in ----

let gisLoading = null;
function loadGis() {
  if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
  if (!gisLoading) {
    gisLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = GIS;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisLoading = null; reject(new Error('Could not reach Google. Check the internet.')); };
      document.head.appendChild(s);
    });
  }
  return gisLoading;
}

// Load Google's sign-in script early, so the tap opens the window at once
// (a sign-in window may only open within a few seconds of a tap).
export function preloadGoogle() {
  if (driveEnabled() && navigator.onLine) loadGis().catch(() => {});
}

let token = null;
let tokenExpires = 0;
let tokenClient = null;
let onToken = null;
let onTokenError = null;

// Call this first thing in a tap handler.
export async function getToken() {
  if (token && Date.now() < tokenExpires - 60000) return token;
  if (!navigator.onLine) throw new Error('No internet');
  await loadGis();
  return new Promise((resolve, reject) => {
    onToken = (r) => {
      if (r && r.access_token) {
        token = r.access_token;
        tokenExpires = Date.now() + Number(r.expires_in || 3600) * 1000;
        localStorage.setItem('kirana.driveConsent', '1');
        resolve(token);
      } else {
        reject(new Error('Google sign-in failed: ' + ((r && (r.error_description || r.error)) || 'no token')));
      }
    };
    onTokenError = (e) => {
      const type = e && e.type;
      reject(new Error(type === 'popup_closed' ? 'Google sign-in was closed'
        : type === 'popup_failed_to_open' ? 'Google sign-in window was blocked: tap again'
        : 'Google sign-in failed' + (type ? ': ' + type : '')));
    };
    if (!tokenClient) {
      tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: SCOPE,
        callback: (r) => onToken && onToken(r),
        error_callback: (e) => onTokenError && onTokenError(e),
      });
    }
    tokenClient.requestAccessToken({ prompt: localStorage.getItem('kirana.driveConsent') ? '' : 'consent' });
  });
}

// ---- Drive REST calls ----

async function api(url, opts) {
  const o = opts || {};
  const headers = Object.assign({ Authorization: 'Bearer ' + token }, o.headers || {});
  const r = await fetch(url, Object.assign({}, o, { headers: headers }));
  if (r.status === 401) { token = null; throw new Error('Google sign-in expired: tap again'); }
  if (!r.ok) {
    let msg = '';
    try { msg = (await r.json()).error.message; } catch (e) { /* no JSON body */ }
    const err = new Error('Google Drive error ' + r.status + (msg ? ': ' + msg : ''));
    err.status = r.status;
    throw err;
  }
  return r;
}

function q(s) { return encodeURIComponent(s); }

async function findFolder() {
  const query = "name='" + FOLDER + "' and mimeType='" + FOLDER_TYPE + "' and trashed=false";
  const r = await (await api(API + '?q=' + q(query) + '&fields=files(id)&spaces=drive')).json();
  return r.files && r.files.length ? r.files[0].id : null;
}

async function folderId(create) {
  let id = localStorage.getItem('kirana.driveFolder');
  if (id) return id;
  id = await findFolder();
  if (!id && create) {
    const r = await api(API + '?fields=id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: FOLDER, mimeType: FOLDER_TYPE }),
    });
    id = (await r.json()).id;
  }
  if (id) localStorage.setItem('kirana.driveFolder', id);
  return id;
}

async function listBackups(folder, n) {
  const query = "'" + folder + "' in parents and trashed=false";
  const r = await (await api(API + '?q=' + q(query) + '&orderBy=createdTime desc&pageSize=' + n +
    '&fields=files(id,name,createdTime,size)&spaces=drive')).json();
  return r.files || [];
}

async function upload(folder, name, text) {
  const boundary = 'kirana' + Date.now();
  const meta = { name: name, mimeType: 'text/plain', parents: [folder] };
  const body = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) +
    '\r\n--' + boundary + '\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n' + text + '\r\n--' + boundary + '--';
  const r = await api(UPLOAD + '?uploadType=multipart&fields=id,name', {
    method: 'POST',
    headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
    body: body,
  });
  return r.json();
}

// Upload one backup. Call getToken() first, from the tap.
// Returns { id, name, trashed } where trashed counts old backups moved to the trash.
export async function uploadBackup(name, text) {
  let folder = await folderId(true);
  let file;
  try {
    file = await upload(folder, name, text);
  } catch (e) {
    if (e.status !== 404) throw e;
    localStorage.removeItem('kirana.driveFolder'); // the folder was deleted: make a new one
    folder = await folderId(true);
    file = await upload(folder, name, text);
  }
  let trashed = 0;
  try {
    const all = await listBackups(folder, 100);
    for (const f of all.slice(KEEP)) {
      await api(API + '/' + f.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
      trashed++;
    }
  } catch (e) { /* tidying up is optional; the backup itself is done */ }
  localStorage.setItem('kirana.lastDriveBackup', String(Date.now()));
  return { id: file.id, name: file.name, trashed: trashed };
}

// The newest backup in Drive, or null. Call getToken() first, from the tap.
export async function latestBackup() {
  const folder = await folderId(false);
  if (!folder) return null;
  const files = await listBackups(folder, 1);
  return files[0] || null;
}

export async function downloadBackup(id) {
  const r = await api(API + '/' + id + '?alt=media');
  return r.text();
}
