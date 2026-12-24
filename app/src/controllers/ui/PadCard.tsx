// One gamepad on the Controllers page: "Gamepad 1 · Driver" with the controller
// type picker, "Rename role", and the "Test" toggle in its header; a status row (chip with icon and text, the device,
// "Last input 2 s ago"); the diagram; the readout ("LS x 0.00 y −0.98 (up) · …"); the "Pressed now" line; and the test
// panel.  Live samples (laptop: every animation frame; robot: every snapshot) go to the diagram, the text lines, and
// the tests through refs, so there is no React render per frame.  "Pressed now" is a live region only when "Announce
// presses" is on, and then at most 4 times a second.
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { ControlId } from '@shared/protocol';
import type { Binding, FamilyVariant, PadInput } from '../types';
import type { FamilyDef } from '../families.ts';
import { controlName, drawnControl, familyChoices } from '../families.ts';
import { pressedControls, sameInput } from '../checks.ts';
import { pressedText, readoutLine, relTime, actionText } from '../text.ts';
import { useLaptopFrame, type LaptopPad } from '../laptopInput';
import { LastValues } from '../../components/LastValues';
import { useRobotPadFrame, useRobotPadStatus } from '../robotInput';
import { ControllerDiagram, type DiagramHandle } from './ControllerDiagram';
import { TestPanel, type TestHandle } from './TestPanel';
import { HeadButton, PanelCard } from '../../components/panelKit';
import { PopupMenu, useMenu } from '../../components/Menu';
import { Icon, type IconName } from '../../components/icons';
import { useNow } from '../../lib/hooks';

export type PadSource = 'laptop' | 'robot';

export interface LaptopSlot {
  supported: boolean;
  paused: boolean;
  /** The laptop pad shown in this slot, or null. */
  pad: LaptopPad | null;
}

export interface PadCardProps {
  slot: 1 | 2;
  source: PadSource;
  role: string;
  family: FamilyDef;
  familyChoice: FamilyVariant | 'auto';
  /** What the source detected (laptop: Gamepad.id; robot: Gamepad.Type), for "Auto (…)". */
  detected: FamilyVariant | null;
  bindings: readonly Binding[];
  laptop: LaptopSlot;
  /** useGamepadMonitor's start time (robot source). */
  monitorStartedAt: number | null;
  deadzone: number;
  onDeadzone(v: number): void;
  announce: boolean;
  reducedMotion: boolean;
  onEdit(control: string): void;
  onFamily(v: FamilyVariant | 'auto'): void;
  onRenameRole(): void;
}

const TONE: Record<'ok' | 'warn' | 'info' | 'muted', { badge: string; icon: IconName }> = {
  ok: { badge: 'ok', icon: 'check' },
  warn: { badge: 'warn', icon: 'alert' },
  info: { badge: 'info', icon: 'info' },
  muted: { badge: 'off', icon: 'minus' },
};

interface Chip {
  text: string;
  tone: keyof typeof TONE;
  hint?: string;
}

function laptopChip(l: LaptopSlot, gotInput: boolean): Chip {
  if (!l.supported) return { text: 'No controller support', tone: 'warn', hint: 'This browser has no controller support.' };
  if (!l.pad) return { text: 'No controller', tone: 'muted', hint: 'Plug one in, then press any button on the controller to wake it.' };
  if (l.paused) return { text: 'Paused', tone: 'info', hint: 'Paused while Kinetic is in the background.' };
  if (!l.pad.detection.raw && !gotInput) return { text: 'Waiting for input', tone: 'info', hint: 'Press any button on the controller.' };
  if (l.pad.detection.raw) return { text: 'Non-standard mapping', tone: 'warn', hint: 'This controller has no standard mapping in this browser; button names may be wrong.' };
  return { text: 'Connected', tone: 'ok' };
}

/** "Last input 2 s ago", ticking once a second (measured in the app from value changes, for both sources). */
function LastInput({ at }: { at: MutableRefObject<number | null> }) {
  useNow(1000);
  const t = at.current;
  return <span className="ctl-last">{t == null ? 'No input yet' : `Last input ${relTime(performance.now() - t)}`}</span>;
}

