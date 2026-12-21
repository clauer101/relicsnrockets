/**
 * Artifact icon (golden fleur-de-lis) as an image; the PNG is drawn by scripts/gen-artifact-icons.mjs.
 */

/**
 * @param {{isProtected?: boolean, size?: number}} [opts]
 * @returns {string} decorative image; put the meaning on the surrounding element
 */
export function artifactIconHtml({ isProtected = false, size = 24 } = {}) {
  return `<img class="artifact-icon${isProtected ? ' is-protected' : ''}" src="/assets/sprites/hud/artifact.png" width="${size}" height="${size}" alt="">`;
}
