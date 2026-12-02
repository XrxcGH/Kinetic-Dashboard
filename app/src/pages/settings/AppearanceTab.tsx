// Settings > Appearance: theme and size, page visibility, team color, corners, and the dashboard grid.
import { useEffect, useState } from 'react';
import { useTheme, type ThemeName } from '../../lib/theme';
import { isElectron } from '../../lib/ipc';
import { notify } from '../../components/toast';
import { useAppSetting } from '../../lib/appSettings';
import { ACCENT_PRESETS } from '../../lib/appearance';
import { UI_SCALES, setUiScale, useUiScale } from '../../lib/uiScale';
import { GRID_SIZES, GRID_SIZE_LABELS, LAYOUT_LOCKED_KEY, useGridSizeSetting, useShowGrid } from '../../dashboard/layoutStore';
import { rovingKeyDown, rovingTabIndex } from '../../lib/a11y';
// A cycle (index.ts imports the Settings page), but these are only called while rendering, after both modules have loaded.
import { optionalPages, setPageVisibility, usePageVisibility, type PageVisibility } from '../index';
import { Card, IC, Icon, num, Row, Toggle } from './blocks';

const THEMES: readonly ThemeName[] = ['dark', 'light'];

const HEX = /^#[0-9a-f]{6}$/i;

export function AppearanceTab() {
  return (
    <div className="settings-cards">
      <ThemeCard />
      <TeamColorCard />
      <ShapeCard />
      <DashboardCard />
    </div>
  );
}

function ThemeCard() {
  const { theme, setTheme } = useTheme();
  const scale = useUiScale((s) => s.scale);
  return (
    <Card id="appearance" title="Theme and size" icon={IC.sun}>
      <div className="settings-rows">
        <Row label="Theme" hint="Ink is dark, Paper is light." labelId="set-theme-label" stack>
          <div className="settings-themes" role="radiogroup" aria-labelledby="set-theme-label" onKeyDown={(e) => rovingKeyDown(e, THEMES, theme, setTheme)}>
            <button role="radio" aria-checked={theme === 'dark'} tabIndex={rovingTabIndex(THEMES, theme, 0)} className={`settings-theme ${theme === 'dark' ? 'active' : ''}`} onClick={() => setTheme('dark')}>
              <Icon d={IC.moon} size={18} />
              <span>Ink</span>
              <span className="settings-theme-sub">Dark</span>
            </button>
            <button role="radio" aria-checked={theme === 'light'} tabIndex={rovingTabIndex(THEMES, theme, 1)} className={`settings-theme ${theme === 'light' ? 'active' : ''}`} onClick={() => setTheme('light')}>
              <Icon d={IC.sun} size={18} />
              <span>Paper</span>
              <span className="settings-theme-sub">Light</span>
            </button>
          </div>
        </Row>
        <Row label="UI scale" hint="Bigger text helps when you read the screen from a step away." labelId="set-scale-label" stack>
          <div className="seg settings-seg" role="radiogroup" aria-labelledby="set-scale-label" onKeyDown={(e) => rovingKeyDown(e, UI_SCALES, scale, setUiScale)}>
            {UI_SCALES.map((s, i) => (
              <button key={s} role="radio" aria-checked={scale === s} tabIndex={rovingTabIndex(UI_SCALES, scale, i)} className={scale === s ? 'active' : ''} onClick={() => setUiScale(s)}>
                {Math.round(s * 100)}%
              </button>
            ))}
          </div>
        </Row>
        {optionalPages().map((p) => (
          <PageVisibilityRow key={p.id} id={p.id} label={p.label} />
        ))}
      </div>
      <p className="hint settings-note">Animations follow your system's "reduce motion" setting.</p>
    </Card>
  );
}

const PAGE_VIS: readonly PageVisibility[] = ['auto', 'show', 'hide'];
const PAGE_VIS_LABEL: Record<PageVisibility, string> = { auto: 'Automatic', show: 'Always', hide: 'Never' };

