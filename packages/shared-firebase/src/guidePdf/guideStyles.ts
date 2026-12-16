/**
 * Print stylesheet of the PDF guide, for A4 pages. Each sector starts a page,
 * and so does each topo after a sector's first.
 */
export const GUIDE_STYLES = `
@page { size: A4; margin: 14mm 12mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body {
  margin: 0;
  color: #222;
  font-family: "Helvetica Neue", Arial, "Liberation Sans", "DejaVu Sans", sans-serif;
  font-size: 10.5pt;
  line-height: 1.35;
}
h1, h2, h3, p { margin: 0; }

.guide-cover { display: flex; flex-direction: column; height: 260mm; break-after: page; }
.guide-cover__photo { flex: 1; min-height: 0; width: 100%; object-fit: cover; border-radius: 3mm; }
.guide-cover__title { padding-top: 12mm; text-align: center; }
.guide-cover__title h1 { font-size: 34pt; }
.guide-cover__badge {
  display: inline-block;
  margin-top: 4mm;
  padding: 1mm 4mm;
  border-radius: 2mm;
  background: #ff4e50;
  color: #fff;
  font-size: 14pt;
}
.guide-cover__counts { margin-top: 4mm; color: #555; font-size: 12pt; }

.guide-contents { break-after: page; }
.guide-contents h2 { margin-bottom: 6mm; font-size: 20pt; }
.guide-contents__list { margin: 0; padding: 0; list-style: none; columns: 2; column-gap: 10mm; }
.guide-contents__list li { padding: 1.5mm 0; border-bottom: 0.3mm solid #e5e5e5; break-inside: avoid; }
.guide-contents__list a { color: inherit; text-decoration: none; }

.guide-sector { break-before: page; }
.guide-sector > h2 { margin-bottom: 3mm; font-size: 18pt; }
.guide-sector__properties { display: flex; flex-wrap: wrap; gap: 1mm 6mm; margin: 0 0 3mm; font-size: 9.5pt; }
.guide-sector__properties div { display: flex; gap: 1.5mm; }
.guide-sector__properties dt { color: #777; }
.guide-sector__properties dd { margin: 0; }

.guide-topo { margin-top: 3mm; }
.guide-topo + .guide-topo { break-before: page; }
.guide-topo__caption { margin-bottom: 2mm; color: #777; font-size: 9pt; }
.guide-topo__frame { text-align: center; }
.guide-topo__figure { position: relative; display: inline-block; max-width: 100%; vertical-align: top; break-inside: avoid; }
.guide-topo__figure img { display: block; max-width: 100%; max-height: 150mm; }
.guide-topo__figure svg { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
.guide-topo__figure path { fill: none; stroke: #e00; stroke-width: 2.5px; vector-effect: non-scaling-stroke; }
.guide-topo__number {
  position: absolute;
  transform: translate(-50%, -50%);
  padding: 0 1.2mm;
  border-radius: 0.8mm;
  background: #000;
  color: #fff;
  font-size: 8pt;
  font-weight: bold;
  line-height: 1.4;
}

.guide-routes { margin: 3mm 0 0; padding: 0; list-style: none; }
.guide-route { padding: 1.5mm 0; border-bottom: 0.3mm solid #eee; break-inside: avoid; }
.guide-route__title { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 2mm; }
.guide-route__number { min-width: 6mm; font-weight: bold; }
.guide-route__name { font-weight: bold; }
.guide-route__rating { color: #d49a00; letter-spacing: 0.3mm; }
.guide-route__height { color: #555; }
.guide-route__desc { margin-top: 0.8mm; color: #444; font-size: 9.5pt; white-space: pre-line; }
.guide-route__tags { display: flex; flex-wrap: wrap; gap: 1mm; margin-top: 1mm; }
.guide-tag { padding: 0.2mm 1.6mm; border-radius: 2mm; background: #f0f0f0; color: #555; font-size: 8pt; }

.guide-unplaced { margin-top: 6mm; }
.guide-unplaced h3 { font-size: 12pt; }
.guide-empty { margin-top: 2mm; color: #888; }
`;
