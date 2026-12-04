import { TraitsLibraryFromUrl } from "@/components/TraitsLibraryFromUrl";
import { traitLibraryUrlKeys } from "@/domain/trait-library-url";
import { urlPendingScript } from "@/domain/url-pending";
import { traitStaticProps } from "@/server/trait-guides";

// Prerendered at build time like the equipment page: dynamic HTML on EdgeOne
// Pages is sent uncompressed and uncached. Trait statistics come from the
// build's data; guide boards come from /api/trait-guides after hydration.
export const dynamic = "force-static";
const hideUntilApplied = urlPendingScript(traitLibraryUrlKeys);

export default function Traits() {
  return <>
    <script dangerouslySetInnerHTML={{ __html: hideUntilApplied }} />
    <TraitsLibraryFromUrl {...traitStaticProps()} />
  </>;
}
