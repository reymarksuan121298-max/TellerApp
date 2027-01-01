// language: JavaScript, file: src/printer/escpos.js, target: React Native (Android / iOS)
// Minimal ESC/POS builder + Base64 encoder (no Node Buffer needed in Hermes).
// Bet receipts follow the outlet report layout in src/printer/receipt.js:
// raster logo header, outlet/agent/draw block, Number/Amount/Win table,
// total, claim disclaimer, QR code and app version.
import {formatDateTimeManila} from '../api/format';
import {buildReceiptModel} from './receipt';
import {RECEIPT_HEADER} from './receipt_header';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX = (() => {
  const table = {};
  for (let i = 0; i < B64.length; i += 1) {
    table[B64[i]] = i;
  }
  return table;
})();

export function base64ToBytes(input) {
  const text = String(input || '').replace(/[^A-Za-z0-9+/=]/g, '');
  const out = [];
  for (let i = 0; i < text.length; i += 4) {
    const c0 = B64_INDEX[text[i]] ?? 0;
    const c1 = B64_INDEX[text[i + 1]] ?? 0;
    const c2 = text[i + 2] === '=' || text[i + 2] === undefined ? -1 : B64_INDEX[text[i + 2]] ?? 0;
    const c3 = text[i + 3] === '=' || text[i + 3] === undefined ? -1 : B64_INDEX[text[i + 3]] ?? 0;
    out.push(((c0 << 2) | (c1 >> 4)) & 0xff);
    if (c2 >= 0) {
      out.push((((c1 & 0x0f) << 4) | (c2 >> 2)) & 0xff);
    }
    if (c2 >= 0 && c3 >= 0) {
      out.push((((c2 & 0x03) << 6) | c3) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

export function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] & 0xff;
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] & 0xff : 0;
    const b2 = hasB2 ? bytes[i + 2] & 0xff : 0;
    out += B64[b0 >> 2];
    out += B64[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += hasB1 ? B64[((b1 & 0x0f) << 2) | (b2 >> 6)] : '=';
    out += hasB2 ? B64[b2 & 0x3f] : '=';
  }
  return out;
}

const TRANSLITERATE = {
  '₱': 'PHP ',
  '—': '-',
  '–': '-',
  '’': "'",
  '‘': "'",
  '“': '"',
  '”': '"',
  '•': '*',
  '×': 'x',
  '✓': 'OK',
};

function asciiBytes(input) {
  const out = [];
  for (const ch of String(input)) {
    const mapped = TRANSLITERATE[ch];
    if (mapped) {
      for (const m of mapped) {
        out.push(m.charCodeAt(0));
      }
      continue;
    }
    const code = ch.codePointAt(0);
    out.push(code >= 0x20 && code <= 0x7e ? code : ch === '\n' ? 0x0a : 0x3f);
  }
  return out;
}

export class EscPos {
  constructor(width = 32) {
    this.width = width;
    this.bytes = [];
  }

  raw(...values) {
    for (const value of values) {
      this.bytes.push(value & 0xff);
    }
    return this;
  }

  init() {
    return this.raw(0x1b, 0x40); // ESC @ — reset printer
  }

  align(mode) {
    return this.raw(0x1b, 0x61, mode); // 0 left, 1 center, 2 right
  }

  bold(on) {
    return this.raw(0x1b, 0x45, on ? 1 : 0); // ESC E
  }

  font(mode = 0) {
    return this.raw(0x1b, 0x4d, mode ? 1 : 0); // ESC M — 0: Font A (12x24), 1: Font B (9x17)
  }

  size(widthMultiplier = 1, heightMultiplier = 1) {
    return this.raw(0x1d, 0x21, ((widthMultiplier - 1) << 4) | (heightMultiplier - 1)); // GS !
  }

  feed(lines = 1) {
    return this.raw(0x1b, 0x64, lines); // ESC d
  }

  cut() {
    return this.raw(0x1d, 0x56, 0x42, 0x00); // GS V B 0 — feed + partial cut
  }

  text(value) {
    for (const byte of asciiBytes(value)) {
      this.bytes.push(byte);
    }
    return this;
  }

  line(value = '') {
    this.text(value);
    this.bytes.push(0x0a);
    return this;
  }

  divider(char = '-') {
    return this.line(char.repeat(Math.max(8, this.width)));
  }

  cols(left, right) {
    const l = String(left);
    const r = String(right);
    const gap = Math.max(1, this.width - l.length - r.length);
    return this.line(l + ' '.repeat(gap) + r);
  }

  appendBytes(data) {
    for (let i = 0; i < data.length; i += 1) {
      this.bytes.push(data[i] & 0xff);
    }
    return this;
  }

  // GS v 0 — raster bit image. `image` is {bytesPerRow, height, base64} with
  // rows packed MSB-first; width is bytesPerRow * 8 dots.
  raster(image) {
    const data = image.bytes || base64ToBytes(image.base64);
    const xL = image.bytesPerRow & 0xff;
    const xH = (image.bytesPerRow >> 8) & 0xff;
    const yL = image.height & 0xff;
    const yH = (image.height >> 8) & 0xff;
    this.raw(0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH);
    return this.appendBytes(data);
  }

  // GS ( k — native QR code (model 2, error correction M, module size 1..16).
  qr(data, moduleSize = 6) {
    const payload = [];
    for (const ch of String(data ?? '')) {
      payload.push(ch.codePointAt(0) & 0xff);
    }
    const len = payload.length + 3;
    const size = Math.max(1, Math.min(16, Number(moduleSize) || 6));
    // Model 2
    this.raw(0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00);
    // Module size
    this.raw(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, size);
    // Error correction level M (0x31 = M)
    this.raw(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31);
    // Store data: pL pH cn=31 fn=50 m=30 <data>
    this.raw(0x1d, 0x28, 0x6b, len & 0xff, (len >> 8) & 0xff, 0x31, 0x50, 0x30);
    this.appendBytes(payload);
    // Print stored symbol
    this.raw(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);
    return this;
  }

  toBytes() {
    return Uint8Array.from(this.bytes);
  }
}

export function buildTestReceipt({printerName, width = 32}) {
  const p = new EscPos(width);
  p.init().align(1).bold(true).size(2, 2).line('STL LDN').size(1, 1).bold(false);
  p.line('PRINTER TEST').divider('=');
  p.line(`Printer: ${printerName || 'BLE Printer'}`).line(`Date   : ${formatDateTimeManila()}`);
  p.divider('-').align(1);
  p.line('If you can read this,');
  p.line('the printer is ready.');
  p.feed(3).cut();
  return p.toBytes();
}

// 2-dot-high continuous horizontal rule (384 dots wide with 16-dot side margins)
// rendered via GS v 0 so it prints as a solid line regardless of printer codepage.
const SOLID_RULE = (() => {
  const bytesPerRow = 48;
  const height = 2;
  const row = new Uint8Array(bytesPerRow);
  for (let i = 2; i < bytesPerRow - 2; i += 1) {
    row[i] = 0xff;
  }
  const bytes = new Uint8Array(bytesPerRow * height);
  bytes.set(row, 0);
  bytes.set(row, bytesPerRow);
  return {width: 384, height, bytesPerRow, bytes};
})();

// 5x7 bitmap glyphs (each row is 5 bits, MSB on the left) scaled 2x -> 10x14
// with 2px spacing = 12px pitch (matches Font A 32-column width on 384 dots).
const GLYPHS_5X7 = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  ':': [0x00, 0x06, 0x06, 0x00, 0x06, 0x06, 0x00],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
};

