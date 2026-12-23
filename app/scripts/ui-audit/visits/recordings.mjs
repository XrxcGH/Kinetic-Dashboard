import { settle } from '../screen.mjs';

/** What every visit of the Logs page's recording viewer needs, bound to one page. */
export const recordingViewer = (page) => ({
  /** Chooses the tab whose text contains `name` (any case); false when there is none. */
  clickTab: (name) =>
    page.evaluate((n) => {
      const t = [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => (x.textContent || '').toLowerCase().includes(n.toLowerCase()));
      t?.click();
      return !!t;
    }, name),
  /** The text of the selected tab, to choose it again afterwards ('' when there is none). */
  selectedTab: () =>
    page
      .evaluate(() => [...document.querySelectorAll('main.page [role="tablist"] [role="tab"]')].find((x) => x.getAttribute('aria-selected') === 'true')?.textContent?.trim() || '')
      .catch(() => ''),
  /** Opens a file through "Open file…" (the browser's file chooser) and waits for `waitFor` in the viewer. */
  openFile: async (file, waitFor) => {
    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: 5000 }),
      page.evaluate(() => [...document.querySelectorAll('main.page button')].find((x) => /open file/i.test(x.textContent || ''))?.click()),
    ]);
    await chooser.accept([file]);
    await page.waitForSelector(waitFor, { timeout: 8000 });
  },
  /** Goes back to the list of recordings (nothing happens without an open viewer). */
  closeViewer: async () => {
    await page
      .evaluate(() => [...document.querySelectorAll('.rec-viewer button')].find((x) => /all recordings/i.test(x.textContent || ''))?.click())
      .catch(() => {});
    await settle(page, 200);
  },
});
