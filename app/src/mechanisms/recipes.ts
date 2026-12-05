// Tune recipes (MECHANISM-TOOLS-SPEC §4.3): the cards of the Tune step per mechanism type, in the order the student
// PIDF guides teach (feedforward first, then P, then D, then I only if needed), each with the graph preset it opens,
// plus gain labels and units, the feedforward form a gain set uses, and how the robot's HOLD PROBE result is shown.
// The HOLD PROBE math runs on the robot (§3.6); this module only presents it.  Pure and test-importable (node --test).
// Phase 2 cards (BURST, dip calibration, bang-bang, Measure automatically) are added with those features.
import { suggestProfile } from './validate.ts';
import type { AnyKineticMechanism, GainKey, GravityKind, HoldProbeResult, MechGains, MechanismType, MechanismUnits } from './types.ts';

/** Graph presets from widgets/basic/graphPresets.ts (7a A2b), by name. */
export type GraphPresetId = 'mechanismResponse' | 'errorAndOutput' | 'flywheelResponse' | 'velocityAndCurrent' | 'characterization';

/** Robot test kinds a card runs (§3.6). */
export type RecipeTest = 'holdProbe' | 'step' | 'setpointRun' | 'ramp' | 'checks' | 'servoRange';

export interface RecipeCard {
  id: string;
  title: string;
  text: string; // one or two sentences in Kinetic's words
  preset: GraphPresetId | null;
  gains: GainKey[]; // the gains this card sets or tunes
  test: RecipeTest | null;
  optional?: boolean; // shown collapsed: only when needed
}

export interface Recipe {
  type: MechanismType;
  summary: string;
  cards: RecipeCard[];
}

/** Shown next to every gain the wizard fills in. */
export const STARTING_POINT_NOTE = 'Starting point: retune with the game piece loaded.';

const card = (c: RecipeCard): RecipeCard => c;

function gravityCards(kind: 'lift' | 'arm'): RecipeCard[] {
  const where = kind === 'lift' ? 'at mid-travel' : 'near horizontal';
  const it = kind === 'lift' ? 'the lift' : 'the arm';
  return [
    card({
      id: 'holdProbe',
      title: 'Hold probe',
      text: `Kinetic raises the volts ${where} until ${it} starts to rise, then lowers them until it starts to fall. ` +
        'The middle of that band is kG and half its width is a starting kS.',
      preset: 'mechanismResponse',
      gains: ['kG', 'kS'],
      test: 'holdProbe',
    }),
    card({
      id: 'kP',
      title: 'Proportional (kP)',
      text: 'Step between two setpoints. Raise kP until it overshoots, then back it off a little.',
      preset: 'mechanismResponse',
      gains: ['kP'],
      test: 'step',
    }),
    card({
      id: 'kD',
      title: 'Damping (kD)',
      text: 'Add kD until the overshoot is gone. Stop if the motor starts to buzz or the graph turns jagged.',
      preset: 'errorAndOutput',
      gains: ['kD'],
      test: 'step',
    }),
    card({
      id: 'profile',
      title: 'Motion profile',
      text: `Start from the suggested max velocity and acceleration: what the motor can reach with 10 V while ${kind === 'lift' ? 'lifting' : 'holding the arm level'}.`,
      preset: 'mechanismResponse',
      gains: [],
      test: 'setpointRun',
    }),
    card({
      id: 'setpoints',
      title: 'Setpoints',
      text: 'Run each setpoint once and adjust its value until the mechanism stops where you want it.',
      preset: 'mechanismResponse',
      gains: [],
      test: 'setpointRun',
    }),
    card({
      id: 'kI',
      title: 'Integral (kI), only if needed',
      text: `Only if ${it} settles short of the target under load: add a little kI. Most mechanisms never need it.`,
      preset: 'errorAndOutput',
      gains: ['kI'],
      test: 'setpointRun',
      optional: true,
    }),
  ];
}

