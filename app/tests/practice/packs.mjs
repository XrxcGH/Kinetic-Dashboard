// Inline season packs for the 7b S1 and S4 node tests (synthetic test data; never shipped). Numbers follow
// PRACTICE-MATCH-SPEC §4.2 and §4.3; headlines are Kinetic's own short words, never manual text. The shipped BIOBUZZ
// pack and the DECODE and Ultimate Goal fixture files arrive in 7b S2; these stay as small, hand-checkable copies.
// Values marked "schema test, not game truth" are stated test values where the research is uncertain.
// Every function returns a fresh object, so a test may mutate its copy.

export function biobuzzPack() {
  return {
    format: 'kinetic.season/1',
    id: 'ftc-2026-biobuzz',
    name: 'BIOBUZZ',
    years: '2026-27',
    program: 'FTC',
    activeFrom: '2026-09-01',
    activeTo: '2027-08-31',
    seasonIds: { ftcEventsApi: 2026, ftcScout: 2026, eventPortal: 2027 },
    source: {
      document: 'Competition Manual',
      version: 'TU11',
      url: 'https://ftc-resources.firstinspires.org/ftc/game/manual',
      checkedOn: '2026-12-02',
      teamUpdatesThrough: 'TU11',
      qaUrl: 'https://game-qa.firstinspires.org/boards/2027/FTC/QA',
    },
    changelog: [{ version: 'TU11', date: '2026-12-02', note: 'Test copy for the scoring engine.' }],
    fieldPreset: 'biobuzz-2026',
    tagLayout: 'biobuzz',
    alliances: ['red', 'blue'],
    robotsPerAlliance: 2,
    periods: [
      { id: 'auto', label: 'AUTO', seconds: 30, driverControl: false, note: 'Section 10.1' },
      { id: 'transition', label: 'Transition', seconds: 8, driverControl: false, scoring: 'penalized' },
      { id: 'teleop', label: 'TELEOP', seconds: 120, driverControl: true },
    ],
    cues: [
      { id: 'flowerUnlock', label: 'FLOWER ownership unlocked', phase: 'teleop', remainingS: 60, tone: 'chime', style: 'info' },
      { id: 'final20', label: 'Final 20 seconds', phase: 'teleop', remainingS: 20, tone: 'whistle', style: 'endgame' },
    ],
    elements: [
      { id: 'pollen', label: 'POLLEN', count: 40, diameterIn: 2.8, colorName: 'yellow' },
      { id: 'nectar', label: 'NECTAR', perAlliance: 8, diameterIn: 3.6, colorName: 'alliance color', owned: true },
    ],
    staging: {
      preload: { element: 'pollen', count: 4, rule: 'G304' },
      startInZones: [
        { zone: 'garden.red', element: 'pollen', count: 4 },
        { zone: 'garden.blue', element: 'pollen', count: 4 },
      ],
      reserve: {
        element: 'nectar',
        staged: 5,
        perAchievement: { id: 'hiveTip', ownOnly: true },
        allAt: { remainingS: 60 },
        rule: 'G426',
        derived: true,
      },
    },
    params: [
      { id: 'firstTipLaunches', label: 'POLLEN for the first tip', unit: 'pieces', default: null, kind: 'measured', element: 'pollen' },
      { id: 'tipThreshold', label: 'POLLEN per tip after the first', unit: 'pieces', default: null, kind: 'measured', element: 'pollen' },
    ],
    achievements: [
      { id: 'leave', label: 'LEAVE', rule: '10.5.4', input: 'toggle', points: { auto: 3 }, assess: 'endOfAuto' },
      { id: 'park', label: 'PARK', rule: '10.5.4', input: 'toggle', points: { auto: 5, teleop: 5 }, assess: ['endOfAuto', 'endOfMatch'] },
      { id: 'hiveTip', label: 'HIVE TIP', rule: '10.5.1', input: 'counter', points: { auto: 20, teleop: 20 }, assess: 'live', autoCutoff: 'teleopStart' },
      { id: 'cellLeftover', label: 'CELL leftovers', input: 'counter', points: { teleop: 2 }, assess: 'atRest', sides: 'both' },
      {
        id: 'flower',
        label: 'FLOWER',
        rule: '10.5.2',
        input: 'stack',
        stack: {
          count: 4,
          names: ['Red ALLIANCE', 'Blue ALLIANCE', 'Audience', 'Scoring'],
          elements: ['pollen', 'nectar'],
          perElementIfOwned: 2,
          owner: { by: 'topmost', element: 'nectar' },
          bottomBonus: { element: 'nectar', points: 5, reading: true },
        },
        assess: ['live', 'atRest'],
        unlock: { phase: 'teleop', remainingS: 60 },
      },
      { id: 'garden', label: 'GARDEN', input: 'counter', points: { teleop: 1 }, assess: 'atRest', sides: 'both' },
    ],
    rankingPoints: [
      { id: 'swarm', label: 'SWARM', rp: 1, metric: 'points:leave+park', threshold: { default: 16, regional: 16, championship: null } },
      { id: 'pollinator1', label: 'POLLINATOR 1', rp: 1, metric: 'count:hiveTip', threshold: { default: 4, regional: 4, championship: null } },
      { id: 'pollinator2', label: 'POLLINATOR 2', rp: 1, metric: 'count:hiveTip', threshold: { default: 7, regional: 7, championship: null } },
      { id: 'win', label: 'WIN', rp: 3 },
      { id: 'tie', label: 'TIE', rp: 1 },
    ],
    tiebreakers: ['rankingScore', 'avg:points:noFouls', 'avg:count:hiveTip', 'avg:points:auto', 'random'],
    fouls: { minor: 5, major: 20, creditTo: 'opponent' },
    rules: [
      { id: 'G402', headline: "Crossing to the opponent's side in AUTO risks disrupting their AUTO", penalty: 'MAJOR per match', check: { kind: 'autoSide', red: ['A', 'B', 'C'], blue: ['D', 'E', 'F'] } },
      { id: 'G403', headline: 'No powered motion in the transition or after TELEOP', penalty: 'warning', refs: ['G404'], check: { kind: 'timeGate', during: ['transition'] } },
      { id: 'G407', headline: 'Control at most 4 pieces', penalty: 'warning', refs: ['QA34', 'QA40'], check: { kind: 'possession', max: 4, elements: ['pollen', 'nectar'] } },
      { id: 'G408', headline: 'Never control opponent NECTAR', penalty: 'warning', check: { kind: 'forbidControl', element: 'nectar', owner: 'opponent' } },
      { id: 'G410', headline: 'NECTAR into FLOWERS only in the last 60 s', penalty: 'MAJOR per NECTAR', check: { kind: 'timeGate', action: 'nectarIntoFlower', notBefore: { remainingS: 60 } } },
      { id: 'G426', headline: 'Human player NECTAR timing, entry method, and removal', penalty: 'MINOR per NECTAR' },
      { id: 'R102', headline: 'Start inside 18 x 18 x 18 in', penalty: 'inspection', check: { kind: 'startBox', in: [18, 18, 18] } },
      {
        id: 'R105',
        headline: 'After start: 18 x 24 in footprint, 29 in tall',
        penalty: 'inspection',
        check: { kind: 'expansionBox', in: [18, 24, 29], verticalFrom: 'field', relativeTo: 'robot', softwareLimitsCount: false },
      },
      { id: 'G304', headline: 'Start on your half, touching the wall, with 4 POLLEN', penalty: 'warning', check: [{ kind: 'startPose' }, { kind: 'preload' }] },
      { id: 'R503', headline: 'At most 8 motors, 8 servos, and 1 extra hub', penalty: 'inspection', check: { kind: 'actuators', motors: 8, servos: 8, expansionHubs: 1 } },
      { id: 'R704', headline: 'Telemetry rules', penalty: 'inspection', role: 'telemetry' },
      { id: 'R904', headline: 'Wireless rules', penalty: 'inspection', role: 'wireless' },
    ],
    results: [
      { id: 'intoCell', label: 'Into CELL', symbol: '✓', tone: 'ok', hit: true, feeds: 'hiveTip' },
      { id: 'bouncedOut', label: 'Bounced out', symbol: '↺', tone: 'warn', hit: false },
      { id: 'missedHive', label: 'Missed HIVE', symbol: '✕', tone: 'err', hit: false },
      { id: 'wrongCell', label: 'Wrong CELL', symbol: '⚠', tone: 'warn', hit: false },
    ],
    launch: { rules: [] },
    valueModels: [
      { id: 'cellLaunch', label: 'Launch into the up CELL', perPiece: [{ achievement: 'hiveTip', factor: { per: 'tipThreshold' } }] },
      { id: 'flowerPlace', label: 'Place in an owned FLOWER', perPiece: [{ achievement: 'flower', factor: 1 }] },
      { id: 'gardenPlace', label: 'Place in the GARDEN', perPiece: [{ achievement: 'garden', factor: 1 }] },
    ],
    importMap: {
      ftcScout: {
        autoLeavePoints: 'points:leave@auto',
        autoParkPoints: 'points:park@auto',
        autoHivePoints: 'points:hiveTip@auto',
        dcHivePoints: 'points:hiveTip+cellLeftover@teleop',
        dcFlowerPoints: 'points:flower@teleop',
        dcGardenPoints: 'points:garden@teleop',
        dcParkPoints: 'points:park@teleop',
        tips: 'count:hiveTip',
        autoPoints: 'points:auto',
        dcPoints: 'points:teleop',
        totalPointsNp: 'points:noFouls',
      },
      ftcEventsApi: { autoHiveTips: 'count:hiveTip@auto', teleopHiveTips: 'count:hiveTip@teleop' },
    },
    matchSetup: [],
  };
}

