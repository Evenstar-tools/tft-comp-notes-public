import type { GuideFilters } from "./guide-reading.ts";

export const archiveOrders = {
  mean: "均名 ↑", topFourRate: "前四率 ↓", winRate: "登顶率 ↓", games: "场数 ↓",
} as const;
export type ArchiveOrder = keyof typeof archiveOrders;
export type ArchiveView = { layout?: "compact"; order?: ArchiveOrder; peek?: string; stage?: string };

type ArchiveQuery = Partial<Record<keyof ArchiveView, string>>;

export function archiveView(values: ArchiveQuery): ArchiveView {
  const order = values.order && Object.hasOwn(archiveOrders, values.order) ? values.order as ArchiveOrder : undefined;
  const peek = values.layout === "compact" && values.peek && /^[\w-]{1,160}$/.test(values.peek) ? values.peek : undefined;
  return {
    ...(values.layout === "compact" && { layout: values.layout }),
    ...(order && { order }),
    ...(peek && { peek }),
    ...(peek && values.stage && /^[\w-]{1,80}$/.test(values.stage) && { stage: values.stage }),
  };
}

export function archiveParams(values: ArchiveQuery, sort: GuideFilters["sort"], hero: boolean): ArchiveView {
  if (sort === "latest") return archiveView({ ...values, order: undefined });
  return hero || sort === "category" ? archiveView(values) : {};
}

type Metric = Partial<Record<ArchiveOrder, number | undefined | null>>;
export function sortedArchive<T>(rows: T[], order: ArchiveOrder, stats: (row: T) => Metric): T[] {
  return rows.map(row => ({ row, value: stats(row)[order] }))
    .sort((a,b) => {
      if (a.value == null || b.value == null) return Number(a.value == null) - Number(b.value == null);
      return (a.value - b.value) * (order === "mean" ? 1 : -1);
    }).map(({ row }) => row);
}
