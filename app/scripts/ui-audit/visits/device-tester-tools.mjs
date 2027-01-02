import { sleep } from '../util.mjs';
import { activeName, simFault, simOp, simState } from '../sim.mjs';
import { withOpModeLock } from '../opmode-lock.mjs';
import { cancelDialog, capture, captureHere, closeDialogs, dismissToasts, settle, step } from '../screen.mjs';
import { TESTER_CARD } from './device-tester.mjs';

/**
 * Hardware page quick wins (a to c), in the deep combos after visitHardware:
 * (1) Copy device report (the clipboard holds the report; its toast), then on the simulator with the tester running
 * (one combo at a time, idle state, no other OpMode): (2) the first motor card in velocity mode with a catalog motor
 * (ticks/s and its RPM), (3) with "Other" and typed counts, (4) Identify on that motor, and (5) the one-line link to the
 * Mechanisms page.  The card goes back to power mode with no motor picked, and the tester is stopped.
 * Then checks d to g: (6) the sign check on a motor card (the launcher when the simulator
 * runs --profile mechanisms, where it must read OK), (7) with the simulator's reversedEncoder fault it must read Reversed
 * (the fault is turned off again), (8) the paired-motor nudge (the lift pair when there is one, which must move
 * together), (9) the servo range finder on the first servo card (quick positions, Mark min and Mark max, the clamp line,
 * a named position, Go limp, the PWM range with its warning), (10) the "Widen the PWM range" confirmation (cancelled),
 * and (11) the strip charts with device readings at 5 Hz (position, velocity, and current).  The marks, the named position,
 * the fault, and the monitor are put back.
 */
