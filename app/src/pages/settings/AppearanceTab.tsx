// Settings > Appearance: theme and size, page visibility, team color, corners, the window (the title bar, remember the
// window, and fit beside the FTC Driver Station), and the dashboard grid and text inputs.
import { useEffect, useState } from 'react';
import { frameMode, type FrameMode } from '@shared/titlebar';
import { DS_SIZE_DEFAULT, DS_SIZE_MAX, DS_SIZE_MIN, sanitizeDsFit, type DsSide } from '@shared/windowFit';
import { useTheme, type ThemeName } from '../../lib/theme';
import { ipcErrorText, isElectron, native } from '../../lib/ipc';
import { notify } from '../../components/toast';
import { askConfirm } from '../../components/Modal';
import { flushAppSettings, useAppSetting } from '../../lib/appSettings';
import { useAppInfo } from '../../lib/hooks';
import { ACCENT_PRESETS } from '../../lib/appearance';
import { UI_SCALES, setUiScale, useUiScale } from '../../lib/uiScale';
import { GRID_SIZES, GRID_SIZE_LABELS, LAYOUT_LOCKED_KEY, useGridSizeSetting, useShowGrid } from '../../dashboard/layoutStore';
import { TEXT_SEND_BUTTON_KEY, useTextSendButton } from '../../dashboard/widgetEnv';
import { stopRecording, useRecorder } from '../../robot/recorder';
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
      <WindowCard />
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

// ------------------------------------------------------------------------------------------------ window

/** A window with its title bar, for the Window card. */
const WINDOW_ICON = 'M5 4.5h14A1.5 1.5 0 0 1 20.5 6v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18V6A1.5 1.5 0 0 1 5 4.5zM3.5 9h17';
const NEEDS_DESKTOP = 'Needs the Kinetic desktop app.';

/** The three rows of REFRESH-SPEC section 8.4.1: the title bar, remember the window, and fit beside the Driver Station. */
function WindowCard() {
  const info = useAppInfo();
  const [rememberRaw, setRemember] = useAppSetting<boolean>('rememberWindow', true);
  const remember = rememberRaw !== false;
  return (
    <Card id="window" title="Window" sub="Kinetic's title bar, and where its window opens." icon={WINDOW_ICON}>
      <div className="settings-rows">
        <TitleBarRow platform={info?.platform ?? null} devBuild={info ? !info.isPackaged : false} />
        <Row
          label="Remember window position"
          hint={isElectron ? 'Open Kinetic where you left it, at the same size. Takes effect the next time Kinetic starts.' : NEEDS_DESKTOP}
        >
          <Toggle name="Remember window position" checked={remember} onChange={setRemember} disabled={!isElectron} />
        </Row>
        <FitBesideDsRows />
      </div>
    </Card>
  );
}

/** Windows high-contrast themes force colors; main then keeps the Windows frame (frameMode). */
function forcedColors(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia?.('(forced-colors: active)').matches;
  } catch {
    return false;
  }
}

/**
 * Restart now (TITLEBAR-SPEC section 12): asks first when a build, install, or clone is running or a recording is in
 * progress, saves the recording, writes the batched settings (main reads titleBarStyle at start), then relaunches.
 */
async function restartKinetic(): Promise<void> {
  let jobs: string[] = [];
  try {
    jobs = (await native.window.busy()).jobs ?? [];
  } catch {
    /* nothing known to be running */
  }
  const stops = [...jobs, ...(useRecorder.getState().recording ? ['Recording (Kinetic saves it first)'] : [])];
  if (stops.length > 0) {
    const ok = await askConfirm({
      title: 'Restart Kinetic now?',
      message: (
        <div className="settings-confirm">
          <span>Restarting stops these:</span>
          <ul className="settings-confirm-list">
            {stops.map((s, i) => (
              <li key={`${s}:${i}`}>{s}</li>
            ))}
          </ul>
        </div>
      ),
      okLabel: 'Restart anyway',
      danger: true,
    });
    if (!ok) return;
  }
  if (useRecorder.getState().recording) await stopRecording();
  await flushAppSettings();
  await native.window.relaunch();
}