export function decodePack() {
  return {
    format: 'kinetic.season/1',
    id: 'ftc-2025-decode',
    name: 'DECODE',
    years: '2025-26',
    program: 'FTC',
    activeFrom: '2025-09-01',
    activeTo: '2026-08-31',
    source: { document: 'Competition Manual', version: 'test', url: 'https://ftc-resources.firstinspires.org/ftc/archive/2026/game/manual', checkedOn: '2026-12-02' },
    alliances: ['red', 'blue'],
    robotsPerAlliance: 2,
    periods: [
      { id: 'auto', label: 'AUTO', seconds: 30, driverControl: false },
      { id: 'transition', label: 'Transition', seconds: 8, driverControl: false, scoring: 'penalized' },
      { id: 'teleop', label: 'TELEOP', seconds: 120, driverControl: true },
    ],
    cues: [{ id: 'final20', label: 'Final 20 seconds', phase: 'teleop', remainingS: 20, style: 'endgame' }],
    elements: [
      { id: 'purple', label: 'Purple ARTIFACT', colorName: 'purple' },
      { id: 'green', label: 'Green ARTIFACT', colorName: 'green' },
    ],
    staging: { preload: { element: 'purple', count: 3 }, startInZones: [] },
    achievements: [
      { id: 'leave', label: 'LEAVE', input: 'toggle', points: { auto: 3 }, assess: 'endOfAuto' },
      { id: 'classified', label: 'CLASSIFIED', input: 'counter', points: { auto: 3, teleop: 3 }, assess: 'live' },
      { id: 'overflow', label: 'OVERFLOW', input: 'counter', points: { auto: 1, teleop: 1 }, assess: 'live' },
      { id: 'depot', label: 'DEPOT', input: 'counter', points: { teleop: 1 }, assess: 'atRest' },
      { id: 'pattern', label: 'PATTERN', input: 'pattern', pattern: { slots: 9, setup: 'motif', perMatch: { auto: 2, teleop: 2 } }, assess: ['endOfAuto', 'endOfMatch'] },
      {
        id: 'base',
        label: 'BASE',
        input: 'levels',
        levels: [
          { id: 'partial', label: 'Partly in BASE', points: 5 },
          { id: 'full', label: 'Fully in BASE', points: 10 },
        ],
        allianceBonus: { when: { allRobots: 'full' }, points: 10 },
        assess: 'endOfMatch',
      },
    ],
    rankingPoints: [
      { id: 'movement', label: 'MOVEMENT', rp: 1, metric: 'points:leave+base', threshold: { default: 16, regional: 21, championship: 21 } },
      { id: 'goal', label: 'GOAL', rp: 1, metric: 'count:classified+overflow', threshold: { default: 36, regional: 42, championship: 67 } },
      { id: 'patternRp', label: 'PATTERN', rp: 1, metric: 'points:pattern', threshold: { default: 18, regional: 22, championship: 22 } },
      { id: 'win', label: 'WIN', rp: 3 },
      { id: 'tie', label: 'TIE', rp: 1 },
    ],
    tiebreakers: ['rankingScore', 'avg:points:noFouls', 'avg:points:base', 'random'],
    fouls: { minor: 5, major: 15, creditTo: 'opponent' },
    rules: [
      { id: 'G408', headline: 'Control at most 3 pieces', penalty: 'warning', check: { kind: 'possession', max: 3, elements: ['purple', 'green'] } },
      { id: 'R503', headline: 'At most 8 motors and 10 servos', penalty: 'inspection', check: { kind: 'actuators', motors: 8, servos: 10 } },
    ],
    results: [],
    // Schema test, not game truth: containment and whether an illegal launch scores are uncertain (Appendix A).
    launch: {
      rules: [
        { achievements: ['classified', 'overflow'], areas: ['launch.near', 'launch.far'], containment: 'partial', illegal: { scores: false, foul: 'major', unit: 'piece', rule: 'G416' } },
      ],
    },
    valueModels: [],
    matchSetup: [
      {
        id: 'motif',
        label: 'MOTIF',
        choices: [
          { id: 'GPP', label: 'Green, purple, purple', pattern: ['green', 'purple', 'purple'] },
          { id: 'PGP', label: 'Purple, green, purple', pattern: ['purple', 'green', 'purple'] },
          { id: 'PPG', label: 'Purple, purple, green', pattern: ['purple', 'purple', 'green'] },
        ],
      },
    ],
  };
}

