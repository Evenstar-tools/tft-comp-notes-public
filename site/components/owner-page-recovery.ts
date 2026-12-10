import type { AnnouncementFields, GuideFields, HomeFields, OwnerContentState } from "@/domain/owner-content";

export type PageFields = GuideFields | HomeFields | AnnouncementFields;
export type PageSnapshot<T extends PageFields> = Omit<OwnerContentState, "published" | "draft"> & { published: T; draft?: T };
export type PageRecovery<T extends PageFields> = { revision: number; base: T; working: T };
export type FieldConflict<T> = { name: keyof T; local: T[keyof T]; cloud: T[keyof T] };

export const fieldNames: Record<string, string> = {
  title: "整套攻略 · 攻略名称", opening: "整套攻略 · 进场说明", boardTitle: "当前棋盘 · 棋盘名称",
  notes: "当前棋盘 · 运营说明", introTitle: "首页介绍标题", intro: "首页介绍", recommendations: "本版推荐",
  cardNotes: "攻略卡片短评", tierConditions: "梯队条件", tierPlacements: "梯队排位",
  unlockExample: "整套攻略 · 解锁组别",
  stageBoards: "当前主线 · 过渡盘",
  primaryTeamId: "整套攻略 · 主线棋盘",
};

export function changedFields<T extends PageFields>(a: T, b: T) {
  const names = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof T)[]);
  return [...names].filter(name => JSON.stringify(a[name]) !== JSON.stringify(b[name]));
}

export function reconcilePage<T extends PageFields>(saved: PageRecovery<T>, current: PageSnapshot<T>) {
  const cloud = current.draft ?? current.published;
  const working = { ...cloud };
  const conflicts: FieldConflict<T>[] = [];
  const editedInCloud = new Set(changedFields(saved.base, cloud));
  for (const name of changedFields(saved.base, saved.working)) {
    working[name] = saved.working[name];
    if (editedInCloud.has(name) && JSON.stringify(working[name]) !== JSON.stringify(cloud[name])) {
      conflicts.push({ name, local: working[name], cloud: cloud[name] });
    }
  }
  return { ...current, working, conflicts };
}

export function readRecovery<T extends PageFields>(key: string): PageRecovery<T> | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (Number.isFinite(value?.revision) && value.base && value.working) return value;
  } catch { /* Storage may be unavailable in a private tab. */ }
}

export function storeRecovery<T extends PageFields>(key: string, value?: PageRecovery<T>) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
    return true;
  } catch { return false; }
}
