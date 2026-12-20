import { colorDetails, contrast, readableText } from './color';
import { safeFont } from './config';
import {
  type DeliveryAsset,
  type DeliveryComposition,
  type DeliveryConfig,
  DELIVERY_VARIANTS,
  VARIANT_LABEL,
} from './types';

/**
 * Brand guidelines document: A4 pages rendered from the delivery settings and
 * embedded artwork. The same CSS drives the in-app preview, the standalone
 * HTML export and the print / PDF output, so all three stay identical.
 */

const esc = (value: unknown): string =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const weightNum = (value: string, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(100, Math.min(900, n)) : fallback;
};

export const GUIDE_CSS = `
@page { size: A4 portrait; margin: 0; }

.dlv-guide { font-family: Arial, Helvetica, sans-serif; color: #172033; font-size: 11pt; line-height: 1.55; }
.dlv-guide * { box-sizing: border-box; }
.dlv-guide .page { position: relative; background: #ffffff; width: 210mm; min-height: 297mm; padding: 18mm 17mm 22mm; margin: 0 auto 24px; box-shadow: 0 8px 36px rgba(24, 36, 58, 0.10); display: flex; flex-direction: column; overflow-wrap: anywhere; break-after: page; page-break-after: always; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
.dlv-guide .page:last-child { break-after: auto; page-break-after: auto; }
.dlv-guide .head { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px solid #e4e8ef; padding-bottom: 12px; margin-bottom: 24px; font-size: 9pt; color: #64748b; }
.dlv-guide .foot { position: absolute; bottom: 10mm; left: 17mm; right: 17mm; border-top: 1px solid #e4e8ef; padding-top: 10px; display: flex; justify-content: space-between; gap: 18px; color: #64748b; font-size: 8.5pt; }
.dlv-guide h1 { font-size: 32pt; line-height: 1.08; letter-spacing: -1.2px; margin: 8px 0 16px; font-weight: 800; color: #101828; }
.dlv-guide h2 { font-size: 19pt; line-height: 1.2; margin: 24px 0 10px; font-weight: 700; color: #101828; }
.dlv-guide h3 { font-size: 13pt; line-height: 1.3; margin: 15px 0 7px; font-weight: 700; color: #101828; }
.dlv-guide p { margin: 0 0 13px; }
.dlv-guide .eyebrow { text-transform: uppercase; letter-spacing: 2px; font-weight: 700; font-size: 9pt; color: var(--doc-accent, #4f46e5); }
.dlv-guide .muted { color: #64748b; }
.dlv-guide .small { font-size: 9pt; line-height: 1.5; }
.dlv-guide .lead { font-size: 13pt; line-height: 1.6; color: #475569; }
.dlv-guide .hero { display: flex; justify-content: center; align-items: center; border-radius: 12px; min-height: 80mm; padding: 10mm; margin: 18px 0; border: 1px solid #dce2eb; }
.dlv-guide .hero img { width: 85%; max-height: 58mm; object-fit: contain; }
.dlv-guide .cover-art { min-height: 104mm; margin: 12mm 0 16mm; }
.dlv-guide .cover-art img { width: 82%; max-height: 76mm; object-fit: contain; }
.dlv-guide .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 13px; }
.dlv-guide .card { border: 1px solid #e0e6ee; border-radius: 10px; padding: 15px; break-inside: avoid; }
.dlv-guide .visual { min-height: 40mm; display: flex; justify-content: center; align-items: center; border-radius: 8px; border: 1px solid #dfe5ee; padding: 13px; overflow: hidden; }
.dlv-guide .visual img { display: block; width: 85%; max-height: 30mm; object-fit: contain; }
.dlv-guide .caption { margin: 7px 0 12px; font-size: 9.5pt; font-weight: 600; }
.dlv-guide .empty { display: block; width: 100%; font-size: 10pt; text-align: center; background: #ffffff; color: #64748b; padding: 7px; border-radius: 4px; }
.dlv-guide .callout { padding: 14px 17px; margin: 16px 0; background: #f3f5fa; border-left: 4px solid var(--doc-accent, #4f46e5); border-radius: 3px; break-inside: avoid; }
.dlv-guide .color-card { border: 1px solid #dce2eb; border-radius: 10px; overflow: hidden; break-inside: avoid; }
.dlv-guide .swatch { height: 26mm; padding: 14px; display: flex; align-items: flex-end; font-weight: 700; }
.dlv-guide .color-info { padding: 12px; font-size: 9.5pt; line-height: 1.65; }
.dlv-guide table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 10pt; }
.dlv-guide td, .dlv-guide th { text-align: left; padding: 10px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
.dlv-guide th { background: #f1f5f9; color: #334155; }
.dlv-guide tr { break-inside: avoid; }
.dlv-guide ul { margin: 8px 0 14px; padding-left: 20px; }
.dlv-guide li { margin-bottom: 6px; }
.dlv-guide .sample { padding: 17px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; margin: 12px 0 20px; overflow-wrap: anywhere; }
.dlv-guide .sample-large { font-size: 32pt; line-height: 1.23; margin-bottom: 14px; }
.dlv-guide .wrong img { max-width: 80%; }
.dlv-guide .x-label { color: #b91c1c; font-weight: 700; }
.dlv-guide .clear-stage { display: flex; justify-content: center; align-items: center; min-height: 83mm; background: #f4f6fb; border-radius: 12px; padding: 12px; margin: 18px 0; }
.dlv-guide .clear-box { border: 1.5px dashed #6366f1; background: #e5e7ff; display: flex; align-items: center; justify-content: center; }
.dlv-guide .clear-box img { display: block; background: #ffffff; border: 1px dashed #64748b; }
.dlv-guide .checker { background-color: #ffffff; background-image: linear-gradient(45deg, #e5e7eb 25%, transparent 25%), linear-gradient(-45deg, #e5e7eb 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e5e7eb 75%), linear-gradient(-45deg, transparent 75%, #e5e7eb 75%); background-size: 20px 20px; background-position: 0 0, 0 10px, 10px -10px, -10px 0; }
.dlv-guide .swatch-dot { display: inline-block; width: 12px; height: 12px; border: 1px solid #cbd5e1; border-radius: 3px; vertical-align: -1px; margin-right: 5px; }

@media print {
  .dlv-guide { margin: 0 !important; }
  .dlv-guide .page { margin: 0 !important; box-shadow: none !important; min-height: 296.8mm; }
}
`;

