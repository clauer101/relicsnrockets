/**
 * Temporary diagnostic: `?vv` on the URL prints the real viewport numbers on screen, with
 * colored markers on the four screen edges, so iOS bottom/top gaps can be read off a screenshot.
 * Remove once the iOS full-screen layout is settled.
 */

export function startViewportDebug() {
  if (!new URLSearchParams(location.search).has('vv')) return;

  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.append(probe);

  const mark = (css) => {
    const m = document.createElement('div');
    m.style.cssText = `position:fixed;z-index:99998;pointer-events:none;${css}`;
    document.body.append(m);
  };
  mark('left:0;right:0;top:0;height:3px;background:#f0f');
  mark('left:0;right:0;bottom:0;height:3px;background:#0ff');
  mark('top:0;bottom:0;left:0;width:3px;background:#ff0');
  mark('top:0;bottom:0;right:0;width:3px;background:#0f0');

  const out = document.createElement('pre');
  out.style.cssText = 'position:fixed;z-index:99999;left:8px;right:8px;top:35%;margin:0;padding:6px;font:11px/1.35 monospace;color:#7ee787;background:rgba(0,0,0,.8);pointer-events:none;white-space:pre-wrap';
  document.body.append(out);

  const paint = () => {
    const vv = window.visualViewport;
    const cs = getComputedStyle(probe);
    const edge = document.querySelector('.dock')?.getBoundingClientRect();
    out.textContent = [
      `standalone: ${navigator.standalone ?? matchMedia('(display-mode: standalone)').matches}`,
      `screen: ${screen.width}x${screen.height}`,
      `innerWxH: ${innerWidth}x${innerHeight}  outer: ${outerWidth}x${outerHeight}`,
      `html client: ${document.documentElement.clientWidth}x${document.documentElement.clientHeight}`,
      `body rect: ${JSON.stringify(document.body.getBoundingClientRect().toJSON(), (k, v) => (typeof v === 'number' ? Math.round(v) : v))}`,
      `visualViewport: ${vv ? `${Math.round(vv.width)}x${Math.round(vv.height)} top=${Math.round(vv.offsetTop)} scale=${vv.scale}` : 'n/a'}`,
      `safe t/r/b/l: ${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`,
      `scrollY: ${scrollY}  docScrollH: ${document.documentElement.scrollHeight}`,
      `dock rect: ${edge ? `top=${Math.round(edge.top)} bottom=${Math.round(edge.bottom)}` : 'n/a'}`,
    ].join('\n');
  };
  paint();
  for (const t of [window, window.visualViewport]) t?.addEventListener('resize', paint);
  window.visualViewport?.addEventListener('scroll', paint);
  window.addEventListener('scroll', paint);
  setInterval(paint, 1000);
}
