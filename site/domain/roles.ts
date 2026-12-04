// Member roles and what each may do. Shared by the server (enforcement) and
// the management pages (which buttons to show). Each role includes the ones
// before it.
export const roles = ["viewer", "editor", "reviewer", "publisher", "owner"] as const;
export type Role = typeof roles[number];

export const roleLabels: Record<Role, string> = {
  viewer: "只读",
  editor: "编辑",
  reviewer: "审核",
  publisher: "发布",
  owner: "站主",
};

export const roleDescriptions: Record<Role, string> = {
  viewer: "能看后台草稿和预览，不能改",
  editor: "能改攻略、棋盘、推荐的草稿，保存自己的排阵",
  reviewer: "编辑的全部权限；审核流程开启后可审核草稿",
  publisher: "审核的全部权限，另外能发布上线、回滚、同步与回写飞书",
  owner: "全部权限，另外能管理成员和查看操作记录",
};

export const permissions = {
  "draft:read": "viewer",
  "draft:write": "editor",
  publish: "publisher",
  export: "publisher",
  "members:manage": "owner",
} as const satisfies Record<string, Role>;
export type Permission = keyof typeof permissions;

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (roles as readonly string[]).includes(value);
}

export function can(role: Role | null | undefined, permission: Permission) {
  return role != null && roles.indexOf(role) >= roles.indexOf(permissions[permission]);
}

export function permissionsOf(role: Role | null | undefined): Permission[] {
  return (Object.keys(permissions) as Permission[]).filter(permission => can(role, permission));
}
