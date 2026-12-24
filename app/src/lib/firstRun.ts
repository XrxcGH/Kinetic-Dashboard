// The first-run setup card (dashboard/FirstRunCard.tsx): who sees it, and its steps.
//
// Only a new profile sees it.  main.tsx imports this file first, before any other part of the app saves something, so an
// empty localStorage means that Kinetic has never run here.  Someone who updates has saved keys and is marked done.
import { create } from 'zustand';
import { isElectron } from './ipc.ts';
import { readLS, writeLS } from './storage.ts';

/** localStorage key: 'new' (nothing chosen yet), a FirstRunChoice, or 'done'. */
export const FIRST_RUN_KEY = 'kinetic.firstRun';

export type FirstRunChoice = 'code' | 'template' | 'simulator';
export type FirstRunState = 'new' | FirstRunChoice | 'done';

const STATES: readonly string[] = ['new', 'code', 'template', 'simulator', 'done'];

/** The state at start-up, from the saved one and every key saved so far.  `keys` null: storage cannot be read. */
export function firstRunAtStart(saved: string | null, keys: readonly string[] | null): FirstRunState {
  if (saved != null && STATES.includes(saved)) return saved as FirstRunState;
  // Without storage it could not stay dismissed.
  if (!keys) return 'done';
  return keys.some((k) => k.startsWith('kinetic.')) ? 'done' : 'new';
}

function savedKeys(): string[] | null {
  try {
    return Object.keys(localStorage);
  } catch {
    return null;
  }
}

/** `finished`: the last step was reached, so 'done' is saved, and the card goes at the next chance (dashboard/firstRunDone.ts). */
export const useFirstRun = create<{ state: FirstRunState; finished: boolean }>(() => {
  const saved = readLS(FIRST_RUN_KEY);
  const state = firstRunAtStart(saved, savedKeys());
  if (state !== saved) writeLS(FIRST_RUN_KEY, state);
  return { state, finished: false };
});

/** true while the card shows, so other first-run hints can wait.  Desktop app only. */
export function useFirstRunCard(): boolean {
  return useFirstRun((s) => s.state !== 'done') && isElectron;
}

export function setFirstRun(state: FirstRunState) {
  writeLS(FIRST_RUN_KEY, state);
  useFirstRun.setState({ state, finished: false });
}

/** The last step was reached: no card at the next start. */
export function finishFirstRun() {
  writeLS(FIRST_RUN_KEY, 'done');
  useFirstRun.setState({ finished: true });
}

// ------------------------------------------------------------------------------------------------ steps

export interface SetupFacts {
  /** The chosen folder is an FTC project. */
  project: boolean;
  /** A folder is chosen, and it is not an FTC project. */
  wrongFolder?: boolean;
  /** That project has the Kinetic library. */
  library: boolean;
  /** Connected to a robot (not the simulator, not a recording). */
  robot: boolean;
  /** The simulator runs. */
  simRunning: boolean;
  /** Connected to a simulator. */
  sim: boolean;
}

export type SetupStepId = 'project' | 'template' | 'library' | 'connect' | 'simulator' | 'simConnect';

export interface SetupStep {
  id: SetupStepId;
  label: string;
  done: boolean;
}

/** The steps for a choice.  A later step that is true makes the ones before it done: a connected robot has the library. */
export function setupSteps(choice: FirstRunChoice, f: SetupFacts): SetupStep[] {
  if (choice === 'simulator') {
    return [
      { id: 'simulator', label: 'Start the simulator', done: f.simRunning || f.sim },
      { id: 'simConnect', label: 'Kinetic connects to it', done: f.sim },
    ];
  }
  const library = f.library || f.robot;
  const connect: SetupStep = { id: 'connect', label: 'Deploy, then connect to the robot', done: f.robot };
  if (choice === 'template') return [{ id: 'template', label: 'Make a project from the template', done: library }, connect];
  return [
    {
      id: 'project',
      label: f.wrongFolder ? 'Choose another folder: this one is not an FTC project' : 'Choose your project folder',
      done: f.project || library,
    },
    { id: 'library', label: 'Install the Kinetic library', done: library },
    connect,
  ];
}
