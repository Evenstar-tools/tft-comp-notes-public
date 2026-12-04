// Statically prerendered library pages render their default view, then apply
// the URL's selection after hydration. To avoid flashing the default view on
// deep links, an inline script marks <html> before first paint and the page
// removes the mark once the URL selection is on screen. The CSS in
// app/globals.css reveals the content after 3 seconds regardless.
export const urlPendingAttribute = "data-url-pending";

export function urlPendingScript(keys: readonly string[]) {
  return `(function(){try{var k=${JSON.stringify(keys)},p=new URLSearchParams(location.search);` +
    `if(k.some(function(x){return p.has(x)}))document.documentElement.setAttribute(${JSON.stringify(urlPendingAttribute)},"")}catch(e){}})()`;
}

export function clearUrlPending() {
  document.documentElement.removeAttribute(urlPendingAttribute);
}
