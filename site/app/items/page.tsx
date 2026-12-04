import { ItemLibraryFromUrl } from "@/components/ItemLibraryFromUrl";
import { itemLibraryUrlKeys } from "@/domain/item-library-url";
import { urlPendingScript } from "@/domain/url-pending";

// Prerendered at build time. Dynamic HTML on EdgeOne Pages is sent without
// compression and is never cached, so every crawler hit on a parameter
// combination used to cost a full render and ~170 KB. The static page is
// served compressed from the edge; the URL selection is applied on the client.
export const dynamic = "force-static";

const hideUntilApplied = urlPendingScript(itemLibraryUrlKeys);

export default function Items() {
  return <>
    <script dangerouslySetInnerHTML={{ __html: hideUntilApplied }} />
    <ItemLibraryFromUrl />
  </>;
}
