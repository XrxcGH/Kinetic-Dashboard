// Tunables: try the robot's constants live, keep them on the robot, and write them back into the Java code.
// Layout: page header with the actions (always visible; only the list scrolls), a filter bar, the group tree on the
// left, and the fields grouped in rounded rows on the right.  Each row states its status with an icon and a word
// (Modified, Saved; a lock with "Read-only" for screen readers), never with color alone.  @KineticTunable metadata
// adds a label (the Java name below it), a description, units and range chips, and "Locked while running"; Snapshot
// shows the robot's paste-ready list of tuned values; live Kinetic.pidf gains get their own group at the top.  A field
// names its source in a badge (Kinetic, FTC Dashboard @Config, or Panels @Configurable) when the page mixes sources or
// the field is not from Kinetic, and a field FTC Dashboard can change too says so.  Read-only rows show their value as
// plain text; the group header says why once.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FieldDoc } from '@shared/ipc';
import { HTTP_ENDPOINTS, type TunableField, type TunableGroup } from '@shared/protocol';
import { modifiedGains, useGainStarts } from '../robot/gainStarts';
import { ANY_VALUES, TUNABLES } from '../robot/contact';
import { useOldSince } from '../robot/selectors';
import { robotHttpUrl } from '../robot/robotUrls';
import { useRobot } from '../robot/store';
import { isElectron, native } from '../lib/ipc';
import { openDoc, SETUP_DOC, useNav } from '../lib/nav';
import { useLiveTuningLocked } from '../components/tunables/TunableEditor';
import { LOCK_REASON, liveGainTopics, tunableSnapshot, tunableSource } from '../components/tunables/tunableMeta';
import { confirmRevertAll, revertableCount } from '../components/tunables/revertAll';
import { notify, notifyError } from '../components/toast';
import { chooseProjectDir, useProjectDir } from '../lib/appSettings';
import { WriteToCodeModal, type WriteToCodeState } from './tunables/WriteToCodeModal';
import { changeKey, selectorProjectWrite, splitByMap, withDerivedNotes, withMapMeta } from './tunables/templateMap';
import { useSetupResolution } from '../lib/useSetupResolution';
import { joinPath } from '../lib/paths';
import { useTemplateProject } from '../lib/useTemplateProject';
import { SnapshotModal } from './tunables/SnapshotModal';
import { buildTree, fieldMatches, groupInSelection, indexDocs, lookupDoc, type FieldFilters } from './tunables/tree';
import { searchTerms, type SearchableField } from '../components/tunables/search';
import { robotFieldDocs } from './tunables/robotDocs';
import { scrollBehavior } from '../lib/a11y';
import { LastValues } from '../components/LastValues';
import { NotConnected } from '../components/notConnected';
import { PRODUCT } from '@shared/names';
import { plural } from '../lib/text';
import { isModKey, shortcutLabel } from '../lib/platform';
import { restartAnimation } from '../lib/dom';
import { IC, Icon } from '../components/tunables/parts';
import { GroupSection } from './tunables/GroupSection';
import { gainLabel, LiveGainsSection } from './tunables/LiveGainsSection';
import { TreeView } from './tunables/TreeView';
import { MOTORS, PROJECT_JSON_FOLDER, readProjectJson, readTemplateMap } from './tunables/projectFiles';
import '../components/tunables/tunables.css';

/** Heading id of "Recommended: make your constants tunable" in docs/robot-setup.md. */
const TUNABLES_DOC_HASH = 'recommended-make-your-constants-tunable';

/** A group whose fields are all read-only starts closed (its header says why); every other group starts open. */
function startsCollapsed(g: TunableGroup | undefined): boolean {
  return !!g && g.fields.length > 0 && g.fields.every((f) => f.readOnly);
}

