/**
 * Stroke icons of the HUD (Burgfried design), drawn in `currentColor` unless a
 * color is given. Decorative: always aria-hidden — buttons carry the label.
 */

const PATHS = {
  gold: '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M9.5 10h4a1.5 1.5 0 010 3h-3a1.5 1.5 0 000 3h4"/>',
  culture: '<path d="M5 4h14v6a7 7 0 01-14 0z"/><path d="M9 9h.01M15 9h.01M9 13c1.5 1.5 4.5 1.5 6 0"/>',
  life: '<path d="M12 20s-7-4.5-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.5-7 10-7 10z"/>',
  messages: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
  rankings: '<path d="M8 4h8v5a4 4 0 01-8 0zM8 6H5a3 3 0 003 4M16 6h3a3 3 0 01-3 4M12 13v4M8 20h8M10 17h4"/>',
  settings: '<path d="M19.4 10.2L21.9 10.7L21.9 13.3L19.4 13.8L18.5 16.0L19.9 18.1L18.1 19.9L16.0 18.5L13.8 19.4L13.3 21.9L10.7 21.9L10.2 19.4L8.0 18.5L5.9 19.9L4.1 18.1L5.5 16.0L4.6 13.8L2.1 13.3L2.1 10.7L4.6 10.2L5.5 8.0L4.1 5.9L5.9 4.1L8.0 5.5L10.2 4.6L10.7 2.1L13.3 2.1L13.8 4.6L16.0 5.5L18.1 4.1L19.9 5.9L18.5 8.0z"/><circle cx="12" cy="12" r="3"/>',
  buildings: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>',
  research: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3"/>',
  army: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  workshop: '<path d="M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  chevron: '<path d="M6 15l6-6 6 6"/>',
  swords: '<path d="M3 3h2.5L17 14.5 14.5 17 3 5.5zM21 3h-2.5L7 14.5 9.5 17 21 5.5z" fill="currentColor" stroke-width="1"/><path d="M12.5 19l6.5-6.5M11.5 19L5 12.5M16 16l4.5 4.5M8 16l-4.5 4.5"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  eye: '<path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/>',
  pencil: '<path d="M4 20h4L20 8l-4-4L4 16z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  lock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',
};

/**
 * @param {keyof PATHS} name
 * @param {{size?:number, color?:string}} [opts]
 * @returns {string} inline SVG markup
 */
export function icon(name, { size = 20, color = 'currentColor' } = {}) {
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
}
