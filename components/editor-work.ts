"use client";
// What is on its way into a document – files going up, a voice note being
// turned into text – is put in by its editor once it is there. Going to
// another page took the editor away, and the file with it, without a word:
// while something is on its way, leaving the page, or closing the tab, asks
// first (lib/leave-guard.ts). Leaving anyway ends it.
import { useEffect, useRef } from "react";
import { holdPlace, type HeldPlace } from "@/lib/leave-guard";
import { parsePageLocation } from "@/lib/page-location";
import { confirmDanger } from "./confirm-dialog";
import { useT } from "./i18n";

// `file`: its name; none: a voice note that becomes text.
type Work = { file?: string; cancel: () => void };
// Says that something is on its way; the answer that it is over.
export type BeginWork = (work: Work) => () => void;

// The page in the address, whichever block or view of it: a record opened
// over the page does not leave it, closing that record leaves the record.
const placeReader = () => {
  const inRecord = !!parsePageLocation(location.hash)?.rowId;
  return (hash: string) => {
    const at = parsePageLocation(hash);
    return at ? `${at.pageId}/${(inRecord && at.rowId) || ""}` : hash;
  };
};

export function useEditorWork(dom: () => Element | null): BeginWork {
  const t = useT();
  const latest = useRef({ t, dom });
  latest.current = { t, dom };
  const running = useRef(new Set<Work>());
  const release = useRef<(() => void) | null>(null);
  const free = () => {
    release.current?.();
    release.current = null;
  };
  useEffect(() => free, []);
  // A page beside the open one (split view) is not left with the address; nor
  // is the open one by an editor that is gone (a voice note still becomes text
  // for the message that offers it): only closing the tab ends it then.
  const apart = () => {
    const el = latest.current.dom();
    return !el?.isConnected || !!el.closest(".split-pane, .center-pane");
  };
  const held = (): HeldPlace => ({
    ask: async () => {
      const { t } = latest.current;
      const files = [...running.current].flatMap((work) => work.file ?? []);
      const leave = await confirmDanger(
        files.length > 1
          ? t(`${files.length} Dateien werden noch hochgeladen. Wenn du jetzt gehst, fehlen sie auf der Seite.`, `${files.length} files are still uploading. If you leave now, they will be missing from the page.`)
          : files.length
            ? t(`„${files[0]}“ wird noch hochgeladen. Wenn du jetzt gehst, fehlt die Datei auf der Seite.`, `“${files[0]}” is still uploading. If you leave now, the file will be missing from the page.`)
            : t("Die Sprachnotiz wird noch in Text umgewandelt. Wenn du jetzt gehst, fehlt der Text auf der Seite.", "The voice note is still being turned into text. If you leave now, the text will be missing from the page."),
        t("Verlassen", "Leave"),
        { dismiss: t("Hier bleiben", "Stay here") },
      );
      if (!leave) return false;
      const ended = [...running.current];
      running.current.clear();
      free();
      for (const work of ended) work.cancel();
      return true;
    },
    at: apart() ? () => "" : placeReader(),
  });
  const begin = useRef<BeginWork>((work) => {
    running.current.add(work);
    release.current ??= holdPlace(held());
    return () => {
      if (running.current.delete(work) && !running.current.size) free();
    };
  });
  return begin.current;
}
