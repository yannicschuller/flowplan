"use client";
// The headings of a text document beside its pages (on a phone over their
// lower half): where one is, and a way to get somewhere else.
import { useRef, useState, type RefObject } from "react";
import { X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { IconButton } from "@/modules/ui/ui/ui-kit";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { headings, type Heading } from "./headings";
import type { DocView } from "./core";

// The position in the text at the top of what is visible. What is painted
// there says it, so nothing has to be measured while scrolling.
function topOf(stage: HTMLElement): number | null {
  const { left, top, width, height } = stage.getBoundingClientRect();
  for (let y = 12; y < height; y += 24)
    for (const at of document.elementsFromPoint(left + width / 2, top + y)) {
      const block = at.closest<HTMLElement>('[data-layout-story="body"][data-pm-start]');
      if (block && stage.contains(block) && !/^(foot|end)note-/.test(block.dataset.blockId ?? "")) return Number(at.closest<HTMLElement>("[data-pm-start]")!.dataset.pmStart);
    }
  return null;
}

export function Outline({ view, stage, phone, close }: { view: DocView; stage: RefObject<HTMLDivElement | null>; phone: boolean; close: () => void }) {
  const t = useT();
  const [all, setAll] = useState<Heading[]>(() => headings(view.core()));
  const [current, setCurrent] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  // Near the end a heading cannot get to the top; the one chosen counts
  // until somebody scrolls.
  const chosen = useRef(0);

  useSubscription(() => {
    const el = stage.current;
    if (!el) return () => {};
    const editor = view.core();
    let frame = 0,
      timer: ReturnType<typeof setTimeout> | undefined,
      known = headings(editor);
    const mark = () => {
      frame = 0;
      if (Date.now() < chosen.current) return;
      const at = topOf(el);
      if (at !== null) setCurrent(known.findLast(({ pos }) => pos <= at)?.id ?? null);
    };
    const later = () => {
      frame ||= requestAnimationFrame(mark);
    };
    const read = () => {
      timer = undefined;
      known = headings(editor);
      setAll((before) => (JSON.stringify(before) === JSON.stringify(known) ? before : known));
      later();
    };
    const changed = () => {
      timer ??= setTimeout(read, 400);
    };
    later();
    el.addEventListener("scroll", later, { passive: true });
    editor.on("update", changed);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      el.removeEventListener("scroll", later);
      editor.off("update", changed);
    };
  }, [view, stage]);
  // The marked one stays in sight in a long list.
  useLayoutSync(() => {
    if (current) list.current?.querySelector('[aria-current="location"]')?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const jump = async ({ id, start }: Heading) => {
    const core = view.core();
    // It may have moved since the list was made.
    const to = headings(core).find((heading) => heading.id === id)?.start ?? start;
    chosen.current = Date.now() + 1000;
    setCurrent(id);
    if (phone) close();
    await core.presentationEditor?.scrollToPositionAsync(to, { block: "start", behavior: "auto" });
  };
  const least = Math.min(...all.map(({ level }) => level));
  return (
    <nav className="office-doc-outline flex min-h-0 w-64 flex-none flex-col border-r border-border bg-background max-phone:absolute max-phone:inset-x-0 max-phone:bottom-0 max-phone:z-3 max-phone:max-h-3/5 max-phone:w-auto max-phone:rounded-t-(--radius-lg) max-phone:border-t max-phone:border-r-0 max-phone:shadow-md pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_button]:min-w-11" aria-label={t("Gliederung", "Outline")}>
      <header className="flex flex-none items-center justify-between gap-2 py-2 pr-2 pl-4">
        <h2 className="m-0 text-base font-semibold">{t("Gliederung", "Outline")}</h2>
        <IconButton size="sm" icon={<X />} label={t("Schließen", "Close")} onClick={close} />
      </header>
      {all.length ? (
        <ul ref={list} className="m-0 min-h-0 flex-1 list-none overflow-y-auto overscroll-contain px-2 pt-0 pb-4">
          {all.map((heading) => (
            <li key={heading.id}>
              <button
                type="button"
                className={`block min-h-(--control-sm) w-full truncate rounded-(--radius-sm) px-2 py-1 text-left text-md data-[level=1]:font-medium data-[level=2]:pl-6 data-[level=3]:pl-10 data-[level=4]:pl-14 data-[level=5]:pl-18 ${heading.id === current ? "bg-blue-light text-primary" : heading.level === least ? "text-foreground" : "text-secondary-text"}`}
                data-level={Math.min(heading.level - least + 1, 5)}
                aria-current={heading.id === current ? "location" : undefined}
                title={heading.text}
                onClick={() => jump(heading)}
              >
                {heading.text}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mx-4 my-2 text-md leading-normal text-secondary-text">{t("Hier stehen die Überschriften. Gib einer Zeile das Format „Überschrift 1“, dann erscheint sie.", "The headings are listed here. Give a line the style “Heading 1” and it appears.")}</p>
      )}
    </nav>
  );
}
