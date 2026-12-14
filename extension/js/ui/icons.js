// Inline stroke icons on a 24px grid. Elements are [tag, attributes].

const SHAPES = {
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
  layers: [
    ['path', { d: 'M12 4l8 4.5-8 4.5-8-4.5z' }],
    ['path', { d: 'M4 13l8 4.5 8-4.5' }],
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
