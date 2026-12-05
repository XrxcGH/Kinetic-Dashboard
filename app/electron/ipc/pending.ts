// Channels of shared/ipc.ts that are typed but not built yet (PARALLEL-SCHEDULE-3 A5).  electron/ipc/index.ts's
// `Channel` type fails tsc for a channel with no handler, so each one has a stub here that rejects with
// PENDING_MESSAGE.  No page calls them before they are built (app/tests/ipcPending.test.mjs checks it).
//
// RULE FOR THE IMPLEMENTING LANES: when you build a namespace (or method), delete its entries from PENDING_HANDLERS
// below, add one spread line (or handler line) for your own handlers in electron/ipc/index.ts, and edit only your own
// block in shared/ipc.ts (the one marked "// --- <namespace> ---").  Never leave a channel both here and in a real
// handler file (the test fails), and never call a channel from app/src while it is still listed here.
//
// Built by:  fs.writeTemp, tools.findAdvantageScope -> item 11 S11 (files.ts, tools.ts)
//            stats.fetch, stats.cacheClear -> item 11 S22; stats.eventsKey* -> item 11 S24 (stats.ts)
//            pedroAutoTune.* -> item 10 S40 (pedroAutoTune.ts; its spread line moves to 10 S41, amendment A9)
//            rrTuning.* -> item 10 S42a (rrTuning.ts)
//            cad.* -> item 8 S9 (cad.ts)
//            template.* -> item 9 S14 (template.ts)
//            recorderVideo.* -> item 7c S32 (video.ts)
import type { Handler } from './util';

/** What every pending channel rejects with. */
export const PENDING_MESSAGE = 'Not available in this version of Kinetic.';

const pending: Handler = () => Promise.reject(new Error(PENDING_MESSAGE));

export const PENDING_HANDLERS = {
  // --- fs.writeTemp ---
  'fs.writeTemp': pending,
  // --- tools.findAdvantageScope ---
  'tools.findAdvantageScope': pending,
  // --- stats ---
  'stats.fetch': pending,
  'stats.cacheClear': pending,
  'stats.eventsKeyStatus': pending,
  'stats.eventsKeySet': pending,
  'stats.eventsKeyRemove': pending,
  // --- pedroAutoTune ---
  'pedroAutoTune.tuners': pending,
  'pedroAutoTune.start': pending,
  'pedroAutoTune.confirm': pending,
  'pedroAutoTune.inputs': pending,
  'pedroAutoTune.stopOpMode': pending,
  'pedroAutoTune.abort': pending,
  'pedroAutoTune.state': pending,
  // --- rrTuning ---
  'rrTuning.fetch': pending,
  // --- cad ---
  'cad.import': pending,
  'cad.reprocess': pending,
  'cad.export': pending,
  'cad.cancel': pending,
  'cad.cacheInfo': pending,
  'cad.cacheClear': pending,
  // --- template ---
  'template.info': pending,
  'template.create': pending,
  // --- recorderVideo ---
  'recorderVideo.append': pending,
  'recorderVideo.close': pending,
  'recorderVideo.list': pending,
  'recorderVideo.readIndex': pending,
  'recorderVideo.readFrame': pending,
} satisfies Record<string, Handler>;
