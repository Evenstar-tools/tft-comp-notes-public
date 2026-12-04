import { z } from "zod";
import { roles } from "@/domain/roles";
import { apiError, ApiError, requireDatabase, requirePermission } from "@/server/access";
import { feishuLoginEnabled, siteOrigin } from "@/server/auth/feishu-login";
import {
  inviteMember, listInvitations, listMembers, resetLink, revokeInvitation, revokeMemberSessions, setMemberActive, setMemberRole,
  unbindFeishu,
} from "@/server/auth/members";
import { bodyLimits, readJsonBody } from "@/server/request-body";

const headers = { "Cache-Control": "no-store" };
const userId = z.string().min(1).max(100);
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("invite"), role: z.enum(roles), note: z.string().max(40).optional() }),
  z.object({ action: z.literal("reset"), userId }),
  z.object({ action: z.literal("role"), userId, role: z.enum(roles) }),
  z.object({ action: z.literal("disable"), userId }),
  z.object({ action: z.literal("enable"), userId }),
  z.object({ action: z.literal("signout"), userId }),
  z.object({ action: z.literal("unbindFeishu"), userId }),
  z.object({ action: z.literal("revokeInvite"), id: z.string().max(64) }),
]);

export async function GET(request: Request) {
  try {
    await requirePermission(request, "members:manage");
    requireDatabase();
    const [members, invitations] = await Promise.all([listMembers(), listInvitations()]);
    return Response.json({ members, invitations, feishuLogin: feishuLoginEnabled() }, { headers });
  } catch (error) {
    return apiError(error, request);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requirePermission(request, "members:manage");
    requireDatabase();
    const parsed = action.safeParse(await readJsonBody(request, bodyLimits.session));
    if (!parsed.success) throw new ApiError(400, "请求格式错误");
    const body = parsed.data;
    const link = (token: string) => `${siteOrigin(request)}/invite?token=${token}`;
    switch (body.action) {
      case "invite": {
        const invite = await inviteMember(actor, body.role, body.note ?? null);
        return Response.json({ link: link(invite.token), expiresAt: invite.expiresAt }, { headers });
      }
      case "reset": {
        const invite = await resetLink(actor, body.userId);
        return Response.json({ link: link(invite.token), expiresAt: invite.expiresAt }, { headers });
      }
      case "role": await setMemberRole(actor, body.userId, body.role); break;
      case "disable": await setMemberActive(actor, body.userId, false); break;
      case "enable": await setMemberActive(actor, body.userId, true); break;
      case "signout": await revokeMemberSessions(actor, body.userId); break;
      case "unbindFeishu": await unbindFeishu(actor, body.userId); break;
      case "revokeInvite": await revokeInvitation(actor, body.id); break;
    }
    return Response.json({ done: true }, { headers });
  } catch (error) {
    return apiError(error, request);
  }
}
