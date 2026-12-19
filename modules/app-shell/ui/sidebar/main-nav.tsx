import type { useT } from "@/modules/i18n/ui/i18n";
import type { PaletteOpenOptions } from "../command-palette";
import { MagnifyingGlass, Sparkle } from "@phosphor-icons/react";
// The top of the sidebar, above the tabs: Search and Ask AI. The other
// places (Home, Meetings, Inbox, My tasks, Library …) are rows of the
// person's Home tab (sidebar-shortcuts.tsx, modules/shared/sidebar-layout.ts).
export function MainNav({
  chipNav,
  t,
  openSearch,
  searchHint,
  canAsk,
  openAsk,
}: {
  chipNav: boolean;
  t: ReturnType<typeof useT>;
  openSearch: (options?: PaletteOpenOptions) => void;
  searchHint: string;
  canAsk: boolean;
  openAsk: (question: string) => void;
}) {
  return (
    <nav className={`main-nav sidebar-search-nav${chipNav ? " drawer-chips" : ""}`} aria-label={t("Navigation", "Navigation")}>
      {!chipNav && (
        <button onClick={() => openSearch()}>
          <MagnifyingGlass size={19} />
          <span className="main-nav-label overflow-hidden text-ellipsis whitespace-nowrap">{canAsk ? t("Suchen oder fragen", "Search or ask") : t("Suchen", "Search")}</span>
          {searchHint && <span className="keycap">{searchHint}</span>}
        </button>
      )}
      {canAsk && (
        <button onClick={() => openAsk("")}>
          <Sparkle size={19} />
          <span className="main-nav-label overflow-hidden text-ellipsis whitespace-nowrap">{t("KI fragen", "Ask AI")}</span>
        </button>
      )}
    </nav>
  );
}
