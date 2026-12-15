import { notFound } from "next/navigation";
import Home from "@/app/page";
import { publicHomeQueries } from "@/domain/public-read";
import { requirePublicRead } from "@/server/render-publication";

export const dynamic = "force-static";
export const revalidate = 600;
export function generateStaticParams() { return []; }

export default async function PublicHome({ params }: { params: Promise<{ view: string }> }) {
  const { view } = await params;
  if (!Object.hasOwn(publicHomeQueries, view)) notFound();
  await requirePublicRead();
  return <Home searchParams={Promise.resolve(publicHomeQueries[view as keyof typeof publicHomeQueries])} />;
}
