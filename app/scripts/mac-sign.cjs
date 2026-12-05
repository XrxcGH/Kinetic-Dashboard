// electron-builder's mac.sign hook (package.json build.mac.sign).  Runs on macOS only, after packaging (for a universal
// build, after the Intel and Apple Silicon apps are merged).
//
// With a Developer ID certificate (CSC_LINK and CSC_KEY_PASSWORD), electron-builder finds the identity and this hook
// signs exactly as electron-builder would without it: hardened runtime, build/entitlements.mac.plist, and a secure
// timestamp.  electron-builder then notarizes when APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, and APPLE_TEAM_ID are set.
//
// Without one (CSC_IDENTITY_AUTO_DISCOVERY=false, no CSC_LINK), electron-builder 25 would skip signing.  Packaging has
// already changed the Electron bundle (name, Info.plist, resources), so its old signature no longer matches, and
// Apple Silicon refuses to start an app with a broken or missing signature ("Kinetic is damaged").  So this hook signs
// ad-hoc (identity "-"): every helper, framework, and the app, inside out.  Ad-hoc signing proves nothing about who
// built the app, so Gatekeeper still warns on first open (Open Anyway in System Settings > Privacy & Security), but the
// app runs once the user allows it.  The hardened runtime is left off for the ad-hoc build: it only matters for
// notarization, and with it macOS would refuse to load Electron's frameworks (library validation needs a Team ID).
'use strict';

const { sign } = require('app-builder-lib/out/codeSign/macCodeSign');

/**
 * @param {import('@electron/osx-sign').SignOptions & { identity?: string }} opts what electron-builder would pass to
 *   @electron/osx-sign (app path, identity or undefined, entitlements per file).
 */
exports.default = async function macSign(opts) {
  if (opts.identity) return sign(opts);

  // With build.mac.sign set, electron-builder no longer stops when it finds no identity: it calls this hook with
  // identity undefined.  A CSC_LINK that holds no valid Developer ID Application certificate (wrong type, expired,
  // or revoked) must fail the build, not quietly ship an ad-hoc app.
  if (process.env.CSC_LINK) {
    throw new Error(
      'CSC_LINK is set, but electron-builder found no valid "Developer ID Application" identity in it (wrong ' +
        'certificate type, expired, or revoked). Fix the certificate, or unset CSC_LINK for an ad-hoc build.',
    );
  }
  if (process.env.APPLE_ID || process.env.APPLE_API_KEY || process.env.APPLE_KEYCHAIN_PROFILE) {
    throw new Error(
      'Notarization is configured (APPLE_ID, APPLE_API_KEY, or APPLE_KEYCHAIN_PROFILE is set), but no Developer ID ' +
        'certificate was found. Set CSC_LINK and CSC_KEY_PASSWORD too, or unset the notarization variables for an ' +
        'ad-hoc build.',
    );
  }
  console.log('  • no Developer ID certificate: signing ad-hoc (identity "-", no hardened runtime)');
  const forFile = opts.optionsForFile;
  return sign({
    ...opts,
    identity: '-',
    identityValidation: false,
    optionsForFile: (filePath) => ({
      ...(forFile ? forFile(filePath) : {}),
      hardenedRuntime: false,
      // A secure timestamp needs a real identity; "none" keeps codesign from asking Apple's timestamp server.
      timestamp: 'none',
    }),
  });
};
