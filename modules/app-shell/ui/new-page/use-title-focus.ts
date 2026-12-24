import type { PageDataState } from "../shell-data/use-page-data";
export function useTitleFocus({ core }: { core: PageDataState }) {
  "use no memo";
  const { currentId: currentIdRef, data, dataRef, screenRef } = core;
  // "Zuletzt angesehen" on the start page follows along without a reload.
  const shownPage = data?.page.id;
  // Whether a page just made is on the screen (modules/editor-kit/typed-ahead.ts):
  // null once another one was opened instead.
  const newPageShown = (id: string) => {
    let opened = false;
    const until = Date.now() + 3000;
    return () => {
      const here = screenRef.current === "page" && currentIdRef.current === id;
      opened ||= here;
      // The page before stays for a moment until this one opens.
      if (!here) return opened || Date.now() > until ? null : false;
      return dataRef.current?.page.id === id;
    };
  };
  return { shownPage, newPageShown };
}
export type TitleFocus = ReturnType<typeof useTitleFocus>;
