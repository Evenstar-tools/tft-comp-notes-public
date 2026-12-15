import { revalidatePath } from "next/cache";

// Invalidate the public projections only after the database commit. Saving a draft
// must never make a private edit visible or evict otherwise unchanged pages.
export function revalidatePublicReads() {
  // API handlers carry /route tags, not /page tags. Invalidate their shared
  // parent so both filled lists and previously empty results are evicted.
  revalidatePath("/api/item-guide-uses", "layout");
  revalidatePath("/api/search/common", "layout");
  revalidatePath("/read", "layout");
}