const RECIPES: Record<MechanismType, Recipe> = {
  lift: {
    type: 'lift',
    summary: 'The hold probe gives kG and a starting kS; then tune kP, then kD, and set the profile from the achievable limits.',
    cards: gravityCards('lift'),
  },
  arm: {
    type: 'arm',
    summary: 'Like a lift, but gravity follows the measured angle (cosine), so Calibrate needs Mark horizontal first.',
    cards: gravityCards('arm'),
  },
  turret: {
    type: 'turret',
    summary: 'Raise kS until it barely moves, then take turns raising kP until it overshoots and kD until it stops overshooting.',
    cards: [
      card({
        id: 'kS',
        title: 'Static friction (kS)',
        text: 'Raise kS until the turret barely starts to turn, then back it off a little.',
        preset: 'mechanismResponse',
        gains: ['kS'],
        test: 'step',
      }),
      card({
        id: 'kP',
        title: 'Proportional (kP)',
        text: 'Step between two angles. Raise kP until it overshoots.',
        preset: 'mechanismResponse',
        gains: ['kP'],
        test: 'step',
      }),
      card({
        id: 'kD',
        title: 'Damping (kD)',
        text: 'Raise kD until the overshoot stops. Go back and forth between kP and kD until it is quick and steady.',
        preset: 'errorAndOutput',
        gains: ['kD'],
        test: 'step',
      }),
      card({
        id: 'setpoints',
        title: 'Setpoints',
        text: 'Run each setpoint once and adjust its angle.',
        preset: 'mechanismResponse',
        gains: [],
        test: 'setpointRun',
      }),
    ],
  },
  flywheel: {
    type: 'flywheel',
    summary: 'A ramp gives kS and kV (or find kS at a low speed and kV at a high speed); then raise kP for quick recovery after each shot.',
    cards: [
      card({
        id: 'ramp',
        title: 'Ramp (kS and kV)',
        text: 'Kinetic slowly ramps the volts and fits a line: where the wheel starts turning is kS and the slope is kV.',
        preset: 'characterization',
        gains: ['kS', 'kV'],
        test: 'ramp',
      }),
      card({
        id: 'kP',
        title: 'Proportional (kP)',
        text: 'Raise kP until the speed recovers quickly after a shot without swinging above and below the target.',
        preset: 'flywheelResponse',
        gains: ['kP'],
        test: 'step',
      }),
      card({
        id: 'setpoints',
        title: 'Speeds',
        text: 'Spin up to each named speed once and check that it holds steady.',
        preset: 'flywheelResponse',
        gains: [],
        test: 'setpointRun',
      }),
    ],
  },
  roller: {
    type: 'roller',
    summary: 'Rollers need no gains: check the direction and that nothing stalls.',
    cards: [
      card({
        id: 'checks',
        title: 'Direction and stall check',
        text: 'Kinetic nudges the roller and asks which way it turned, then runs it briefly to make sure nothing stalls.',
        preset: 'velocityAndCurrent',
        gains: [],
        test: 'checks',
      }),
    ],
  },
  servo: {
    type: 'servo',
    summary: 'Find the servo\'s safe range, then name the positions your code uses.',
    cards: [
      card({
        id: 'range',
        title: 'Range',
        text: 'Jog the servo to each end of its safe travel and mark min and max. Commands outside them are clamped.',
        preset: null,
        gains: [],
        test: 'servoRange',
      }),
      card({
        id: 'positions',
        title: 'Named positions',
        text: 'Move to each position you need and save it with a name, for example OPEN or CLOSED.',
        preset: null,
        gains: [],
        test: null,
      }),
    ],
  },
};

export function recipeFor(type: MechanismType): Recipe {
  return RECIPES[type];
}

// ------------------------------------------------------------------------------------------------ gains

/** The gain's name as the team's library spells it: an arm's kG is kCos in FTCLib and SolversLib. */
export function gainLabel(gain: GainKey, type: MechanismType): string {
  return gain === 'kG' && type === 'arm' ? 'kG (kCos)' : gain;
}

/**
 * Units of a volt gain for a mechanism unit (§3.1).  A flywheel or roller (`type`) controls speed, not position, so its
 * kP acts on a speed error, kD on an acceleration, and kI on a position (as the generated code labels them).
 */
export function gainUnits(gain: GainKey, units: MechanismUnits, type?: MechanismType): string {
  const velocity = type === 'flywheel' || type === 'roller';
  switch (gain) {
    case 'kS':
    case 'kG':
      return 'V';
    case 'kV':
      return `V/(${units}/s)`;
    case 'kD':
      return velocity ? `V/(${units}/s²)` : `V/(${units}/s)`;
    case 'kA':
      return `V/(${units}/s²)`;
    case 'kP':
      return velocity ? `V/(${units}/s)` : `V/${units}`;
    case 'kI':
      return velocity ? `V/${units}` : `V/(${units}·s)`;
  }
}

