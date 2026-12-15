import { notFound } from "next/navigation";
import Combos, { metadata as combos } from "@/app/combos/page";
import Medley, { metadata as medley } from "@/app/traits/medley/page";
import Updates, { metadata as updates } from "@/app/updates/page";
import { requirePublicRead } from "@/server/render-publication";

export const dynamic = "force-static";
export const revalidate = 600;
export function generateStaticParams() { return []; }
type Props = { params: Promise<{ tool: string }> };

export async function generateMetadata({ params }: Props) {
  const { tool } = await params;
  return tool === "combos" ? combos : tool === "medley" ? medley : updates;
}

export default async function PublicTool({ params }: Props) {
  const { tool } = await params;
  if (tool === "updates") return <Updates searchParams={Promise.resolve({})} />;
  if (tool === "medley") return <Medley searchParams={Promise.resolve({})} />;
  if (tool !== "combos") notFound();
  await requirePublicRead();
  return <Combos />;
}
