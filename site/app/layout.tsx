/* eslint-disable @next/next/no-html-link-for-pages -- Native navigation avoids the verified production Vinext Link prefetch failure. */
import type { Metadata } from "next";
import { ThemeProvider } from "next-themes";
import "./globals.css";
import "./interface.css";
import "./library-flows.css";
import "./guide-reading.css";
import "./season.css";
import "./task-navigation.css";
import { OwnerSession } from "@/components/OwnerSession";
import { SiteAnalytics } from "@/components/SiteAnalytics";
import { SiteNav } from "@/components/SiteNav";
import { BrandMark } from "@/components/Glyphs";
import { season } from "@/data";
import { isOfficialEdition } from "@/domain/version-updates";

const siteName = "云顶之弈阵容笔记";
const brandIcon = "/favicon.svg?v=hex-eight";
const editionLabel = isOfficialEdition(season.id) ? "正式服" : "PBE";
// The server renders the real dialog before the client bundle can handle clicks.
// Keep input in that same element until SiteSearchOverlay takes over.
const earlySearch = `(() => {
  if (location.pathname === '/') {
    // The streamed guide list can replace the first field while it has focus.
    let field;
    function remember(e) {
      if (e.target.matches('.guide-search-field input')) field = e.target;
    }
    document.addEventListener('input', remember);
    document.addEventListener('focusin', remember);
    window.takeGuideSearch = () => {
      document.removeEventListener('input', remember);
      document.removeEventListener('focusin', remember);
      delete window.takeGuideSearch;
      return field;
    };
  }
  const button = document.querySelector('.site-search-trigger');
  const dialog = document.querySelector('.site-search-dialog');
  if (!button || !dialog) return;
  const field = dialog.querySelector('input');
  const controller = new AbortController();
  const options = {signal: controller.signal};
  let submitted;
  function open() {
    if (!dialog.open) dialog.showModal();
    field.focus();
  }
  button.addEventListener('click', open, options);
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey ||
        !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k' ||
        !matchMedia('(min-width: 1000px)').matches || document.querySelector('dialog[open]') ||
        e.target.closest?.('input,textarea,select,[contenteditable=true]')) return;
    e.preventDefault();
    open();
  }, options);
  dialog.addEventListener('click', e => {
    if (e.target === dialog || e.target.closest('.site-search-bar button[type=button]')) dialog.close();
    const example = e.target.closest('.site-search-examples button');
    if (example) submitted = field.value = example.textContent;
  }, options);
  dialog.addEventListener('submit', e => {
    e.preventDefault();
    submitted = field.value;
  }, options);
  dialog.finishEarlySearch = () => {
    controller.abort();
    delete dialog.finishEarlySearch;
    return submitted === field.value;
  };
})();`;

export const metadata: Metadata = {
  title: { default: `${siteName} · S19 ${editionLabel}`, template: `%s · ${siteName} · S19 ${editionLabel}` },
  description: "S19 英雄与解锁资料、个人阵容笔记及羁绊构建器。",
  icons: { icon: { url: brandIcon, type: "image/svg+xml", sizes: "any" } },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body>
        <ThemeProvider attribute="data-theme" storageKey="tft-color-theme" defaultTheme="light" enableSystem={false} enableColorScheme={false}>
          <SiteAnalytics />
          <OwnerSession>
            <a className="skip-link" href="#main">
              跳到主要内容
            </a>
            <header className="site-header">
              <div className="masthead-inner">
                <a className="wordmark" href="/" aria-label={`${siteName}首页`}>
                  <BrandMark size={42} src={brandIcon} />
                  <span className="masthead-identity">
                    <strong className="masthead-name">{siteName}</strong>
                    <span className="masthead-season"><b>S19</b><span aria-hidden="true">·</span>{editionLabel}</span>
                  </span>
                </a>
                <SiteNav />
              </div>
            </header>
            <script dangerouslySetInnerHTML={{ __html: earlySearch }} />
            <main id="main" className="page-shell">
              {children}
            </main>
          </OwnerSession>
        </ThemeProvider>
      </body>
    </html>
  );
}
