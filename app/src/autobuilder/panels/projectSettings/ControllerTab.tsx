// Project settings, Controller and commands: the controller's defaults, the named commands, and the extensions.
import { useId, useState } from 'react';
import type { KNamedCommandInfo, KPid } from '@shared/protocol';
import { own } from '../../../lib/own';
import { useActiveSeason } from '../../../lib/season';
import { useAutoBuilder } from '../../store';
import { NumberField, newGesture } from '../controls';
import { useProjectEditor } from '../hooks';
import { NamedCommandItem } from './NamedCommandItem';
import { ExtensionsSection } from './ExtensionsSection';

function PidRow({ label, unit, value, onChange, onDone }: { label: string; unit: string; value: KPid; onChange(v: KPid, g: string): void; onDone(): void }) {
  return (
    <fieldset className="ab-fs">
      <legend>{label}</legend>
      <p className="hint">{unit}</p>
      <div className="ab-grid3">
        <NumberField label="kP" value={value.kP} min={0} step={0.1} decimals={4} onChange={(v, g) => onChange({ ...value, kP: v! }, g)} onDone={onDone} />
        <NumberField label="kI" value={value.kI} min={0} step={0.01} decimals={4} onChange={(v, g) => onChange({ ...value, kI: v! }, g)} onDone={onDone} />
        <NumberField label="kD" value={value.kD} min={0} step={0.01} decimals={4} onChange={(v, g) => onChange({ ...value, kD: v! }, g)} onDone={onDone} />
      </div>
    </fieldset>
  );
}

/** kStatic cap in volts mode: full power at the nominal 12 V battery (power mode caps it at 1). */
const KSTATIC_MAX_VOLTS = 12;

export function ControllerTab() {
  const project = useAutoBuilder((s) => s.project);
  const { edit, done } = useProjectEditor();
  const c = project.controller;
  // controller.feedforward.units: 'power' (the default) or 'volts' (the hint and the kStatic cap follow it)
  const volts = c.feedforward.units === 'volts';
  const named = project.namedCommands ?? {};
  const pack = useActiveSeason().pack;
  const [draft, setDraft] = useState('');
  const draftId = useId();
  const setNamed = (name: string, info: KNamedCommandInfo | null, g: string) =>
    edit((p) => {
      const next = { ...(p.namedCommands ?? {}) };
      if (info) next[name] = info;
      else delete next[name];
      return { ...p, namedCommands: next };
    }, g);
  const draftError = !draft.trim() ? null : own(named, draft.trim()) ? 'That command is already listed' : !/^[\w .:/-]{1,64}$/.test(draft.trim()) ? 'Use letters, digits, spaces, and _ . : / -' : null;
  return (
    <>
      <div className="ab-ps-cols">
        <div>
          <h3 className="ab-ps-h">Path follower defaults</h3>
          <p className="hint">The robot starts with these gains; tune them live on the robot under Auto/Controller.</p>
          <PidRow label="Translation" unit="(in/s) per inch of error" value={c.translation} onChange={(v, g) => edit((p) => ({ ...p, controller: { ...p.controller, translation: v } }), g)} onDone={done} />
          <PidRow label="Rotation" unit="(rad/s) per radian of error" value={c.rotation} onChange={(v, g) => edit((p) => ({ ...p, controller: { ...p.controller, rotation: v } }), g)} onDone={done} />
          <fieldset className="ab-fs">
            <legend>Feedforward</legend>
            <p className="hint">
              {volts
                ? 'For KineticMecanum: volts per in/s, per in/s², and the static volts (power = volts / battery volts).'
                : 'For KineticMecanum: motor power per in/s, per in/s², and the static power.'}
            </p>
            <div className="ab-grid3">
              <NumberField label="kV" value={c.feedforward.kV} min={0} step={0.001} decimals={5} onChange={(v, g) => edit((p) => ({ ...p, controller: { ...p.controller, feedforward: { ...p.controller.feedforward, kV: v! } } }), g)} onDone={done} />
              <NumberField label="kA" value={c.feedforward.kA} min={0} step={0.001} decimals={5} onChange={(v, g) => edit((p) => ({ ...p, controller: { ...p.controller, feedforward: { ...p.controller.feedforward, kA: v! } } }), g)} onDone={done} />
              <NumberField label="kStatic" value={c.feedforward.kStatic} min={0} max={volts ? KSTATIC_MAX_VOLTS : 1} step={0.01} decimals={4} onChange={(v, g) => edit((p) => ({ ...p, controller: { ...p.controller, feedforward: { ...p.controller.feedforward, kStatic: v! } } }), g)} onDone={done} />
            </div>
          </fieldset>
        </div>
        <div>
          <h3 className="ab-ps-h">Named commands</h3>
          <p className="hint">
            List the commands your robot code registers to check names while offline. Each one can have a preview time and the game pieces it takes in, puts
            out, and scores; Fill takes pieces in up to the season's possession limit.
          </p>
          {Object.keys(named).length === 0 && <p className="ab-empty">No commands listed.</p>}
          <ul className="ab-named-list">
            {Object.entries(named)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([name, info]) => (
                <NamedCommandItem
                  key={name}
                  name={name}
                  info={info}
                  pack={pack}
                  onChange={(next, g) => setNamed(name, next, g)}
                  onRemove={() => {
                    setNamed(name, null, newGesture('named-remove'));
                    done();
                  }}
                  onDone={done}
                />
              ))}
          </ul>
          <form
            className="ab-named-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.trim() || draftError) return;
              setNamed(draft.trim(), { previewSeconds: 0 }, newGesture('named-add'));
              done();
              setDraft('');
            }}
          >
            <div className="ab-text">
              <label className="ab-field-label" htmlFor={`${draftId}-in`}>
                Command name
              </label>
              <input
                id={`${draftId}-in`}
                className="input small ab-text-input"
                value={draft}
                placeholder="intake"
                maxLength={64}
                spellCheck={false}
                aria-invalid={draftError ? true : undefined}
                aria-describedby={draftError ? `${draftId}-err` : undefined}
                onChange={(e) => setDraft(e.target.value)}
              />
              {draftError && (
                <div id={`${draftId}-err`} className="ab-msg error" role="alert">
                  <span aria-hidden>✕</span>
                  <span>{draftError}</span>
                </div>
              )}
            </div>
            <button type="submit" className="btn small" disabled={!draft.trim() || !!draftError}>
              Add
            </button>
          </form>
        </div>
      </div>
      <ExtensionsSection />
    </>
  );
}
