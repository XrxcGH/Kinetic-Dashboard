// Guards for the release pipeline: every release ships the Windows installer and the Mac build (app/package.json
// build settings, app/build/entitlements.mac.plist, and .github/workflows/release.yml agree on the file names).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { electronProblem, ELECTRON_SUPPORT_ENDS, lockedElectron } from '../scripts/electron-support.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.dirname(APP);
const pkg = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
const build = pkg.build;
const release = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8').replace(/\r\n/g, '\n');
const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8').replace(/\r\n/g, '\n');

/** The workflow's text for one job (from "  <id>:" to the next job or the end). */
function job(id) {
  const m = new RegExp(`\\n  ${id}:\\n([\\s\\S]*?)(?=\\n  [\\w-]+:\\n|$)`).exec(release.slice(release.indexOf('\njobs:')));
  assert.ok(m, `release.yml has a ${id} job`);
  return m[1];
}

const WINDOWS_ASSETS = ['Kinetic-${VERSION}-setup.exe', 'Kinetic-${VERSION}-setup.exe.blockmap', 'latest.yml'];
const MAC_ASSETS = [
  'Kinetic-${VERSION}-mac.dmg',
  'Kinetic-${VERSION}-mac.dmg.blockmap',
  'Kinetic-${VERSION}-mac.zip',
  'Kinetic-${VERSION}-mac.zip.blockmap',
  'latest-mac.yml',
];
/** The names as a pwsh step writes them ("Kinetic-$env:VERSION-mac.dmg"). */
const pwshName = (n) => n.replace('${VERSION}', '$env:VERSION');

test('CI and the release both compile the whole robot library against the FTC SDK', () => {
  for (const [name, text] of [['ci.yml', ci], ['release.yml', release]]) assert.match(text, /\n +run: \.\/robot\/test\/compile-ftc\.ps1\n/, name);
  assert.ok(fs.existsSync(path.join(ROOT, 'robot', 'test', 'compile-ftc.ps1')));
});

test('Windows build settings are unchanged', () => {
  assert.deepEqual(build.win, { target: ['nsis'], icon: 'build/icon.png' });
  assert.equal(build.nsis.artifactName, 'Kinetic-${version}-setup.exe');
  assert.match(pkg.scripts.dist, /electron-builder --win nsis --publish never$/);
  assert.deepEqual(
    build.publish.map((p) => p.provider),
    ['github'],
    'installed apps find updates through the github provider',
  );
});

test('Mac build settings: one universal DMG and zip with the release names', () => {
  const mac = build.mac;
  assert.deepEqual(
    mac.target.map((t) => [t.target, t.arch]),
    [
      ['dmg', ['universal']],
      ['zip', ['universal']],
    ],
  );
  assert.equal(mac.category, 'public.app-category.developer-tools');
  assert.equal(mac.artifactName, 'Kinetic-${version}-mac.${ext}');
  assert.equal(build.dmg.artifactName, 'Kinetic-${version}-mac.dmg');
  assert.equal(mac.hardenedRuntime, true);
  assert.equal(mac.gatekeeperAssess, false);
  assert.equal(mac.entitlements, 'build/entitlements.mac.plist');
  assert.equal(mac.entitlementsInherit, 'build/entitlements.mac.plist');
  // Notarization only runs when APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, and APPLE_TEAM_ID are set (electron-builder 26).
  assert.equal(mac.notarize, true);
  assert.ok(!('identity' in mac), 'no fixed identity: CSC_LINK decides, scripts/mac-sign.cjs signs ad-hoc without one');
  assert.ok(fs.existsSync(path.resolve(APP, mac.sign)), `${mac.sign} exists`);
  const contents = build.dmg.contents;
  assert.ok(contents.some((c) => c.type === 'file' && !c.path), 'the DMG shows the app');
  assert.ok(contents.some((c) => c.type === 'link' && c.path === '/Applications'), 'the DMG shows an Applications link');
  assert.match(pkg.scripts['dist:mac'], /electron-builder --mac --universal -c\.mac\.identity=- --publish never$/);
  assert.match(pkg.scripts['dist:mac:dir'], /electron-builder --mac dir --universal -c\.mac\.identity=-$/);
});

test('the Mac icon is at least 512 px (electron-builder refuses a smaller .icns source)', () => {
  const png = fs.readFileSync(path.join(APP, build.mac.icon));
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  assert.ok(png.readUInt32BE(16) >= 512 && png.readUInt32BE(20) >= 512);
});

