export type ContentRevisionKind = "draft" | "publish" | "restore" | "baseline";
export type ContentRevision<T extends object> = {
  id: string;
  revision: number;
  kind: ContentRevisionKind;
  authorName: string;
  at: number;
  fields: T;
};
export type ContentHistory<T extends object> = {
  entries: ContentRevision<T>[];
  nextCursor?: string;
  current: {
    lastEditedBy: string | null;
    lastEditedAt: number | null;
    lastPublishedBy: string | null;
    lastPublishedAt: number | null;
  };
};

export function serializeContentFields(fields: unknown) {
  return JSON.stringify(fields, (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1))
      : value);
}

export function contentHistoryTime(at: number) {
  return new Date(at).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
}
