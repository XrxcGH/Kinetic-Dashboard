// Unit tests for updates on macOS (electron/lib/macUpdate.ts): reading codesign output, finding the app bundle,
// deciding whether the Mac app can install updates itself, and choosing the browser download URL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isDeveloperIdSigned,
  isHttpsUrl,
  macBundlePath,
  macDownloadUrl,
  macLocationProblem,
  macManualInstallNote,
  pickDmgFile,
} from '../electron/lib/macUpdate.ts';

const RELEASES = 'https://github.com/XrxcGH/Kinetic-Dashboard/releases';

const DEVELOPER_ID = `Executable=/Applications/Kinetic.app/Contents/MacOS/Kinetic
Identifier=org.ftc.kinetic
Format=app bundle with Mach-O universal (x86_64 arm64)
CodeDirectory v=20500 size=1234 flags=0x10000(runtime) hashes=27+7 location=embedded
Signature size=9000
Authority=Developer ID Application: Example Robotics (AB12CD34EF)
Authority=Developer ID Certification Authority
Authority=Apple Root CA
Timestamp=Dec 4, 2026 at 10:00:00 AM
TeamIdentifier=AB12CD34EF
Sealed Resources version=2 rules=13 files=200
Internal requirements count=1 size=180`;

const AD_HOC = `Executable=/Applications/Kinetic.app/Contents/MacOS/Kinetic
Identifier=org.ftc.kinetic
Format=app bundle with Mach-O universal (x86_64 arm64)
CodeDirectory v=20400 size=1234 flags=0x2(adhoc) hashes=27+7 location=embedded
Signature=adhoc
Info.plist entries=30
TeamIdentifier=not set
Sealed Resources version=2 rules=13 files=200
Internal requirements count=0 size=12`;

const APPLE_DEVELOPMENT = `Authority=Apple Development: Someone (XYZ)
Authority=Apple Worldwide Developer Relations Certification Authority
Authority=Apple Root CA`;

test('isDeveloperIdSigned: only a Developer ID Application authority counts', () => {
  assert.equal(isDeveloperIdSigned(DEVELOPER_ID), true);
  assert.equal(isDeveloperIdSigned(DEVELOPER_ID.replace(/\n/g, '\r\n')), true);
  assert.equal(isDeveloperIdSigned(AD_HOC), false);
  assert.equal(isDeveloperIdSigned(APPLE_DEVELOPMENT), false);
  assert.equal(isDeveloperIdSigned('/Applications/Kinetic.app: code object is not signed at all'), false);
  assert.equal(isDeveloperIdSigned(''), false);
  assert.equal(isDeveloperIdSigned(undefined), false);
  // Must be its own line, not text inside another field
  assert.equal(isDeveloperIdSigned('Identifier=Authority=Developer ID Application: x'), false);
});

test('macBundlePath finds the .app around the executable', () => {
  assert.equal(macBundlePath('/Applications/Kinetic.app/Contents/MacOS/Kinetic'), '/Applications/Kinetic.app');
  assert.equal(macBundlePath('/Users/a/Apps/My Tools/Kinetic.app/Contents/MacOS/Kinetic'), '/Users/a/Apps/My Tools/Kinetic.app');
  assert.equal(macBundlePath('/Volumes/Kinetic 1.7.0/Kinetic.app/Contents/MacOS/Kinetic'), '/Volumes/Kinetic 1.7.0/Kinetic.app');
  assert.equal(macBundlePath('C:\\Program Files\\Kinetic\\Kinetic.exe'), null);
  assert.equal(macBundlePath('/usr/bin/node'), null);
  assert.equal(macBundlePath(''), null);
});

test('macLocationProblem: disk image and App Translocation', () => {
  assert.equal(macLocationProblem('/Applications/Kinetic.app'), null);
  assert.equal(macLocationProblem(null), null);
  assert.match(macLocationProblem('/Volumes/Kinetic 1.7.0/Kinetic.app'), /disk image/);
  assert.match(macLocationProblem('/private/var/folders/xy/T/AppTranslocation/1234-ABCD/d/Kinetic.app'), /temporary copy/);
});

test('macManualInstallNote: null only for a Developer ID app in a place it can replace', () => {
  assert.equal(macManualInstallNote(true, '/Applications/Kinetic.app'), null);
  assert.equal(macManualInstallNote(true, '/Users/a/Applications/Kinetic.app'), null);
  const unsigned = macManualInstallNote(false, '/Applications/Kinetic.app');
  assert.match(unsigned, /Developer ID/);
  assert.match(unsigned, /downloading the new DMG/);
  const fromDmg = macManualInstallNote(true, '/Volumes/Kinetic/Kinetic.app');
  assert.match(fromDmg, /disk image/);
  assert.match(fromDmg, /Applications folder/);
  // Unsigned wins over the location: moving it would not help
  assert.match(macManualInstallNote(false, '/Volumes/Kinetic/Kinetic.app'), /Developer ID/);
});

