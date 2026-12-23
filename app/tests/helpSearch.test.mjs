// The Help page's search (src/pages/docs/search.ts): every word in any order, and title and heading matches first.
// Bundled with esbuild into a fresh OS temp folder (fix19/bundle.mjs).
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bundle } from './fix19/bundle.mjs';

let M;
let cleanup;
before(async () => {
  const b = await bundle('help-search', ["export { searchDocs, searchWords } from './src/pages/docs/search.ts';"]);
  M = b.mod;
  cleanup = b.cleanup;
});
after(() => cleanup?.());

const doc = (title, text) => ({ path: `C:/docs/${title}.md`, title, group: 'app', text: `# ${title}\n\n${text}` });
const titles = (list, q) => M.searchDocs(list, q).map((h) => h.doc.title);

test('all words must match, in any order; an empty query lists every page in its order', () => {
  const list = [doc('Widgets', 'Draw a graph of the battery.'), doc('Logs', 'A graph of a recording.')];
  assert.deepEqual(titles(list, 'battery graph'), ['Widgets']);
  assert.deepEqual(titles(list, '  '), ['Widgets', 'Logs']);
  assert.deepEqual(titles(list, 'battery camera'), []);
  assert.match(M.searchDocs(list, 'battery graph')[0].snip, /battery/);
});

test('title matches first, then headings, then the phrase, then the words; ties keep the order', () => {
  const list = [
    doc('A', 'The robot log is on the hub. See the log of the robot.'),
    doc('B', 'Open the hub and read its log.'),
    doc('C', '```sh\n## hub log\n```\nThe hub log is here.'),
    doc('D', '## The log on the hub\n\nText.'),
    doc('Hub and log', 'Text.'),
    doc('E', 'A log, then a hub.'),
  ];
  const hits = M.searchDocs(list, 'hub log');
  assert.deepEqual(hits.map((h) => h.doc.title), ['Hub and log', 'D', 'C', 'A', 'B', 'E']);
  assert.equal(hits[0].snip, null);
  assert.equal(hits[1].snip, 'The log on the hub');
});

test('punctuation and quote style do not matter', () => {
  assert.deepEqual(M.searchWords('Why won’t it connect?'), ['why', "won't", 'it', 'connect']);
  assert.deepEqual(titles([doc('Fix', 'It won’t connect.')], "won't connect?"), ['Fix']);
  assert.deepEqual(M.searchWords('+'), ['+']);
});

test('"wifi" finds "Wi-Fi", and a table\'s marks stay out of the preview', () => {
  const list = [doc('Net', 'Join the robot\'s Wi-Fi.'), doc('Table', '| Check | How |\n|---|:---:|\n| Radio | see the antenna |')];
  assert.deepEqual(titles(list, 'wifi robot'), ['Net']);
  assert.deepEqual(titles(list, 'wi-fi'), ['Net']);
  assert.doesNotMatch(M.searchDocs(list, 'radio')[0].snip, /-{2}|\|/);
});
