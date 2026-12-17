import { deflateSync } from 'node:zlib';

export interface WireframeNode {
  id: string;
  label: string;
  x: number;
  y: number;
  support: string;
}

export interface WireframeMember {
  startNodeId: string;
  endNodeId: string;
}

export interface WireframeLoad {
  kind: 'nodal' | 'point' | 'distributed' | 'moment';
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  fx?: number;
  fy?: number;
  dirX?: number;
  dirY?: number;
  mag?: number;
  mag2?: number;
  placeBelow?: boolean;
}

const FONT_3X5: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '-': ['000', '000', '111', '000', '000'],
  '+': ['000', '010', '111', '010', '000'],
  '.': ['000', '000', '000', '000', '010'],
  ':': ['000', '010', '000', '010', '000'],
  '/': ['001', '001', '010', '100', '100'],
  '\\': ['100', '100', '010', '001', '001'],
  '=': ['000', '111', '000', '111', '000'],
  ' ': ['000', '000', '000', '000', '000'],
  'k': ['100', '101', '110', '101', '101'],
  'm': ['000', '111', '111', '101', '101'],
  'n': ['000', '110', '101', '101', '101'],
  'A': ['010', '101', '111', '101', '101'],
  'B': ['110', '101', '110', '101', '110'],
  'C': ['011', '100', '100', '100', '011'],
  'D': ['110', '101', '101', '101', '110'],
  'E': ['111', '100', '110', '100', '111'],
  'F': ['111', '100', '110', '100', '100'],
  'G': ['011', '100', '101', '101', '011'],
  'H': ['101', '101', '111', '101', '101'],
  'I': ['111', '010', '010', '010', '111'],
  'J': ['001', '001', '001', '101', '010'],
  'K': ['101', '101', '110', '101', '101'],
  'L': ['100', '100', '100', '100', '111'],
  'M': ['101', '111', '111', '101', '101'],
  'N': ['101', '111', '111', '111', '101'],
  'O': ['010', '101', '101', '101', '010'],
  'P': ['110', '101', '110', '100', '100'],
  'Q': ['010', '101', '101', '011', '001'],
  'R': ['110', '101', '110', '101', '101'],
  'S': ['011', '100', '010', '001', '110'],
  'T': ['111', '010', '010', '010', '010'],
  'U': ['101', '101', '101', '101', '111'],
  'V': ['101', '101', '101', '101', '010'],
  'W': ['101', '101', '111', '111', '101'],
  'X': ['101', '101', '010', '101', '101'],
  'Y': ['101', '101', '010', '010', '010'],
  'Z': ['111', '001', '010', '100', '111'],
};

// Precomputed CRC32 table for PNG chunk checksums
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

