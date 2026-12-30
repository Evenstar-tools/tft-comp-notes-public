import { useMemo } from "react";
import { Board } from "@/components/Board";
import { itemMap, season, unitMap } from "@/data";
import patch from "@/data/current-patch.json";
import { checkedGuideDraft, guideDraftSheet, type GuideDraft, type GuideDraftReview } from "@/domain/guide-draft";
import { usedPopulation } from "@/domain/team";

const catalog = {
  units: [...unitMap.keys()], items: Object.fromEntries(season.items.map(i => [i.id, i.category ?? ""])), live: true,
};
export const maxDraftBytes = 64 * 1024;
export function parseGuideDraft(source: string) {
  if (new TextEncoder().encode(source).length > maxDraftBytes) throw Error("草稿超过 64 KB，请选择单份攻略 JSON。");
  let data: unknown;
  try { data = JSON.parse(source.replace(/^\uFEFF/, "")); }
  catch { throw Error("JSON 无法解析，请检查文件内容或重新粘贴完整草稿。"); }
  return checkedGuideDraft(data, catalog);
}

const percent = (v: number) => {
  const value = v * 100;
  if (value > 0 && value < 0.0001) return "<0.0001%";
  return value.toLocaleString("zh-CN", { maximumFractionDigits: value < 0.01 ? 4 : 2 }) + "%";
};
function Review({ review: r }: { review?: GuideDraftReview }) {
  if (!r) return <p className="draft-no-data">未附战绩。发布后系统按实际棋盘查数。</p>;
  const p = r.players;
  const stale = r.patch !== patch.label || r.build !== patch.build;
  // CLI reports rates for small boards only after checking all eight placement buckets.
  const enough = r.games !== null && r.games >= 50;
  return <section className="draft-review">
    <h3>战绩参考 <small>仅本次预览</small></h3>
    <p>{r.scope}</p>
    <div className="draft-stats">
      <span>场次<b>{r.games === null ? "暂无" : r.games.toLocaleString("zh-CN")}</b></span>
      {enough && r.mean !== null && <span>均名<b>{r.mean.toFixed(2)}</b></span>}
      {enough && r.top4Rate != null && <span>前四率<b>{percent(r.top4Rate)}</b></span>}
      {enough && r.winRate !== null && <span>登顶率<b>{percent(r.winRate)}</b></span>}
      {enough && r.playRate !== null && <span>出场率<b>{percent(r.playRate)}</b></span>}
    </div>
    <small>{r.patch} · {r.rank} · 近 {r.days} 天{r.observedOn && " · " + r.observedOn}</small>
    <small>{r.source}</small>
    {enough && r.playRate !== null && r.totalFinishes !== null &&
      <small>出场率按 {r.totalFinishes.toLocaleString("zh-CN")} 个结算席位计算</small>}
    {stale && <p className="issue">参考数据与当前版本 {patch.label} 或构建不同。</p>}
    {r.games !== null && r.games >= 50 && r.games < 100 && !r.warnings.some(w => w.includes("少量样本")) && <small>少量样本</small>}
    {r.warnings.map((line, i) => <p key={i} className="draft-warning">{line}</p>)}
    {p && <details>
      <summary>高分对局 · {p.playerCount} 人 / {p.lobbies} 桌</summary>
      <small>{p.asOf} · {p.games} 个席位{p.truncated && " · 仅部分样本"}</small>
      {p.examples.map((e, i) => <p key={i}>{e.name} · {e.region} · 第 {e.placement} 名
        <small>{e.rank} · {e.at}</small></p>)}
    </details>}
  </section>;
}

export function GuideDraftPreview({ draft }: { draft: GuideDraft }) {
  const sheet = useMemo(() => guideDraftSheet(draft), [draft]);
  const copy = [
    ["本盘说明", draft.notes], ["开局与转阵", draft.opening], ["运营与搜牌", draft.play], ["装备与变阵", draft.alternatives],
  ];
  return <div className="draft-preview">
    <div><h2>{draft.title}</h2>
      <small>{draft.name} · {draft.category} · {usedPopulation(draft.pieces)} 人口</small></div>
    <div className="draft-check">
      <div className="draft-formation">
        <div className="read-board">
          <Board pieces={sheet.pieces} data={season} readOnly verifyReadback selectedId={null} targeting={null} onCell={()=>{}}/>
        </div>
        <details>
          <summary>查看站位和装备明细</summary>
          {draft.pieces.slice().sort((a,b) => a.position - b.position).map(p => <p key={p.unitId}>
            {"ABCD"[Math.floor(p.position / 7)]}{p.position % 7 + 1} <b>{unitMap.get(p.unitId)?.name} · {p.stars} 星</b>{" "}
            {p.items.map(id => itemMap.get(id)?.name).join("、")}</p>)}
        </details>
      </div>
      <Review review={draft.review}/>
    </div>
    <div className="draft-copy">{copy.map(([label, text], i) => <div key={label}>
      <strong>{label}</strong>{text ? <p>{text}</p> : <small>{i < 2 ? "发布前需补齐" : "未填写"}</small>}
    </div>)}</div>
  </div>;
}
