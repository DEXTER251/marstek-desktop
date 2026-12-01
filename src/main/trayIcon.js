'use strict';
const { nativeImage } = require('electron');

const SIZE = 32;

function colorFor(state, soc) {
  if (state === 'offline') return [120, 130, 145];
  if (state === 'charging') return [56, 189, 248];
  if (soc <= 15) return [248, 81, 73];
  if (soc <= 35) return [251, 176, 64];
  return [74, 222, 128];
}

/** Draws a battery glyph whose fill level reflects the SOC (32x32 @2x => 16 logical px). */
function createTrayIcon({ soc = 0, state = 'idle' } = {}) {
  const buf = Buffer.alloc(SIZE * SIZE * 4, 0);
  const [r, g, b] = colorFor(state, soc);
  const set = (x, y, cr, cg, cb, a = 255) => {
    const i = (y * SIZE + x) * 4;
    buf[i] = cb;
    buf[i + 1] = cg;
    buf[i + 2] = cr;
    buf[i + 3] = a;
  };
  const bodyX0 = 6;
  const bodyX1 = 25;
  const bodyY0 = 6;
  const bodyY1 = 30;
  for (let y = bodyY0; y <= bodyY1; y++) {
    for (let x = bodyX0; x <= bodyX1; x++) {
      const edge = x < bodyX0 + 2 || x > bodyX1 - 2 || y < bodyY0 + 2 || y > bodyY1 - 2;
      if (edge) set(x, y, 235, 240, 247);
    }
  }
  for (let y = 2; y < bodyY0; y++) for (let x = 12; x <= 19; x++) set(x, y, 235, 240, 247);

  const innerTop = bodyY0 + 4;
  const innerBottom = bodyY1 - 3;
  const rows = innerBottom - innerTop + 1;
  const filled = state === 'offline' ? 0 : Math.round((Math.max(0, Math.min(100, soc)) / 100) * rows);
  for (let i = 0; i < filled; i++) {
    const y = innerBottom - i;
    for (let x = bodyX0 + 4; x <= bodyX1 - 4; x++) set(x, y, r, g, b);
  }
  return nativeImage.createFromBitmap(buf, { width: SIZE, height: SIZE, scaleFactor: 2 });
}

module.exports = { createTrayIcon };
