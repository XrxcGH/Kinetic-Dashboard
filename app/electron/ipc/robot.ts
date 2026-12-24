// robot.* : HTTP downloads from the robot library's server (port 5810 by default).
import fsp from 'node:fs/promises';
import path from 'node:path';
import { HTTP_ENDPOINTS, type BuildInfo } from '../../shared/protocol';
import { renameRetrying } from '../lib/atomicWrite';
import { projectPathForZipEntry, robotCodeFolderName } from '../lib/robotCode';
import { readZip, safeEntryPath, type ZipEntry } from '../lib/zip';
import { isFtcProject } from './project';
import { absPath, errText, exists, PRODUCT, str } from './util';

function base(hostArg: unknown, portArg: unknown): string {
  const host = str(hostArg, 'host').trim();
  if (!/^[A-Za-z0-9.\-_]+$/.test(host)) throw new Error(`Invalid robot address: ${host}`);
  const port = typeof portArg === 'number' && portArg > 0 && portArg < 65536 ? Math.floor(portArg) : 5810;
  return `http://${host}:${port}`;
}

/** The FTC Robot Controller app's own web server (the RC console).  It answers whether or not the Kinetic library is in the code. */
const RC_CONSOLE_PORT = 8080;

/**
 * Where the RC console is on the download's host: the renderer passes the port (robotServerEndpoint: over USB, the
 * forward of 8080 on 127.0.0.1), or 0 when that host has no route to it; nothing passed means 8080.  null = do not check.
 */
export function rcPortArg(v: unknown): number | null {
  if (v === undefined || v === null) return RC_CONSOLE_PORT;
  if (typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 65536) return v;
  return null;
}

/** true when something answers at http://host:<rcPort> within a short timeout (never checked when rcPort is null). */
async function rcConsoleAnswers(url: string, rcPort: number | null): Promise<boolean> {
  if (rcPort == null) return false;
  try {
    const u = new URL(url);
    await fetch(`http://${u.hostname}:${rcPort}/`, { signal: AbortSignal.timeout(2500) });
    return true; // any HTTP answer (even an error status) means the Robot Controller app is running
  } catch {
    return false;
  }
}

async function get(url: string, timeoutMs: number, rcPort: number | null): Promise<Response> {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const why = e instanceof Error && e.name === 'TimeoutError' ? 'timed out' : e instanceof Error ? e.message : String(e);
    if (await rcConsoleAnswers(url, rcPort)) {
      throw new Error(
        `The robot app is running, but the ${PRODUCT} robot library is not in its code, so there is nothing to download from ${url} (${why}). ` +
          `Install ${PRODUCT} into the project (Code & Deploy page), apply kinetic.gradle, then build and deploy once. ` +
          'Code made in Blocks or OnBot Java is on the Robot Controller console (Robot Web Apps page).',
      );
    }
    throw new Error(`Cannot reach ${url} (${why}). Is the robot connected (robot Wi-Fi or USB cable) and the robot app running?`);
  }
}

/** The answer's whole body.  The link can be lost, or the time run out, in the middle of it. */
async function bodyOf(r: Response): Promise<Buffer> {
  try {
    return Buffer.from(await r.arrayBuffer());
  } catch (e) {
    const why = e instanceof Error && e.name === 'TimeoutError' ? 'The download from the robot took too long' : 'The connection to the robot was lost during the download';
    throw new Error(`${why}, so nothing was saved. Check the connection, then download again.`, { cause: e });
  }
}

async function fetchBuild(b: string): Promise<BuildInfo | null> {
  try {
    const r = await get(b + HTTP_ENDPOINTS.build, 8000, null);
    return r.ok ? ((await r.json()) as BuildInfo) : null;
  } catch {
    return null;
  }
}

function uniqueDir(dir: string): string {
  if (!exists(dir)) return dir;
  for (let i = 2; ; i++) if (!exists(`${dir}-${i}`)) return `${dir}-${i}`;
}

/** Reads the snapshot (all of it, so a damaged one is found before anything is written). */
function snapshotFiles(buf: Buffer): { rel: string; data: Buffer }[] {
  try {
    const entries: ZipEntry[] = readZip(buf);
    const names = entries.map((e) => e.name);
    return entries.flatMap((e) => {
      const safe = e.dir ? null : safeEntryPath(e.name); // zip-slip protection
      return safe ? [{ rel: projectPathForZipEntry(safe, names), data: e.read() }] : [];
    });
  } catch (e) {
    throw new Error(`The copy of the code from the robot is damaged, so nothing was saved: ${errText(e)}. Download it again. If it fails again, build and deploy once.`);
  }
}

export function downloadSource(host: unknown, port: unknown, dest: unknown, rcPortRaw?: unknown) {
  return fetchSource(host, port, dest, rcPortRaw);
}

