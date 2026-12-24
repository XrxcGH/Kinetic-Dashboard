// Unit tests for pages/vision/visionSources.ts, the Vision page's relevance rule (VISION-TOOLS-SPEC §4.5; item 7c plan
// S13, correction C5): any topic with a VISION_ROLES role (or a name older robot code publishes for one), or any robot
// camera, lists the page; no camera and no such topic does not.  Plus text checks of pages/index.ts: the Vision entry
// right after Shooter & Vision, and useNavPages' per-id relevance map that keeps the Shooter & Vision page's own rule.
// The store and the Camera widget (TSX) are stubbed by a resolve hook, so only the pure functions run here.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts modules directly with type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';

const VISION_TOPICS_URL = new URL('../../src/widgets/special/visionTopics.ts', import.meta.url).href;
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code);
const STORE = stub('export const useRobot = () => undefined; export const robotRequestsBlocked = () => false;');
const CAMERA = stub(`export { isLimelightName as isLimelightCamera } from '${VISION_TOPICS_URL}'; export const useRobotCameras = () => [];`);
const hook = [
  `const STORE = ${JSON.stringify(STORE)};`,
  `const CAMERA = ${JSON.stringify(CAMERA)};`,
  'export async function resolve(spec, ctx, next) {',
  "  if (/[/]robot[/]store$/.test(spec)) return { url: STORE, shortCircuit: true };",
  "  if (/[/]widgets[/]special[/]CameraWidget$/.test(spec)) return { url: CAMERA, shortCircuit: true };",
  '  try { return await next(spec, ctx); } catch (e) {',
  "    if (/^[.][.]?[/]/.test(spec) && !/[.][a-z]+$/.test(spec)) return next(spec + '.ts', ctx);",
  '    throw e;',
  '  }',
  '}',
].join('\n');
register('data:text/javascript,' + encodeURIComponent(hook));

const { hasVisionRoleTopic, hasLimelight, hasDetectionTopics, visionNow, visionPageRelevant, visionRelevance } = await import('../../src/pages/vision/visionSources.ts');
const { VISION_ROLES } = await import('../../src/robot/roles.ts');

const topic = (meta) => ({ type: 'number', ...(meta ? { meta } : {}) });

test('a topic with any VISION_ROLES role lists the page, with or without a camera group', () => {
  for (const role of VISION_ROLES) {
    assert.equal(visionPageRelevant({ 'FrontCam/x': topic({ role, group: 'FrontCam' }) }, []), true, role);
    assert.equal(hasVisionRoleTopic({ 'Aim/x': topic({ role }) }), true, `${role} without a group`);
  }
});

test('the names older robot code publishes for vision roles (Limelight/tx) list the page', () => {
  assert.equal(hasVisionRoleTopic({ 'Limelight/tx': topic() }), true);
  assert.equal(hasVisionRoleTopic({ 'Limelight/valid': topic() }), true);
});

test('a robot camera lists the page, even with no vision topics', () => {
  assert.equal(visionPageRelevant({}, [{ name: 'Webcam 1' }]), true);
  assert.equal(visionPageRelevant({ 'Drive/x': topic() }, [{ name: 'Limelight' }]), true);
});

test('no camera and no vision topic: not listed', () => {
  assert.equal(visionPageRelevant({}, []), false);
  const topics = {
    'Drive/x': topic({ role: 'poseX' }),
    'Lift/Position': topic({ role: 'measured', group: 'Lift' }),
    'Shooter/VelocityTps': topic({ role: 'measured', group: 'Shooter' }),
    'Camera/Settings': topic(), // a name alone is not a role
  };
  assert.equal(visionPageRelevant(topics, []), false);
  assert.equal(hasVisionRoleTopic(topics), false);
});

