// The one rule for reading a team's source file and writing it back (Write to code, the Code Editor, build.gradle).  A
// file that is not UTF-8 is read one byte per character, so every byte outside the edit goes back as it was.  Line ends
// and a byte order mark are part of the text and stay too.  Node-only (no electron import).
import { isUtf8 } from 'node:buffer';
import path from 'node:path';

const single = new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, i) => i));
const toByte = new Map([...single].map((c, i) => [c, i]));
const notAscii = /[^\x00-\x7f]/gu;

/** A source file's text: UTF-8, else Windows-1252 (which gives each byte its own character). */
export function decodeSource(bytes: Uint8Array): string {
  if (isUtf8(bytes)) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8');
  let out = '';
  for (const b of bytes) out += single[b];
  return out;
}

/**
 * The bytes to save for `text`, an edit of decodeSource(old).  In a file that is not UTF-8 the real encoding is unknown,
 * so only its own special characters can go back, in their order; an edit that adds one is refused.
 */
export function encodeSource(text: string, old: Uint8Array, file: string): Uint8Array {
  if (isUtf8(old)) return Buffer.from(text, 'utf8');
  const name = path.basename(file);
  const how = 'In Android Studio, open the file, click its encoding at the bottom right, choose UTF-8, and then Convert. Then try again.';
  if (old.includes(0)) throw new Error(`${name} is not saved as UTF-8, so Kinetic cannot change it safely. ${how}`);
  const kept = decodeSource(old).match(notAscii) ?? [];
  let i = 0;
  for (const c of text.match(notAscii) ?? []) {
    while (i < kept.length && kept[i] !== c) i++;
    if (i++ >= kept.length) throw new Error(`${name} is not saved as UTF-8, so Kinetic cannot add “${c}” to it safely. ${how}`);
  }
  return Uint8Array.from(text, (c) => toByte.get(c)!);
}
