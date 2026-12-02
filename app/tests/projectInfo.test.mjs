// Unit tests for src/field/projectInfo.ts (the Auto Builder project as the field layer sees it): the rule for which
// no-go areas apply, their labels, and the lazy, quiet loading.
// Run: npm test (node --test; the .ts modules run with type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  invalidateFieldProject, keepOutApplies, keepOutLabel, requestFieldProject, setFieldProject, setFieldProjectLoader, useFieldProject,
} from '../src/field/projectInfo.ts';
import { activeKeepOuts } from '../src/autobuilder/math/collision.ts';
import { defaultProject } from '../src/autobuilder/model.ts';

test('keepOutApplies follows the same rule as the Auto Builder (activeKeepOuts)', () => {
  const keepOut = [];
  for (const alliance of ['both', 'red', 'blue']) {
    for (const autoOnly of [false, true]) {
      for (const enabled of [false, true]) {
        keepOut.push({
          id: `${alliance}-${autoOnly}-${enabled}`,
          name: 'x',
          shape: { type: 'circle', cx: 10, cy: 10, r: 2 },
          marginIn: 0,
          alliance,
          autoOnly,
          enabled,
        });
      }
    }
  }
  const project = { ...defaultProject(), keepOut };
  for (const shown of ['red', 'blue']) {
    for (const autoNow of [false, true]) {
      const want = activeKeepOuts(project, shown, autoNow).map((k) => k.id);
      const got = keepOut.filter((k) => keepOutApplies(k, shown, autoNow)).map((k) => k.id);
      assert.deepEqual(got, want, `${shown}, AUTO ${autoNow}`);
    }
  }
  // spot checks: the other alliance's area and an AUTO-only one in TeleOp do not apply
  assert.equal(keepOutApplies({ enabled: true, alliance: 'red', autoOnly: false }, 'blue', true), false);
  assert.equal(keepOutApplies({ enabled: true, alliance: 'both', autoOnly: true }, 'blue', false), false);
});

test('keepOutLabel puts the scope in words', () => {
  assert.equal(keepOutLabel({ name: 'Hive', alliance: 'both', autoOnly: false }), 'Hive');
  assert.equal(keepOutLabel({ name: 'Red half', alliance: 'red', autoOnly: true }), 'Red half · red only, AUTO only');
  assert.equal(keepOutLabel({ name: ' Ramp ', alliance: 'both', autoOnly: true }), 'Ramp · AUTO only');
  assert.equal(keepOutLabel({ name: '  ', alliance: 'blue', autoOnly: false }), 'No-go area · blue only');
});

test('setFieldProject keeps the store quiet when nothing changed', () => {
  let changes = 0;
  const off = useFieldProject.subscribe(() => changes++);
  try {
    setFieldProject({ project: null, status: 'none' });
    assert.equal(changes, 0);
    setFieldProject({ project: null, status: 'missing' });
    setFieldProject({ project: null, status: 'missing', message: '' });
    assert.equal(changes, 1);
    setFieldProject({ project: null, status: 'error', message: 'Could not read it.' });
    assert.equal(changes, 2);
    assert.equal(useFieldProject.getState().message, 'Could not read it.');
    setFieldProject({ project: null, status: 'none' });
  } finally {
    off();
  }
});

test('the loader runs only once a field asks, once until invalidated', () => {
  let runs = 0;
  // without a loader, asking is a no-op
  setFieldProjectLoader(null);
  invalidateFieldProject();
  setFieldProjectLoader(() => {
    runs++;
  });
  // nothing asked yet: registering and invalidating load nothing
  invalidateFieldProject();
  assert.equal(runs, 0);
  requestFieldProject();
  assert.equal(runs, 1);
  requestFieldProject();
  requestFieldProject();
  assert.equal(runs, 1);
  // the robot connected again or the project folder changed: load again at once
  invalidateFieldProject();
  assert.equal(runs, 2);
  requestFieldProject();
  assert.equal(runs, 2);
  // a new loader (once asked) runs at once
  let other = 0;
  setFieldProjectLoader(() => {
    other++;
    throw new Error('a failing loader never throws out of requestFieldProject');
  });
  assert.equal(other, 1);
  invalidateFieldProject();
  assert.equal(other, 2);
  setFieldProjectLoader(async () => {
    throw new Error('nor does a rejected promise');
  });
  setFieldProjectLoader(null);
  requestFieldProject();
  assert.equal(runs, 2);
});
