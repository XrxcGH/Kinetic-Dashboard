// drafts.* channels: copies of the Code Editor's unsaved text (<userData>/code-drafts.json), written while someone types,
// so a Windows sign-out or shutdown, a crash, or an empty battery does not lose it.  The next start offers them.
import { app } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { CodeDraft } from '../../shared/ipc';
import { writeAtomic } from '../lib/atomicWrite';
import type { Handler } from './util';

const draftsFile = () => path.join(app.getPath('userData'), 'code-drafts.json');

function cleanDrafts(v: unknown): CodeDraft[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((d) => d && typeof d === 'object' && typeof d.path === 'string' && path.isAbsolute(d.path) && typeof d.text === 'string')
    .map((d) => ({ path: d.path, text: d.text, crlf: d.crlf === true, mtime: typeof d.mtime === 'number' ? d.mtime : null, ...(d.kept === true ? { kept: true } : {}), ...(typeof d.at === 'number' ? { at: d.at } : {}) }));
}

async function read(): Promise<CodeDraft[]> {
  const text = await fsp.readFile(draftsFile(), 'utf8').catch(() => '');
  try {
    return cleanDrafts(JSON.parse(text || '[]'));
  } catch {
    return [];
  }
}

async function write(drafts: CodeDraft[]): Promise<void> {
  if (drafts.length) await writeAtomic(draftsFile(), JSON.stringify(drafts));
  else await fsp.rm(draftsFile(), { force: true });
}

/** One at a time, so a slow write never lands on a newer one. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const p = queue.then(fn);
  queue = p.catch(() => undefined);
  return p;
}

/** The person closed Kinetic, and was asked about unsaved text: only drafts of an earlier run that wait for an answer stay. */
export function dropAnsweredDrafts(): Promise<void> {
  return inTurn(async () => {
    const all = await read();
    const kept = all.filter((d) => d.kept);
    if (kept.length !== all.length) await write(kept);
  });
}

export const draftHandlers = {
  'drafts.load': () => inTurn(read),
  'drafts.save': (drafts) => inTurn(() => write(cleanDrafts(drafts))),
} satisfies Record<string, Handler>;