/** Use the Windows title bar (key titleBarStyle: 'custom' or 'native'), its restart notice, and Restart now. */
function TitleBarRow({ platform, devBuild }: { platform: string | null; devBuild: boolean }) {
  const [style, setStyle] = useAppSetting<string>('titleBarStyle', 'custom');
  const [running, setRunning] = useState<FrameMode | null>(null);
  const [restarting, setRestarting] = useState(false);
  const windows = platform === 'win32';
  const highContrast = windows && forcedColors();

  // The frame this window started with (main picks it at start), to know whether the setting still needs a restart.
  useEffect(() => {
    if (!isElectron) return;
    let alive = true;
    native.window
      .state()
      .then((s) => {
        if (alive && (s?.frame === 'overlay' || s?.frame === 'native')) setRunning(s.frame);
      })
      .catch(() => {
        /* without the frame, no restart notice */
      });
    return () => {
      alive = false;
    };
  }, []);

  const useNative = style === 'native';
  const wanted = platform ? frameMode(platform, useNative ? 'native' : 'custom', highContrast) : null;
  const needsRestart = isElectron && windows && running != null && wanted != null && wanted !== running;
  const enabled = isElectron && windows;

  const hint = !isElectron
    ? NEEDS_DESKTOP
    : platform && !windows
      ? 'On macOS and Linux, Kinetic always uses the system title bar.'
      : `Shows the standard Windows frame and its window buttons. Takes effect after a restart.${
          highContrast ? ' While a Windows high-contrast theme is on, Kinetic always uses the Windows title bar.' : ''
        }`;

  const restart = async () => {
    setRestarting(true);
    try {
      await restartKinetic();
    } catch (e) {
      notify(`Could not restart Kinetic: ${ipcErrorText(e)}`, 'err');
    } finally {
      setRestarting(false);
    }
  };

  return (
    <>
      <Row label="Use the Windows title bar" hint={hint}>
        <Toggle name="Use the Windows title bar" checked={useNative} onChange={(v) => setStyle(v ? 'native' : 'custom')} disabled={!enabled} />
      </Row>
      <div role="status">
        {needsRestart && (
          <div className="settings-restart">
            <span className="settings-restart-text">
              Restart Kinetic to apply this.
              {devBuild && ' (In a development build, restart the dev script instead.)'}
            </span>
            <button className="btn small" onClick={() => void restart()} disabled={restarting}>
              {restarting ? 'Restarting…' : 'Restart now'}
            </button>
          </div>
        )}
      </div>
    </>
  );
}

const DS_SIDES: readonly DsSide[] = ['right', 'left', 'bottom'];
const DS_SIDE_LABEL: Record<DsSide, string> = { right: 'Right', left: 'Left', bottom: 'Below' };
const DS_SIDE_WORDS: Record<DsSide, string> = { right: 'on the right', left: 'on the left', bottom: 'below' };

type FitResult = { ok: boolean; reserve: number; clamped: boolean; tooSmall: boolean };

/** The plain-text line under Fit now (a clamp is said in words, never only by color). */
function fitResultText(r: FitResult, side: DsSide): string {
  if (!r.ok) return 'Kinetic could not fit its window.';
  if (r.tooSmall) return 'This screen is too small to leave room for the Driver Station app, so Kinetic fills it.';
  if (r.clamped) return `This screen leaves room for only ${r.reserve} px.`;
  return `Kinetic leaves ${r.reserve} px ${DS_SIDE_WORDS[side]} for the Driver Station app.`;
}

/**
 * Fit beside the Driver Station (REFRESH-SPEC section 8.4.1): the switch (fitBesideDs), the side (dsDockSide), the space
 * to leave (dsDockSize), and Fit now.  Fit now and turning the switch on pass { side, size } explicitly, because the
 * settings write is batched.  Kinetic never looks for or moves the other window.
 */
