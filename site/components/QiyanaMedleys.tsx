import { unitMap } from "@/data";
import type { GuideUnlockExample } from "@/domain/guide-unlock-example";
import { qiyanaMedleyMembers } from "@/domain/qiyana-guide";
import "./qiyana-guide.css";

const nicknames: Record<string, string> = {
  gragas: "酒桶", elise: "蜘蛛", evelynn: "寡妇", "renata-glasc": "烈娜塔",
  vladimir: "吸血鬼", "dr-mundo": "蒙多", "twisted-fate": "卡牌", ezreal: "EZ",
  katarina: "卡特", karthus: "死歌", renekton: "鳄鱼",
};

export function QiyanaMedleys({ example }: { example: GuideUnlockExample }) {
  return <section className="qiyana-medleys" aria-label={example.title}>
    <h4>{example.title}</h4>
    <p>搭奎桑提的两套七级凑齐，其他六级就能开三合奏。</p>
    <div className="qiyana-members" aria-hidden="true">
      <b>主 C</b><b>搭档</b><b>可补</b><span>同局其他人</span>
    </div>
    {example.lineups.map((lineup, index) => {
      const members = qiyanaMedleyMembers(lineup);
      return <ul className="qiyana-members" key={index} aria-label={lineup.label}>
        {(members ?? lineup.unitIds).map(id => {
          const unit = unitMap.get(id);
          return unit && <li key={id} title={unit.name}>
            <img className={"guide-piece-portrait cost-" + unit.cost} src={unit.image}
              width={36} height={36} loading="lazy" decoding="async" alt="" />
            <span>{nicknames[id] ?? unit.name}</span>
          </li>;
        })}
      </ul>;
    })}
  </section>;
}
