import { InviteAccept } from "@/components/InviteAccept";

export const metadata = { title: "加入团队", robots: { index: false, follow: false } };
export const dynamic = "force-static";

export default function InvitePage() {
  return <InviteAccept />;
}
