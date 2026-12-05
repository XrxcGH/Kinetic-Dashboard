// Code Editor previews: file kinds, MIME types, zoom steps, sizes, and the Export PDF document.  Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DOC_CSS, DOC_ZOOM_STEPS, IMAGE_ZOOM_STEPS, PAGE_WIDTH_PX, clampZoom, escapeHtml, extOf, fileNameOf, fitScale, fitWidthZoom,
  formatBytes, formatZoom, imageMime, isImagePath, isMarkdownPath, isSvgPath, localUrlsToFileUrls, pdfDefaultPath,
  pdfDocumentHtml, pdfFileName, pixelatedAt, renderDelayMs, wheelZoom, zoomInStep, zoomOutStep,
} from '../../src/pages/editor/previewLogic.ts';

test('image MIME types by extension, case-insensitive', () => {
  assert.equal(imageMime('C:\\a\\logo.png'), 'image/png');
  assert.equal(imageMime('/x/photo.JPG'), 'image/jpeg');
  assert.equal(imageMime('photo.jpeg'), 'image/jpeg');
  assert.equal(imageMime('anim.gif'), 'image/gif');
  assert.equal(imageMime('a.webp'), 'image/webp');
  assert.equal(imageMime('a.bmp'), 'image/bmp');
  assert.equal(imageMime('favicon.ico'), 'image/x-icon');
  assert.equal(imageMime('field.svg'), 'image/svg+xml');
  assert.equal(imageMime('Robot.java'), null);
  assert.equal(imageMime('png'), null);
  assert.equal(imageMime('.png'), null, 'a dotfile has no extension');
  assert.equal(imageMime('C:\\folder.png\\file'), null, 'the extension comes from the file name only');
});

test('file kinds', () => {
  assert.ok(isImagePath('a/b/c.PNG'));
  assert.ok(!isImagePath('a/b/c.txt'));
  assert.ok(isSvgPath('x.SVG'));
  assert.ok(!isSvgPath('x.png'));
  for (const p of ['README.md', 'notes.MD', 'a.markdown', 'b.mdown', 'c.mkd']) assert.ok(isMarkdownPath(p), p);
  for (const p of ['md', 'a.mdx', 'a.txt', '.md']) assert.ok(!isMarkdownPath(p), p);
  assert.equal(extOf('C:\\dir.v2\\Makefile'), '');
  assert.equal(fileNameOf('C:\\a/b\\c.md'), 'c.md');
});

test('PDF file names sit next to the Markdown file', () => {
  assert.equal(pdfFileName('C:\\docs\\Setup Guide.md'), 'Setup Guide.pdf');
  assert.equal(pdfFileName('/x/notes.v2.markdown'), 'notes.v2.pdf');
  assert.equal(pdfFileName('/x/README'), 'README.pdf');
  assert.equal(pdfDefaultPath('C:\\docs\\guide.md'), 'C:\\docs\\guide.pdf');
  assert.equal(pdfDefaultPath('/home/t/guide.md'), '/home/t/guide.pdf');
  assert.equal(pdfDefaultPath('guide.md'), 'guide.pdf');
});

test('byte sizes and zoom labels', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(812), '812 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(14540), '14.2 KB');
  assert.equal(formatBytes(150 * 1024), '150 KB');
  assert.equal(formatBytes(3.4 * 1024 * 1024), '3.4 MB');
  assert.equal(formatBytes(-1), '');
  assert.equal(formatZoom(1), '100%');
  assert.equal(formatZoom(1.25), '125%');
  assert.equal(formatZoom(0.333), '33%');
  assert.equal(formatZoom(0.001), '1%');
});

test('zoom steps are sorted, include 100%, and step from any value', () => {
  for (const steps of [DOC_ZOOM_STEPS, IMAGE_ZOOM_STEPS]) {
    assert.ok(steps.includes(1));
    for (let i = 1; i < steps.length; i++) assert.ok(steps[i] > steps[i - 1]);
    assert.equal(zoomInStep(steps[steps.length - 1], steps), steps[steps.length - 1], 'stays at the top');
    assert.equal(zoomOutStep(steps[0], steps), steps[0], 'stays at the bottom');
  }
  assert.equal(zoomInStep(1, IMAGE_ZOOM_STEPS), 1.5);
  assert.equal(zoomOutStep(1, IMAGE_ZOOM_STEPS), 0.75);
  // A fit-to-window scale between steps goes to the neighboring step, never stays put.
  assert.equal(zoomInStep(0.42, IMAGE_ZOOM_STEPS), 0.5);
  assert.equal(zoomOutStep(0.42, IMAGE_ZOOM_STEPS), 0.33);
  assert.equal(zoomInStep(0.67, DOC_ZOOM_STEPS), 0.75);
});

