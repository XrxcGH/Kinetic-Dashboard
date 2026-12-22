// Writes the startup screen's keyframes (src/lib/bootFrames.ts: the Kinetic mark swinging about the setpoint) into
// index.html, between the boot-frames markers.  Run it after changing the mark or the swing; tests/brand/bootScreen.test.mjs
// fails until it has run.
// Usage: node scripts/make-boot-frames.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootKeyframesCss } from '../src/lib/bootFrames.ts';

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html');
const START = '/* boot-frames:start (scripts/make-boot-frames.mjs writes this block) */\n';
const END = '      /* boot-frames:end */';
const html = fs.readFileSync(file, 'utf8');
const a = html.indexOf(START);
const b = html.indexOf(END);
if (a < 0 || b < a) throw new Error('index.html: the boot-frames markers are missing');
fs.writeFileSync(file, html.slice(0, a + START.length) + bootKeyframesCss() + html.slice(b));
console.log('index.html: boot keyframes written');
