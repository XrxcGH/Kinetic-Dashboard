// Drive Tuning, step 2: Run tests.  The tests in order, each locked one with a lock icon and the result it needs, and the
// selected test's card (RunTestCard.tsx).  A good powered result is accepted by itself with Undo (click mode only;
// "Require holding the button" keeps the manual Accept); a hand or flagged result asks first.  "Next" selects the next
// test and never starts it.
import { useId, useMemo } from 'react';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { useRunSettings } from '../../tuning/runSettings';
import { gateSteps, TEST_LABELS, type GatedStep } from '../../tuning/drive/order';
import { useDrivePage } from './pageStore';
import type { DriveGate } from './pageState';
import { orderContextFor } from './setupModel';
import { BRIDGE_PROFILE } from './bridgeModel';
import { BridgeOffer } from './BridgeOffer';
import { ImportOffer } from './ImportPanel';
import { IMPORT_PROFILE } from './importModel';
import { STATE_ICON, STATE_WORD } from './stepStates';
import { TestCard } from './RunTestCard';

function useSteps(): GatedStep[] {
  const profile = useDrivePage((s) => s.profile);
  const setup = useDrivePage((s) => s.setup);
  const resultKeys = useDrivePage((s) => s.resultKeys);
  const doneTests = useDrivePage((s) => s.doneTests);
  const codeValues = useDrivePage((s) => s.codeValues);
  // The order context (orderContextFor) carries Pedro 2.x's sub-mode, so Predictive Braking replaces the PIDF loops when
  // detect (or the student) says so.
  return useMemo(
    () =>
      gateSteps({
        ...orderContextFor(profile, setup),
        results: resultKeys,
        done: doneTests,
        values: codeValues,
      }),
    [profile, setup, resultKeys, doneTests, codeValues],
  );
}

export function RunStep({ gate, batteryV, testActive }: { gate: DriveGate; batteryV: number | undefined; testActive: boolean }) {
  const steps = useSteps();
  const selectedTest = useDrivePage((s) => s.selectedTest);
  const listId = useId();
  const fallback = steps.find((st) => st.state === 'ready' || st.state === 'manual') ?? steps.find((st) => st.state !== 'done') ?? steps[0];
  const selected = steps.find((st) => st.test === selectedTest) ?? fallback;
  const requireHold = useRunSettings().requireHold;
  // The laptop tip is for the first run of the session only.
  const firstRun = useDrivePage((s) => s.runs.length === 0);
  // The next test to offer after a result: the first ready (or by-hand) test after this one.
  const at = selected ? steps.findIndex((st) => st.test === selected.test) : -1;
  const next = steps.slice(at + 1).find((st) => st.state === 'ready' || st.state === 'manual') ?? null;
  // The Pedro AutoTune bridge is offered for Pedro Pathing 3 only
  const offerBridge = useDrivePage((s) => s.profile) === BRIDGE_PROFILE;
  // The Road Runner import is offered for Road Runner 1.0 only
  const offerImport = useDrivePage((s) => s.profile) === IMPORT_PROFILE;

  // Arrow keys move through the list (one tab stop).
  const onKeyDown = (e: React.KeyboardEvent<HTMLOListElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-test]'));
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = items[(Math.max(0, at) + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
    next?.focus();
    e.preventDefault();
  };

  // In a narrow window the card is under the list: bring it up when a test is picked.
  const showCard = () =>
    requestAnimationFrame(() => {
      const card = document.querySelector<HTMLElement>('[data-test-card]');
      if (card && card.getBoundingClientRect().top > window.innerHeight * 0.6) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });

  return (
    <div className="dt-step-body fade-in" data-step-body="run">
      <h2 className="dt-body-title">Run tests</h2>
      <p className="dt-body-hint">Run the tests in order.</p>
      {!requireHold && firstRun && (
        <p className="dt-inline-note dt-tip" data-solo-tip>
          <LineIcon className="dt-ic" d={LINE_ICONS.info} size={14} />
          Turn the laptop screen toward the test area, and keep the Driver Hub in your hand.
        </p>
      )}
      {offerBridge && <BridgeOffer testActive={testActive} />}
      {offerImport && <ImportOffer testActive={testActive} />}
      <div className="dt-run">
        <nav className="dt-testlist" aria-labelledby={`${listId}-t`}>
          <h3 id={`${listId}-t`} className="dt-sub-title">
            Tests in order
          </h3>
          <ol onKeyDown={onKeyDown}>
            {steps.map((st, i) => {
              const on = selected?.test === st.test;
              return (
                <li key={st.test}>
                  <button
                    type="button"
                    data-test={st.test}
                    className={`dt-test dt-test-${st.state} ${on ? 'dt-test-on' : ''}`}
                    aria-current={on ? 'step' : undefined}
                    tabIndex={on ? 0 : -1}
                    disabled={testActive && !on}
                    title={st.message ? `${TEST_LABELS[st.test]}: ${st.message}` : TEST_LABELS[st.test]}
                    onClick={() => {
                      // A pick at the laptop also makes it the gamepad chord target.
                      useDrivePage.setState({ selectedTest: st.test, chordKey: st.test });
                      showCard();
                    }}
                  >
                    <span className="dt-test-num" aria-hidden>
                      {i + 1}
                    </span>
                    <span className="dt-test-text">
                      <span className="dt-test-label">
                        {TEST_LABELS[st.test]}
                        {st.optional ? <span className="dt-optional"> (optional)</span> : null}
                      </span>
                      <span className="dt-test-state">
                        <LineIcon className="dt-ic" d={STATE_ICON[st.state]} size={12} />
                        {STATE_WORD[st.state]}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        {selected && (
          <TestCard
            key={selected.test}
            step={selected}
            gate={gate}
            batteryV={batteryV}
            testActive={testActive}
            next={next}
            onNext={() => {
              // Next selects the test and never starts it; the chord waits for a pick at the laptop.
              if (next) useDrivePage.setState({ selectedTest: next.test, chordKey: null });
              showCard();
            }}
          />
        )}
      </div>
    </div>
  );
}
