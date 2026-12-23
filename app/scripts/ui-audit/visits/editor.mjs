import { runNotes } from '../run.mjs';
import { capture, closeDialogs, desktopOnly, settle, step } from '../screen.mjs';

/**
 * Code Editor, every combo: (1) a Java file opened from the Explorer tree (the first .java file it shows; the tree
 * opens the TeamCode package on the first visit), (2) the Outline and Problems side panels, Search with the query
 * "class", and the Explorer again, (3) the project's top README.md opened from the tree, in the Split and Document
 * views, (4) Go to file (Ctrl+P) with a query, (5) an SVG picture opened through Go to file, and (6) the Output panel,
 * shown from the status bar and hidden again.  The editor needs the desktop bridge and a project folder: in a plain
 * browser the page shows its desktop-only fallback and the steps are skipped, with a note; so is a step whose file the
 * project does not have.
 */
export async function visitEditor(page, combo, p) {
  // The workbench loads on the first visit (CodeMirror is large): wait for it, or for a fallback.
  await page
    .waitForFunction(() => !!document.querySelector('main.page .ed-page') || /Desktop app only|Open your project first/.test(document.querySelector('main.page')?.textContent || ''), { timeout: 15000 })
    .catch(() => {});
  if (!(await page.$('main.page .ed-page'))) {
    runNotes.add(
      (await desktopOnly(page))
        ? 'The Code Editor steps were skipped: the page showed its desktop-only fallback (a plain browser has no desktop bridge).'
        : 'The Code Editor steps were skipped: the workbench did not open (no project folder?).',
    );
    return;
  }
  /** Shows a side panel by its activity button (left open when it already shows). */
  const side = (name) =>
    page.evaluate((n) => {
      const b = [...document.querySelectorAll('.ed-activity-btn')].find((x) => (x.getAttribute('aria-label') || '').startsWith(n));
      if (!b) return false;
      if (b.getAttribute('aria-pressed') !== 'true') b.click();
      return true;
    }, name);
  const showSide = async (name) => {
    if (!(await side(name))) throw new Error(`No ${name} button in the editor's activity bar`);
    await page.waitForFunction((n) => document.querySelector('aside.ed-side')?.getAttribute('aria-label') === n, { timeout: 3000 }, name);
  };
  /** Clicks the tree item whose path matches (the first in tree order, or the shortest path); its path, or null. */
  const treeOpen = (re, { shortest = false } = {}) =>
    page.evaluate(
      (s, short) => {
        const rx = new RegExp(s, 'i');
        const hits = [...document.querySelectorAll('.ed-tree [role="treeitem"][data-path]')].filter((x) => rx.test(x.getAttribute('data-path') || ''));
        if (short) hits.sort((a, b) => a.getAttribute('data-path').length - b.getAttribute('data-path').length);
        hits[0]?.click();
        return hits[0] ? hits[0].getAttribute('data-path') : null;
      },
      re.source,
      shortest,
    );
  const activeIs = (re) => page.waitForFunction((s) => new RegExp(s, 'i').test(document.querySelector('.ed-tab.active')?.getAttribute('title') || ''), { timeout: 8000 }, re.source);
  const mdView = (label) =>
    page.evaluate((l) => {
      const b = [...document.querySelectorAll('[role="radiogroup"][aria-label="Markdown view"] [role="radio"]')].find((x) => x.textContent.trim() === l);
      b?.click();
      return !!b;
    }, label);
  /** Opens Go to file with Ctrl+P (the page's shortcut) and types the query; resolves once the list is read. */
  const quickOpen = async (query) => {
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyP');
    await page.keyboard.up('Control');
    await page.waitForSelector('.ed-quick-input', { timeout: 3000 });
    await page.type('.ed-quick-input', query);
    await page.waitForFunction(() => !/Listing files/.test(document.querySelector('.ed-quick-list')?.textContent || ''), { timeout: 8000 });
  };

  let java = null;
  try {
    await step(combo, p, 'Java file', async () => {
      await showSide('Explorer');
      await page.waitForSelector('.ed-tree [role="treeitem"]', { timeout: 8000 });
      // The first visit opens the TeamCode package a level at a time: give it a moment to show its files.
      await page.waitForFunction(() => [...document.querySelectorAll('.ed-tree [data-path]')].some((x) => /\.java$/i.test(x.getAttribute('data-path') || '')), { timeout: 5000 }).catch(() => {});
      java = await treeOpen(/\.java$/);
      if (!java) {
        runNotes.add('The Code Editor Java steps were skipped: the Explorer showed no .java file.');
        return;
      }
      await activeIs(/\.java$/);
      await page.waitForSelector('#ed-content .cm-editor', { timeout: 8000 });
      await settle(page, 700); // the live checks run 300 ms after the text settles
      await capture(page, combo, p, 'Java file', { shotAlways: true });
    });
    if (java) {
      for (const name of ['Outline', 'Problems']) {
        await step(combo, p, name, async () => {
          await showSide(name);
          await settle(page, 400);
          await capture(page, combo, p, name, { shotAlways: true });
        });
      }
    }
    await step(combo, p, 'Search: class', async () => {
      await showSide('Search');
      const box = 'aside.ed-side .ed-search-box input';
      await page.waitForSelector(box, { timeout: 3000 });
      await page.click(box, { clickCount: 3 });
      await page.type(box, 'class');
      await page.waitForFunction(() => !!document.querySelector('.ed-results li'), { timeout: 8000 }).catch(() => {});
      await settle(page, 400);
      await capture(page, combo, p, 'Search: class', { shotAlways: true });
    });
    await step(combo, p, 'Explorer', async () => {
      await showSide('Explorer');
      await settle(page, 300);
      await capture(page, combo, p, 'Explorer', { shotAlways: true });
    });

    let readme = null;
    await step(combo, p, 'Markdown: Split', async () => {
      readme = await treeOpen(/[\\/]readme\.md$/, { shortest: true });
      if (!readme) {
        runNotes.add('The Code Editor Markdown steps were skipped: the Explorer showed no README.md.');
        return;
      }
      await activeIs(/readme\.md$/);
      await page.waitForSelector('[role="radiogroup"][aria-label="Markdown view"]', { timeout: 5000 });
      await mdView('Split');
      await page.waitForSelector('#ed-content.split', { timeout: 3000 });
      await settle(page, 600); // pictures in the preview
      await capture(page, combo, p, 'Markdown: Split', { shotAlways: true });
    });
    if (readme) {
      await step(combo, p, 'Markdown: Document', async () => {
        await mdView('Document');
        await page.waitForFunction(() => !document.querySelector('#ed-content.split') && !document.querySelector('#ed-content .cm-editor'), { timeout: 3000 });
        await settle(page, 500);
        await capture(page, combo, p, 'Markdown: Document', { shotAlways: true });
        await mdView('Split'); // the default view again
      });
    }

    await step(combo, p, 'Dialog: Go to file', async () => {
      await quickOpen('java');
      await settle(page, 300);
      await capture(page, combo, p, 'Dialog: Go to file', { shotAlways: true });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.ed-quick'), { timeout: 3000 });
    });

    await step(combo, p, 'Image (SVG)', async () => {
      await quickOpen('.svg');
      if (!(await page.$('.ed-quick-list [role="option"]'))) {
        await page.keyboard.press('Escape');
        runNotes.add('The Code Editor "Image (SVG)" step was skipped: the project has no .svg file.');
        return;
      }
      await page.keyboard.press('Enter');
      await activeIs(/\.svg$/);
      await page.waitForSelector('#ed-content .ed-img', { timeout: 5000 });
      await settle(page, 500);
      await capture(page, combo, p, 'Image (SVG)', { shotAlways: true });
    });

    await step(combo, p, 'Output panel', async () => {
      // with the Java file in front (its editor shares the column with the panel)
      if (java) await page.evaluate((jp) => [...document.querySelectorAll('.ed-tab')].find((x) => x.getAttribute('title') === jp)?.click(), java);
      const output = (want) =>
        page.evaluate((w) => {
          const b = [...document.querySelectorAll('.ed-status button[aria-pressed]')].find((x) => /Output/.test(x.textContent || ''));
          if (b && (b.getAttribute('aria-pressed') === 'true') !== w) b.click();
          return !!b;
        }, want);
      if (!(await output(true))) throw new Error('No Output button in the editor status bar');
      await page.waitForSelector('.ed-output', { timeout: 3000 });
      await settle(page, 400);
      await capture(page, combo, p, 'Output panel', { shotAlways: true });
      await output(false);
    });
  } finally {
    await closeDialogs(page);
    await side('Explorer').catch(() => {});
  }
}
