/**
 * Pins the app to the visible area (iOS Safari: toolbars expand/collapse and the page
 * can shift under them). The body is sized and moved to
 * the visual viewport, and a transform makes it the containing block of every fixed element,
 * so the ribbon, dock and panels always sit exactly on the visible edges.
 */

export function startViewportFit() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement.style;
  const apply = () => {
    root.setProperty('--vv-top', `${vv.offsetTop}px`);
    root.setProperty('--vv-left', `${vv.offsetLeft}px`);
    root.setProperty('--vv-h', `${vv.height}px`);
    root.setProperty('--vv-w', `${vv.width}px`);
    if (scrollY || scrollX) scrollTo(0, 0); // nothing should ever scroll the document
  };
  apply();
  vv.addEventListener('resize', apply);
  vv.addEventListener('scroll', apply);
  window.addEventListener('scroll', apply);
  window.addEventListener('orientationchange', apply);
}
