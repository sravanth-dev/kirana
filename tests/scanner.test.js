// Phase 5: the scanner's pure parts: nearest-centre pick, re-arm with a fake clock,
// and UPC-A normalisation. scanner.js imports detector.js, which only touches the DOM
// when called, so it loads in Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickNearest, Rearm, normalizeCode, Scanner, REARM_MS } from '../js/scanner.js';

const box = (v, x, y, w = 100, h = 40) => ({ rawValue: v, format: 'code_128', boundingBox: { x, y, width: w, height: h } });

test('pick: the code nearest the centre wins', () => {
  // 1280 x 720 frame, centre (640, 360)
  const a = box('K01', 100, 100);
  const b = box('K02', 600, 340);   // centre (650, 360)
  const c = box('K03', 1100, 600);
  assert.equal(pickNearest([a, b, c], 1280, 720).rawValue, 'K02');
  // K01 centre (150,120): d^2 = 490^2+240^2; K03 centre (1150,620): 510^2+260^2 -> K01 nearer
  assert.equal(pickNearest([c, a], 1280, 720).rawValue, 'K01');
  assert.equal(pickNearest([], 1280, 720), null);
  assert.equal(pickNearest([{ rawValue: '' }], 1280, 720), null);
});

test('pick: works from corner points when there is no bounding box', () => {
  const pts = (cx, cy) => [{ x: cx - 5, y: cy - 5 }, { x: cx + 5, y: cy - 5 }, { x: cx + 5, y: cy + 5 }, { x: cx - 5, y: cy + 5 }];
  const a = { rawValue: 'A', cornerPoints: pts(10, 10) };
  const b = { rawValue: 'B', cornerPoints: pts(320, 240) };
  assert.equal(pickNearest([a, b], 640, 480).rawValue, 'B');
});

test('re-arm: counts on arrival, not while in view; re-arms after 1 s out of view', () => {
  const r = new Rearm(1000);
  let t = 0;
  assert.equal(r.hit('X', t), true);           // arrives
  for (let i = 0; i < 25; i++) {               // held still for 5 s at 5 frames/s
    t += 200;
    assert.equal(r.hit('X', t), false);
  }
  t += 900;                                     // out of view 0.9 s: still the same visit
  assert.equal(r.hit('X', t), false);
  t += 1001;                                    // out of view just over 1 s: counts again
  assert.equal(r.hit('X', t), true);
  assert.equal(r.hit('Y', t), true);            // a different code counts on its own
  r.reset();
  assert.equal(r.hit('X', t + 1), true);
});

test('normalisation: UPC-A to EAN-13, everything else exactly as read', () => {
  assert.equal(normalizeCode('012345678905'), '0012345678905');
  assert.equal(normalizeCode('8901234567890'), '8901234567890');
  assert.equal(normalizeCode('00123'), '00123');
  assert.equal(normalizeCode('K01'), 'K01');
  assert.equal(normalizeCode(' 8901234567890\n'), '8901234567890');
});

test('scanner: frames go through pick, re-arm and normalisation (fake clock)', () => {
  let t = 1000;
  const got = [];
  const s = new Scanner({ video: null, onCode: (c) => got.push(c), now: () => t });
  const frame = [box('K01', 0, 0), box('012345678905', 590, 340)];
  assert.equal(s.handle(frame, 1280, 720), '0012345678905');
  t += 200; assert.equal(s.handle(frame, 1280, 720), null);       // still in view
  t += 200; assert.equal(s.handle([], 1280, 720), null);          // gone
  t += REARM_MS + 1; assert.equal(s.handle(frame, 1280, 720), '0012345678905');
  s.suspend(true);
  assert.equal(s.feed('K02'), null);                              // keypad open: nothing added
  s.suspend(false);
  assert.equal(s.feed('K02'), 'K02');
  assert.equal(s.feed('K02', true), null);                        // held: not again
  assert.equal(s.feed('K02'), 'K02');                             // out of view, back again
  assert.deepEqual(got, ['0012345678905', '0012345678905', 'K02', 'K02']);
});
