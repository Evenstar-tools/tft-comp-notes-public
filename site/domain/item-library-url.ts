// Query keys that change what the equipment page shows. app/items/page.tsx
// hides the static default view while any of them is present, until
// components/ItemLibraryFromUrl.tsx has applied the URL's selection.
export const itemLibraryUrlKeys = ["item", "unit", "view", "q", "order", "sort", "exclude", "wearer", "from", "builds", "stats"];
export const pendingAttribute = "data-gear-pending";
