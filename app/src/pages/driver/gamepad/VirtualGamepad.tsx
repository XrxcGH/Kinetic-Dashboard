// On-screen Xbox controller (SVG).  Always shows the current state; when `interactive`, it is also the input:
// click and hold buttons, drag the sticks, press the triggers (lower = harder).  Shift+click latches a button;
// releasing a stick with Shift held keeps it where it is.
// Colors: theme tokens in pages/driver/styles/controller.css (.vg-*); pressed buttons fill and dip (CSS transitions).
import { memo, useId, useRef, type MutableRefObject, type PointerEvent as ReactPointerEvent } from 'react';
import type { GamepadState } from '@shared/protocol';
import { round3, toCircle, type GamepadButton } from './state';
import { clamp, fixed } from '../../../lib/num';

export interface VirtualGamepadProps {
  state: GamepadState;
  interactive: boolean;
  latched?: ReadonlySet<GamepadButton>;
  /** The sticks and triggers that the pointer holds.  The owner clears it to let go of them until the next press. */
  drags: MutableRefObject<PadDrags>;
  onButton?(b: GamepadButton, pressed: boolean, latch: boolean): void;
  onStick?(side: 'left' | 'right', x: number, y: number, released: boolean, keep: boolean): void;
  onTrigger?(side: 'left' | 'right', v: number): void;
}

const STICK_R = 30; // base radius (viewBox units)
const KNOB_TRAVEL = 18;

/** Control -> the pointer that holds it. */
export type PadDrags = Partial<Record<'leftStick' | 'rightStick' | 'leftTrigger' | 'rightTrigger', number>>;

