import fs from 'node:fs';
import path from 'node:path';
import { APP } from '../options.mjs';

/** What every visit of the Mechanisms page's setup wizard needs, bound to one page. */
export const mechanismWizard = (page) => ({
  /** Waits for the body of a wizard step. */
  body: (id) => page.waitForSelector(`[data-mech-body="${id}"]`, { timeout: 5000 }),
  /** Clicks the element at `sel`; false when it is missing or disabled. */
  click: (sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el || el.disabled) return false;
      el.click();
      return true;
    }, sel),
  /** Shows the cards again that a visit had set aside (data-audit-aside keeps each one's inline style). */
  putBack: () =>
    page
      .evaluate(() =>
        document.querySelectorAll('[data-audit-aside]').forEach((el) => {
          el.setAttribute('style', el.getAttribute('data-audit-aside'));
          el.removeAttribute('data-audit-aside');
        }),
      )
      .catch(() => {}),
});

/** One of the simulator's known-truth runs (tests/fixtures/characterize), as the dev-only hooks of the test cards load it. */
export function fixtureRun(file, card) {
  const f = JSON.parse(fs.readFileSync(path.join(APP, 'tests', 'fixtures', 'characterize', file), 'utf8'));
  return { card, test: f.test, columns: f.columns, rows: f.rows, params: f.params, values: f.result?.values ?? {} };
}
