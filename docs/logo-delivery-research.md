# Professional logo delivery systems — research and integration notes

This document records the analysis behind the **Client Delivery** studio added in v2.1.0: what the reference delivery builder does, what commercial logo-delivery tools and brand-guideline standards expect, where the reference falls short, and how the equivalent workflow was rebuilt inside My_Logo_Design so that the artwork comes from the live canvas instead of manual uploads.

---

## 1. Scope and method

| Input | What was done |
| --- | --- |
| `logo-delivery-plugins.html` — *LogoKit, Client Delivery Builder* (single file, 3,247 lines / ~72 KB) | Read end to end: state model, SVG import, guide renderer, preflight, rasteriser, ZIP writer, print/HTML export and the `window.LogoDelivery` integration API. |
| Commercial delivery products | Logo Package Express 3, Brandpad, Standards.site and ebaqdesign's logo-delivery guide were reviewed for what a paid package actually contains: folder structure, naming, file formats, colour spaces, size sets and how guidelines are published. |
| Standards and specifications | WCAG 2.x relative luminance / contrast, the W3C Design Tokens Community Group format, the PKZIP record layout (local file header, central directory, CRC-32, DEFLATE), and the OWASP-style allow-list approach to SVG sanitisation. |
| The host application | `src/engine` (planar arrangement), `src/export` (`collectExport`, SVG/PDF/AI/EPS/DXF writers), `src/app/store.ts`, `src/app/exportSvg.ts`, the `<dialog>`-based UI conventions and CSS design tokens. |

Everything below is grounded in the files in this repository or in the reference file; where a figure is a rule of thumb rather than a hard specification, it is labelled as such.

---

## 2. Teardown of the reference builder

### 2.1 Architecture

The reference is a single HTML file with inline CSS, markup and a plain-script runtime. There is no framework and no storage layer: the document lives in memory and is rebuilt from form inputs.

```
form inputs (brand, fonts, usage…)  ─┐
palette[]                           ─┼─► getConfig() ─► renderGuide() ─► #guide (14 A4 pages)
layouts[] { name, assets{5 variants}}┘                      │
                                                            ├─► validateGuide()  (A4 height check)
                                                            ├─► standaloneHTML() (inline CSS + data URIs)
                                                            ├─► printGuide()     (window.print)
                                                            └─► exportZIP()      ─► makeZip() STORE ─► .zip
                                                                  └─ rasterize() canvas ─► PNG
```

- **Global state:** `palette`, `layouts`, `demoMode`, `busy`, `nextId`. Layouts start as one `Primary` layout; the demo seeds it with generated SVG strings from `demoSVG(mode, markOnly)` for the five variants.
- **Config surface:** `getConfig()` reads ~20 form fields, clamps numbers (`clearSpace` 0–100 default 25, `minPx` 1–5000 default 120, `minMm` 1–1000 default 30), copies the palette, the checked PNG sizes and the three format flags (`svg`, `png`, `previews`).
- **Sanitising helpers:** `esc()` escapes `& < > " '`; `slug()` normalises to NFKD, strips combining marks, keeps `[a-zA-Z0-9.-]`, trims dots/dashes and caps at 80 characters with `Brand` as fallback; `safeFont()` keeps `[a-zA-Z0-9 _-]` and falls back to `Arial`.

### 2.2 Artwork model — the main limitation

Artwork is **uploaded by hand, one SVG per variant per layout**. Each layout exposes five slots (`color`, `reverse`, `black`, `white`, `gray`) and the user is expected to have already prepared, cropped and named every file in a design tool. `importSVG()` is a *restricted static SVG importer*: a 3 MB size cap, a `<!DOCTYPE|<!ENTITY|<?xml-stylesheet` rejection, a namespace check, and allow-lists of tags (`svg, g, path, rect, circle, ellipse, polygon, polyline, line, defs, linearGradient, radialGradient, stop, clipPath, title, desc`) and attributes. That is a sensible security posture for untrusted SVG, and it is preserved in this integration — but the workflow still depends on the designer doing all variant production outside the tool.

### 2.3 Guide document