export async function visitHardwareQuickWins(page, combo, p) {
  await step(combo, p, 'Copy device report', async () => {
    await closeDialogs(page);
    await dismissToasts(page);
    // the page's clipboard write is caught in the page (the laptop's own clipboard is left alone)
    await page.evaluate(() => {
      window.__auditClip = null;
      Object.defineProperty(navigator.clipboard, 'writeText', {
        configurable: true,
        value: (t) => {
          window.__auditClip = String(t);
          return Promise.resolve();
        },
      });
    });
    try {
      const ok = await page.evaluate(() => {
        const b = [...document.querySelectorAll('main.page button')].find((x) => (x.textContent || '').trim() === 'Copy device report');
        if (!b) return null;
        b.scrollIntoView({ block: 'center' });
        if (b.disabled) return 'disabled';
        b.click();
        return 'clicked';
      });
      if (!ok) throw new Error('No "Copy device report" button on the Hardware page');
      if (ok === 'clicked') {
        const text = await page.waitForFunction(() => window.__auditClip, { timeout: 3000 }).then(
          (h) => h.jsonValue(),
          () => null,
        );
        if (!text || !text.startsWith('Kinetic device report\n')) throw new Error('Copy device report did not copy the device report');
        await page.waitForSelector('[class*="toast"]', { timeout: 3000 }).catch(() => {});
      }
    } finally {
      await page.evaluate(() => delete navigator.clipboard.writeText).catch(() => {});
    }
    await settle(page, 300);
    await captureHere(page, combo, p, 'Copy device report');
    await dismissToasts(page);
  });
  if (combo.conn !== 'connected' || combo.run) return;
  await withOpModeLock(async () => {
    const st = await simState();
    const tester = (st?.opmodes || []).find((o) => /device tester/i.test(o.name));
    if (!tester || activeName(st?.state)) return;
    const motorCard = `${TESTER_CARD} .sp-dev[data-audit-quick]`;
    let started = false;
    try {
      const ok = await step(combo, p, 'Device Tester: velocity mode', async () => {
        await simOp('init', tester.name);
        started = true;
        await sleep(400);
        await simOp('start', tester.name);
        await page.waitForFunction((s) => !!document.querySelector(`${s} .badge.ok`), { timeout: 6000 }, TESTER_CARD);
        const marked = await page.evaluate((s) => {
          const c = [...document.querySelectorAll(`${s} .sp-dev`)].find((x) => x.querySelector('.badge')?.textContent.trim() === 'Motor' && x.querySelector('[role="radiogroup"]'));
          if (!c) return false;
          c.setAttribute('data-audit-quick', '1');
          [...c.querySelectorAll('[role="radio"]')].find((b) => b.textContent.trim() === 'Velocity')?.click();
          return true;
        }, TESTER_CARD);
        if (!marked) throw new Error('No motor card with a Power / Velocity choice in the Device Tester');
        await page.waitForSelector(`${motorCard} select`, { timeout: 3000 });
        const first = await page.evaluate((s) => document.querySelector(`${s} select optgroup option`)?.value ?? null, motorCard);
        if (!first) throw new Error('The motor picker lists no catalog motors');
        await page.select(`${motorCard} select`, first);
        await page.waitForFunction((s) => /RPM/.test(document.querySelector(`${s} .sp-dev-rpm`)?.textContent || ''), { timeout: 3000 }, motorCard);
        await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), motorCard);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: velocity mode');
      });
      if (!ok) return;
      await step(combo, p, 'Device Tester: velocity, Other motor', async () => {
        await page.select(`${motorCard} select`, 'other');
        await page.waitForSelector(`${motorCard} .sp-dev-cpr`, { timeout: 3000 });
        await page.evaluate((s) => {
          const el = document.querySelector(`${s} .sp-dev-cpr`);
          el.focus();
          el.select();
        }, motorCard);
        await page.keyboard.type('28');
        await page.keyboard.press('Enter');
        await page.waitForFunction((s) => /RPM$/.test((document.querySelector(`${s} .sp-dev-rpm`)?.textContent || '').trim()), { timeout: 3000 }, motorCard);
        await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), motorCard);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: velocity, Other motor');
      });
      await step(combo, p, 'Device Tester: Identify', async () => {
        // the 0.1 A limit an earlier step typed would trip the guard on the nudge: the tester's default first
        const field = await page.evaluate((s) => {
          const el = document.querySelector(`${s} .sp-limit-input`);
          if (!el) return false;
          el.focus();
          el.select();
          return true;
        }, TESTER_CARD);
        if (field) {
          await page.keyboard.type('8');
          await page.keyboard.press('Enter');
          await sleep(300);
        }
        const clicked = await page.evaluate((s) => {
          const b = document.querySelector(`${s} .sp-identify`);
          if (!b || b.disabled) return false;
          b.click();
          return true;
        }, motorCard);
        if (!clicked) throw new Error('The motor card’s Identify button is missing or disabled while the tester runs');
        await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), motorCard);
        await sleep(120);
        await captureHere(page, combo, p, 'Device Tester: Identify');
        await page.waitForFunction((s) => !document.querySelector(`${s} .sp-identify.busy`), { timeout: 3000 }, motorCard);
      });
      await step(combo, p, 'Device Tester: Mechanisms link', async () => {
        if (!(await page.evaluate((s) => {
          const el = document.querySelector(`${s} .sp-mech-link`);
          el?.scrollIntoView({ block: 'center' });
          return !!el;
        }, TESTER_CARD)))
          throw new Error('No Mechanisms page link in the Device Tester');
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: Mechanisms link');
      });
      const signCard = `${TESTER_CARD} .sp-dev[data-audit-sign]`;
      /** Clicks the button with this text inside `sel`; false when it is missing or disabled. */
      const clickIn = (sel, text) =>
        page.evaluate(
          (s, t) => {
            const b = [...document.querySelectorAll(`${s} button`)].find((x) => (x.textContent || '').replace(/\s+/g, ' ').trim() === t);
            if (!b || b.disabled) return false;
            b.click();
            return true;
          },
          sel,
          text,
        );
      /** Waits for a check result badge (not "Checking…") inside `sel` and returns its word. */
      const resultWord = (sel) =>
        page
          .waitForFunction(
            (s) => {
              const b = document.querySelector(`${s} .sp-check-result .badge`);
              return b && !b.classList.contains('off') ? b.textContent.replace(/\s+/g, ' ').trim() : null;
            },
            { timeout: 4000 },
            sel,
          )
          .then((h) => h.jsonValue());
      let signName = null;
      const signed = await step(combo, p, 'Device Tester: sign check', async () => {
        signName = await page.evaluate((s) => {
          const name = (c) => c.querySelector('.sp-dev-name')?.textContent.trim();
          const cards = [...document.querySelectorAll(`${s} .sp-dev`)].filter((c) => [...c.querySelectorAll('button')].some((b) => (b.textContent || '').trim() === 'Sign check'));
          const c = cards.find((x) => name(x) === 'launcher') || cards[0];
          if (!c) return null;
          c.setAttribute('data-audit-sign', '1');
          return name(c);
        }, TESTER_CARD);
        if (!signName) throw new Error('No motor card with a Sign check button in the Device Tester');
        if (!(await clickIn(signCard, 'Sign check'))) throw new Error(`The Sign check button of ${signName} is disabled while the tester runs`);
        const word = await resultWord(signCard);
        if (signName === 'launcher' && word !== '✓ OK') throw new Error(`Sign check of launcher on the simulator read "${word}", expected OK`);
        await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), signCard);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: sign check');
      });
      if (signed && signName === 'launcher') {
        await step(combo, p, 'Device Tester: sign check, reversed encoder', async () => {
          const r = await simFault('reversedEncoder', true);
          if (!r?.result?.ok) return; // a simulator without the mechanism faults: nothing to show
          try {
            await sleep(300);
            if (!(await clickIn(signCard, 'Sign check'))) throw new Error('The Sign check button is disabled after the first check');
            const word = await resultWord(signCard);
            if (word !== '⇄ Reversed') throw new Error(`Sign check with a reversed encoder read "${word}", expected Reversed`);
            await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), signCard);
            await settle(page, 300);
            await captureHere(page, combo, p, 'Device Tester: sign check, reversed encoder');
          } finally {
            await simFault('reversedEncoder', false);
          }
        });
      }
      const pair = `${TESTER_CARD} [data-pair-nudge]`;
      await step(combo, p, 'Device Tester: paired motors', async () => {
        const picked = await page.evaluate((s) => {
          const labels = [...document.querySelectorAll(`${s} .sp-pair-motor`)];
          if (labels.length < 2) return null;
          const name = (l) => l.querySelector('.mono')?.textContent.trim();
          const lift = ['liftLeft', 'liftRight'].map((n) => labels.find((l) => name(l) === n));
          const two = lift.every(Boolean) ? lift : labels.slice(0, 2);
          for (const l of two) if (!l.querySelector('input').checked) l.querySelector('input').click();
          return two.map(name);
        }, TESTER_CARD);
        if (!picked) return; // fewer than two motors: no pair nudge
        await page.waitForFunction((s) => !document.querySelector(`${s} .sp-pair-go`)?.disabled, { timeout: 3000 }, pair);
        if (!(await clickIn(pair, 'Nudge both'))) throw new Error('Nudge both stays disabled with two motors picked');
        const word = await resultWord(pair);
        if (picked.join() === 'liftLeft,liftRight' && word !== '✓ Together') throw new Error(`The lift pair nudge read "${word}", expected Together`);
        await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), pair);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: paired motors');
      });
      const servoCard = `${TESTER_CARD} .sp-dev[data-audit-servo]`;
      let servoName = null;
      await step(combo, p, 'Device Tester: servo range finder', async () => {
        servoName = await page.evaluate((s) => {
          const all = [...document.querySelectorAll(`${s} .sp-dev`)].filter((c) => c.querySelector('[data-servo-range]'));
          const c = all.find((x) => x.querySelector('[data-servo-range="wrist"]')) || all[0];
          if (!c) return null;
          c.setAttribute('data-audit-servo', '1');
          return c.querySelector('[data-servo-range]').getAttribute('data-servo-range');
        }, TESTER_CARD);
        if (!servoName) return; // no positional servo in this configuration
        const mark = async (q, which) => {
          if (!(await clickIn(`${servoCard} [aria-label="${servoName} quick positions"]`, q))) throw new Error(`The ${q} quick position of ${servoName} is disabled`);
          await sleep(200);
          if (!(await clickIn(servoCard, which))) throw new Error(`${which} is disabled after a quick position`);
        };
        await mark('0.25', 'Mark min');
        await mark('0.75', 'Mark max');
        await clickIn(`${servoCard} [aria-label="${servoName} fine jog"]`, '+0.005');
        await page.waitForFunction((s) => /Clamped: every command stays from 0\.250 to 0\.750/.test(document.querySelector(s)?.textContent || ''), { timeout: 3000 }, servoCard);
        await page.evaluate((s) => {
          const d = document.querySelector(`${s} details.srf-more`);
          if (d) d.open = true;
        }, servoCard);
        await page.focus(`${servoCard} .srf-add input`);
        await page.keyboard.type('open');
        await page.keyboard.press('Enter');
        await page.waitForFunction((s) => [...document.querySelectorAll(`${s} .srf-preset-name`)].some((x) => x.textContent.trim() === 'OPEN'), { timeout: 3000 }, servoCard);
        if (!(await clickIn(servoCard, 'Go limp (PWM off)'))) throw new Error('Go limp is disabled while the tester runs');
        await page.waitForFunction((s) => /PWM is off: the servo is limp/.test(document.querySelector(s)?.textContent || ''), { timeout: 3000 }, servoCard);
        await page.evaluate((s) => {
          const d = document.querySelector(`${s} details.srf-pwm`);
          if (d) d.open = true;
          document.querySelector(s)?.scrollIntoView({ block: 'start' });
        }, servoCard);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: servo range finder');
        await page.evaluate((s) => document.querySelector(`${s} .srf-pwm`)?.scrollIntoView({ block: 'center' }), servoCard);
        await settle(page, 200);
        await captureHere(page, combo, p, 'Device Tester: servo range finder, PWM range');
      });
      if (servoName) {
        await step(combo, p, 'Dialog: Widen the PWM range', async () => {
          const field = async (sel, v) => {
            await page.evaluate((s) => {
              const el = document.querySelector(s);
              el.focus();
              el.select();
            }, sel);
            await page.keyboard.type(v);
          };
          const inputs = `${servoCard} .srf-pwm .srf-us`;
          await page.evaluate((s) => [...document.querySelectorAll(s)].forEach((el, i) => el.setAttribute('data-audit-us', String(i))), inputs);
          await field(`${inputs}[data-audit-us="0"]`, '500');
          await field(`${inputs}[data-audit-us="1"]`, '2500');
          if (!(await clickIn(`${servoCard} .srf-pwm`, 'Apply the range'))) throw new Error('Apply the range is disabled for 500 to 2,500 µs');
          await page.waitForSelector('[aria-modal="true"]', { timeout: 3000 });
          await settle(page, 300);
          await capture(page, combo, p, 'Dialog: Widen the PWM range', { shotAlways: true });
          await cancelDialog(page); // the usual range stays
        });
      }
      await step(combo, p, 'Device Tester: strip charts', async () => {
        // device readings at 5 Hz: the monitor sends the current too, so the motor cards show their current strip (the
        // switch and the rate are disabled while the robot answers, so each waits for the other)
        const monitorSwitch = 'main.page .page-header [role="switch"]';
        const idle = () => page.waitForFunction((s) => !document.querySelector(s)?.disabled, { timeout: 15000 }, monitorSwitch);
        await idle();
        await page.evaluate((s) => {
          const sw = document.querySelector(s);
          if (sw && !sw.checked) sw.click();
        }, monitorSwitch);
        await page.waitForFunction((s) => document.querySelector(s)?.checked && !document.querySelector(s).disabled, { timeout: 15000 }, monitorSwitch);
        await page.select('select[aria-label="Device readings rate"]', '5');
        await idle();
        const card = signName ? signCard : `${TESTER_CARD} .sp-dev`;
        await page.waitForFunction((s) => document.querySelectorAll(`${s} .sp-dev-strip canvas`).length > 0, { timeout: 15000 }, card);
        await sleep(1500); // a little history
        await page.evaluate((s) => document.querySelector(`${s} .sp-dev-strip`)?.scrollIntoView({ block: 'center' }), card);
        await settle(page, 300);
        await captureHere(page, combo, p, 'Device Tester: strip charts');
      });
    } finally {
      // back to power mode with no motor picked (saved per device on this laptop)
      await page
        .evaluate((s) => {
          const c = document.querySelector(s);
          if (!c) return;
          [...c.querySelectorAll('[role="radio"]')].find((b) => b.textContent.trim() === 'Power')?.click();
          c.removeAttribute('data-audit-quick');
          for (const k of Object.keys(localStorage)) if (k.startsWith('kinetic.hw.motorModel.') || k.startsWith('kinetic.hw.driveMode.')) localStorage.removeItem(k);
        }, motorCard)
        .catch(() => {});
      // no marks or named positions left on this laptop, the device readings off at their usual rate
      const monitorOff = async () => {
        const sw = 'main.page .page-header [role="switch"]';
        const idle = () => page.waitForFunction((s) => !document.querySelector(s)?.disabled, { timeout: 4000 }, sw);
        await idle();
        await page.select('select[aria-label="Device readings rate"]', '10');
        await idle();
        await page.evaluate((s) => {
          const el = document.querySelector(s);
          if (el && el.checked) el.click();
        }, sw);
        await idle();
      };
      await page
        .evaluate(() => {
          for (const k of Object.keys(localStorage)) if (k.startsWith('kinetic.hw.servoRange.')) localStorage.removeItem(k);
          for (const el of document.querySelectorAll('[data-audit-sign], [data-audit-servo]')) el.removeAttribute(el.hasAttribute('data-audit-sign') ? 'data-audit-sign' : 'data-audit-servo');
        })
        .catch(() => {});
      await monitorOff().catch(() => {});
      if (started) {
        await simOp('stop', tester.name).catch(() => {});
        await page.waitForFunction((s) => !document.querySelector(`${s} .badge.ok`), { timeout: 4000 }, TESTER_CARD).catch(() => {});
      }
    }
  }, page);
}
