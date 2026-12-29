import type { InboxSource } from "./owner-inbox-sources.ts";
import type { Sheet } from "./pilot-content.ts";

export const topicStates = ["继续观察", "试写新阵", "补充变阵", "修正口径", "搁置"];
export type TopicLink = { uid: string; revision: number; field: string };
export type TopicLineup = {
  title: string; roster?: string[]; example?: boolean; change?: string;
};
export type TopicInsight = {
  lineup?: TopicLineup;
  headline: string; lines: string[]; at: number; high?: boolean; tag?: string;
  uid?: string; href?: string; mainHref?: string; previousAt?: number; rank?: string; version?: string;
};
export type TopicSummary = {
  insight?: TopicInsight; lineup?: TopicLineup;
  activity?: "new" | "updated" | "older"; firstAt?: number;
  uid: string; revision: number; updated: number; build: string; source: string;
  signal?: "新发现" | "补战绩" | null; observed?: number | null;
  title: string; status: string; board: string | null; progress: "草稿" | "已发布" | "已改稿" | null;
};
export type SavedTopic = TopicSummary & { doc: InboxSource; auto?: {
  change: string; info: string; matches: string[];
  samples: {at:number;channel:string;proof:string}[];
} };

// An explicit, editable preview. Keep the owner's text and decision. A linked
// board can only change its public prose in the board editor.
export function supplementTopic(saved: SavedTopic, incoming: InboxSource): InboxSource {
  const base=saved.doc;
  if(base.id!==incoming.id)throw Error("请选择同一条选题。");
  const lines=(before:string,extra:string,max:number)=>{
    const current=new Set(before.split("\n"));
    const additions=extra.split("\n").filter(line=>line.trim()&&!current.has(line));
    const text=[before,...additions].filter(Boolean).join("\n");
    if(text.length>max)throw Error("追加后资料过长，原稿未变，请先精简原稿。");
    return text;
  };
  return {...base,internal:lines(base.internal,incoming.internal,4000),proof:lines(base.proof,incoming.proof,12000),
    text:saved.board||base.text ? base.text : incoming.text,
    roster:base.roster.length?base.roster:incoming.roster,target:base.target||incoming.target};
}

// Both browser and Worker use the same allowlist. No import may supply a public
// layout, a publish action or its own revision / binding.
export function cleanTopic(input: InboxSource, names: Record<string, string>): InboxSource {
  const field = (k: keyof InboxSource, max: number, required = false) => {
    const v = input?.[k];
    if (typeof v !== "string" || v.length > max || (required && !v.trim()) ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)) throw Error("选题字段缺失或超长，请核对后重试。");
    return v.trim();
  };
  const id = field("id", 512, true), title = field("title", 96, true), status = field("status", 12, true);
  const target = field("target", 700), roster = input.roster;
  if (!topicStates.includes(status) || /[\r\n\t]/.test(title+id) ||
      (target && !/^\/guides\/[\w-]+(?:\?team=[\w-]+)?$/.test(target)))
    throw Error("选题名称、分类或关联攻略有误。");
  if (!Array.isArray(roster) || roster.length > 10 || new Set(roster).size !== roster.length ||
      roster.some(id => typeof id !== "string" || !Object.hasOwn(names, id))) throw Error("有棋子与本赛季不符。");
  const reason = status==="搁置" && input.reason ? field("reason", 160) : "";
  return { id, title, status, ...(reason ? {reason} : {}), text: field("text", 4000), internal: field("internal", 4000),
    proof: field("proof", 12000), saved: field("saved", 64), roster, target };
}

export function publicSentence(doc: InboxSource) {
  const s = doc.text.trim();
  if (!s || s.length > 300 || /[\x00-\x1f<>]|https?:\/\/|www\.|棋盘配装\s*·/iu.test(s))
    throw Error("玩家文案请写成 1～300 字的一段话，网址留在战绩区。");
  return s;
}

export function addToSheet(sheet: Sheet, field: string, doc: InboxSource): Sheet {
  const text = publicSentence(doc);
  if (field !== "notes" && (!Object.hasOwn(sheet.copy, field) || ["p_title", "p_board"].includes(field)))
    throw Error("请重新选择段落。");
  const before = (field === "notes" ? sheet.notes : sheet.copy[field]).trimEnd();
  if (before.includes(text)) throw Error("这一段已经有这条文案。");
  const after = before + (before && !/[。！？…!?]$/.test(before) ? "。" : "") + text;
  if (after.length > 300) throw Error("合并后超过 300 字，请换一段或精简玩家文案。");
  return field === "notes" ? { ...sheet, notes: after } : { ...sheet, copy: { ...sheet.copy, [field]: after } };
}
