// The parts of the robot model on the 3D Field page (ROBOT3D-SPEC §1 "Downscaling"; item 8 plan S16): the parts (GLB
// nodes: one per color, plus each NOSIMPLIFY part and each moving part) with a Show switch, their triangles, and a tag for
// a part kept as it is (NOSIMPLIFY), and "Hide parts smaller than" to drop the small hardware from the view. Hidden parts
// are recorded in robot3d.json (`PartInfo.hidden`); the view and AdvantageScope's export skip them. The changes go into
// the model store (field/3d/modelStore.ts), so Save writes them. States are an icon and words, never color alone.
//
// Grouped by color here, at render time (K12-04, item 8 S24): the parts that never move are listed one row per color,
// whatever the file holds (a GLB written by Kinetic already joins them; another may keep many nodes of one color), and
// that row's switch shows or hides every part of the color, so hiding one color always works. A NOSIMPLIFY part keeps
// its own row and switch where it shows (it is its own node, like a camera). The moving parts (those a component names,
// shared/robot3d.ts `Component.parts`, or a component's own node) stay one row each, after them.
import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../../components/icons';
import { partRows, type PartRowData } from '../../field/3d/components';
import { TINY_PART_DEFAULT_IN, tinyPartNames, useModelStore } from '../../field/3d/modelStore';
import { parseDecimal } from '../../lib/num';