export default function TunablesPage() {
  const robotGroups = useRobot((s) => s.tunables);
  const status = useRobot((s) => s.status);
  const hasTunablesFeature = useRobot((s) => s.hello?.features.tunables);
  const topics = useRobot((s) => s.topics);
  const oldAt = useOldSince([TUNABLES, ANY_VALUES]); // the tunables, and the live gains (topics)
  const liveLocked = useLiveTuningLocked();
  const navParams = useNav((s) => s.params);
  const connected = status === 'connected';
  const [projectDir] = useProjectDir();
  // A starter-template project: its map's label and units show for fields whose robot code sends none.
  const template = useTemplateProject().project;
  // A template ticks field at 0 means "derive": its description says what the robot runs.
  const published = useSetupResolution(projectDir);
  const groups = useMemo(() => withDerivedNotes(withMapMeta(robotGroups, template), template, published, MOTORS), [robotGroups, template, published]);
  const robotHasSource = useRobot((s) => s.hello?.features.source === true && !!s.hello?.build && s.source !== 'replay');
  const buildKey = useRobot((s) => `${s.host}:${s.port}|${s.hello?.build?.commit ?? s.hello?.build?.time ?? ''}`);

  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<FieldFilters>({ modified: false, saved: false, readOnly: false });
  const [selection, setSelection] = useState<string | null>(null);
  // Groups the user opened or closed: a group whose fields are all read-only starts closed, every other group open.
  const [toggledGroups, setToggledGroups] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<'save' | 'revert' | 'write' | null>(null);
  const [diff, setDiff] = useState<WriteToCodeState | null>(null);
  const [snapOpen, setSnapOpen] = useState(false);
  const [docs, setDocs] = useState<Map<string, FieldDoc>>(() => new Map());
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const allFields = useMemo(() => groups.flatMap((g) => g.fields), [groups]);
  const tree = useMemo(() => buildTree(groups), [groups]);
  const modifiedFields = useMemo(() => allFields.filter((f) => f.modified && !f.readOnly), [allFields]);
  const savedCount = useMemo(() => allFields.filter((f) => f.saved).length, [allFields]);
  const roCount = useMemo(() => allFields.filter((f) => f.readOnly).length, [allFields]);
  // The source badge only when the fields come from more than one source (a field not from Kinetic always shows it).
  const showSource = useMemo(() => new Set(allFields.map((f) => tunableSource(f))).size > 1, [allFields]);
  const gainTopics = useMemo(() => liveGainTopics(topics), [topics]);
  const gainStarts = useGainStarts((s) => s.starts);
  // Joined to one string, so the page re-renders when a gain's Modified state changes, not on every robot value.
  const modifiedGainKey = useRobot((s) => modifiedGains(gainTopics, s.values, gainStarts).join('\n'));
  const modifiedGainNames = useMemo(() => new Set(modifiedGainKey ? modifiedGainKey.split('\n') : []), [modifiedGainKey]);
  const modifiedCount = modifiedFields.length + modifiedGainNames.size;
  const totalCount = allFields.length + gainTopics.length;
  // The robot's snapshot text and overrides count (tunablesInfo) arrive only with a full tunables list, so after a
  // live change they are stale.  The same text in the same format is rebuilt from the current fields instead.
  // The count matches the snapshot's lines: every field that differs from the code, read-only ones included.
  const snapshot = useMemo(() => tunableSnapshot(groups), [groups]);
  const overrides = useMemo(() => allFields.filter((f) => f.modified).length, [allFields]);
  // When nothing differs any more (a revert), the snapshot closes and does not pop up again on the next change.
  useEffect(() => {
    if (!snapshot) setSnapOpen(false);
  }, [snapshot]);

  // Field Javadoc + markers: from the project sources in the desktop app with a project folder, else from the robot's
  // source snapshot (/api/source.zip, read once per robot build).  Silent when neither has them.
  const classKey = useMemo(() => Array.from(new Set(groups.map((g) => g.className))).sort().join('|'), [groups]);
  const fromProject = isElectron && !!projectDir;
  useEffect(() => {
    if (!classKey) return;
    if (!fromProject && !(connected && robotHasSource)) return;
    let alive = true;
    const names = classKey.split('|');
    const load = fromProject ? native.source.fieldDocs(projectDir, names) : robotFieldDocs(robotHttpUrl(HTTP_ENDPOINTS.sourceZip), buildKey, names);
    load.then((d) => alive && setDocs(indexDocs(Array.isArray(d) ? d : []))).catch(() => alive && setDocs(new Map()));
    return () => {
      alive = false;
    };
  }, [fromProject, projectDir, classKey, connected, robotHasSource, buildKey]);

  // Ctrl+F (Cmd+F on macOS) focuses the search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isModKey(e) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // navigate('tunables', { focus: id }) scrolls to that field and flashes it.
  const handledFocus = useRef<unknown>(null);
  useEffect(() => {
    const focus = navParams?.focus;
    if (typeof focus !== 'string' || handledFocus.current === navParams) return;
    const field = allFields.find((f) => f.id === focus);
    if (!field) return;
    handledFocus.current = navParams;
    setSearch('');
    setFilters({ modified: false, saved: false, readOnly: false });
    setSelection(null);
    const closedByDefault = startsCollapsed(groups.find((g) => g.name === field.group));
    setToggledGroups((s) => {
      if (s.has(field.group) === closedByDefault) return s;
      const n = new Set(s);
      if (closedByDefault) n.add(field.group);
      else n.delete(field.group);
      return n;
    });
    window.setTimeout(() => {
      const el = listRef.current?.querySelector(`[data-tid="${CSS.escape(focus)}"]`);
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
        restartAnimation(el, 'tn-focus');
      }
    }, 80);
  }, [navParams, allFields, groups]);

  const terms = useMemo(() => searchTerms(search), [search]);

  const visible = useMemo(() => {
    const out: { group: TunableGroup; fields: TunableField[] }[] = [];
    const sorted = groups.slice().sort((a, b) => a.name.localeCompare(b.name));
    for (const g of sorted) {
      if (!groupInSelection(g.name, selection)) continue;
      const fields = g.fields.filter((f) => fieldMatches(f, terms, filters, lookupDoc(docs, f)));
      if (fields.length) out.push({ group: g, fields });
    }
    return out;
  }, [groups, selection, terms, filters, docs]);
  const visibleGains = useMemo(
    () =>
      selection != null
        ? []
        : gainTopics.filter((t) => {
            const m = t.meta ?? {};
            const field = {
              id: t.name,
              type: t.type,
              modified: modifiedGainNames.has(t.name),
              saved: false,
              readOnly: false,
              label: gainLabel(t),
              units: m.units,
              role: m.role,
              description: m.description,
            } as SearchableField;
            return fieldMatches(field, terms, filters);
          }),
    [gainTopics, modifiedGainNames, selection, terms, filters],
  );
  const visibleCount = visible.reduce((n, v) => n + v.fields.length, 0) + visibleGains.length;
  const filtering = terms.length > 0 || filters.modified || filters.saved || filters.readOnly;

  const toggleGroup = useCallback(
    (name: string) =>
      setToggledGroups((s) => {
        const n = new Set(s);
        if (n.has(name)) n.delete(name);
        else n.add(name);
        return n;
      }),
    [],
  );
  // Picking a group in the tree opens it, also one whose fields are all read-only (closed by default).
  useEffect(() => {
    if (!selection || !startsCollapsed(useRobot.getState().tunables.find((g) => g.name === selection))) return;
    setToggledGroups((s) => (s.has(selection) ? s : new Set(s).add(selection)));
  }, [selection]);

  const clearFilters = () => {
    setSearch('');
    setFilters({ modified: false, saved: false, readOnly: false });
  };

  // ---------------------------------------------------------------------------------------------- actions

  const saveToRobot = async () => {
    const ids = modifiedFields.map((f) => f.id);
    if (!ids.length) return;
    setBusy('save');
    try {
      const r = await useRobot.getState().tuneSave(ids);
      if (r.ok) notify(`Saved ${plural(ids.length, 'value')} on the robot. ${ids.length === 1 ? 'It is' : 'They are'} applied every time the robot starts.`, 'ok');
      else notify(`Could not save: ${r.error ?? 'the robot refused.'}`, 'err');
    } catch (e) {
      notifyError('Could not save on the robot', e);
    } finally {
      setBusy(null);
    }
  };

  const revertAll = () =>
    confirmRevertAll({
      count: revertableCount(allFields),
      gains: () => {
        const s = useRobot.getState();
        return modifiedGains(liveGainTopics(s.topics), s.values, useGainStarts.getState().starts);
      },
      filtered: filtering || selection != null,
      onBusy: (b) => setBusy(b ? 'revert' : null),
    });

  const previewWrite = async (dirOverride?: string) => {
    if (!isElectron) {
      notify('Writing to your code needs the Kinetic desktop app, because it edits the .java and .kt files in your project folder.', 'warn');
      return;
    }
    const changes = modifiedFields.map((f) => ({ className: f.className, field: f.name, type: f.type, value: f.value }));
    if (!changes.length) {
      notify('Nothing to write: every tunable equals the value compiled into the code.', 'info');
      return;
    }
    let dir = dirOverride ?? projectDir;
    if (!dir) {
      notify('Choose your FTC project folder (the one with TeamCode) first.', 'info');
      dir = (await chooseProjectDir()) ?? '';
      if (!dir) return;
    }
    setBusy('write');
    try {
      // Fields the project's starter-template map lists go to the file it names (no search); the rest are searched for.
      const { mapped, rest } = splitByMap(changes, await readTemplateMap(dir));
      // A new drive motor also updates kinetic.project.json (its rpm and, unless measured or typed, its wheel speed).
      const follow = selectorProjectWrite(mapped, mapped.length ? await readProjectJson(dir) : null, MOTORS);
      const [targetRes, searched] = await Promise.all([
        mapped.length ? native.source.writeTargets(dir, mapped.map((m) => m.edit), true) : [],
        rest.length ? native.source.writeTunables(dir, rest, true) : [],
      ]);
      // A target result names its class chain; it takes the field's class name so the preview matches it to the change.
      const fromMap = (Array.isArray(targetRes) ? targetRes : []).map((r, i) => (mapped[i] ? { ...r, className: mapped[i].change.className } : r));
      const order = new Map(changes.map((c, i) => [changeKey(c), i]));
      const at = (e: { className: string; field: string }) => order.get(changeKey(e)) ?? changes.length;
      const edits = [...fromMap, ...(Array.isArray(searched) ? searched : [])].sort((a, b) => at(a) - at(b));
      setDiff({ dir, changes, edits, mapped, project: follow ? { folder: joinPath(dir, PROJECT_JSON_FOLDER), ...follow } : null });
    } catch (e) {
      notifyError('Could not prepare the code changes', e);
    } finally {
      setBusy(null);
    }
  };

  const changeFolder = async () => {
    const dir = await chooseProjectDir(diff?.dir || projectDir);
    if (!dir) return;
    setDiff(null);
    await previewWrite(dir);
  };

  // ---------------------------------------------------------------------------------------------- render

  const header = (
    <div className="page-header tn-header">
      <h1>Tunables</h1>
      {groups.length > 0 && <LastValues since={oldAt} />}
      <span className="page-sub">
        {connected && !modifiedFields.length && !allFields.some((f) => f.saved)
          ? 'Change a value to try it live, then keep it on the robot or write it back into your code.'
          : 'Try constants live, keep them on the robot, and write them back into your code.'}
      </span>
      <div className="toolbar tn-header-actions">
        <button
          className={`btn ${busy === 'revert' ? 'busy' : ''}`}
          disabled={!connected || busy != null || !(modifiedGainNames.size > 0 || allFields.some((f) => f.modified || f.saved))}
          onClick={revertAll}
          title="Every field back to its compiled default, and every live gain to its starting value; forgets the values saved on the robot"
        >
          {busy !== 'revert' && <Icon d={IC.revert} size={15} />} Revert all
        </button>
        <button
          className={`btn go ${busy === 'save' ? 'busy' : ''}`}
          disabled={!connected || !modifiedFields.length || busy != null}
          onClick={saveToRobot}
          title="Keep the changed values on the robot (/sdcard/FIRST/kinetic/tunables.json); they are applied at every robot start"
        >
          {busy !== 'save' && <Icon d={IC.upload} size={15} />} Keep on robot
          {modifiedFields.length > 0 && <span className="tn-btn-count">{modifiedFields.length}</span>}
        </button>
        <button
          className="btn"
          disabled={!snapshot}
          onClick={() => setSnapOpen(true)}
          title={
            snapshot
              ? 'The values on the robot that differ from your code, ready to paste into it'
              : 'Nothing to list: every value on the robot equals your code'
          }
        >
          <Icon d={IC.list} size={15} /> Snapshot…
          {overrides > 0 && <span className="tn-btn-count">{overrides}</span>}
        </button>
        <button
          className={`btn primary ${busy === 'write' ? 'busy' : ''}`}
          disabled={busy != null || !isElectron || !modifiedFields.length}
          onClick={() => void previewWrite()}
          title={
            !isElectron
              ? 'Needs the Kinetic desktop app: it edits the .java and .kt files in your project folder'
              : !modifiedFields.length
                ? 'Change a value first: nothing differs from your code yet'
                : 'Rewrite the field declarations in your Java code with the current values (preview first)'
          }
        >
          {busy !== 'write' && <Icon d={IC.code} size={15} />} Write to code…
        </button>
      </div>
    </div>
  );

  if (!groups.length) {
    const offline = status !== 'connected';
    return (
      <div className="tn-page page-anim">
        {header}
        {offline ? (
          <NotConnected
            className="panel tn-empty"
            iconNode={<Icon d={IC.plug} size={26} />}
            what="the robot's tunables"
            title="Not connected to the robot"
            hint={`Connect from the top bar (robot Wi-Fi: 192.168.43.1, simulator: localhost) to see and edit its tunables. The robot's code needs the ${PRODUCT} robot library.`}
          />
        ) : (
          <div className="panel empty tn-empty">
            <div className="empty-icon">
              <Icon d={IC.sliders} size={26} />
            </div>
            <div className="empty-title">This robot has no tunables</div>
            <div className="empty-hint">
              {hasTunablesFeature === false
                ? 'The robot code was built without tunables support.'
                : `The robot code does not register a constants class yet. Register it once with Kinetic.tunables(Constants.class), and its public static fields become tunable here.`}
            </div>
            <div className="empty-actions">
              <button className="btn primary" onClick={() => void openDoc(SETUP_DOC, TUNABLES_DOC_HASH)}>
                How to make constants tunable
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const projectName = projectDir ? projectDir.split(/[\\/]/).filter(Boolean).pop() : '';
  // Doc search only when there are docs to search (robot descriptions, or Javadoc from the project or the robot).
  const hasDocs = docs.size > 0 || allFields.some((f) => typeof f.description === 'string' && f.description.trim() !== '');

  return (
    <div className="tn-page page-anim">
      {header}

      {!connected && (
        <div className="tn-banner warn" role="status">
          <Icon d={IC.warn} size={16} />
          <span>Not connected: these are the values from the last connection. Editing is turned off until the robot is back.</span>
        </div>
      )}
      {connected && liveLocked && (
        <div className="tn-banner warn" role="status">
          <Icon d={IC.lock} size={16} />
          <span>{LOCK_REASON.liveTuning}: the values show here, but the robot refuses changes until its code unlocks them.</span>
        </div>
      )}

      <div className="tn-filterbar">
        <div className="tn-search-wrap">
          <Icon d={IC.search} size={15} />
          <input
            ref={searchRef}
            className="input tn-search"
            placeholder={hasDocs ? 'Search name, group, or doc' : 'Search name or group'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setSearch('');
            }}
            aria-label="Search tunables"
            title={`${hasDocs ? 'Search name, group, type, or doc' : 'Search name, group, or type'} (${shortcutLabel('Ctrl+F')})`}
          />
          <span className="kbd tn-search-kbd" aria-hidden="true">
            {shortcutLabel('Ctrl+F')}
          </span>
        </div>
        <div className="tn-filters" role="group" aria-label="Filters">
          <button
            className={`tn-filter ${filters.modified ? 'active' : ''}`}
            onClick={() => setFilters((f) => ({ ...f, modified: !f.modified }))}
            aria-pressed={filters.modified}
          >
            <Icon d={IC.pencil} size={13} /> Modified <span className="tn-filter-n">{modifiedCount}</span>
          </button>
          <button
            className={`tn-filter ${filters.saved ? 'active' : ''}`}
            onClick={() => setFilters((f) => ({ ...f, saved: !f.saved }))}
            aria-pressed={filters.saved}
          >
            <Icon d={IC.check} size={13} /> Saved on robot <span className="tn-filter-n">{savedCount}</span>
          </button>
          <button
            className={`tn-filter ${filters.readOnly ? 'active' : ''}`}
            onClick={() => setFilters((f) => ({ ...f, readOnly: !f.readOnly }))}
            aria-pressed={filters.readOnly}
          >
            <Icon d={IC.lock} size={13} /> Read-only <span className="tn-filter-n">{roCount}</span>
          </button>
          {filtering && (
            <button className="btn small ghost" onClick={clearFilters}>
              Clear
            </button>
          )}
        </div>
        <div className="tn-filterbar-end">
          <span className="tn-count" aria-live="polite">
            {filtering || selection ? `${visibleCount} of ${plural(totalCount, 'field')}` : plural(totalCount, 'field')}
          </span>
          {isElectron && (
            <button
              className="tn-project"
              onClick={() => void chooseProjectDir(projectDir)}
              title={projectDir ? `Project folder: ${projectDir}\nClick to choose another folder` : 'Choose your FTC project folder (the one with TeamCode)'}
            >
              <Icon d={IC.folder} size={14} />
              <span className="truncate">{projectName || 'Choose project…'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="tn-body">
        <TreeView tree={tree} selection={selection} onSelect={setSelection} total={totalCount} modified={modifiedCount} />
        <div className={`tn-list panel ${oldAt != null ? 'tn-old' : ''}`} ref={listRef}>
          {visibleCount === 0 ? (
            <div className="empty tn-empty tn-empty-inline">
              <div className="empty-icon">
                <Icon d={IC.search} size={26} />
              </div>
              <div className="empty-title">No tunables match</div>
              <div className="empty-hint">
                Nothing matches{terms.length ? ` “${search.trim()}”` : ''}
                {filters.modified || filters.saved || filters.readOnly ? ' with these filters' : ''}
                {selection ? ` in ${selection}` : ''}.
              </div>
              <div className="empty-actions">
                {filtering && (
                  <button className="btn small" onClick={clearFilters}>
                    Clear the filters
                  </button>
                )}
                {selection && (
                  <button className="btn small" onClick={() => setSelection(null)}>
                    Show all groups
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {visibleGains.length > 0 && <LiveGainsSection topics={visibleGains} modified={modifiedGainNames} />}
              {visible.map(({ group, fields }) => (
                <GroupSection
                  key={group.name}
                  group={group}
                  fields={fields}
                  collapsed={startsCollapsed(group) !== toggledGroups.has(group.name) && !filtering}
                  onToggle={toggleGroup}
                  docs={docs}
                  connected={connected}
                  showSource={showSource}
                />
              ))}
            </>
          )}
        </div>
      </div>

      {diff && <WriteToCodeModal state={diff} onClose={() => setDiff(null)} onChangeFolder={() => void changeFolder()} />}
      {snapOpen && snapshot && (
        <SnapshotModal snapshot={snapshot} overrides={overrides} onClose={() => setSnapOpen(false)} onWriteToCode={() => void previewWrite()} />
      )}
    </div>
  );
}
