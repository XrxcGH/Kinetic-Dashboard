// "Export all routes" (CONTROLLERS-SPEC section 8.4): a picker of every route this view can export (live route topics
// and the project's .kauto files merged by name, the .kauto winning and marked "Also live on the robot"; paths on their
// own with "Include paths"), checked by default, with the alliance (Red, Blue, or Both = two images for an auto that
// flips), an optional contact sheet (index.png, 3 per row), and the shared options.  Save draws one PNG per route and
// alliance and saves them all at once (exportSaveMany: one new subfolder in the desktop app, up to 30 downloads in a
// browser, with the "Downloaded 30 of N" note).  "Show no-go areas" (saved with the route sheet options, on by default)
// draws the project's no-go areas on the autos and paths; live routes follow their Field view's own "No-go areas".
import { useEffect, useId, useMemo, useState } from 'react';
import { Modal } from '../Modal';
import { Seg } from '../pickers';
import { Switch } from '../Switch';
import { navigate } from '../../lib/nav';
import { fitScale, type ExportScale } from '../../lib/pngBytes';
import { canvasToPng } from '../../lib/pngExport';
import { errorText } from '../../lib/text';
import { renderContactSheet, renderRouteSheet, routeSheetLayout, thumbnailOf, type ContactThumb } from '../../field/fieldSheet';
import { allianceWord, mergeRouteSources, routeFileName, routeSheetTitle, uniqueFileNames, type Alliance } from '../../field/fieldSheetLayout';
import { exportSaveMany } from './exportActions';
import { EXPORT_SCALES, exportTeamLine, useExportOptions } from './exportOptions';
import { EXPORT_THEME_OPTIONS } from './ExportPngDialog';
import { ROUTE_SHEET_STORE, routeFontsReady, routeSheetEnv, type RouteSheetSource } from './routeSheetAdapter';
import { notify } from '../toast';
import './export.css';

const CONTACT_SHEET_FILE = 'index.png';

export type AllianceChoice = Alliance | 'both';

/** What the dialog lists: the live routes, the project's autos, and its paths (shown with "Include paths"). */
export interface ExportAllSources {
  live: RouteSheetSource[];
  autos: RouteSheetSource[];
  paths: RouteSheetSource[];
  /** Why a group is empty or partial ("Choose your FTC project folder…"), shown under the list. */
  note?: string;
}

export interface ExportAllDialogProps {
  /** Default "Export all routes as PNG". */
  title?: string;
  onClose(): void;
  /** Loads the sources when the dialog opens. */
  load(): Promise<ExportAllSources>;
  /** The alliance picked first (the page's or the Auto Builder's current one). */
  defaultAlliance: Alliance;
  /** The subfolder name in the desktop app (a date and time are added). */
  folderLabel?: string;
}

const ALLIANCE_CHOICES: { value: AllianceChoice; label: string }[] = [
  { value: 'red', label: 'Red' },
  { value: 'blue', label: 'Blue' },
  { value: 'both', label: 'Both' },
];

const KIND_TEXT: Record<RouteSheetSource['kind'], string> = { live: 'Live route', auto: 'Auto', path: 'Path' };

