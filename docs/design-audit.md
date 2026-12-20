# Design audit — Logo Grid Studio (v2.2.0)

Audited surfaces: main editor (1440 / 1024 / 820 / 560 / 320 px, light + dark), Export dialog, AI concepts dialog, Client delivery studio.
Evidence: live Playwright renders of the production build + computed-style / geometry measurements.

## Grid spec (inferred, before)

> Fixed 56 px top bar / 1fr workspace / 34 px status bar; workspace = `minmax(0, 1fr)` canvas + fixed 300 px inspector; 4 px control gaps, 16 px panel padding, 22 px between sections; body 13 px / 1.45.

## Findings (severity ranked)

| # | ID · Severity | Location / state | Observed evidence | Reader impact | Repair | Status |
|---|---|---|---|---|---|---|
| 1 | TYPO-23 · P1 | `.hint`, `.tip`, `.status-hint`, `.dot`, `.layer-meta`, `.dlv-num`, `.dlv-pal-role` | `--text-3` #a3a3a3 on #fff = **2.52:1**; on accent-soft #eef2ff = **2.26:1**; dark #71717a on #18181b = **3.67:1**, on active layer = **3.10:1** (need 4.5:1) | Secondary instructions are unreadable for low-vision users in both themes | `--text-3` → #6e6e6e (light, 5.1:1 / 4.56:1 on accent-soft) and #8b8b95 (dark, 5.2:1); active layer meta → `--text-2` | Fixed |
| 2 | GRID-01 · P1 | 320 px viewport (WCAG 1.4.10 reflow) | Document `scrollWidth` 329 > 320; toolbar content 347 > 298 (last tool clipped); status bar 329 > 320; `#status-tool` squeezed to 4 px wide | Horizontal scroll and overlapping status text on the narrowest supported width | Toolbar tool row wraps (`flex-wrap`); hide `.status-hint` ≤560 px; `#status-tool` nowrap + non-shrinking; starters lifted above the wrapped toolbar | Fixed |
| 3 | TYPO-01/24 · P2 | App + delivery studio | 12 ad-hoc sizes: 9.5, 10, 10.5, 11, 11.5, 12, 12.5, 13, 15 px; delivery captions at 9.5 px | Visual noise, captions below comfortable reading size | Token scale `--type-xs 11 / --type-sm 12 / --type-base 13 / --type-md 15`, 11 px floor everywhere | Fixed |
| 4 | TYPO-12 · P2 | `body` | 13 px / 1.45 = 18.85 px baseline (off-rhythm) | Uneven vertical rhythm in panels | `13px/1.5` = 19.5 px baseline; controls inherit | Fixed |
| 5 | GRID-02 · P2 | Panel, dialog footers | 22 px section gap, 10 px intra-section gap, 14 px footer padding, 5/7 px paddings | Spacing reads as arbitrary rather than systematic | `--space-1…12` (4 px base): section gap 24, intra-section 12, footer 16, panel padding 16/24 | Fixed |
| 6 | TGT-01 · P2 | Swatches 26 px, `.btn-icon-sm` 24 px, `.tb-grip` 34×16, `.chip` 24 px | Below the 28–32 px desktop ergonomics target (WCAG 2.5.8 min 24) | Mis-clicks on colour and style controls | Swatch 30 px, icon button 28 px, grip 20 px tall, chips 26 px | Fixed |
| 7 | GESTALT-01 · P2 | Top bar | `save-status` has `min-width: 84px`, leaving a dead gap after the document name; workspace tools and document actions share one undivided run | "Saved locally" looks detached from the document it describes; command scopes blur | Document group tightened (status directly after name); dividers separate workspace tools / document actions / history / export | Fixed |
| 8 | GOLDEN-01 · P2 | AI concepts dialog `.ai-layout` | 340 px : 640 px = **1 : 1.88** (brief column cramped, chips wrap 3 rows) | Brief form feels secondary to results | Golden split `1fr : 1.618fr` → 374 : 606 at 1040 px; results remain the major part | Fixed |
| 9 | FOCUS-01 · P2 | `.doc-name:focus`, `.dlv-input:focus`, `.field-stack textarea:focus` | `outline: none`, 1 px border colour only | Weak keyboard focus indicator (WCAG 2.4.7) | Remove outline suppression; global 2 px accent ring with offset applies | Fixed |
| 10 | CONSISTENCY-01 · P2 | Delivery studio | Type sizes drift from the editor (9.5/10/10.5/11.5/12.5) | Two visual dialects inside one product | Same type tokens and 11 px floor; spacing normalised to the 4 px scale | Fixed |

## Deliberate decisions (kept)

- **Canvas : inspector split is content-driven (EXEMPT from φ).** A golden split at 1440 px would make the inspector 550 px wide for 268 px of controls. Inspector stays 300 px (264 px ≤1024 px, overlay drawer ≤820 px).
- **Delivery studio sidebar 360 px (EXEMPT).** Form measure (≈ 40–55 ch) is the constraint, not a ratio.
- **Top bar 56 px : status bar 34 px = 1.647 (OBSERVED ≈ φ, +1.8 %).** Kept — the two chrome bands already sit in a near-golden relationship.
- **Square 1:1 artboard** — domain requirement, not a layout choice.
- **Quiet zone above the panel Tip** — intentional negative space (G15), not empty grid filling.
- **`prefers-reduced-motion`, `prefers-color-scheme` dark theme, 44 px tool buttons** — preserved.

## After (measured on the rebuilt app)

See `docs/design-audit-after.md` (generated from the post-fix Playwright run).
