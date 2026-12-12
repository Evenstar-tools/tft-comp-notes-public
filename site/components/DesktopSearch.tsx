"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, History, X } from "lucide-react";
import { readingVisit, type DesktopVisit } from "@/domain/desktop-visits";
import { useOwnerSession } from "./OwnerSession";
import "./desktop-search.css";

const storageKey = "tft:recent-pages:v1";
const restoreKey = "tft:recent-next:v1";
export const desktopSearchMedia = "(min-width: 1000px)";
const destinations = [
  ["/heroes?view=grid", "羁绊网"], ["/emblems", "转职搭配"], ["/traits/medley", "合奏组合"],
  ["/combos", "史密奇解锁"], ["/updates", "版本更新"],
];

function currentPage() {
  const name = document.querySelector("main h1")?.textContent?.trim() ?? "";
  const params = new URLSearchParams(location.search);
  const subject = location.pathname === "/traits/medley" && params.get("group") ? "第 " + params.get("group") + " 组"
    : location.pathname === "/updates" ? document.querySelector(".patch-content h2")?.textContent
    : location.pathname === "/traits" && params.get("trait") ? document.querySelector(".trait-lookup-entry h3")?.textContent
    : ["/items", "/emblems"].includes(location.pathname) && params.get("item") ? document.querySelector("main h2")?.textContent
    : location.pathname === "/" ? document.querySelector("main [aria-current='page']")?.textContent : "";
  const board = location.pathname.startsWith("/guides/") ? document.querySelector(".reader-board-title h3")?.textContent : "";
  const label = [subject || name, board?.replace(/棋盘$/, "")].filter(Boolean).join(" · ");
  return readingVisit(location.pathname + location.search, label, window.scrollY);
}

function readVisits(): DesktopVisit[] {
  try {
    const items = JSON.parse(sessionStorage.getItem(storageKey) || "[]");
    if (Array.isArray(items)) return items.slice(0, 8).flatMap(item =>
      typeof item?.href === "string" && typeof item.title === "string"
        ? readingVisit(item.href, item.title, item.top) ?? [] : []);
  } catch { /* A private window may turn off storage. */ }
  return [];
}

function writeVisits(items: DesktopVisit[]) {
  try { sessionStorage.setItem(storageKey, JSON.stringify(items.slice(0, 8))); } catch { /* Optional history. */ }
}

export function useReadingHistory() {
  useEffect(() => {
    function remember() {
      if (!window.matchMedia(desktopSearchMedia).matches) return;
      const page = currentPage();
      if (page) writeVisits([page, ...readVisits().filter(item => item.href !== page.href)]);
    }
    window.addEventListener("pagehide", remember);
    let top = 0;
    try {
      const next = JSON.parse(sessionStorage.getItem(restoreKey) || "null");
      sessionStorage.removeItem(restoreKey);
      if (next?.href === currentPage()?.href && Number.isFinite(next?.top)) top = next.top;
    } catch { /* Stay at the original position. */ }
    const observer = new ResizeObserver(() => {
      if (document.documentElement.scrollHeight - window.innerHeight >= top) {
        window.scrollTo({ top, behavior: "instant" });
        stop();
      }
    });
    function stop() {
      observer.disconnect();
      window.clearTimeout(timer);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("keydown", stop);
      window.removeEventListener("pointerdown", stop);
    }
    const timer = top > 0 ? window.setTimeout(stop, 3000) : undefined;
    if (top > 0) {
      observer.observe(document.body);
      window.addEventListener("wheel", stop);
      window.addEventListener("keydown", stop);
      window.addEventListener("pointerdown", stop);
    }
    return () => { stop(); window.removeEventListener("pagehide", remember); };
  }, []);
}

export function DesktopDestinations() {
  const { session } = useOwnerSession();
  const [recent, setRecent] = useState<DesktopVisit[]>([]);
  useEffect(() => {
    const current = currentPage();
    setRecent(readVisits().filter(item => item.href !== current?.href));
  }, []);
  function forget(href?: string) {
    writeVisits(href ? readVisits().filter(item => item.href !== href) : []);
    setRecent(href ? recent.filter(item => item.href !== href) : []);
  }
  const workspace = session?.databaseConfigured && session.permissions?.includes("draft:write");
  const links = [
    ["/", "版本推荐"], ["/?sort=category", "全部攻略"],
    ...(workspace ? [["/editor/owner", "工作区"], ["/editor", "本机编辑器"]] : [["/editor", "排阵编辑器"]]),
    ...destinations,
  ];
  if (session?.isOwner) links.push(["/manage", "发布管理"]);
  return <div className="desktop-destinations">
    <section>
      <h3><History aria-hidden size={16} />最近查看
        {!!recent.length && <button type="button" onClick={() => forget()}>清空</button>}</h3>
      {!recent.length && <p>浏览攻略和资料后，可在这里接着看。</p>}
      {recent.map(item => <div className="desktop-recent" key={item.href}>
        <a data-jump href={item.href} onClick={event => {
          if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
            try { sessionStorage.setItem(restoreKey, JSON.stringify(item)); } catch { /* Open at the top. */ }
          }
        }}><span>{item.area}</span><b>{item.title}</b></a>
        <button type="button" aria-label={"移除记录 " + item.title} onClick={() => forget(item.href)}><X size={15} /></button>
      </div>)}
    </section>
    <section><h3>常用入口</h3><div className="desktop-links">{links.map(([href, text]) =>
      <a data-jump key={href} href={href}>{text}<ArrowUpRight aria-hidden size={15} /></a>)}</div>
    </section>
  </div>;
}
