// The fields of one object in the Objects panel (see ObjectsPanel.tsx).
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../../components/icons';
import {
  OBJECT_LABEL_THEMES, OBJECT_PALETTE, objectColorProblem, objectLabelInk, objectLabelInks, useObjectStore,
  type ObjectEntry, type ObjectTheme,
} from '../../field/3d/objectStore';
import { OBJECT_ICONS, OBJECT_ICON_LABEL, objectType, type ObjectIconName } from '../../field/3d/objectTypes';
import {
  elementColor, extraObjectContext, pieceDiameterProblem, resolvePieceModel, usePieceSettings,
} from '../../field/3d/extraObjects';
import { useActiveSeason } from '../../lib/season';
import { palette, useStyleVersion } from '../../lib/canvas';
import { parseDecimal } from '../../lib/num';
import { useTypedValue } from '../../components/NumberBox';
import { OBJECTS_TEXT } from './objectsText';
import { elementsOf } from './objectsScene';

const THEME_NAME: Record<ObjectTheme, string> = { light: 'Light theme', dark: 'Dark theme' };

// ------------------------------------------------------------------------------------------------ the editor

export function ObjectEditor({ entry, others, id }: { entry: ObjectEntry; others: readonly ObjectEntry[]; id: string }) {
  const [label, setLabel] = useState(entry.label);
  const [hex, setHex] = useState(entry.color);
  const [problem, setProblem] = useState('');
  const styleVersion = useStyleVersion();
  const patch = useObjectStore.getState().patch;
  useEffect(() => setHex(entry.color), [entry.color]);
  const inks = useMemo(() => objectLabelInks(entry.color), [entry.color]);
  // the label as it reads in the theme in use now (custom theme colors too)
  const live = useMemo(() => {
    const P = palette();
    return { bg: P.panel, ...objectLabelInk(entry.color, P.panel, P.text) };
  }, [entry.color, styleVersion]);
  const robots = others.filter((o) => o.id !== entry.id && objectType(o.type)?.draw === 'robot');
  const def = objectType(entry.type);
  const custom = !OBJECT_PALETTE.some((c) => c.hex === entry.color);
  const defaultTheme = live.bg.toLowerCase() === OBJECT_LABEL_THEMES.light.bg || live.bg.toLowerCase() === OBJECT_LABEL_THEMES.dark.bg;
  return (
    <div id={id} className="obj-editor" data-obj-editor>
      <div className="obj-field">
        <label htmlFor={`${id}-label`}>Name</label>
        <input
          id={`${id}-label`}
          className="input small"
          type="text"
          value={label}
          onChange={(e) => setLabel(e.currentTarget.value)}
          onBlur={() => {
            if (label.trim()) patch(entry.id, { label });
            else setLabel(entry.label);
          }}
          data-obj-label
        />
      </div>
      <fieldset className="obj-group">
        <legend>Color</legend>
        <div className="obj-swatches" role="radiogroup" aria-label="Object color">
          {OBJECT_PALETTE.map((c) => (
            <label key={c.hex} className="obj-swatch-pick" title={c.name}>
              <input type="radio" name={`${id}-color`} checked={entry.color === c.hex} onChange={() => patch(entry.id, { color: c.hex })} aria-label={c.name} data-obj-color={c.hex} />
              <span className="obj-swatch-dot" style={{ background: c.hex }} aria-hidden />
            </label>
          ))}
        </div>
        <div className="obj-field">
          <label htmlFor={`${id}-hex`}>{custom ? 'Custom color (in use)' : 'Custom color'}</label>
          <input
            id={`${id}-hex`}
            className="input small mono"
            type="text"
            value={hex}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${id}-problem` : undefined}
            onChange={(e) => {
              const v = e.currentTarget.value;
              setHex(v);
              const m = objectColorProblem(v);
              setProblem(m);
              if (!m) patch(entry.id, { color: v });
            }}
            onBlur={() => {
              setHex(entry.color);
              setProblem('');
            }}
            data-obj-hex
          />
          {problem && (
            <p id={`${id}-problem`} className="obj-problem">
              <Icon name="alert" size={14} />
              <span>{problem}</span>
            </p>
          )}
        </div>
        <div className="obj-inks" role="group" aria-label="Label contrast">
          {(['light', 'dark'] as const).map((t) => (
            <div key={t} className="obj-ink">
              <span className="obj-chip" style={{ background: OBJECT_LABEL_THEMES[t].bg, color: inks[t].ink }}>
                {entry.label}
              </span>
              <span className="obj-ink-text">
                <Icon name={inks[t].ok ? 'check' : 'alert'} size={13} />
                {THEME_NAME[t]}: {inks[t].ratio.toFixed(1)}:1{inks[t].ok ? '' : ', hard to read'}
              </span>
            </div>
          ))}
          {!defaultTheme && (
            <div className="obj-ink">
              <span className="obj-chip" style={{ background: live.bg, color: live.ink }}>
                {entry.label}
              </span>
              <span className="obj-ink-text">
                <Icon name={live.ok ? 'check' : 'alert'} size={13} />
                Your theme: {live.ratio.toFixed(1)}:1{live.ok ? '' : ', hard to read'}
              </span>
            </div>
          )}
        </div>
        <p className="hint">{OBJECTS_TEXT.colorHint}</p>
      </fieldset>
      <div className="obj-field">
        <label htmlFor={`${id}-icon`}>Icon</label>
        <div className="obj-icon-pick">
          <Icon name={entry.icon} size={16} />
          <select id={`${id}-icon`} className="select small" value={entry.icon} onChange={(e) => patch(entry.id, { icon: e.currentTarget.value as ObjectIconName })} data-obj-icon>
            {OBJECT_ICONS.map((n) => (
              <option key={n} value={n}>
                {OBJECT_ICON_LABEL[n]}
              </option>
            ))}
          </select>
        </div>
      </div>
      {def?.draw === 'pieces' && <PieceFields entry={entry} id={id} />}
      {def?.needsRobot && (
        <div className="obj-field">
          <label htmlFor={`${id}-robot`}>Moves with</label>
          <select id={`${id}-robot`} className="select small" value={entry.robotId ?? ''} onChange={(e) => patch(entry.id, { robotId: e.currentTarget.value || null })} data-obj-robot>
            <option value="">{OBJECTS_TEXT.mainRobot}</option>
            {robots.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}

/** A game-pieces object's fields: its season piece (the color follows) and its diameter. */
function PieceFields({ entry, id }: { entry: ObjectEntry; id: string }) {
  const season = useActiveSeason();
  const elements = useMemo(() => elementsOf(season.pack), [season.pack]);
  const byId = usePieceSettings((s) => s.byId);
  const model = resolvePieceModel(entry, extraObjectContext({ elements, pieceSettings: byId }));
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const settings = usePieceSettings.getState;
  const saved = byId[entry.id];
  const typed = useTypedValue(saved?.topic === entry.topic ? (saved.diameterIn ?? null) : null, (v: number | null) => settings().set(entry.id, entry.topic, { diameterIn: v }));
  const pick = (value: string) => {
    const element = elements.find((e) => e.id === value) ?? null;
    settings().set(entry.id, entry.topic, { elementId: element ? element.id : null, diameterIn: null });
    const color = elementColor(element, model.alliance);
    if (color) useObjectStore.getState().patch(entry.id, { color });
    setProblem('');
  };
  return (
    <>
      {elements.length > 0 && (
        <div className="obj-field">
          <label htmlFor={`${id}-piece`}>Game piece</label>
          <select id={`${id}-piece`} className="select small" value={model.element?.id ?? ''} onChange={(e) => pick(e.currentTarget.value)} data-obj-piece>
            {elements.map((el) => (
              <option key={el.id} value={el.id}>
                {el.label}
              </option>
            ))}
            <option value="">{OBJECTS_TEXT.pieceOther}</option>
          </select>
        </div>
      )}
      <div className="obj-field">
        <label htmlFor={`${id}-diameter`}>Diameter (in)</label>
        <input
          id={`${id}-diameter`}
          className="input small"
          type="text"
          inputMode="decimal"
          value={text ?? String(model.diameterIn)}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-diameter-problem` : undefined}
          onChange={(e) => {
            const v = e.currentTarget.value;
            setText(v);
            const m = pieceDiameterProblem(v);
            setProblem(m);
            if (m) typed.refuse();
            else typed.store(parseDecimal(v));
          }}
          onBlur={() => {
            setText(null);
            setProblem('');
            typed.end();
          }}
          data-obj-diameter
        />
        {problem && (
          <p id={`${id}-diameter-problem`} className="obj-problem">
            <Icon name="alert" size={14} />
            <span>{problem}</span>
          </p>
        )}
      </div>
    </>
  );
}
