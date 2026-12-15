import { notFound } from "next/navigation";
import Guide, { metadata } from "@/app/guides/[id]/page";
import { publicSlug } from "@/domain/public-read";
import { requirePublicRead } from "@/server/render-publication";

export { metadata };
export const dynamic = "force-static";
export const revalidate = 600;
export function generateStaticParams() { return []; }

export default async function PublicGuide({ params }: { params: Promise<{ board: string[] }> }) {
  const { board } = await params;
  if (board.length > 2 || !board.every(value => publicSlug.test(value))) notFound();
  const [id, team] = board;
  await requirePublicRead();
  return <Guide params={Promise.resolve({ id })} searchParams={Promise.resolve({ team })} />;
}
