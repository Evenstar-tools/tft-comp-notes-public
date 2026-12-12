"use client";

export function GuideUnavailable({ partial = false }: { partial?: boolean }) {
  return <div role="alert" className={partial ? "banner" : "empty-state"}>
    <p>{partial ? "关联攻略暂时无法加载，仍可求解组合。" : "攻略暂时无法加载，请稍后重试。"}</p>
    <button type="button" className="btn secondary" onClick={() => window.location.reload()}>重新加载</button>
    {!partial && <a className="text-link" href="/heroes">查看英雄图鉴</a>}
  </div>;
}
