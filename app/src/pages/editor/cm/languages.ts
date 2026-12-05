// Language support by file name for the Code Editor: Java (with Kinetic's completion and lint when they are loaded),
// Markdown, JSON, XML, Gradle (Groovy), Kotlin, and .properties.  Anything else opens as plain text.
import type { Extension } from '@codemirror/state';
import { StreamLanguage } from '@codemirror/language';
import { java } from '@codemirror/lang-java';
import { markdown } from '@codemirror/lang-markdown';
import { json } from '@codemirror/lang-json';
import { xml } from '@codemirror/lang-xml';
import { groovy } from '@codemirror/legacy-modes/mode/groovy';
import { kotlin } from '@codemirror/legacy-modes/mode/clike';
import { properties } from '@codemirror/legacy-modes/mode/properties';

export type LangId = 'java' | 'markdown' | 'json' | 'xml' | 'gradle' | 'kotlin' | 'properties' | 'text';

export const LANG_LABEL: Record<LangId, string> = {
  java: 'Java',
  markdown: 'Markdown',
  json: 'JSON',
  xml: 'XML',
  gradle: 'Gradle',
  kotlin: 'Kotlin',
  properties: 'Properties',
  text: 'Plain text',
};

export function langOf(path: string): LangId {
  const name = path.toLowerCase().split(/[\\/]/).pop() ?? '';
  if (name.endsWith('.java')) return 'java';
  if (name.endsWith('.md') || name.endsWith('.markdown')) return 'markdown';
  if (name.endsWith('.json')) return 'json';
  if (name.endsWith('.xml') || name.endsWith('.svg')) return 'xml';
  if (name.endsWith('.gradle')) return 'gradle';
  if (name.endsWith('.kt') || name.endsWith('.kts')) return 'kotlin';
  if (name.endsWith('.properties') || name === 'gradlew' || name.endsWith('.cfg')) return 'properties';
  return 'text';
}

export function languageExtension(id: LangId): Extension {
  switch (id) {
    case 'java':
      return java();
    case 'markdown':
      return markdown();
    case 'json':
      return json();
    case 'xml':
      return xml();
    case 'gradle':
      return StreamLanguage.define(groovy);
    case 'kotlin':
      return StreamLanguage.define(kotlin);
    case 'properties':
      return StreamLanguage.define(properties);
    default:
      return [];
  }
}

/** Files the editor can open as text (everything else is offered to the system, or as an image). */
const TEXT_EXT = /\.(java|kt|kts|gradle|md|markdown|json|xml|svg|txt|properties|cfg|yml|yaml|csv|gitignore|pro|html|css|js|ts|sh|bat|ini|toml)$/i;
const TEXT_NAMES = new Set(['gradlew', 'license', 'readme', '.gitignore', '.gitattributes']);
export function isTextPath(path: string): boolean {
  const name = path.split(/[\\/]/).pop() ?? '';
  return TEXT_EXT.test(name) || TEXT_NAMES.has(name.toLowerCase());
}
