import { useRef } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
export function useTitleFocus({ core, env }: { core: PageDataState; env: ShellEnvironment }) {
  "use no memo";
  const { data } = core;
  const { t } = env;
  // "Zuletzt angesehen" on the start page follows along without a reload.
  const shownPage = data?.page.id;
  const focusTitleOf = useRef<string | null>(null);
  useLayoutSync(() => {
    if (!shownPage || focusTitleOf.current !== shownPage) return;
    focusTitleOf.current = null;
    const title = document.querySelector<HTMLTextAreaElement>("textarea.page-title");
    title?.focus();
    // "Ohne Titel" (a page from "/Seite", #444): typing replaces it.
    if (title && title.value === t("Ohne Titel", "Untitled")) title.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownPage]);
  return { shownPage, focusTitleOf };
}
export type TitleFocus = ReturnType<typeof useTitleFocus>;
