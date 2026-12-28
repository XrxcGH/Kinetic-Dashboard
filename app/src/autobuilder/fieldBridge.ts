// Publishes the Auto Builder project to the field layer (field/projectInfo.ts), so the Field widget can draw the
// project's robot size and no-go areas without importing the Auto Builder (layer rule: widgets never import
// autobuilder/).  startFieldBridge() is called once by App.
//
// Sources, first match wins:
//   (a) the project open in the Auto Builder (once the user opened or started something there): published live on
//       every change, so edits and Send to robot need no extra hook;
//   (b) the desktop app's project folder (Settings > Project folder), when it has kinetic.project.json;
//   (c) the live robot (connected, never a replay): GET kinetic.project.json over the Auto Builder endpoints.
// Nothing loads before a Field view asks (requestFieldProject).  A missing file, or a robot without the Auto Builder
// runtime, reads as 'missing'.  The bridge never toasts: the Field settings hint says what it found.  It loads again
// when the robot connects again and when the project folder setting changes.
import { AUTO_PROJECT_FILE } from '@shared/protocol';
import { peekAppSetting } from '../lib/appSettings';
import { isElectron, native } from '../lib/ipc';
import { activeSeason } from '../lib/season';
import { envelopeBoxFor } from '../practice/legality';
import { useRobot } from '../robot/store';
import { invalidateFieldProject, setFieldProject, setFieldProjectLoader, useFieldProject } from '../field/projectInfo';
import { projectRootInfo, useShell } from './files/storageLocation';
import { robotConnected, robotRead } from './files/robotFiles';
import { parseProjectText } from './modelParse';
import { useAutoBuilder } from './store';
import { projectToField } from './fieldProject';

/** How often the project folder and season settings are compared (they have no change event outside React). */
const DIR_POLL_MS = 1500;

const LABEL_OPEN = 'the open Auto Builder project';
const LABEL_FOLDER = 'the project folder';
const LABEL_ROBOT = 'the robot';

/** A robot answer that means "no project there" (no file, or a library without the Auto Builder runtime). */
const MISSING_RE = /there is no file|does not include the auto builder runtime|answered 404/i;

let started = false;
/** Newer loads win over slower older ones. */
let loadSeq = 0;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function openProjectActive(): boolean {
  return useShell.getState().started;
}

function publishOpen() {
  setFieldProject({ project: projectToField(useAutoBuilder.getState().project, 'autobuilder', LABEL_OPEN, envelopeBoxFor(activeSeason().pack)), status: 'ready' });
}

type Found = { kind: 'ok'; text: string } | { kind: 'missing' } | { kind: 'error'; message: string };

async function fromFolder(): Promise<Found> {
  const info = await projectRootInfo();
  if (!info || !info.exists) return { kind: 'missing' };
  try {
    return { kind: 'ok', text: await native.autos.read(info.root, AUTO_PROJECT_FILE) };
  } catch {
    // no project file in the folder (or it cannot be read): try the robot
    return { kind: 'missing' };
  }
}

async function fromRobot(): Promise<Found> {
  if (!robotConnected()) return { kind: 'missing' };
  try {
    return { kind: 'ok', text: await robotRead(AUTO_PROJECT_FILE) };
  } catch (e) {
    const message = errText(e);
    return MISSING_RE.test(message) ? { kind: 'missing' } : { kind: 'error', message };
  }
}

async function load() {
  if (openProjectActive()) {
    publishOpen();
    return;
  }
  const seq = ++loadSeq;
  const prev = useFieldProject.getState();
  // the last project stays drawn while the next one loads
  setFieldProject({ project: prev.project, status: 'loading' });
  let error = '';
  for (const [source, label, find] of [
    ['folder', LABEL_FOLDER, fromFolder],
    ['robot', LABEL_ROBOT, fromRobot],
  ] as const) {
    let found: Found;
    try {
      found = await find();
    } catch (e) {
      found = { kind: 'error', message: errText(e) };
    }
    if (seq !== loadSeq || openProjectActive()) return;
    if (found.kind === 'missing') continue;
    if (found.kind === 'error') {
      error ||= `Could not read the Auto Builder project from ${label}: ${found.message}`;
      continue;
    }
    const parsed = parseProjectText(found.text);
    if (!parsed.ok) {
      error ||= `The Auto Builder project in ${label} could not be read: ${parsed.error}`;
      continue;
    }
    setFieldProject({ project: projectToField(parsed.value, source, label, envelopeBoxFor(activeSeason().pack)), status: 'ready' });
    return;
  }
  if (error) setFieldProject({ project: null, status: 'error', message: error });
  else setFieldProject({ project: null, status: 'missing' });
}

/** Starts the bridge (idempotent). */
export function startFieldBridge() {
  if (started) return;
  started = true;
  setFieldProjectLoader(load);

  // (a) the open project, live
  if (openProjectActive()) publishOpen();
  useShell.subscribe((s, p) => {
    if (s.started && !p.started) publishOpen();
  });
  useAutoBuilder.subscribe((s, p) => {
    if (s.project !== p.project && openProjectActive()) publishOpen();
  });

  // (c) the robot connected again (live only)
  const liveConnected = (s: { status: string; source: string }) => s.status === 'connected' && s.source === 'live';
  let wasLive = liveConnected(useRobot.getState());
  useRobot.subscribe((s) => {
    const live = liveConnected(s);
    if (live && !wasLive) invalidateFieldProject();
    wasLive = live;
  });

  // (b) another project folder (the desktop app only: a browser has no project folder), or another season (its size limit)
  const folder = () => (isElectron ? (peekAppSetting<string>('projectDir') ?? '') : '');
  let dir = folder();
  let pack = activeSeason().pack;
  window.setInterval(() => {
    const nowDir = folder();
    const nowPack = activeSeason().pack;
    if (nowDir === dir && nowPack === pack) return;
    dir = nowDir;
    pack = nowPack;
    invalidateFieldProject();
  }, DIR_POLL_MS);
}
