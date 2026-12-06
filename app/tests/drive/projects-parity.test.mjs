// The synthetic Drive Tuning projects and the simulator's fakes stay the same Java (plan item 7 S10, P8 and R6). The
// team-shaped classes live once under robot/sim/test/com/kinetic/sim/fakes/<profile>/, which run-sim compiles so a drive
// test's testRebuild and testApply reach them; tests/fixtures/drive/projects/<profile>/ holds byte-identical copies at
// TeamCode/src/main/java/com/kinetic/sim/fakes/<profile>/, which the app reads as a team's project folder. Change both
// together. Profile detection on these folders: simProjects.test.mjs. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DRIVE_PROJECTS, SIM_FAKES, relPath, walkFiles } from './driveFixtures.mjs';

const PROFILES = ['pedro3', 'rr1', 'kinetic'];
const JAVA_ROOT = 'TeamCode/src/main/java';
const teamFolder = (profile) => join(DRIVE_PROJECTS, profile, JAVA_ROOT, 'com/kinetic/sim/fakes', profile);
const simFolder = (profile) => join(SIM_FAKES, profile);
const javaIn = (dir) => readdirSync(dir).filter((n) => n.endsWith('.java')).sort();

test('the synthetic projects are exactly the three Phase 1 profiles, and so are the sim fake folders', () => {
  const projects = readdirSync(DRIVE_PROJECTS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.deepEqual(projects.sort(), [...PROFILES].sort());
  const simDirs = readdirSync(SIM_FAKES, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  // pedro2: the simulator's Pedro 2.x fakes (item 10 S43) come one step before their project folder (S44 adds it here)
  assert.deepEqual(simDirs.filter((d) => d !== 'pedro2').sort(), [...PROFILES].sort());
});

for (const profile of PROFILES) {
  test(`${profile}: every team class is byte-identical to the simulator's copy`, () => {
    const team = javaIn(teamFolder(profile));
    const sim = javaIn(simFolder(profile));
    assert.ok(sim.length > 0, `${profile} has team classes`);
    assert.deepEqual(team, sim, `${profile}: the same class files in both places`);
    for (const name of sim) {
      const a = readFileSync(join(teamFolder(profile), name));
      const b = readFileSync(join(simFolder(profile), name));
      assert.ok(a.equals(b), `${profile}/${name} differs between the project folder and robot/sim/test (change both together)`);
    }
  });

  test(`${profile}: the project holds only its build file, its project file, and the team classes`, () => {
    const root = join(DRIVE_PROJECTS, profile);
    assert.ok(existsSync(join(root, 'build.dependencies.gradle')), `${profile} has build.dependencies.gradle`);
    const expected = new Set(javaIn(teamFolder(profile)).map((n) => `${JAVA_ROOT}/com/kinetic/sim/fakes/${profile}/${n}`));
    for (const f of walkFiles(root)) {
      const rel = relPath(root, f);
      if (rel === 'build.dependencies.gradle' || rel === 'kinetic.project.json') continue;
      assert.ok(expected.has(rel), `${profile}: unexpected file ${rel} (team classes go in the fakes/${profile} folder only)`);
    }
  });

  test(`${profile}: each class declares the package of its folder and imports only stand-ins the sim compiles`, () => {
    for (const name of javaIn(simFolder(profile))) {
      const text = readFileSync(join(simFolder(profile), name), 'utf8');
      const pkg = /^package\s+([\w.]+)\s*;/m.exec(text);
      assert.equal(pkg?.[1], `com.kinetic.sim.fakes.${profile}`, `${profile}/${name} package`);
      // R6: the fakes compile with the run-sim scripts, so no JUnit (imported, wildcard, or fully qualified).
      assert.ok(!/\b(?:org\.junit|junit\.framework)\b/.test(text), `${profile}/${name} uses JUnit`);
      for (const [, isStatic, imp] of text.matchAll(/^import\s+(static\s+)?([\w.]+(?:\.\*)?)\s*;/gm)) {
        // Library stand-ins live in com.kinetic.sim.fakes, one top-level class each (a static import names a member).
        if (imp.startsWith('com.kinetic.sim.fakes.')) {
          const rest = imp.slice('com.kinetic.sim.fakes.'.length);
          const cls = isStatic ? rest.replace(/\.[\w*]+$/, '') : rest;
          assert.ok(/^\w+$/.test(cls), `${profile}/${name} imports ${imp}: stand-ins are top-level classes`);
          assert.ok(existsSync(join(SIM_FAKES, `${cls}.java`)), `${profile}/${name} imports ${imp}, which robot/sim/test has no class for`);
        } else {
          assert.ok(imp.startsWith('java.'), `${profile}/${name} imports ${imp}: only JDK classes and Kinetic's stand-ins`);
        }
      }
    }
  });
}

test('the shared stand-ins use no JUnit and declare the fakes package', () => {
  const shared = javaIn(SIM_FAKES);
  assert.ok(shared.length > 0);
  for (const name of shared) {
    const text = readFileSync(join(SIM_FAKES, name), 'utf8');
    assert.match(text, /^package com\.kinetic\.sim\.fakes;/m, `${name} package`);
    assert.ok(!/\b(?:org\.junit|junit\.framework)\b/.test(text), `${name} uses JUnit`);
  }
});
