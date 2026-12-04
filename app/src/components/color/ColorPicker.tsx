// A reusable color picker (THEME-SPEC section 3): a saturation and brightness square, a hue strip, a HEX box, an
// optional eyedropper, a live preview slot, and an optional reset.
//
//   <ColorPicker label="Primary" hint="Title bars, the tab strip, and the window tint." value={hex}
//     onChange={(hex, phase) => (phase === 'drag' ? preview(hex) : save(hex))}
//     resetLabel="Reset to Iris" resetValue="#6b4a94" renderPreview={(hex) => <SwatchPreview items={...} />} />
//
// onChange phases: 'drag' on every pointer move (one per animation frame), key press, and valid keystroke in the HEX
// box; 'commit' when the gesture ends (pointer up or cancel, key up or 300 ms after the last key repeat, Enter or blur
// in the HEX box, a reset, or an eyedropper pick).  Every run of 'drag' calls is followed by one 'commit', so the
// caller can show a preview while dragging and save on commit.
//
// The picker keeps its own HSV state (integers; colorPickerMath.ts).  A `value` from outside that differs from the
// picker's current hex is taken as is (the HEX box shows it exactly) and converted with hue retention, so dragging
// through gray or black never snaps the hue strip to red.  The parent does not have to echo 'drag' values back.
//
// Styling and a11y: CSS gradients, not canvas (crisp at any zoom; no redraw on theme change).  The square and the strip
// are sliders (one tab stop each, full keyboard map of THEME-SPEC 3.3), touch-action none, pointer capture.  Nothing is
// announced while dragging (no live region).  Disabled: 0.5 opacity, no pointer or key handling, aria-disabled.
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Icon } from '../icons';
import { notify } from '../toast';
import {
  hexToHsv,
  hsvToHex,
  hueCss,
  hueToPoint,
  hueValueText,
  parseHexInput,
  pointToHue,
  pointToSv,
  stepHue,
  stepSv,
  svToPoint,
  svValueText,
  HUE_MAX,
  SV_MAX,
  type Hsv,
} from './colorPickerMath';
import { EyedropperIcon } from './EyedropperIcon';
import './color.css';

export interface ColorPickerProps {
  /** Visible group label, also the prefix of every accessible name: "Primary", "Accent". */
  label: string;
  /** One line under the label. */
  hint?: string;
  /** Lowercase '#rrggbb'. */
  value: string;
  /** 'drag' on every pointer move, key repeat, and valid keystroke in the HEX box; 'commit' when the gesture ends. */
  onChange: (hex: string, phase: 'drag' | 'commit') => void;
  /** "Reset to Iris"; the button is hidden when absent and disabled when value === resetValue. */
  resetLabel?: string;
  resetValue?: string;
  /** Rendered under the controls with the LIVE value (during a drag too). */
  renderPreview?: (hex: string) => ReactNode;
  disabled?: boolean;
  /** Stable ids for aria wiring; default React useId(). */
  idBase?: string;
}

/** How long after the last key repeat a key gesture commits when no key up arrives (THEME-SPEC 3.3). */
const KEY_COMMIT_MS = 300;
const HEX_ERROR = 'Use 3 or 6 hex digits, for example #6b4a94.';

interface Current {
  hsv: Hsv;
  hex: string;
}

interface Drag {
  kind: 'sv' | 'hue';
  pointerId: number;
  el: HTMLElement;
  start: Current;
  /** The latest pointer position not yet applied (applied once per animation frame). */
  pending: { x: number; y: number } | null;
  raf: number;
}

interface EyeDropperResult {
  sRGBHex: string;
}
interface EyeDropperCtor {
  new (): { open(opts?: { signal?: AbortSignal }): Promise<EyeDropperResult> };
}
const eyeDropper = (): EyeDropperCtor | undefined =>
  typeof window !== 'undefined' && 'EyeDropper' in window
    ? (window as unknown as { EyeDropper: EyeDropperCtor }).EyeDropper
    : undefined;

function fromValue(value: string, prev?: Hsv): Current {
  const hex = parseHexInput(value) ?? '#000000';
  return { hex, hsv: hexToHsv(hex, prev) ?? { h: prev?.h ?? 0, s: prev?.s ?? 0, v: 0 } };
}