/** Words (sentence case, American English; the copy lint reads them). */
export const PARTS_TEXT = {
  title: 'Parts',
  intro: 'Parts are grouped by color. A hidden part stays in the file and does not show in the 3D view.',
  none: 'This model has no parts list.',
  tiny: 'Hide parts smaller than',
  tinyUnit: 'in',
  tinySize: 'Smallest part size in inches',
  tinyNeedsShape: 'The part sizes show once the model is read.',
  showAll: 'Show all parts',
  noSimplify: 'Kept as is (NOSIMPLIFY)',
  noSimplifyTip: 'A part whose name has NOSIMPLIFY is never simplified, as in AdvantageScope.',
  count: (parts: number, hidden: number) => `${parts} ${parts === 1 ? 'part' : 'parts'}, ${hidden} hidden`,
  triangles: (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'triangle' : 'triangles'}`,
  hiddenNote: ', hidden',
  show: (name: string) => `Show ${name}`,
  tinyBad: 'Enter a size of more than 0 in, like 1.',
  colorParts: (n: number, hidden: number) => `${n} parts${hidden ? `, ${hidden} hidden` : ''}`,
  moving: (component: string) => `Moves with ${component}`,
} as const;

export default function PartsPanel() {
  const parts = useModelStore((s) => s.sidecar?.parts ?? null);
  const components = useModelStore((s) => s.sidecar?.components ?? null);
  const geometry = useModelStore((s) => s.geometry);
  const units = useModelStore((s) => s.sidecar?.alignment.units ?? 'in');
  const [tinyOn, setTinyOn] = useState(false);
  const [tinyText, setTinyText] = useState(String(TINY_PART_DEFAULT_IN));
  const [tinyHidden, setTinyHidden] = useState<string[]>([]);
  const id = useId();
  if (!parts) return null;

  const hidden = parts.filter((p) => p.hidden).length;
  const threshold = parseDecimal(tinyText);
  const tinyOk = Number.isFinite(threshold) && threshold > 0;

  const applyTiny = (on: boolean, size: number) => {
    const store = useModelStore.getState();
    // the parts this switch hid come back first, so a new size starts from the parts the team chose
    if (tinyHidden.length) store.setPartsHidden(tinyHidden, false);
    if (!on || !geometry || !(size > 0)) {
      setTinyHidden([]);
      return;
    }
    const names = tinyPartNames(geometry, units, size).filter((n) => parts.some((p) => p.name === n && !p.hidden));
    store.setPartsHidden(names, true);
    setTinyHidden(names);
  };

  return (
    <section className="al-parts" aria-labelledby={`${id}-title`} data-al-parts>
      <div className="al-parts-head">
        <h4 id={`${id}-title`} className="al-subtitle">
          {PARTS_TEXT.title}
        </h4>
        <span className="al-count">{PARTS_TEXT.count(parts.length, hidden)}</span>
      </div>
      <p className="hint al-wrap">{PARTS_TEXT.intro}</p>
      {parts.length === 0 ? (
        <p className="al-line">
          <Icon name="info" size={15} />
          <span>{PARTS_TEXT.none}</span>
        </p>
      ) : (
        <>
          <div className="al-tiny">
            <label className="al-check">
              <input
                type="checkbox"
                checked={tinyOn}
                disabled={!geometry}
                onChange={(e) => {
                  const on = e.currentTarget.checked;
                  setTinyOn(on);
                  applyTiny(on, threshold);
                }}
                data-al-tiny
              />
              <span>{PARTS_TEXT.tiny}</span>
            </label>
            <input
              className="input small al-num"
              type="text"
              inputMode="decimal"
              aria-label={PARTS_TEXT.tinySize}
              aria-invalid={!tinyOk || undefined}
              value={tinyText}
              disabled={!geometry}
              onChange={(e) => {
                const text = e.currentTarget.value;
                setTinyText(text);
                const n = parseDecimal(text);
                if (tinyOn && Number.isFinite(n) && n > 0) applyTiny(true, n);
              }}
              data-al-tiny-size
            />
            <span className="al-unit">{PARTS_TEXT.tinyUnit}</span>
          </div>
          {!tinyOk && (
            <p className="al-line" role="alert">
              <Icon name="alert" size={15} />
              <span>{PARTS_TEXT.tinyBad}</span>
            </p>
          )}
          {!geometry && <p className="hint al-wrap">{PARTS_TEXT.tinyNeedsShape}</p>}
          <ul className="al-part-list" aria-label={PARTS_TEXT.title} data-al-part-list>
            {partRows(parts, components ?? []).map((r) => (
              <PartRow key={r.key} row={r} />
            ))}
          </ul>
          <div className="al-actions">
            <button
              type="button"
              className="btn small ghost"
              disabled={hidden === 0}
              onClick={() => {
                useModelStore.getState().setPartsHidden(
                  parts.filter((p) => p.hidden).map((p) => p.name),
                  false,
                );
                setTinyOn(false);
                setTinyHidden([]);
              }}
              data-al-show-all
            >
              <Icon name="eye" size={14} />
              {PARTS_TEXT.showAll}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function PartRow({ row }: { row: PartRowData }) {
  const all = row.hidden === row.names.length;
  const some = row.hidden > 0 && !all;
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = some;
  }, [some]);
  const detail = [
    // a whole hidden row says so once, at the end
    row.names.length > 1 ? PARTS_TEXT.colorParts(row.names.length, some ? row.hidden : 0) : '',
    PARTS_TEXT.triangles(row.triangles),
    row.component ? PARTS_TEXT.moving(row.component) : '',
  ].filter(Boolean).join(', ');
  return (
    <li className={`al-part${all ? ' is-hidden' : ''}`} data-al-part={row.names.length === 1 ? row.names[0] : row.label}>
      <label className="al-part-show">
        <input
          ref={box}
          type="checkbox"
          checked={!all}
          aria-label={PARTS_TEXT.show(row.label)}
          onChange={() => useModelStore.getState().setPartsHidden(row.names, !all)}
        />
        <span className="al-swatch" style={{ background: row.color }} aria-hidden />
        <span className="al-part-text">
          <span className="al-part-name">{row.label}</span>
          <span className="al-part-detail">
            {detail}
            {all ? PARTS_TEXT.hiddenNote : ''}
          </span>
        </span>
      </label>
      {row.noSimplify && (
        <span className="al-tag" title={PARTS_TEXT.noSimplifyTip}>
          <Icon name="info" size={13} />
          <span>{PARTS_TEXT.noSimplify}</span>
        </span>
      )}
    </li>
  );
}
