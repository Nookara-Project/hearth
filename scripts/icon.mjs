// build/icon.png: the "IK" square from the title bar (square corners, accent purple). No dependencies.
import zlib from 'node:zlib';
import fs from 'node:fs';
const S = 512;
const bg = [124, 92, 214], fg = [255, 255, 255];
const inBox = (x, y, x0, y0, x1, y1) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
// distance from point to segment, for the K's arms
const seg = (x, y, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay; const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))); return Math.hypot(x - ax - t * dx, y - ay - t * dy); };
const glyph = (x, y) =>
  inBox(x, y, 120, 130, 176, 382) ||                 // I
  inBox(x, y, 236, 130, 292, 382) ||                 // K stem
  seg(x, y, 292, 262, 404, 138) < 30 ||              // K upper arm
  seg(x, y, 300, 246, 410, 376) < 30;                // K lower arm
const px = Buffer.alloc(S * (S * 4 + 1));
for (let y = 0; y < S; y++) {
  px[y * (S * 4 + 1)] = 0;
  for (let x = 0; x < S; x++) {
    let n = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) if (glyph(x + (sx + .5) / 4, y + (sy + .5) / 4) && x < 440) n++;
    const k = n / 16, o = y * (S * 4 + 1) + 1 + x * 4;
    for (let c = 0; c < 3; c++) px[o + c] = Math.round(bg[c] + (fg[c] - bg[c]) * k);
    px[o + 3] = 255;
  }
}
const crc = b => { let c = -1; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; } return (c ^ -1) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
fs.writeFileSync('build/icon.png', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(px)), chunk('IEND', Buffer.alloc(0))]));
console.log('ok');
