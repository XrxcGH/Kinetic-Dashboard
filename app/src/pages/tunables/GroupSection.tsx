// One group of fields on the Tunables page, under a header that opens and closes it.
import { memo, useMemo } from 'react';
import type { FieldDoc } from '@shared/ipc';
import type { TunableField, TunableGroup } from '@shared/protocol';
import { tunableTitle } from '../../components/tunables/tunableMeta';
import { lookupDoc, readOnlySummary } from './tree';
import { plural } from '../../lib/text';
import { IC, Icon } from '../../components/tunables/parts';
import { TunableRow } from './TunableRow';

export const GroupSection = memo(function GroupSection({
  group,
  fields,
  collapsed,
  onToggle,
  docs,
  connected,
  showSource,
}: {
  group: TunableGroup;
  fields: TunableField[];
  collapsed: boolean;
  onToggle(name: string): void;
  docs: Map<string, FieldDoc>;
  connected: boolean;
  showSource: boolean;
}) {
  const modified = fields.filter((f) => f.modified && !f.readOnly).length;
  const saved = fields.filter((f) => f.saved).length;
  // The read-only reason is said once, in the header, instead of on every row.
  const ro = useMemo(() => readOnlySummary(fields), [fields]);
  const roLabel = ro.count === fields.length ? (fields.length > 1 ? 'All read-only' : 'Read-only') : `${ro.count} read-only`;
  // One comment above several fields (javaSource copies it to each): in full on the first row, a pointer on the rest.
  const rows = useMemo(() => {
    const firstByDoc = new Map<string, string>();
    return fields.map((f) => {
      const doc = lookupDoc(docs, f);
      let sharedWith: string | undefined;
      const described = typeof f.description === 'string' && f.description.trim() !== '';
      if (doc?.doc && !described) {
        sharedWith = firstByDoc.get(doc.doc);
        if (sharedWith === undefined) firstByDoc.set(doc.doc, tunableTitle(f));
      }
      return { field: f, doc, sharedWith };
    });
  }, [fields, docs]);
  const parts = group.name.split('.');
  const last = parts.pop();
  // The declared label replaces the class name; the class name stays in the tooltip.
  const label = typeof group.label === 'string' ? group.label.trim() : '';
  const description = typeof group.description === 'string' ? group.description.trim() : '';
  return (
    <section className={`tn-group ${collapsed ? 'collapsed' : ''}`} data-group={group.name}>
      <button className="tn-group-head" onClick={() => onToggle(group.name)} aria-expanded={!collapsed} title={group.className}>
        <span className={`tn-caret ${collapsed ? '' : 'open'}`} aria-hidden="true">
          <Icon d={IC.chevron} size={14} />
        </span>
        <span className="tn-group-name truncate">
          <strong>{label || last}</strong>
          {parts.length > 0 && <span className="tn-group-path"> {parts.join('.')}</span>}
        </span>
        <span className="tn-group-meta">
          {ro.count > 0 && (
            <span className="tn-group-ro" title={ro.words || undefined}>
              <Icon d={IC.lock} size={12} />
              <span>
                {roLabel}
                {ro.short && <span className="tn-group-ro-why">: {ro.short}</span>}
              </span>
            </span>
          )}
          {modified > 0 && (
            <span className="badge info">
              <Icon d={IC.pencil} size={12} /> {modified} modified
            </span>
          )}
          {saved > 0 && (
            <span className="badge ok">
              <Icon d={IC.check} size={12} /> {saved} saved
            </span>
          )}
          <span className="tn-group-count">{plural(fields.length, 'field')}</span>
        </span>
      </button>
      {!collapsed && (
        <div className="tn-group-body">
          {description && <p className="tn-group-desc">{description}</p>}
          {ro.reason && (
            <p className="tn-group-desc tn-group-ro-note">
              <Icon d={IC.lock} size={12} />
              <span>
                {ro.short ? (
                  <>
                    <code className="mono">{ro.short}</code>: {ro.words === ro.reason ? ro.reason.slice(ro.reason.indexOf(':') + 1).trim() : ro.words}
                  </>
                ) : (
                  ro.words
                )}
              </span>
            </p>
          )}
          {rows.map(({ field, doc, sharedWith }) => (
            <TunableRow
              key={field.id}
              field={field}
              doc={doc}
              connected={connected}
              showSource={showSource}
              sharedWith={sharedWith}
              groupReason={ro.reason}
            />
          ))}
        </div>
      )}
    </section>
  );
});
