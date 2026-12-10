// Test helper for the item 9 S14 template.* IPC tests: lets node import electron/ipc/template.ts as it is.  Import this
// file first, then load the module with a dynamic import().
//   - 'electron' resolves to ./electronStub.mjs.
//   - A relative import without an extension tries .ts and /index.ts (the bundler's resolution).
import { registerHooks } from 'node:module';

const STUB = new URL('./electronStub.mjs', import.meta.url).href;
const NOT_FOUND = new Set(['ERR_MODULE_NOT_FOUND', 'ERR_UNSUPPORTED_DIR_IMPORT']);

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'electron') return { url: STUB, shortCircuit: true };
    try {
      return next(specifier, context);
    } catch (e) {
      if (!NOT_FOUND.has(e?.code) || !specifier.startsWith('.')) throw e;
      for (const ext of ['.ts', '/index.ts']) {
        try {
          return next(specifier + ext, context);
        } catch {
          /* try the next one */
        }
      }
      throw e;
    }
  },
});
