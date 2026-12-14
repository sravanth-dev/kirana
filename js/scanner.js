// scanner.js: the camera scan loop (SPEC.md section 2, Scanning).
//
// - Frames are sampled about 5 times a second; a new detect() starts only after the
//   previous one has finished (never two at once).
// - When several codes are in view, the one nearest the centre of the frame wins.
// - A code counts when it arrives, not while it stays: it re-arms only after it has been
//   out of view for 1 s (edge detection plus debouncing).
// - Codes are kept as text; 12-digit UPC-A becomes EAN-13 with a leading 0.
// - The camera pauses after 2 minutes without a scan, and is off whenever the screen
//   is hidden. With ?test=1, window.__scan(code) feeds the same path as the camera.
//
// The pure parts (pickNearest, Rearm) have no DOM and are unit-tested in Node.

import { normalizeCode } from './core.js';
import { getDetectorClass, wantPolyfill } from './detector.js';

export { normalizeCode };

export const INTERVAL_MS = 200;
export const REARM_MS = 1000;
export const IDLE_MS = 2 * 60 * 1000;

function centreOf(b) {
  const r = b.boundingBox;
  if (r && r.width != null) return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  const p = b.cornerPoints || [];
  if (!p.length) return { x: 0, y: 0 };
  let x = 0, y = 0;
  for (const q of p) { x += q.x; y += q.y; }
  return { x: x / p.length, y: y / p.length };
}

// The detected barcode nearest the centre of a w x h frame, or null.
export function pickNearest(barcodes, w, h) {
  let best = null, bestD = Infinity;
  for (const b of barcodes || []) {
    if (!b || b.rawValue == null || b.rawValue === '') continue;
    const c = centreOf(b);
    const dx = c.x - w / 2, dy = c.y - h / 2;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = b; }
  }
  return best;
}

// Edge detector with debounce: hit(code, t) is true when the code arrives, and false
// while it stays in view. A code re-arms once it has been unseen for rearmMs.
export class Rearm {
  constructor(rearmMs) {
    this.rearmMs = rearmMs == null ? REARM_MS : rearmMs;
    this.last = new Map();
  }
  hit(code, t) {
    const prev = this.last.get(code);
    this.last.set(code, t);
    if (this.last.size > 50) {
      for (const [k, v] of this.last) if (t - v > this.rearmMs) this.last.delete(k);
    }
    return prev == null || t - prev > this.rearmMs;
  }
  reset() { this.last.clear(); }
}

// ---- beep and vibrate ----

let audio = null;
export function unlockAudio() {
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch (e) { audio = null; }
}
export function beep(freq) {
  try {
    unlockAudio();
    if (audio) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = freq || 1500;
      g.gain.value = 0.25;
      o.connect(g); g.connect(audio.destination);
      o.start(); o.stop(audio.currentTime + 0.08);
    }
  } catch (e) { /* no sound */ }
  try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) { /* no vibration */ }
}

// ---- the camera loop ----

// opts: { video, onCode(code), onState(state, detail), now }
// state is one of "off", "starting", "scanning", "paused", "error".
export class Scanner {
  constructor(opts) {
    this.video = opts.video;
    this.onCode = opts.onCode;
    this.onState = opts.onState || function () {};
    this.now = opts.now || (() => Date.now());
    this.rearm = new Rearm(REARM_MS);
    this.stream = null;
    this.detector = null;
    this.source = '';
    this.timer = 0;
    this.busy = false;
    this.wanted = false;    // a scanning screen is showing
    this.suspended = false; // a sheet (keypad) is open: detection paused
    this.idleTimer = 0;
    this.state = 'off';
    this.testOffset = 0;
  }

  setState(s, detail) {
    this.state = s;
    this.onState(s, detail);
  }

  async ensureDetector() {
    if (this.detector) return;
    const got = await getDetectorClass(wantPolyfill());
    const formats = await got.Detector.getSupportedFormats();
    this.detector = new got.Detector({ formats: formats });
    this.source = got.source;
  }

  // Called when a scanning screen becomes visible.
  async start() {
    this.wanted = true;
    if (this.stream || document.hidden) return;
    this.setState('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      if (!this.wanted || document.hidden) { stream.getTracks().forEach((t) => t.stop()); return; }
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play().catch(() => {});
      this.setState('scanning');
      this.armIdle();
      this.schedule(0);
      this.ensureDetector().catch((e) => this.setState('error', 'Detector: ' + e.message));
    } catch (e) {
      this.setState('error', e.name === 'NotAllowedError' ? 'Camera not allowed' : 'Camera: ' + (e.message || e.name));
    }
  }

  // Camera off. keepWanted: the screen still shows (idle pause or hidden tab).
  stop(keepWanted) {
    if (!keepWanted) this.wanted = false;
    clearTimeout(this.timer);
    clearTimeout(this.idleTimer);
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.video) this.video.srcObject = null;
    this.setState(keepWanted && this.wanted ? 'paused' : 'off');
  }

  // Pause detection while a sheet is open; the preview keeps running.
  suspend(on) {
    this.suspended = !!on;
    if (!on) this.rearm.reset();
  }

  armIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.stop(true), IDLE_MS);
  }

  onVisibility() {
    if (document.hidden) { if (this.stream) this.stop(true); }
    else if (this.wanted && this.state !== 'paused') this.start();
  }

  schedule(delay) {
    clearTimeout(this.timer);
    if (this.stream) this.timer = setTimeout(() => this.tick(), delay);
  }

  async tick() {
    if (!this.stream) return;
    const v = this.video;
    if (this.busy || this.suspended || !this.detector || v.readyState < 2) { this.schedule(INTERVAL_MS); return; }
    this.busy = true;
    const t0 = performance.now();
    let found = [];
    try { found = await this.detector.detect(v); } catch (e) { found = []; }
    this.busy = false;
    if (!this.suspended) this.handle(found, v.videoWidth, v.videoHeight);
    this.schedule(Math.max(0, INTERVAL_MS - (performance.now() - t0)));
  }

  // One frame's detections. Returns the code that counted, or null.
  handle(found, w, h) {
    const b = pickNearest(found, w, h);
    if (!b) return null;
    const code = normalizeCode(b.rawValue);
    if (!this.rearm.hit(code, this.now() + this.testOffset)) return null;
    if (this.stream) this.armIdle();
    this.onCode(code);
    return code;
  }

  // Test hook: a code arrives in view after having been out of view (hold=true keeps the
  // clock still, as if the packet never left). Same path as the camera.
  feed(code, hold) {
    if (this.suspended) return null;
    if (!hold) this.testOffset += REARM_MS + 500;
    return this.handle([{ rawValue: String(code), boundingBox: { x: 0, y: 0, width: 0, height: 0 } }], 0, 0);
  }
}
