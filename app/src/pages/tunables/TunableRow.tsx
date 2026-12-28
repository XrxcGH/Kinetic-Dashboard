// One field's row on the Tunables page: its name and help, its editor or read-only value, its status, and Revert.
import { memo, useId, useState } from 'react';
import type { FieldDoc } from '@shared/ipc';
import type { TunableField } from '@shared/protocol';
import { TunableEditor, TunableSourceBadge, TunableSourceNote, formatTunableValue, tunableArrayDepth, tunableValuesEqual, useTunableLock } from '../../components/tunables/TunableEditor';
import { LOCK_REASON, rangeIgnored, rangeText, tunableSource, tunableTitle, unitFromName, unitsOf } from '../../components/tunables/tunableMeta';
import { NUMERIC_TYPES } from '../../components/tunables/values';
import { revertField } from '../../components/tunables/revertAll';
import { docExcerpt, markerClass, markerHint, readOnlyWords, shortValueText, splitDocMarker } from './tree';
import { IC, Icon, softBreaks } from '../../components/tunables/parts';

/** A field's help text: whole when short; a long one shows its start and a More button that opens the rest in place. */
function DocText({ text, note, title }: { text: string; note: string; title: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const excerpt = docExcerpt(text);
  return (
    <div className="tn-doc" title={title}>
      {note && <span className="tn-doc-note">({note}) </span>}
      <span id={id}>{open || !excerpt ? text : excerpt}</span>
      {excerpt && (
        <>
          {' '}
          <button type="button" className="tn-doc-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
            {open ? 'Less' : 'More'}
          </button>
        </>
      )}
    </div>
  );
}

export const TunableRow = memo(function TunableRow({
  field,
  doc,
  connected,
  showSource,
  sharedWith,
  groupReason,
}: {
  field: TunableField;
  doc?: FieldDoc;
  connected: boolean;
  /** The page has fields from more than one source, so every row names its source. */
  showSource: boolean;
  /** Title of the earlier row that shows the same doc (a comment shared by several fields), if any. */
  sharedWith?: string;
  /** The read-only reason the group header already states. */
  groupReason: string;
}) {
  const [busy, setBusy] = useState(false);
  const lockReason = useTunableLock(field);
  const isWide = /\[\]\[\]$/.test(field.type) || (/\[\]$/.test(field.type) && Array.isArray(field.value) && field.value.length > 4);
  const canRevert = connected && !field.readOnly && !lockReason && (field.modified || field.saved);
  const title = tunableTitle(field);
  const hasLabel = title !== field.name;
  // The declared description first; the Javadoc from the project sources only when the robot code has none.  The
  // marker badge already says TUNE / FIXED / VERIFY / ADD, so the doc text drops that word.
  const description = typeof field.description === 'string' ? field.description.trim() : '';
  const docText = !description && doc?.doc ? splitDocMarker(doc.doc, doc.marker) : null;
  const help = description || docText?.text || '';
  const helpTitle = description ? description : doc?.doc ? `${doc.doc}\n\n${doc.file}:${doc.line}` : '';
  const units = unitsOf(field);
  const nameUnit = unitFromName(field);
  const ro = !!field.readOnly;
  // The number editor and the read-only value print the units beside the value, so those rows need no units chip.  A
  // unit read from the name shows there too (titled as a guess); only other rows (lists, tables) get it as a chip.
  const unitsShown = NUMERIC_TYPES.has(field.type) || ro;
  // A table whose columns have different units ("in, ticks/s") gets one range for all columns: no unit after it.
  const mixedUnits = tunableArrayDepth(field.type) >= 2 && units.includes(',');
  const rangeWords = rangeText(field, !mixedUnits && (unitsShown || !units));
  const range =
    mixedUnits && rangeWords && !rangeWords.startsWith('Step') ? `Values ${rangeWords.charAt(0).toLowerCase()}${rangeWords.slice(1)}` : rangeWords;
  const ignored = rangeIgnored(field);
  const roReason = typeof field.readOnlyReason === 'string' ? field.readOnlyReason.trim() : '';

  const revert = async () => {
    setBusy(true);
    try {
      await revertField(field);
    } finally {
      setBusy(false);
    }
  };

  const defaultText = formatTunableValue(field.defaultValue);
  const defaultShort = shortValueText(field.defaultValue, field.type);
  const valueText = formatTunableValue(field.value);
  const valueShort = shortValueText(field.value, field.type);
  // A read-only row shows its value once: Default only when the value differs from it.
  const showDefault = !ro || !tunableValuesEqual(field.value, field.defaultValue);
  return (
    <div className={`tn-row ${isWide ? 'wide' : ''} ${ro ? 'ro' : ''} ${field.modified && !ro ? 'modified' : ''}`} data-tid={field.id}>
      <div className="tn-name-cell">
        <div className="tn-name-line">
          <span className={`tn-name ${hasLabel ? 'tn-label' : 'mono'}`} title={field.id}>
            {hasLabel ? title : softBreaks(field.name)}
          </span>
          <span className="chip tn-type">{field.type}</span>
          {doc?.marker && (
            <span className={`badge ${markerClass(doc.marker)} tn-marker`} title={markerHint(doc.marker)}>
              {doc.marker.toUpperCase()}
            </span>
          )}
        </div>
        {hasLabel && (
          <div className="tn-java mono" title={field.id}>
            {softBreaks(field.name)}
          </div>
        )}
        {help &&
          (sharedWith ? (
            <div className="tn-doc tn-doc-shared" title={helpTitle}>
              Shared note: see <span className="mono">{softBreaks(sharedWith)}</span>
            </div>
          ) : (
            <DocText text={help} note={docText?.note ?? ''} title={helpTitle} />
          ))}
        <div className="tn-meta-chips">
          {(showSource || tunableSource(field) !== 'kinetic') && <TunableSourceBadge field={field} />}
          {units && !unitsShown && (
            <span className="chip tn-meta-chip" title="Units">
              {units}
            </span>
          )}
          {nameUnit && !unitsShown && (
            <span className="chip tn-meta-chip tn-unit-guess" title="Unit read from the name (the robot sends no units)">
              {nameUnit}
            </span>
          )}
          {range && (
            <span className="chip tn-meta-chip" title="Range the robot enforces">
              {range}
            </span>
          )}
          {field.whileRunning === false && (
            <span className="badge off tn-meta-badge" title="The robot refuses a change to this value while an OpMode is running.">
              <Icon d={IC.lock} size={12} /> Locked while running
            </span>
          )}
          {ignored && (
            <span className="tn-meta-muted" title="The declared range is not valid, so the robot does not enforce it. The robot log says why.">
              Range ignored (see the robot log)
            </span>
          )}
        </div>
        <TunableSourceNote field={field} />
        {ro && roReason && roReason !== groupReason && (
          <div className="tn-ro-reason" title={readOnlyWords(roReason)}>
            {readOnlyWords(roReason)}
          </div>
        )}
      </div>
      <div className="tn-edit-cell">
        {ro ? (
          <div className="tn-ro-value">
            <span className="tn-ro-lock" title={roReason || 'This field cannot be tuned live.'}>
              <Icon d={IC.lock} size={12} />
              <span className="sr-only">Read-only{roReason ? ` (${roReason})` : ''}: </span>
            </span>
            <span className="mono" title={valueShort !== valueText ? valueText : undefined}>
              {valueShort}
              {units ? (
                <span className="tn-ro-units"> {units}</span>
              ) : (
                nameUnit && (
                  <span className="tn-ro-units" title="Unit read from the name (the robot sends no units)">
                    {' '}
                    {nameUnit}
                  </span>
                )
              )}
            </span>
          </div>
        ) : (
          <TunableEditor field={field} unitHint={nameUnit} />
        )}
        {!ro && lockReason === LOCK_REASON.running && (
          <div className="tn-lock-note">
            <Icon d={IC.lock} size={12} /> {lockReason}
          </div>
        )}
      </div>
      <div className="tn-status-cell">
        {showDefault && (
          <div className="tn-default mono" title={`Compiled default: ${defaultText}`}>
            <span className="tn-default-label">Default</span> <span className="tn-default-value">{softBreaks(defaultShort)}</span>
          </div>
        )}
        <div className="tn-states">
          {field.modified && !ro && (
            <span className="badge info tn-state" title="Differs from the value compiled into the code">
              <Icon d={IC.pencil} size={12} /> Modified
            </span>
          )}
          {field.saved && field.waits && (
            <span className="badge warn tn-state" title="A value is saved on the robot, but this field does not have it yet. The robot applies it at the next INIT.">
              <Icon d={IC.check} size={12} /> Saved, waits for INIT
            </span>
          )}
          {field.saved && !field.waits && (
            <span className="badge ok tn-state" title="An override is saved on the robot and applied every time the robot starts.">
              <Icon d={IC.check} size={12} /> Saved
            </span>
          )}
        </div>
      </div>
      <div className="tn-actions">
        {!ro && (
          // Icon only, and hidden (its track kept, so rows stay aligned) while there is nothing to revert.
          <button
            className={`btn small ghost icon tn-revert ${field.modified || field.saved ? '' : 'idle'} ${busy ? 'busy' : ''}`}
            disabled={!canRevert || busy}
            onClick={revert}
            title={lockReason ? `${lockReason}.` : 'Revert: back to the compiled default (also forgets the value saved on the robot)'}
            aria-label={`Revert ${title}`}
          >
            {!busy && <Icon d={IC.revert} size={14} />}
          </button>
        )}
      </div>
    </div>
  );
});
