# Design audit — after (measured)

Same Playwright harness and viewports as the before pass (`docs/design-audit.md`).

| Metric | Before | After |
|---|---|---|
| Text contrast failures — editor light (1440) | 6 | **0** |
| Text contrast failures — editor dark (1440) | 6 | **0** |
| Text contrast failures — delivery studio (1440) | 19 | **0** |
| Text contrast failures — AI dialog (1440) | 8 | **0** |
| Horizontal overflow at 320 px (`scrollWidth` / viewport) | 329 / 320 | **320 / 320** |
| Overflowing elements at 320 px | 3 (toolbar, status bar, status tool) | **0** |
| Overflowing elements at 1440 px | 0 | 0 |
| Interactive targets under 28 px (excluding native range sliders and label-wrapped checkboxes) | 23 | **1** — toolbar drag grip 34×20 (AI chips raised 24 → 26 px, still ≥ 24 px WCAG 2.5.8) |
| Distinct font sizes in editor chrome | 12 | **4** (11, 12, 13, 15 px) |
| Delivery studio captions below 11 px | 7 rules at 9.5–10 px | **0** |
| Panel section rhythm | 22 px gap / 10 px inner | **24 px / 12 px** (4 px scale) |
| AI dialog split | 340 : 640 (1 : 1.88) | **374 : 606 (1 : 1.62)** at 1040 px |
| Inputs/textarea focus indicator | 1 px border only, outline removed | **2 px accent ring + 1 px border** |

## Verification

- `npm test` — 129 / 129 passing.
- `npm run build` — typecheck + production build clean.
- Playwright smoke run: starter load (52 painted) → cell toggle (51) → undo (52), export dialog opens with SVG preview, delivery studio renders 14 A4 pages, shortcuts dialog opens, **0 console errors**.

## Deliberate non-changes

- Canvas : inspector split remains content-driven (300 px inspector) — a φ split would allocate 550 px to 268 px of controls.
- Delivery sidebar remains 360 px (form measure drives it).
- Top bar 56 px : status bar 34 px = 1.647 (≈ φ, +1.8 %) — kept as observed.
- 1:1 artboard, dark theme, reduced-motion rule, 36 px tool buttons — preserved.
