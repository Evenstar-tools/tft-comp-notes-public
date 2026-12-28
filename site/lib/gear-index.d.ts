// Available before the first Next build in a fresh checkout.
declare module "*/.gear-index/index.json" {
  const index: {
    defaultItem: string;
    standard: import("../data/item-wearers").WearerSnapshot;
    special: import("../data/item-wearers").WearerSnapshot;
    parts: Record<string, string>;
    emblemIds: string[];
  };
  export default index;
}

declare module "*/.gear-index/completed.json" {
  const items: [string, string][];
  export default items;
}
