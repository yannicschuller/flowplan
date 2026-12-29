# Third-party notices

Flowplan is free software under the [GNU AGPL-3.0](LICENSE). This file lists third-party software that Flowplan ships as a whole, outside its npm dependencies (whose licences come with each package in `node_modules`). The fonts in `public/fonts` carry their licences next to them (`LICENSE-*.txt`).

## draw.io

The Docker image ships the draw.io web app, the diagram editor of Flowplan's draw.io block (served under `/drawio/<version>/`, #454). It is not part of this repository: `scripts/drawio-fetch.mjs` downloads the release pinned in `scripts/drawio.json` from <https://github.com/jgraph/drawio/releases>, checks its SHA-256 and keeps the parts the embed mode needs, unchanged. Flowplan replaces only `js/PreConfig.js`, draw.io's file for a deployment's settings (`lib/drawio-bundle.ts`).

- Project: jgraph/drawio, <https://github.com/jgraph/drawio>
- Copyright (c) JGraph Holdings Ltd and draw.io AG
- Licence: Apache License, Version 2.0 – the full text is in [`licenses/drawio-LICENSE.txt`](licenses/drawio-LICENSE.txt) and in the shipped copy (`vendor/drawio/LICENSE`).

draw.io bundles further open-source components under their own licences, whose notices ship with it unchanged, among them: mxGraph (Apache-2.0), MathJax (Apache-2.0), DOMPurify (Apache-2.0 or MPL-2.0), pako (MIT and Zlib), JSZip (MIT or GPL-3.0), Rough.js (MIT), Mermaid (MIT), Eclipse Layout Kernel (EPL-2.0), jQuery (MIT) and libavoid-js (LGPL-2.1, `js/libavoid-js/LICENSE`, loaded as its own file so that it can be replaced). The icon and stencil libraries (`img/`, `shapes/`, `stencils/`) come with draw.io's own terms (`LICENSE` in each folder), which restrict their use in Atlassian products only; diagrams made with them are not restricted.

## Noto Sans CJK (PDF files)