const sameHsv = (a: Hsv, b: Hsv) => a.h === b.h && a.s === b.s && a.v === b.v;

/** The HSV under a pointer (client px) on the square or the strip; the other channels stay as they are. */
function pointHsv(d: Drag, x: number, y: number, c: Hsv): Hsv {
  const r = d.el.getBoundingClientRect();
  if (d.kind === 'hue') return { ...c, h: pointToHue(x - r.left, r.width) };
  return { h: c.h, ...pointToSv(x - r.left, y - r.top, r.width, r.height) };
}

export function ColorPicker(props: ColorPickerProps) {
  const { label, hint, value, resetLabel, resetValue, renderPreview, disabled = false } = props;
  const autoId = useId();
  const base = props.idBase ?? `cp${autoId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const ids = {
    label: `${base}-label`,
    hint: `${base}-hint`,
    hex: `${base}-hex`,
    hexError: `${base}-hex-error`,
  };

  const [cur, setCurState] = useState<Current>(() => fromValue(value));
  const curRef = useRef(cur);
  const [text, setText] = useState(cur.hex);
  const [invalid, setInvalid] = useState(false);

  const onChangeRef = useRef(props.onChange);
  onChangeRef.current = props.onChange;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const drag = useRef<Drag | null>(null);
  /** A key or HEX-box gesture sent 'drag' and still owes a 'commit'. */
  const keyDirty = useRef(false);
  const hexDirty = useRef(false);
  const keyTimer = useRef<number | undefined>(undefined);

  const setCur = useCallback((next: Current, syncText = true) => {
    curRef.current = next;
    setCurState(next);
    if (syncText) {
      setText(next.hex);
      setInvalid(false);
    }
  }, []);

  /** Moves to `next` and sends 'drag' when the color or a handle moved.  Returns whether anything changed. */
  const move = useCallback(
    (next: Hsv): boolean => {
      const prev = curRef.current;
      if (sameHsv(prev.hsv, next)) return false;
      const hex = hsvToHex(next);
      setCur({ hsv: next, hex });
      onChangeRef.current(hex, 'drag');
      return true;
    },
    [setCur],
  );

  const commit = useCallback(() => onChangeRef.current(curRef.current.hex, 'commit'), []);

  // A value from outside (the saved setting, a preset, an undo) that is not the picker's own current color.
  useLayoutEffect(() => {
    const hex = parseHexInput(value);
    if (!hex || hex === curRef.current.hex) return;
    setCur(fromValue(hex, curRef.current.hsv));
  }, [value, setCur]);

  // ---- pointer ------------------------------------------------------------------------------------------------
  const flush = (d: Drag) => {
    if (d.raf) cancelAnimationFrame(d.raf);
    d.raf = 0;
    if (d.pending) {
      const p = d.pending;
      d.pending = null;
      move(pointHsv(d, p.x, p.y, curRef.current.hsv));
    }
  };

  /** Ends the pointer gesture (if any) and commits; `restore` puts back the color from pointerdown first. */
  const endDrag = useCallback(
    (restore: boolean) => {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      if (d.raf) cancelAnimationFrame(d.raf);
      if (restore) {
        setCur(d.start);
      } else if (d.pending) {
        const p = d.pending;
        d.pending = null;
        move(pointHsv(d, p.x, p.y, curRef.current.hsv));
      }
      try {
        if (d.el.hasPointerCapture(d.pointerId)) d.el.releasePointerCapture(d.pointerId);
      } catch {
        /* the pointer is already gone */
      }
      commit();
    },
    [commit, move, setCur],
  );

  const onPointerDown = (kind: Drag['kind']) => (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabledRef.current || drag.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = e.currentTarget;
    e.preventDefault(); // no text selection; the focus is set by hand so Escape and the keys work at once
    el.focus({ preventScroll: true });
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best effort */
    }
    const d: Drag = { kind, pointerId: e.pointerId, el, start: curRef.current, pending: null, raf: 0 };
    drag.current = d;
    move(pointHsv(d, e.clientX, e.clientY, curRef.current.hsv));
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    d.pending = { x: e.clientX, y: e.clientY };
    if (!d.raf) d.raf = requestAnimationFrame(() => flush(d));
  };

  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    // Only a pointer up carries a real last position (a cancel or a lost capture may report 0, 0).
    if (e.type === 'pointerup') d.pending = { x: e.clientX, y: e.clientY };
    endDrag(false);
  };

  // ---- keys ---------------------------------------------------------------------------------------------------
  const commitKeys = useCallback(() => {
    window.clearTimeout(keyTimer.current);
    keyTimer.current = undefined;
    if (!keyDirty.current) return;
    keyDirty.current = false;
    commit();
  }, [commit]);

  const onKeyDown = (kind: Drag['kind']) => (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabledRef.current) return;
    if (e.key === 'Escape') {
      if (drag.current) {
        e.preventDefault();
        e.stopPropagation();
        endDrag(true);
      }
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const c = curRef.current.hsv;
    let next: Hsv | null = null;
    if (kind === 'sv') next = stepSv(c, e.key, e.shiftKey);
    else {
      const h = stepHue(c.h, e.key, e.shiftKey);
      if (h !== null) next = { ...c, h };
    }
    if (!next) return;
    e.preventDefault();
    if (drag.current) return; // the pointer owns the gesture
    if (move(next)) keyDirty.current = true;
    window.clearTimeout(keyTimer.current);
    if (keyDirty.current) keyTimer.current = window.setTimeout(commitKeys, KEY_COMMIT_MS);
  };

  const onKeyUp = () => {
    if (keyDirty.current) commitKeys();
  };

  // ---- HEX box ------------------------------------------------------------------------------------------------
  const onHexInput = (raw: string) => {
    setText(raw);
    const hex = parseHexInput(raw);
    if (!hex) return;
    setInvalid(false);
    if (hex === curRef.current.hex) return;
    setCur(fromValue(hex, curRef.current.hsv), false);
    hexDirty.current = true;
    onChangeRef.current(hex, 'drag');
  };

  const settleHex = (how: 'enter' | 'blur' | 'escape') => {
    const good = curRef.current.hex;
    if (how === 'escape') {
      setText(good);
      setInvalid(false);
    } else {
      const hex = parseHexInput(text);
      if (hex) {
        setText(hex);
        setInvalid(false);
      } else {
        setInvalid(true);
      }
    }
    if (hexDirty.current) {
      hexDirty.current = false;
      commit();
    }
  };

  // ---- eyedropper and reset -----------------------------------------------------------------------------------
  const Dropper = eyeDropper();
  const pickFromScreen = async () => {
    if (!Dropper || disabledRef.current) return;
    try {
      const r = await new Dropper().open();
      const hex = parseHexInput(String(r?.sRGBHex ?? '').toLowerCase());
      if (!hex) throw new Error('The eyedropper returned no color.');
      if (hex !== curRef.current.hex) setCur(fromValue(hex, curRef.current.hsv));
      onChangeRef.current(hex, 'commit');
    } catch (err) {
      if ((err as { name?: string } | null)?.name === 'AbortError') return;
      notify('Kinetic could not pick a color from the screen.', 'warn');
    }
  };

  const resetHex = resetValue ? parseHexInput(resetValue) : null;
  const atReset = !resetHex || resetHex === cur.hex;
  const reset = () => {
    if (!resetHex || atReset || disabledRef.current) return;
    setCur(fromValue(resetHex, curRef.current.hsv));
    onChangeRef.current(resetHex, 'commit');
  };

  // Owed commits are sent on unmount too, so a caller's preview never outlives the picker.
  useEffect(
    () => () => {
      window.clearTimeout(keyTimer.current);
      const d = drag.current;
      if (d?.raf) cancelAnimationFrame(d.raf);
      if (d || keyDirty.current || hexDirty.current) onChangeRef.current(curRef.current.hex, 'commit');
      drag.current = null;
    },
    [],
  );

  // A disabled picker drops any gesture in progress (and commits what it owes).
  useEffect(() => {
    if (!disabled) return;
    if (drag.current) endDrag(false);
    commitKeys();
  }, [disabled, endDrag, commitKeys]);

  // ---- render -------------------------------------------------------------------------------------------------
  const { h, s, v } = cur.hsv;
  const sv = svToPoint(s, v);
  const squareStyle = { '--cp-hue': hueCss(h) } as CSSProperties;
  const svHandle: CSSProperties = {
    left: `clamp(var(--cp-handle-r), ${(sv.x * 100).toFixed(3)}%, calc(100% - var(--cp-handle-r)))`,
    top: `clamp(var(--cp-handle-r), ${(sv.y * 100).toFixed(3)}%, calc(100% - var(--cp-handle-r)))`,
    background: cur.hex,
  };
  const hueHandle: CSSProperties = {
    left: `clamp(var(--cp-handle-r), ${(hueToPoint(h) * 100).toFixed(3)}%, calc(100% - var(--cp-handle-r)))`,
    background: hueCss(h),
  };
  const off = disabled ? true : undefined;
  const sliderTab = disabled ? -1 : 0;

  return (
    <div
      className={disabled ? 'cp is-disabled' : 'cp'}
      role="group"
      aria-labelledby={ids.label}
      aria-describedby={hint ? ids.hint : undefined}
      aria-disabled={off}
    >
      <div className="cp-head">
        <h4 className="cp-label" id={ids.label}>
          {label}
        </h4>
        {hint && (
          <p className="cp-hint hint" id={ids.hint}>
            {hint}
          </p>
        )}
      </div>

      <div
        className="cp-square"
        style={squareStyle}
        role="slider"
        tabIndex={sliderTab}
        aria-roledescription="2D slider"
        aria-label={`${label}: saturation and brightness`}
        aria-valuemin={0}
        aria-valuemax={SV_MAX}
        aria-valuenow={s}
        aria-valuetext={svValueText(s, v)}
        aria-disabled={off}
        onPointerDown={onPointerDown('sv')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
        onKeyDown={onKeyDown('sv')}
        onKeyUp={onKeyUp}
        onBlur={commitKeys}
      >
        <span className="cp-handle" style={svHandle} aria-hidden="true" />
      </div>

      <div
        className="cp-hue"
        role="slider"
        tabIndex={sliderTab}
        aria-label={`${label}: hue`}
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={HUE_MAX}
        aria-valuenow={h}
        aria-valuetext={hueValueText(h)}
        aria-disabled={off}
        onPointerDown={onPointerDown('hue')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
        onKeyDown={onKeyDown('hue')}
        onKeyUp={onKeyUp}
        onBlur={commitKeys}
      >
        <span className="cp-handle" style={hueHandle} aria-hidden="true" />
      </div>

      <div className="cp-row">
        <span className="cp-swatch" style={{ background: cur.hex }} aria-hidden="true" />
        <input
          id={ids.hex}
          className="input small mono cp-hex"
          type="text"
          value={text}
          aria-label={`${label} hex code`}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? ids.hexError : undefined}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          maxLength={7}
          disabled={disabled}
          onChange={(e) => onHexInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              settleHex('enter');
            } else if (e.key === 'Escape') {
              if (text !== curRef.current.hex || invalid || hexDirty.current) {
                e.preventDefault();
                e.stopPropagation();
              }
              settleHex('escape');
            }
          }}
          onBlur={() => settleHex('blur')}
        />
        {Dropper && (
          <button
            type="button"
            className="btn icon small ghost cp-dropper"
            aria-label="Pick a color from the screen"
            title="Pick a color from the screen"
            disabled={disabled}
            onClick={() => void pickFromScreen()}
          >
            <EyedropperIcon />
          </button>
        )}
      </div>
      {invalid && (
        <p id={ids.hexError} className="cp-error hint">
          <Icon name="alert" size={14} />
          <span>{HEX_ERROR}</span>
        </p>
      )}

      {renderPreview && <div className="cp-preview-slot">{renderPreview(cur.hex)}</div>}

      {resetLabel && resetHex && (
        <div className="cp-reset-row">
          <button
            type="button"
            className="btn ghost small cp-reset"
            aria-disabled={atReset || disabled ? true : undefined}
            disabled={disabled}
            onClick={reset}
          >
            <Icon name="undo" size={14} />
            {resetLabel}
          </button>
        </div>
      )}
    </div>
  );
}
