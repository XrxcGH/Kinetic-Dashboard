// The Help page's search (src/pages/docs/search.ts): every word in any order, and title and heading matches first.
// Bundled with esbuild into a fresh OS temp folder (fix19/bundle.mjs).
// Run through the memory guard (tools/lanes/memguard.ps1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { bundle } from './fix19/bundle.mjs';

let M;
let cleanup;
before(async () => {
  const b = await bundle('help-search', ["export { searchDocs, searchWords } from './src/pages/docs/search.ts'; export { docTitle, renderMarkdown, movedGuide, setDomWindow } from './src/pages/docs/markdown.ts';"]);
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
  assert.deepEqual(M.searchWords('Why won’t it connect?'), ['not', 'connect']);
  assert.deepEqual(M.searchWords('how to'), ['how', 'to'], 'small words count when there is nothing else');
  assert.deepEqual(titles([doc('Fix', 'It won’t connect.')], "won't connect?"), ['Fix']);
  assert.deepEqual(M.searchWords('+'), ['+']);
});

test('"wifi" finds "Wi-Fi", and a table\'s marks stay out of the preview', () => {
  const list = [doc('Net', 'Join the robot\'s Wi-Fi.'), doc('Table', '| Check | How |\n|---|:---:|\n| Radio | see the antenna |')];
  assert.deepEqual(titles(list, 'wifi robot'), ['Net']);
  assert.deepEqual(titles(list, 'wi-fi'), ['Net']);
  assert.doesNotMatch(M.searchDocs(list, 'radio')[0].snip, /-{2}|\|/);
});

test('words match from their start, and other endings of a word count', () => {
  const list = [doc('Camera', 'The Limelight picks a tag.'), doc('Hub', 'A red light on the hub. Set kS first. It connects.')];
  assert.deepEqual(titles(list, 'light'), ['Hub']);
  assert.deepEqual(titles(list, 'ks'), ['Hub']);
  assert.deepEqual(titles(list, 'connecting'), ['Hub']);
});

test('a hit names the section to open, also for a match in the text', () => {
  const list = [
    doc('Guide', 'Intro words.\n\n## Set `it` up\n\n```\n## not a heading\n```\n\n## Try it\n\nPress the lever.\n\n## Try it\n\nPress the pedal.'),
  ];
  const hash = (q) => M.searchDocs(list, q)[0].hash;
  assert.equal(hash('set up'), 'set-it-up');
  assert.equal(hash('lever'), 'try-it');
  assert.equal(hash('pedal'), 'try-it-1', 'the second section with that name');
  assert.equal(hash('intro'), undefined, 'before the first section: the top');
  assert.equal(hash('guide'), undefined);
});

// ---------------------------------------------------------------- the real guides

const DOCS = new URL('../../docs/', import.meta.url);
const guides = () =>
  fs
    .readdirSync(DOCS)
    .filter((f) => f.endsWith('.md') && !M.movedGuide(f))
    .map((f) => {
      const text = fs.readFileSync(new URL(f, DOCS), 'utf8');
      return { path: `C:/docs/${f}`, title: M.docTitle(text, f), group: 'app', text };
    });

test('plain questions about a problem find Troubleshooting first', () => {
  const list = guides();
  const questions = [
    "robot won't connect", 'robot wont connect', "won't connect", 'cant connect', 'cannot connect', 'not connecting', 'why does my robot not connect',
    'robot not responding', 'deploy failed', 'build failed', 'gamepad not working', 'firewall',
  ];
  for (const q of questions) assert.equal(titles(list, q)[0], 'Troubleshooting', q);
  const hit = M.searchDocs(list, "robot won't connect")[0];
  assert.equal(hit.hash, 'kinetic-does-not-connect');
  assert.equal(hit.snip, 'Kinetic does not connect');
  for (const q of ['motor backwards', 'rookie', 'migrate']) assert.ok(titles(list, q).length > 0, q);
  for (const q of ['widget', 'how to add a widget']) assert.ok(titles(list, q).includes('Card reference'), q);
  assert.equal(titles(list, 'try without a robot')[0], 'Getting started');
  assert.equal(M.searchDocs(list, 'try without a robot')[0].hash, '5-try-it-without-a-robot');
});

