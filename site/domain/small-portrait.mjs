/** @param {string} src */
export function smallPortrait(src) {
  return src.replace(/^(\/assets\/datatft\/[\w-]+-portrait)\.jpg$/, "$1.webp");
}

/** @param {string} src */
export function splashPreview(src) {
  return src.replace(/^(\/assets\/datatft\/[\w-]+-splash)\.jpg$/, "$1.webp");
}
