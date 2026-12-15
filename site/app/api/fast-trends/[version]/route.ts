import { readFastTrends } from "@/server/fast-release";

export const dynamic = "force-static";
export const revalidate = 3600;
export const generateStaticParams = () => [];

export async function GET(_request: Request, { params }: { params: Promise<{ version: string }> }) {
  const { version } = await params;
  const packed = await readFastTrends(version);
  if (!packed) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return Response.json({ packed });
}
