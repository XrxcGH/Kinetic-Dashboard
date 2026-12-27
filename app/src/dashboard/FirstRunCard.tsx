// The first-run setup card: a slim card above the grid (never over it, like ProjectLayoutOffer) with three ways to start,
// then the steps of the one picked.  Each step reads the app's real state, so it is done whether it was done from here or
// not.  lib/firstRun.ts decides who sees it.  Desktop app only: every step needs the laptop's files or programs.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ProjectInfo } from '@shared/ipc';
import { connectedTo } from './firstRunDone';
import { DashIcon } from './icons';
import { dashTabId } from './TabBar';
import { useLayout } from './layoutStore';
import { SimulatorButton, SimulatorConnect } from '../components/SimulatorButton';
import { Icon, type IconName } from '../components/icons';
import { chooseProjectDir, setAppSetting, useProjectDir } from '../lib/appSettings';
import { setFirstRun, setupSteps, useFirstRun, useFirstRunCard, type FirstRunChoice, type SetupFacts, type SetupStepId } from '../lib/firstRun';
import { native } from '../lib/ipc';
import { navigate } from '../lib/nav';
import { useRobot } from '../robot/store';
import { useSimulator } from '../robot/simulator';

const CHOICES: { id: FirstRunChoice; label: string; icon: IconName }[] = [
  { id: 'code', label: 'I have robot code', icon: 'folder' },
  { id: 'template', label: 'I have no code yet', icon: 'box' },
  { id: 'simulator', label: 'I have no robot', icon: 'desktop' },
];

const DONE_TEXT: Record<FirstRunChoice, string> = {
  code: 'Your robot is connected.',
  template: 'Your robot is connected.',
  simulator: 'Open OpMode Control, pick an OpMode, then press INIT and START.',
};

/** What the chosen folder is (read when the Dashboard opens and when the folder changes); null until it is read. */
function useProjectInfo(dir: string): ProjectInfo | null {
  const [found, setFound] = useState<{ dir: string; info: ProjectInfo } | null>(null);
  useEffect(() => {
    if (!dir) return;
    let live = true;
    native.project.info(dir).then(
      (info) => live && setFound({ dir, info }),
      () => live && setFound(null),
    );
    return () => {
      live = false;
    };
  }, [dir]);
  return dir && found?.dir === dir ? found.info : null;
}

function useSetupFacts(): SetupFacts {
  const [dir] = useProjectDir();
  const info = useProjectInfo(dir);
  const on = useRobot(connectedTo);
  const simRunning = useSimulator((s) => s.state === 'running');
  const project = !!info?.isFtcProject;
  return { project, wrongFolder: !!info && !project, library: project && !!info?.hasKinetic, robot: on === 'robot', simRunning, sim: on === 'sim' };
}

/** Code & Deploy, on the Project card's tab for the step. */
function openCode(tab: 'overview' | 'template') {
  void setAppSetting('codeProjectTab', tab);
  navigate('code');
}

function StepAction({ id }: { id: SetupStepId }) {
  if (id === 'simulator') return <SimulatorButton className="small primary" />;
  if (id === 'simConnect') return <SimulatorConnect className="small primary" />;
  const [icon, label, run]: [IconName, string, () => void] =
    id === 'project'
      ? ['folder', 'Choose folder…', () => void chooseProjectDir()]
      : id === 'library'
        ? ['download', 'Install it in Code & Deploy', () => openCode('overview')]
        : id === 'template'
          ? ['box', 'Open the template', () => openCode('template')]
          : ['rocket', 'Open Code & Deploy', () => openCode('overview')];
  return (
    <button type="button" className="btn small primary" onClick={run}>
      <Icon name={icon} size={14} /> {label}
    </button>
  );
}

export function FirstRunCard() {
  const show = useFirstRunCard();
  return show ? <Card /> : null;
}

const focusTab = () => document.getElementById(dashTabId(useLayout.getState().activeTabId))?.focus();

function Card() {
  const state = useFirstRun((s) => s.state);
  const facts = useSetupFacts();
  const ref = useRef<HTMLElement>(null);
  const choice = state === 'new' || state === 'done' ? null : state;
  const steps = choice ? setupSteps(choice, facts) : [];
  const next = steps.find((s) => !s.done);
  const simOn = useSimulator((s) => s.state === 'running');

  // The card can go by itself while one of its buttons has the focus (Stop the simulator).
  useLayoutEffect(() => {
    const card = ref.current;
    return () => {
      if (card?.contains(document.activeElement)) requestAnimationFrame(focusTab);
    };
  }, []);

  // The pressed button goes away with the choice: the focus stays in the card.
  const pick = (to: FirstRunChoice | 'new') => {
    setFirstRun(to);
    requestAnimationFrame(() => ref.current?.focus());
  };
  const dismiss = () => {
    setFirstRun('done');
    requestAnimationFrame(focusTab);
  };

  return (
    <section ref={ref} className="dash-project-offer dash-setup fade-in" aria-labelledby="dash-setup-title" tabIndex={-1}>
      <span className="dash-project-offer-icon" aria-hidden>
        <Icon name="rocket" size={18} />
      </span>
      <div className="dash-project-offer-text">
        <div id="dash-setup-title" className="dash-project-offer-title">
          {!choice ? 'Set up Kinetic' : next ? CHOICES.find((c) => c.id === choice)!.label : '✓ All set'}
        </div>
        {!choice ? (
          <p>Where are you starting from?</p>
        ) : next ? (
          <ol className="dash-setup-steps">
            {steps.map((s, i) => (
              <li key={s.id} className={s.done ? 'done' : s === next ? 'next' : ''} aria-current={s === next ? 'step' : undefined}>
                <span aria-hidden>{s.done ? '✓' : `${i + 1}.`}</span> {s.label}
                {s.done && <span className="sr-only"> (done)</span>}
              </li>
            ))}
          </ol>
        ) : (
          <p role="status">{DONE_TEXT[choice]}</p>
        )}
      </div>
      <div className="dash-project-offer-actions">
        {!choice &&
          CHOICES.map((c) => (
            <button key={c.id} type="button" className="btn small" onClick={() => pick(c.id)}>
              <Icon name={c.icon} size={14} /> {c.label}
            </button>
          ))}
        {choice && next && <StepAction id={next.id} />}
        {choice === 'simulator' && !next && (
          <button type="button" className="btn small primary" onClick={() => navigate('driver')}>
            <Icon name="play" size={14} /> Open OpMode Control
          </button>
        )}
        {choice === 'simulator' && simOn && next?.id !== 'simulator' && <SimulatorButton className="small" />}
        {choice && next && (
          <button type="button" className="btn small ghost" onClick={() => pick('new')}>
            Back
          </button>
        )}
        <button
          type="button"
          className="btn small ghost icon"
          onClick={dismiss}
          aria-label="Close the setup card"
          title="Close. Getting started in Help has the same steps."
        >
          <DashIcon name="close" />
        </button>
      </div>
    </section>
  );
}