// Renders `CODE :  <code>` as a 384x18 1-bit raster with a horizontal
// strikethrough across the code characters (matching the printed ticket).
export function buildStrikeCodeRaster(code) {
  const bytesPerRow = 48;
  const height = 18;
  const bytes = new Uint8Array(bytesPerRow * height);
  const prefix = 'CODE :  ';
  const codeText = String(code ?? '-').toUpperCase().slice(0, 24);
  const full = prefix + codeText;
  const setPixel = (x, y) => {
    if (x >= 0 && x < 384 && y >= 0 && y < height) {
      bytes[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  };
  for (let i = 0; i < full.length; i += 1) {
    const glyph = GLYPHS_5X7[full[i]] || GLYPHS_5X7['-'];
    const baseX = i * 12;
    for (let gy = 0; gy < 7; gy += 1) {
      const bits = glyph[gy];
      for (let gx = 0; gx < 5; gx += 1) {
        if ((bits >> (4 - gx)) & 1) {
          const px = baseX + gx * 2;
          const py = 2 + gy * 2;
          setPixel(px, py);
          setPixel(px + 1, py);
          setPixel(px, py + 1);
          setPixel(px + 1, py + 1);
        }
      }
    }
  }
  const strikeStart = prefix.length * 12 - 2;
  const strikeEnd = Math.min(383, (prefix.length + codeText.length) * 12 + 2);
  for (let x = strikeStart; x <= strikeEnd; x += 1) {
    setPixel(x, 8);
    setPixel(x, 9);
  }
  return {width: 384, height, bytesPerRow, bytes};
}

export function buildReceipt({account, draw, items, subtotal, reference, width = 32, printedAt}) {
  const model = buildReceiptModel({account, draw, items, subtotal, reference, printedAt, width});
  const p = new EscPos(width);

  p.init().align(1);
  // Three-logo raster header (PCSO + Glowing Fortune + STL) on 384 dots.
  p.raster(RECEIPT_HEADER);
  p.font(1).bold(true);
  p.line(model.headerLines[0]);
  p.line(model.headerLines[1]);
  p.line(model.headerLines[2]);
  p.bold(false).font(0);
  p.bold(true).line(model.outlet).bold(false);

  p.align(0);
  model.agentLines.forEach(line => p.line(line));
  p.line(`DATE/TIME : ${model.dateTime}`);
  p.line(`DRAW : ${model.drawText}`);
  p.raster(buildStrikeCodeRaster(model.code));
  p.align(1).raster(SOLID_RULE);

  p.align(0);
  p.bold(true).line(model.columns.header).bold(false);
  p.feed(1);
  model.columns.rows.forEach(row => p.line(row));
  p.align(1).raster(SOLID_RULE);

  p.feed(1);
  p.bold(true).line(model.totalLine).bold(false);
  p.font(1);
  model.footerLines.forEach((line, index) => {
    if (index === model.footerLines.length - 1) {
      // Larger final line matching the sample's oversized "Thank you" line.
      p.font(0).bold(true).line(line).bold(false);
      p.font(1);
    } else if (index === 3) {
      p.bold(true).line(line).bold(false);
    } else {
      p.line(line);
    }
  });
  p.font(0);
  p.feed(1);
  p.qr(model.qrContent, 7);
  p.feed(1);
  p.bold(true).line(model.version).bold(false);
  p.feed(3).cut();
  return p.toBytes();
}
