// Settings > Appearance > Theme (THEME-SPEC section 4): the preset gallery (each card a mini window in its own colors,
// in the current mode), Custom with a Primary and an Accent color picker and their contrast previews, the
// adjusted-for-contrast notice, the status look-alike note, and Revert to default.
//
// Live apply: a picker drag shows a preview (previewThemeColors, nothing is saved); its commit writes `themeColors`
// (commitThemeColors, which also ends the preview).  Preset clicks, Custom commits, and Revert fade between the old and
// the new colors (lib/themeColors.ts applyThemeWithFade; no fade under reduced motion).  The old "Team color" card is
// gone; an old `accentColor` still applies through the read-time mapping of lib/themeModel.ts.
import { useMemo } from 'react';
import { ColorPicker } from '../../components/color/ColorPicker';
import { SwatchPreview } from '../../components/color/SwatchPreview';
import { swatchItems } from '../../components/color/colorPickerMath';
import { notify } from '../../components/toast';
import { rovingKeyDown, rovingTabIndex } from '../../lib/a11y';
import { useTheme } from '../../lib/theme';
import { commitThemeColors, isPreviewingTheme, previewThemeColors, useResolvedThemeColors, useSavedThemeColors, useThemeColorsSetting } from '../../lib/themeColors';
import { deriveTheme, previewSwatches, type ThemeInput, type ThemeMode } from '../../lib/themeEngine';
import { resolveThemeColors, type ThemeColorsSetting, type ThemePresetId } from '../../lib/themeModel';
import { THEME_PRESETS, themePreset } from '../../lib/themePresets';
import { Card, IC, Icon } from './blocks';
import { adjustmentNotice, customCardName, lookalikeNotes, presetCardName } from './themeNotice';
import './themeCard.css';

type CardId = ThemePresetId | 'custom';
const CARD_IDS: readonly CardId[] = [...THEME_PRESETS.map((p) => p.id), 'custom'];

const PRIMARY_PARTS = [
  { key: 'head', label: 'title bar' },
  { key: 'strip', label: 'tab strip' },
] as const;
const ACCENT_PARTS = [
  { key: 'button', label: 'primary button' },
  { key: 'link', label: 'link' },
] as const;

/** The custom slot as colors: the stored hexes, or (empty slot) the preset it resolves as. */
function customColors(s: ThemeColorsSetting): ThemeInput {
  const r = resolveThemeColors({ ...s, preset: 'custom' });
  return { primary: r.primary, accent: r.accent };
}