`renderGuide()` builds the document into `#guide` with an `addPage(section, title, content, cover)` helper. The demo produces **14 A4 pages**: cover, introduction, logo compositions (up to four per page), colour variations, background compatibility, clear space, minimum size, brand palette, colour & contrast, typography, correct usage, incorrect usage, "which file should I use?", and rights & contact. `@page` sets A4; `@media print` hides the app chrome and prints only the pages.

`validateGuide()` is the overflow gate: it re-renders, awaits `document.fonts.ready`, awaits `img.decode()` for every image, then flags any `.page` whose rendered height exceeds `297 × 96 / 25.4 + 3` px. The tolerance of 3 px is pragmatic: sub-pixel rounding and font metric differences between engines can push an exactly-full page a fraction over.

### 2.4 Export pipeline

- **Rasteriser:** `rasterize(asset, size, background)` draws the SVG data URL into a canvas. With no background the longest edge equals `size`; with a background it produces a fixed 1600 × 1000 landscape preview with the artwork centred. PNGs come from `canvas.toBlob("image/png")`.
- **ZIP:** `makeZip(files)` is an offline writer using only STORE records (method 0), with a lazily built CRC-32 table. No compression — justified in the source by PNG already being compressed, but this leaves SVG, HTML, JSON and TXT files uncompressed too.
- **Package layout:**

  ```
  <Brand>_Logo-Delivery_v<version>/
    00_START-HERE/        READ-ME-FIRST.txt · Delivery-Manifest.json
    01_BRAND-GUIDELINES/  <Brand>-Brand-Guidelines.html (+ optional attached PDF)
    02_LOGO-FILES/        NN_<Layout>/<Variant>/SVG/*.svg · …/PNG/*_<size>px_v<version>.png
    03_BRAND-COLORS/      Color-Palette.json · Brand-Tokens.css · Print-Color-Notes.txt
    04_TYPOGRAPHY/        Font-Information.txt
    08_PREVIEWS/          NN_<Layout>/<Brand>_<Layout>_<Light|Grey|Dark>-Background.png
    09_LEGAL-AND-LICENSES/ Usage-Rights.txt
  ```

  (The numbering gap — no 05–07 — is inherited from the original design; keeping it avoids breaking anyone's expectations of the reference layout.)

- **Standalone HTML:** `standaloneHTML()` inlines the guide CSS and the rendered page markup (images are already `data:` URLs), with a Print button.
- **Integration API:** `window.LogoDelivery` exposes `loadProject`, `getConfiguration`, `validate`, `preview`, `printPDF`, `exportHTML`, `exportZIP`, so a host page can drive the builder programmatically. `loadProject` accepts 1–12 layouts and re-validates every SVG through `importSVG()`.

### 2.5 What the reference does well

1. A clear, professional **document structure** and a genuinely useful preflight concept.
2. **Defensive SVG import** with allow-lists rather than regex-only filtering.
3. **Offline everything** — no server, no CDN, no fonts fetched.
4. A **manifest + README** that makes the ZIP self-explanatory to a client.
5. Sensible **limits** (3 MB SVG, 50 MB PDF, 12 layouts, clamped numbers, max lengths on every field).

### 2.6 Gaps found and how they were addressed

| # | Gap in the reference | Consequence | Response in My_Logo_Design |
| --- | --- | --- | --- |
| 1 | Artwork only by manual upload | Designer must export, crop and recolour five variants by hand; the tool is a packager, not a delivery pipeline | **Artwork is derived from the live canvas**: tight-cropped transparent SVG per variant, computed from the planar arrangement's faces and shapes |
| 2 | Variants are independent files | Inconsistent crops, sizes and colours between variants | All five variants are produced from one geometry pass with a shared tight bounding box |
| 3 | No measurement of legibility | A white logo on a light background ships silently | **Contrast preflight** (WCAG relative luminance) between each mapped variant's ink and its background; flags < 3:1 |
| 4 | STORE-only ZIP | A 38-file package is several times larger than necessary | `CompressionStream("deflate-raw")` for text assets with a STORE fallback; PNGs stay stored |
| 5 | No design-token output | Developers copy hex values out of a PDF | `Brand-Tokens.json` in W3C DTCG format plus `Brand-Tokens.css` custom properties |
| 6 | Approval is a checkbox that any edit silently invalidates without telling the user | Users tick, edit, export, and think they approved the final content | Approval resets on every change **and** the UI re-renders preflight live; export explains exactly why it is blocked |
| 7 | `alert()`-driven errors | Blocking, unprofessional | Inline status region with `role="status"`, notice banner, and focus moved to the blocking control |
| 8 | Colour names repeat for tints (e.g. two "Soft Indigo" rows) | Palette tables and manifests are ambiguous | Lightness tiers: base / `Soft` / `Pale` / `Deep` |
| 9 | No persistence | Every reload loses the brand info | Sanitised `localStorage` persistence, re-validating uploads on load |
| 10 | `esc()` covers HTML but attributes are interpolated into `style=""` in places | Risky if fields ever accept untrusted input | All dynamic strings go through one `esc()`; style values are constrained by allow-lists (`safeFont`, hex normalisation) |

---

## 3. Market and standards research

### 3.1 What commercial delivery tools ship

| Product | Model | What a buyer receives | Takeaway for this app |
| --- | --- | --- | --- |
| **Logo Package Express 3** (logo package plugin for Illustrator) | Desktop plugin | 200+ files per logo; CMYK and RGB versions; five default colour schemes plus custom schemes; unlimited layouts and components; configurable naming and folder structure | Variants × colour spaces × sizes is the expected matrix; the folder tree is part of the product |
| **Brandpad** | Hosted brand guidelines | Digital guidelines with logo downloads, colour specs in RGB / CMYK / PMS / RAL, typography, do/don't rules, shareable links | Guidelines are a living document; colour values need more than one model |
| **Standards.site** | Hosted guidelines | Clean web guidelines focused on logo usage and assets | Simplicity wins: a handful of well-made pages beats a 60-page PDF |
| **ebaqdesign delivery guide** | Practitioner guidance | Three-level structure — **variation → colour space → colour version**; formats AI/EPS/PDF/SVG/JPG/PNG; 1920×1080 and 3840×2160 recommendations for social; naming `Company_Variation_ColorSpace_ColorVersion` | Structure the folder tree the same way the client thinks about choosing a file |

### 3.2 Folder structure and naming

Two conventions dominate:

- **By variant first, then format** (`02_LOGO-FILES/01_Primary/Full-Color/SVG/…`) — what a client browses when they know *which logo* they need.
- **By colour space first, then variant** (`RGB/Full Color/…`, `CMYK/…`) — what a print vendor wants.

The reference uses variant-first, and so does this integration, because the primary consumer of the package is the client picking a logo for a slide or a web page. Naming follows `Brand_Variation_Variant_size_vVersion.ext`, which sorts predictably and survives being dragged out of the ZIP.

### 3.3 Format and size matrix

| Format | Role | Notes |
| --- | --- | --- |
| SVG | Master for screen and modern print | Vector, transparent, tight viewBox, no external references |
| PNG | Everyday raster | Transparent, longest-edge sizing (64 → 4096), sizes selected per delivery |
| PDF | Print-ready or documentation | The guidelines PDF is documentation; a CMYK production master is a separate deliverable |
| AI / EPS | Production / legacy print | Provided by the editor's export dialog, not duplicated in the package |

Longest-edge sizing is used because logos are rarely square: a 2048 px PNG of a wide lockup is 2048 px wide, not 2048 px tall, and therefore never upscaled at the intended display size.

### 3.4 Colour: what can and cannot be computed

- **sRGB** values (HEX, RGB, HSL) are computable from what the canvas actually draws, so they are derived and written into the palette page, JSON and CSS tokens.
- **CMYK, spot (PMS) and RAL** values **cannot** be derived reliably from sRGB without an ICC profile and the actual output conditions. Shipping an unverified conversion is worse than shipping none, so the app never invents CMYK. Instead the print-notes field collects verified production values and the guide and preflight say explicitly when they are missing.
- **Contrast** is measurable and matters: WCAG 2.x defines relative luminance with the sRGB linearisation (0.03928 threshold, 0.2126 / 0.7152 / 0.0722 weights) and `(L1 + 0.05) / (L2 + 0.05)`. For *meaningful graphics* (not text) the usual target is 3:1; the preflight uses that threshold on the derived variant ink against each mapped background and reports the exact ratio. Logotypes are exempt from the WCAG text criterion, which is why this is a **warning**, not a blocker.

### 3.5 SVG security

Static SVG is an active document format: it can carry scripts, event-handler attributes, external references, CSS that loads URLs, and `<foreignObject>` with HTML. The safe pattern, used by both the reference and this app, is an **allow-list parser**:

1. Cap size (3 MB) and element count (15,000) before parsing.
2. Reject `<!DOCTYPE`, `<!ENTITY` and `<?xml-stylesheet` outright (XXE and stylesheet injection).
3. Parse with `DOMParser("image/svg+xml")`, reject parser errors, wrong root or wrong namespace.
4. Walk the tree: every tag must be in the allow-list; every attribute must be in the attribute allow-list; every URL-bearing value must be `#local` or a same-document reference; `javascript:`, `data:`, `http(s):`, `@`, `{`, `}`, `/*` in attribute values are rejected.
5. Re-serialise the tree (never trust the original string) and verify that the result actually renders (`Image.decode()` on a data URL) before it is accepted.

The re-serialisation step is the important one: validating the input and then using the *input* is a classic bypass. This app validates the parsed tree and then uses a serialisation of the validated tree.

### 3.6 ZIP without libraries

A ZIP file is: local file headers + data, then the central directory, then the end-of-central-directory record. For each entry the fields that matter here are the method (0 = stored, 8 = deflated), CRC-32 of the uncompressed data, compressed and uncompressed sizes, and general-purpose flag bit 11 (`0x0800`) when the file name is UTF-8. DEFLATE is used for text assets via `CompressionStream("deflate-raw")` (raw DEFLATE without zlib framing, exactly what method 8 expects); PNG payloads are already compressed and stay stored. If `CompressionStream` is unavailable, the writer silently falls back to STORE, so the package is always valid. The 350 MB safety cap protects the tab from unbounded memory use on large size selections.

### 3.7 Design tokens

The W3C Design Tokens Community Group draft describes tokens as `{ "$type", "$value", … }` groups. The package emits:

- `Brand-Tokens.json` — colour, font family, font weight and dimension tokens with `$type`/`$value`;
- `Brand-Tokens.css` — custom properties (`--brand-primary`, `--brand-font-heading`, `--brand-heading-weight`, `--brand-logo-min-width`, `--brand-clear-space`);
- `Color-Palette.json` — role, name, HEX, RGB, HSL and contrast ratios for tooling.

This closes the gap between "brand guidelines for designers" and "brand values for developers".

### 3.8 A4 document rules

- `@page { size: A4; margin: 0 }` and pages sized `210mm × 297mm` give deterministic pagination across engines.
- Print styles hide the app and show only a dedicated print root; `print-color-adjust: exact` keeps backgrounds.
- Overflow is checked by measuring rendered heights after fonts and images have loaded; content that cannot fit is an error, never a silent crop.

---

## 4. Integration design in My_Logo_Design

### 4.1 Module map

```
src/delivery/
  types.ts         shared types: variants, palette roles, sizes, config, preflight, assets
  color.ts         hex/RGB/HSL, WCAG luminance + contrast, mix, grayscale, reverse ink,
                   hue/lightness naming, derivePalette(usage)
  config.ts        defaults, slug, safeFont, sanitiseDeliveryConfig/Palette/Uploads,
                   load/saveDeliveryState (localStorage key my_logo_design.delivery.v1)
  artwork.ts       tight bounding boxes (cubic extrema, arcs → cubics, stroke padding),
                   transformInk(color, variant), buildDeliveryArtwork(), svgDataUrl(),
                   buildPrimaryArtwork()
  svgImport.ts     strict allow-list SVG importer + render verification
  preflight.ts     runPreflight() → problems (blocking) + warnings (confirmable)
  tokens.ts        README, CSS custom properties, palette JSON, DTCG tokens,
                   print notes, font info, rights text, Delivery-Manifest.json
  guidelines.ts    GUIDE_CSS, renderGuide() (14+ A4 pages), standaloneGuidelinesHtml()
  zip.ts           crc32, makeZip() with deflate-raw + STORE fallback
  raster.ts        rasterizeAsset() — transparent sizes and background previews
  deliveryPanel.ts controller: dialog lifecycle, live preview, uploads, persistence,
                   HTML/print/export pipelines, preflight UI, approval gate
  delivery.css     dialog styles + print isolation
```

Wiring: `index.html` gains the top-bar **Delivery** button, `#delivery-dialog` markup, hidden file inputs and `#print-root`; `src/app/icons.ts` adds `package`, `printer` and `code`; `src/app/ui.ts` routes `data-act="delivery"` to `hooks.openDelivery()`; `src/main.ts` creates the panel once and passes the opener.

### 4.2 Data flow

```
canvas document (layers, shapes, fills, corners)
        │  buildDocArrangement(doc)  →  Arrangement (faces, half-edges)
        ▼
buildPrimaryArtwork()
        ├─ per variant: transformInk(colour, variant) → merged compound paths
        ├─ segmentsBBox() → tight bounds (exact cubic extrema, stroke half-width)
        ├─ svg string + ratio + data URL
        └─ weighted colour usage
        ▼
config (brand, palette, typography, rules, formats)   uploaded compositions (sanitised SVG)
        │                                                        │
        ▼                                                        ▼
   runPreflight() ──► problems / warnings / counts        compositions = [primary, …uploads]
        │                                                        │
        ▼                                                        ▼
 exportZIP()  ◄──  renderGuide(config, compositions)  ──►  #dlv-guide preview · Save HTML · Print
        │
        ├─ 00_START-HERE (README, manifest)
        ├─ 01_BRAND-GUIDELINES (standalone HTML, optional attached PDF)
        ├─ 02_LOGO-FILES (per composition → variant → SVG / PNG per size)
        ├─ 03_BRAND-COLORS (palette JSON, CSS tokens, DTCG JSON, print notes)
        ├─ 04_TYPOGRAPHY, 09_LEGAL-AND-LICENSES
        └─ 08_PREVIEWS (Light / Grey / Dark backgrounds, 1600 × 1000)
```

### 4.3 Deriving artwork from the live canvas

The key design decision: **the delivery SVG is not a copy of the editor's export**. The editor's SVG is artboard-sized (1000 × 1000) with an optional grid, which is wrong for a logo file. Instead, `buildDeliveryArtwork()` walks the arrangement:

1. **Collect geometry** from the arrangement faces (merged fills, collapsing cells of the same ink) and from shapes (outlines, strokes).
2. **Transform ink per variant:**
   - `color` — original colours;
   - `black` — `#000000`; `white` — `#ffffff`;
   - `gray` — Rec. 709-style luminance grayscale (`grayscale()`);
   - `reverse` — neutrals become `#f8fafc`/`#ffffff`, chromatic colours are lightened in HSL until they reach ≥ 4.5:1 against the dark reverse ground (`#101828`), so a dark indigo mark becomes legible lavender rather than a dim copy.
3. **Merge by final ink:** different source colours that map to the same variant colour (e.g. two brand colours both becoming black) are combined into one compound path, so the SVG has no overlapping strokes of identical colour.
4. **Compute the tight bounding box** across all variant geometry: cubic Bézier extrema are solved exactly (roots of the derivative), arcs are converted to cubics first, and strokes expand the box by half their width. The result is a `viewBox` that hugs the artwork, plus `width`/`height` attributes and `ratio`.
5. **Emit clean SVG:** `<svg xmlns …>` with `<title>` and `<desc>`, `fill-rule="evenodd"` paths, round caps/joins for strokes, and closed shape outlines. No scripts, no external references, no editor metadata.

Because all variants share one geometry pass and one bounds calculation, Full Colour, Reverse, Black, White and Grayscale are guaranteed to be pixel-compatible — something manual uploads almost never achieve.

### 4.4 Automatic palette derivation

`derivePalette(usage)` takes the colour usage weights measured during artwork building and fills five roles:

- chromatic colours are ranked by usage weight → **Primary**, **Secondary**, then **Accent**;
- missing chromatic slots fall back to lighter tints of the primary (`mix` with white), so a one-colour logo still yields a coherent five-colour system;
- neutral extremes become **Dark** (lowest luminance) and **Light** (highest);
- names come from `autoColorName()`: neutral names (`Ink`, `Graphite`, `Mist`, `Paper`) or hue + lightness tier (`Indigo`, `Soft Indigo`, `Pale Indigo`, `Deep Indigo`).

The user can rename any entry, change its hex or role; the palette is persisted with the rest of the config.

### 4.5 Preflight rules

`runPreflight()` returns blocking **problems** and confirmable **warnings**.

| Kind | Rule |
| --- | --- |
| Problem | Brand name is empty |
| Problem | No artwork on the canvas and no uploaded composition |
| Problem | A composition has no variant at all |
| Problem | Neither SVG nor PNG selected |
| Problem | PNG selected with no sizes |
| Warning | No designer contact |
| Warning | No verified print colour notes |
| Warning | No font licensing information |
| Warning | No rights / ownership note |
| Warning | Clear space is 0 % |
| Warning | Palette has no chromatic colour |
| Warning | A mapped background uses a variant that is missing for that composition |
| Warning | Contrast between a variant's ink and its mapped background is below 3:1 (per colour, with the ratio and background name) |

Export flow: problems block with an inline list and a focused control; approval must be ticked; warnings open the shared `confirmDialog` listing every warning before the ZIP is built.

### 4.6 Persistence and sanitisation

State is saved under `my_logo_design.delivery.v1`:

```json
{ "config": { …DeliveryConfig… }, "uploads": [ { "name": "Mark", "variants": { "color": "<svg…>" } } ] }
```

- `sanitizeDeliveryConfig()` rebuilds the config field by field: strings are trimmed and length-capped, numbers clamped, palette forced to the five known roles with valid hex values, sizes intersected with the allowed set, formats coerced to booleans, variant keys validated.
- `sanitizeUploads()` drops anything malformed; on load, every stored SVG is re-parsed through `importSvg()` and render-verified again — storage is treated as untrusted input.
- On a quota error the uploads are dropped and only the config is kept.

### 4.7 Export, print and standalone HTML

- **ZIP** is built in memory as `{ path, bytes }` entries; duplicate paths throw; the total is capped at 350 MB; text assets are deflated; the download is named `<Brand>_Logo-Delivery_v<version>.zip`.
- **Progress** is reported per artwork and per size (`Artwork 3/6 · 1024px`) and the dialog locks while busy (`cancel` prevented).
- **Manifest** (schema 1.1) records generator, timestamp, brand, palette, typography, usage rules, background mapping, export settings, compositions with variants, preflight warnings and every file with its byte size.
- **Save HTML** runs the same A4 overflow validation, then downloads a self-contained file (`<Brand>-Brand-Guidelines.html`) with inline CSS and `data:` images.
- **PDF / Print** renders a fresh guide into `#print-root`, adds `body.printing-delivery`, calls `window.print()`, and cleans both up in a `finally`. Printing from the dialog is therefore isolated from the editor UI.
- **Attachments:** an optional PDF (≤ 50 MB, `%PDF-` signature checked) is stored verbatim and placed beside the HTML guidelines.

### 4.8 Deliberate deviations from the reference

| Decision | Why |
| --- | --- |
| Primary artwork is generated, not uploaded | Removes the biggest manual step and guarantees variant consistency |
| Uploads remain possible for extra compositions (≤ 11) | A logo mark or wordmark may live outside the canvas; they follow the same strict importer |
| Contrast warnings added | Legibility is measurable and silent failures are expensive |
| DEFLATE for text assets | Smaller packages with no dependency; STORE fallback keeps it safe |
| Design-token JSON added | Serves developers, not just designers |
| Approval reset is visible | The checkbox clears and preflight re-renders on every change; blocked exports name the reason |
| No invented CMYK values | Unverified conversions are a production risk; the field collects real ones |

---

## 5. Verification

### 5.1 Automated tests

`test/delivery.test.ts` adds **31 tests** (129 in total across 8 files):

- colour maths: hex parsing, RGB/HSL round trips, luminance, contrast, readable text, mix, grayscale, reverse ink, hue and lightness naming including distinct tint tiers;
- palette derivation: roles from usage, monochrome fallback, empty input;
- artwork derivation: tight bounds for lines, cubics and arcs, stroke padding, ink transforms, merged compound paths, SVG structure, variant consistency;
- preflight: blocking problems, warnings, contrast ratios, counts;
- config: slug, safeFont, sanitisation of hostile palette/size/format input, upload sanitisation, defaults;
- documents: README, CSS tokens, palette JSON, DTCG tokens, print notes, font info, rights, manifest, guide page count and escaping;
- ZIP: CRC-32, entry layout, UTF-8 flag, stored and deflated entries read back with `node:zlib`'s `inflateRawSync`;
- SVG import: rejection of scripts, event handlers, external URLs, `foreignObject`, CSS and oversized input; acceptance of plain artwork.

### 5.2 Browser verification of the built app

The production build was driven in Chromium (Playwright) against `vite preview`. All 42 checks passed with zero console errors:

- the **Delivery** button opens `#delivery-dialog`; the guide renders 14 A4 pages with embedded artwork; palette, compositions and preflight are populated;
- with the *Diamond mark* starter (indigo + ink), the palette auto-derives `Indigo / Soft Indigo / Pale Indigo / Ink / Paper`; subtitle reads `5 artwork files · 15 PNG exports`;
- editing brand fields updates the live preview; **Save HTML** downloads a self-contained `Lumina-Brand-Guidelines.html` (46.7 KB, 14 pages, data-URI images);
- **PDF / Print** populates `#print-root` with 14 pages while `printing-delivery` is active and cleans up afterwards;
- an SVG containing `<script>` is rejected (`Unsupported SVG element: script`); a valid SVG is added as a second composition and appears in the guide;
- **Export ZIP** is blocked before approval and explains why; after approval the warning confirmation lists the two outstanding warnings;
- the ZIP (38 entries, 1.22 MB) passes `zipfile.testzip()`, follows the full folder layout, contains a valid manifest listing all 37 files, 6 SVGs, 23 PNGs with longest edges exactly 512/1024/2048 px, three 1600 × 1000 previews per composition, parseable tokens JSON, and 15 deflated / 23 stored entries;
- closing and reloading restores brand, palette and the uploaded composition from `localStorage`, and resets approval.

### 5.3 Document rendering and print

The saved standalone HTML was opened directly from disk and measured:

- 14 pages, every one exactly `793.7 × 1122.5 px` (A4 at 96 dpi), no overflow;
- 25 images, none broken;
- printed to PDF with `prefer_css_page_size` and backgrounds: **14 A4 pages** (595 × 841.9 pt), text selectable, first and last pages verified.

### 5.4 Not verified

- Real CMYK / spot-colour output — by design the app does not generate it.
- Opening the package's SVG/PNG files in Illustrator, Inkscape, Figma or a print RIP.
- Firefox and Safari (the ZIP path depends on `CompressionStream`, which falls back to STORE if absent; the print path relies on standard `@page` support).
- Very large exports near the 350 MB cap.

---

## 6. Possible next steps

1. **Optional CMYK/PDF logo sheet** using an embedded ICC profile, clearly labelled as a conversion, not a proof.
2. **Variant overrides for uploaded compositions** (currently an upload starts as Full Colour only; other variants can be uploaded individually).
3. **Logo-safe contrast heuristic** that ignores enclosed background shapes instead of only the mapped background colour.
4. **Named package presets** (e.g. "Web only", "Full print") that toggle sizes and formats.
5. **Guidelines in a second language** — the page strings are centralised in `guidelines.ts`, so a locale table is straightforward.

---

## 7. References

- LogoKit — Client Delivery Builder, `logo-delivery-plugins.html` (reference file analysed in this study).
- Logo Package Express — <https://www.logopackageexpress.com/>
- Brandpad — <https://brandpad.io/>
- Standards — <https://standards.site/>
- ebaqdesign, logo delivery structure and naming guidance — <https://www.ebaqdesign.com/>
- W3C, *Web Content Accessibility Guidelines* — contrast and relative luminance definitions.
- W3C Design Tokens Community Group, *Design Tokens Format Module*.
- PKWARE, *APPNOTE.TXT* — ZIP file format specification.
- MDN Web Docs — `CompressionStream`, `DOMParser`, `canvas.toBlob`.
- OWASP Cheat Sheet Series — *XSS Prevention* / SVG sanitisation guidance.
