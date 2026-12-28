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
    <nav className="office-doc-outline" aria-label={t("Gliederung", "Outline")}>
      <header>
        <h2>{t("Gliederung", "Outline")}</h2>
        <IconButton size="sm" icon={<X />} label={t("Schließen", "Close")} onClick={close} />
      </header>
      {all.length ? (
        <ul ref={list}>
          {all.map((heading) => (
            <li key={heading.id}>
              <button type="button" data-level={Math.min(heading.level - least + 1, 5)} aria-current={heading.id === current ? "location" : undefined} title={heading.text} onClick={() => jump(heading)}>
                {heading.text}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t("Hier stehen die Überschriften. Gib einer Zeile das Format „Überschrift 1“, dann erscheint sie.", "The headings are listed here. Give a line the style “Heading 1” and it appears.")}</p>
      )}
    </nav>
  );
}
