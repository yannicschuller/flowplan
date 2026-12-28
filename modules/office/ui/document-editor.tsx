"use client";
// Text documents (docx) in Flowplan's own editor: SuperDoc 1.x (AGPL) draws
// and changes the pages, everything around them is Flowplan's (./document/).
// Who begins, what is sent when and what later ones start from:
// modules/office/office-doc-sync.ts. When somebody else's document counts instead of the
// one shown, a second view opens behind it and takes its place once ready.
import { useCallback, useRef, useState, type RefObject } from "react";
import type { OfficeEditorProps } from "./types";
import { officeContent } from "@/modules/office/office-channel";
import { DocSync } from "@/modules/office/office-doc-sync";
import { docxLosses } from "@/modules/office/office-doc-losses";
import { cursorColor } from "@/modules/document-model/cursor-protocol";
import { SHEET_MEDIA } from "@/modules/ui/sheet-media";
import { useT } from "@/modules/i18n/ui/i18n";
import { showToast } from "@/modules/ui/ui/toast";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useMedia } from "@/modules/ui/ui/use-media";
import { OfficeAwareness } from "./document/awareness";
import { exportDocx, inText, openView, record, replay, sameSelection, type Recorded } from "./document/view";
import type { DocView } from "./document/core";
import { documentFormats } from "./document/formats";
import { DocumentShell } from "./document/shell";
import "superdoc/style.css";
import "@/modules/office/ui/office-document.css";

type Shown = DocView & { awareness: OfficeAwareness | null; stopRecording?: () => void };

// The file as the server has it.
const stored = async (file: Parameters<typeof officeContent>[0]) => await (await officeContent(file)).blob();

type Opening = OfficeEditorProps & {
  t: ReturnType<typeof useT>;
  phone: boolean;
  host: RefObject<HTMLDivElement | null>;
  sync: RefObject<DocSync | null>;
  keepNote: RefObject<(() => void) | undefined>;
  setView: (view: DocView | null) => void;
  setFailed: (error: Error) => void;
};
// Opens the document in the editor's place; what comes back leaves it again.
function openDocument({ opened, start, channel, me, readOnly, register, ready, onLosses, onError, t, phone, host, sync, keepNote, setView, setFailed }: Opening): () => void {
  const color = cursorColor(me.id);
  let shown: Shown | null = null,
    file: ArrayBuffer | null = "file" in start ? start.file : null,
    over = false,
    work = Promise.resolve(),
    saving: Promise<unknown> = Promise.resolve();
  // Changes made while the shown document is not the one that counts.
  const between: Recorded = [];
  const lost = () => showToast({ tone: "error", text: t("Deine letzten Eingaben in der Office-Datei konnten nicht gespeichert werden.", "Your last changes to the Office file could not be saved.") });
  // The view with everything of this person: the one shown, or after the
  // editor was left the one made out of sight (`takeAlong`).
  let whole: Shown | null = null;
  const drop = (old: Shown | null) => {
    old?.stopRecording?.();
    old?.awareness?.destroy();
    old?.destroy();
  };
  const mount = async (room: DocSync | null) => {
    const seeded = !!room?.seeded,
      // The own changes were made on the bare file: they are made again
      // there, what the others did since comes on top.
      again = seeded && !!shown;
    const doc = room?.document(again) ?? null;
    const awareness = doc && new OfficeAwareness(doc, channel, !readOnly);
    const next: Shown = {
      ...(await openView({ host: host.current!, file: file!, room: doc && { doc, awareness: awareness! }, me, color, readOnly: readOnly || !!shown, phone, label: t("Text des Dokuments", "Text of the document") })),
      awareness,
    };
    if (over) return drop(next);
    const before = shown,
      stage = host.current!.parentElement!,
      top = stage.scrollTop,
      writing = inText(document.activeElement);
    if (before && !readOnly) {
      const mode = before.ui.document.getSnapshot().mode;
      before.ui.document.setMode("viewing");
      next.ui.document.setMode(mode ?? "editing");
    }
    if (again && between.length) {
      room?.touch();
      if (!replay(next, between.splice(0))) lost();
    }
    // The same document as the one before, up to here: the caret goes along
    // with what the others add.
    if (again) sameSelection(before!.core(), next.core());
    if (room && doc) {
      room.join(doc);
      room.send();
      // Until the seed is settled the own changes may have to move.
      if (!room.seeded && !readOnly) next.stopRecording = record(next, between, () => room.changed);
    }
    shown = whole = next;
    next.element.dataset.shown = "";
    const zoom = before?.ui.zoom.getSnapshot();
    if (zoom && zoom.mode !== "fit-width") next.ui.zoom.set(zoom.value);
    drop(before);
    stage.scrollTop = top;
    // Whoever only reads stays where they read.
    if (before && writing) next.core().view.focus();
    setView(next);
    keepNote.current = next.keepNote;
    if (!readOnly)
      register({
        flush: (last) => {
          next.keepNote();
          room?.send(last);
        },
        copy: () => {
          const made = exportDocx(whole ?? next);
          saving = Promise.allSettled([made]);
          return made;
        },
        capture: () => {
          const made = exportDocx(whole ?? next);
          saving = Promise.allSettled([made]);
          return { state: room!.state(), file: () => made };
        },
        formats: documentFormats(next),
      });
    // Only looking: the file is the stored one.
    else
      register({
        flush() {},
        copy: () => (opened.room ? exportDocx(next) : stored(opened.file)),
        capture: () => ({ state: new Uint8Array(), file: () => stored(opened.file) }),
        formats: documentFormats(next),
      });
  };
  // One after another: a view that is just opening is finished first.
  const next = (task: () => Promise<void>) => {
    work = work.then(() => (over ? undefined : task())).catch((error) => {
      if (over) return;
      console.error(error);
      if (shown) onError(error instanceof Error ? error.message : String(error));
      else setFailed(error instanceof Error ? error : new Error(String(error)));
    });
    return work;
  };
  // Left before it was settled whose document counts, and it is somebody
  // else's: the changes are made there all the same, out of sight.
  const takeAlong = (room: DocSync) =>
    (work = work
      .then(async () => {
        if (!between.length) return;
        const doc = room.document(true),
          awareness = new OfficeAwareness(doc, channel, false),
          place = document.body.appendChild(document.createElement("div"));
        place.className = "office-doc office-doc-print";
        place.setAttribute("aria-hidden", "true");
        place.inert = true;
        const opened = await openView({ host: place, file: file!, room: { doc, awareness }, me, color, readOnly: false, phone: false, label: "" }).catch((error) => {
          place.remove();
          throw error;
        });
        whole = {
          ...opened,
          awareness,
          destroy() {
            opened.destroy();
            place.remove();
          },
        };
        room.touch();
        if (!replay(whole, between.splice(0))) lost();
        room.join(doc);
        room.send();
      })
      .catch((error) => {
        console.error(error);
        lost();
      }));
  next(async () => {
    if (!opened.room) {
      await mount(null);
      return ready();
    }
    const room = (sync.current = await DocSync.from(
      {
        channel,
        onError: (error) => console.error(error),
        onSeed: () => channel.hold(over ? takeAlong(room) : next(() => mount(room))),
        onOwnSeed: () => {
          shown?.stopRecording?.();
          between.length = 0;
        },
      },
      "state" in start ? start.state : null,
    ));
    const bytes: ArrayBuffer = file ?? (await (await stored(opened.file)).arrayBuffer());
    file = bytes;
    if (over) return;
    if (!readOnly) docxLosses(new Uint8Array(bytes), t).then((losses) => over || onLosses(losses)).catch(console.error);
    // Somebody has begun, but there is no state yet: it comes as updates.
    if (!room.seeded && opened.room.lastSeq > 0) return ready();
    await mount(room);
    ready();
  }).catch(console.error);
  return () => {
    over = true;
    if (!readOnly) shown?.keepNote();
    sync.current?.send();
    const last = shown,
      room = sync.current;
    // The other view was still opening.
    if (room?.seeded && between.length) channel.hold(takeAlong(room));
    shown = null;
    sync.current = null;
    register(null);
    // The last changes come back first (office-screen.tsx, register), and a
    // file that is just being made of it needs it a moment longer.
    channel
      .settled()
      .then(() =>
        setTimeout(() => {
          room?.stop();
          saving
            .finally(() => {
              drop(last);
              if (whole !== last) drop(whole);
            })
            .catch(console.error);
        }),
      )
      .catch(console.error);
    setView(null);
  };
}

