/**
 * Sprite thumbnails — draw the first frame (top-left) of a critter sprite sheet
 * into canvases. Shared by the classic army composer and the 3D army panel.
 *
 * Each canvas names its image by data-sprite (exact path) or data-animation
 * (folder, file = folder name), else data-iid (assets/sprites/critters/<iid>/).
 * The sheet grid is auto-detected; the frame keeps its aspect ratio
 * (letterboxed). The backing store follows the device pixel ratio so detailed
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
  const scale = Math.min(canvas.width / fw, canvas.height / fh);
  const dx = Math.floor((canvas.width - fw * scale) / 2);
  const dy = Math.floor((canvas.height - fh * scale) / 2);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, fw, fh, dx, dy, fw * scale, fh * scale);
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