test('Mac entitlements: only what Electron needs under the hardened runtime, plus the network', () => {
  const plist = fs.readFileSync(path.join(APP, build.mac.entitlements), 'utf8');
  const keys = [...plist.matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map((m) => m[1]).sort();
  assert.deepEqual(keys, [
    'com.apple.security.cs.allow-jit',
    'com.apple.security.cs.allow-unsigned-executable-memory',
    'com.apple.security.network.client',
    'com.apple.security.network.server',
  ]);
});

test('extraResources (robot library, docs, robot template, simulator, license notices, the font license, and Kinetic\'s LICENSE and NOTICE) are shared by both platforms', () => {
  assert.deepEqual(
    build.extraResources.map((r) => r.to),
    ['robot-lib', 'docs', 'template', 'simulator', 'licenses', 'licenses/OFL.txt', 'licenses/LICENSE', 'licenses/NOTICE'],
  );
  assert.ok(!build.win.extraResources);
});

test('the Mac app gets the licenses of Electron and Chromium back, and the release stops without them', () => {
  assert.deepEqual(build.mac.extraResources.map((r) => [r.from, r.to]), [
    ['node_modules/electron/dist/LICENSE', 'licenses/LICENSE.electron.txt'],
    ['node_modules/electron/dist/LICENSES.chromium.html', 'licenses/LICENSES.chromium.html'],
  ]);
  for (const id of ['build-windows', 'build-mac']) {
    for (const name of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) assert.ok(job(id).includes(name), `${id} checks ${name}`);
  }
});

test('release.yml: tests and builds side by side, then one publish job that needs them all', () => {
  for (const id of ['test', 'build-windows', 'build-mac', 'publish']) job(id);
  assert.match(job('build-windows'), /runs-on: windows-latest/);
  // The Mac runner can be overridden on a manual run (for example macos-15-intel when Apple Silicon runners are busy).
  assert.match(job('build-mac'), /runs-on: \$\{\{ inputs\.mac_runner \|\| 'macos-latest' \}\}/);
  assert.match(release, /mac_runner:\n(\s+[^\n]*\n)*?\s+default: macos-latest\n/, 'the Mac runner input defaults to macos-latest');
  assert.match(job('publish'), /needs: \[test, build-windows, build-mac, packaged-test, update-click-test\]/);
  assert.doesNotMatch(job('publish'), /always\(\)/);
  for (const id of ['build-windows', 'build-mac']) assert.doesNotMatch(job(id), /^ {4}needs:/m, `${id} runs beside the tests`);
  for (const id of ['packaged-test', 'update-click-test']) assert.match(job(id), /^ {4}needs: build-windows$/m);
  for (const id of ['build-windows', 'build-mac', 'packaged-test', 'update-click-test']) {
    assert.match(job(id), /ref: \$\{\{ env\.BUILD_REF \}\}\n\n {6}- name: Read the app version\n {8}shell: bash\n {8}run: \|\n {10}v=\$\(node /, id);
  }
  assert.match(job('publish'), /pattern: kinetic-\$\{\{ env\.VERSION \}\}-\{windows,mac\}\n/, 'only the builds become release files');
  assert.doesNotMatch(release, /--publish always/, 'electron-builder never creates the release');
  assert.match(job('build-windows'), /npx electron-builder --win nsis --publish never/);
  assert.match(job('build-mac'), /npx electron-builder --mac --universal --publish never/);
});

test('release.yml: each build uploads its files and the publish job checks all of them', () => {
  const win = job('build-windows');
  const mac = job('build-mac');
  const publish = job('publish');
  for (const n of WINDOWS_ASSETS) assert.ok(win.includes(`app/release/${n.replace('${VERSION}', '${{ env.VERSION }}')}`), `Windows uploads ${n}`);
  for (const n of MAC_ASSETS) assert.ok(mac.includes(`app/release/${n.replace('${VERSION}', '${{ env.VERSION }}')}`), `Mac uploads ${n}`);
  const checks = publish.split('foreach ($want in @(').slice(1);
  assert.equal(checks.length, 2, 'the files are checked before and after the draft is created');
  for (const c of checks) for (const n of [...WINDOWS_ASSETS, ...MAC_ASSETS]) assert.ok(c.includes(pwshName(n).replace(/^latest/, "'latest")), `publish checks ${n}`);
  assert.match(publish, /gh release create \$env:TAG @flags @files/);
  assert.match(publish, /'--draft'/);
  assert.match(publish, /if \(\$env:VERSION -match '-'\) \{ \$flags \+= '--prerelease' \}/);
  assert.match(publish, /A draft release for \$env:TAG already exists/);
  assert.match(publish, /is already published/);
});

test('release.yml: Mac signing only with the secrets, ad-hoc otherwise', () => {
  const mac = job('build-mac');
  for (const s of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID']) {
    assert.ok(mac.includes(`secrets.${s}`), `build-mac reads ${s}`);
  }
  assert.match(mac, /CSC_IDENTITY_AUTO_DISCOVERY: 'false'/);
  assert.match(mac, /if: env\.HAS_MAC_CERT == 'true'/);
  assert.match(mac, /if: env\.HAS_MAC_CERT != 'true'/);
  // Without identity "-", electron-builder 26 leaves the app unsigned, and Apple Silicon refuses to start it.
  const [signed, adHoc] = mac.split("if: env.HAS_MAC_CERT != 'true'");
  assert.doesNotMatch(signed, /mac\.identity/);
  assert.match(adHoc, /npx electron-builder --mac --universal -c\.mac\.identity=- --publish never/);
});

test('release.yml: with the certificate secrets, the Mac check requires a Developer ID signature', () => {
  const mac = job('build-mac');
  assert.match(
    mac,
    /if \[ "\$HAS_MAC_CERT" = 'true' \]; then\n\s+sig="\$\(codesign --display --verbose=2 "\$MAC_APP" 2>&1\)"\n\s+grep -q '\^Authority=Developer ID Application:'/,
  );
});

test('scripts/mac-sign.cjs fails instead of signing ad-hoc when CSC_LINK gave no identity', async () => {
  const require = createRequire(import.meta.url);
  const macSign = require(path.join(APP, 'scripts', 'mac-sign.cjs')).default;
  const saved = { ...process.env };
  try {
    for (const k of ['APPLE_ID', 'APPLE_API_KEY', 'APPLE_KEYCHAIN_PROFILE']) delete process.env[k];
    process.env.CSC_LINK = 'base64-p12';
    for (const identity of [undefined, '-']) await assert.rejects(macSign({ app: 'Kinetic.app', identity }), /CSC_LINK is set.*Developer ID Application/);
    delete process.env.CSC_LINK;
    process.env.APPLE_ID = 'someone@example.com';
    await assert.rejects(macSign({ app: 'Kinetic.app', identity: undefined }), /Notarization is configured/);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test('release.yml: both packaged apps run once in smoke mode', () => {
  assert.match(job('build-windows'), /node scripts\/smoke-run\.mjs release\/win-unpacked\/Kinetic\.exe/);
  assert.match(job('build-mac'), /MAC_APP: release\/mac-universal\/Kinetic\.app/);
  assert.match(job('build-mac'), /node scripts\/smoke-run\.mjs "\$MAC_APP"/);
});

test('release.yml: a dry run builds the dispatched branch and skips the tag checks and the release', () => {
  assert.match(release, /dry_run:\n\s+description: .+\n\s+type: boolean\n\s+default: false/);
  assert.match(release, /BUILD_REF: \$\{\{ inputs\.dry_run && github\.ref \|\| inputs\.tag \|\| github\.ref \}\}/);
  const checkouts = release.match(/uses: actions\/checkout@/g).length;
  assert.equal(checkouts, 6);
  assert.equal((release.match(/ref: \$\{\{ env\.BUILD_REF \}\}/g) ?? []).length, checkouts, 'every job checks out BUILD_REF');
  assert.doesNotMatch(job('packaged-test'), /^ {4}if:/m, 'a real release tests its own setup');
  assert.match(job('test'), /- name: Check that the tag matches the app version\n\s+if: \$\{\{ !inputs\.dry_run \}\}/);
  assert.match(job('publish'), /^\s+if: \$\{\{ !inputs\.dry_run \}\}/m);
});

test('release.yml: the setup is tested, and a comparison never blocks a release', () => {
  const t = job('packaged-test');
  assert.match(t, /continue-on-error: \$\{\{ matrix\.which == 'compare' \}\}/);
  assert.match(t, /node app\/scripts\/setup-safety-test\.mjs/);
});

test('release.yml: the update button is tested on the build before the draft is made', () => {
  const t = job('update-click-test');
  assert.doesNotMatch(t, /^ {4}(if|continue-on-error|permissions):/m, 'it runs in dry runs and releases, and blocks');
  assert.match(t, /node app\/scripts\/update-click-test\.mjs installer test-output/);
});

test('release.yml: a release stops when its Electron is out of support', () => {
  assert.match(job('test'), /node scripts\/electron-support\.mjs/);
  assert.ok(ELECTRON_SUPPORT_ENDS[Number.parseInt(lockedElectron(), 10)], 'the shipped Electron major has a support date');
  assert.equal(electronProblem('45.8.2', '2027-04-27'), null);
  assert.match(electronProblem('45.8.2', '2027-04-28'), /out of support since 2027-04-27/);
  assert.match(electronProblem('33.2.1', '2026-12-23'), /no support date/);
});

test('release.yml: the Mac update is offered only to macOS 13 and later (Darwin 22), which Electron needs', () => {
  const mac = job('build-mac');
  const at = mac.indexOf("echo 'minimumSystemVersion: 22.0.0' >> release/latest-mac.yml");
  assert.ok(at > mac.lastIndexOf('npx electron-builder --mac'), 'after both builds write latest-mac.yml');
  assert.ok(at < mac.indexOf('- name: Keep the build as a workflow artifact'));
});

test('ci.yml: app tests and the type check run on macOS too', () => {
  const m = /\n  test-macos:\n([\s\S]*)$/.exec(ci);
  assert.ok(m, 'ci.yml has a test-macos job');
  assert.match(m[1], /runs-on: \$\{\{ inputs\.mac_runner \|\| 'macos-latest' \}\}/);
  assert.match(ci, /mac_runner:\n(\s+[^\n]*\n)*?\s+default: macos-latest\n/, 'the Mac runner input defaults to macos-latest');
  assert.match(m[1], /run: npm test/);
  assert.match(m[1], /run: npm run typecheck/);
});
