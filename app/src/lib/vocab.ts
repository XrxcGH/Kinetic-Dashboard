// The program vocabulary (FRC plan prerequisite P24; FRC-SPEC §3.1): the words that name the program, its robot
// controller, and its OpModes, so code both programs run says "FTC" and "Control Hub" to an FTC team and its own words
// to an FRC team.  Shared UI text writes vocab('controller'), never "Control Hub"; the copy lint's program-noun rule
// flags a hard-coded one (scripts/copy-lint/program-nouns.json lists the strings not routed yet).
//
// The table is keyed by the program and platform pair, because an FTC team on SystemCore still says "OpMode" and
// "Driver Station" while its controller is not a Control Hub.  Today only the FTC pair has a table: FRC plan S13 adds
// the FRC words and S146 the FTC on SystemCore ones.  Until a pair has its own table it reads the FTC one.
//
// The active pair is set once the program store loads (FRC plan S2) and again on a switch (S3 re-renders the app).
// Pure: no React, no settings read here.

/** Same values as ProgramId and PlatformId (FRC plan P9, app/shared/program/types.ts in the S1a-1 lane). */
export type VocabProgram = 'ftc' | 'frc';
export type VocabPlatform = 'ftc-rc' | 'roborio' | 'systemcore';

/** The words the vocabulary names. */
export const VOCAB_KEYS = ['program', 'opMode', 'opModes', 'controller', 'controllers', 'driverDevice'] as const;
export type VocabKey = (typeof VOCAB_KEYS)[number];

/** FTC with a Control Hub (or a phone robot controller) and the FTC SDK: the words Kinetic 1.x shows. */
const FTC_RC: Readonly<Record<VocabKey, string>> = Object.freeze({
  program: 'FTC',
  opMode: 'OpMode',
  opModes: 'OpModes',
  controller: 'Control Hub',
  controllers: 'Control Hubs',
  driverDevice: 'Driver Hub',
});

const TABLES: Partial<Record<`${VocabProgram}/${VocabPlatform}`, Readonly<Record<VocabKey, string>>>> = {
  'ftc/ftc-rc': FTC_RC,
};

/** The whole vocabulary of a program and platform pair (the FTC table until the pair has its own). */
export function vocabulary(program: VocabProgram, platform: VocabPlatform): Readonly<Record<VocabKey, string>> {
  return TABLES[`${program}/${platform}`] ?? FTC_RC;
}

/** Whether a pair has a table of its own yet (false: vocabulary() answers with the FTC words). */
export function hasVocabulary(program: VocabProgram, platform: VocabPlatform): boolean {
  return TABLES[`${program}/${platform}`] !== undefined;
}

let active: Readonly<Record<VocabKey, string>> = FTC_RC;

/** Sets the pair vocab() reads (the program store calls it on load and on a switch). */
export function setVocabularyPair(program: VocabProgram, platform: VocabPlatform): void {
  active = vocabulary(program, platform);
}

/** One word of the active vocabulary: vocab('controller') is "Control Hub" for FTC. */
export function vocab(key: VocabKey): string {
  return active[key];
}
