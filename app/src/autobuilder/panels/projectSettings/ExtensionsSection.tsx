// The robot's extensions (robot.envelope): which way the box's long side points, the robot height, and the parts that
// reach out of the robot after the start.  A part's reach comes from a robot.mechanisms[] entry (its calibration and soft
// limit, read only here: nothing is copied) or from typed mechanical and software reaches.  The live result under the list
// is practice/legality.ts envelopeCheck, the one R105 function; its words say "risk of" a rule, never "legal".  Lint rows
// and the Calibrate step open the dialog here with the nav param projectSettings: 'extensions'.
import { useEffect, useId, useMemo, useRef } from 'react';
import type { KEnvelopeExtension, KRobotConfig, KRobotEnvelope } from '@shared/protocol';
import { useActiveSeason } from '../../../lib/season';
import { robotEnvelope } from '../../modelParse';
import { envelopeBoxFor, envelopeCheck } from '../../../practice/legality';
import { useNav } from '../../../lib/nav';
import { useAutoBuilder } from '../../store';
import { Msg, NumberField, SelectField, newGesture } from '../controls';
import { useProjectEditor } from '../hooks';
import { formatNumber } from '../logic';
import { EnvelopeResultView } from './EnvelopeResultView';
import { ExtensionItem } from './ExtensionItem';

/** The robot height a new envelope starts with (in): the start size, until the team types its own. */
const NEW_ENVELOPE_HEIGHT_IN = 18;

export function ExtensionsSection() {
  const id = useId();
  const project = useAutoBuilder((s) => s.project);
  const { edit, done } = useProjectEditor();
  const pack = useActiveSeason().pack;
  const r = project.robot;
  const env = robotEnvelope(r);
  const foreign = !env && r.envelope != null;
  const box = useMemo(() => envelopeBoxFor(pack), [pack]);
  const result = useMemo(() => envelopeCheck(env, r, r.mechanisms, box), [env, r, box]);
  const headRef = useRef<HTMLHeadingElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  // Opened at Extensions (an envelope row in Rules, or the Calibrate step's link): scroll here and move the focus.
  const wanted = useNav((s) => s.params.projectSettings === 'extensions');
  useEffect(() => {
    if (!wanted) return;
    const h = headRef.current;
    h?.scrollIntoView({ block: 'start' });
    h?.focus();
    useNav.setState((s) => {
      const params = { ...s.params };
      delete params.projectSettings;
      return { params };
    });
  }, [wanted]);

  const setEnvelope = (next: KRobotEnvelope | null, g: string) =>
    edit((p) => {
      const robot: KRobotConfig = { ...p.robot };
      if (next) robot.envelope = next;
      else delete robot.envelope;
      return { ...p, robot };
    }, g);
  const base = (): KRobotEnvelope =>
    env ?? {
      longAxis: 'length',
      heightIn: NEW_ENVELOPE_HEIGHT_IN,
      extensions: [],
    };
  const setExtension = (i: number, x: KEnvelopeExtension, g: string) => {
    const e = base();
    const extensions = e.extensions.slice();
    extensions[i] = x;
    setEnvelope({ ...e, extensions }, g);
  };
  const add = () => {
    const e = base();
    const names = new Set(e.extensions.map((x) => x.name));
    let n = e.extensions.length + 1;
    while (names.has(`Extension ${n}`)) n++;
    setEnvelope(
      {
        ...e,
        extensions: [...e.extensions, { name: `Extension ${n}`, side: 'front' }],
      },
      newGesture('ext-add'),
    );
    done();
  };
  const extensions = env?.extensions ?? [];

  return (
    <section className="ab-env" aria-labelledby={`${id}-h`} data-ab-extensions>
      <h3 id={`${id}-h`} ref={headRef} tabIndex={-1} className="ab-ps-h ab-env-h">
        Extensions
      </h3>
      <p className="hint">
        Parts that reach out of the robot after the start: an arm, a lift, or an intake.{' '}
        {box ? (
          <>
            Kinetic checks them against the {formatNumber(box.shortIn, 2)} × {formatNumber(box.longIn, 2)} in footprint and{' '}
            {formatNumber(box.heightIn, 2)} in height of {box.rule}
            {box.softwareLimitsCount ? '.' : `, from the hard stops. Software stops do not count for ${box.rule}.`}
          </>
        ) : (
          'The season rules have no size limit, so Kinetic only adds up the sizes.'
        )}
      </p>
      {foreign && (
        <div className="ab-env-foreign">
          <Msg kind="warn">The project has an envelope Kinetic cannot read, so it is kept as is and not checked.</Msg>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              setEnvelope(base(), newGesture('ext-replace'));
              done();
            }}
          >
            Replace it
          </button>
        </div>
      )}
      {/* an envelope Kinetic cannot read changes only through "Replace it" */}
      {!foreign && (
        <>
          <div className="ab-env-grid">
            <SelectField<KRobotEnvelope['longAxis']>
              label="Long side of the box"
              value={env?.longAxis ?? 'length'}
              options={[
                {
                  value: 'length',
                  label: box ? `Front to back (${formatNumber(box.longIn, 2)} in)` : 'Front to back',
                },
                {
                  value: 'width',
                  label: box ? `Side to side (${formatNumber(box.longIn, 2)} in)` : 'Side to side',
                },
              ]}
              onChange={(v) => {
                setEnvelope({ ...base(), longAxis: v }, newGesture('ext-axis'));
                done();
              }}
            />
            <NumberField
              label="Robot height"
              unit="in"
              value={env?.heightIn ?? null}
              optional={!env}
              placeholder="Not set"
              min={0}
              minExclusive
              max={60}
              step={0.5}
              decimals={2}
              hint="With nothing raised"
              onChange={(v, g) => v !== null && setEnvelope({ ...base(), heightIn: v }, g)}
              onDone={done}
            />
          </div>
          {extensions.length === 0 && <p className="ab-empty">No extensions listed.</p>}
          <ul className="ab-env-list">
            {extensions.map((x, i) => (
              <ExtensionItem
                key={i}
                index={i}
                ext={x}
                all={extensions}
                mechanisms={r.mechanisms}
                box={box}
                onChange={(next, g) => setExtension(i, next, g)}
                onRemove={() => {
                  const e = base();
                  setEnvelope({ ...e, extensions: e.extensions.filter((_, j) => j !== i) }, newGesture('ext-remove'));
                  done();
                  // the removed item took the focus with it: keep it in the section
                  addRef.current?.focus();
                }}
                onDone={done}
              />
            ))}
          </ul>
          <div className="ab-env-actions">
            <button ref={addRef} type="button" className="btn small" onClick={add}>
              <span aria-hidden>+</span> Add extension
            </button>
            {env && (
              <button
                type="button"
                className="btn ghost small"
                onClick={() => {
                  setEnvelope(null, newGesture('ext-off'));
                  done();
                }}
              >
                Stop checking extensions
              </button>
            )}
          </div>
        </>
      )}
      <EnvelopeResultView result={result} />
    </section>
  );
}
