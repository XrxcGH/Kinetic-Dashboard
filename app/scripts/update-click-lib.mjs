// The parts of update-click-test.mjs that need no app (tests/updateClick.test.mjs).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const STABLE = /^v(\d+\.\d+\.\d+)$/;
export const newer = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0;

/** The tag of the newest published release older than `version`, from `gh release list --json tagName,isDraft,isPrerelease`. */
export function previousRelease(releases, version) {
  const older = releases
    .filter((r) => !r.isDraft && !r.isPrerelease)
    .map((r) => STABLE.exec(r.tagName)?.[1])
    .filter((v) => v && newer(version, v))
    .sort((a, b) => (newer(a, b) ? -1 : 1));
  return older.length ? `v${older[0]}` : null;
}

/** app-update.yml with its feed replaced by a generic one at `url`.  Its other lines stay. */
export function localFeed(yml, url) {
  const rest = yml.split(/\r?\n/).filter((l) => l && !/^(provider|owner|repo|releaseType|url|useMultipleRangeRequest):/.test(l));
  // One range per request, as GitHub serves them.
  return ['provider: generic', `url: ${url}`, 'useMultipleRangeRequest: false', ...rest, ''].join('\n');
}

/** Serves the files of `dirs` by name on 127.0.0.1, whole or one byte range.  `requests` lists what was asked for. */
export async function serveFiles(dirs) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const name = path.basename(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const file = dirs.map((d) => path.join(d, name)).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    requests.push({ name, range: req.headers.range ?? null, found: !!file });
    if (!file) return res.writeHead(404).end();
    const { size } = fs.statSync(file);
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const start = m ? Number(m[1]) : 0;
    const end = m?.[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (m && start > end) return res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
    res.writeHead(m ? 206 : 200, { 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', ...(m && { 'Content-Range': `bytes ${start}-${end}/${size}` }) });
    fs.createReadStream(file, { start, end }).pipe(res);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${server.address().port}/`, requests, close: () => (server.closeAllConnections(), server.close()) };
}
