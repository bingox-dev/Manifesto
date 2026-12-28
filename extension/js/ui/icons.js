// Inline stroke icons on a 24px grid. Elements are [tag, attributes].

const SHAPES = {
  trash: [['path', { d: 'M4 7h16M9.5 11v6M14.5 11v6M6 7l1 13h10l1-13M9 7V4h6v3' }]],
  sidebar: [
    ['rect', { x: 3.5, y: 5, width: 17, height: 14, rx: 2 }],
    ['path', { d: 'M15 5v14M17.5 9h.5M17.5 12h.5' }],
  ],
  moon: [['path', { d: 'M20 15.5A8.5 8.5 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5Z' }]],
  sun: [['circle', { cx: 12, cy: 12, r: 4 }], ['path', { d: 'M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19' }]],
  logo: [
    ['path', { d: 'M4 6h10' }],
    ['path', { d: 'M4 12h10' }],
    ['path', { d: 'M4 18h6' }],
    ['path', { d: 'M15.5 14.5v6l5-3z', fill: 'currentColor' }],
  ],
  close: [['path', { d: 'M7 7l10 10M17 7L7 17' }]],
  search: [
    ['circle', { cx: 11, cy: 11, r: 6.5 }],
    ['path', { d: 'M20 20l-4.2-4.2' }],
  ],
  sliders: [
    ['path', { d: 'M4 7h9M17 7h3M4 17h3M11 17h9' }],
    ['circle', { cx: 15, cy: 7, r: 2 }],
    ['circle', { cx: 9, cy: 17, r: 2 }],
  ],
  copy: [
    ['rect', { x: 8.5, y: 8.5, width: 11, height: 11, rx: 2.5 }],
    ['path', { d: 'M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2' }],
  ],
  check: [['path', { d: 'M5 12.5l4.5 4.5L19 7.5' }]],
  chevron: [['path', { d: 'M6 9l6 6 6-6' }]],
  expand: [['path', { d: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7' }]],
  shrink: [['path', { d: 'M20 10h-6V4m0 6 7-7M4 14h6v6m0-6-7 7' }]],
  layers: [
    ['path', { d: 'M12 4l8 4.5-8 4.5-8-4.5z' }],
    ['path', { d: 'M4 13l8 4.5 8-4.5' }],
  ],
  mark: [
    ['path', { d: 'M4.5 5.5h14.7M4.5 12h8.7M4.5 18.5h5.2', 'stroke-width': 2.25 }],
    ['path', { d: 'M15.6 15.2Q15.6 13.8 16.9 14.5L21.5 17.3Q22.8 18 21.5 18.8L16.9 21.6Q15.6 22.3 15.6 20.9Z', fill: 'currentColor', stroke: 'none' }],
  ],
  // Popup glyphs from Lucide. See icons/Lucide-LICENSE.txt.
  film: [
    ['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2' }],
    ['path', { d: 'M7 3v18' }],
    ['path', { d: 'M3 7.5h4' }],
    ['path', { d: 'M3 12h18' }],
    ['path', { d: 'M3 16.5h4' }],
    ['path', { d: 'M17 3v18' }],
    ['path', { d: 'M17 7.5h4' }],
    ['path', { d: 'M17 16.5h4' }],
  ],
  gear: [
    ['path', { d: 'M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915' }],
    ['circle', { cx: '12', cy: '12', r: '3' }],
  ],
  pane: [
    ['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2' }],
    ['path', { d: 'M15 3v18' }],
  ],
  filters: [
    ['path', { d: 'M10 5H3' }],
    ['path', { d: 'M12 19H3' }],
    ['path', { d: 'M14 3v4' }],
    ['path', { d: 'M16 17v4' }],
    ['path', { d: 'M21 12h-9' }],
    ['path', { d: 'M21 19h-5' }],
    ['path', { d: 'M21 5h-7' }],
    ['path', { d: 'M8 10v4' }],
    ['path', { d: 'M8 12H3' }],
  ],
  magnify: [
    ['path', { d: 'm21 21-4.34-4.34' }],
    ['circle', { cx: '11', cy: '11', r: '8' }],
  ],
  arrows: [
    ['path', { d: 'm7 15 5 5 5-5' }],
    ['path', { d: 'm7 9 5-5 5 5' }],
  ],
  fileEdit: [
    ['path', { d: 'M14.364 13.634a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506l4.013-4.009a1 1 0 0 0-3.004-3.004z' }],
    ['path', { d: 'M14.487 7.858A1 1 0 0 1 14 7V2' }],
    ['path', { d: 'M20 19.645V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l2.516 2.516' }],
    ['path', { d: 'M8 18h1' }],
  ],
  copyMore: [
    ['line', { x1: '15', x2: '15', y1: '12', y2: '18' }],
    ['line', { x1: '12', x2: '18', y1: '15', y2: '15' }],
    ['rect', { width: '14', height: '14', x: '8', y: '8', rx: '2', ry: '2' }],
    ['path', { d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' }],
  ],
  display: [
    ['rect', { width: '20', height: '14', x: '2', y: '3', rx: '2' }],
    ['line', { x1: '8', x2: '16', y1: '21', y2: '21' }],
    ['line', { x1: '12', x2: '12', y1: '17', y2: '21' }],
  ],
  tracks: [
    ['path', { d: 'M2 10v3' }],
    ['path', { d: 'M6 6v11' }],
    ['path', { d: 'M10 3v18' }],
    ['path', { d: 'M14 8v7' }],
    ['path', { d: 'M18 5v13' }],
    ['path', { d: 'M22 10v3' }],
  ],
  terminal: [
    ['path', { d: 'M12 19h8' }],
    ['path', { d: 'm4 17 6-6-6-6' }],
  ],
  pencil: [
    ['path', { d: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z' }],
    ['path', { d: 'm15 5 4 4' }],
  ],
  captions: [
    ['rect', { width: '18', height: '14', x: '3', y: '5', rx: '2', ry: '2' }],
    ['path', { d: 'M7 15h4m4 0h2M7 11h2m4 0h4' }],
  ],
  lock: [
    ['rect', { x: 5, y: 10.5, width: 14, height: 9.5, rx: 2.5 }],
    ['path', { d: 'M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5' }],
  ],
  download: [['path', { d: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14' }]],
  info: [
    ['circle', { cx: 12, cy: 12, r: 8.5 }],
    ['path', { d: 'M12 11v5M12 8h.01' }],
  ],
};

const NS = 'http://www.w3.org/2000/svg';

export function icon(name, size = 16, strokeWidth) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `icon icon-${name}`);
  if (strokeWidth) svg.style.strokeWidth = strokeWidth;
  for (const [tag, attrs] of SHAPES[name] || []) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
  }
  return svg;
}

/** Replaces every <i data-icon="name"> placeholder with its SVG. */
export function mountIcons(root = document) {
  for (const n of root.querySelectorAll('i[data-icon]'))
    n.replaceWith(icon(n.dataset.icon, Number(n.dataset.size) || 16, n.dataset.stroke));
}
