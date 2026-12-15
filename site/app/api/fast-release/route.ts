import { deliverFast } from "@/server/fast-delivery";
import { revalidatePublicReads } from "@/server/revalidate-public";

export async function POST(request: Request) {
  return deliverFast(request, revalidatePublicReads);
}
