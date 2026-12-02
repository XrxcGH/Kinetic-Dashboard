// The docs/changelog.md step of `npm run version:set`, kept apart from the script so tests can call it.

/**
 * The changelog with a section for `version`: unchanged when it already has one; else its "## Unreleased" heading
 * renamed to "## <version>" (the bullets under it stay); else a new "## <version> (unreleased)" placeholder before the
 * first section.
 */
export function withVersionSection(text, version) {
  const esc = version.replace(/[.]/g, '\\.');
  if (new RegExp(`^##\\s+${esc}(\\s|$)`, 'm').test(text)) return text;
  const unreleased = /^##[ \t]+Unreleased[ \t]*(?=\r?$)/im;
  if (unreleased.test(text)) return text.replace(unreleased, `## ${version}`);
  const section = `## ${version} (unreleased)\n\n- Describe what changed for teams (new pages, fixes, robot library changes).\n\n`;
  const at = text.search(/^##\s/m);
  return at < 0 ? `${text.trimEnd()}\n\n${section}` : text.slice(0, at) + section + text.slice(at);
}
