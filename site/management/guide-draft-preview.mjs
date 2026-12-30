// Local Markdown only. Render the same validated review as the import JSON, never a second lookup.
const text=value=>String(value).replace(/[\\[\]*_<>!|~\x60#]/g,"\\$&");
const count=n=>n==null?"暂无":n.toLocaleString("zh-CN");
function percent(n) {
  if (n==null) return "暂无";
  if (n>0 && n<0.000001) return "小于 0.0001%";
  return (100*n).toLocaleString("zh-CN",{maximumFractionDigits:n<0.0001?4:2})+"%";
}

export function draftPreview(draft,trace,units,items) {
  const r=draft.review, p=r.players;
  const cells=Array(28).fill("·");
  const gear=[];
  for (const piece of [...draft.pieces].sort((a,b)=>a.position-b.position)) {
    const {position,unitId,stars}=piece;
    const label=text(units.get(unitId).name)+" "+stars+"星";
    cells[position]=label;
    const slot="ABCD"[Math.floor(position/7)]+(position%7+1);
    if (piece.items.length) gear.push("- "+slot+" "+label+"　"+piece.items.map(id=>text(items.get(id).name)).join("、"));
  }
  const out=[
    "# "+text(draft.title)+" · 私密核对单",
    "请先确认阵容、站位和打法。仅将配套 JSON 导入管理站，本页含战绩与玩家信息，请勿公开。",
    "## "+text(draft.name)+" · "+text(draft.category),
    ["| 站位 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |","|---|---|---|---|---|---|---|---|",
      ...["A 前排","B","C","D 后排"].map((label,i)=>"| "+label+" | "+cells.slice(i*7,i*7+7).join(" | ")+" |")].join("\n"),
    gear.join("\n")||"未指定装备。",
    ...[["本盘说明",draft.notes],["开局与转阵",draft.opening],["运营与搜牌",draft.play],["装备与变阵",draft.alternatives]]
      .map(([label,value])=>"**"+label+"**　"+(value?text(value):"待确认")),
    "## 固定名单战绩",
    [r.source,r.patch,"构建 "+r.build,r.rank,"近 "+r.days+" 天限该补丁",r.observedOn??"缺少采样日"].join(" · "),
    r.scope+"。仅反映已凑齐该盘的结算。",
    ["场次 "+count(r.games),"平均名次 "+(r.mean?.toFixed(2)??"暂无"),"前四率 "+percent(r.top4Rate),
      "登顶率 "+percent(r.winRate),"出场率 "+percent(r.playRate)].join(" · "),
    ...(r.totalFinishes!==null?["出场率分母为同批 "+count(r.totalFinishes)+" 个选手结算席位。"]:[]),
    ...r.warnings.map(w=>"- "+text(w)),
    "## 宗师与王者案例",
    p?[p.asOf+" 北京时间",p.playerCount+" 人",p.lobbies+" 桌",p.games+" 个席位",p.truncated?"仅部分样本":"仅限已核实对局"].join(" · "):
      "暂无可核实的同盘案例。",
    ...(p?.examples??[]).map((e,i)=>"- "+[e.region,text(e.name),text(e.rank),"第 "+e.placement+" 名",e.at,
      trace.playerMatches[i]].filter(Boolean).join(" · ")),
    "[固定名单筛选]("+trace.links.fixed+") · [同范围总席位筛选]("+trace.links.total+") · [高分对局筛选]("+trace.links.high+")",
    "链接用于重查筛选，滚动样本会变化。核对后导入配套 JSON 创建私有草稿。发布后按实际棋盘重新查数。"
  ];
  return out.join("\n\n")+"\n";
}
