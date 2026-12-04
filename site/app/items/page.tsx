import { ItemLibraryFromUrl } from "@/components/ItemLibraryFromUrl";
import { itemLibraryUrlKeys, pendingAttribute } from "@/domain/item-library-url";

// Prerendered at build time. Dynamic HTML on EdgeOne Pages is sent without
// compression and is never cached, so every crawler hit on a parameter
// combination used to cost a full render and ~170 KB. The static page is
// served compressed from the edge; the URL selection is applied on the client.
export const dynamic = "force-static";

// Hide the default selection until the client applies the URL's selection,
// so deep links do not flash the default item. The CSS reveals it after a few
// seconds regardless, in case scripts fail.
const hideUntilApplied = `(function(){try{var k=${JSON.stringify(itemLibraryUrlKeys)},p=new URLSearchParams(location.search);` +
  `if(k.some(function(x){return p.has(x)}))document.documentElement.setAttribute(${JSON.stringify(pendingAttribute)},"")}catch(e){}})()`;

export default function Items() {
  return <>
    <script dangerouslySetInnerHTML={{ __html: hideUntilApplied }} />
    <ItemLibraryFromUrl />
  </>;
}