export function ThemeCard() {
  const [setting] = useThemeColorsSetting();
  const saved = useSavedThemeColors();
  const mode = useTheme((s) => s.theme);
  const selected: CardId = setting.preset;

  const select = (id: CardId) => {
    if (id === 'custom') {
      if (setting.preset === 'custom') return;
      if (!setting.primary) {
        // Seed the empty custom slot from the theme in use, so Custom starts where the user is.
        const from: ThemePresetId = setting.preset;
        commitThemeColors({ preset: 'custom', primary: saved.primary, accent: saved.accent, linkAccent: saved.primary === saved.accent, from });
      } else {
        commitThemeColors({ ...setting, preset: 'custom' });
      }
      return;
    }
    if (id !== setting.preset) commitThemeColors({ ...setting, preset: id });
  };

  const revert = () => {
    const prev = setting;
    commitThemeColors({ ...setting, preset: 'iris' });
    notify('Theme set back to Iris.', 'info', { action: { label: 'Undo', onClick: () => commitThemeColors(prev) } });
    // The button turns disabled: keep the keyboard focus in the card, on the Iris card (the first one).
    document.querySelector<HTMLElement>('#settings-theme .tc-gallery [role="radio"]')?.focus();
  };

  const looks = useMemo(() => lookalikeNotes(mode, deriveTheme({ primary: saved.primary, accent: saved.accent }, mode).lookalike), [mode, saved.primary, saved.accent]);

  return (
    <Card
      id="theme"
      wide
      title="Theme"
      sub="Purple (Iris) is the default. Pick a preset, or choose your own primary and accent colors. Text stays readable on any choice."
      icon={IC.drop}
    >
      <div className="tc">
        <Gallery mode={mode} selected={selected} customSlot={setting} onSelect={select} />
        {looks.length > 0 && (
          <div className="tc-note">
            <Icon d={IC.info} size={15} />
            <span className="tc-note-text">
              {looks.map((s) => (
                <span key={s}>{s}</span>
              ))}
            </span>
          </div>
        )}
        {selected === 'custom' && <CustomSection setting={setting} />}
        <AdjustNotice setting={setting} />
        <div className="tc-actions">
          <button className="btn ghost small" onClick={revert} disabled={saved.isDefault} title="Back to Iris, the Kinetic purple">
            <Icon d={IC.revert} size={15} />
            Revert to default
          </button>
        </div>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ gallery

interface GalleryProps {
  mode: ThemeMode;
  selected: CardId;
  customSlot: ThemeColorsSetting;
  onSelect(id: CardId): void;
}

/** The 10 cards.  A picker drag does not re-render them: only CustomSection follows the preview. */
function Gallery({ mode, selected, customSlot, onSelect }: GalleryProps) {
  const custom = customColors(customSlot);
  const vars = useMemo(() => THEME_PRESETS.map((p) => deriveTheme(p, mode).vars), [mode]);
  const customVars = deriveTheme(custom, mode).vars;
  return (
    <div className="tc-gallery" role="radiogroup" aria-label="Theme presets" onKeyDown={(e) => rovingKeyDown(e, CARD_IDS, selected, onSelect)}>
      {THEME_PRESETS.map((p, i) => (
        <ThemeTile
          key={p.id}
          id={p.id}
          index={i}
          selected={selected}
          name={p.name}
          isDefault={p.id === 'iris'}
          ariaLabel={presetCardName(p)}
          vars={vars[i]}
          onSelect={onSelect}
        />
      ))}
      <ThemeTile
        id="custom"
        index={THEME_PRESETS.length}
        selected={selected}
        name="Custom"
        ariaLabel={customCardName(customSlot)}
        vars={customVars}
        onSelect={onSelect}
        custom
      />
    </div>
  );
}

interface TileProps {
  id: CardId;
  index: number;
  selected: CardId;
  name: string;
  isDefault?: boolean;
  custom?: boolean;
  ariaLabel: string;
  vars: Record<string, string>;
  onSelect(id: CardId): void;
}

/** One gallery card: a mini window in the theme's own colors (current mode), the name, and the Selected mark. */
function ThemeTile({ id, index, selected, name, isDefault, custom, ariaLabel, vars: v, onSelect }: TileProps) {
  const on = selected === id;
  const c = (k: string) => v[k];
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-label={ariaLabel}
      tabIndex={rovingTabIndex(CARD_IDS, selected, index)}
      className={`tc-tile${on ? ' is-on' : ''}`}
      onClick={() => onSelect(id)}
    >
      <span className="tc-mini" aria-hidden="true" style={{ background: c('--bg'), borderColor: c('--border') }}>
        <span className="tc-mini-head" style={{ background: c('--card-head-bg'), color: c('--card-head-text') }}>
          Aa
        </span>
        <span className="tc-mini-strip" style={{ background: c('--tabstrip-bg') }}>
          <span className="tc-mini-pill" style={{ background: c('--tab-active-bg') }} />
          <span className="tc-mini-tab" style={{ background: c('--tab-text') }} />
        </span>
        <span className="tc-mini-body" style={{ background: c('--panel') }}>
          <span className="tc-mini-line" style={{ background: c('--accent') }} />
          <span className="tc-mini-btn" style={{ background: c('--btn-primary-bg') }} />
        </span>
      </span>
      <span className="tc-name" aria-hidden="true">
        {custom && <span className="tc-hue-dot" />}
        <span className="tc-name-text">
          {name}
          {isDefault && <span className="tc-default"> (default)</span>}
        </span>
      </span>
      {on && (
        <span className="tc-selected" aria-hidden="true">
          <Icon d={IC.check} size={12} />
          Selected
        </span>
      )}
    </button>
  );
}

// ------------------------------------------------------------------------------------------------ custom

/** The Custom colors: the link option and the Primary and Accent pickers with their previews. */
function CustomSection({ setting }: { setting: ThemeColorsSetting }) {
  const screen = useResolvedThemeColors();
  const slot = customColors(setting);
  const linked = setting.linkAccent;
  const fromPreset = themePreset(setting.from) ?? THEME_PRESETS[0];
  // The colors on screen (the preview while a picker is dragged), for the other picker's half of each preview.
  const live: ThemeInput = { primary: screen.primary, accent: screen.accent };

  const save = (next: Partial<ThemeColorsSetting>) => {
    const out: ThemeColorsSetting = { ...setting, preset: 'custom', primary: slot.primary, accent: slot.accent, ...next };
    // A commit that changes nothing (a blur of the HEX box, a click without a move) writes nothing.
    if (!isPreviewingTheme() && JSON.stringify(out) === JSON.stringify(setting)) return;
    commitThemeColors(out);
  };

  const onPrimary = (hex: string, phase: 'drag' | 'commit') => {
    if (phase === 'drag') previewThemeColors({ primary: hex, accent: linked ? hex : slot.accent });
    else save({ primary: hex, ...(linked ? { accent: hex } : {}) });
  };
  const onAccent = (hex: string, phase: 'drag' | 'commit') => {
    if (phase === 'drag') previewThemeColors({ primary: slot.primary, accent: hex });
    else save({ accent: hex });
  };
  // Linking or unlinking never changes the colors on screen by surprise: unlinking starts the accent at the primary.
  const setLinked = (on: boolean) => save(on ? { linkAccent: true, accent: slot.primary } : { linkAccent: false, accent: slot.primary });

  return (
    <section className="tc-custom" aria-labelledby="tc-custom-title">
      <div className="tc-custom-head">
        <h3 className="tc-custom-title" id="tc-custom-title">
          Custom colors
        </h3>
        <label className="checkbox tc-link">
          <input type="checkbox" checked={linked} onChange={(e) => setLinked(e.target.checked)} />
          Use the primary for the accent
        </label>
      </div>
      <div className="tc-pickers">
        <ColorPicker
          idBase="tc-primary"
          label="Primary"
          hint="Title bars, the tab strip, and the window tint."
          value={slot.primary}
          onChange={onPrimary}
          resetLabel={`Reset to ${fromPreset.name}`}
          resetValue={fromPreset.primary}
          renderPreview={(hex) => (
            <SwatchPreview label="Primary contrast preview" items={swatchItems(previewSwatches({ primary: hex, accent: linked ? hex : live.accent }), PRIMARY_PARTS)} />
          )}
        />
        {linked ? (
          <div className="tc-linked">
            <h4 className="tc-linked-label">Accent</h4>
            <p className="hint tc-linked-text">The accent follows the primary.</p>
            <SwatchPreview label="Accent contrast preview" items={swatchItems(previewSwatches(live), ACCENT_PARTS)} />
          </div>
        ) : (
          <ColorPicker
            idBase="tc-accent"
            label="Accent"
            hint="Links, focus rings, selections, and primary buttons."
            value={slot.accent}
            onChange={onAccent}
            resetLabel={`Reset to ${fromPreset.name}`}
            resetValue={fromPreset.accent}
            renderPreview={(hex) => (
              <SwatchPreview label="Accent contrast preview" items={swatchItems(previewSwatches({ primary: live.primary, accent: hex }), ACCENT_PARTS)} />
            )}
          />
        )}
      </div>
    </section>
  );
}

/**
 * The adjusted-for-contrast notice (THEME-SPEC 4.3): a polite status region that follows the SAVED theme, so it
 * changes on a commit and never on a drag frame.  Shown for a custom theme whose title bars or primary buttons moved
 * enough to notice.
 */
function AdjustNotice({ setting }: { setting: ThemeColorsSetting }) {
  const saved = useSavedThemeColors();
  const lines = useMemo(() => {
    if (setting.preset !== 'custom' || saved.isDefault) return [];
    const input = { primary: saved.primary, accent: saved.accent };
    const adjusted = [...deriveTheme(input, 'dark').adjusted, ...deriveTheme(input, 'light').adjusted];
    return adjustmentNotice(adjusted, input);
  }, [setting.preset, saved.primary, saved.accent, saved.isDefault]);
  return (
    <div role="status" className="tc-status">
      {lines.length > 0 && (
        <div className="tc-note tc-adjust">
          <Icon d={IC.info} size={15} />
          <span className="tc-note-text">
            {lines.map((s) => (
              <span key={s}>{s}</span>
            ))}
          </span>
        </div>
      )}
    </div>
  );
}
