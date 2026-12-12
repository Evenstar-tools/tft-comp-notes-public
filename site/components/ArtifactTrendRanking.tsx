import { ArrowUpRight } from "lucide-react";
import type { currentArtifactRanking } from "@/server/artifact-trend";
import { formatGameCount } from "@/lib/game-count";
import { ItemIcon } from "./ItemIcon";
import "./artifact-trend-ranking.css";

const percent = new Intl.NumberFormat("zh-CN", { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function ArtifactTrendRanking({ ranking }: { ranking: ReturnType<typeof currentArtifactRanking> }) {
  const { href, data: model } = ranking;
  return <section id="artifact-trends" className="artifact-trend-ranking" aria-labelledby="artifact-trend-title">
    <header className="artifact-trend-header">
      <div className="artifact-trend-heading">
        <h2 id="artifact-trend-title">神器登顶率</h2>
        {model && <small title={model.source}>≥{model.minGames} 场</small>}
      </div>
      <a href={href}>查看装备榜 <ArrowUpRight size={14} aria-hidden="true" /></a>
    </header>
    {model?.rows.length ? <ol className="artifact-trend-list" role="list">
      {model.rows.map(({ item, name, href: itemHref, games, winRate, order, holders }, index) => {
        const orderDescription = order === "mean" ? `达到 ${model.minGames} 场的使用者按均名排序` : "均名样本不足，按场数排序";
        return <li className="artifact-trend-entry" key={item.id}>
          <a className="artifact-trend-item" href={itemHref} aria-label={name + "战绩"}>
            <span className="artifact-trend-rank" aria-hidden="true">{index + 1}</span>
            <ItemIcon item={item} size={36} />
            <strong>{name}</strong>
          </a>
          <div className="artifact-trend-score">
            <strong>{percent.format(winRate)}</strong>
            <small>{formatGameCount(games)} 场</small>
          </div>
          <div className="artifact-trend-holders">
            {holders.length && order === "games" && <small className="artifact-trend-holder-order" title={orderDescription}>常用</small>}
            {holders.length ? <ul className="artifact-trend-wearers" aria-label={orderDescription} role="list">
              {holders.map(({ unit, games: count, mean, href: wearerHref }) => <li key={unit.id}>
                <a href={wearerHref} aria-label={`${unit.name}的${name}战绩${mean === undefined ? "" : "，均名 " + mean.toFixed(2)}，${count} 场`}>
                  <img src={unit.image} width={27} height={27} alt="" loading="lazy" decoding="async" />
                  <span><b>{unit.name}</b>
                    <small>{mean !== undefined && <>{mean.toFixed(2)} · </>}{formatGameCount(count)} 场</small>
                  </span>
                </a>
              </li>)}
            </ul> : <small className="artifact-trend-status">暂无使用者数据</small>}
          </div>
        </li>;
      })}
    </ol> : <p className="artifact-trend-status">{model ? "这一批暂无达到样本门槛的神器。" : "当前版本暂无可用神器战绩。"}</p>}
  </section>;
}
