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
  lock: P('<path d="M7.5 10.5V7.5a4.5 4.5 0 0 1 9 0v3"/><rect x="4.5" y="10.5" width="15" height="11" rx="2.5"/><path d="M12 15v2.5"/><circle cx="12" cy="14.6" r="0.9" fill="currentColor"/>'),
  ref: P('<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>'),
};

export type IconName = keyof typeof icons;

export function icon(name: IconName, cls = ''): string {
  return `<span class="ic ${cls}">${icons[name]}</span>`;
}