/** The "power at 12 V" view of a volt gain. */
export const powerAt12V = (volts: number): number => volts / 12;

export interface FeedforwardForm {
  label: string;
  formula: string;
  note: string;
}

const FORM_NOTE = 'All terms are volts. kS and kG are constants; kV multiplies the reference velocity, not the target ' +
  'position (FTCLib\'s kF multiplies the setpoint instead, so its values do not carry over).';

/** Which feedforward form a gain set uses, because student guides mix them. */
export function feedforwardForm(gravity: GravityKind): FeedforwardForm {
  if (gravity === 'STATIC') {
    return { label: 'Elevator feedforward', formula: 'kG + kS·sign(v) + kV·v + kA·a', note: FORM_NOTE };
  }
  if (gravity === 'COSINE') {
    return {
      label: 'Arm feedforward',
      formula: 'kG·cos θ + kS·sign(v) + kV·v + kA·a',
      note: `θ is the angle from horizontal. FTCLib and SolversLib call kG kCos. ${FORM_NOTE}`,
    };
  }
  return { label: 'Simple feedforward', formula: 'kS·sign(v) + kV·v + kA·a', note: FORM_NOTE };
}

/** The profile card's suggestion text, or why there is none yet. */
export function profileSuggestionText(m: AnyKineticMechanism): string {
  const s = suggestProfile(m);
  if (!s) return 'Measure kS, kV, and kG first; the suggestion comes from what the motor can reach at 10 V.';
  const v = `max velocity ${s.maxVelocity} ${m.units}/s`;
  return s.maxAcceleration == null
    ? `Suggested ${v}. kA is 0, so pick a max acceleration and watch the graph for lag.`
    : `Suggested ${v} and max acceleration ${s.maxAcceleration} ${m.units}/s².`;
}

// ------------------------------------------------------------------------------------------------ hold probe

export interface ProbeValue {
  gain: 'kG' | 'kS';
  label: string;
  volts: number;
  powerAt12V: number;
}

export interface ProbeVerdict {
  level: 'ok' | 'warning';
  text: string;
  fix?: string;
}

export interface HoldProbePresentation {
  values: ProbeValue[];
  verdicts: ProbeVerdict[];
  note: string;
}

const v2 = (x: number): string => Number(x.toFixed(2)).toString();

/** How the Tune step shows the robot's HOLD PROBE result: the two values, plain-language verdicts, and the note. */
export function presentHoldProbe(r: HoldProbeResult, type: MechanismType): HoldProbePresentation {
  const it = type === 'arm' ? 'arm' : 'lift';
  const values: ProbeValue[] = [
    { gain: 'kG', label: gainLabel('kG', type), volts: r.kG, powerAt12V: powerAt12V(r.kG) },
    { gain: 'kS', label: 'kS', volts: r.kS, powerAt12V: powerAt12V(r.kS) },
  ];
  const verdicts: ProbeVerdict[] = [];
  if (r.neverFalls) {
    verdicts.push({
      level: 'warning',
      text: `The ${it} never drifted down, even with the volts lowered, so kG and kS are rough.`,
      fix: `Friction, a spring, or surgical tubing is holding it up. Check that the ${it} moves freely by hand, then run the probe again.`,
    });
  }
  if (r.springOrTubing) {
    const lo = r.checks?.find((c) => c.atFraction <= 0.5);
    const hi = r.checks?.find((c) => c.atFraction > 0.5);
    const detail = lo && hi
      ? ` (${v2(lo.kG)} V at ${Math.round(lo.atFraction * 100)}% of travel, ${v2(hi.kG)} V at ${Math.round(hi.atFraction * 100)}%)`
      : '';
    verdicts.push({
      level: 'warning',
      text: `The hold volts change along the travel${detail}: a spring or surgical tubing is probably pulling on the ${it}.`,
      fix: 'One kG fits only part of the travel. Tune at the height you score from, or remove the spring and probe again.',
    });
  }
  if (!verdicts.length) {
    verdicts.push({ level: 'ok', text: `Hold probe found ${gainLabel('kG', type)} = ${v2(r.kG)} V and kS = ${v2(r.kS)} V.` });
  }
  return { values, verdicts, note: STARTING_POINT_NOTE };
}

/** Gains with the probe's kG and kS copied in (the other gains unchanged). */
export function applyHoldProbe(g: MechGains, r: HoldProbeResult): MechGains {
  return { ...g, kG: r.kG, kS: r.kS, source: 'holdProbe' };
}