The Docker image ships six fonts of Noto Sans CJK for the PDF files the server makes (#1207, #1919, `lib/workers/typst-child.mjs`): NotoSansSC-Regular, NotoSansSC-Bold, NotoSansTC-Regular, NotoSansTC-Bold, NotoSansKR-Regular and NotoSansKR-Bold, the region-specific subset OTFs of the release `Sans2.004`. They are not part of this repository: the Dockerfile (stage `cjkfonts`) downloads `17_NotoSansKR.zip`, `18_NotoSansSC.zip` and `19_NotoSansTC.zip` from <https://github.com/notofonts/noto-cjk/releases/tag/Sans2.004>, checks the archives and the six fonts by their SHA-256 and puts them, unchanged, with their licence into `vendor/fonts/noto-cjk`.

- Project: Noto CJK, <https://github.com/notofonts/noto-cjk>
- Copyright 2014-2021 Adobe (http://www.adobe.com/). Noto is a trademark of Google Inc.
- Licence: SIL Open Font License, Version 1.1 – the full text is in [`licenses/noto-cjk-LICENSE.txt`](licenses/noto-cjk-LICENSE.txt) and in the shipped copy (`vendor/fonts/noto-cjk/LICENSE`).

## Noto Sans Devanagari (PDF files)

The Docker image ships two fonts of Noto Sans Devanagari for the PDF files the server makes (#1251, `lib/workers/typst-child.mjs`): NotoSansDevanagari-Regular and NotoSansDevanagari-Bold, version 2.007, the unhinted OTFs. They are not part of this repository: the Dockerfile (stage `devanagarifonts`) downloads them from <https://github.com/notofonts/notofonts.github.io> (commit `0e03236297f1d4827976821753e93efc2bce365a`, `fonts/NotoSansDevanagari/unhinted/otf`) and the licence from the release tag `NotoSansDevanagari-v2.007` of <https://github.com/notofonts/devanagari>, checks all three by their SHA-256 and puts them, unchanged, into `vendor/fonts/noto-devanagari`.

- Project: Noto Devanagari, <https://github.com/notofonts/devanagari>
- Copyright 2022 The Noto Project Authors. Noto is a trademark of Google Inc.
- Licence: SIL Open Font License, Version 1.1 – the full text is in [`licenses/noto-devanagari-LICENSE.txt`](licenses/noto-devanagari-LICENSE.txt) and in the shipped copy (`vendor/fonts/noto-devanagari/LICENSE`).

## SheetJS Community Edition

The server reads Apple Numbers files (`.numbers`, #790) with SheetJS CE (the npm package `xlsx`), only in `lib/sheet-numbers.ts`. Current versions are not on the npm registry (its `xlsx` 0.18.5 is outdated), so `package.json` installs version 0.20.3 from SheetJS's own CDN (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`), pinned by its integrity hash in `package-lock.json`. It ships unchanged in the server's `node_modules` and never reaches the browser.

- Project: SheetJS, <https://sheetjs.com>, <https://git.sheetjs.com/sheetjs/sheetjs>
- Copyright (C) 2012-present SheetJS LLC
- Licence: Apache License, Version 2.0 – the full text is in [`licenses/sheetjs-LICENSE.txt`](licenses/sheetjs-LICENSE.txt) and in the package (`node_modules/xlsx/LICENSE`).

## MediaPipe selfie segmentation (calls)

The camera effects of calls (a blurred or replaced background) cut out the person with Google's MediaPipe Image Segmenter in the browser, loaded only when someone switches an effect on. The model `public/call-effects/selfie-segmenter-landscape.tflite` (selfie_segmenter_landscape, float16, SHA-256 `490e9ea734313e0de10fa0cd9e3c6133e36ea4db2b7a49bde9ef019f72796b8e`) is shipped unchanged in this repository, downloaded from <https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.tflite>. Its runtime comes from the npm package `@mediapipe/tasks-vision` (Apache-2.0) and is served unchanged from Flowplan's own origin (`app/calls-media`).

- Project: MediaPipe, <https://github.com/google-ai-edge/mediapipe>, model card: <https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter#selfie-model>
- Copyright (c) Google LLC
- Licence: Apache License, Version 2.0 – the full text is in [`licenses/mediapipe-LICENSE.txt`](licenses/mediapipe-LICENSE.txt).

The background pictures in `public/call-effects/backgrounds/` were drawn for Flowplan and are part of it.

## RNNoise (calls)

The enhanced noise suppression of calls runs RNNoise as WebAssembly in an AudioWorklet, built by the npm package `@sapphi-red/web-noise-suppressor` (MIT, its licence in the package) and served unchanged from Flowplan's own origin (`app/calls-media`).

- Project: RNNoise, <https://gitlab.xiph.org/xiph/rnnoise>
- Copyright (c) 2007-2017, 2024 Jean-Marc Valin; 2023 Amazon; 2017 Mozilla; 2005-2017 Xiph.Org Foundation; 2003-2004 Mark Borgerding
- Licence: BSD 3-Clause – the full text is in [`licenses/rnnoise-LICENSE.txt`](licenses/rnnoise-LICENSE.txt).

## Office editors

Flowplan's own editors for Word, Excel and PowerPoint files build on these npm packages, used unchanged:

- **IronCalc** (`@ironcalc/workbook`, `@ironcalc/wasm`), spreadsheets: MIT or Apache License 2.0, <https://github.com/ironcalc/IronCalc>
- **Slidewise** (`@textcortex/slidewise`), reading presentations and drawing their charts: MIT License, <https://github.com/textcortex/SlideWise>
- **SuperDoc** (`superdoc`, version 1.x), text documents: GNU Affero General Public License 3.0, <https://github.com/superdoc/docx-editor>

Each package contains its licence text.