/** The alliances to draw a source for. */
function alliancesFor(s: RouteSheetSource, choice: AllianceChoice): (Alliance | null)[] {
  if (!s.perAlliance) return [null];
  return choice === 'both' ? ['red', 'blue'] : [choice];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Lets the browser paint between sheets (a status line updates; the window stays responsive). */
const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

export function ExportAllDialog({ title = 'Export all routes as PNG', onClose, load, defaultAlliance, folderLabel = 'Kinetic routes' }: ExportAllDialogProps) {
  const [stored, update] = useExportOptions(ROUTE_SHEET_STORE);
  const [sources, setSources] = useState<ExportAllSources | null>(null);
  const [loadError, setLoadError] = useState('');
  const [unchecked, setUnchecked] = useState<Set<string>>(() => new Set());
  const [alliance, setAlliance] = useState<AllianceChoice>(defaultAlliance);
  const [includePaths, setIncludePaths] = useState(false);
  const [contactSheet, setContactSheet] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const idBase = useId();

  useEffect(() => {
    let alive = true;
    load().then(
      (s) => alive && setSources(s),
      (e) => alive && setLoadError(errorText(e)),
    );
    return () => {
      alive = false;
    };
    // load once per opening (the dialog mounts each time it opens)
  }, []);

  const rows = useMemo(() => {
    if (!sources) return [];
    const merged = mergeRouteSources(sources.live, sources.autos);
    return includePaths ? [...merged, ...sources.paths.map((p) => ({ ...p, alsoLive: false }))] : merged;
  }, [sources, includePaths]);
  const chosen = rows.filter((r) => !unchecked.has(r.key));
  const anyFlips = rows.some((r) => r.perAlliance);
  const projectFiles = rows.some((r) => r.kind !== 'live');
  const liveListed = rows.some((r) => r.kind === 'live');
  const imageCount = chosen.reduce((n, r) => n + alliancesFor(r, alliance).length, 0) + (contactSheet && chosen.length ? 1 : 0);
  const team = exportTeamLine();

  const toggle = (key: string, on: boolean) =>
    setUnchecked((cur) => {
      const next = new Set(cur);
      if (on) next.delete(key);
      else next.add(key);
      return next;
    });

  const onSave = async () => {
    setBusy(true);
    try {
      await routeFontsReady();
      const env = routeSheetEnv();
      const opts = { ...stored.opts, route: '', title: '' };
      const theme = stored.theme;
      const jobs = chosen.flatMap((s) => alliancesFor(s, alliance).map((a) => ({ s, a })));
      const files: { name: string; bytes: Uint8Array; scale: ExportScale }[] = [];
      const thumbs: ContactThumb[] = [];
      const names: string[] = [];
      for (let i = 0; i < jobs.length; i++) {
        const { s, a } = jobs[i];
        setStatus(`Drawing ${i + 1} of ${jobs.length}: ${s.name}${a ? ` (${allianceWord(a)})` : ''}`);
        await breathe();
        const data = s.sheet(a);
        if (!data) continue;
        const layout = routeSheetLayout(data, opts, theme, env);
        const scale = fitScale(layout.width, layout.height, stored.scale);
        const canvas = renderRouteSheet(data, opts, theme, scale, undefined, env);
        const name = routeFileName(routeSheetTitle('', data.plan, data.name), a ?? data.plan?.alliance ?? null);
        names.push(name);
        files.push({ name, bytes: await canvasToPng(canvas, { Title: name.replace(/\.png$/i, '') }), scale });
        if (contactSheet) thumbs.push({ name: name.replace(/\.png$/i, ''), canvas: thumbnailOf(canvas, 600 * Math.min(2, stored.scale)), w: layout.width, h: layout.height });
      }
      if (!files.length) {
        setStatus('Nothing could be drawn. Check the routes in the Auto Builder.');
        return;
      }
      // index.png is the contact sheet's: a route named "Index" becomes "Index (2).png", never overwritten by it
      const unique = uniqueFileNames(names, contactSheet ? [CONTACT_SHEET_FILE] : []);
      unique.forEach((n, i) => (files[i].name = n));
      if (contactSheet && thumbs.length) {
        setStatus('Drawing the contact sheet');
        await breathe();
        // its own try: a contact sheet that cannot be drawn (very many routes) never costs the route images
        try {
          const index = renderContactSheet(thumbs, theme, Math.min(2, stored.scale) as ExportScale, env);
          files.push({ name: CONTACT_SHEET_FILE, bytes: await canvasToPng(index, { Title: 'Routes' }), scale: stored.scale });
        } catch (e) {
          notify(`The contact sheet was skipped: ${errorText(e)}`, 'warn');
        }
      }
      setStatus('Saving');
      await exportSaveMany(files, folderLabel, stored.scale);
      onClose();
    } catch (e) {
      setStatus(`The images could not be drawn: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const listId = `${idBase}-list`;
  const loading = !sources && !loadError;

  return (
    <Modal
      title={title}
      onClose={onClose}
      width="min(760px, calc(100vw - 32px))"
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={() => void onSave()} disabled={busy || loading || imageCount === 0}>
            {imageCount > 0 ? `Save ${plural(imageCount, 'image', 'images')}…` : 'Save images…'}
          </button>
        </>
      }
    >
      <div className="xp-all">
        <div className="form-grid xp-options">
          <span className="label" id={listId}>
            Routes
          </span>
          <div className="xp-field" role="group" aria-labelledby={listId}>
            {loading && <p className="hint">Looking for routes…</p>}
            {loadError && <p className="hint text-stop">The routes could not be listed: {loadError}</p>}
            {sources && !rows.length && <p className="hint">No routes to export. The robot publishes them with Kinetic.route(…), and the Auto Builder saves autos in the project folder.</p>}
            {rows.length > 0 && (
              <>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  <button type="button" className="btn ghost small" onClick={() => setUnchecked(new Set())} disabled={busy}>
                    Select all
                  </button>
                  <button type="button" className="btn ghost small" onClick={() => setUnchecked(new Set(rows.map((r) => r.key)))} disabled={busy}>
                    Select none
                  </button>
                </div>
                <ul className="xp-all-list">
                  {rows.map((r) => (
                    <li key={r.key}>
                      <label className="checkbox" style={{ alignItems: 'flex-start' }}>
                        <input type="checkbox" checked={!unchecked.has(r.key)} disabled={busy} onChange={(e) => toggle(r.key, e.target.checked)} />
                        <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                          {r.name}
                          <span className="muted"> · {KIND_TEXT[r.kind]}</span>
                          {r.alsoLive && <span className="muted"> · Also live on the robot</span>}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {sources?.note && <p className="hint">{sources.note}</p>}
          </div>

          <span className="label">Alliance</span>
          <div className="xp-field">
            <Seg<AllianceChoice> ariaLabel="Alliance" value={alliance} options={ALLIANCE_CHOICES} onChange={(v) => setAlliance(v)} disabled={busy} />
            <p className="hint">{anyFlips ? 'Both makes two images of each auto. Live routes keep their own alliance.' : 'Live routes keep their own alliance.'}</p>
          </div>

          <span className="label">Include paths</span>
          <div className="xp-field">
            <Switch checked={includePaths} onChange={setIncludePaths} ariaLabel="Include paths" disabled={busy || !sources?.paths.length} />
          </div>

          <span className="label">Show no-go areas</span>
          <div className="xp-field">
            <Switch
              checked={stored.opts.showKeepOuts}
              onChange={(showKeepOuts) => update({ opts: { ...stored.opts, showKeepOuts } })}
              ariaLabel="Show no-go areas"
              disabled={busy || !projectFiles}
            />
            {liveListed && <p className="hint">{'Applies to autos and paths. Live routes follow the "No-go areas" setting of their field view.'}</p>}
          </div>

          <span className="label">Contact sheet (index.png)</span>
          <div className="xp-field">
            <Switch checked={contactSheet} onChange={setContactSheet} ariaLabel="Contact sheet (index.png)" disabled={busy} />
          </div>

          <span className="label">Mode</span>
          <div className="xp-field">
            <Seg ariaLabel="Mode" value={stored.theme} options={EXPORT_THEME_OPTIONS} onChange={(theme) => update({ theme })} disabled={busy} />
          </div>

          <span className="label">Scale</span>
          <div className="xp-field">
            <Seg ariaLabel="Scale" value={stored.scale} options={EXPORT_SCALES.map((s) => ({ value: s, label: `${s}×` }))} onChange={(scale) => update({ scale })} disabled={busy} />
          </div>

          <span className="label">Date</span>
          <div className="xp-field">
            <Switch checked={stored.opts.date} onChange={(date) => update({ opts: { ...stored.opts, date } })} ariaLabel="Date" disabled={busy} />
          </div>

          <label className="label" htmlFor={`${idBase}-orientation`}>
            Orientation
          </label>
          <select
            id={`${idBase}-orientation`}
            className="select xp-field"
            value={stored.opts.orientation}
            disabled={busy}
            onChange={(e) => update({ opts: { ...stored.opts, orientation: e.target.value === 'audience' ? 'audience' : 'screen' } })}
          >
            <option value="screen">As on screen</option>
            <option value="audience">Audience view (rotation 0)</option>
          </select>

          <span className="label">Team</span>
          <div className="xp-field xp-team">
            <span>{team || 'No team set'}</span>
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                onClose();
                navigate('settings', { section: 'team' });
              }}
            >
              Edit in Settings
            </button>
          </div>
        </div>
        {/* always in the page, so screen readers announce each change; one line is kept so the dialog does not jump */}
        <p className="hint" role="status" style={{ margin: 0, minHeight: '1.5em' }}>
          {status}
        </p>
      </div>
    </Modal>
  );
}
