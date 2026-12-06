// Unit tests for the overlay layers of src/widgets/special/fieldConfig.ts: one toggle per overlay prefix (topics with
// role fieldOverlay, INTEROP-SPEC §6.3), the layer keys stored in the Field widget's config, and the topic list a field
// draws.  Synthetic topics only.
// Run: npm test   (node --test; Node 22.18+ / 23.6+ runs the .ts module directly with type stripping)
//
// fieldConfig.ts imports the field presets, whose own import of the season field leaves out the .ts extension (Vite
// resolves it; plain Node does not), so this file adds ".ts" to relative imports Node cannot find (as fieldConfig.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const hook = [
  'export async function resolve(spec, ctx, next) {',
  '  try { return await next(spec, ctx); } catch (e) {',
  "    if (/^[.][.]?[/]/.test(spec) && !/[.][a-z]+$/.test(spec)) return next(spec + '.ts', ctx);",
  '    throw e;',
  '  }',
  '}',
].join('\n');
register('data:text/javascript,' + encodeURIComponent(hook));

const {
  FIELD_DEFAULTS,
  OVERLAY_LAYER_ROLES,
  fieldOverlayTopics,
  overlayLayerKey,
  overlayLayerLabel,
  overlayLayerPrefixes,
  overlayLayerShown,
  overlayPrefixOf,
  overlayTopicShown,
  toggleOverlayLayer,
} = await import('../src/widgets/special/fieldConfig.ts');
const { roleGroups } = await import('../shared/protocol.ts');

const dash = { name: 'Field/Dash/Overlay', type: 'json', writable: false, kind: 'field', meta: { role: 'fieldOverlay', group: 'Dash' } };
const rr = { name: 'Field/Drive/Overlay', type: 'json', writable: false, kind: 'field', meta: { role: 'fieldOverlay', group: 'Drive' } };
const plain = { name: 'Field/Mine', type: 'json', writable: false, kind: 'field' };

test('the layer roles are fieldOverlay, and roleGroups finds one prefix per layer (case folded)', () => {
  assert.deepEqual([...OVERLAY_LAYER_ROLES], ['fieldOverlay']);
  const dup = { ...dash, name: 'Field/dash/Overlay', meta: { role: 'fieldOverlay', group: 'dash' } };
  const topics = { [dash.name]: dash, [rr.name]: rr, [plain.name]: plain, [dup.name]: dup };
  assert.deepEqual(roleGroups(topics, OVERLAY_LAYER_ROLES), ['Dash', 'Drive']);
});

test('overlayPrefixOf: the group of a fieldOverlay topic, nothing for any other topic', () => {
  assert.equal(overlayPrefixOf(dash), 'Dash');
  assert.equal(overlayPrefixOf(plain), undefined);
  assert.equal(overlayPrefixOf(undefined), undefined);
  assert.equal(overlayPrefixOf({ ...dash, meta: { role: 'fieldOverlay', group: '  ' } }), undefined);
  assert.equal(overlayPrefixOf({ ...dash, meta: { role: 'pose', group: 'Dash' } }), undefined);
});

test('layer keys ignore case and spaces; toggling adds and removes one key', () => {
  assert.equal(overlayLayerKey('Dash'), overlayLayerKey(' dash '));
  const off = toggleOverlayLayer(undefined, 'Dash');
  assert.deepEqual(off, [overlayLayerKey('Dash')]);
  const both = toggleOverlayLayer(off, 'Drive');
  assert.deepEqual(both, [overlayLayerKey('Dash'), overlayLayerKey('Drive')]);
  assert.deepEqual(toggleOverlayLayer(both, 'dash'), [overlayLayerKey('Drive')]);
  // the list passed in is not changed
  assert.deepEqual(off, [overlayLayerKey('Dash')]);
});

test('overlayTopicShown: a hidden layer hides its topics only; topics without a layer always show', () => {
  const hidden = toggleOverlayLayer([], 'Dash');
  assert.equal(overlayTopicShown(dash, hidden), false);
  assert.equal(overlayTopicShown(rr, hidden), true);
  assert.equal(overlayTopicShown(plain, hidden), true);
  assert.equal(overlayTopicShown(dash, undefined), true);
  assert.equal(overlayTopicShown(dash, []), true);
});

test('fieldOverlayTopics adds every layer topic the list leaves out, in order, once', () => {
  assert.deepEqual(fieldOverlayTopics(['Field/Mine'], [dash.name, rr.name]), ['Field/Mine', dash.name, rr.name]);
  assert.deepEqual(fieldOverlayTopics([rr.name, 'Field/Mine'], [dash.name, rr.name]), [rr.name, 'Field/Mine', dash.name]);
  assert.deepEqual(fieldOverlayTopics([], []), []);
});

test('layer labels: the default Dash prefix names FTC Dashboard, any other prefix its own name', () => {
  assert.equal(overlayLayerLabel('Dash'), 'FTC Dashboard drawing');
  assert.equal(overlayLayerLabel('Drive'), 'Drive drawing');
});

test('overlayLayerPrefixes: one toggle per layer key, blank prefixes dropped', () => {
  assert.deepEqual(overlayLayerPrefixes(['Dash', 'Dash ', ' ', 'Drive', 'drive']), ['Dash', 'Drive']);
  assert.deepEqual(overlayLayerPrefixes([]), []);
});

test('a saved hidden list that is not a list hides nothing and toggles from empty', () => {
  assert.equal(overlayLayerShown('overlay:dash', 'Dash'), true);
  assert.equal(overlayTopicShown(dash, 'overlay:dash'), true);
  assert.deepEqual(toggleOverlayLayer('overlay:dash', 'Dash'), [overlayLayerKey('Dash')]);
  assert.equal(overlayLayerShown(toggleOverlayLayer([], 'Dash'), 'dash'), false);
});

test('every overlay shows by default (no hidden layers in the defaults)', () => {
  assert.equal(FIELD_DEFAULTS.hiddenOverlays, undefined);
});
