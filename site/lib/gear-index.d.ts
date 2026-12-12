// Available before the first Next build in a fresh checkout.
declare module "*/.gear-index/item-wearers.json" {
  const snapshot: import("../data/item-wearers").WearerSnapshot;
  export default snapshot;
}