test('clampZoom and wheelZoom stay in range', () => {
  assert.equal(clampZoom(100, IMAGE_ZOOM_STEPS), 20);
  assert.equal(clampZoom(0.0001, IMAGE_ZOOM_STEPS), 0.05);
  assert.equal(clampZoom(NaN, IMAGE_ZOOM_STEPS), 1);
  assert.equal(clampZoom(-2, DOC_ZOOM_STEPS), 1);
  const up = wheelZoom(1, -100, IMAGE_ZOOM_STEPS);
  const down = wheelZoom(1, 100, IMAGE_ZOOM_STEPS);
  assert.ok(Math.abs(up - 1.2) < 1e-9, String(up));
  assert.ok(Math.abs(down - 1 / 1.2) < 1e-9, String(down));
  assert.equal(wheelZoom(20, -100, IMAGE_ZOOM_STEPS), 20);
  assert.ok(wheelZoom(1, -100000, IMAGE_ZOOM_STEPS) <= 1.2 ** 3 + 1e-9, 'one huge wheel event is capped');
});

test('fit to window shrinks large images and keeps small ones at 100%', () => {
  assert.equal(fitScale(100, 50, 800, 600), 1);
  assert.equal(fitScale(1600, 600, 800, 600), 0.5);
  assert.equal(fitScale(800, 1200, 800, 600), 0.5);
  assert.equal(fitScale(0, 10, 800, 600), 1);
  assert.equal(fitScale(100, 100, 0, 0), 1);
});

test('pixelated rendering only for raster images past 200%', () => {
  assert.equal(pixelatedAt(2, false), false);
  assert.equal(pixelatedAt(3, false), true);
  assert.equal(pixelatedAt(8, true), false);
});

test('fit width zoom fills the scroller and stays in range', () => {
  assert.equal(fitWidthZoom(PAGE_WIDTH_PX + 48, 24), 1);
  assert.equal(fitWidthZoom(0, 24), 1);
  assert.equal(fitWidthZoom(100, 24), DOC_ZOOM_STEPS[0]);
  assert.equal(fitWidthZoom(100000, 24), DOC_ZOOM_STEPS[DOC_ZOOM_STEPS.length - 1]);
});

test('render delay: immediate for short text, 150 ms for large text', () => {
  assert.equal(renderDelayMs(500), 0);
  assert.equal(renderDelayMs(200_000), 150);
});

test('local image URLs become file URLs for the PDF window', () => {
  const html = '<img src="kinetic-file://local/C:/docs/img/a%20b.png"><img src="https://x.org/k.png"><img src="kinetic-file://local/home/t/b.png">';
  assert.equal(
    localUrlsToFileUrls(html, 'kinetic-file'),
    '<img src="file:///C:/docs/img/a%20b.png"><img src="https://x.org/k.png"><img src="file:///home/t/b.png">',
  );
  assert.equal(localUrlsToFileUrls('a.b://local/x', 'a.b'), 'file:///x', 'the scheme is matched literally');
  assert.equal(localUrlsToFileUrls('axb://local/x', 'a.b'), 'axb://local/x');
});

test('the PDF document is complete, escaped, scriptless, and printable', () => {
  const html = pdfDocumentHtml('Setup <Guide> & "Notes"', '<h1>Hi</h1><p>Body</p>');
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<head>/, 'htmlToPdf adds its <base> right after <head>');
  assert.match(html, /<meta charset="utf-8">/);
  assert.match(html, /<title>Setup &lt;Guide&gt; &amp; &quot;Notes&quot;<\/title>/);
  assert.match(html, /<article class="ed-md-doc">\s*<h1>Hi<\/h1><p>Body<\/p>\s*<\/article>/);
  assert.match(html, /@page \{ size: Letter;/);
  assert.match(html, /@media print/);
  assert.ok(html.includes(DOC_CSS), 'same paper look as the preview');
  assert.ok(!/<script/i.test(html));
  assert.match(html, /<\/html>\s*$/);
});

test('escapeHtml', () => {
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

// WCAG relative luminance contrast, to keep the paper colors in DOC_CSS at AA (4.5:1) on their backgrounds.
function lum(hex) {
  const c = hex.replace('#', '').match(/../g).map((h) => parseInt(h, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

test('paper text colors meet WCAG AA on their backgrounds', () => {
  const pairs = [
    ['#1d1828', '#ffffff'], // body text
    ['#15111e', '#ffffff'], // headings
    ['#4a4358', '#ffffff'], // h5/h6, empty note
    ['#5a3d80', '#ffffff'], // links, list markers
    ['#3e2a5a', '#ffffff'], // link hover
    ['#5a3d80', '#f7f4fb'], // a link inside a blockquote
    ['#1d1828', '#f3f0f8'], // inline code
    ['#1d1828', '#f6f4f9'], // code block
    ['#3a3347', '#f7f4fb'], // blockquote
    ['#2c2439', '#f2eef8'], // table header
    ['#1d1828', '#ffe9a8'], // mark
    ['#2c2439', '#f6f4f9'], // kbd
  ];
  for (const [fg, bg] of pairs) {
    assert.ok(DOC_CSS.includes(fg) && DOC_CSS.includes(bg), `${fg} / ${bg} used in DOC_CSS`);
    assert.ok(contrast(fg, bg) >= 4.5, `${fg} on ${bg}: ${contrast(fg, bg).toFixed(2)}`);
  }
});
