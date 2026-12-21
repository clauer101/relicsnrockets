/**
 * Splash picture of a building or research item (server field `image`, a sprite
 * folder), shown darkened behind its box (CSS `.has-bg`).
 */

/** URL of the splash picture of a catalog item, or '' when it has none. */
export function splashUrl(info) {
  return info?.image ? `/${info.image}/${info.image.split('/').pop()}.webp` : '';
}