test('while the robot is off, the last robot on this laptop decides; with neither, the page is not listed', () => {
  assert.equal(visionRelevance(true, false), true);
  assert.equal(visionRelevance(false, true), false, 'a live robot wins over the remembered one');
  assert.equal(visionRelevance(null, true), true);
  assert.equal(visionRelevance(null, false), false);
  assert.equal(visionRelevance(null, null), true, 'unknown: listed, so the entry never appears late');
  assert.equal(visionNow(false, true, 1, true), null, 'not connected');
  assert.equal(visionNow(true, false, 0, false), null, 'the camera list has not answered yet');
  assert.equal(visionNow(true, false, 0, true), false);
  assert.equal(visionNow(true, true, 0, false), true);
  assert.equal(visionNow(true, false, 1, false), true);
});

test('hasLimelight: a Limelight camera, Limelight/ topics, or a Limelight 3A in the configuration', () => {
  assert.equal(hasLimelight({}, [{ name: 'Limelight' }]), true);
  assert.equal(hasLimelight({ 'Limelight/tx': topic() }, []), true);
  assert.equal(hasLimelight({}, [], [{ type: 'Limelight' }]), true);
  assert.equal(hasLimelight({}, [], [{ type: 'Other', className: 'com.qualcomm.hardware.limelightvision.Limelight3A' }]), true);
  assert.equal(hasLimelight({ 'FrontCam/tx': topic({ role: 'tx', group: 'FrontCam' }) }, [{ name: 'Webcam 1' }]), false);
});

test('hasDetectionTopics: any "<name>/det/id" topic (the Detections card rule), not other det/ or box/ names', () => {
  assert.equal(hasDetectionTopics({ 'Limelight/det/id': topic({ group: 'Limelight/detections' }) }), true);
  assert.equal(hasDetectionTopics({ 'Front Cam/det/id': topic() }), true);
  assert.equal(hasDetectionTopics({ 'Limelight/det/x': topic(), 'Blobs/box/cx': topic() }), false, 'det/id decides');
  assert.equal(hasDetectionTopics({ 'det/id': topic() }), false, 'a name is needed before det/');
  assert.equal(hasDetectionTopics({}), false);
});

test('VisionSources keeps its fields and rules and adds cameras and detections (the S17 cards read them)', () => {
  const src = read('pages/vision/visionSources.ts');
  const iface = src.slice(src.indexOf('export interface VisionSources'), src.indexOf('}', src.indexOf('export interface VisionSources')));
  for (const f of ['relevant', 'limelight', 'live', 'blocked', 'cameras', 'detections']) assert.match(iface, new RegExp(`\\n\\s*${f}: boolean;`), f);
  assert.match(src, /const limelight = live && \(llTopics \|\| hasLimelight\(\{\}, cameras\)\);/, 'the Limelight rule is unchanged');
  assert.match(src, /relevant: visionRelevance\(now, remembered\)/, 'the relevance rule is unchanged');
  assert.match(src, /const hasCameras = now === true;/, 'cameras: live with a camera or a vision-role topic');
  assert.match(src, /const detections = live && detTopics;/, 'detections: live with det\/id topics');
  const page = read('pages/VisionPage.tsx');
  const order = ['limelight', 'megatag', 'cameras', 'health', 'detections'].map((id) => page.indexOf(`{ id: '${id}'`));
  assert.ok(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1])), 'card order: limelight, megatag, cameras, health, detections (Cameras and Health share a row)');
  assert.match(page, /\{ id: 'cameras', show: \(s\) => s\.cameras, Component: StreamCard \}/);
  assert.match(page, /\{ id: 'detections', show: \(s\) => s\.detections, Component: DetectionsCard, wide: true, keeps: hasDetectionTopics \}/);
  assert.match(page, /\{ id: 'health', show: \(s\) => s\.cameras, Component: HealthCard, keeps: /);
  // live, the Cameras card's rule is the relevance itself, so the empty page only says "not connected" or "no vision"
  assert.ok(!page.includes('No vision card applies yet'), 'no empty state for a relevant robot (it always has the Cameras card)');
  assert.ok(page.includes('No camera or vision on this robot'));
});