function VirtualGamepadImpl({ state, interactive, latched, drags, onButton, onStick, onTrigger }: VirtualGamepadProps) {
  const leftBase = useRef<SVGCircleElement>(null);
  const rightBase = useRef<SVGCircleElement>(null);
  const ltRect = useRef<SVGRectElement>(null);
  const rtRect = useRef<SVGRectElement>(null);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');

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
  const stickHandlers = (side: 'left' | 'right') => {
    const held = side === 'left' ? 'leftStick' : 'rightStick';
    return interactive
      ? {
          onPointerDown: (e: ReactPointerEvent<SVGGElement>) => {
            if (e.button !== 0) return;
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* ignore */
            }
            drags.current[held] = e.pointerId;
            const [x, y] = stickFromEvent(side, e);
            onStick?.(side, x, y, false, false);
          },
          onPointerMove: (e: ReactPointerEvent<SVGGElement>) => {
            if (drags.current[held] !== e.pointerId) return;
            const [x, y] = stickFromEvent(side, e);
            onStick?.(side, x, y, false, false);
          },
          onPointerUp: (e: ReactPointerEvent<SVGGElement>) => {
            if (drags.current[held] !== e.pointerId) return;
            delete drags.current[held];
            const [x, y] = stickFromEvent(side, e);
            onStick?.(side, x, y, true, e.shiftKey);
          },
          onPointerCancel: () => {
            delete drags.current[held];
            onStick?.(side, 0, 0, true, false);
          },
          onLostPointerCapture: () => {
            if (drags.current[held] == null) return; // normal release already handled in pointerup
            delete drags.current[held];
            onStick?.(side, 0, 0, true, false);
          },
        }
      : {};
  };

  // ------------------------------------------------------------------ triggers
  const trigFromEvent = (side: 'left' | 'right', e: ReactPointerEvent) => {
    const el = side === 'left' ? ltRect.current : rtRect.current;
    if (!el) return 1;
    const r = el.getBoundingClientRect();
    // Lower on the trigger = pressed harder; the bottom fifth is a full press.
    return round3(clamp(((e.clientY - r.top) / (r.height || 1)) * 1.25, 0.05, 1));
  };
  const trigHandlers = (side: 'left' | 'right') => {
    const held = side === 'left' ? 'leftTrigger' : 'rightTrigger';
    return interactive
      ? {
          onPointerDown: (e: ReactPointerEvent<SVGGElement>) => {
            if (e.button !== 0) return;
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* ignore */
            }
            drags.current[held] = e.pointerId;
            onTrigger?.(side, trigFromEvent(side, e));
          },
          onPointerMove: (e: ReactPointerEvent<SVGGElement>) => {
            if (drags.current[held] !== e.pointerId) return;
            onTrigger?.(side, trigFromEvent(side, e));
          },
          onPointerUp: () => {
            delete drags.current[held];
            onTrigger?.(side, 0);
          },
          onPointerCancel: () => {
            delete drags.current[held];
            onTrigger?.(side, 0);
          },
        }
      : {};
  };

  const knob = (x: number, y: number) => `translate(${x * KNOB_TRAVEL} ${y * KNOB_TRAVEL})`;
  const TRIG_H = 30;
  const leftMoved = state.left_stick_x !== 0 || state.left_stick_y !== 0;
  const rightMoved = state.right_stick_x !== 0 || state.right_stick_y !== 0;

  return (
    <svg
      className={`vg ${interactive ? 'interactive' : ''}`}
      viewBox="0 0 420 268"
      role="img"
      aria-label="Gamepad state"
      onContextMenu={(e) => interactive && e.preventDefault()}
    >
      <defs>
        <clipPath id={`${uid}-lt`}>
          <rect x={66} y={4} width={66} height={TRIG_H} rx={10} />
        </clipPath>
        <clipPath id={`${uid}-rt`}>
          <rect x={288} y={4} width={66} height={TRIG_H} rx={10} />
        </clipPath>
      </defs>

      {/* triggers */}
      <g className={`vg-g vg-trig ${state.left_trigger > 0 ? 'on' : ''}`} {...trigHandlers('left')}>
        <rect ref={ltRect} className="vg-shape" x={66} y={4} width={66} height={TRIG_H} rx={10} />
        <rect className="vg-fill" x={66} y={4} width={66} height={TRIG_H * state.left_trigger} clipPath={`url(#${uid}-lt)`} />
        <text x={99} y={24}>LT {state.left_trigger > 0 ? state.left_trigger.toFixed(2) : ''}</text>
      </g>
      <g className={`vg-g vg-trig ${state.right_trigger > 0 ? 'on' : ''}`} {...trigHandlers('right')}>
        <rect ref={rtRect} className="vg-shape" x={288} y={4} width={66} height={TRIG_H} rx={10} />
        <rect className="vg-fill" x={288} y={4} width={66} height={TRIG_H * state.right_trigger} clipPath={`url(#${uid}-rt)`} />
        <text x={321} y={24}>RT {state.right_trigger > 0 ? state.right_trigger.toFixed(2) : ''}</text>
      </g>

      {/* bumpers */}
      <g className={cls('left_bumper')} {...btnHandlers('left_bumper')}>
        <rect className="vg-shape" x={62} y={38} width={84} height={18} rx={9} />
        <text x={104} y={51.5}>LB</text>
      </g>
      <g className={cls('right_bumper')} {...btnHandlers('right_bumper')}>
        <rect className="vg-shape" x={274} y={38} width={84} height={18} rx={9} />
        <text x={316} y={51.5}>RB</text>
      </g>

      {/* body, with an inset contour and grip lines */}
      <path
        className="vg-body"
        d="M 92 62 C 140 52, 280 52, 328 62 C 382 74, 404 124, 412 190 C 418 238, 398 262, 366 256 C 340 251, 322 220, 302 204 L 118 204 C 98 220, 80 251, 54 256 C 22 262, 2 238, 8 190 C 16 124, 38 74, 92 62 Z"
      />
      <path
        className="vg-body-inner"
        transform="translate(210 158) scale(0.955 0.94) translate(-210 -158)"
        d="M 92 62 C 140 52, 280 52, 328 62 C 382 74, 404 124, 412 190 C 418 238, 398 262, 366 256 C 340 251, 322 220, 302 204 L 118 204 C 98 220, 80 251, 54 256 C 22 262, 2 238, 8 190 C 16 124, 38 74, 92 62 Z"
      />
      <path className="vg-grip" d="M 30 206 q 6 22 22 32 M 40 198 q 6 20 20 30 M 390 206 q -6 22 -22 32 M 380 198 q -6 20 -20 30" />

      {/* wells behind the control clusters */}
      <circle className="vg-well" cx={104} cy={114} r={33} />
      <circle className="vg-well" cx={262} cy={170} r={33} />
      <circle className="vg-well" cx={316} cy={114} r={41} />
      <circle className="vg-well" cx={154} cy={168} r={35} />

      {/* center buttons */}
      <g className={cls('guide')} {...btnHandlers('guide')}>
        <circle className="vg-shape" cx={210} cy={84} r={13} />
        <path className="vg-icon" d="M203.5 84 L210 78 L216.5 84 M205.5 82.5 V89.5 H214.5 V82.5" />
      </g>
      <g className={cls('back')} {...btnHandlers('back')}>
        <rect className="vg-shape" x={159} y={106} width={40} height={20} rx={10} />
        <text x={179} y={120} className="vg-small">Back</text>
      </g>
      <g className={cls('start')} {...btnHandlers('start')}>
        <rect className="vg-shape" x={221} y={106} width={40} height={20} rx={10} />
        <text x={241} y={120} className="vg-small">Start</text>
      </g>

      {/* left stick */}
      <g className={`vg-g vg-stick ${state.left_stick_button ? 'on' : ''} ${leftMoved ? 'moved' : ''}`} {...stickHandlers('left')}>
        <circle ref={leftBase} className="vg-stick-base" cx={104} cy={114} r={STICK_R} />
        <circle className="vg-stick-ring" cx={104} cy={114} r={KNOB_TRAVEL} />
        <g transform={knob(state.left_stick_x, state.left_stick_y)}>
          <circle className="vg-knob" cx={104} cy={114} r={14} />
          <circle className="vg-knob-dot" cx={104} cy={114} r={3.5} />
        </g>
      </g>
      <g className={cls('left_stick_button', 'vg-l3')} {...btnHandlers('left_stick_button')}>
        <circle className="vg-shape" cx={52} cy={156} r={13} />
        <text x={52} y={160} className="vg-small">LSB</text>
      </g>

      {/* d-pad */}
      <rect className="vg-dpad-center" x={143} y={157} width={22} height={22} />
      <g className={cls('dpad_up')} {...btnHandlers('dpad_up')}>
        <rect className="vg-shape" x={143} y={135} width={22} height={22} rx={5} />
        <text x={154} y={150} className="vg-small">▲</text>
      </g>
      <g className={cls('dpad_down')} {...btnHandlers('dpad_down')}>
        <rect className="vg-shape" x={143} y={179} width={22} height={22} rx={5} />
        <text x={154} y={194} className="vg-small">▼</text>
      </g>
      <g className={cls('dpad_left')} {...btnHandlers('dpad_left')}>
        <rect className="vg-shape" x={121} y={157} width={22} height={22} rx={5} />
        <text x={132} y={172} className="vg-small">◀</text>
      </g>
      <g className={cls('dpad_right')} {...btnHandlers('dpad_right')}>
        <rect className="vg-shape" x={165} y={157} width={22} height={22} rx={5} />
        <text x={176} y={172} className="vg-small">▶</text>
      </g>

      {/* right stick */}
      <g className={`vg-g vg-stick ${state.right_stick_button ? 'on' : ''} ${rightMoved ? 'moved' : ''}`} {...stickHandlers('right')}>
        <circle ref={rightBase} className="vg-stick-base" cx={262} cy={170} r={STICK_R} />
        <circle className="vg-stick-ring" cx={262} cy={170} r={KNOB_TRAVEL} />
        <g transform={knob(state.right_stick_x, state.right_stick_y)}>
          <circle className="vg-knob" cx={262} cy={170} r={14} />
          <circle className="vg-knob-dot" cx={262} cy={170} r={3.5} />
        </g>
      </g>
      <g className={cls('right_stick_button', 'vg-r3')} {...btnHandlers('right_stick_button')}>
        <circle className="vg-shape" cx={318} cy={202} r={13} />
        <text x={318} y={206} className="vg-small">RSB</text>
      </g>

      {/* face buttons */}
      <g className={cls('y', 'vg-y')} {...btnHandlers('y')}>
        <circle className="vg-shape" cx={316} cy={90} r={13} />
        <text x={316} y={94.5}>Y</text>
      </g>
      <g className={cls('x', 'vg-x')} {...btnHandlers('x')}>
        <circle className="vg-shape" cx={292} cy={114} r={13} />
        <text x={292} y={118.5}>X</text>
      </g>
      <g className={cls('b', 'vg-b')} {...btnHandlers('b')}>
        <circle className="vg-shape" cx={340} cy={114} r={13} />
        <text x={340} y={118.5}>B</text>
      </g>
      <g className={cls('a', 'vg-a')} {...btnHandlers('a')}>
        <circle className="vg-shape" cx={316} cy={138} r={13} />
        <text x={316} y={142.5}>A</text>
      </g>

      {/* stick readouts (in the gap between the grips) */}
      <text x={150} y={227} className="vg-readout">
        L {fixed(state.left_stick_x, 2)}, {fixed(state.left_stick_y, 2)}
      </text>
      <text x={270} y={227} className="vg-readout">
        R {fixed(state.right_stick_x, 2)}, {fixed(state.right_stick_y, 2)}
      </text>
    </svg>
  );
}

export const VirtualGamepad = memo(VirtualGamepadImpl);
