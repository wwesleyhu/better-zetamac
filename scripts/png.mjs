// Minimal PNG encoder + icon drawing, using only node:zlib (no image dependencies).
// PNG layout: 8-byte signature, then chunks [length][type][data][crc32(type+data)].
// IHDR: width, height, bit depth 8, colour type 6 (RGBA), compression 0, filter 0, interlace 0.
// IDAT: zlib-deflated scanlines, each prefixed with filter-type byte 0 (None).
import { deflateSync } from 'node:zlib';

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Encode RGBA pixels (Uint8Array, length w*h*4) as a PNG buffer. */
export function encodePNG(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));

/**
 * App icon: full-bleed deep chrome-blue square with an ivory "×", anti-aliased
 * by 4×4 supersampling. The glyph sits inside the central 60%, so the same
 * image also works as a maskable icon (safe zone is the central 80% circle).
 */
export function drawIcon(size, bg = '#4f7394', fg = '#faf9f5') {
  const [br, bgc, bb] = hex(bg), [fr, fgc, fb] = hex(fg);
  const px = new Uint8Array(size * size * 4);
  const half = 0.2, thick = 0.06; // arm half-extent and half-thickness, as fractions of size
  const SS = 4;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let cover = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const u = (x + (sx + 0.5) / SS) / size - 0.5, v = (y + (sy + 0.5) / SS) / size - 0.5;
      const inBox = Math.abs(u) <= half + thick && Math.abs(v) <= half + thick;
      // Distance to each diagonal, clipped to the arm length along the diagonal.
      const d1 = Math.abs(u - v) / Math.SQRT2, d2 = Math.abs(u + v) / Math.SQRT2;
      const along1 = Math.abs(u + v) / Math.SQRT2, along2 = Math.abs(u - v) / Math.SQRT2;
      const lim = half * Math.SQRT2;
      if (inBox && ((d1 <= thick && along1 <= lim) || (d2 <= thick && along2 <= lim))) cover++;
    }
    const a = cover / (SS * SS), i = (y * size + x) * 4;
    px[i] = Math.round(br + (fr - br) * a);
    px[i + 1] = Math.round(bgc + (fgc - bgc) * a);
    px[i + 2] = Math.round(bb + (fb - bb) * a);
    px[i + 3] = 255;
  }
  return encodePNG(size, size, px);
}
