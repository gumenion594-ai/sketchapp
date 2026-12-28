// Line icons (24x24, stroke = currentColor).

const P = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

export const icons = {
  back: P('<path d="M15 5l-7 7 7 7"/>'),
  move: P('<path d="M12 3v18M3 12h18"/><path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>'),
  undo: P('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  redo: P('<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
  exportView: P('<rect x="4" y="6" width="16" height="12" rx="1.5"/><path d="M2 9V4h5M22 9V4h-5M2 15v5h5M22 15v5h-5"/>'),
  objectView: P('<path d="M3 8V4h4M21 8V4h-4M3 16v4h4M21 16v4h-4"/><path d="M8 15.5c1.5-4 3-6 4.5-6s1 3.5 3.5 3.5"/>'),
  export: P('<path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>'),
  pen: P('<path d="M4 20l1.5-5L16 4.5a2.1 2.1 0 0 1 3 3L8.5 18z"/><path d="M14 6.5l3 3"/>'),
  pencil: P('<path d="M4 20l1.5-5L16 4.5a2.1 2.1 0 0 1 3 3L8.5 18z"/><path d="M5.5 15l3 3"/>'),
  pixel: P('<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16"/><path d="M4 14.7h5.3V20H5a1 1 0 0 1-1-1zM9.3 9.3h5.4v5.4H9.3zM14.7 4H19a1 1 0 0 1 1 1v4.3h-5.3z" fill="currentColor" stroke="none"/>'),
  inker: P('<path d="M12 3l5 7-5 11-5-11z"/><circle cx="12" cy="11" r="1.6"/>'),
  highlighter: P('<path d="M9 15l-4 4h6l2-2"/><path d="M9 15l7-11 4 3-7 11z"/>'),
  eraser: P('<path d="M20 20H9L4 15a2 2 0 0 1 0-2.8L13.2 3a2 2 0 0 1 2.8 0l4 4a2 2 0 0 1 0 2.8L11 19"/><path d="M8 9.5l6.5 6.5"/>'),
  picker: P('<circle cx="15.5" cy="8.5" r="5.5"/><path d="M11.6 12.4L4 20"/><path d="M4 20l-.5.5"/>'),
  lasso: P('<path d="M7 16.5C4.5 15 3 13 3 10.5 3 6.4 7 3 12 3s9 3.4 9 7.5-4 7.5-9 7.5c-1 0-2-.1-2.8-.4" stroke-dasharray="3 2.5"/><path d="M9 17c0 1.7-1.3 3-3 3s-2-1-1.5-2c.6-1.2 2.5-1.5 4.5-1"/>'),
  symmetry: P('<rect x="4.5" y="4.5" width="15" height="15" rx="2"/><path d="M4.5 6.5a2 2 0 0 1 2-2H12v15H6.5a2 2 0 0 1-2-2z" fill="currentColor" fill-opacity=".35" stroke="none"/><path d="M12 1.5v21" stroke-dasharray="2 2.5"/>'),
  perspective: P('<path d="M5 21L9 5M19 21L15 5"/><path d="M5 9h14M3 18h18"/>'),
  fill: P('<path d="M5 11l7-7 7 7-7 7z"/><path d="M5 11h14"/><path d="M20 15c0 0 1.5 2 1.5 3a1.5 1.5 0 0 1-3 0c0-1 1.5-3 1.5-3z" fill="currentColor"/>'),
  penEdit: P('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
  circle: P('<circle cx="12" cy="12" r="7.5"/>'),
  ellipse: P('<ellipse cx="12" cy="12" rx="9" ry="5.5"/>'),
  square: P('<rect x="5" y="5" width="14" height="14" rx="1"/>'),
  line: P('<path d="M5 19L19 5"/>'),
  points: P('<path d="M4 18C7 6 13 20 20 6"/><circle cx="4" cy="18" r="1.8" fill="currentColor"/><circle cx="11" cy="12" r="1.8" fill="currentColor"/><circle cx="20" cy="6" r="1.8" fill="currentColor"/>'),
  radial: P('<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17M4.6 7.8l14.8 8.4M4.6 16.2l14.8-8.4" stroke-dasharray="2 2"/>'),
  plus: P('<path d="M12 5v14M5 12h14"/>'),
  layers: P('<path d="M12 4l9 5-9 5-9-5zM3 14l9 5 9-5"/>'),
  mirrorH: P('<path d="M12 3v18M9 7L3 17h6zM15 7l6 10h-6z"/>'),
  mirrorV: P('<path d="M3 12h18M7 9L17 3v6zM7 15l10 6v-6z"/>'),
  rotate: P('<path d="M20 12a8 8 0 1 1-2.6-5.9M20 3v5h-5"/>'),
  cut: P('<circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/><path d="M8 16L18 3M16 16L6 3"/>'),
  pinned: P('<path d="M9 3h6l-1 6 4 4H6l4-4zM12 13v8"/>'),

  trash: P('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  duplicate: P('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>'),
  up: P('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  down: P('<path d="M12 5v14M6 13l6 6 6-6"/>'),
  indent: P('<path d="M4 6h16M10 12h10M10 18h10M4 10l3 2-3 2"/>'),
  outdent: P('<path d="M4 6h16M10 12h10M10 18h10M7 10l-3 2 3 2"/>'),
  eye: P('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: P('<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7a9.6 9.6 0 0 0 4.4-1"/>'),
  close: P('<path d="M6 6l12 12M18 6L6 18"/>'),
  more: P('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'),
  chevron: P('<path d="M9 6l6 6-6 6"/>'),
  chevronDown: P('<path d="M6 9l6 6 6-6"/>'),
  folder: P('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  collection: P('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M6 4h12"/>'),
  page: P('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
  drawing: P('<path d="M3 17c3-6 5-9 7-9s1 6 3 6 3-4 5-6"/><path d="M19 20H5"/>'),
  color: P('<path d="M12 3c3.5 4.5 6 7.8 6 11a6 6 0 0 1-12 0c0-3.2 2.5-6.5 6-11z"/>'),
  group: P('<path d="M3 8a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  canvas: P('<rect x="3" y="5" width="18" height="14" rx="1.5"/>'),
  animation: P('<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4"/>'),
  book: P('<path d="M12 6c-2-1.5-5-2-8-1.5V19c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V4.5C17 4 14 4.5 12 6z"/><path d="M12 6v14.5"/>'),
  movie: P('<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 8h18M3 16h18M7 4v4M12 4v4M17 4v4M7 16v4M12 16v4M17 16v4"/>'),
  restore: P('<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5"/>'),
  fit: P('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  check: P('<path d="M5 12l5 5 9-10"/>'),
  // a padlock: solid body, round shackle and a keyhole
  lock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M7.5 11V8a4.5 4.5 0 0 1 9 0v3"/><rect x="4.5" y="10.5" width="15" height="11" rx="2.5" fill="currentColor" stroke="none"/><circle cx="12" cy="15.3" r="1.7" fill="#1C1D21" stroke="none"/><path d="M12 16.5v2" stroke="#1C1D21" stroke-width="1.8"/></svg>`,
  unlock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M7.5 11V8a4.5 4.5 0 0 1 8.8-1.3"/><rect x="4.5" y="10.5" width="15" height="11" rx="2.5" fill="currentColor" stroke="none"/><circle cx="12" cy="15.3" r="1.7" fill="#1C1D21" stroke="none"/></svg>`,
  // pens
  watercolour: P('<path d="M12 3c3.2 4.2 5.5 7.3 5.5 10.2a5.5 5.5 0 0 1-11 0C6.5 10.3 8.8 7.2 12 3z"/><path d="M9.5 14.5a2.6 2.6 0 0 0 2.5 2.5" stroke-width="1.5"/>'),
  oil: P('<path d="M14 3l4 4-6.5 6.5-4-4z"/><path d="M7.5 9.5c-2 .5-3 2-3.5 4.5-.4 2.4-1.5 4-1.5 4s4 .5 6.5-1.5c1.6-1.3 2.4-2.7 2.5-3.5"/>'),
  smudge: P('<path d="M9 21v-7.5a1.5 1.5 0 0 1 3 0V12a1.5 1.5 0 0 1 3 0v1a1.5 1.5 0 0 1 3 0v3.5a4.5 4.5 0 0 1-4.5 4.5z"/><path d="M9 14V5a1.5 1.5 0 0 1 3 0v7"/><path d="M3 7h3M2.5 11h3.5" stroke-dasharray="1 2"/>'),
  charcoal: P('<path d="M6 18L16.5 7.5a2.1 2.1 0 0 1 3 3L9 21H6z"/><path d="M3 21l2-1M2.5 18l2 .3" stroke-dasharray="1 1.6"/>'),
  acrylic: P('<path d="M15 3l6 6-3 3-6-6z"/><path d="M12 6L5 13c-1.5 1.5-1.5 3.5 0 5s3.5 1.5 5 0l7-7"/><path d="M6.5 14.5l3 3M8.5 12.5l3 3" stroke-width="1.3"/>'),
  pastel: P('<rect x="9" y="3" width="6" height="13" rx="1" transform="rotate(35 12 9.5)"/><path d="M4 21c2-1 3.5-1 5 0s3 1 5 0" stroke-dasharray="1.5 1.5"/>'),
  shadow: P('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>'),
  light: P('<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>'),
  brush: P('<path d="M20 3c-4 2.5-8 6.5-10.5 10l1.5 1.5C14.5 12 18.5 8 21 4z"/><path d="M9.5 13.5c-2 0-3.5 1.5-3.5 3.5 0 1.5-1 2.5-3 3 3 1.5 7.5 1 8-3 .1-1.2-.4-2.6-1.5-3.5z"/>'),
  import: P('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>'),
  edit: P('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/>'),
  docCanvas: P('<rect x="3" y="5" width="18" height="14" rx="1.5"/>'),
  ref: P('<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>'),
  play: P('<path d="M8 5v14l11-7z" fill="currentColor"/>'),
  pause: P('<rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor"/>'),
  prevFrame: P('<path d="M15 6l-6 6 6 6"/>'),
  nextFrame: P('<path d="M9 6l6 6-6 6"/>'),
  onion: P('<rect x="3" y="7" width="11" height="11" rx="1.5" stroke-dasharray="2 2"/><rect x="10" y="4" width="11" height="11" rx="1.5"/>'),
  newFrame: P('<rect x="4" y="5" width="12" height="14" rx="1.5"/><path d="M19 9v6M16 12h6"/>'),
  newScene: P('<rect x="3" y="5" width="13" height="14" rx="1.5"/><path d="M3 9h13M20 9v6M17 12h6"/>'),
  frames: P('<rect x="3" y="6" width="5" height="12" rx="1"/><rect x="9.5" y="6" width="5" height="12" rx="1"/><rect x="16" y="6" width="5" height="12" rx="1"/>'),
  pages: P('<path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5z"/><path d="M12 6.5v13"/>'),
  newPage: P('<rect x="5" y="3.5" width="11" height="15" rx="1.5"/><path d="M18.5 15v6M15.5 18h6"/>'),
  search: P('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>'),
};

/** Object-type symbols from the design doc's object table. */
const F = (d: string) => `<svg viewBox="0 0 24 24" fill="currentColor" stroke="none">${d}</svg>`;
export const typeSymbols: Record<string, string> = {
  canvas: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7.5" fill="#fff"/></svg>`, // filled circle, white like a new canvas
  group: F('<circle cx="12" cy="12" r="7.5"/>'),                     // filled circle (same as Canvas)
  drawing: P('<path d="M20.5 3.5c-4 2.3-7.7 5.8-10 9l1.8 1.8c3.2-2.3 6.7-6 8.2-10.8z"/><path d="M9.5 13.5c-2.2 0-3.7 1.6-3.7 3.6 0 1.4-.9 2.4-2.8 2.9 3 1.4 7.6 1 8.1-3 .2-1.3-.4-2.6-1.6-3.5z" fill="currentColor"/>'), // brush
  shape: P('<circle cx="12" cy="12" r="7" stroke-width="3.4"/>'),     // thick circle outline
  cutout: P('<circle cx="12" cy="12" r="7.5" stroke-width="2.6" stroke-dasharray="3.2 2.6"/>'),
  line: P('<path d="M4 20L20 4" stroke-width="2.2"/>'),
  gradient: P('<path d="M4 8h14M14 4.5L18 8l-4 3.5M4 16h14M14 12.5l4 3.5-4 3.5"/>'),
  image: P('<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M4 18l5-5 3.5 3.5L15 14l5 5"/>'),
  material: P('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5L12 12l8-4.5M12 12v9"/><path d="M6 11l4 4M6 14.5l3 3M14 16l4-4M14 19.5l5-5" stroke-width="1.2"/>'),
  pattern: F('<rect x="4" y="4" width="5.3" height="5.3"/><rect x="14.7" y="4" width="5.3" height="5.3"/><rect x="9.35" y="9.35" width="5.3" height="5.3"/><rect x="4" y="14.7" width="5.3" height="5.3"/><rect x="14.7" y="14.7" width="5.3" height="5.3"/>'),
  noise: P('<path d="M2.5 12c2-5 4-5 6 0s4 5 6 0 4-5 6.5 0"/>'),
  text: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M5 5.5h14M12 5.5V20"/></svg>`,
  effect: P('<path d="M4 20L15 9"/><path d="M15 9l2-2"/><path d="M17 3v2M20 6h-2M19.5 3.5l-1.3 1.3M11 4v1.5M20 12h-1.5" stroke-width="1.6"/>'),
  mesh: P('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5L12 12l8-4.5M12 12v9"/>'),
  dummy: F('<circle cx="12" cy="4.6" r="2.6"/><path d="M8 8.5h8l-1 7h-1.4l-.4 6h-2.4l-.4-6H9z"/><path d="M9.6 15.5h1.6l-.3 6H8.6zM12.8 15.5h1.6l1 6h-2.3z"/>'),
  lighting: P('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>'),
  particle: F('<circle cx="6" cy="7" r="2.2"/><circle cx="15" cy="5" r="1.2"/><circle cx="17.5" cy="13" r="2.6"/><circle cx="9" cy="15" r="1.5"/><circle cx="5" cy="19.5" r="1"/><circle cx="13.5" cy="19.5" r="1.3"/>'),
  plane: P('<path d="M7 6h14l-4 12H3z"/>'),
  hatching: P('<path d="M4 12L12 4M4 18L18 4M8 20L20 8M14 20l6-6"/>'),
  camera: P('<rect x="3" y="8" width="13" height="10" rx="1.5"/><path d="M16 11.5l5-3v9l-5-3z"/><circle cx="6.5" cy="5" r="2"/><circle cx="12" cy="5" r="2"/>'),
  transition: P('<rect x="3" y="4" width="12" height="10" rx="1.5"/><rect x="9" y="10" width="12" height="10" rx="1.5"/>'),
  fractal: P('<path d="M12 12a1.5 1.5 0 1 1 1.5 1.5A3.5 3.5 0 1 1 17 10a6 6 0 1 1-6-6 8.5 8.5 0 1 1-8.5 8.5"/><circle cx="18" cy="17.5" r="1" fill="currentColor"/><circle cx="5.5" cy="6" r=".8" fill="currentColor"/>'),
  sound: P('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
  video: P('<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M8 3v18M16 3v18M4 7.5h4M4 12h4M4 16.5h4M16 7.5h4M16 12h4M16 16.5h4"/>'),
  scene: P('<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M3 9h18"/>'),
  default: P('<rect x="3" y="5" width="18" height="14" rx="1.5" stroke-dasharray="3 2"/>'),
};

/** Symbol for an object row. Color objects are a dot in their own colour. */
export function typeIcon(type: string, color?: string): string {
  if (type === 'color') return `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" fill="${color || '#000'}" stroke="rgba(255,255,255,.55)" stroke-width="1.2"/></svg>`;
  return typeSymbols[type] ?? typeSymbols.group;
}

export type IconName = keyof typeof icons;

export function icon(name: IconName, cls = ''): string {
  return `<span class="ic ${cls}">${icons[name]}</span>`;
}