test('pickDmgFile prefers the -mac.dmg, then universal, and ignores zips', () => {
  assert.equal(pickDmgFile([{ url: 'Kinetic-1.7.0-mac.zip' }, { url: 'Kinetic-1.7.0-mac.dmg' }]), 'Kinetic-1.7.0-mac.dmg');
  assert.equal(pickDmgFile([{ url: 'Kinetic-1.7.0-arm64.dmg' }, { url: 'Kinetic-1.7.0-universal.dmg' }]), 'Kinetic-1.7.0-universal.dmg');
  assert.equal(pickDmgFile([{ url: 'Kinetic-1.7.0-arm64.dmg' }]), 'Kinetic-1.7.0-arm64.dmg');
  assert.equal(pickDmgFile([{ url: 'Kinetic-1.7.0-mac.zip' }]), null);
  assert.equal(pickDmgFile([{}, null, { url: 5 }]), null);
  assert.equal(pickDmgFile(null), null);
  assert.equal(pickDmgFile(undefined), null);
});

test('macDownloadUrl: the DMG asset on GitHub when latest-mac.yml lists it', () => {
  const info = { version: '1.7.0', tag: 'v1.7.0', files: [{ url: 'Kinetic-1.7.0-mac.zip' }, { url: 'Kinetic-1.7.0-mac.dmg' }] };
  assert.equal(macDownloadUrl(info, '1.7.0', RELEASES), `${RELEASES}/download/v1.7.0/Kinetic-1.7.0-mac.dmg`);
  // No tag in the info: built from the version
  assert.equal(macDownloadUrl({ ...info, tag: undefined }, '1.7.0', RELEASES), `${RELEASES}/download/v1.7.0/Kinetic-1.7.0-mac.dmg`);
  // Spaces become dashes, as electron-builder names GitHub assets
  assert.equal(macDownloadUrl({ ...info, files: [{ url: 'Kinetic 1.7.0-mac.dmg' }] }, '1.7.0', RELEASES), `${RELEASES}/download/v1.7.0/Kinetic-1.7.0-mac.dmg`);
  // Pre-release tag
  assert.equal(
    macDownloadUrl({ version: '1.8.0-beta.1', tag: 'v1.8.0-beta.1', files: [{ url: 'Kinetic-1.8.0-beta.1-mac.dmg' }] }, '1.8.0-beta.1', RELEASES),
    `${RELEASES}/download/v1.8.0-beta.1/Kinetic-1.8.0-beta.1-mac.dmg`,
  );
});

test('macDownloadUrl falls back to the release page, then to all releases', () => {
  assert.equal(macDownloadUrl({ version: '1.7.0', tag: 'v1.7.0', files: [{ url: 'Kinetic-1.7.0-mac.zip' }] }, '1.7.0', RELEASES), `${RELEASES}/tag/v1.7.0`);
  assert.equal(macDownloadUrl(null, '1.7.0', RELEASES), `${RELEASES}/tag/v1.7.0`);
  assert.equal(macDownloadUrl(null, null, RELEASES), RELEASES);
  assert.equal(macDownloadUrl(null, 'not a version', RELEASES), RELEASES);
  // A strange tag or file name never ends up in the URL
  assert.equal(macDownloadUrl({ version: '1.7.0', tag: '../../evil', files: [] }, '1.7.0', RELEASES), `${RELEASES}/tag/v1.7.0`);
  assert.equal(macDownloadUrl({ version: '1.7.0', files: [{ url: '../other/x.dmg' }] }, '1.7.0', RELEASES), `${RELEASES}/tag/v1.7.0`);
});

test('macDownloadUrl only ever returns https', () => {
  // Absolute URLs in latest-mac.yml: https is used, anything else falls back to the release page
  assert.equal(macDownloadUrl({ version: '1.7.0', files: [{ url: 'https://example.com/k/Kinetic-1.7.0-mac.dmg' }] }, '1.7.0', RELEASES), 'https://example.com/k/Kinetic-1.7.0-mac.dmg');
  assert.equal(macDownloadUrl({ version: '1.7.0', files: [{ url: 'http://example.com/Kinetic-1.7.0-mac.dmg' }] }, '1.7.0', RELEASES), `${RELEASES}/tag/v1.7.0`);
  assert.equal(macDownloadUrl({ version: '1.7.0', files: [{ url: 'file:///tmp/Kinetic-1.7.0-mac.dmg' }] }, '1.7.0', RELEASES), `${RELEASES}/tag/v1.7.0`);
  // The KINETIC_UPDATE_URL test feed: relative to it, but only when https
  assert.equal(macDownloadUrl({ version: '1.7.0', files: [{ url: 'Kinetic-1.7.0-mac.dmg' }] }, '1.7.0', RELEASES, 'https://updates.example.test/k/'), 'https://updates.example.test/k/Kinetic-1.7.0-mac.dmg');
  assert.equal(macDownloadUrl({ version: '1.7.0', files: [{ url: 'Kinetic-1.7.0-mac.dmg' }] }, '1.7.0', RELEASES, 'http://localhost:5299/'), `${RELEASES}/tag/v1.7.0`);
  for (const u of [
    macDownloadUrl(null, null, RELEASES),
    macDownloadUrl({ files: [{ url: 'javascript:alert(1).dmg' }] }, '1.7.0', RELEASES),
  ]) {
    assert.ok(isHttpsUrl(u), u);
  }
});

test('isHttpsUrl', () => {
  assert.equal(isHttpsUrl('https://github.com/x'), true);
  assert.equal(isHttpsUrl('http://github.com/x'), false);
  assert.equal(isHttpsUrl('not a url'), false);
  assert.equal(isHttpsUrl(''), false);
});