test('plain beginner questions open the section that answers them', () => {
  const list = guides();
  const answers = {
    'troubleshooting#the-robot-keeps-driving-or-does-not-stop': ['robot keeps driving', 'My robot keeps moving!', 'stop the robot', 'how do I stop my robot?', "robot won't stop", 'robot wont stop', 'emergency stop'],
    'getting-started#3-connect': ['how do I connect to the robot', 'How do I connect to the robot?', 'connect to robot'],
    'getting-started#5-try-it-without-a-robot': ['simulator', 'no robot', 'try without a robot'],
    'troubleshooting#possible-brownout': ['battery low', 'low battery'],
    'tuning#a-good-tuning-loop': ['how do I tune pid', 'tune PID', 'pid tuning'],
  };
  for (const [answer, questions] of Object.entries(answers))
    for (const q of questions) {
      const hits = M.searchDocs(list, q);
      const [hit] = hits;
      assert.equal(`${hit.doc.path.replace(/^.*\/|\.md$/g, '')}#${hit.hash}`, answer, q);
      assert.equal(hits.filter((h) => h.doc === hit.doc).length, 1, 'each page once');
    }
  assert.equal(titles(list, 'how do I stop the simulator')[0] === 'Troubleshooting', false);
});

test('the old name "Drive Station" finds OpMode Control first, and says that the name is new', () => {
  const list = guides();
  for (const q of ['drive station', 'Drive Station', 'drivestation', 'drive station page', 'where is the Drive Station?']) {
    const [hit] = M.searchDocs(list, q);
    assert.equal(hit.doc.title, 'OpMode Control', q);
    assert.match(hit.snip, /New name.*Drive Station/, q);
    assert.equal(M.searchDocs(list, q).filter((h) => h.doc === hit.doc).length, 1, 'once');
  }
  assert.equal(titles(list, 'opmode control')[0], 'OpMode Control');
  assert.doesNotMatch(M.searchDocs(list, 'driver station').find((h) => h.doc.title === 'OpMode Control')?.snip ?? '', /New name/, 'the FTC app is not the page');
});

test('the old address of a moved guide points to the new one, and Help lists only the new one', () => {
  assert.equal(M.movedGuide('C:\\Kinetic\\docs\\drive-station.md'), 'C:\\Kinetic\\docs\\opmode-control.md');
  assert.equal(M.movedGuide('/docs/opmode-control.md'), null);
  assert.ok(!guides().some((d) => /drive-station/.test(d.path)));
  const [now, old] = ['opmode-control.md', 'drive-station.md'].map((f) => fs.readFileSync(new URL(f, DOCS), 'utf8'));
  const sections = (s) => [...s.matchAll(/^## (.+?)\r?$/gm)].map((m) => m[1]);
  assert.deepEqual(sections(old), sections(now), 'links to a section still land on it');
});

test('no preview shows HTML or a link address, and every section a hit names is in the page', () => {
  const list = guides();
  M.setDomWindow(new JSDOM('').window);
  try {
    const ids = new Map(list.map((d) => [d.path, new Set(M.renderMarkdown(d.text, d.path).headings.map((h) => h.id))]));
    for (const q of ['wifi', 'kinetic', 'connect', 'battery', 'robot', 'csv', 'test day', 'kS kV', 'tunables', 'camera', 'season', 'usb'])
      for (const { doc: d, snip, hash } of M.searchDocs(list, q)) {
        assert.doesNotMatch(snip ?? '', /<(img|p|a|br|sub)\b|\.md#/, `${q}: ${d.title}`);
        if (hash) assert.ok(ids.get(d.path).has(hash), `${q}: ${d.title}#${hash}`);
      }
  } finally {
    M.setDomWindow(null);
  }
});
