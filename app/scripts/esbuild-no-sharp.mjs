// esbuild plugin for the CAD worker bundle: resolve 'sharp' to an empty module. glbWrite.ts uses
// @gltf-transform/functions (quantize), which reaches ndarray-pixels and its optional sharp import. Kinetic never
// decodes images there, the installer ships no sharp binary, and sharp's ESM entry throws at load inside a CommonJS
// bundle (createRequire with an empty import.meta), so the worker gets a null stand-in instead.
export const noSharp = {
  name: 'no-sharp',
  setup(b) {
    b.onResolve({ filter: /^sharp$/ }, () => ({ path: 'sharp', namespace: 'no-sharp' }));
    b.onLoad({ filter: /.*/, namespace: 'no-sharp' }, () => ({ contents: 'module.exports = null;', loader: 'js' }));
  },
};