export function PadCard(p: PadCardProps) {
  const { slot, source, family, bindings, laptop, announce } = p;
  const diagram = useRef<DiagramHandle>(null);
  const tests = useRef<TestHandle>(null);
  const readoutRef = useRef<HTMLDivElement>(null);
  const pressedRef = useRef<HTMLDivElement>(null);
  const lastInputAt = useRef<number | null>(null);
  const prev = useRef<PadInput | null>(null);
  const [gotInput, setGotInput] = useState(false);
  const [testOpen, setTestOpen] = useState(false);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [driftActive, setDriftActive] = useState(false);
  const menu = useMenu();
  const announceAt = useRef(0);
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const familyRef = useRef(family);
  familyRef.current = family;
  const announceRef = useRef(announce);
  announceRef.current = announce;

  // a new source or pad starts over (no input seen yet)
  const laptopIndex = laptop.pad?.index ?? null;
  useEffect(() => {
    lastInputAt.current = null;
    prev.current = null;
    setGotInput(false);
    diagram.current?.update(null);
  }, [source, laptopIndex]);

  const onSample = useCallback((input: PadInput | null, changedAt?: number | null) => {
    const now = performance.now();
    diagram.current?.update(input);
    if (input) {
      if (changedAt !== undefined) {
        if (changedAt != null) lastInputAt.current = changedAt;
      } else if (prev.current && !sameInput(prev.current, input)) lastInputAt.current = now;
      if (lastInputAt.current != null) setGotInput(true);
      prev.current = input;
      tests.current?.feed(input, now);
    }
    const fam = familyRef.current;
    const idle: PadInput = { axes: { lx: 0, ly: 0, rx: 0, ry: 0 }, triggers: { lt: 0, rt: 0 }, buttons: {} };
    const readout = readoutLine(input ?? idle, { lt: controlName(fam, 'left_trigger'), rt: controlName(fam, 'right_trigger') });
    if (readoutRef.current && readoutRef.current.textContent !== readout) readoutRef.current.textContent = readout;
    const pressed = pressedText(input ? pressedControls(input, fam).map((id) => controlName(fam, id)) : []);
    const el = pressedRef.current;
    if (el && el.textContent !== pressed) {
      // a live region is throttled to 4 Hz so demos and drift tests do not flood screen readers
      if (pendingTimer.current) clearTimeout(pendingTimer.current);
      pendingTimer.current = null;
      const wait = announceRef.current ? 250 - (now - announceAt.current) : 0;
      if (wait <= 0) {
        el.textContent = pressed;
        announceAt.current = now;
      } else {
        pendingTimer.current = setTimeout(() => {
          pendingTimer.current = null;
          el.textContent = pressed;
          announceAt.current = performance.now();
        }, wait);
      }
    }
  }, []);
  useEffect(() => () => {
    if (pendingTimer.current) clearTimeout(pendingTimer.current);
  }, []);

  const laptopIndexRef = useRef(laptopIndex);
  laptopIndexRef.current = laptopIndex;
  useLaptopFrame(source === 'laptop', (f) => {
    const pad = f.pads.find((x) => x.index === laptopIndexRef.current);
    onSample(pad ? pad.input : null);
  });
  useRobotPadFrame(slot, source === 'robot', (f) => onSample(f.input, f.lastInputAt));

  const robotStatus = useRobotPadStatus(slot, source === 'robot', p.monitorStartedAt, family.id === 'playstation');
  /** The robot's input is not live: since when. */
  const oldAt = source === 'robot' ? robotStatus.oldAt : null;
  const chip: Chip =
    source === 'robot'
      ? { text: robotStatus.chip, tone: robotStatus.tone, hint: robotStatus.hint }
      : laptopChip(laptop, gotInput);
  const tone = TONE[chip.tone];
  const device = source === 'laptop' ? laptop.pad?.id : robotStatus.type || undefined;
  const offDiagram = bindings.filter((b) => !drawnControl(family, b.control));
  const label = `Gamepad ${slot}`;
  const onEditProp = p.onEdit;
  const onEdit = useCallback((c: ControlId) => onEditProp(c), [onEditProp]);

  return (
    <PanelCard
      icon={source === 'robot' ? 'robot' : 'usb'}
      title={`${label} · ${p.role}`}
      className="ctl-pad"
      actions={
        <>
          <HeadButton icon="sliders" label="Controller type" aria-haspopup="menu" aria-expanded={!!menu.at} onClick={(e) => menu.openBelow(e.currentTarget)} />
          <HeadButton icon="pencil" label="Rename role" title={`Rename the role (${p.role})`} onClick={p.onRenameRole} />
          <HeadButton icon="check" label="Test" showLabel on={testOpen} aria-pressed={testOpen} title="Checklist, stick drift, and range tests" onClick={() => setTestOpen((v) => !v)} />
          {menu.at && (
            <PopupMenu
              x={menu.at.x}
              y={menu.at.y}
              label="Controller type"
              onClose={menu.close}
              items={familyChoices(p.detected).map((c) => ({ label: c.label, checked: p.familyChoice === c.value, onSelect: () => p.onFamily(c.value) }))}
            />
          )}
        </>
      }
    >
      <div className={`ctl-pad-body${oldAt == null ? '' : ' is-old'}`}>
        <div className="ctl-pad-main">
          <div className="ctl-status">
            {/* a polite status: the chip changes rarely (plugged in, assigned), unlike the readout */}
            <span className={`badge ${tone.badge}`} role="status">
              <Icon name={tone.icon} size={13} />
              {chip.text}
            </span>
            <span className="ctl-family">{family.name}</span>
            {device && (
              <span className="ctl-device mono" title={device}>
                {device}
              </span>
            )}
            {oldAt == null ? <LastInput at={lastInputAt} /> : <LastValues since={oldAt} className="ctl-last" />}
          </div>
          {chip.hint && chip.hint !== `Type: ${device}` && <p className="hint ctl-status-hint">{chip.hint}</p>}
          {source === 'laptop' && laptop.pad?.detection.warning && (
            <p className="ctl-warn">
              <Icon name="alert" size={14} /> {laptop.pad.detection.warning}
            </p>
          )}
          {source === 'laptop' && laptop.pad?.detection.note && <p className="hint">{laptop.pad.detection.note}</p>}

          <ControllerDiagram
            ref={diagram}
            family={family}
            bindings={bindings}
            deadzone={p.deadzone}
            seen={testOpen ? seen : undefined}
            driftCheck={testOpen && driftActive}
            label={`${label} diagram`}
            reducedMotion={p.reducedMotion}
            onEdit={onEdit}
          />
        </div>

        <div className="ctl-pad-side">
          <div className="ctl-readout mono" ref={readoutRef}>
            LS x 0.00 y 0.00 · RS x 0.00 y 0.00 · {controlName(family, 'left_trigger')} 0.00 · {controlName(family, 'right_trigger')} 0.00
          </div>
          <div className="ctl-pressed" ref={pressedRef} {...(announce ? { 'aria-live': 'polite' as const, role: 'status' } : {})}>
            Nothing pressed
          </div>
          {source === 'laptop' && laptop.pad && <p className="hint">A stick held at power-up reads 0 until it returns to center.</p>}
          {family.sdkNote && <p className="hint">{family.sdkNote}</p>}

          {offDiagram.length > 0 && (
            <div className="ctl-offdiagram">
              <span className="label">Not on the diagram</span>
              <ul>
                {offDiagram.map((b) => (
                  <li key={b.id}>
                    <button type="button" className="btn small ghost" onClick={() => p.onEdit(b.control)}>
                      <span className="mono">{b.control}</span> · {actionText(b)}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {testOpen && (
            <TestPanel
              key={`${source}-${laptopIndex ?? 'r'}-${family.variant}`}
              ref={tests}
              family={family}
              padLabel={label}
              deadzone={p.deadzone}
              onDeadzone={p.onDeadzone}
              onSeen={setSeen}
              onDriftActive={setDriftActive}
            />
          )}
        </div>
      </div>
    </PanelCard>
  );
}