export function renderWireframePngBase64(
  nodes: WireframeNode[],
  members: WireframeMember[],
  loads: WireframeLoad[] = [],
  width = 680,
  height = 680
): string {
  const raw = Buffer.alloc(height * (1 + width * 3), 255);
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // filter byte
  }

  const setPixel = (x: number, y: number, r: number, g: number, b: number) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return;
    const offset = iy * (1 + width * 3) + 1 + ix * 3;
    raw[offset] = r;
    raw[offset + 1] = g;
    raw[offset + 2] = b;
  };

  const drawThickPixel = (x: number, y: number, radius: number, r: number, g: number, b: number) => {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy <= radius * radius + 0.3) {
          setPixel(x + dx, y + dy, r, g, b);
        }
      }
    }
  };

  const drawLine = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    r: number,
    g: number,
    b: number
  ) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      drawThickPixel(x0 + dx * t, y0 + dy * t, radius, r, g, b);
    }
  };

  const drawText = (text: string, x: number, y: number, scalePx: number, r: number, g: number, b: number) => {
    let cursorX = Math.round(x);
    for (const ch of text) {
      const glyph = FONT_3X5[ch] ?? FONT_3X5[ch.toUpperCase()];
      if (!glyph) {
        cursorX += scalePx * 3;
        continue;
      }
      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 3; col++) {
          if (glyph[row][col] === '1') {
            for (let sy = 0; sy < scalePx; sy++) {
              for (let sx = 0; sx < scalePx; sx++) {
                setPixel(cursorX + col * scalePx + sx, y + row * scalePx + sy, r, g, b);
              }
            }
          }
        }
      }
      cursorX += scalePx * 4;
    }
  };

  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  const minX = xs.length ? Math.min(...xs) : 0;
  const maxX = xs.length ? Math.max(...xs) : 6;
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxY = ys.length ? Math.max(...ys) : 4;
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);

  const pad = 88;
  const drawW = width - pad * 2;
  const drawH = height - pad * 2;
  const scale = Math.min(drawW / spanX, drawH / spanY);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const toX = (x: number) => width / 2 + (x - midX) * scale;
  const toY = (y: number) => height / 2 - (y - midY) * scale;

  // Slope legend in top margin
  drawLine(24, 22, 48, 22, 2, 37, 99, 235);
  drawText('= \\', 54, 17, 2, 37, 99, 235);
  drawLine(120, 22, 144, 22, 2, 234, 88, 12);
  drawText('= /', 150, 17, 2, 234, 88, 12);

  // Compute node degree so disconnected nodes stand out visually in Verification Pass
  const degreeMap = new Map<string, number>();
  for (const n of nodes) degreeMap.set(n.id, 0);
  for (const m of members) {
    degreeMap.set(m.startNodeId, (degreeMap.get(m.startNodeId) ?? 0) + 1);
    degreeMap.set(m.endNodeId, (degreeMap.get(m.endNodeId) ?? 0) + 1);
  }
  const isolatedNodesCount = nodes.filter((n) => (degreeMap.get(n.id) ?? 0) === 0).length;
  if (isolatedNodesCount > 0) {
    drawText(`MISSING BARS: ${isolatedNodesCount}`, 260, 17, 2, 220, 38, 38);
  }

  // Light coordinate grid every 1m or 2m
  const step = Math.max(spanX, spanY) > 12 ? 2 : 1;
  for (let gx = Math.floor(minX); gx <= Math.ceil(maxX); gx += step) {
    const sx = toX(gx);
    drawLine(sx, pad - 14, sx, height - pad + 14, 0, 226, 232, 240);
    drawText(String(gx), sx - 4, height - pad + 20, 2, 100, 116, 139);
  }
  for (let gy = Math.floor(minY); gy <= Math.ceil(maxY); gy += step) {
    const sy = toY(gy);
    drawLine(pad - 14, sy, width - pad + 14, sy, 0, 226, 232, 240);
    drawText(String(gy), pad - 34, sy - 5, 2, 100, 116, 139);
  }

  // Draw members: highlight interior/slanted diagonals by slope (\ Blue vs / Orange)
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  for (const m of members) {
    const n1 = nodeMap.get(m.startNodeId);
    const n2 = nodeMap.get(m.endNodeId);
    if (!n1 || !n2) continue;
    const dx = n2.x - n1.x;
    const dy = n2.y - n1.y;
    const isSlanted = Math.abs(dx) > 0.15 && Math.abs(dy) > 0.15;
    if (isSlanted) {
      const isBackslash = dx * dy < 0;
      const [r, g, b] = isBackslash ? [37, 99, 235] : [234, 88, 12];
      drawLine(toX(n1.x), toY(n1.y), toX(n2.x), toY(n2.y), 2, r, g, b);
    } else {
      drawLine(toX(n1.x), toY(n1.y), toX(n2.x), toY(n2.y), 1, 15, 23, 42);
    }
  }

  // Draw supports, joints & labels
  for (const n of nodes) {
    const sx = toX(n.x);
    const sy = toY(n.y);
    const isIsolated = (degreeMap.get(n.id) ?? 0) === 0;
    if (isIsolated) {
      for (let a = 0; a < 24; a++) {
        const ang1 = (a / 24) * Math.PI * 2;
        const ang2 = ((a + 1) / 24) * Math.PI * 2;
        drawLine(
          sx + Math.cos(ang1) * 10,
          sy + Math.sin(ang1) * 10,
          sx + Math.cos(ang2) * 10,
          sy + Math.sin(ang2) * 10,
          1,
          220,
          38,
          38
        );
      }
    }
    drawThickPixel(sx, sy, 4, 255, 255, 255);
    drawThickPixel(sx, sy, 3, isIsolated ? 220 : 15, isIsolated ? 38 : 23, isIsolated ? 38 : 42);

    const shortLbl = n.label.slice(0, 3);
    drawText(shortLbl, sx - 16, sy - 14, 1, isIsolated ? 220 : 71, isIsolated ? 38 : 85, isIsolated ? 38 : 105);

    if (n.support === 'pin') {
      drawLine(sx, sy, sx - 12, sy + 18, 1, 5, 150, 105);
      drawLine(sx - 12, sy + 18, sx + 12, sy + 18, 1, 5, 150, 105);
      drawLine(sx + 12, sy + 18, sx, sy, 1, 5, 150, 105);
    } else if (n.support === 'roller') {
      for (let a = 0; a < 36; a++) {
        const ang1 = (a / 36) * Math.PI * 2;
        const ang2 = ((a + 1) / 36) * Math.PI * 2;
        drawLine(
          sx + Math.cos(ang1) * 9,
          sy + 10 + Math.sin(ang1) * 9,
          sx + Math.cos(ang2) * 9,
          sy + 10 + Math.sin(ang2) * 9,
          1,
          2,
          132,
          199
        );
      }
      drawLine(sx - 13, sy + 21, sx + 13, sy + 21, 1, 2, 132, 199);
    } else if (n.support === 'roller_x') {
      for (let a = 0; a < 36; a++) {
        const ang1 = (a / 36) * Math.PI * 2;
        const ang2 = ((a + 1) / 36) * Math.PI * 2;
        drawLine(
          sx + 10 + Math.cos(ang1) * 9,
          sy + Math.sin(ang1) * 9,
          sx + 10 + Math.cos(ang2) * 9,
          sy + Math.sin(ang2) * 9,
          1,
          2,
          132,
          199
        );
      }
      drawLine(sx + 21, sy - 13, sx + 21, sy + 13, 1, 2, 132, 199);
    } else if (n.support === 'fixed') {
      drawLine(sx - 4, sy - 14, sx - 4, sy + 14, 2, 100, 116, 139);
    }
  }

  // Draw ALL external loads (red arrows for P/nodal, amber bank for Q, purple curved arc for M)
  for (const l of loads) {
    if (l.kind === 'distributed' && l.x2 !== undefined && l.y2 !== undefined) {
      const sx1 = toX(l.x);
      const sy1 = toY(l.y);
      const sx2 = toX(l.x2);
      const sy2 = toY(l.y2);
      const baseDx = l.dirX ?? 0;
      const baseDy = l.dirY ?? -1;
      const uLen = Math.hypot(baseDx, baseDy) || 1;
      // Screen direction unit vector (+x right, -y up)
      const sux = baseDx / uLen;
      const suy = -baseDy / uLen;
      const perpX = -suy;
      const perpY = sux;

      const q1 = l.mag ?? 0;
      const q2 = l.mag2 ?? q1;
      const maxAbs = Math.max(Math.abs(q1), Math.abs(q2), 1);
      const maxH = 26;
      const h1 = Math.abs(q1) > 1e-4 ? Math.max(8, (Math.abs(q1) / maxAbs) * maxH) : 0;
      const h2 = Math.abs(q2) > 1e-4 ? Math.max(8, (Math.abs(q2) / maxAbs) * maxH) : 0;
      const sgn1 = q1 < 0 ? -1 : 1;
      const sgn2 = q2 < 0 ? -1 : 1;

      const topX1 = sx1 - sux * sgn1 * h1;
      const topY1 = sy1 - suy * sgn1 * h1;
      const topX2 = sx2 - sux * sgn2 * h2;
      const topY2 = sy2 - suy * sgn2 * h2;
      drawLine(topX1, topY1, topX2, topY2, 1, 217, 119, 6);
      drawLine(sx1, sy1, topX1, topY1, 1, 217, 119, 6);
      drawLine(sx2, sy2, topX2, topY2, 1, 217, 119, 6);

      for (let i = 0; i <= 5; i++) {
        const t = i / 5;
        const qt = q1 + (q2 - q1) * t;
        if (Math.abs(qt) <= 1e-4) continue;
        const sgn = qt < 0 ? -1 : 1;
        const ht = Math.max(8, (Math.abs(qt) / maxAbs) * maxH);
        const ax = sx1 + (sx2 - sx1) * t;
        const ay = sy1 + (sy2 - sy1) * t;
        const dx = sux * sgn;
        const dy = suy * sgn;
        const tailX = ax - dx * ht;
        const tailY = ay - dy * ht;
        const tipX = ax - dx * 2;
        const tipY = ay - dy * 2;
        drawLine(tailX, tailY, tipX, tipY, 1, 217, 119, 6);
        drawLine(tipX, tipY, tipX - dx * 6 + perpX * 3, tipY - dy * 6 + perpY * 3, 1, 217, 119, 6);
        drawLine(tipX, tipY, tipX - dx * 6 - perpX * 3, tipY - dy * 6 - perpY * 3, 1, 217, 119, 6);
      }
      const midTopX = (topX1 + topX2) / 2 - sux * 16 - 14;
      const midTopY = (topY1 + topY2) / 2 - suy * 14 - 4;
      const qLabel =
        Math.abs(q1 - q2) < 0.05
          ? `Q=${Math.abs(q1).toFixed(0)}`
          : `Q=${Math.abs(q1).toFixed(0)}/${Math.abs(q2).toFixed(0)}`;
      drawText(qLabel, midTopX, midTopY, 2, 180, 83, 9);
      continue;
    }

    if (l.kind === 'moment' && l.mag && Math.abs(l.mag) > 1e-3) {
      const mx = toX(l.x);
      const my = toY(l.y);
      const radius = 18;
      const isCw = l.mag < 0;
      const startA = isCw ? Math.PI * 1.15 : Math.PI * 1.85;
      const endA = isCw ? Math.PI * 2.55 : Math.PI * 0.45;
      const segs = 28;
      let prevX = mx + Math.cos(startA) * radius;
      let prevY = my + Math.sin(startA) * radius;
      for (let s = 1; s <= segs; s++) {
        const a = startA + ((endA - startA) * s) / segs;
        const nx = mx + Math.cos(a) * radius;
        const ny = my + Math.sin(a) * radius;
        drawLine(prevX, prevY, nx, ny, 1, 124, 58, 237);
        prevX = nx;
        prevY = ny;
      }
      const tangAngle = isCw ? endA + Math.PI / 2 : endA - Math.PI / 2;
      drawLine(
        prevX,
        prevY,
        prevX - Math.cos(tangAngle - 0.5) * 8,
        prevY - Math.sin(tangAngle - 0.5) * 8,
        1,
        124,
        58,
        237
      );
      drawLine(
        prevX,
        prevY,
        prevX - Math.cos(tangAngle + 0.5) * 8,
        prevY - Math.sin(tangAngle + 0.5) * 8,
        1,
        124,
        58,
        237
      );
      drawText(`M=${l.mag.toFixed(0)}`, mx + 22, my - 6, 2, 109, 40, 217);
      continue;
    }

    const sx = toX(l.x);
    const sy = toY(l.y);
    const fx = l.fx ?? 0;
    const fy = l.fy ?? 0;
    const fMag = Math.hypot(fx, fy);
    if (fMag <= 1e-3) continue;

    if (l.kind === 'point') {
      // Arbitrary angle unit vector in screen coordinates (+x right, -fy down)
      const ux = fx / fMag;
      const uy = -fy / fMag;
      const tipX = sx - ux * 5;
      const tipY = sy - uy * 5;
      const tailX = sx - ux * 42;
      const tailY = sy - uy * 42;
      drawLine(tailX, tailY, tipX, tipY, 1, 220, 38, 38);
      const px = -uy;
      const py = ux;
      drawLine(tipX, tipY, tipX - ux * 8 + px * 5, tipY - uy * 8 + py * 5, 1, 220, 38, 38);
      drawLine(tipX, tipY, tipX - ux * 8 - px * 5, tipY - uy * 8 - py * 5, 1, 220, 38, 38);
      drawText(fMag.toFixed(0), tailX - ux * 14 - 8, tailY - uy * 12 - 5, 2, 220, 38, 38);
    } else {
      if (Math.abs(fx) > 1e-3) {
        const dir = fx > 0 ? 1 : -1;
        const tailX = sx - dir * 36;
        const tipX = sx - dir * 5;
        drawLine(tailX, sy, tipX, sy, 1, 220, 38, 38);
        drawLine(tipX, sy, tipX - dir * 8, sy - 5, 1, 220, 38, 38);
        drawLine(tipX, sy, tipX - dir * 8, sy + 5, 1, 220, 38, 38);
        drawText(Math.abs(fx).toFixed(0), dir > 0 ? tailX - 22 : tailX + 4, sy - 12, 2, 220, 38, 38);
      }
      if (Math.abs(fy) > 1e-3) {
        const isDown = fy < 0;
        const pullBelow = isDown && Boolean(l.placeBelow);
        const tailY = pullBelow ? sy + 5 : isDown ? sy - 38 : sy + 38;
        const tipY = pullBelow ? sy + 38 : isDown ? sy - 5 : sy + 5;
        const headDir = isDown ? -1 : 1;
        drawLine(sx, tailY, sx, tipY, 1, 220, 38, 38);
        drawLine(sx, tipY, sx - 5, tipY + headDir * 8, 1, 220, 38, 38);
        drawLine(sx, tipY, sx + 5, tipY + headDir * 8, 1, 220, 38, 38);
        drawText(
          Math.abs(fy).toFixed(0),
          sx - 10,
          pullBelow ? tipY + 6 : isDown ? tailY - 14 : tailY + 6,
          2,
          220,
          38,
          38
        );
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = deflateSync(raw, { level: 6 });
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([
    pngSig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return png.toString('base64');
}