function FitBesideDsRows() {
  const [onRaw, setOn] = useAppSetting<boolean>('fitBesideDs', false);
  const [sideRaw, setSideRaw] = useAppSetting<unknown>('dsDockSide', 'right');
  const [sizeRaw, setSizeRaw] = useAppSetting<unknown>('dsDockSize', undefined);
  const { side, size } = sanitizeDsFit({ side: sideRaw, size: sizeRaw });
  const on = onRaw === true;
  const [text, setText] = useState(String(size));
  const [result, setResult] = useState('');
  const [fitting, setFitting] = useState(false);
  useEffect(() => setText(String(size)), [size]);

  // The space follows the side's default (480 beside, 260 below) until the user picks another value: unset follows by
  // itself, and a stored value that is still the old side's default moves to the new side's default.
  const setSide = (next: DsSide) => {
    if (next === side) return;
    setSideRaw(next);
    if (sizeRaw === DS_SIZE_DEFAULT[side]) setSizeRaw(DS_SIZE_DEFAULT[next]);
    setResult('');
  };

  const commitSize = () => {
    const n = Math.round(Number(text));
    if (!text.trim() || !Number.isFinite(n)) {
      setText(String(size));
      return;
    }
    const v = Math.max(DS_SIZE_MIN, Math.min(DS_SIZE_MAX, n));
    setText(String(v));
    if (v !== size) {
      setSizeRaw(v);
      setResult('');
    }
  };

  const fitNow = async (opts: { side: DsSide; size: number }) => {
    setFitting(true);
    try {
      setResult(fitResultText(await native.window.fitBesideDs(opts), opts.side));
    } catch (e) {
      setResult('');
      notify(`Kinetic could not fit its window: ${ipcErrorText(e)}`, 'err');
    } finally {
      setFitting(false);
    }
  };

  const toggle = (v: boolean) => {
    setOn(v);
    if (v) void fitNow({ side, size });
    else setResult('');
  };

  const dis = !isElectron;
  return (
    <>
      <Row
        label="Fit beside the Driver Station"
        hint={
          isElectron
            ? 'Leave room on this screen for the FTC Driver Station, for example a mirrored Driver Hub or phone window. Kinetic fills the rest of the screen each time it starts. Kinetic does not move the other window.'
            : NEEDS_DESKTOP
        }
      >
        <Toggle name="Fit beside the Driver Station" checked={on} onChange={toggle} disabled={dis} />
      </Row>
      <div className="settings-subrows" role="group" aria-label="Fit beside the Driver Station">
        <Row label="Side" hint="Where the Driver Station app goes on this screen." labelId="set-ds-side-label">
          <div className="seg settings-seg" role="radiogroup" aria-labelledby="set-ds-side-label" onKeyDown={(e) => !dis && rovingKeyDown(e, DS_SIDES, side, setSide)}>
            {DS_SIDES.map((s, i) => (
              <button
                key={s}
                role="radio"
                aria-checked={side === s}
                tabIndex={rovingTabIndex(DS_SIDES, side, i)}
                className={side === s ? 'active' : ''}
                onClick={() => setSide(s)}
                disabled={dis}
              >
                {DS_SIDE_LABEL[s]}
              </button>
            ))}
          </div>
        </Row>
        <Row
          label="Space to leave"
          hint={`${DS_SIZE_MIN} to ${DS_SIZE_MAX} px. The default is ${DS_SIZE_DEFAULT[side]} px ${side === 'bottom' ? 'below' : 'beside'} Kinetic.`}
          htmlFor="set-ds-size"
        >
          <span className="settings-unit-wrap">
            <input
              id="set-ds-size"
              className="input mono settings-px-input"
              inputMode="numeric"
              value={text}
              disabled={dis}
              onChange={(e) => setText(e.target.value.replace(/[^\d]/g, ''))}
              onBlur={commitSize}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                else if (e.key === 'Escape') setText(String(size));
              }}
            />
            <span className="settings-unit" aria-hidden="true">
              px
            </span>
          </span>
        </Row>
        <div className="settings-fit-actions">
          <button className="btn" onClick={() => void fitNow({ side, size })} disabled={dis || fitting}>
            Fit now
          </button>
          <span className="settings-fit-result" role="status">
            {result}
          </span>
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ team color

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
  const [sendButton, setSendButton] = useTextSendButton();
  const locked = lockedRaw === true;
  return (
    <Card id="grid" title="Dashboard" sub="The grid that widgets snap to, and text inputs." icon={IC.grid}>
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
        <Row label="Always show a Send button on text inputs" hint="Off: the Send button appears only while a text input has text that is not sent yet. Enter always sends.">
          {/* data-setting: the app-setting key (shared with the Text input widget), a stable hook for the UI audit. */}
          <span className="settings-toggle-hook" data-setting={TEXT_SEND_BUTTON_KEY}>
            <Toggle name="Always show a Send button on text inputs" checked={sendButton} onChange={setSendButton} />
          </span>
        </Row>
      </div>
    </Card>
  );
}
