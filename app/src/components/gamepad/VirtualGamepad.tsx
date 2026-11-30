// On-screen Xbox controller (SVG).  Always shows the current state; when `interactive`, it is also the input:
// click and hold buttons, drag the sticks, press the triggers (lower = harder).  Shift+click latches a button;
// releasing a stick with Shift held keeps it where it is.
import { memo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { GamepadState } from '@shared/protocol';
import { clamp, round3, toCircle, type GamepadButton } from './state';

export interface VirtualGamepadProps {
  state: GamepadState;
  interactive: boolean;
  latched?: ReadonlySet<GamepadButton>;
  onButton?(b: GamepadButton, pressed: boolean, latch: boolean): void;
  onStick?(side: 'left' | 'right', x: number, y: number, released: boolean, keep: boolean): void;
  onTrigger?(side: 'left' | 'right', v: number): void;
}

const STICK_R = 30; // base radius (viewBox units)
const KNOB_TRAVEL = 18;

type Capture = { pointerId: number; el: Element };

function VirtualGamepadImpl({ state, interactive, latched, onButton, onStick, onTrigger }: VirtualGamepadProps) {
  const leftBase = useRef<SVGCircleElement>(null);
  const rightBase = useRef<SVGCircleElement>(null);
  const ltRect = useRef<SVGRectElement>(null);
  const rtRect = useRef<SVGRectElement>(null);
  const stickDrag = useRef<{ left: Capture | null; right: Capture | null }>({ left: null, right: null });

  // ------------------------------------------------------------------ buttons
  const btnHandlers = (b: GamepadButton) =>
    interactive
      ? {
          onPointerDown: (e: ReactPointerEvent<SVGGElement>) => {
            if (e.button !== 0) return;
            e.preventDefault();
            if (e.shiftKey) {
              onButton?.(b, true, true);
              return;
            }
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* ignore */
            }
            onButton?.(b, true, false);
          },
          onPointerUp: (e: ReactPointerEvent<SVGGElement>) => {
            if (e.shiftKey && latched?.has(b)) return;
            onButton?.(b, false, false);
          },
          onPointerCancel: () => onButton?.(b, false, false),
          onLostPointerCapture: () => onButton?.(b, false, false),
        }
      : {};

  const cls = (b: GamepadButton, extra = '') =>
    `vg-g ${extra} ${state[b] ? 'on' : ''} ${latched?.has(b) ? 'latched' : ''}`;

  // ------------------------------------------------------------------ sticks
  const stickFromEvent = (side: 'left' | 'right', e: ReactPointerEvent) => {
    const base = side === 'left' ? leftBase.current : rightBase.current;
    if (!base) return [0, 0] as [number, number];
    const r = base.getBoundingClientRect();
    const rad = r.width / 2 || 1;
    const x = (e.clientX - (r.left + r.width / 2)) / rad;
    const y = (e.clientY - (r.top + r.height / 2)) / rad; // screen y down = SDK y down
    const [cx, cy] = toCircle(x, y);
    return [round3(cx), round3(cy)] as [number, number];
  };
  const stickHandlers = (side: 'left' | 'right') =>
    interactive
      ? {
          onPointerDown: (e: ReactPointerEvent<SVGGElement>) => {
            if (e.button !== 0) return;
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* ignore */
            }
            stickDrag.current[side] = { pointerId: e.pointerId, el: e.currentTarget };
            const [x, y] = stickFromEvent(side, e);
            onStick?.(side, x, y, false, false);
          },
          onPointerMove: (e: ReactPointerEvent<SVGGElement>) => {
            const d = stickDrag.current[side];
            if (!d || d.pointerId !== e.pointerId) return;
            const [x, y] = stickFromEvent(side, e);
            onStick?.(side, x, y, false, false);
          },
          onPointerUp: (e: ReactPointerEvent<SVGGElement>) => {
            const d = stickDrag.current[side];
            if (!d || d.pointerId !== e.pointerId) return;
            stickDrag.current[side] = null;
            const [x, y] = stickFromEvent(side, e);
            onStick?.(side, x, y, true, e.shiftKey);
          },
          onPointerCancel: () => {
            stickDrag.current[side] = null;
            onStick?.(side, 0, 0, true, false);
          },
          onLostPointerCapture: () => {
            if (!stickDrag.current[side]) return; // normal release already handled in pointerup
            stickDrag.current[side] = null;
            onStick?.(side, 0, 0, true, false);
          },
        }
      : {};

  // ------------------------------------------------------------------ triggers
  const trigFromEvent = (side: 'left' | 'right', e: ReactPointerEvent) => {
    const el = side === 'left' ? ltRect.current : rtRect.current;
    if (!el) return 1;
    const r = el.getBoundingClientRect();
    // Lower on the trigger = pressed harder; the bottom fifth is a full press.
    return round3(clamp(((e.clientY - r.top) / (r.height || 1)) * 1.25, 0.05, 1));
  };
  const trigDrag = useRef<{ left: number | null; right: number | null }>({ left: null, right: null });
  const trigHandlers = (side: 'left' | 'right') =>
    interactive
      ? {
          onPointerDown: (e: ReactPointerEvent<SVGGElement>) => {
            if (e.button !== 0) return;
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* ignore */
            }
            trigDrag.current[side] = e.pointerId;
            onTrigger?.(side, trigFromEvent(side, e));
          },
          onPointerMove: (e: ReactPointerEvent<SVGGElement>) => {
            if (trigDrag.current[side] !== e.pointerId) return;
            onTrigger?.(side, trigFromEvent(side, e));
          },
          onPointerUp: () => {
            trigDrag.current[side] = null;
            onTrigger?.(side, 0);
          },
          onPointerCancel: () => {
            trigDrag.current[side] = null;
            onTrigger?.(side, 0);
          },
        }
      : {};

  const knob = (x: number, y: number) => `translate(${x * KNOB_TRAVEL} ${y * KNOB_TRAVEL})`;
  const TRIG_H = 30;

  return (
    <svg
      className={`vg ${interactive ? 'interactive' : ''}`}
      viewBox="0 0 420 268"
      role="img"
      aria-label="Gamepad state"
      onContextMenu={(e) => interactive && e.preventDefault()}
    >
      {/* triggers */}
      <g className={`vg-g vg-trig ${state.left_trigger > 0 ? 'on' : ''}`} {...trigHandlers('left')}>
        <rect ref={ltRect} className="vg-shape" x={66} y={4} width={66} height={TRIG_H} rx={9} />
        <rect className="vg-fill" x={66} y={4} width={66} height={TRIG_H * state.left_trigger} rx={9} />
        <text x={99} y={24}>LT {state.left_trigger > 0 ? state.left_trigger.toFixed(2) : ''}</text>
      </g>
      <g className={`vg-g vg-trig ${state.right_trigger > 0 ? 'on' : ''}`} {...trigHandlers('right')}>
        <rect ref={rtRect} className="vg-shape" x={288} y={4} width={66} height={TRIG_H} rx={9} />
        <rect className="vg-fill" x={288} y={4} width={66} height={TRIG_H * state.right_trigger} rx={9} />
        <text x={321} y={24}>RT {state.right_trigger > 0 ? state.right_trigger.toFixed(2) : ''}</text>
      </g>

      {/* bumpers */}
      <g className={cls('left_bumper')} {...btnHandlers('left_bumper')}>
        <rect className="vg-shape" x={62} y={38} width={84} height={18} rx={9} />
        <text x={104} y={51}>LB</text>
      </g>
      <g className={cls('right_bumper')} {...btnHandlers('right_bumper')}>
        <rect className="vg-shape" x={274} y={38} width={84} height={18} rx={9} />
        <text x={316} y={51}>RB</text>
      </g>

      {/* body */}
      <path
        className="vg-body"
        d="M 92 62 C 140 52, 280 52, 328 62 C 382 74, 404 124, 412 190 C 418 238, 398 262, 366 256 C 340 251, 322 220, 302 204 L 118 204 C 98 220, 80 251, 54 256 C 22 262, 2 238, 8 190 C 16 124, 38 74, 92 62 Z"
      />

      {/* center buttons */}
      <g className={cls('guide')} {...btnHandlers('guide')}>
        <circle className="vg-shape" cx={210} cy={84} r={13} />
        <text x={210} y={88} className="vg-small">⌂</text>
      </g>
      <g className={cls('back')} {...btnHandlers('back')}>
        <rect className="vg-shape" x={166} y={108} width={30} height={16} rx={8} />
        <text x={181} y={120} className="vg-small">View</text>
      </g>
      <g className={cls('start')} {...btnHandlers('start')}>
        <rect className="vg-shape" x={224} y={108} width={30} height={16} rx={8} />
        <text x={239} y={120} className="vg-small">Menu</text>
      </g>

      {/* left stick */}
      <g className={`vg-g vg-stick ${state.left_stick_button ? 'on' : ''}`} {...stickHandlers('left')}>
        <circle ref={leftBase} className="vg-stick-base" cx={104} cy={114} r={STICK_R} />
        <g transform={knob(state.left_stick_x, state.left_stick_y)}>
          <circle className="vg-knob" cx={104} cy={114} r={14} />
        </g>
      </g>
      <g className={cls('left_stick_button', 'vg-l3')} {...btnHandlers('left_stick_button')}>
        <circle className="vg-shape" cx={52} cy={156} r={11} />
        <text x={52} y={160} className="vg-small">L3</text>
      </g>

      {/* d-pad */}
      <g className={cls('dpad_up')} {...btnHandlers('dpad_up')}>
        <rect className="vg-shape" x={143} y={140} width={22} height={22} rx={4} />
        <text x={154} y={156} className="vg-small">▲</text>
      </g>
      <g className={cls('dpad_down')} {...btnHandlers('dpad_down')}>
        <rect className="vg-shape" x={143} y={184} width={22} height={22} rx={4} />
        <text x={154} y={200} className="vg-small">▼</text>
      </g>
      <g className={cls('dpad_left')} {...btnHandlers('dpad_left')}>
        <rect className="vg-shape" x={121} y={162} width={22} height={22} rx={4} />
        <text x={132} y={178} className="vg-small">◀</text>
      </g>
      <g className={cls('dpad_right')} {...btnHandlers('dpad_right')}>
        <rect className="vg-shape" x={165} y={162} width={22} height={22} rx={4} />
        <text x={176} y={178} className="vg-small">▶</text>
      </g>

      {/* right stick */}
      <g className={`vg-g vg-stick ${state.right_stick_button ? 'on' : ''}`} {...stickHandlers('right')}>
        <circle ref={rightBase} className="vg-stick-base" cx={262} cy={170} r={STICK_R} />
        <g transform={knob(state.right_stick_x, state.right_stick_y)}>
          <circle className="vg-knob" cx={262} cy={170} r={14} />
        </g>
      </g>
      <g className={cls('right_stick_button', 'vg-r3')} {...btnHandlers('right_stick_button')}>
        <circle className="vg-shape" cx={318} cy={200} r={11} />
        <text x={318} y={204} className="vg-small">R3</text>
      </g>

      {/* face buttons */}
      <g className={cls('y', 'vg-y')} {...btnHandlers('y')}>
        <circle className="vg-shape" cx={316} cy={90} r={13} />
        <text x={316} y={95}>Y</text>
      </g>
      <g className={cls('x', 'vg-x')} {...btnHandlers('x')}>
        <circle className="vg-shape" cx={292} cy={114} r={13} />
        <text x={292} y={119}>X</text>
      </g>
      <g className={cls('b', 'vg-b')} {...btnHandlers('b')}>
        <circle className="vg-shape" cx={340} cy={114} r={13} />
        <text x={340} y={119}>B</text>
      </g>
      <g className={cls('a', 'vg-a')} {...btnHandlers('a')}>
        <circle className="vg-shape" cx={316} cy={138} r={13} />
        <text x={316} y={143}>A</text>
      </g>

      {/* stick readouts */}
      <text x={104} y={232} className="vg-readout">
        L {state.left_stick_x.toFixed(2)}, {state.left_stick_y.toFixed(2)}
      </text>
      <text x={262} y={232} className="vg-readout">
        R {state.right_stick_x.toFixed(2)}, {state.right_stick_y.toFixed(2)}
      </text>
    </svg>
  );
}

export const VirtualGamepad = memo(VirtualGamepadImpl);
