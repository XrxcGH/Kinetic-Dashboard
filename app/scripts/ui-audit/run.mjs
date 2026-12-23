// This run: its id and output folder, its log, and what it found so far.
import fs from 'node:fs';
import path from 'node:path';
import { LIST, OUT_ROOT, QUICK, SELF_TEST_LOCK } from './options.mjs';

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
export const RUN_ID = `${stamp}${QUICK ? '-quick' : ''}`;
export const OUT = path.join(OUT_ROOT, RUN_ID);
export const SHOTS = path.join(OUT, 'shots');
if (!LIST && !SELF_TEST_LOCK) fs.mkdirSync(SHOTS, { recursive: true });

export const T0 = Date.now();
export const log = (...a) => console.log(`[ui-audit ${((Date.now() - T0) / 1000).toFixed(0).padStart(4)}s]`, ...a);

export const results = []; // { combo, page, state, findings, shot, shotFlagged, stats }
export const errors = [];
/** Notes from the visits for the report (each once). */
export const runNotes = new Set();
