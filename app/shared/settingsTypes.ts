// The type of each known app setting (settings.json).  A hand edit or another program can leave a value of the wrong
// type there, and code that reads a setting relies on its type.  Settings whose readers check everything themselves
// (such as those read as unknown with useAppSetting) are not listed.

type Kind = 'text' | 'number' | 'switch' | 'texts' | 'object' | 'textMap' | 'textsMap';

const KINDS: Readonly<Record<string, Kind>> = {
  projectDir: 'text',
  recentProjects: 'texts',
  recentHosts: 'texts',
  autoBuilderFolders: 'texts',
  robotDownloadDir: 'text',
  buildJdk: 'text',
  codeShipTab: 'text',
  codeProjectTab: 'text',
  deployTarget: 'text',
  deployWifiAddress: 'text',
  restartAfterInstall: 'switch',
  gitReturnBranch: 'textMap',
  editorSide: 'text',
  editorSideOpen: 'switch',
  editorSideWidth: 'number',
  editorExpanded: 'textsMap',
  editorShowHidden: 'switch',
  editorWrap: 'switch',
  editorAutoSave: 'switch',
  editorFontSize: 'number',
  editorOutputOpen: 'switch',
  theme: 'text',
  uiScale: 'number',
  accentColor: 'text',
  cornerRadius: 'number',
  titleBarStyle: 'text',
  rememberWindow: 'switch',
  windowBounds: 'object',
  fitBesideDs: 'switch',
  gridSize: 'number',
  showGrid: 'switch',
  fitToWindow: 'switch',
  layoutLocked: 'switch',
  defaultUpdatePeriodMs: 'number',
  defaultGraphPeriodMs: 'number',
  testingPatterns: 'textsMap',
  controlsLastOpMode: 'textMap',
  teamIdentity: 'object',
  fieldDefaults: 'object',
  competitionMode: 'switch',
  autoStopAuto: 'switch',
  'diag.motorWarnAmps': 'number',
  'diag.testerLimitAmps': 'number',
  'diag.autoHubSampling': 'switch',
  updateAutoDownload: 'switch',
  updateBeta: 'switch',
  updateLastChecked: 'number',
  updateDownloaded: 'object',
  lastRunVersion: 'text',
};

const isText = (v: unknown) => typeof v === 'string';
const isTexts = (v: unknown) => Array.isArray(v) && v.every(isText);
const isObject = (v: unknown): v is object => !!v && typeof v === 'object' && !Array.isArray(v);

const CHECKS: Record<Kind, (v: unknown) => boolean> = {
  text: isText,
  number: (v) => typeof v === 'number' && Number.isFinite(v),
  switch: (v) => typeof v === 'boolean',
  texts: isTexts,
  object: isObject,
  textMap: (v) => isObject(v) && Object.values(v).every(isText),
  textsMap: (v) => isObject(v) && Object.values(v).every(isTexts),
};

/** The settings without the known ones of a wrong type (`wrong`: their names).  A null counts as not set, not as wrong. */
export function checkSettingTypes(values: Record<string, unknown>): { values: Record<string, unknown>; wrong: string[] } {
  const out: Record<string, unknown> = {};
  const wrong: string[] = [];
  for (const [key, v] of Object.entries(values)) {
    const kind = Object.hasOwn(KINDS, key) ? KINDS[key] : undefined;
    if (!kind || CHECKS[kind](v)) out[key] = v;
    else if (v !== null) wrong.push(key);
  }
  return { values: out, wrong };
}