/** `finish` completes the project before the folder gets its real name. */
async function fetchSource(
  hostArg: unknown,
  portArg: unknown,
  destArg: unknown,
  rcPortRaw: unknown,
  finish?: (dir: string) => Promise<void>,
): Promise<{ dir: string; build: BuildInfo | null }> {
  const b = base(hostArg, portArg);
  const dest = absPath(destArg, 'destDir');
  const build = await fetchBuild(b);
  const r = await get(b + HTTP_ENDPOINTS.sourceZip, 60_000, rcPortArg(rcPortRaw));
  if (r.status === 404) {
    throw new Error(`The code on this robot has no source snapshot. Install ${PRODUCT} into the project (Code & Deploy page), then build and deploy once.`);
  }
  if (!r.ok) throw new Error(`${b}${HTTP_ENDPOINTS.sourceZip}: HTTP ${r.status}`);
  const files = snapshotFiles(await bodyOf(r));
  if (!files.length) throw new Error('The robot sent an empty source snapshot.');
  const dir = uniqueDir(path.join(dest, robotCodeFolderName(build)));
  await fsp.mkdir(dest, { recursive: true });
  // Built under another name in the same folder, so a download that fails never leaves a folder that looks complete.
  const tmp = `${dir}.partial-${Math.random().toString(36).slice(2, 8)}`;
  await fsp.mkdir(tmp);
  try {
    for (const f of files) {
      const out = path.join(tmp, ...f.rel.split('/'));
      if (!out.startsWith(tmp + path.sep)) continue;
      await fsp.mkdir(path.dirname(out), { recursive: true });
      await fsp.writeFile(out, f.data);
    }
    if (build && !exists(path.join(tmp, 'build.json'))) await fsp.writeFile(path.join(tmp, 'build.json'), JSON.stringify(build, null, 2));
    await finish?.(tmp);
    await renameRetrying(tmp, dir);
  } catch (e) {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    throw e;
  }
  return { dir, build };
}

const SKELETON_SKIP = new Set(['.git', '.gradle', '.idea', 'build', 'node_modules', '.kotlin']);

/** Copies a project's skeleton (everything except VCS/IDE/build folders and TeamCode/src/main) without overwriting. */
async function copySkeleton(from: string, to: string, rel = ''): Promise<void> {
  for (const e of await fsp.readdir(from, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (SKELETON_SKIP.has(e.name) || r === 'TeamCode/src/main' || r.startsWith('robot-code-')) continue;
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) {
      await fsp.mkdir(b, { recursive: true });
      await copySkeleton(a, b, r);
    } else if (e.isFile() && !exists(b)) await fsp.copyFile(a, b);
  }
}

export async function downloadSourceAsProject(host: unknown, port: unknown, dest: unknown, templateArg: unknown, rcPortRaw?: unknown) {
  const template = absPath(templateArg, 'templateProjectDir');
  const res = await fetchSource(host, port, dest, rcPortRaw, async (dir) => {
    if (isFtcProject(dir)) return;
    if (!isFtcProject(template)) throw new Error(`${template} is not an FTC project, so it cannot provide the Gradle files.`);
    await copySkeleton(template, dir);
  });
  return { ...res, buildable: isFtcProject(res.dir) };
}

async function writeResponse(r: Response, file: string): Promise<string> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, await bodyOf(r));
  return file;
}

/**
 * Saves the robot log to destFile: the tail (HTTP_ENDPOINTS.robotLog, last 512 KB), or with `full` the whole log
 * (robotLogFull, capped at 32 MB by the robot). The renderer passes `full` from hello.features.logsFull; an older robot
 * that answers 404 gets the tail instead.
 */
export async function downloadRobotLog(hostArg: unknown, portArg: unknown, fileArg: unknown, fullArg?: unknown, rcPortRaw?: unknown): Promise<string> {
  const b = base(hostArg, portArg);
  const file = absPath(fileArg, 'destFile');
  const rcPort = rcPortArg(rcPortRaw);
  if (fullArg === true) {
    const r = await get(b + HTTP_ENDPOINTS.robotLogFull, 120_000, rcPort);
    if (r.ok) return writeResponse(r, file);
    if (r.status !== 404) throw new Error(`${b}${HTTP_ENDPOINTS.robotLogFull}: HTTP ${r.status}`);
  }
  const r = await get(b + HTTP_ENDPOINTS.robotLog, 30_000, rcPort);
  if (!r.ok) throw new Error(`${b}${HTTP_ENDPOINTS.robotLog}: HTTP ${r.status}`);
  return writeResponse(r, file);
}

/** A name from HTTP_ENDPOINTS.logsList: a plain file name (no folder, no "..", no control characters). */
function robotFileName(v: unknown): string {
  const name = str(v, 'name');
  if (!name || name.length > 255 || /[/\\]|\.\.|[\u0000-\u001f]/.test(name)) throw new Error(`Invalid robot log file name: ${name}`);
  return name;
}

/** Saves one file of HTTP_ENDPOINTS.logsList (an RC log or a match log) to destFile; returns destFile. */
export async function downloadRobotFile(hostArg: unknown, portArg: unknown, nameArg: unknown, fileArg: unknown, rcPortRaw?: unknown): Promise<string> {
  const b = base(hostArg, portArg);
  const name = robotFileName(nameArg);
  const file = absPath(fileArg, 'destFile');
  const url = b + HTTP_ENDPOINTS.logFile + encodeURIComponent(name);
  const r = await get(url, 120_000, rcPortArg(rcPortRaw));
  if (r.status === 404) throw new Error(`The robot has no log file named ${name}, or its ${PRODUCT} library is too old to list its log files.`);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return writeResponse(r, file);
}
