// Generates the app icons (icons/*.png) with no image library: a tiny PNG encoder
// drawing a flat design (a white "G" on dark green). Run: node tools/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel(x / size, y / size);
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8-bit RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const GREEN = [11, 93, 30], WHITE = [255, 255, 255];

// A "G" (Grocery Billing) inside a unit square: scale < 1 keeps it inside the maskable safe zone.
function design(scale) {
  return (u, v) => {
    const x = (u - 0.5) / scale + 0.5, y = (v - 0.5) / scale + 0.5;
    const dx = x - 0.5, dy = y - 0.5;
    const r = Math.sqrt(dx * dx + dy * dy);
    const ring = r > 0.2 && r < 0.33 && !(dx > 0 && dy > -0.24 && dy < 0.02); // open on the upper right
    const bar = y > 0.48 && y < 0.6 && x > 0.5 && x < 0.83 && r < 0.33;
    const spur = x > 0.71 && x < 0.83 && y > 0.48 && r < 0.33;
    return ring || bar || spur ? WHITE : GREEN;
  };
}

const out = new URL('../icons/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('icon-192.png', out), png(192, design(1)));
writeFileSync(new URL('icon-512.png', out), png(512, design(1)));
writeFileSync(new URL('maskable-512.png', out), png(512, design(0.72)));
console.log('icons written');
