'use strict';
// Draws the app and tray icons (a gold four-point star on deep indigo) as PNG files. Run once:
//   node tools/make-icons.js
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

function png(w, h, px) {
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (b) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
/** Coverage of the four-point star at (x, y) in [-1,1]^2, supersampled 4x4. */
function star(x, y) { const ax = Math.abs(x), ay = Math.abs(y); return Math.sqrt(ax) + Math.sqrt(ay) <= 1 ? 1 : 0; }
function draw(size, { bg }) {
  const px = Buffer.alloc(size * size * 4);
  const r = size * 0.22, S = 4;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let inBg = 0, inStar = 0, inSmall = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const fx = x + (sx + 0.5) / S, fy = y + (sy + 0.5) / S;
      const dx = Math.max(0, Math.abs(fx - size / 2) - (size / 2 - r)), dy = Math.max(0, Math.abs(fy - size / 2) - (size / 2 - r));
      if (dx * dx + dy * dy <= r * r) inBg++;
      inStar += star((fx - size * 0.5) / (size * 0.36), (fy - size * 0.5) / (size * 0.36));
      inSmall += star((fx - size * 0.76) / (size * 0.1), (fy - size * 0.26) / (size * 0.1));
    }
    const a = inBg / (S * S), s = Math.min(1, (inStar + inSmall) / (S * S));
    const i = (y * size + x) * 4;
    // gradient indigo -> violet background, gold star
    const t = (x + y) / (2 * size);
    const bgc = [Math.round(28 + 40 * t), Math.round(22 + 10 * t), Math.round(64 + 50 * t)];
    const gold = [255, Math.round(212 - 30 * (y / size)), Math.round(120 - 40 * (y / size))];
    const baseA = bg ? a : 0;
    const outA = s + baseA * (1 - s);
    for (let k = 0; k < 3; k++) px[i + k] = outA ? Math.round((gold[k] * s + bgc[k] * baseA * (1 - s)) / outA) : 0;
    px[i + 3] = Math.round(outA * 255);
  }
  return png(size, size, px);
}
const dir = path.join(__dirname, '..', 'assets');
fs.writeFileSync(path.join(dir, 'icon.png'), draw(256, { bg: true }));
fs.writeFileSync(path.join(dir, 'tray.png'), draw(32, { bg: false }));
fs.writeFileSync(path.join(dir, 'tray@2x.png'), draw(64, { bg: false }));
console.log('icons written');
