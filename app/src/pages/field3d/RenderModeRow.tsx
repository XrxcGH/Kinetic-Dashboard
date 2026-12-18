// The 3D Field page's Render mode row (ROBOT3D-SPEC §3b, K12-30 readout; lane r3-perf): picks Cinematic, Standard, or
// Low power for the page's view and shows the measured frame rate and frame time ("58 fps · 17 ms"), or "Idle" while
// the view redraws only on a change. Mounted once in ViewToolbar.tsx.
//
// - The mode is the renderer's render-mode preference (`field/3d/renderer.ts`): the page's view follows it and changes
//   mode in place (shadows, tone mapping, pixel ratio, frame cap), with no scene reload. Dashboard 3D widgets keep their
//   own Standard mode. The choice is kept on this computer (`kinetic.field3d.renderMode`) and read when this module
//   loads, before the page's view starts, so the view starts in it.
// - With automatic low power on (the default), the view uses Low power while the computer runs on battery; the row then
//   says "On battery" in words next to the readout.
// - The readout polls the view's stats twice a second and re-renders only when its words change. It is not a live
//   region: screen readers read it when they reach it, not on every change.
// - The fidelity knob (sim step and substep) is DECLINED (PS3 amendment R05).
import { useEffect, useId, useState, useSyncExternalStore, type CSSProperties } from 'react';
import {
  RENDER_MODE_LABEL, RENDER_MODES, asRenderMode, frameReadout, getRenderModePreference, preferredViewStats, setRenderModePreference,
  subscribeRenderModePreference, type RenderMode,
} from '../../field/3d/renderer';
import { readJSON, writeJSON } from '../../lib/storage';

/** Where the chosen mode is kept (per computer, like the saved views). */
export const RENDER_MODE_KEY = 'kinetic.field3d.renderMode';

/** How often the readout reads the view's stats (ms). */
export const READOUT_MS = 500;

setRenderModePreference(asRenderMode(readJSON<unknown>(RENDER_MODE_KEY, null)) ?? 'standard');

const ROW_STYLE: CSSProperties = { display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 14px', minWidth: 0 };
// room for "144 fps · 7 ms", so the row keeps its width as the numbers change
const RATE_STYLE: CSSProperties = { minWidth: '14ch', color: 'var(--text)', fontSize: 13 };

interface Readout {
  text: string;
  battery: boolean;
}

function readNow(): Readout {
  const s = preferredViewStats();
  if (!s) return { text: 'Idle', battery: false };
  return { text: frameReadout(s), battery: s.effectiveMode !== s.mode && s.onBattery };
}

export default function RenderModeRow() {
  const id = useId();
  const mode = useSyncExternalStore(subscribeRenderModePreference, getRenderModePreference);
  const [readout, setReadout] = useState<Readout>(readNow);

  useEffect(() => {
    const read = () => {
      const next = readNow();
      setReadout((prev) => (prev.text === next.text && prev.battery === next.battery ? prev : next));
    };
    read();
    const t = window.setInterval(read, READOUT_MS);
    return () => window.clearInterval(t);
  }, []);

  const choose = (next: RenderMode) => {
    writeJSON(RENDER_MODE_KEY, next);
    setRenderModePreference(next);
  };

  return (
    <div role="group" aria-label="Rendering" style={ROW_STYLE} data-f3-render>
      <label className="f3-field" htmlFor={`${id}-mode`}>
        <span>Render mode</span>
        <select
          id={`${id}-mode`}
          className="select small"
          value={mode}
          title="Cinematic draws soft shadows at the highest detail; Low power draws no shadows, at most 30 frames a second"
          onChange={(e) => {
            const m = asRenderMode(e.currentTarget.value);
            if (m) choose(m);
          }}
          data-f3-render-mode
        >
          {RENDER_MODES.map((m) => (
            <option key={m} value={m}>
              {RENDER_MODE_LABEL[m]}
            </option>
          ))}
        </select>
      </label>
      {readout.battery && (
        <span className="f3-field" title="Automatic low power: the view uses Low power while this computer runs on battery" data-f3-render-battery>
          On battery
        </span>
      )}
      <output
        htmlFor={`${id}-mode`}
        className="mono"
        style={RATE_STYLE}
        title="Frame rate and time between frames while the view redraws. Idle: nothing is changing, so the view waits."
        data-f3-render-rate
      >
        {readout.text}
      </output>
    </div>
  );
}
