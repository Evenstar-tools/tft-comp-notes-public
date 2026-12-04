// What the login box says after Feishu sends the browser back with ?feishu=<code>.
const messages: Record<string, string> = {
  off: "飞书登录暂未开启，请用账号口令登录。",
  denied: "你在飞书里取消了授权。",
  expired: "登录页面已过期，请重新点「用飞书登录」。",
  "not-member": "这个飞书账号还没有加入，请向站主要一条邀请链接。",
  disabled: "该账号已停用，请联系站主。",
  "no-role": "该账号还没有分配身份，请联系站主。",
  "invite-invalid": "邀请链接无效、已使用或已过期，请向站主重新要一条。",
  "already-joined": "这个飞书账号已经加入过，直接用飞书登录即可。",
  "bind-conflict": "这个飞书账号已绑定其他成员，或你已绑定了另一个飞书账号。",
  "signed-out": "请先登录，再绑定飞书。",
  bound: "飞书账号已绑定，以后可以直接用飞书登录。",
  failed: "飞书登录没有完成，请稍后重试。",
};

export function feishuLoginMessage(code: string | null | undefined) {
  return code ? messages[code] ?? messages.failed : "";
}
