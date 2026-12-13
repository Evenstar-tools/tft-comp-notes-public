/** @param {string} src */
export function smallPortrait(src) {
  return src.replace(/^(\/assets\/datatft\/[\w-]+-portrait)\.jpg$/, "$1.webp");
}

// Only the two local collections produced by prepare-small-portraits have thumbnails.
/** @param {string} src */
export function compactIcon(src) {
  return src.replace(/^\/assets\/(datatft\/[\w-]+-portrait|items\/[\w-]+)\.webp$/, "/assets/compact/$1.webp");
}

/** @param {string} src */
export function splashPreview(src) {
  return src.replace(/^(\/assets\/datatft\/[\w-]+-splash)\.jpg$/, "$1.webp");
}
