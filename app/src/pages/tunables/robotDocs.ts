// Field docs from the robot's own source snapshot (the robot files service's sourceZip, the zip of TeamCode/src/main that
// kinetic.gradle embeds in the APK), for the browser and for the desktop app without a project folder.  The same reader
// as the desktop's project scan (fieldDocsInSource in electron/lib/javaSource.ts, which has no Node imports) runs on the
// zip's .java files, so markers, docs, and doc search match the desktop app.  One download per robot build: the page
// passes a cache key made of the robot address and hello.build.commit.
// No React and no store imports, so node tests can bundle it (tests/tunablesRobotDocs.test.mjs).
import type { FieldDoc } from '@shared/ipc';
import { fieldDocsInSource, splitClassName } from '../../../electron/lib/javaSource.ts';

/** A larger download is skipped (a TeamCode source zip is usually well under 5 MB). */
export const SOURCE_ZIP_MAX_BYTES = 64 * 1024 * 1024;

interface ZipText {
  /** Entry path with forward slashes, as stored. */
  name: string;
  text(): Promise<string>;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  // Write and close without waiting: the reader below drains the output, so a large entry cannot stall.
  writer.write(data).catch(() => undefined);
  writer.close().catch(() => undefined);
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out;
}

/**
 * The .java entries of a zip archive (stored and deflate entries; no zip64, no encryption).  [] when the bytes are not
 * a zip this reader understands.
 */
export function javaEntries(bytes: Uint8Array): ZipText[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const utf8 = new TextDecoder('utf-8');
  const latin = new TextDecoder('latin1');
  const out: ZipText[] = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.byteLength || view.getUint32(p, true) !== 0x02014b50) break;
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const csize = view.getUint32(p + 20, true);
    const nlen = view.getUint16(p + 28, true);
    const xlen = view.getUint16(p + 30, true);
    const clen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = ((flags & 0x800) !== 0 ? utf8 : latin).decode(bytes.subarray(p + 46, p + 46 + nlen)).replace(/\\/g, '/');
    p += 46 + nlen + xlen + clen;
    if (!/\.java$/i.test(name) || flags & 1 || (method !== 0 && method !== 8)) continue;
    out.push({
      name,
      async text() {
        if (local + 30 > bytes.byteLength || view.getUint32(local, true) !== 0x04034b50) return '';
        const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
        if (start + csize > bytes.byteLength) return '';
        const data = bytes.subarray(start, start + csize);
        return utf8.decode(method === 0 ? data : await inflateRaw(data));
      },
    });
  }
  return out;
}

/**
 * The entry that declares a JVM class: `<pkg path>/<Outer>.java` first (the zip may start at TeamCode/, src/main/, or
 * java/), else a file whose package line matches and that declares `class Outer` (a non-public top-level class need
 * not match its file name).  Mirrors resolveClassFile in electron/ipc/source.ts.
 */
async function findClassEntry(entries: ZipText[], className: string, texts: Map<string, Promise<string>>): Promise<ZipText | null> {
  const { pkg, chain } = splitClassName(className);
  const outer = chain[0];
  if (!outer) return null;
  const suffix = [...pkg.split('.').filter(Boolean), `${outer}.java`].join('/');
  const direct = entries.find((e) => e.name === suffix || e.name.endsWith(`/${suffix}`));
  if (direct) return direct;
  const declares = new RegExp(`\\b(class|interface|enum|record)\\s+${outer.replace(/\$/g, '\\$')}\\b`);
  const inPackage = new RegExp(`^\\s*package\\s+${pkg.replace(/\./g, '\\.')}\\s*;`, 'm');
  for (const e of entries) {
    const text = await textOf(e, texts);
    if (declares.test(text) && (!pkg || inPackage.test(text))) return e;
  }
  return null;
}

function textOf(e: ZipText, texts: Map<string, Promise<string>>): Promise<string> {
  let t = texts.get(e.name);
  if (!t) {
    t = e.text().catch(() => '');
    texts.set(e.name, t);
  }
  return t;
}

/** Field docs of the named classes from the bytes of a source zip ([] for a class the zip does not have). */
export async function fieldDocsFromZip(bytes: Uint8Array, classNames: readonly string[]): Promise<FieldDoc[]> {
  const entries = javaEntries(bytes);
  if (!entries.length) return [];
  const texts = new Map<string, Promise<string>>();
  const out: FieldDoc[] = [];
  for (const name of new Set(classNames)) {
    const entry = await findClassEntry(entries, name, texts);
    if (entry) out.push(...fieldDocsInSource(await textOf(entry, texts), entry.name, name));
  }
  return out;
}

const zips = new Map<string, Promise<Uint8Array | null>>();

/** Fetches the robot's source zip with the given options (robot/files sourceZip; the page passes it in). */
export type SourceZipGet = (init: { cache: 'no-store'; signal: AbortSignal }) => Promise<Response>;

/** The robot's source zip, downloaded once per cache key; null when the robot has none (404) or it cannot be read. */
function sourceZip(load: SourceZipGet, key: string): Promise<Uint8Array | null> {
  let z = zips.get(key);
  if (!z) {
    z = load({ cache: 'no-store', signal: AbortSignal.timeout(60_000) })
      .then(async (r) => {
        if (!r.ok) return null;
        const len = Number(r.headers.get('content-length'));
        if (len > SOURCE_ZIP_MAX_BYTES) return null;
        const buf = new Uint8Array(await r.arrayBuffer());
        return buf.byteLength > SOURCE_ZIP_MAX_BYTES ? null : buf;
      })
      .catch(() => {
        // A network failure is not cached, so the next visit tries again.
        zips.delete(key);
        return null;
      });
    zips.set(key, z);
  }
  return z;
}

/** Field docs of the named classes from the robot's source zip (`load` fetches it); [] when the robot has no source snapshot. */
export async function robotFieldDocs(load: SourceZipGet, key: string, classNames: readonly string[]): Promise<FieldDoc[]> {
  const bytes = await sourceZip(load, key);
  if (!bytes) return [];
  try {
    return await fieldDocsFromZip(bytes, classNames);
  } catch {
    return [];
  }
}
