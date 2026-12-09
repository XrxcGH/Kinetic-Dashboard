// PNG bytes and export file names for image exports (pure: no DOM, no imports, so node tests load it).
//   addPngText      writes text chunks (Title, Software, Creation Time, …) into a PNG
//   exportFileName  a safe file name from parts ("Driver TeleOp controls - Team 12345.png")
//   fitScale        lowers an export scale until the image stays under MAX_EXPORT_PIXELS

/** Largest exported image, in pixels (width x height at the chosen scale). */
export const MAX_EXPORT_PIXELS = 40_000_000;

export type ExportScale = 1 | 2 | 3;

/** The largest of `scale`, 2, and 1 that keeps a w x h sheet at or under MAX_EXPORT_PIXELS (1 when none does). */
export function fitScale(w: number, h: number, scale: ExportScale): ExportScale {
  const area = Math.max(0, w) * Math.max(0, h);
  let s: ExportScale = scale;
  while (s > 1 && area * s * s > MAX_EXPORT_PIXELS) s = (s - 1) as ExportScale;
  return s;
}

// ------------------------------------------------------------------------------------------------ file names

const MAX_NAME = 120;
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/** One part of a file name: no path or reserved characters, no control characters, single spaces, trimmed. */
function cleanPart(s: string): string {
  return String(s ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
}

/**
 * A file name from parts joined with " - " (empty parts are left out) and the extension.  Windows-safe: no reserved
 * characters, no "..", no trailing dot or space, never a device name (CON, NUL, COM1, …), and at most 120 characters
 * with the extension.  Falls back to "Kinetic export".
 */
export function exportFileName(parts: string[], ext: 'png' | 'csv' | 'json'): string {
  const suffix = `.${ext}`;
  let base = parts.map(cleanPart).filter(Boolean).join(' - ');
  const max = MAX_NAME - suffix.length;
  if (base.length > max) {
    // Cut at a whole character (never inside a surrogate pair), then tidy the end again.
    let cut = '';
    for (const ch of base) {
      if (cut.length + ch.length > max) break;
      cut += ch;
    }
    base = cut.replace(/[\s.-]+$/g, '');
  }
  if (!base) base = 'Kinetic export';
  if (WINDOWS_DEVICE.test(base)) base = `${base} export`;
  return base + suffix;
}

// ------------------------------------------------------------------------------------------------ PNG text chunks

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array, start: number, end: number): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** CRC-32 of a chunk's type and data (what the PNG CRC field holds); exported for tests. */
export function pngChunkCrc(type: string, data: Uint8Array): number {
  const buf = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) buf[i] = type.charCodeAt(i);
  buf.set(data, 4);
  return crc32(buf, 0, buf.length);
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

const isLatin1 = (s: string) => /^[\u0000-ÿ]*$/.test(s);

/** Bytes of a tEXt chunk (Latin-1 text) or, for any other text, an uncompressed iTXt chunk (UTF-8). */
function textChunk(key: string, value: string): Uint8Array {
  // Keywords: 1 to 79 Latin-1 printable characters, no leading, trailing, or double spaces.
  const keyword = key.replace(/[^ -~¡-ÿ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 79) || 'Comment';
  const text = value.replace(/\u0000/g, '');
  const kw = Uint8Array.from(keyword, (c) => c.charCodeAt(0));
  if (isLatin1(text)) {
    const data = new Uint8Array(kw.length + 1 + text.length);
    data.set(kw, 0);
    for (let i = 0; i < text.length; i++) data[kw.length + 1 + i] = text.charCodeAt(i);
    return chunk('tEXt', data);
  }
  const utf8 = new TextEncoder().encode(text);
  // keyword \0, compression flag 0, method 0, empty language tag \0, empty translated keyword \0, text
  const data = new Uint8Array(kw.length + 5 + utf8.length);
  data.set(kw, 0);
  data.set(utf8, kw.length + 5);
  return chunk('iTXt', data);
}

/** The chunks of a PNG: type, data offset, and data length (throws on anything that is not a well-formed PNG). */
export function pngChunks(png: Uint8Array): { type: string; start: number; length: number }[] {
  if (png.length < 8 || PNG_SIGNATURE.some((b, i) => png[i] !== b)) throw new Error('Not a PNG image');
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const out: { type: string; start: number; length: number }[] = [];
  let p = 8;
  while (p + 12 <= png.length) {
    const length = dv.getUint32(p);
    const type = String.fromCharCode(png[p + 4], png[p + 5], png[p + 6], png[p + 7]);
    if (p + 12 + length > png.length) throw new Error('Truncated PNG chunk');
    out.push({ type, start: p + 8, length });
    p += 12 + length;
    if (type === 'IEND') return out;
  }
  throw new Error('PNG has no IEND chunk');
}

/**
 * The PNG with one text chunk per entry of `meta` (Software is "Kinetic" unless given) inserted right before IEND.
 * Latin-1 values go in tEXt chunks, anything else in iTXt (UTF-8).  The image data is not touched.
 */
export function addPngText(png: Uint8Array, meta: Record<string, string>): Uint8Array {
  const chunks = pngChunks(png);
  const iend = chunks[chunks.length - 1];
  const iendAt = iend.start - 8;
  const entries = Object.entries({ Software: 'Kinetic', ...meta }).filter(([, v]) => typeof v === 'string' && v !== '');
  const added = entries.map(([k, v]) => textChunk(k, v));
  const extra = added.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(png.length + extra);
  out.set(png.subarray(0, iendAt), 0);
  let p = iendAt;
  for (const c of added) {
    out.set(c, p);
    p += c.length;
  }
  out.set(png.subarray(iendAt, iend.start + iend.length + 4), p);
  return out.subarray(0, p + 12 + iend.length);
}
