# Logo Grid Studio

[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Web App](https://img.shields.io/badge/web-live-brightgreen.svg)](https://logo-grid-studio.vercel.app)
[![Desktop](https://img.shields.io/badge/desktop-Windows%20installer-171717.svg)](https://github.com/manjayofficial01-ui/Logo_Grid_Studio/releases)
[![Anna App](https://img.shields.io/badge/Anna%20App-logo--grid--studio-4f46e5.svg)](https://anna.partners)

🇳🇵 Made in Nepal by ViboCoder — Manjay Dongol

- **Author / VibeCoder:** Manjay Dongol
- **Country:** Nepal 🇳🇵
- **GitHub Profile:** <https://github.com/manjayofficial01-ui>
- **Web App:** <https://logo-grid-studio.vercel.app>
- **Repository:** <https://github.com/manjayofficial01-ui/Logo_Grid_Studio>
- **Anna App:** `logo-grid-studio` on Anna OS (bundled in [`anna-app/logo-grid-studio`](anna-app/logo-grid-studio))

**Version 2.3.0** — the badge in the top bar shows the version and build stamp, e.g. `v2.3.0 · build 20261220.1903`.

Logo Grid Studio is a precision logo maker for geometric marks, inspired by [one.design/logo-grid](https://one.design/logo-grid): draw a logo on a construction grid, cut the cells with lines, shapes and pen curves, fill them, export clean vectors for Illustrator, print or CAD, and hand the client a complete delivery package with brand guidelines. An optional AI concept panel drafts real, editable documents when you want a first idea to react to. Everything runs on-device — no account, no uploads, no runtime dependencies — as a web app, an installable Windows desktop app and an Anna App.

## Features

- **Ten construction grids** — Square, Square + diagonals, Triangles, Hexagons, Diamonds, Bricks, Circles in squares, Golden circles, Flower of life, Isometric. Stack several; every line cuts the cells it crosses.
- **Real planar arrangement** — lines, circular arcs and true cubic Bézier curves are cut at every intersection; enclosed regions become individually fillable cells that tile the artboard exactly (tested for every grid at every density).
- **Shapes and a full pen tool** — line, rectangle, ellipse, polygon (3–12 sides) and pen with smooth/corner anchors, handle breaking, add/remove anchor (`Shift`/`Alt` click), corner rounding per corner or all at once.
- **Cell styles** — fill and stroke targets, palette + custom colours, stroke width 0.5–40, hover previews that show what a click will do, and an eraser.
- **Floating toolbar and snapping** — drag the toolbar anywhere (docks vertical/horizontal, remembers position), snap to grid vertices, modifier keys for 45° and from-centre drawing.
- **Six export formats** — SVG, AI (PDF-compatible), PDF, EPS, DXF and PNG (512–4096 px, transparent or artboard background), with live preview and optional construction-grid guides.
- **AI logo concepts (optional)** — brief in, several concepts out as real documents; OpenAI, Claude, Gemini, OpenAI-compatible, local servers (Ollama, LM Studio…) or the offline demo. Inside Anna the same panel uses your Anna account model with an upfront Energy estimate on the button.
- **Client delivery studio** — five colour variants from the live canvas (Full Color, Reverse, Black, White, Grayscale), extra SVG compositions, auto-derived palette, preflight with WCAG contrast checks, a 14-page A4 brand guidelines document (HTML / print), DTCG colour tokens and one offline ZIP.
- **Desktop app (Electron)** — same build in a security-hardened shell: private `app://` origin, sandboxed renderer, strict CSP, native print with backgrounds, native Save dialogs, remembered window state, NSIS installer.
- **Anna App** — curated static bundle with host theme/locale, APS project autosave with truthful save status, Energy-labelled AI, custom modals only.

## Screenshots

![Logo Grid Studio editor in light theme with the Pixel heart starter](docs/screenshots/01-editor-light.png)
![Logo Grid Studio editor in dark theme with the Golden target starter](docs/screenshots/02-editor-dark.png)
![Export dialog with live vector preview and format options](docs/screenshots/03-export-dialog.png)
![AI logo concepts dialog with generated editable concepts](docs/screenshots/04-ai-concepts.png)
![Client delivery studio with live brand guidelines preview](docs/screenshots/05-delivery-studio.png)

## Installation

### Desktop (Windows)

Download the latest installer from [Releases](https://github.com/manjayofficial01-ui/Logo_Grid_Studio/releases) (`LogoGridStudio-Setup-2.3.0.exe`), run it, and launch **Logo Grid Studio** from the Start menu or desktop shortcut.

- Installs per user by default (`%LOCALAPPDATA%\Programs\Logo Grid Studio`), lets you pick another folder, creates Start Menu and desktop shortcuts.
- The installer is not code-signed, so Windows SmartScreen may ask for confirmation on first run.
- Uninstalling removes the app and shortcuts but keeps your projects.

### Web

Open the hosted app at <https://logo-grid-studio.vercel.app>. No installation is required; it works offline after first load.

### Anna App

Open **Logo Grid Studio** (`logo-grid-studio`) from the Anna OS app launcher, or `#mention` it in a conversation. Drawing, exporting and delivery cost 0 Energy; AI concept batches show their estimated cost on the Generate button before running, and projects autosave to your Anna account.

### From source

```bash
git clone https://github.com/manjayofficial01-ui/Logo_Grid_Studio.git
cd Logo_Grid_Studio
npm install
npm run dev        # open the printed URL
```

## Usage

1. **Pick a grid.** Choose a construction grid in the right panel, stack more with *Add grid*, and tune cells, rotation and offsets.
2. **Draw shapes.** Use line (`L`), rectangle (`R`), ellipse (`O`), polygon (`N`) or the pen (`P`). Every outline cuts the cells it crosses, so you can fill parts of a shape separately.
3. **Fill cells.** Click a cell, drag to paint many, hold `Alt` (or press `E`) to erase. Each cell takes a fill colour and, separately, an outline colour and width.
4. **Get ideas (optional).** Open *AI concepts*, describe the brand, pick a count and generate. Each concept opens as a fully editable document.
5. **Export.** `Ctrl+E` opens the export dialog: SVG, AI, PDF, EPS, DXF or PNG, with live preview.
6. **Deliver.** Open *Delivery* to package five colour variants, a 14-page A4 brand guidelines document, colour tokens and a manifest into one ZIP.

Seven editable starters appear on an empty canvas so you can see what the tool can do.

### Keyboard shortcuts

| Keys                      | Action                                                   |
| ------------------------- | -------------------------------------------------------- |
| `V` `A` `B` `E`           | Select · Direct select · Fill · Erase                      |
| `L` `R` `O` `N` `P`       | Line · Rectangle · Ellipse · Polygon · Pen                |
| `M` `H` · `Space` (hold)  | Move grid · Pan                                          |
| `Alt` (hold)              | Erase while filling                                      |
| `S` · `G`                 | Snap on / off · Show / hide the grid                     |
| `Ctrl/Cmd Z` · `Shift Z`  | Undo · Redo (100 steps; one drag = one entry)             |
| `Ctrl/Cmd D`              | Duplicate the selected shape                             |
| `Delete` · `Backspace`    | Delete the shape, or the last pen anchor while drawing   |
| Arrow keys (`Shift` ×10)  | Nudge the selected shape, or the active grid             |
| `Enter`                   | Pen: finish the path                                     |
| `Shift+Click` · `Alt+Click` | Pen: add an anchor · remove an anchor                  |
| `Ctrl/Cmd E` · `S`        | Export · Save project file                               |
| `Ctrl/Cmd 0` · `1`        | Fit artboard · 100 %                                     |
| `+` `−`                   | Zoom                                                     |
| `Esc`                     | Cancel the current drag / deselect                        |
| `?`                       | Shortcut reference                                       |

## Build from source

| Command                | What it does                                                  |
| ---------------------- | ------------------------------------------------------------- |
| `npm run dev`          | Dev server with hot reload                                    |
| `npm run build`        | Type-check, then build the static app into `dist/`            |
| `npm run preview`      | Serve the production build locally                            |
| `npm test`             | Run the engine, export, shape, AI, delivery and Anna tests (134) |
| `npm run samples`      | Re-export the starter logos into `samples/`                   |
| `npm run anna:bundle`  | Build `dist/`, then curate the Anna bundle into `anna-app/logo-grid-studio/bundle/` |
| `npm run desktop`      | Build and launch the Electron desktop app from source         |
| `npm run desktop:pack` | Build an unpacked Windows app into `release/win-unpacked/`    |
| `npm run desktop:dist` | Build the Windows installer into `release/`                   |

**Windows installer:** `npm run desktop:dist` produces `release/LogoGridStudio-Setup-<version>.exe`.

**Web deploy:** the static build in `dist/` is deployed to Vercel as a static site (`vercel.json` → `outputDirectory: "."`, `buildCommand: ""`). Stage `dist/` plus `vercel.json` as the project root and run `vercel --prod --archive=tgz`.

**Anna deploy:**

```bash
npm run build
node scripts/anna-bundle.mjs                  # curated bundle + quota/CSP gates
cd anna-app/logo-grid-studio
anna-app validate --strict
anna-app apps push
anna-app apps sync-meta --logo icon.png
anna-app apps cut 2.3.0 --changelog "Initial release"
```

## Project structure

```text
Logo_Grid_Studio/
├── electron/            desktop shell: main process (app:// protocol, windows, print, session) + preload bridge
├── build/               app icon sources: icon.svg → icon.png (512) and multi-size icon.ico
├── src/
│   ├── engine/          pure geometry, no DOM: polynomials, Béziers, strokes, arrangement, regions
│   ├── grids/           ten grid generators + registry
│   ├── model/           document v2, shapes, pen anchors, starters
│   ├── export/          SVG · AI/PDF · EPS · DXF writers over one shared path collector
│   ├── ai/              providers, prompt builder, concept JSON → document, offline demo, panel
│   ├── delivery/        artwork derivation, palette, preflight, guidelines, tokens, SVG importer, ZIP
│   ├── anna/            Anna OS host adapter (gated on ?wid=) + pure Energy/error helpers
│   └── app/             store, viewport, renderer, tools, toolbar, UI, persistence
├── anna-app/
│   └── logo-grid-studio/  manifest.json (schema 4), app.json, fixtures, generated bundle/
├── scripts/             desktop launcher, Anna bundle builder, sample exporter
├── test/                Vitest suites (engine, export, delivery, AI, Anna)
├── docs/                design audits, delivery research, screenshots/
├── index.html           app shell
└── vercel.json          static deploy config
```

The pipeline: **strokes → cut at intersections → snap endpoints to shared vertices → dedupe → half-edges sorted around each vertex → trace faces with the clockwise-next rule → keep positive-area faces inside the artboard.**

- Curves are stored as true cubics; area, ray casting and clipping work on the polynomials, so curves tile the artboard exactly like lines and arcs.
- Curve–curve intersection is a recursive box subdivision with an early exit for near-parallel pieces, then clustering and a Newton polish, so a tangency yields one point.
- Half-edge order at a vertex is `(angle, curvature)`; the curvature tie-break makes tangent strokes traverse correctly.
- Document v2 is backward compatible: version-1 documents are migrated on load.
- Design system: four type roles (11 / 12 / 13 / 15 px, 11 px floor), a 4 px spacing scale, `light-dark()` tokens driven by `prefers-color-scheme` or the host `data-theme`, 4.5:1 minimum for every text token in both themes, and a 320 px reflow-safe layout. See [`docs/design-audit.md`](docs/design-audit.md) and [`docs/design-audit-after.md`](docs/design-audit-after.md).

## Tests

```bash
npm test
```

134 tests in 9 files: exact tiling for every grid at default and maximum density; Bézier intersections, tangencies, area and arc conversion; shape geometry, pen editing and corner rounding; seamless merging, minimal-anchor export and clean exports for every starter; all five vector writers; AI request/response shapes for every provider with a fake transport; the delivery studio (colour maths, WCAG contrast, palette naming, tight bounds, preflight, documents, ZIP writer, SVG importer rejection rules); and the Anna helpers (Energy tiers, error classification, token clamp, host gating).

## Verification status

- **Editor:** driven with scripted pointer and keyboard input — every tool, the pen workflow, snapping, cell styles, undo/redo, the floating toolbar on desktop and phone widths, project autosave, and all six exports producing files with the right signatures. Design pass re-verified with Playwright: 0 contrast failures (light/dark/delivery/AI), 0 horizontal overflow at 320 px, 0 console errors.
- **Delivery studio:** 14-page A4 guide, canvas-derived artwork, palette auto-derivation, Save HTML, print root, approval gate and a 38-entry ZIP passing integrity checks.
- **Desktop:** Electron 45 (Chromium 156) verified from source, from `release/win-unpacked/`, and from the NSIS installer: `app://logo-grid/` origin, `window.logoDesktop` bridge, sandboxed renderer, CSP blocking injected inline scripts, native print path, native Save dialogs, Start Menu/desktop shortcuts and clean uninstall.
- **Anna App:** `anna-app validate --strict` passes; verified in the local harness (legacy mock-LLM and real APS): host gate, theme, `Saved to your Anna account` status, APS restore across windows (`Restored your project from your Anna account`), Energy-labelled Generate button (`Estimated cost: ~2 Energy`), one completion per batch with `thinking: false`, concept cards and a conversation artifact, and SVG download inside the iframe.
- **Not checked:** real third-party AI provider calls (no keys; request/response handling is unit-tested), exports opened in Illustrator/Inkscape/AutoCAD/RIP, a physical print job, Firefox/Safari, real touch gestures, and code signing.

## Privacy

Everything — geometry, rendering, exports and the delivery ZIP — runs on your device. Projects autosave to this browser's `localStorage` (web/desktop) or your Anna account APS storage (Anna). Nothing is uploaded to any server by the app.

AI concepts are opt-in: on the web/desktop you bring your own provider key, which is stored only in this browser and sent only to the provider you choose; inside Anna, calls go through your Anna account model and are billed to your Energy allowance with the estimated cost shown before you run. The offline demo provider makes no network requests at all. The desktop app denies all permission requests and blocks navigation away from its local `app://` origin.

## License

[MIT](LICENSE) © 2026 Manjay Dongol (ViboCoder), Nepal 🇳🇵
