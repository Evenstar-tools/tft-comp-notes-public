"use client";

import { ChevronDown, ClipboardList, LogOut, Moon, SquarePen, Sun, UserRound } from "lucide-react";
import { useTheme } from "next-themes";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { currentGuideNavigation, guideNavigationChange } from "@/domain/guide-navigation";
import { ownerEditorPath } from "@/domain/links";
import { useOwnerSession } from "./OwnerSession";
import { useReadingHistory } from "./DesktopSearch";
import { SiteSearchOverlay } from "./SiteSearchOverlay";
import { request } from "./api";

const referenceLinks = [
  ["/heroes", "英雄"], ["/traits", "羁绊"], ["/augments", "海克斯"],
  ["/items", "装备"], ["/updates", "更新"],
] as const;
const referenceGroups = [
  { label: "棋子与羁绊", links: [referenceLinks[0], referenceLinks[1], ["/heroes?view=grid", "羁绊网"]] },
  { label: "装备与强化", links: [referenceLinks[3], referenceLinks[2]] },
];

function subscribeToGuideNavigation(listener: () => void) {
  window.addEventListener(guideNavigationChange, listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener(guideNavigationChange, listener);
    window.removeEventListener("popstate", listener);
  };
}
const guideQuery = () => window.location.search;
const initialGuideQuery = () => "";

function ThemeToggle() {
  const { setTheme } = useTheme();
  function toggle() {
    setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  }
  return (
    <button type="button" className="theme-toggle" onClick={toggle} title="切换明暗主题">
      <span className="sr-only">切换到</span>
      <span className="to-dark"><Moon size={17} aria-hidden /><span>深色</span></span>
      <span className="to-light"><Sun size={17} aria-hidden /><span>浅色</span></span>
    </button>
  );
}

export function SiteNav() {
  const { session } = useOwnerSession();
  const workspace = session?.isOwner && session.databaseConfigured && session.permissions?.includes("draft:write");
  const editorHref = workspace ? ownerEditorPath : "/editor";
  const account = useRef<HTMLDetailsElement>(null);
  useReadingHistory();
  const pathname = usePathname() ?? "/";
  const search = useSyncExternalStore(subscribeToGuideNavigation, guideQuery, initialGuideQuery);
  const current = { pathname, search };
  const navigation = useRef<HTMLElement>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError("");
    try {
      await request("/api/session", { method: "DELETE" });
      window.location.assign("/editor");
    } catch {
      setSignOutError("退出失败，请重试。");
      setSigningOut(false);
    }
  }

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      const currentAccount = account.current;
      if (currentAccount?.open && event.target instanceof Node && !currentAccount.contains(event.target)) {
        currentAccount.open = false;
      }
      navigation.current?.querySelectorAll<HTMLDetailsElement>("details[open]").forEach(menu => {
        if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
      });
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  function isCurrent(href: string) {
    if (href === "/") return pathname === "/" || pathname === "/find" || pathname.startsWith("/guides/");
    if (href === "/traits" && pathname === "/traits/medley") return false;
    if (href === "/items") return pathname === "/items" || pathname.startsWith("/items/") || pathname === "/emblems" || pathname.startsWith("/emblems/");
    return pathname === href || pathname.startsWith(href + "/");
  }

  return (
    <>
      <nav ref={navigation} className="section-nav task-nav" aria-label="主要导航" onKeyDown={event => {
        if (event.key !== "Escape") return;
        const menu = (event.target as HTMLElement).closest<HTMLDetailsElement>("details[open]");
        if (menu) { menu.open = false; menu.querySelector("summary")?.focus(); }
      }}>
        <a className="task-notes-link" href={currentGuideNavigation("/", current)} aria-current={isCurrent("/") ? "page" : undefined}>阵容笔记</a>
        {referenceLinks.map(([href, label]) => (
          <a key={href} className="task-reference-link" href={href} aria-current={isCurrent(href) ? "page" : undefined}>{label}</a>
        ))}
        <details className="task-menu task-reference" data-current={referenceLinks.some(([href]) => isCurrent(href)) || undefined}>
          <summary>资料<ChevronDown size={13} aria-hidden /></summary>
          <div className="task-menu-panel">
            {referenceGroups.map(group => <div key={group.label}><strong>{group.label}</strong>{group.links.map(([href, label]) => (
              <a key={href} href={href} aria-current={!href.includes("?") && pathname === href ? "page" : undefined}>{label}</a>
            ))}</div>)}
            <div className="task-mobile-tools">
              <a href="/updates" aria-current={isCurrent("/updates") ? "page" : undefined}>版本更新</a>
              {session?.isOwner && <>
                {workspace && <a href="/editor" aria-current={pathname === "/editor" ? "page" : undefined}>本机编辑器</a>}
                <a href="/manage">发布管理</a>
                <button type="button" className="theme-toggle" disabled={signingOut} onClick={() => void signOut()}>退出登录</button>
              </>}
              <ThemeToggle />
            </div>
          </div>
        </details>
        <a className="combo-tool-link" href="/combos" aria-current={isCurrent("/combos") ? "page" : undefined}>凑羁绊</a>
        <a href="/traits/medley" aria-current={isCurrent("/traits/medley") ? "page" : undefined}>合奏组合</a>
        <a className="task-editor-link" href={editorHref} aria-current={pathname === editorHref ? "page" : undefined}>
          {workspace ? "工作区" : "编辑器"}
        </a>
      </nav>
      <div className="masthead-tools">
        <SiteSearchOverlay />
        <nav className="studio-nav" data-owner={session?.isOwner || undefined} aria-label="编辑工具">
          <a className="studio-primary" href={editorHref} aria-label={workspace ? "工作区" : "阵容编辑器"}
            aria-current={pathname === editorHref ? "page" : undefined}>
            <SquarePen size={16} aria-hidden /><span className="studio-action-label">{workspace ? "工作区" : "编辑器"}</span>
          </a>
          {session?.isOwner && <>
            <a href="/manage" className="studio-manage" aria-label="发布管理" title="发布管理" aria-current={isCurrent("/manage") ? "page" : undefined}>
              <ClipboardList size={16} aria-hidden /><span>发布管理</span>
            </a>
            <details className="studio-account" ref={account} onKeyDown={event => {
              if (event.key === "Escape") {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }} onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            }}>
              <summary aria-label="账号与更多" title="账号与更多"><UserRound size={17} aria-hidden /><ChevronDown size={13} aria-hidden /></summary>
              <div>
                {session.user && <strong>{session.user.displayName} · {session.user.roleLabel}</strong>}
                {workspace && <a href="/editor" aria-current={pathname === "/editor" ? "page" : undefined}>本机编辑器</a>}
                {pathname !== "/manage" && <a href="/manage?tab=account">我的账号</a>}
                <button type="button" disabled={signingOut} onClick={() => void signOut()}>
                  <LogOut size={15} aria-hidden />退出登录
                </button>
              </div>
            </details>
          </>}
        </nav>
        {signOutError && <span role="alert">{signOutError}</span>}
        <ThemeToggle />
      </div>
    </>
  );
}
