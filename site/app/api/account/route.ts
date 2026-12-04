import { apiError, database, requireDatabase, requirePermission } from "@/server/access";
import { feishuLoginEnabled } from "@/server/auth/feishu-login";

// The signed-in member's own sign-in methods, for the "my account" box.
export async function GET(request: Request) {
  try {
    const user = await requirePermission(request, "draft:read");
    requireDatabase();
    const identities = await database().prepare("SELECT provider FROM user_identities WHERE user_id=?").bind(user.userId)
      .all<{ provider: string }>();
    const credential = await database().prepare("SELECT login_name FROM password_credentials WHERE user_id=?").bind(user.userId)
      .first<{ login_name: string }>();
    const providers = new Set(identities.results.map(row => row.provider));
    return Response.json({
      displayName: user.displayName, role: user.role, loginName: credential?.login_name ?? null,
      feishu: providers.has("feishu"), breakglass: providers.has("breakglass"), feishuLogin: feishuLoginEnabled(),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error, request);
  }
}