export function ultimateGoalPack() {
  return {
    format: 'kinetic.season/1',
    id: 'ftc-2020-ultimategoal',
    name: 'ULTIMATE GOAL',
    years: '2020-21',
    program: 'FTC',
    source: { document: 'Game Manual Part 2', version: 'Rev 1.4', url: 'https://example.invalid/ultimate-goal-manual', checkedOn: '2026-12-02' },
    alliances: ['red', 'blue'],
    robotsPerAlliance: 2,
    periods: [
      { id: 'auto', label: 'Autonomous', seconds: 30, driverControl: false },
      { id: 'transition', label: 'Transition', seconds: 8, driverControl: false, scoring: 'penalized' },
      { id: 'teleop', label: 'Driver-Controlled', seconds: 120, driverControl: true },
    ],
    cues: [{ id: 'endGame', label: 'End Game', phase: 'teleop', remainingS: 30, style: 'endgame' }],
    elements: [
      { id: 'ring', label: 'Ring', count: 20, colorName: 'orange' },
      { id: 'wobble', label: 'Wobble Goal', colorName: 'alliance color', owned: true },
    ],
    staging: { preload: { element: 'ring', count: 3 }, startInZones: [] },
    achievements: [
      { id: 'wobbleDelivered', label: 'Wobble Goal delivered', input: 'counter', points: { auto: 15 }, assess: 'endOfAuto' },
      { id: 'navigate', label: 'Parked on the Launch Line', input: 'toggle', points: { auto: 5 }, assess: 'endOfAuto' },
      { id: 'low', label: 'Low Goal', input: 'counter', points: { auto: 3, teleop: 2 }, assess: 'live' },
      { id: 'mid', label: 'Mid Goal', input: 'counter', points: { auto: 6, teleop: 4 }, assess: 'live' },
      { id: 'high', label: 'High Goal', input: 'counter', points: { auto: 12, teleop: 6 }, assess: 'live' },
      { id: 'powerShot', label: 'Power Shot', input: 'counter', points: { auto: 15, teleop: 15 }, assess: 'atRest' },
      {
        id: 'wobbleEnd',
        label: 'Wobble Goal at the end',
        input: 'levels',
        levels: [
          { id: 'startLine', label: 'In the Start Line', points: 5 },
          { id: 'dropZone', label: 'In the Drop Zone', points: 20 },
        ],
        assess: 'endOfMatch',
      },
      { id: 'ringsOnWobble', label: 'Rings on a Wobble Goal', input: 'counter', points: { teleop: 5 }, assess: 'endOfMatch' },
    ],
    rankingPoints: [
      { id: 'win', label: 'Win', rp: 2 },
      { id: 'tie', label: 'Tie', rp: 1 },
    ],
    tiebreakers: ['rankingScore', 'avg:points:auto', 'random'],
    fouls: { minor: 10, major: 30, creditTo: 'opponent' },
    rules: [{ id: 'GS6', headline: 'Control at most 3 rings', penalty: 'minor', check: { kind: 'possession', max: 3, elements: ['ring'] } }],
    results: [
      { id: 'high', label: 'High Goal', symbol: '✓', tone: 'ok', hit: true, achievement: 'high' },
      { id: 'mid', label: 'Mid Goal', symbol: '✓', tone: 'ok', hit: true, achievement: 'mid' },
      { id: 'low', label: 'Low Goal', symbol: '✓', tone: 'ok', hit: true, achievement: 'low' },
      { id: 'miss', label: 'Miss', symbol: '✕', tone: 'err', hit: false },
    ],
    launch: {
      rules: [
        { achievements: ['mid', 'high'], areas: ['launch'], containment: 'full', illegal: { scores: true, foul: 'major', unit: 'piece', rule: 'GS12' } },
        { achievements: ['powerShot'], areas: ['launch'], containment: 'full', illegal: { scores: true, foul: 'major', unit: 'piece', rule: 'GS13' } },
      ],
    },
    valueModels: [{ id: 'highGoal', label: 'High Goal ring', perPiece: [{ achievement: 'high', factor: 1 }] }],
    matchSetup: [],
  };
}
