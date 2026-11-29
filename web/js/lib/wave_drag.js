/**
 * Wave reordering by drag and drop (desktop) and long-press drag (touch).
 * Shared by the classic army composer and the 3D army panel.
 *
 * Visual model: the dragged tile becomes an invisible placeholder (the
 * `draggingClass`, styled opacity:0) in its original DOM position. All other
 * tiles shift via CSS transform to show the gap at the drop target. On drop one
 * insertBefore finalizes the DOM order, transforms are cleared and
 * `onReorder(waveIds)` is called with the new order (data-wave-id of each tile).
 */

const DEADZONE_PX = 18; // touch: don't flip the target when the finger is near a tile midpoint
const LONG_PRESS_MS = 500;

/**
 * @param {HTMLElement} container  holds the wave tiles (and optionally the add tile)
 * @param {{tileSelector:string, addSelector?:string, lockSelector?:string,
 *          draggingClass:string, onReorder:(waveIds:number[]) => Promise<unknown>,
 *          onInvalid?:() => Promise<unknown>}} opts
 *   lockSelector: elements disabled while the reorder request runs
 *   onInvalid: called (instead of onReorder) when the tile ids are unusable
 */
export function initWaveDragDrop(container, opts) {
  const { tileSelector, addSelector, lockSelector, draggingClass, onReorder, onInvalid } = opts;
  const tiles = () => [...container.querySelectorAll(tileSelector)];

  let srcEl = null;
  let srcIdx = -1;
  let dstIdx = -1;
  let step = 0; // tile step (width + gap) for the shift animation
  let rects = []; // viewport rects at drag start, for 2-D touch detection

  const begin = (tile) => {
    const all = tiles();
    srcEl = tile;
    srcIdx = all.indexOf(tile);
    dstIdx = srcIdx;
    step = all.length >= 2 ? all[1].offsetLeft - all[0].offsetLeft : (all[0]?.offsetWidth ?? 80) + 8;
  };

  const clear = () => {
    tiles().forEach((t) => { t.style.transition = 'none'; t.style.transform = ''; });
    srcEl?.classList.remove(draggingClass);
  };

  const done = () => {
    srcEl = null; srcIdx = -1; dstIdx = -1; step = 0; rects = [];
    requestAnimationFrame(() => tiles().forEach((t) => { t.style.transition = ''; }));
  };

  // Slide the other tiles to show a gap at dst
  const applyShifts = () => {
    tiles().forEach((t, i) => {
      if (i === srcIdx) return;
      let shift = 0;
      if (srcIdx < dstIdx && i > srcIdx && i < dstIdx) shift = -step;
      else if (srcIdx > dstIdx && i >= dstIdx && i < srcIdx) shift = step;
      t.style.transform = shift ? `translateX(${Math.round(shift)}px)` : '';
    });
  };

  // Commit: transitions off → transforms cleared → DOM move → transitions back
  // next frame (prevents a jump-back animation).
  const finalize = (dst) => {
    if (!srcEl) return;
    const all = tiles();
    clear();
    let ids = null;
    if (dst !== srcIdx && dst !== srcIdx + 1) {
      const addTile = addSelector ? container.querySelector(addSelector) : null;
      container.insertBefore(srcEl, dst >= all.length ? addTile : all[dst]);
      ids = tiles().map((t) => parseInt(t.dataset.waveId, 10));
    }
    done();
    if (!ids) return;
    const locked = lockSelector ? [...container.querySelectorAll(lockSelector)] : [];
    locked.forEach((b) => { b.disabled = true; });
    const valid = !ids.some(Number.isNaN) && new Set(ids).size === ids.length;
    const req = valid ? onReorder(ids) : (onInvalid?.() ?? Promise.resolve());
    Promise.resolve(req).finally(() => locked.forEach((b) => { b.disabled = false; }));
  };

  const reset = () => {
    if (!srcEl) return;
    clear();
    done();
  };

  // Row-aware insertion index from touch coordinates: group the other tiles by
  // visual row, take the row closest to ty, resolve before/after by tx.
  const dstFromTouch = (tx, ty) => {
    const rows = [];
    rects.forEach((r, i) => {
      if (i === srcIdx) return;
      const row = rows.find((ri) => Math.abs(rects[ri[0]].top - r.top) < r.height * 0.6);
      if (row) row.push(i);
      else rows.push([i]);
    });
    if (!rows.length) return dstIdx;
    let best = rows[0];
    let bestDist = Infinity;
    for (const row of rows) {
      const r = rects[row[0]];
      const dist = Math.abs(ty - (r.top + r.bottom) / 2);
      if (dist < bestDist) { bestDist = dist; best = row; }
    }
    best.sort((a, b) => rects[a].left - rects[b].left);
    for (let k = 0; k < best.length; k++) {
      const i = best[k];
      const mid = rects[i].left + rects[i].width / 2;
      if (tx < mid - DEADZONE_PX) return i;
      if (tx <= mid + DEADZONE_PX) return dstIdx;
      if (k === best.length - 1) return i + 1;
    }
    return dstIdx;
  };

  // ── Desktop: HTML5 drag and drop ──
  const onDragStart = (e) => {
    begin(e.currentTarget);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', srcEl.dataset.waveId);
    e.dataTransfer.setDragImage(srcEl, e.offsetX, e.offsetY);
    requestAnimationFrame(() => srcEl?.classList.add(draggingClass));
  };

  const onDragOver = (e) => {
    if (!srcEl) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const over = e.currentTarget;
    const overIdx = tiles().indexOf(over);
    if (overIdx === -1 || over === srcEl) return;
    // Dead zone: commit only when the cursor is clearly past the midpoint
    const rect = over.getBoundingClientRect();
    const dz = rect.width * 0.2;
    const mid = rect.left + rect.width / 2;
    let dst;
    if (e.clientX < mid - dz) dst = overIdx;
    else if (e.clientX > mid + dz) dst = overIdx + 1;
    else return;
    if (dst === dstIdx) return;
    dstIdx = dst;
    applyShifts();
  };

  const onDrop = (e) => {
    e.preventDefault();
    if (srcEl) finalize(dstIdx === -1 ? srcIdx : dstIdx);
  };

  // ── Touch: long press, then drag a ghost copy ──
  let pressTimer = null;
  let ghost = null;
  let startX = 0;
  let startY = 0;
  let touchDrag = false;
  const blockSelect = (e) => e.preventDefault();

  const cancelPress = () => {
    clearTimeout(pressTimer);
    pressTimer = null;
    document.removeEventListener('selectstart', blockSelect);
  };

  const makeGhost = (tile) => {
    const rect = tile.getBoundingClientRect();
    ghost = tile.cloneNode(true);
    // cloneNode does not copy canvas pixels — replace each with a snapshot
    tile.querySelectorAll('canvas').forEach((src, i) => {
      const dst = ghost.querySelectorAll('canvas')[i];
      if (!dst) return;
      try {
        const img = document.createElement('img');
        img.src = src.toDataURL();
        img.style.cssText = dst.style.cssText;
        img.style.width = dst.style.width || src.style.width || `${src.width}px`;
        img.style.height = dst.style.height || src.style.height || `${src.height}px`;
        dst.replaceWith(img);
      } catch { /* tainted canvas — leave blank */ }
    });
    ghost.style.cssText = 'position:fixed;pointer-events:none;z-index:9999;opacity:0.85;'
      + `width:${rect.width}px;height:${rect.height}px;`
      + `left:${rect.left + rect.width / 2}px;top:${rect.top + rect.height / 2}px;`
      + 'transform:translate(-50%,-50%) scale(1.08);'
      + 'border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,0.7);transition:none;';
    document.body.appendChild(ghost);
  };

  const onTouchStart = (e) => {
    if (e.touches.length !== 1) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    touchDrag = false;
    const tile = e.currentTarget;
    document.addEventListener('selectstart', blockSelect);
    pressTimer = setTimeout(() => {
      document.removeEventListener('selectstart', blockSelect);
      begin(tile);
      // Safe: touchmove prevents scrolling during the drag
      rects = tiles().map((t) => t.getBoundingClientRect());
      touchDrag = true;
      tile.classList.add(draggingClass);
      makeGhost(tile);
      navigator.vibrate?.(40);
    }, LONG_PRESS_MS);
  };

  const onTouchMove = (e) => {
    if (!touchDrag) {
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) cancelPress();
      return;
    }
    e.preventDefault();
    const tx = e.touches[0].clientX;
    const ty = e.touches[0].clientY;
    if (ghost) { ghost.style.left = `${tx}px`; ghost.style.top = `${ty}px`; }
    const dst = dstFromTouch(tx, ty);
    if (dst !== dstIdx) {
      dstIdx = dst;
      applyShifts();
    }
  };

  const onTouchEnd = () => {
    cancelPress();
    ghost?.remove();
    ghost = null;
    if (!touchDrag) return;
    touchDrag = false;
    finalize(dstIdx);
  };

  tiles().forEach((tile) => {
    tile.setAttribute('draggable', 'true');
    tile.addEventListener('dragstart', onDragStart);
    tile.addEventListener('dragover', onDragOver);
    tile.addEventListener('drop', onDrop);
    tile.addEventListener('dragend', reset);
    tile.addEventListener('touchstart', onTouchStart, { passive: true });
    tile.addEventListener('touchmove', onTouchMove, { passive: false });
    tile.addEventListener('touchend', onTouchEnd);
    tile.addEventListener('touchcancel', onTouchEnd);
  });

  // Accept drops on the gaps between tiles too (else a "forbidden" cursor shows)
  container.addEventListener('dragover', (e) => {
    if (!srcEl) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  });
  container.addEventListener('drop', onDrop);
}
