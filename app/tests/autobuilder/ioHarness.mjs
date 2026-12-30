// Test helper: loads the file steps of src/autobuilder/files in node with the real store and HTTP code, and stands in for what needs a
// window: the dialogs answer from `ui.answers`, and every question and toast is kept in `ui.log`.
import { registerHooks } from 'node:module';
import '../practice/seasonHooks.mjs';

/** answers: what the next dialogs return, in order (an unexpected dialog throws). */
export const ui = { answers: [], log: [], dismissed: [] };
globalThis.__sendUi = {
  ask(kind, opts) {
    ui.log.push({ kind, ...opts });
    if (!ui.answers.length) throw new Error(`Unexpected dialog: ${kind} ${opts.title ?? ''}`);
    const a = ui.answers.shift();
    return Promise.resolve(typeof a === 'function' ? a() : a);
  },
  notify: (text, kind, opts) => ui.log.push({ kind: 'toast', level: kind, text, ...opts }),
  dismiss: (id) => ui.dismissed.push(id),
};
const js = (src) => `data:text/javascript,${encodeURIComponent(`const ui = globalThis.__sendUi; ${src}`)}`;
const STUBS = {
  '/components/Modal': js(`export const askConfirm = (o) => ui.ask('confirm', o); export const askChoice = (o) => ui.ask('choice', o); export const askText = (o) => ui.ask('text', o);`),
  '/components/toast': js('export const notify = (t, k, o) => ui.notify(t, k, o); export const dismissToast = (id) => ui.dismiss(id);'),
  './SendDialog': js(`export const askSend = (review, save) => ui.ask('send', { review, save });`),
};
registerHooks({
  resolve(specifier, context, next) {
    for (const [end, url] of Object.entries(STUBS)) if (specifier.endsWith(end)) return { url, shortCircuit: true };
    return next(specifier, context);
  },
});
Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });

const steps = ['steps', 'fileText', 'robotFiles', 'storageLocation', 'drafts', 'robotSync', 'robotConfirm', 'saveFiles', 'sendToRobot', 'openLocation', 'fileActions', 'importFiles', 'exportFiles'];
export const io = Object.assign({}, ...(await Promise.all(steps.map((f) => import(`../../src/autobuilder/files/${f}.ts`)))));
export const { useAutoBuilder } = await import('../../src/autobuilder/store.ts');
export const { useRobot } = await import('../../src/robot/store.ts');
