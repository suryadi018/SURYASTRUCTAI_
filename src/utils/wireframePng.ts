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
  kind: 'nodal' | 'point' | 'distributed';
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  fx?: number;
  fy?: number;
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
  '.': ['000', '000', '000', '000', '010'],
  '/': ['001', '001', '010', '100', '100'],
  '\\': ['100', '100', '010', '001', '001'],
  '=': ['000', '111', '000', '111', '000'],
  ' ': ['000', '000', '000', '000', '000'],
  'm': ['000', '111', '111', '101', '101'],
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

  const pad = 76;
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
      // dx*dy < 0 means top-left -> bottom-right ('\') -> Blue; dx*dy > 0 means bottom-left -> top-right ('/') -> Orange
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
    drawThickPixel(sx, sy, 4, 255, 255, 255);
    drawThickPixel(sx, sy, 3, 15, 23, 42);

    const shortLbl = n.label.slice(0, 3);
    drawText(shortLbl, sx - 16, sy - 14, 1, 71, 85, 105);

    if (n.support === 'pin') {
      drawLine(sx, sy, sx - 12, sy + 18, 1, 5, 150, 105);
      drawLine(sx - 12, sy + 18, sx + 12, sy + 18, 1, 5, 150, 105);
      drawLine(sx + 12, sy + 18, sx, sy, 1, 5, 150, 105);
    } else if (n.support === 'roller' || n.support === 'roller_x') {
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
    } else if (n.support === 'fixed') {
      drawLine(sx - 4, sy - 14, sx - 4, sy + 14, 2, 100, 116, 139);
    }
  }

  // Draw non-zero loads in red
  for (const l of loads) {
    const sx = toX(l.x);
    const sy = toY(l.y);
    if (l.fx && Math.abs(l.fx) > 1e-3) {
      const dir = l.fx > 0 ? 1 : -1;
      const tipX = sx + dir * 34;
      drawLine(sx + dir * 5, sy, tipX, sy, 1, 220, 38, 38);
      drawLine(tipX, sy, tipX - dir * 8, sy - 5, 1, 220, 38, 38);
      drawLine(tipX, sy, tipX - dir * 8, sy + 5, 1, 220, 38, 38);
    }
    if (l.fy && Math.abs(l.fy) > 1e-3) {
      const isDown = l.fy < 0;
      const tailY = isDown ? sy - 38 : sy + 38;
      const tipY = isDown ? sy - 6 : sy + 6;
      const headDir = isDown ? -1 : 1;
      drawLine(sx, tailY, sx, tipY, 1, 220, 38, 38);
      drawLine(sx, tipY, sx - 5, tipY + headDir * 8, 1, 220, 38, 38);
      drawLine(sx, tipY, sx + 5, tipY + headDir * 8, 1, 220, 38, 38);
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
