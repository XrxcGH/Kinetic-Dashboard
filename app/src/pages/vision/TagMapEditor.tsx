// Tag map editor: view an AprilTag layout on a field drawing, add
// and edit the tags a team measured on its own field, check them, and export the result as a Java AprilTagLibrary
// builder (inches; copy to the clipboard or save a file; nothing is uploaded).
//
// Frames: everything is shown and exported in Kinetic's FTC frame (the DECODE frame). CENTERSTAGE and INTO THE DEEP
// layouts are turned 180 degrees first (field/tagLayouts.ts layoutInKineticFrame), and team tags are entered in it.
//
// Storage: team tags are an app setting (lib/storage.ts, TEAM_TAGS_KEY, one list per layout, and one per season that
// Kinetic has no layout for), not per project.
//
// .fmap (Limelight field map): read and write live in field/tagLayouts.ts, but no button shows until a check with
// a real Limelight records the Limelight map frame (FMAP_FRAME_CONFIRMED; fmapActions() is empty while it is false).
//
// Registration: the Vision page's tools list (pages/vision/tools.ts) adds
// `{ ...TAG_MAP_TOOL, open: openTagMapEditor }`. openTagMapEditor mounts its own
// small host (like components/Modal.tsx's dialog queue, but without needing a host in App).
import { useEffect, useId, useMemo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { create } from 'zustand';
import { Modal } from '../../components/Modal';
import { Icon } from '../../components/icons';
import { notify, notifyError } from '../../components/toast';
import { FIELD_PRESETS, type FieldPreset } from '../../field/presets';
import { drawField } from '../../field/fieldDraw';
import { chipBox, drawChipText } from '../../field/fieldText';
import { FIELD_TILE_BAND, fromFrame, frameHeadingToPedro, makeView, toScreen } from '../../field/fieldView';
import { aroundCands } from '../../field/labelCands';
import { drawOp } from '../../field/overlayDraw';
import { Placer } from '../../field/placer';
import {
  FMAP_FRAME_CONFIRMED,
  JAVA_TAG_LIBRARY_CLASS,
  OWN_TAGS,
  TAG_LAYOUT_IDS,
  TEAM_TAGS_KEY,
  fmapActions,
  fmapText,
  isOwnTagList,
  javaTagLibrarySnippet,
  layoutInKineticFrame,
  layoutToFmap,
  newTeamTag,
  parseFmap,
  readTeamTags,
  tagFacing,
  tagLayout,
  teamTagFromEntry,
  teamTagProblems,
  withTeamTags,
  type TagFieldPose,
  type TagLayout,
  type TeamTag,
} from '../../field/tagLayouts';
import { monoFont, palette, prepCanvas, useElementSize, useStyleVersion } from '../../lib/canvas';
import { openTextFile, saveTextFile } from '../../lib/files';
import { seasonOwnTagList, seasonTagList, useActiveSeason } from '../../lib/season';
import { readJSON, writeJSON } from '../../lib/storage';
import { numberProblem, parseDecimal } from '../../lib/num';
import { plural } from '../../lib/text';
import { refuseNumber, useTypedValue } from '../../components/NumberBox';

/** The Vision page's Tools entry, without `open` (tools.ts adds `open: openTagMapEditor`). */
export const TAG_MAP_TOOL = {
  id: 'tagMap',
  label: 'Tag map',
  hint: "See a season's tags and add yours.",
} as const;

// ------------------------------------------------------------------------------------------------ host

const useTagMapHost = create<{ open: boolean }>(() => ({ open: false }));
let hostRoot: Root | null = null;

function TagMapHost() {
  const open = useTagMapHost((s) => s.open);
  return open ? <TagMapEditor onClose={() => useTagMapHost.setState({ open: false })} /> : null;
}

/** Opens the tag map editor (a dialog). The first call mounts the editor's own small host under document.body. */
export function openTagMapEditor(): void {
  if (!hostRoot) {
    const el = document.createElement('div');
    el.dataset.host = 'tag-map-editor';
    document.body.appendChild(el);
    hostRoot = createRoot(el);
    hostRoot.render(<TagMapHost />);
  }
  useTagMapHost.setState({ open: true });
}

// ------------------------------------------------------------------------------------------------ storage

type TeamTagStore = Record<string, TeamTag[]>;

function readStore(): TeamTagStore {
  const raw = readJSON<unknown>(TEAM_TAGS_KEY, {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as TeamTagStore) : {};
}

/** The field drawing that belongs to a layout (a preset naming it), or null for plain 12 ft tiles. */
function presetForLayout(id: string): FieldPreset | null {
  return FIELD_PRESETS.find((p) => p.tagLayout === id && p.size > 0) ?? null;
}

/** "BIOBUZZ (2026-2027)", or "My own tags". */
function layoutName(id: string): string {
  const l = tagLayout(id);
  if (!l) return OWN_TAGS.name;
  return l.season === 'any' ? `${l.name} (SDK samples)` : `${l.name} (${l.season})`;
}

const fmt = (v: number, d = 1) => (Number(v.toFixed(d)) + 0).toString();
/** How many problems the list shows before "And N more." */
const PROBLEMS_SHOWN = 8;

// ------------------------------------------------------------------------------------------------ editor

function TagMapEditor({ onClose }: { onClose(): void }) {
  const season = useActiveSeason();
  // The season's layout until one is picked: an imported pack loads just after the first look at the season.
  const [pickedLayout, setLayoutId] = useState<string | null>(null);
  const seasonList = seasonTagList(season.pack);
  const layoutId = pickedLayout ?? seasonList;
  const [store, setStore] = useState<TeamTagStore>(readStore);
  const [selected, setSelected] = useState<number | null>(null);
  const [newId, setNewId] = useState('');
  const uid = useId();

  const layout = tagLayout(layoutId) ?? OWN_TAGS;
  const teamTags = useMemo(() => readTeamTags(store, layoutId), [store, layoutId]);
  const own = isOwnTagList(layoutId);
  const empty = own && !teamTags.length;
  const ownList = seasonOwnTagList(season.pack);
  // The season's own tags stay here to look at when it gets a layout later.
  const offerOwn = isOwnTagList(seasonList) || layoutId === ownList || readTeamTags(store, ownList).length > 0;
  // Tags the team saved in another list: under a layout (up to 1.9.30), or before this season had one.
  const elsewhere = useMemo(
    () =>
      (own ? TAG_LAYOUT_IDS : layoutId === seasonList ? [ownList] : []).flatMap((id) => {
        const tags = readTeamTags(store, id).filter((t) => !teamTags.some((x) => x.id === t.id));
        return tags.length ? [{ id, tags }] : [];
      }),
    [own, layoutId, seasonList, ownList, store, teamTags],
  );
  const merged = useMemo(() => withTeamTags(layout, teamTags), [layout, teamTags]);
  const problems = useMemo(() => teamTagProblems(layout, teamTags), [layout, teamTags]);
  const snippet = useMemo(() => (empty || problems.length ? '' : javaTagLibrarySnippet(merged)), [empty, problems, merged]);
  const sel = selected != null && selected < teamTags.length ? teamTags[selected] : null;

  const setTags = (next: TeamTag[]) => {
    setStore((prev) => {
      const out = { ...prev, [layoutId]: next };
      if (!next.length && !own) delete out[layoutId];
      writeJSON(TEAM_TAGS_KEY, out);
      return out;
    });
  };
  const patchSelected = (patch: Partial<TeamTag>) => {
    if (selected == null || !sel) return;
    setTags(teamTags.map((t, i) => (i === selected ? { ...t, ...patch } : t)));
  };

  // The id the Add button suggests: the first layout tag with no field pose and no team tag, else the next free id.
  const kinetic = useMemo(() => layoutInKineticFrame(layout), [layout]);
  const unposed = useMemo(
    () => [...kinetic.tags.filter((t) => !t.pose).map((t) => t.id), ...kinetic.clusters.flatMap((c) => c.members.map((m) => m.id))],
    [kinetic],
  );
  const suggestion = useMemo(() => {
    const taken = new Set(teamTags.map((t) => t.id));
    const free = unposed.find((id) => !taken.has(id));
    if (free != null) return free;
    const all = [...unposed, ...kinetic.tags.map((t) => t.id), ...teamTags.map((t) => t.id)];
    return all.length ? Math.max(...all) + 1 : 1;
  }, [teamTags, unposed, kinetic]);
  const addText = newId.trim() || String(suggestion);
  const addNum = Number(addText);
  const addBad = !Number.isInteger(addNum) || addNum < 0;
  const addTaken = !addBad && teamTags.some((t) => t.id === addNum);

  const addTag = () => {
    if (addBad || addTaken) return;
    setTags([...teamTags, newTeamTag(layout, addNum)]);
    setSelected(teamTags.length);
    setNewId('');
  };
  const removeTag = (i: number) => {
    setTags(teamTags.filter((_, j) => j !== i));
    setSelected((s) => (s == null ? null : s === i ? null : s > i ? s - 1 : s));
  };

  const copyJava = () => {
    if (!snippet) return;
    navigator.clipboard.writeText(snippet).then(
      () => notify(`Copied ${JAVA_TAG_LIBRARY_CLASS} as Java code.`, 'ok'),
      (e) => notifyError('Could not copy the Java code', e),
    );
  };
  const saveJava = () => {
    if (!snippet) return;
    saveTextFile(`${JAVA_TAG_LIBRARY_CLASS}.java`, snippet, [{ name: 'Java', extensions: ['java'] }]).then(
      (path) => {
        if (path) notify(path === 'download' ? `Downloaded ${JAVA_TAG_LIBRARY_CLASS}.java.` : `Saved ${path}.`, 'ok');
      },
      (e) => notifyError('Could not save the Java file', e),
    );
  };

  const posed = merged.tags.filter((t) => t.pose).length;
  const total = merged.tags.length + merged.clusters.reduce((n, c) => n + c.members.length, 0);
  const posedText =
    posed === 0
      ? total === 1
        ? 'The tag has no field pose. The export lists it without one.'
        : `None of the ${total} tags has a field pose. The export lists them without one.`
      : posed === total
        ? total === 1
          ? 'The tag has a field pose.'
          : `All ${total} tags have a field pose.`
        : `${posed} of ${total} tags ${posed === 1 ? 'has' : 'have'} a field pose; the ${total - posed === 1 ? 'other is' : 'others are'} listed in the export without one.`;
  const frameText = kinetic.frame.turned
    ? `Shown in the FTC field frame: the ${layout.name} poses are turned 180 degrees.`
    : 'Shown in the FTC field frame.';

  return (
    <Modal
      title="Tag map"
      onClose={onClose}
      width="min(1040px, calc((100vw - 32px) / var(--css-zoom, 1)))"
      actions={
        <>
          {fmapActions().length > 0 && <FmapButtons layout={merged} teamTags={teamTags} onImport={setTags} />}
          <button type="button" className="btn" onClick={copyJava} disabled={!snippet}>
            <Icon name="copy" size={14} /> Copy Java
          </button>
          <button type="button" className="btn" onClick={saveJava} disabled={!snippet}>
            <Icon name="download" size={14} /> Save Java file
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 'var(--space-5)', alignItems: 'start' }}>
        <div className="col" style={{ minWidth: 0 }}>
          <TagFieldView layout={merged} layoutId={layoutId} teamIds={teamTags.map((t) => t.id)} selectedId={sel?.id ?? null} />
          <TagLegend />
          <p className="hint" style={{ margin: 0 }}>
            {empty ? `${isOwnTagList(seasonList) ? 'This season’s field has no tag layout in Kinetic. ' : ''}Add the tags you measured, or pick a layout to see its tags.` : `${frameText} ${posedText}`}
          </p>
        </div>

        <div className="col" style={{ minWidth: 0, gap: 'var(--space-4)' }}>
          <div className="col" style={{ gap: 4 }}>
            <label className="label" htmlFor={`${uid}-layout`}>
              Layout
            </label>
            <select
              id={`${uid}-layout`}
              className="select"
              value={layoutId}
              onChange={(e) => {
                setLayoutId(e.target.value);
                setSelected(null);
                setNewId('');
              }}
            >
              {offerOwn && <option value={ownList}>{OWN_TAGS.name}</option>}
              {TAG_LAYOUT_IDS.map((id) => (
                <option key={id} value={id}>
                  {layoutName(id)}
                </option>
              ))}
            </select>
          </div>

          <section className="col" aria-labelledby={`${uid}-team`} style={{ gap: 'var(--space-2)' }}>
            <h3 id={`${uid}-team`} style={{ margin: 0, fontSize: 15 }}>
              Team-measured tags
            </h3>
            {teamTags.length === 0 ? (
              <p className="hint" style={{ margin: 0 }}>
                None yet. Add a tag to give it the position you measured on your field.
              </p>
            ) : (
              <ul className="col" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 4 }}>
                {teamTags.map((t, i) => (
                  <li key={i} className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
                    <button
                      type="button"
                      className={`btn small${i === selected ? ' primary' : ''}`}
                      aria-pressed={i === selected}
                      onClick={() => setSelected(i === selected ? null : i)}
                      style={{ flex: '1 1 auto', minWidth: 0, justifyContent: 'flex-start', textAlign: 'left', paddingBlock: 4 }}
                    >
                      <span style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                        Tag {t.id}: x {fmt(t.x)}, y {fmt(t.y)}, z {fmt(t.z)} in, facing {fmt(t.yawDeg)}°
                      </span>
                    </button>
                    <button type="button" className="btn ghost icon small" aria-label={`Remove tag ${t.id}`} title={`Remove tag ${t.id}`} onClick={() => removeTag(i)}>
                      <Icon name="trash" size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {elsewhere.map(({ id, tags }) => (
              <div key={id} className="row" style={{ gap: 8 }}>
                <span className="hint" style={{ flex: '1 1 160px' }}>
                  {plural(tags.length, teamTags.length ? 'more tag' : 'tag')} you measured {tags.length === 1 ? 'is' : 'are'} saved under {layoutName(id)}.
                </span>
                <button type="button" className="btn small" onClick={() => setTags([...teamTags, ...tags])}>
                  <Icon name="plus" size={14} /> Use here, too
                </button>
              </div>
            ))}
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <div className="col" style={{ gap: 4 }}>
                <label className="label" htmlFor={`${uid}-new`}>
                  Tag id
                </label>
                <input
                  id={`${uid}-new`}
                  className="input small mono"
                  style={{ width: 96 }}
                  inputMode="numeric"
                  value={newId}
                  placeholder={String(suggestion)}
                  aria-invalid={addBad || addTaken ? true : undefined}
                  aria-describedby={addBad || addTaken ? `${uid}-new-err` : undefined}
                  onChange={(e) => setNewId(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addTag();
                  }}
                />
              </div>
              <button type="button" className="btn small" onClick={addTag} disabled={addBad || addTaken}>
                <Icon name="plus" size={14} /> Add tag
              </button>
            </div>
            {(addBad || addTaken) && (
              <p id={`${uid}-new-err`} className="hint text-stop" style={{ margin: 0 }}>
                <span aria-hidden>✕ </span>
                {addBad ? 'The id must be a whole number, 0 or more.' : `Tag ${addNum} is already in the list.`}
              </p>
            )}
          </section>

          {sel && <TagForm key={`${layoutId}-${selected}`} tag={sel} onChange={patchSelected} />}

          <div className="col" style={{ gap: 4 }}>
            {/* Only the one-line summary is live, so each keystroke does not read the whole list aloud. */}
            <div aria-live="polite">
              {empty ? null : problems.length === 0 ? (
                <p className="hint" style={{ margin: 0, color: 'var(--text-2)' }}>
                  <span className="text-go" aria-hidden>
                    ✓{' '}
                  </span>
                  No problems: the layout and your tags are ready to export.
                </p>
              ) : (
                <p className="hint text-stop" style={{ margin: 0 }}>
                  <span aria-hidden>✕ </span>
                  Fix {problems.length === 1 ? 'this problem' : `these ${problems.length} problems`} to export:
                </p>
              )}
            </div>
            {problems.length > 0 && (
              <ul className="hint" style={{ margin: 0, paddingLeft: 18, color: 'var(--text-2)' }}>
                {problems.slice(0, PROBLEMS_SHOWN).map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
                {problems.length > PROBLEMS_SHOWN && <li>And {problems.length - PROBLEMS_SHOWN} more.</li>}
              </ul>
            )}
          </div>

          <p className="hint" style={{ margin: 0 }}>
            Team tags are saved in Kinetic on this laptop, one list per layout or season, and not with the project. To use them in your
            robot code, copy or save the Java: it builds an SDK AprilTagLibrary in inches for AprilTagProcessor.
          </p>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ the tag form

function NumField({ id, label, value, onChange }: { id: string; label: string; value: number; onChange(v: number): void }) {
  const [text, setText] = useState<string | null>(null);
  const typed = useTypedValue(value, onChange);
  const bad = text !== null && !Number.isFinite(parseDecimal(text));
  return (
    <div className="col" style={{ gap: 4, minWidth: 0 }}>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="input small mono"
        inputMode="decimal"
        value={text ?? String(value)}
        aria-invalid={bad ? true : undefined}
        onChange={(e) => {
          const s = e.target.value;
          setText(s);
          const n = parseDecimal(s);
          if (Number.isFinite(n)) typed.store(n);
          else typed.refuse();
        }}
        onBlur={() => {
          const why = numberProblem(text ?? '');
          if (why) refuseNumber(why);
          setText(null);
          typed.end();
        }}
      />
    </div>
  );
}

function TagForm({ tag, onChange }: { tag: TeamTag; onChange(p: Partial<TeamTag>): void }) {
  const uid = useId();
  return (
    <section className="col" aria-labelledby={`${uid}-h`} style={{ gap: 'var(--space-2)', padding: 'var(--space-3)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)' }}>
      <h3 id={`${uid}-h`} style={{ margin: 0, fontSize: 14 }}>
        Edit tag {tag.id}
      </h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 'var(--space-2) var(--space-3)' }}>
        <NumField id={`${uid}-id`} label="Id" value={tag.id} onChange={(v) => onChange({ id: v })} />
        <div className="col" style={{ gap: 4, minWidth: 0, gridColumn: 'span 2' }}>
          <label className="label" htmlFor={`${uid}-name`}>
            Name
          </label>
          <input id={`${uid}-name`} className="input small" value={tag.name} maxLength={60} onChange={(e) => onChange({ name: e.target.value })} />
        </div>
        <div className="col" style={{ gap: 4, minWidth: 0 }}>
          <span className="label" id={`${uid}-fam`}>
            Family
          </span>
          <span className="mono" aria-labelledby={`${uid}-fam`} style={{ fontSize: 13, lineHeight: 'var(--control-h-sm)' }}>
            tag36h11
          </span>
        </div>
        <NumField id={`${uid}-size`} label="Size (in)" value={tag.size} onChange={(v) => onChange({ size: v })} />
        <NumField id={`${uid}-x`} label="X (in)" value={tag.x} onChange={(v) => onChange({ x: v })} />
        <NumField id={`${uid}-y`} label="Y (in)" value={tag.y} onChange={(v) => onChange({ y: v })} />
        <NumField id={`${uid}-z`} label="Z (in)" value={tag.z} onChange={(v) => onChange({ z: v })} />
        <NumField id={`${uid}-yaw`} label="Facing (°)" value={tag.yawDeg} onChange={(v) => onChange({ yawDeg: v })} />
        <NumField id={`${uid}-tilt`} label="Tilt (°)" value={tag.tiltDeg} onChange={(v) => onChange({ tiltDeg: v })} />
      </div>
      <p className="hint" style={{ margin: 0 }}>
        Size is the black square&apos;s edge. X, Y, and Z are from the field center, Z up from the tiles. Facing is the way the
        tag looks, counterclockwise from +X (0 faces the audience wall). Tilt is how far its face leans back: 0 is
        vertical, and 90 lies flat facing up.
      </p>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ field drawing

function TagLegend() {
  return (
    <div className="row hint" style={{ gap: 'var(--space-3)' }}>
      <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
          <rect x="3" y="3" width="8" height="8" fill="var(--text-2)" />
        </svg>
        Layout tag
      </span>
      <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
          <path d="M7 1.5 L12.5 7 L7 12.5 L1.5 7 Z" fill="var(--panel)" stroke="var(--accent)" strokeWidth="2" />
        </svg>
        Team-measured tag
      </span>
      <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden>
          <path d="M2 7 H14 M10 3.5 L14 7 L10 10.5" fill="none" stroke="var(--text-2)" strokeWidth="1.6" />
        </svg>
        Way the tag faces
      </span>
    </div>
  );
}

function TagFieldView({ layout, layoutId, teamIds, selectedId }: { layout: TagLayout; layoutId: string; teamIds: number[]; selectedId: number | null }) {
  const [boxRef, size] = useElementSize<HTMLDivElement>();
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const styleVersion = useStyleVersion();
  const preset = presetForLayout(layoutId);
  const side = Math.floor(Math.min(size.width, 460));
  const teamKey = teamIds.join(',');
  const posedTags = useMemo(() => layout.tags.filter((t): t is typeof t & { pose: TagFieldPose } => !!t.pose), [layout]);
  const team = useMemo(() => new Set(teamKey ? teamKey.split(',').map(Number) : []), [teamKey]);
  const label =
    posedTags.length === 0
      ? `${layout.name} field drawing: no tag has a field pose yet.`
      : `${layout.name} field drawing with ${posedTags.length} tag${posedTags.length === 1 ? '' : 's'}: ` +
        posedTags
          .map((t) => `${t.id}${team.has(t.id) ? ' (team)' : ''} at x ${fmt(t.pose.x)}, y ${fmt(t.pose.y)} facing ${fmt(tagFacing(t.pose).yawDeg, 0)}°`)
          .join('; ') +
        '.';

  useEffect(() => {
    if (!canvas || side < 40) return;
    const ctx = prepCanvas(canvas, side, side);
    if (!ctx) return;
    const P = palette();
    const S = preset?.size ?? 144;
    const tiles = preset?.tiles ?? 6;
    ctx.clearRect(0, 0, side, side);
    const v = makeView(side, side, S, 0, false, 10, FIELD_TILE_BAND);
    const placer = new Placer(side, side, { deferred: true });
    drawField(ctx, v, tiles, P, 'ftc', placer);
    if (preset) {
      const read = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      for (const op of preset.ops) if (op.op !== 'text') drawOp(ctx, v, op, 'pedro', 18, 18, { P, read }, placer, 30);
    }
    const font = monoFont(11, 600);
    for (const t of posedTags) {
      const p = t.pose;
      const [px, py] = fromFrame('ftc', S, p.x, p.y);
      const [sx, sy] = toScreen(v, px, py);
      const f = tagFacing(p);
      const h = frameHeadingToPedro('ftc', (f.yawDeg * Math.PI) / 180);
      const [ax, ay] = toScreen(v, px + Math.cos(h), py + Math.sin(h));
      const len = Math.hypot(ax - sx, ay - sy) || 1;
      const ux = (ax - sx) / len;
      const uy = (ay - sy) / len;
      const isTeam = team.has(t.id);
      const r = 5;
      ctx.save();
      if (Math.abs(f.tiltDeg) < 80) {
        // the facing arrow
        const ex = sx + ux * 16;
        const ey = sy + uy * 16;
        ctx.strokeStyle = isTeam ? P.accent : P.text2;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.moveTo(ex - ux * 4 - uy * 3.5, ey - uy * 4 + ux * 3.5);
        ctx.lineTo(ex, ey);
        ctx.lineTo(ex - ux * 4 + uy * 3.5, ey - uy * 4 - ux * 3.5);
        ctx.stroke();
        placer.line(sx, sy, ex, ey, 1);
      }
      if (t.id === selectedId) {
        ctx.strokeStyle = P.accentStrong;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, r + 5, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      if (isTeam) {
        ctx.moveTo(sx, sy - r - 1.5);
        ctx.lineTo(sx + r + 1.5, sy);
        ctx.lineTo(sx, sy + r + 1.5);
        ctx.lineTo(sx - r - 1.5, sy);
        ctx.closePath();
        ctx.fillStyle = P.panel;
        ctx.fill();
        ctx.strokeStyle = P.accent;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.rect(sx - r + 1, sy - r + 1, 2 * r - 2, 2 * r - 2);
        ctx.fillStyle = P.text2;
        ctx.fill();
      }
      ctx.restore();
      placer.block(sx, sy, r + (t.id === selectedId ? 7 : 2));
      const text = String(t.id);
      const chip = chipBox(ctx, font, text);
      placer.label({
        prio: t.id === selectedId ? 70 : 50,
        w: chip.w,
        h: chip.h,
        em: 11,
        group: 'tag',
        text: chip.text,
        keep: true,
        cands: aroundCands(sx, sy, r + 3, chip.w, chip.h, 3, placer),
        draw: (b) => drawChipText(ctx, text, b, { font, color: P.text, bg: P.panel, border: P.border, src: 'tagmap:tag' }),
      });
    }
    placer.flush();
  }, [canvas, side, posedTags, team, selectedId, preset, styleVersion]);

  return (
    <div ref={boxRef} style={{ width: '100%', maxWidth: 460 }}>
      <canvas ref={setCanvas} role="img" aria-label={label} style={{ display: 'block', width: side, height: side }} />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ .fmap (not offered yet)

/** Import and export of a Limelight .fmap; rendered only when fmapActions() is not empty (FMAP_FRAME_CONFIRMED). */
function FmapButtons({ layout, teamTags, onImport }: { layout: TagLayout; teamTags: TeamTag[]; onImport(tags: TeamTag[]): void }) {
  if (!FMAP_FRAME_CONFIRMED) return null;
  const actions = fmapActions();
  const doExport = () => {
    const { fmap, skipped } = layoutToFmap(layout);
    saveTextFile(`${layout.id}.fmap`, fmapText(fmap), [{ name: 'Limelight field map', extensions: ['fmap'] }]).then(
      (path) => {
        if (!path) return;
        const note = skipped.length ? ` ${skipped.length} tag${skipped.length === 1 ? ' has' : 's have'} no field pose and ${skipped.length === 1 ? 'is' : 'are'} left out.` : '';
        notify(`Saved the field map.${note}`, 'ok');
      },
      (e) => notifyError('Could not save the field map', e),
    );
  };
  const doImport = () => {
    openTextFile([{ name: 'Limelight field map', extensions: ['fmap', 'json'] }]).then(
      (file) => {
        if (!file) return;
        const { tags, problems } = parseFmap(file.text);
        if (problems.length) return void notify(`${file.name} was not imported: ${problems[0]}`, 'err');
        const byId = new Map(teamTags.map((t) => [t.id, t] as const));
        for (const t of tags) if (t.pose) byId.set(t.id, teamTagFromEntry({ ...t, pose: t.pose }));
        onImport([...byId.values()]);
        notify(`Imported ${tags.length} tag${tags.length === 1 ? '' : 's'} from ${file.name}.`, 'ok');
      },
      (e) => notifyError('Could not read the field map', e),
    );
  };
  return (
    <>
      {actions.includes('import') && (
        <button type="button" className="btn" onClick={doImport}>
          <Icon name="upload" size={14} /> Import .fmap
        </button>
      )}
      {actions.includes('export') && (
        <button type="button" className="btn" onClick={doExport}>
          <Icon name="download" size={14} /> Save .fmap
        </button>
      )}
    </>
  );
}
