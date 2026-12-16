"use client";
import { useEffect, useMemo, useSyncExternalStore, type ComponentProps } from "react";
import { gearFilters, type GearPageParams } from "@/domain/gear-library";
import { clearUrlPending } from "@/domain/url-pending";
import { itemGuideOrigin } from "@/domain/links";
import { ItemLibrary } from "./ItemLibrary";
import { ItemRequestsReady } from "./item-library-requests";

type LibraryProps = ComponentProps<typeof ItemLibrary>;

const staticProps: LibraryProps = { initialFilters: gearFilters({}) };

function propsFromUrl(search: string): LibraryProps {
  const params = Object.fromEntries(new URLSearchParams(search)) as GearPageParams;
  return {
    itemId: params.item,
    unitId: params.unit,
    initialView: params.parts ? "all" : params.view,
    initialFilters: gearFilters(params),
    initialPeriod: params.stats,
    openBuilds: params.builds === "1",
    origin: itemGuideOrigin(params.from),
  };
}

// The equipment page is prerendered once without query parameters so EdgeOne
// can serve it as a compressed, cacheable static file. Deep links such as
// /items?item=…&unit=… are applied here after hydration by remounting the
// library with the URL's selection, which keeps ItemLibrary's own logic as is.
const noSubscription = () => () => {};

export function ItemLibraryFromUrl() {
  // false while hydrating the prerendered HTML, true afterwards and on
  // client-side navigations, where the URL can be read during the first render.
  const hydrated = useSyncExternalStore(noSubscription, () => true, () => false);
  // Read once per mount; later URL changes are handled inside ItemLibrary.
  const urlProps = useMemo(() => hydrated && window.location.search ? propsFromUrl(window.location.search) : undefined,
    [hydrated]);
  useEffect(() => {
    if (hydrated) clearUrlPending();
  }, [hydrated]);
  return <div className="url-pending-scope">
    <ItemRequestsReady value={hydrated}>
      <ItemLibrary key={urlProps ? "url" : "static"} {...(urlProps ?? staticProps)} />
    </ItemRequestsReady>
  </div>;
}
