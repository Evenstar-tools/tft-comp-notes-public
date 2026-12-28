import { redirect } from "next/navigation";
import { guideNavigationHref } from "@/domain/guide-navigation";
import { parseGuideFilters } from "@/domain/guide-reading";
import { validItemLibraryReturn } from "@/domain/links";
import { searchQueryLimit } from "@/domain/site-search";
import { readSearchContext } from "@/server/search-request";
import { SiteSearchOverlay } from "@/components/SiteSearchOverlay";

// The standalone form can be used before the client bundle is ready.
// Keep the latest edit on this page only, including an explicit submit.
const earlyFind = `(() => {
  const page = document.currentScript.parentElement;
  let edit;
  function remember(event) {
    const field = event.target.closest('.site-search-bar')?.querySelector('input[type=search]');
    if (!field) return;
    const submitted = event.type === 'submit';
    if (submitted) event.preventDefault();
    edit = { query: field.value, submitted };
  }
  page.addEventListener('input', remember);
  page.addEventListener('submit', remember);
  page.takeFindSearch = () => {
    page.removeEventListener('input', remember);
    page.removeEventListener('submit', remember);
    delete page.takeFindSearch;
    return edit;
  };
})();`;

export default async function FindPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filters = parseGuideFilters(params);
  const fromItem = validItemLibraryReturn(params.fromItem);
  const { q, ...legacyFilters } = filters;
  if (fromItem || Object.values(legacyFilters).some(Boolean)) {
    redirect(guideNavigationHref("/", { ...filters, sort: filters.sort ?? "category" }, fromItem));
  }
  const query = typeof params.q === "string" ? params.q.trim().slice(0, searchQueryLimit) : q ?? "";
  return <div className="task-page"><h1>站内搜索</h1>
    <script dangerouslySetInnerHTML={{ __html: earlyFind }} />
    <SiteSearchOverlay inlineQuery={query} initialContext={readSearchContext(params.ctx)}
      initialSeven={params.seven === "1" ? true : params.seven === "0" ? false : undefined} />
  </div>;
}