function imageMarkup(asset: DeliveryAsset | undefined, style = ''): string {
  if (!asset) return `<span class="empty">Artwork not supplied</span>`;
  return `<img src="${asset.dataUrl}" alt="Logo artwork" style="${esc(style)}">`;
}

function visual(asset: DeliveryAsset | undefined, bg: string, label: string, style = '', extra = ''): string {
  return `
    <div>
      <div class="visual${extra ? ` ${extra}` : ''}" style="background-color:${bg}">
        ${imageMarkup(asset, style)}
      </div>
      <div class="caption">${esc(label)}</div>
    </div>
  `;
}

export interface GuideResult {
  html: string;
  pages: number;
}

export function renderGuide(config: DeliveryConfig, compositions: DeliveryComposition[]): GuideResult {
  const c = config;
  const palette = c.palette;
  const light = palette.find((p) => p.role === 'Light')?.hex ?? '#ffffff';
  const dark = palette.find((p) => p.role === 'Dark')?.hex ?? '#101828';
  const accent = palette.find((p) => p.role === 'Primary')?.hex ?? '#4f46e5';
  const docAccent = contrast(accent, '#ffffff') >= 4.5 ? accent : '#334155';
  const brand = esc(c.brand || 'Brand Name');
  const primary = compositions.find((x) => x.kind === 'primary') ?? compositions[0];
  const a: DeliveryComposition['assets'] = primary?.assets ?? {};

  const pages: string[] = [];

  const addPage = (section: string, title: string, content: string, cover = false): void => {
    const n = pages.length + 1;
    pages.push(`
      <section class="page" style="--doc-accent:${docAccent}">
        <div class="head">
          <span>${brand} / Brand Identity</span>
          <span>${esc(section)}</span>
        </div>
        ${cover ? '' : `<div class="eyebrow">${esc(section)}</div><h1>${esc(title)}</h1>`}
        ${content}
        <div class="foot">
          <span>${brand} · Version ${esc(c.version)}</span>
          <span>${String(n).padStart(2, '0')}</span>
        </div>
      </section>
    `);
  };

  // 01 — Cover
  addPage(
    'Visual Identity',
    '',
    `
      <div class="eyebrow">Brand Guidelines</div>
      <div class="hero cover-art" style="background:${light}">
        ${imageMarkup(a.color)}
      </div>
      <h1>${brand}</h1>
      <p class="lead">${esc(c.tagline || 'Visual Identity Guidelines')}</p>
      <p class="muted">Brand identity · Logo system · Usage standards</p>
      <div style="margin-top:auto">
        <p class="small">
          Prepared by ${esc(c.designer || 'Design Studio')}<br>
          ${esc(c.date)} · Version ${esc(c.version)}
        </p>
      </div>
    `,
    true,
  );

  // 02 — Introduction
  addPage(
    '01 / Introduction',
    'The brand',
    `
      <p class="lead">${esc(c.description || 'This document defines the approved visual identity and its consistent use across digital and printed applications.')}</p>
      <div class="hero" style="background:${light}">${imageMarkup(a.color)}</div>
      <h2>Consistency creates recognition.</h2>
      <p>Use the supplied artwork rather than recreating the logo. Preserve its shape, proportions, colour relationships and approved spacing in every application.</p>
      <div class="grid2">
        <div class="card">
          <h3>Digital</h3>
          <p class="small">Use SVG for scalable applications and transparent PNG files when vector artwork is not supported.</p>
        </div>
        <div class="card">
          <h3>Print</h3>
          <p class="small">Use approved vector artwork and confirm production requirements with your print provider.</p>
        </div>
      </div>
    `,
  );

  // 03 — Logo system (4 compositions per page)
  for (let start = 0; start < compositions.length; start += 4) {
    const group = compositions.slice(start, start + 4);
    addPage(
      '02 / Logo system',
      start ? 'Additional compositions' : 'Logo compositions',
      `
        <p class="lead">Select the approved composition that best fits the available space without changing its proportions.</p>
        <div class="grid2">
          ${group
            .map((comp) => {
              const asset = comp.assets.color ?? Object.values(comp.assets)[0];
              const bg = comp.assets.color ? light : comp.assets.reverse || comp.assets.white ? dark : light;
              return visual(asset, bg, comp.name);
            })
            .join('')}
        </div>
        <div class="callout">
          <strong>Composition rule</strong><br>
          Do not move the symbol, replace lettering or rearrange individual logo components.
        </div>
        <h3>Selection guidance</h3>
        <p>Use the primary composition wherever space permits. Alternate compositions should only replace it when their proportions better suit the application.</p>
      `,
    );
  }

  // 04 — Colour variations
  const availableVariants = DELIVERY_VARIANTS.filter((key) => a[key]);
  addPage(
    '03 / Artwork',
    'Colour variations',
    `
      <p>Use only the artwork variations supplied for this brand. Reverse artwork is a derived light-ink design for dark backgrounds, not an automatic filter.</p>
      <div class="grid2">
        ${availableVariants
          .map((key) => visual(a[key], key === 'white' || key === 'reverse' ? dark : light, VARIANT_LABEL[key]))
          .join('')}
        ${availableVariants.length === 0 ? '<p>No approved artwork supplied.</p>' : ''}
      </div>
      <div class="callout">Never recolour the logo using an automatic filter, substitute an unapproved colour or change its opacity without approval.</div>
    `,
  );

  // 05 — Background compatibility
  const backgrounds: Array<[string, string, DeliveryComposition['assets'][keyof DeliveryComposition['assets']]]> = [
    ['White', '#ffffff', a[c.lightVariant]],
    ['Brand light', light, a[c.lightVariant]],
    ['Grey', c.greyColor, a[c.greyVariant]],
    ['Dark', dark, a[c.darkVariant]],
    ['Black', '#000000', a[c.darkVariant]],
  ];
  addPage(
    '04 / Backgrounds',
    'Background compatibility',
    `
      <p>Use the indicated artwork on the specified backgrounds. Check actual visibility before publishing.</p>
      <div class="grid2">
        ${backgrounds
          .map(([name, bg, asset], i) =>
            visual(asset, bg, `${name} · ${VARIANT_LABEL[[c.lightVariant, c.lightVariant, c.greyVariant, c.darkVariant, c.darkVariant][i]]} · ${bg.toUpperCase()}`),
          )
          .join('')}
        ${visual(a.color, '#ffffff', 'Transparency inspection', '', 'checker')}
      </div>
      <p class="small muted">The checkerboard represents transparency and is not part of the logo artwork. Photography and textured surfaces require individual review.</p>
    `,
  );

  // 06 — Clear space
  const ratio = a.color?.ratio ?? 3;
  const pct = c.clearSpace / 100;
  const artworkHeight = Math.min(46, 145 / (ratio + 2 * pct), 72 / (1 + 2 * pct));
  const artworkWidth = artworkHeight * ratio;
  const pad = artworkHeight * pct;
  addPage(
    '05 / Spacing',
    'Clear space',
    `
      <p class="lead">Protect the logo from competing text, images, borders and other visual elements.</p>
      <div class="clear-stage">
        <div class="clear-box" style="padding:${pad.toFixed(2)}mm">
          ${imageMarkup(a.color, `width:${artworkWidth.toFixed(2)}mm;height:${artworkHeight.toFixed(2)}mm`)}
        </div>
      </div>
      <h2>Minimum spacing: ${c.clearSpace}%</h2>
      <p>Let H represent the height of the tightly cropped logo artwork. The minimum clear space on every side is defined as ${c.clearSpace}% of H.</p>
      <div class="callout">
        <strong>X = H × ${pct.toFixed(2)}</strong><br>
        Example: at an artwork height of 100 px, maintain at least ${c.clearSpace} px of clear space on each side.
      </div>
      <p class="small muted">The dashed outer boundary represents the protected area. Do not include these construction lines in production artwork.</p>
    `,
  );

  // 07 — Minimum size
  addPage(
    '06 / Sizing',
    'Minimum size',
    `
      <p class="lead">Maintain sufficient size for the logo's details and lettering to remain recognizable.</p>
      <div class="grid2">
        <div class="card">
          <div class="eyebrow">Digital minimum</div>
          <h1>${c.minPx} px</h1>
          <p class="small">Primary logo artwork width</p>
        </div>
        <div class="card">
          <div class="eyebrow">Print minimum</div>
          <h1>${c.minMm} mm</h1>
          <p class="small">Primary logo artwork width</p>
        </div>
      </div>
      <div class="hero" style="background:${light}">
        ${imageMarkup(a.color, `width:${Math.min(c.minMm, 140, 55 * ratio).toFixed(2)}mm;max-height:55mm`)}
      </div>
      <p class="small muted">The printed sample is shown at the specified width where it fits the page. Print at actual size, not Fit to Page, when evaluating physical dimensions.</p>
      <h3>Small-scale applications</h3>
      <p>If the primary logo becomes difficult to read, use an approved simplified composition when available. Do not remove details from the original artwork manually.</p>
      <div class="callout">Always preserve the original aspect ratio. For digital use, avoid enlarging low-resolution PNG files.</div>
    `,
  );

  // 08 — Brand palette
  addPage(
    '07 / Colours',
    'Brand palette',
    `
      <p>Use these digital colour specifications consistently. HEX and RGB values are intended for sRGB applications.</p>
      <div class="grid2">
        ${palette
          .map((p) => {
            const d = colorDetails(p);
            return `
              <div class="color-card">
                <div class="swatch" style="background:${p.hex};color:${readableText(p.hex)}">${esc(p.name)}</div>
                <div class="color-info">
                  <strong>${esc(p.role)}</strong><br>
                  HEX ${d.hex}<br>
                  RGB ${d.rgb.join(', ')}<br>
                  HSL ${d.hsl[0]}°, ${d.hsl[1]}%, ${d.hsl[2]}%
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
      <p class="small muted" style="margin-top:12px">Screen representation varies across displays. Refer to separately verified print specifications for physical production.</p>
    `,
  );

  // 09 — Colour & contrast
  addPage(
    '08 / Colour usage',
    'Colour & contrast',
    `
      <p>Contrast ratios help select readable text and interface colour combinations.</p>
      <table>
        <thead><tr><th>Brand colour</th><th>With white</th><th>With black</th></tr></thead>
        <tbody>
          ${palette
            .map(
              (p) => `
                <tr>
                  <td><span class="swatch-dot" style="background:${p.hex}"></span>${esc(p.name)}</td>
                  <td>${contrast(p.hex, '#ffffff').toFixed(2)}:1</td>
                  <td>${contrast(p.hex, '#000000').toFixed(2)}:1</td>
                </tr>
              `,
            )
            .join('')}
        </tbody>
      </table>
      <h3>Text visibility guidance</h3>
      <ul>
        <li>Normal text: at least 4.5:1 for WCAG AA.</li>
        <li>Large text: at least 3:1 for WCAG AA.</li>
        <li>Meaningful interface graphics: generally 3:1.</li>
      </ul>
      <p class="small muted">These ratios compare individual flat colours. They do not automatically assess an entire logo. Logotypes have an exception under the WCAG text contrast criterion.</p>
      <h2>Print specifications</h2>
      <div class="callout">${esc(c.printNotes.trim() || 'No verified CMYK or spot-colour specification has been supplied. Confirm colour conversion, output profile and proofing requirements with the print provider.')}</div>
    `,
  );

  // 10 — Typography
  addPage(
    '09 / Typography',
    'Typography system',
    `
      <p>Apply the following type families to supporting brand communication. Do not retype or reconstruct the logo itself.</p>
      <h3>Heading family</h3>
      <div class="sample" style="font-family:'${safeFont(c.headingFont)}',Arial,sans-serif;font-weight:${weightNum(c.headingWeight, 700)}">
        <div class="sample-large">Aa Bb Cc 123</div>
        <strong>${esc(c.headingFont || 'Not specified')} / ${esc(c.headingWeight)}</strong>
        <p class="small">ABCDEFGHIJKLMNOPQRSTUVWXYZ<br>abcdefghijklmnopqrstuvwxyz</p>
      </div>
      <h3>Body family</h3>
      <div class="sample" style="font-family:'${safeFont(c.bodyFont)}',Arial,sans-serif;font-weight:${weightNum(c.bodyWeight, 400)}">
        <div class="sample-large">Aa Bb Cc 123</div>
        <strong>${esc(c.bodyFont || 'Not specified')} / ${esc(c.bodyWeight)}</strong>
        <p>The quick brown fox jumps over the lazy dog. 0123456789</p>
      </div>
      <h3>Font licensing</h3>
      <p class="small">${esc(c.fontLicense.trim() || 'Obtain the appropriate licences before using these fonts. Font files are not included unless separately authorized.')}</p>
      <p class="small muted">Samples use locally installed fonts. A fallback typeface may appear if the specified family is unavailable.</p>
    `,
  );

  // 11 — Correct usage
  addPage(
    '10 / Usage',
    'Correct logo usage',
    `
      <div class="grid2">
        ${visual(a[c.lightVariant], light, '01 · Use the approved light-background logo')}
        ${visual(a[c.darkVariant], dark, '02 · Use the approved dark-background logo')}
      </div>
      <h2>Always</h2>
      <ul>
        <li>Use the supplied approved artwork.</li>
        <li>Keep the original proportions.</li>
        <li>Maintain minimum clear space.</li>
        <li>Respect the minimum reproduction size.</li>
        <li>Choose a compatible background.</li>
        <li>Use vector files whenever supported.</li>
        <li>Check visibility at final display size.</li>
        <li>Confirm production requirements before printing.</li>
      </ul>
      <div class="callout">
        <strong>Additional brand instructions</strong><br>
        ${esc(c.usage.trim() || 'Contact the designer before creating a new variation or applying the logo in an untested context.')}
      </div>
    `,
  );

  // 12 — Incorrect usage
  const wrongExamples: Array<[string, string]> = [
    ['Do not stretch', 'transform:scaleX(1.22) scaleY(.65)'],
    ['Do not rotate', 'transform:rotate(-15deg)'],
    ['Do not recolour', 'filter:hue-rotate(140deg) invert(35%)'],
    ['Do not add shadows', 'filter:drop-shadow(7px 8px 4px #0008)'],
    ['Do not reduce opacity', 'opacity:.22'],
    ['Do not distort', 'transform:skewX(-24deg)'],
  ];
  addPage(
    '11 / Restrictions',
    'Incorrect logo usage',
    `
      <p>The following examples intentionally modify the artwork to illustrate unacceptable treatments.</p>
      <div class="grid2">
        ${wrongExamples
          .map(
            ([label, style]) => `
              <div>
                <div class="visual wrong" style="background:${light}">${imageMarkup(a.color, style)}</div>
                <div class="caption x-label">× ${esc(label)}</div>
              </div>
            `,
          )
          .join('')}
      </div>
      <p class="small muted">Also avoid cropping, unauthorized outlines, rearranging elements and low-resolution screenshots.</p>
    `,
  );

  // 13 — Deliverables
  addPage(
    '12 / Deliverables',
    'Which file should I use?',
    `
      <p class="lead">Select the right format for the intended application. Available files depend on the delivered package.</p>
      <table>
        <thead><tr><th>Application</th><th>Format</th><th>Recommendation</th></tr></thead>
        <tbody>
          <tr><td>Website</td><td>SVG</td><td>Sharp at different screen sizes.</td></tr>
          <tr><td>Office documents</td><td>PNG</td><td>Use a transparent high-resolution file.</td></tr>
          <tr><td>Presentations</td><td>SVG / PNG</td><td>Choose the correct background variant.</td></tr>
          <tr><td>Social media</td><td>PNG</td><td>Use approved artwork with safe margins.</td></tr>
          <tr><td>Large signage</td><td>Vector</td><td>Confirm the provider's production format.</td></tr>
          <tr><td>Commercial print</td><td>Print-ready vector PDF</td><td>Request the correct production profile.</td></tr>
        </tbody>
      </table>
      <h2>Choosing a PNG size</h2>
      <p>Use a file at least as large as the required pixel dimensions. Avoid enlarging small PNGs.</p>
      <div class="callout">
        ${c.formats.png && c.sizes.length ? `Selected PNG sizes: ${c.sizes.join(', ')} px, longest edge.` : 'PNG files are not selected for this delivery.'}
      </div>
      <p class="small muted">The guidelines PDF is documentation, not a substitute for a separately prepared commercial-print logo master.</p>
    `,
  );

  // 14 — Rights & contact
  addPage(
    '13 / Support',
    'Rights & contact',
    `
      <div class="hero" style="background:${light}">${imageMarkup(a.color)}</div>
      <h2>Usage and ownership</h2>
      <p>${esc(c.rights.trim() || 'Usage rights, ownership and the transfer of editable source artwork are governed by the applicable written agreement. Third-party fonts and assets remain subject to their own licences.')}</p>
      <h2>Need assistance?</h2>
      <p>Contact the designer for additional formats, special production requirements or new logo variations.</p>
      <div class="card">
        <strong>${esc(c.designer || 'Design Studio')}</strong><br>
        ${esc(c.contact || 'Contact details not supplied')}<br><br>
        <span class="small muted">Version ${esc(c.version)} · ${esc(c.date)}</span>
      </div>
    `,
  );

  return { html: pages.join(''), pages: pages.length };
}

/** Self-contained HTML document with inline styles and embedded artwork. */
export function standaloneGuidelinesHtml(config: DeliveryConfig, guideHtml: string): string {
  const title = esc(`${config.brand || 'Brand'} — Brand Guidelines`);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
html, body { margin: 0; padding: 0; }
body { padding: 24px; background: #edf1f6; }
.print-toolbar { position: sticky; top: 0; z-index: 10; width: 210mm; max-width: 100%; margin: 0 auto 18px; text-align: right; }
.print-toolbar button { border: 0; padding: 13px 22px; border-radius: 8px; background: #172033; color: #ffffff; font: 600 14px Arial, sans-serif; cursor: pointer; }
${GUIDE_CSS}
@media print {
  html, body { padding: 0 !important; margin: 0 !important; background: #ffffff !important; }
  .print-toolbar { display: none !important; }
}
</style>
</head>
<body>
<div class="print-toolbar"><button type="button" onclick="window.print()">Print / Save as PDF</button></div>
<div class="dlv-guide">
${guideHtml}
</div>
</body>
</html>
`;
}