export default function DocumentEditor(props: OfficeEditorProps) {
  const t = useT();
  const { readOnly } = props;
  const host = useRef<HTMLDivElement>(null);
  const phone = useMedia(SHEET_MEDIA);
  const first = useRef({ ...props, t, phone });
  const sync = useRef<DocSync | null>(null);
  const [view, setView] = useState<DocView | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const touch = useCallback(() => sync.current?.touch(), []);
  // What is written in a footnote is only taken over now and then.
  const keepNote = useRef<() => void>(undefined);

  useLayoutSync(() => openDocument({ ...first.current, host, sync, keepNote, setView, setFailed }), []);

  // Everything the person does to the document from here on is a change of
  // theirs; what the library does by itself while opening it is not.
  useSubscription(() => {
    if (readOnly) return () => {};
    const events = ["beforeinput", "paste", "cut", "drop", "compositionstart", "keydown"] as const;
    let pause: ReturnType<typeof setTimeout> | undefined;
    const hear = (event: Event) => {
      if (!inText(event.target) || (event instanceof KeyboardEvent && /^(Arrow|Page|Home|End|Shift|Control|Alt|Meta|Escape)/.test(event.key))) return;
      touch();
      clearTimeout(pause);
      pause = setTimeout(() => keepNote.current?.(), 1000);
    };
    events.forEach((name) => window.addEventListener(name, hear, true));
    return () => {
      clearTimeout(pause);
      events.forEach((name) => window.removeEventListener(name, hear, true));
    };
  }, [readOnly, touch]);

  if (failed) throw failed;
  return <DocumentShell view={view} host={host} readOnly={readOnly} me={props.me} touch={touch} />;
}