test('the Link and power Vision row opens the Health card, which reads the focus param', () => {
  const link = read('widgets/special/LinkPowerWidget.tsx');
  assert.match(link, /navigate\('vision', \{ focus: 'health' \}\)/);
  assert.ok(link.includes('Open vision health'));
  const health = read('pages/vision/HealthCard.tsx');
  assert.match(health, /params\.focus !== 'health'/);
  assert.match(health, /scrollIntoView\(/);
  assert.match(health, /\.focus\(\{ preventScroll: true \}\)/);
});

// ------------------------------------------------------------------------------------------------ pages/index.ts

const SRC = new URL('../../src/', import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, SRC), 'utf8');

/** The page entries in order, parsed the way the UI audit's readPages() does. */
function pageEntries() {
  const src = read('pages/index.ts');
  const start = src.indexOf('export const pages');
  const body = src.slice(start, src.indexOf('];', start));
  const re = /\bid:\s*'([^']+)',\s*label:\s*'([^']+)'/g;
  const hits = [];
  let m;
  while ((m = re.exec(body))) hits.push({ id: m[1], label: m[2], at: m.index });
  return hits.map((h, i) => {
    const chunk = body.slice(h.at, i + 1 < hits.length ? hits[i + 1].at : body.length);
    return { ...h, chunk, section: /section:\s*'([^']+)'/.exec(chunk)?.[1], optional: /optional:\s*true/.test(chunk) };
  });
}

test('pages/index.ts lists Vision right after Shooter & Vision: Tune, optional, with its hint', () => {
  const pages = pageEntries();
  const at = pages.findIndex((p) => p.id === 'shooter');
  assert.ok(at >= 0);
  const v = pages[at + 1];
  assert.equal(v?.id, 'vision');
  assert.equal(v.label, 'Vision');
  assert.equal(v.section, 'Robot');
  assert.equal(v.optional, true);
  assert.match(v.chunk, /component:\s*VisionPage\b/);
  assert.match(v.chunk, /hint: 'Cameras, Limelight pipelines, detections, and vision health \(listed when the robot has a camera or vision\)'/);
  assert.equal(pages[at].label, 'Shooter & Vision', 'the Shooter page keeps its label (decision D1 is open)');
});

test('useNavPages: a per-id relevance map, with the Shooter & Vision rule unchanged and every other page listed', () => {
  const src = read('pages/index.ts');
  const map = /const RELEVANCE: Record<string, \(\) => boolean> = \{([^}]*)\}/.exec(src);
  assert.ok(map, 'pages/index.ts has a RELEVANCE map');
  assert.match(map[1], /\bshooter:\s*useShooterPageRelevant\b/);
  assert.match(map[1], /\bvision:\s*useVisionPageRelevant\b/);
  assert.match(src, /import \{ useShooterPageRelevant \} from '\.\/shooter\/shooterSources';/);
  assert.match(src, /import \{ useVisionPageRelevant \} from '\.\/vision\/visionSources';/);
  const nav = src.slice(src.indexOf('export function useNavPages'));
  assert.doesNotMatch(nav, /p\.id === 'shooter'/, 'no special case left for one page');
  assert.match(nav, /at < 0 \? true :/, 'a page without an entry is listed');
  assert.match(nav, /if \(v !== 'auto'\) return v === 'show';/, 'Always and Never still win');
});

test('NAV_ICONS has a Vision icon, drawn with paths and different from the Shooter & Vision icon', () => {
  const src = read('shell/NavIcons.tsx');
  const body = src.slice(src.indexOf('const NAV_ICONS'));
  const icon = (id) => {
    const m = new RegExp(`\\n\\s*${id}:\\s*(\\(|<)`).exec(body);
    if (!m) return null;
    const from = m.index + m[0].length;
    const next = body.slice(from).search(/\n {2}(\/\/|[a-z]+:)/);
    return body.slice(from, next < 0 ? undefined : from + next).trim();
  };
  const v = icon('vision');
  assert.ok(v, 'NAV_ICONS has a vision key');
  assert.match(v, /<path\b/);
  assert.notEqual(v, icon('shooter'));
});
