/**
 * Sprite thumbnails — draw the first frame (top-left) of a critter sprite sheet
 * into canvases. Shared by the classic army composer and the 3D army panel.
 *
 * Each canvas names its image by data-sprite (exact path) or data-animation
 * (folder, file = folder name), else data-iid (assets/sprites/critters/<iid>/).
 * The sheet grid is auto-detected; the frame keeps its aspect ratio
 * (letterboxed). A canvas with data-trim cuts off the frame's transparent margin
 * and stands the figure on the bottom edge, so small thumbnails stay readable.
 * The backing store follows the device pixel ratio so detailed
 * sprites stay crisp on HiDPI screens. A canvas whose image fails is hidden.
 */

import { detectSheetGrid } from './sprite_grid.js';

/** Image URL of a sprite canvas, or '' when it names none. */
function spriteUrl(canvas) {
  if (canvas.dataset.sprite) return canvas.dataset.sprite;
  const anim = canvas.dataset.animation;
  if (anim) {
    const folder = anim.replace(/^\//, '');
    return `${folder}/${folder.split('/').pop()}.webp`;
  }
  const iid = canvas.dataset.iid?.toLowerCase();
  return iid ? `assets/sprites/critters/${iid}/${iid}.webp` : '';
}

/** Box of the non-transparent pixels in the first frame (the whole frame if empty). */
function opaqueBounds(img, fw, fh) {
  const probe = document.createElement('canvas');
  probe.width = fw;
  probe.height = fh;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, fw, fh, 0, 0, fw, fh);
  const { data } = ctx.getImageData(0, 0, fw, fh);
  let left = fw, top = fh, right = -1, bottom = -1;
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      if (data[(y * fw + x) * 4 + 3] <= 16) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (right < 0) return { x: 0, y: 0, w: fw, h: fh };
  return { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

function drawFirstFrame(canvas, img) {
  // Size the backing store to the displayed size (set by CSS, or by the
  // width/height attributes when CSS sets none).
  const cssW = canvas.clientWidth || canvas.width;
  const cssH = canvas.clientHeight || canvas.height;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  // Attribute-sized canvas: keep its layout size now that the attributes grew.
  if (canvas.clientWidth !== cssW || canvas.clientHeight !== cssH) {
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
  }
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const { frameW: fw, frameH: fh } = detectSheetGrid(img);
  const trim = 'trim' in canvas.dataset;
  const box = trim ? opaqueBounds(img, Math.floor(fw), Math.floor(fh)) : { x: 0, y: 0, w: fw, h: fh };
  const scale = Math.min(canvas.width / box.w, canvas.height / box.h);
  const dx = Math.floor((canvas.width - box.w * scale) / 2);
  const dy = Math.floor((canvas.height - box.h * scale) / (trim ? 1 : 2));
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, box.x, box.y, box.w, box.h, dx, dy, box.w * scale, box.h * scale);
}

/**
 * @param {HTMLElement} root
 * @param {string} [selector]
 */
export function drawSpriteThumbs(root, selector = '.critter-sprite-canvas') {
  root.querySelectorAll(selector).forEach((canvas) => {
    const url = spriteUrl(canvas);
    if (!url) {
      canvas.style.display = 'none';
      return;
    }
    const img = new Image();
    img.onload = () => drawFirstFrame(canvas, img);
    img.onerror = () => { canvas.style.display = 'none'; };
    img.src = url;
  });
}
