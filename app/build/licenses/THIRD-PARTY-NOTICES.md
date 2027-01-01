# Third-party notices

Kinetic is licensed under the Apache License 2.0. Its LICENSE and NOTICE files are at the root of the Kinetic source,
and the installed app ships them next to this file. Kinetic ships with the open-source packages below, which keep their
own licenses. This file lists the packages added for the Robot 3D viewer and CAD import and for the Pedro Pathing
AutoTune bridge, the FIRST match sounds, the fallback voice of the practice match sounds, lazy-val, whose package has
no license file, and packages whose code is built into Kinetic's own files. Every other package keeps its license file
inside the app. The licenses of Electron and Chromium
are in `LICENSE.electron.txt` and `LICENSES.chromium.html`: next to Kinetic.exe on Windows, and next to this file on a
Mac.

| Package | Version | License | How Kinetic uses it |
| --- | --- | --- | --- |
| occt-import-js | 0.0.23 | LGPL-2.1 | Reads STEP, IGES, and BREP files in a separate CAD worker process |
| Open CASCADE Technology (inside occt-import-js) | as built into occt-import-js 0.0.23 | LGPL-2.1 | The CAD kernel compiled into occt-import-js's WebAssembly file |
| three | 0.187.0 | MIT | Draws the 3D robot and field |
| meshoptimizer | 1.3.0 | MIT | Simplifies and compresses imported meshes |
| @gltf-transform/core | 4.5.1 | MIT | Reads and writes glTF and GLB models |
| @gltf-transform/functions | 4.5.1 | MIT | Cleans up and simplifies glTF models |
| @gltf-transform/extensions | 4.5.1 | MIT | glTF extensions (mesh compression and materials) |
| ws | 8.23.4 | MIT | WebSocket client for the Pedro Pathing AutoTune bridge |
| lazy-val | 1.0.5 | MIT | A helper of the update check (electron-updater) |
| gl-matrix | 3.4.4 | MIT | Matrix and vector math, built into glTF Transform |
| keyframe-resample | 0.1.0 | BlueOak-1.0.0 | Animation resampling, built into glTF Transform |
| supports-color | 7.2.0 | MIT | Terminal color detection, used by the update check's logging |
| has-flag | 4.0.0 | MIT | A helper of supports-color |

glTF Transform depends on these MIT-licensed helpers, which are bundled with it: property-graph 4.1.0 and ktx-parse
1.1.0 (Don McCurdy), ndarray 1.1.1, ndarray-ops 1.2.2, cwise-compiler 1.1.3, iota-array 1.0.0, and uniq 1.0.1 (Mikola
Lysenko), ndarray-lanczos 0.3.0 and ndarray-pixels 5.2.0 (Don McCurdy), and is-buffer 1.1.6 (Feross Aboukhadijeh).
@types/three 0.187.0 (MIT, Microsoft Corporation and contributors) is used only to build Kinetic and does not ship.

## occt-import-js (LGPL-2.1)

occt-import-js is licensed under the GNU Lesser General Public License, version 2.1. The full license text is in
`occt-import-js-LGPL-2.1.txt` next to this file. Kinetic uses occt-import-js unmodified, as a separate module: its
JavaScript stays in `resources/app.asar/node_modules/occt-import-js/`, and its WebAssembly file is in
`resources/app.asar.unpacked/node_modules/occt-import-js/dist/`. You may replace those files with your own build of
the same library.

- Source code: https://github.com/kovacsv/occt-import-js (version 0.0.23, commit
  c2148e54b456b571238d35cac037d304053d64b2)
- Package: https://registry.npmjs.org/occt-import-js/-/occt-import-js-0.0.23.tgz
- Open CASCADE Technology source: https://github.com/Open-Cascade-SAS/OCCT

## FIRST Tech Challenge match sounds (FIRST)

The default practice match sounds are the FIRST Tech Challenge match sounds from FTC Live (FIRST), bundled with
permission: the countdown, the charge, the end of AUTO, "Drivers, pick up your controllers", the 3-2-1, the fire bell,
the wind chimes, the whistle, the end of the match, and the foghorn. They come from FTC Live 2027-8.1.2 and are
converted to MP3 without other changes. FIRST, FIRST Tech Challenge, and FTC are trademarks of FIRST (For Inspiration
and Recognition of Science and Technology); these sounds are not covered by Kinetic's Apache 2.0 license.

- FIRST Tech Challenge: https://www.firstinspires.org/robotics/ftc

## Practice match fallback voice (Apache-2.0)

Kinetic's own practice match sounds are the fallback for the FIRST match sounds. Their five spoken lines ("Three",
"Two", "One", "Go", and "Drivers, pick up your controllers") were rendered offline with Kokoro-82M by hexgrad, using its
"af_bella" voice. Kokoro-82M is licensed under the Apache License, Version 2.0
(https://www.apache.org/licenses/LICENSE-2.0). Kinetic ships only these short recordings, not the model.

- Model: https://huggingface.co/hexgrad/Kokoro-82M

Kinetic's other fallback sounds (the charge, buzzer, bells, whistle, chimes, and abort horn) are made by Kinetic's own
script, `app/scripts/render-sounds.mjs`, and are covered by Kinetic's Apache 2.0 license.

## Fonts (SIL Open Font License 1.1)

Kinetic bundles three typefaces: Archivo (The Archivo Project Authors), Inter (The Inter Project Authors), and Spline
Sans Mono (The Spline Sans Mono Project Authors). They are licensed under the SIL Open Font License, version 1.1, and
are used unmodified. The license text, with each family's copyright line, is in `OFL.txt` next to this file.

## MIT-licensed packages

Copyright notices:

- three: Copyright © 2010-2026 three.js authors
- meshoptimizer: Copyright (c) 2016-2026 Arseny Kapoulkine
- @gltf-transform/core, @gltf-transform/functions, and @gltf-transform/extensions: Copyright (c) 2024 Don McCurdy
- ws: Copyright (c) 2011 Einar Otto Stangvik; Copyright (c) 2013 Arnout Kazemier and contributors; Copyright (c)
  2016 Luigi Pinca and contributors
- property-graph: Copyright (c) 2021 Don McCurdy
- ktx-parse: Copyright (c) 2020 Don McCurdy
- ndarray-lanczos and ndarray-pixels: Copyright (c) 2021 Don McCurdy
- ndarray: Copyright (c) 2013-2016 Mikola Lysenko
- ndarray-ops, cwise-compiler, iota-array, and uniq: Copyright (c) 2013 Mikola Lysenko
- is-buffer: Copyright (c) Feross Aboukhadijeh
- lazy-val: Vladimir Krivosheev (its package names the author and the MIT License, without a copyright line)
- gl-matrix: Copyright (c) 2015-2025, Brandon Jones, Colin MacKenzie IV.
- supports-color and has-flag: Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)

Each of these packages is licensed under the MIT License:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
> documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
> rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
> permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
> Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
> WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## keyframe-resample (Blue Oak Model License 1.0.0)

keyframe-resample is by Don McCurdy (its package names the author, and its license file has no copyright line). It is
licensed under the Blue Oak Model License, version 1.0.0: https://blueoakcouncil.org/license/1.0.0

- Source code: https://github.com/donmccurdy/keyframe-resample-wasm