/** Automatic / Always / Never for a page that is listed in the menu only when the robot has what it needs. */
function PageVisibilityRow({ id, label }: { id: string; label: string }) {
  const vis = usePageVisibility(id);
  const set = (v: PageVisibility) => setPageVisibility(id, v);
  const labelId = `set-page-${id}-label`;
  return (
    <Row label={`${label} page in the menu`} hint="Automatic lists it when the robot (or the last one) has a camera, vision topics, a shot table, or a flywheel." labelId={labelId} stack>
      <div className="seg settings-seg" role="radiogroup" aria-labelledby={labelId} onKeyDown={(e) => rovingKeyDown(e, PAGE_VIS, vis, set)}>
        {PAGE_VIS.map((v, i) => (
          <button key={v} role="radio" aria-checked={vis === v} tabIndex={rovingTabIndex(PAGE_VIS, vis, i)} className={vis === v ? 'active' : ''} onClick={() => set(v)}>
            {PAGE_VIS_LABEL[v]}
          </button>
        ))}
      </div>
    </Row>
  );
}

function TeamColorCard() {
  const [raw, setAccent] = useAppSetting<string>('accentColor', '');
  const accent = typeof raw === 'string' && HEX.test(raw) ? raw.toLowerCase() : '';
  const presets = ACCENT_PRESETS;
  const isDefault = (p: { name: string }) => p.name.toLowerCase() === 'iris';
  const swatchNames = presets.map((p) => p.name);
  const onName = presets.find((p) => (isDefault(p) ? accent === '' || accent === p.hex.toLowerCase() : accent === p.hex.toLowerCase()))?.name ?? '';
  const iris = presets.find(isDefault)?.hex ?? '';
  const shown = accent || (HEX.test(iris) ? iris.toLowerCase() : '');
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);

  const matchesPreset = presets.some((p) => (isDefault(p) ? accent === '' || accent === p.hex.toLowerCase() : accent === p.hex.toLowerCase()));

  const commitText = () => {
    let t = text.trim();
    if (t && !t.startsWith('#')) t = `#${t}`;
    if (/^#[0-9a-f]{3}$/i.test(t)) t = `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`;
    if (!HEX.test(t)) {
      if (text.trim()) notify('Type a color as six hex digits, for example #6b4a94.', 'warn');
      setText(shown);
      return;
    }
    t = t.toLowerCase();
    setText(t);
    if (t !== accent) setAccent(t === iris.toLowerCase() ? '' : t);
  };

  return (
    <Card id="color" title="Team color" sub="Colors the widget title bars, the tab strip, and the primary buttons. Text stays readable on any color." icon={IC.drop}>
      <div
        className="settings-swatches"
        role="radiogroup"
        aria-label="Team color presets"
        onKeyDown={(e) =>
          rovingKeyDown(e, swatchNames, onName, (name) => {
            const p = presets.find((x) => x.name === name);
            if (p) setAccent(isDefault(p) ? '' : p.hex.toLowerCase());
          })
        }
      >
        {presets.map((p, i) => {
          const hex = p.hex.toLowerCase();
          const on = isDefault(p) ? accent === '' || accent === hex : accent === hex;
          return (
            <button
              key={p.name}
              role="radio"
              aria-checked={on}
              tabIndex={rovingTabIndex(swatchNames, onName, i)}
              className={`settings-swatch ${on ? 'active' : ''}`}
              onClick={() => setAccent(isDefault(p) ? '' : hex)}
              title={`${p.name} (${hex})`}
            >
              <span className="settings-swatch-dot" style={{ background: p.hex }} aria-hidden="true" />
              <span className="settings-swatch-name">
                {p.name}
                {isDefault(p) && <span className="settings-swatch-default"> (default)</span>}
              </span>
              {on && (
                <span className="settings-swatch-check" aria-hidden="true">
                  <Icon d={IC.check} size={15} />
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="settings-rows">
        <Row label="Custom color" hint={!matchesPreset && accent ? 'A custom color is in use.' : 'Pick any color, or type its hex code.'} htmlFor="set-accent-hex" stack>
          <div className="settings-color">
            <input
              type="color"
              className="settings-color-well"
              aria-label="Pick a custom team color"
              value={shown || '#6b4a94'}
              onChange={(e) => setAccent(e.target.value.toLowerCase() === iris.toLowerCase() ? '' : e.target.value.toLowerCase())}
            />
            <input
              id="set-accent-hex"
              className="input mono settings-color-hex"
              value={text}
              maxLength={7}
              spellCheck={false}
              placeholder="#6b4a94"
              onChange={(e) => setText(e.target.value)}
              onBlur={commitText}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
            <button className="btn ghost" onClick={() => setAccent('')} disabled={accent === ''} title="Back to Iris, the Kinetic purple">
              Reset
            </button>
          </div>
        </Row>
      </div>
    </Card>
  );
}

function ShapeCard() {
  const [raw, setRadius] = useAppSetting<number>('cornerRadius', 12);
  const radius = Math.max(0, Math.min(20, Math.round(num(raw, 12))));
  return (
    <Card id="shape" title="Corners" sub="How round the cards, panels, and widgets are." icon={IC.shape}>
      <div className="settings-shape">
        <div className="settings-shape-controls">
          {/* One group: the label, the slider, and its end labels (attached to the track). */}
          <div className="settings-range-field">
            <label className="settings-row-label" htmlFor="set-radius">
              Corner radius
            </label>
            <div className="settings-range-track">
              <div className="settings-range-line">
                <input
                  id="set-radius"
                  type="range"
                  className="slider settings-range"
                  min={0}
                  max={20}
                  step={1}
                  value={radius}
                  onChange={(e) => setRadius(Number(e.target.value))}
                  aria-valuetext={`${radius} pixels`}
                />
                <output className="settings-range-value mono" htmlFor="set-radius">
                  {radius} px
                </output>
              </div>
              <div className="settings-range-scale" aria-hidden="true">
                <span>0 px, square</span>
                <span>20 px, round</span>
              </div>
            </div>
          </div>
          <div className="toolbar">
            <button className="btn ghost small" onClick={() => setRadius(12)} disabled={radius === 12}>
              Reset to 12 px
            </button>
          </div>
        </div>
        <div className="settings-shape-preview" aria-hidden="true">
          <div className="settings-preview-card" style={{ borderRadius: radius }}>
            <div className="settings-preview-head">Widget</div>
            <div className="settings-preview-body">
              <span className="settings-preview-value mono">12.6 V</span>
              <span className="settings-preview-btn" style={{ borderRadius: Math.min(8, Math.round(radius * 0.67)) }}>
                Button
              </span>
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}

function DashboardCard() {
  // The same hooks the Dashboard uses, so both read one normalized value and use one vocabulary (GRID_SIZE_LABELS).
  const [showGrid, setShowGrid] = useShowGrid();
  const [grid, setGrid] = useGridSizeSetting();
  const [lockedRaw, setLocked] = useAppSetting<boolean>(LAYOUT_LOCKED_KEY, false);
  const [rememberRaw, setRemember] = useAppSetting<boolean>('rememberWindow', true);
  const locked = lockedRaw === true;
  const remember = rememberRaw !== false;
  return (
    <Card id="grid" title="Dashboard" sub="The grid that widgets snap to, and the window." icon={IC.grid}>
      <div className="settings-rows">
        <Row label="Show grid" hint="Draw the faint grid lines behind the widgets.">
          <Toggle name="Show grid" checked={showGrid} onChange={setShowGrid} />
        </Row>
        <Row
          label="Grid size"
          hint="The size of one grid cell. Smaller cells place widgets more precisely; saved layouts keep their cell positions."
          labelId="set-grid-label"
          stack
        >
          <div className="settings-grid-pick">
            <div className="seg settings-seg" role="radiogroup" aria-labelledby="set-grid-label" onKeyDown={(e) => rovingKeyDown(e, GRID_SIZES, grid, setGrid)}>
              {GRID_SIZES.map((g, i) => (
                <button
                  key={g}
                  role="radio"
                  aria-checked={grid === g}
                  tabIndex={rovingTabIndex(GRID_SIZES, grid, i)}
                  aria-label={`${GRID_SIZE_LABELS[g]}, ${g} px`}
                  className={grid === g ? 'active' : ''}
                  onClick={() => setGrid(g)}
                  title={`${GRID_SIZE_LABELS[g]} · ${g} px`}
                >
                  {g}
                </button>
              ))}
            </div>
            <span className="settings-grid-unit">px · {GRID_SIZE_LABELS[grid]}</span>
          </div>
        </Row>
        <Row label="Lock layout" hint="Widgets stay where they are: no moving or resizing. They still work. Shortcut on the Dashboard: L.">
          <Toggle name="Lock layout" checked={locked} onChange={setLocked} />
        </Row>
        <Row
          label="Remember window position"
          hint={isElectron ? 'Open Kinetic where you left it, at the same size. Takes effect the next time Kinetic starts.' : 'Needs the Kinetic desktop app.'}
        >
          <Toggle name="Remember window position" checked={remember} onChange={setRemember} disabled={!isElectron} />
        </Row>
      </div>
    </Card>
  );
}
