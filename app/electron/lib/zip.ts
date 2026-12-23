// Minimal zip reader (stored + deflate entries, no zip64, no encryption) using zlib.inflateRawSync.
// Pure Node, so it works on every platform without extra tools.
import zlib from 'node:zlib';

export interface ZipEntry {
  name: string; // forward slashes, as stored
  dir: boolean;
  size: number;
  read(): Buffer;
}

export function readZip(buf: Buffer): ZipEntry[] {
  // End of central directory record: signature 0x06054b50, within the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a zip file (no end-of-central-directory record)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (p === 0xffffffff || count === 0xffff) throw new Error('zip64 archives are not supported');
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt zip central directory');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString(flags & 0x800 ? 'utf8' : 'latin1').replace(/\\/g, '/');
    p += 46 + nlen + xlen + clen;
    if (flags & 1) throw new Error(`Encrypted zip entries are not supported (${name})`);
    const dir = name.endsWith('/');
    out.push({
      name,
      dir,
      size: usize,
      read() {
        if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`Corrupt zip local header (${name})`);
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const data = buf.subarray(start, start + csize);
        if (method !== 0 && method !== 8) throw new Error(`Unsupported zip compression method ${method} (${name})`);
        let out: Buffer | null = null;
        try {
          out = method === 0 ? Buffer.from(data) : zlib.inflateRawSync(data);
        } catch {
          /* damaged: the error below names the file */
        }
        if (!out || out.length !== usize || zlib.crc32(out) !== crc) throw new Error(`${name} is damaged in the zip`);
        return out;
      },
    });
  }
  return out;
}

/** Safe relative path for an entry (null for absolute paths or paths escaping the destination). */
export function safeEntryPath(name: string): string | null {
  const parts = name.split('/').filter((s) => s && s !== '.');
  if (!parts.length || name.startsWith('/') || /^[A-Za-z]:/.test(name) || parts.some((s) => s === '..')) return null;
  return parts.join('/');
}
