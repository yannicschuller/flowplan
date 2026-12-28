"use client";
// Flowplan's own presentation editor: opens a pptx (slides/import.ts), shows
// and changes it here, sends every change to the others as it is made
// (slides/model.ts, modules/office/office-channel.ts) and writes it back into the file
// that was opened (slides/export.ts).
import { useCallback, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CaretDown, CaretUp } from "@phosphor-icons/react";
import { z } from "zod";
import { useT } from "@/modules/i18n/ui/i18n";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { Button } from "@/modules/ui/ui/ui-kit";
import { useMedia } from "@/modules/ui/ui/use-media";
import type { OfficePeer } from "@/modules/office/office-channel";
import type { OfficeEditorProps } from "./types";
import Canvas, { type Editing, type Peer, boundsOf, writable } from "./slides/canvas";
import { type Picture, packClip, packOps, packPicture, packState, unpack, unpackClip, unpackState } from "./slides/codec";
import type { Opened } from "./slides/import";
import { type Align, type Cell, type Deck, DeckStore, type El, type ElFields, type Layout, type Level, type LineEl, type Op, type Para, type RunStyle, type FigureEl, type Slide, type TableEl, copyEl, copySlide, isEmptyText, newId, same, stacked, textIn } from "./slides/model";
import Present, { type Presenting } from "./slides/present";
import { openPresenter, presenterId } from "./slides/presenter-link";
import Rail from "./slides/rail";
import { type Span, indent, levelOf, setParas, styled, toggleList, whole } from "./slides/text";
import { sameTransition, transitionOf } from "./slides/transition";
import TextEditor, { type Change, type TextControl } from "./slides/text-editor";
import { type Format, type Insert, Toolbar } from "./slides/tools";
import { type EditSlot, type Frame, Pictures } from "./slides/view";
import { pictureUrls, slidesFormats } from "./slides/formats";
import { own } from "./slides/zip";
import "@/modules/office/ui/office-slides.css";

type Session = { file: Uint8Array; opened: Opened; store: DeckStore; pictures: Map<string, Picture> };
const COMMON_FONTS = ["Arial", "Calibri", "Cambria", "Courier New", "Georgia", "Helvetica", "Times New Roman", "Verdana"];

export default function SlidesEditor(props: OfficeEditorProps) {
  const [session, setSession] = useState<Session | null>(null),
    [failure, setFailure] = useState<Error | null>(null);
  const t = useT();
  const { channel, onLosses } = props;
  // The file is opened once; another one is another editor.
  const [start] = useState(props.start);
  const load = useCallback(async () => {
    const { openPptx } = await import("./slides/import");
    const from = "state" in start ? unpackState(start.state) : { file: new Uint8Array(start.file) };
    return { from, opened: await openPptx(from.file) };
  }, [start]);
  useAbortableTask(load, {
    onSuccess: ({ from, opened }) => {
      if (opened.losses.has("signature")) onLosses([t("die digitale Signatur (sie gilt nur für die unveränderte Datei)", "the digital signature (it is only valid for the unchanged file)")]);
      const { deck, pictures } = "deck" in from ? from : { deck: opened.deck, pictures: new Map<string, Picture>() };
      setSession({ file: from.file, opened, store: new DeckStore(deck, (ops) => channel.push(packOps(ops))), pictures });
    },
    onError: setFailure,
  });
  // The screen shows what to do instead.
  if (failure) throw failure;
  return session && <Editor {...props} session={session} />;
}

// What pictures are shown from: those of the file and those added since.
function usePictures({ opened, pictures }: Session) {
  const urls = useRef(new Map<string, string>());
  useSubscription(() => {
    const made = urls.current;
    return () => {
      for (const url of made.values()) URL.revokeObjectURL(url);
      made.clear();
    };
  }, []);
  const find = (key: string): string | undefined => {
    const known = urls.current.get(key);
    if (known) return known;
    const added = pictures.get(key),
      inFile = opened.media.get(key);
    const m = inFile && /^data:([^;,]+);base64,(.*)$/s.exec(inFile);
    if (inFile && !m) return inFile;
    const blob = added ? new Blob([own(added.data)], { type: added.type }) : m ? new Blob([Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0))], { type: m[1] }) : null;
    if (!blob) return undefined;
    const url = URL.createObjectURL(blob);
    urls.current.set(key, url);
    return url;
  };
  // Another function once a picture has come, so what waits for it asks again.
  const [show, setShow] = useState(() => (key: string) => find(key));
  return { show, arrived: () => setShow(() => (key: string) => find(key)) };
}
// PowerPoint reads PNG, JPEG and GIF; others and very large ones are drawn
// anew.
async function pictureOf(file: Blob): Promise<(Picture & { w: number; h: number }) | null> {
  const image = await createImageBitmap(file).catch(async () => {
    // SVG and the like: through an image element.
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } catch {
      return null;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
  });
  if (!image) return null;
  const w = image.width || 800,
    h = image.height || 600,
    less = Math.min(1, 3840 / Math.max(w, h));
  if (less === 1 && /^image\/(png|jpeg|gif)$/.test(file.type) && file.size < 8_000_000) return { type: file.type, data: new Uint8Array(await file.arrayBuffer()), w, h };
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * less);
  canvas.height = Math.round(h * less);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const type = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.9));
  return blob && { type, data: new Uint8Array(await blob.arrayBuffer()), w, h };
}

const CLIP = "application/x-flowplan-slides";
const without = <T extends object>(thing: T, ...keys: string[]): T => {
  const rest = { ...thing };
  for (const key of keys) Reflect.deleteProperty(rest, key);
  return rest;
};
const isFigure = (el: El): el is FigureEl => el.kind === "shape";
const hasLine = (el: El): el is FigureEl | LineEl => el.kind === "shape" || el.kind === "line";
// Where somebody else is, as their window tells it: maybe another version.
const whereabouts = z.object({ s: z.string().optional().catch(undefined), e: z.array(z.unknown()).catch([]) }).catch({ e: [] });
function peerOf({ client, user, data }: OfficePeer): Peer {
  const { s, e } = whereabouts.parse(data);
  return { client, user, slide: s, els: e.filter((id): id is string => typeof id === "string").slice(0, 50) };
}
// Shows the fonts the file brings along until it is closed.
function addFonts(fonts: Opened["fonts"]) {
  const faces = fonts.map((f) => new FontFace(f.family, `url("${f.src}")`, { weight: String(f.weight ?? 400), style: f.italic ? "italic" : "normal" }));
  for (const face of faces) {
    document.fonts.add(face);
    face.load().catch(() => document.fonts.delete(face));
  }
  return () => {
    for (const face of faces) document.fonts.delete(face);
  };
}
const NUDGE = new Map<string, [number, number]>([["arrowleft", [-1, 0]], ["arrowright", [1, 0]], ["arrowup", [0, -1]], ["arrowdown", [0, 1]]]);

function Editor({ session, channel, readOnly, register, ready }: OfficeEditorProps & { session: Session }) {
  const t = useT();
  const { store, opened, pictures, file } = session;
  const deck = useSyncExternalStore(store.subscribe, store.snapshot);
  const phone = useMedia("(max-width: 700px)");
  // Where a second window makes sense: a computer with a mouse.
  const second = useMedia("(min-width: 701px) and (hover: hover) and (pointer: fine)");
  const root = useRef<HTMLDivElement>(null);
  const { show, arrived } = usePictures(session);
  const [currentId, setCurrentId] = useState(deck.slides[0].id),
    [chosen, setChosen] = useState<string[]>([]),
    [editing, setEditing] = useState<Editing | null>(null),
    [peers, setPeers] = useState<Peer[]>([]),
    [zoom, setZoom] = useState<number | "fit">("fit"),
    [fit, setFit] = useState(1),
    [presenting, setPresenting] = useState<Presenting | null>(null),
    [notesOpen, setNotesOpen] = useState(true),
    // The look at the caret of the text that is written in.
    [look, setLook] = useState<ReturnType<TextControl["look"]> | null>(null);
  const control = useRef<TextControl | null>(null);
  // Where the open slide was, for when it goes away.
  const [index, setIndex] = useState(0);
  const found = deck.slides.findIndex((s) => s.id === currentId);
  const at = found < 0 ? Math.min(index, deck.slides.length - 1) : found;
  if (at !== index) setIndex(at);
  const slide = deck.slides[at];
  const layout = deck.layouts.find((l) => l.id === slide.layout) ?? deck.layouts[0];
  const theme = layout?.theme ?? { colours: ["#ffffff", "#000000"], font: "Arial", heading: "Arial", table: { head: { fill: "none", c: "#000000" }, fill: "none", alt: "none", c: "#000000", grid: "#000000" } };
  const pt = 12700 / opened.emu,
    // The scale at which an inch of the slide is one of the screen's.
    actual = opened.emu / 9525;
  const base = useMemo((): Omit<Frame, "number"> => ({ deck: { w: deck.w, h: deck.h }, pt, mode: "view" }), [deck.w, deck.h, pt]);
  const number = at + 1;
  const frame = useMemo((): Frame => ({ ...base, mode: readOnly ? "view" : "edit", number }), [base, number, readOnly]);
  const picked = slide.els.filter((e) => chosen.includes(e.id));
  const edited = editing && slide.els.find((e) => e.id === editing.id);
  // What was written in is gone (somebody else, undo).
  if (editing && !edited) setEditing(null);

  // ---- Texts that are being typed: sent when there is a pause ----
  const typed = useRef<{ slide: string; id: string; cell?: string; paras: Para[]; timer: ReturnType<typeof setTimeout> } | null>(null);
  const elementOf = useCallback((slideId: string, id: string) => store.view.slides.find((s) => s.id === slideId)?.els.find((e) => e.id === id), [store]);
  const sendTyped = useCallback(() => {
    const now = typed.current;
    if (!now) return;
    clearTimeout(now.timer);
    typed.current = null;
    const el = elementOf(now.slide, now.id);
    if (!el) return;
    let set: ElFields = { paras: now.paras };
    if (el.kind === "table" && now.cell) set = { rows: withCell(el, now.cell, (cell) => ({ ...cell, paras: now.paras })) };
    else if (el.kind === "shape") set = { ...set, ...fitting(el, root.current) };
    const was = new Map(Object.entries(el));
    if (Object.entries(set).every(([k, v]) => same(was.get(k) ?? null, v))) return;
    store.commit([{ o: "el=", on: now.slide, id: now.id, set }], `text:${now.id}:${now.cell ?? ""}`, now.slide);
  }, [elementOf, store]);
  const onTyped = (paras: Para[]) => {
    if (!editing) return;
    clearTimeout(typed.current?.timer);
    typed.current = { slide: slide.id, id: editing.id, cell: editing.cell, paras, timer: setTimeout(sendTyped, 500) };
  };
  const endEditing = useCallback(
    (then: Editing | null = null) => {
      sendTyped();
      setEditing((was) => {
        // A text box nothing was written into goes away again.
        const el = was && was.id !== then?.id ? elementOf(slide.id, was.id) : null;
        if (el?.kind === "shape" && el.box && !el.src && !el.ph && isEmptyText(el.paras)) queueMicrotask(() => store.commit([{ o: "el-", on: slide.id, id: el.id }], undefined, slide.id));
        return then;
      });
      if (then) setChosen([then.id]);
    },
    [elementOf, sendTyped, slide.id, store],
  );

  // ---- Notes ----
  const [note, setNote] = useState<{ slide: string; text: string } | null>(null);
  const noteNow = useRef(note),
    noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const writeNote = (to: { slide: string; text: string } | null) => {
    noteNow.current = to;
    setNote(to);
  };
  const sendNotes = () => {
    clearTimeout(noteTimer.current);
    const now = noteNow.current;
    if (!now) return;
    writeNote(null);
    store.commit([{ o: "slide=", id: now.slide, set: { notes: now.text } }], `notes:${now.slide}`, now.slide);
  };

  // ---- The channel ----
  const flush = () => {
    sendTyped();
    sendNotes();
  };
  const flushNow = useEffectEvent(flush);
  // One channel and one file for as long as the editor lives.
  const connect = useEffectEvent(() => {
    const offs = [
      channel.on("update", (update) => {
        const got = unpack(update.data);
        if ("ops" in got) store.receive(got.ops, update.mine);
        else if (!update.mine) {
          pictures.set(got.key, got.picture);
          arrived();
        }
      }),
      channel.on("peers", (list) => setPeers(list.map(peerOf))),
    ];
    register({
      flush: () => flushNow(),
      copy: async () => {
        const now = store.view,
          added = new Map(pictures);
        return (await import("./slides/export")).writePptx(opened, now, (key) => added.get(key));
      },
      capture: () => {
        const now = store.shared,
          added = new Map(pictures);
        return {
          state: packState({ file, deck: now, pictures: added }),
          file: async () => (await import("./slides/export")).writePptx(opened, now, (key) => added.get(key)),
        };
      },
      formats: slidesFormats(() => ({ deck: store.view, emu: opened.emu, fonts: opened.fonts, picture: pictureUrls(opened.media, new Map(pictures)) })),
    });
    ready();
    return () => {
      register(null);
      // The last changes come back first (office-screen.tsx, register).
      channel
        .settled()
        .then(() => offs.forEach((off) => off()))
        .catch(console.error);
    };
  });
  useSubscription(() => connect(), []);
  const presence = JSON.stringify({ s: slide.id, e: chosen.slice(0, 50) });
  const tell = useCallback(async () => channel.setPresence(z.json().parse(JSON.parse(presence))), [channel, presence]);
  useAbortableTask(tell, { onError: console.error });

  useSubscription(() => addFonts(opened.fonts), [opened]);
  const fonts = useMemo(() => {
    const used = new Set<string>([...deck.layouts.flatMap((l) => [l.theme.heading, l.theme.font]), ...opened.fonts.map((f) => f.family)]);
    for (const s of opened.deck.slides) for (const el of s.els) if (el.kind === "shape") for (const p of el.paras ?? []) for (const r of p.runs) if (r.f) used.add(r.f);
    return [...new Set([...used, ...COMMON_FONTS])].sort((a, b) => a.localeCompare(b));
  }, [deck.layouts, opened]);

  // ---- Changes ----
  const commit = (ops: Op[], key?: string) => {
    if (!readOnly) store.commit(ops, key, slide.id);
  };
  const change = (sets: Record<string, ElFields>, key?: string) => commit(Object.entries(sets).map(([id, set]) => ({ o: "el=", on: slide.id, id, set })), key);
  const topZ = () => Math.max(0, ...slide.els.map((e) => e.z)) + 1;
  const open = (id: string) => {
    if (id === slide.id) return;
    flush();
    endEditing();
    setChosen([]);
    setCurrentId(id);
  };
  const add = (...els: El[]) => {
    sendTyped();
    const z = topZ();
    commit(els.map((el, i) => ({ o: "el+", on: slide.id, el: { ...el, z: z + i } })));
    setChosen(els.map((e) => e.id));
  };
  const turn = (which: "undo" | "redo") => {
    flush();
    const on = store[which]();
    if (on && store.view.slides.some((s) => s.id === on)) setCurrentId(on);
  };
  // A little aside from what is there already.
  const spot = (w: number, h: number) => {
    let x = Math.round((deck.w - w) / 2),
      y = Math.round((deck.h - h) / 2);
    while (slide.els.some((e) => Math.abs(e.x - x) < 4 && Math.abs(e.y - y) < 4)) {
      x += 30;
      y += 30;
    }
    return { x, y, w, h };
  };
  const levels = (style: Level): Level[] => Array.from({ length: 5 }, () => ({ s: 18, f: theme.font, c: theme.colours[1], al: "l", bu: "none", ...style }));
  const inset = (n: number) => +(n / opened.emu).toFixed(1);
  const INS: [number, number, number, number] = [inset(91440), inset(45720), inset(91440), inset(45720)];
  const addPictures = async (files: File[], at?: { x: number; y: number }) => {
    const els: El[] = [];
    for (const f of files.filter((f) => f.type.startsWith("image/"))) {
      const got = await pictureOf(f);
      if (!got) continue;
      const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", own(got.data)))].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
      const key = `m:${hash}`;
      if (!pictures.has(key)) {
        const picture = { type: got.type, data: got.data };
        pictures.set(key, picture);
        channel.push(packPicture(key, picture));
      }
      const fit = Math.min(1, (deck.w * 0.6) / got.w, (deck.h * 0.7) / got.h),
        w = Math.round(got.w * fit),
        h = Math.round(got.h * fit),
        place = at ? { x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2), w, h } : spot(w, h);
      els.push({ id: newId(), kind: "image", src2: key, z: 0, ...place, alt: f.name.replace(/\.\w+$/, "") });
    }
    if (els.length) add(...els);
  };
  const putPictures = (files: File[], at?: { x: number; y: number }) => {
    addPictures(files, at).catch(console.error);
  };
  // The window first: the browser only lets the click itself open one.
  const present = (beside: boolean) => {
    const id = presenterId();
    const presenter = beside ? { id, opened: openPresenter(id) } : null;
    flush();
    endEditing();
    setPresenting({ presenter });
  };
  const newSlide = (from: Layout): Slide => {
    const made: Slide = { id: newId(), layout: from.id, notes: "", els: from.places.map((p, i) => ({ ...p, id: newId(), z: i + 1 })) };
    if (slide.tr && slide.tr.k !== "other") made.tr = slide.tr;
    return made;
  };
  const insert: Insert = {
    slide: (from) => {
      flush();
      endEditing();
      const made = newSlide(from);
      commit([{ o: "slide+", slide: made, after: slide.id }]);
      setCurrentId(made.id);
      setChosen([]);
    },
    text: () => {
      const el: FigureEl = { id: newId(), kind: "shape", prst: "rect", fill: "none", line: null, box: true, z: 0, ...spot(Math.round(deck.w * 0.35), Math.round(24 * pt * 1.2 + INS[1] + INS[3])), ins: INS, anchor: "t", levels: levels({}), paras: [{ runs: [{ t: "", s: 24 }] }] };
      add(el);
      setEditing({ id: el.id, start: null });
    },
    picture: (files) => putPictures(files),
    figure: (prst) => {
      const wide = /^(rect|roundRect|parallelogram|leftRightArrow|homePlate|wedge)/.test(prst);
      add({ id: newId(), kind: "shape", prst, fill: theme.colours[4] ?? "#4472c4", line: null, z: 0, ...spot(wide ? 480 : 320, wide ? 280 : 320), ins: INS, anchor: "ctr", levels: levels({ c: theme.colours[0] }), paras: [{ al: "ctr", runs: [{ t: "", s: 24 }] }] });
    },
    line: (kind) => {
      const { x, y } = spot(480, 0);
      const el: LineEl = { id: newId(), kind: "line", prst: kind === "line" ? "line" : "straightConnector1", z: 0, x, y, w: 480, h: 0, line: { c: theme.colours[1], w: 4 } };
      if (kind !== "line") el.tail = "triangle";
      if (kind === "both") el.head = "triangle";
      add(el);
    },
    table: (rows, cols) => {
      const w = Math.round(Math.min(deck.w * 0.8, cols * 300)),
        h = Math.round(18 * pt * 1.2 + INS[1] * 2);
      const el: TableEl = { id: newId(), kind: "table", z: 0, ...spot(w, h * rows), cols: Array.from({ length: cols }, () => +(w / cols).toFixed(1)), rows: Array.from({ length: rows }, () => ({ h, cells: Array.from({ length: cols }, () => ({ paras: [{ runs: [] }] })) })), hdr: true, band: true, look: theme.table, level: { s: 18, f: theme.font, al: "l", bu: "none" } };
      add(el);
      setEditing({ id: el.id, cell: "0,0", start: null });
    },
  };
  const duplicate = () => {
    if (!picked.length) return duplicateSlide(slide.id);
    add(...stacked(picked).map((el) => ({ ...copyEl(el), x: el.x + 30, y: el.y + 30 })));
  };
  const remove = () => {
    if (!picked.length) return;
    typed.current = null;
    setEditing(null);
    setChosen([]);
    commit(picked.map((el) => ({ o: "el-", on: slide.id, id: el.id })));
  };
  const duplicateSlide = (id: string) => {
    flush();
    const from = store.view.slides.find((s) => s.id === id);
    if (!from) return;
    const made = copySlide(from);
    commit([{ o: "slide+", slide: made, after: id }]);
    endEditing();
    setChosen([]);
    setCurrentId(made.id);
  };
  const deleteSlide = (id: string) => {
    if (deck.slides.length < 2) return;
    const at = deck.slides.findIndex((s) => s.id === id);
    if (id === slide.id) {
      typed.current = null;
      setEditing(null);
      setChosen([]);
      setCurrentId((deck.slides[at + 1] ?? deck.slides[at - 1]).id);
    }
    commit([{ o: "slide-", id }]);
  };
  const arrange = (to: "front" | "forward" | "backward" | "back") => {
    const order = stacked(slide.els),
      mine = order.filter((e) => chosen.includes(e.id)),
      rest = order.filter((e) => !chosen.includes(e.id));
    const under = rest.filter((e) => order.indexOf(e) < order.indexOf(to === "backward" ? mine[0] : mine[mine.length - 1])).length;
    const at = to === "front" ? rest.length : to === "back" ? 0 : to === "forward" ? Math.min(rest.length, under + 1) : Math.max(0, under - 1);
    const next = [...rest.slice(0, at), ...mine, ...rest.slice(at)];
    change(Object.fromEntries(next.flatMap((e, i) => (e.z === i + 1 ? [] : [[e.id, { z: i + 1 }]]))));
  };
  const align = (to: "left" | "centre" | "right" | "top" | "middle" | "bottom") => {
    const box = picked.length > 1 ? boundsOf(picked) : { x: 0, y: 0, w: deck.w, h: deck.h };
    change(
      Object.fromEntries(
        picked.map((e) => [
          e.id,
          to === "left" ? { x: box.x } : to === "right" ? { x: box.x + box.w - e.w } : to === "centre" ? { x: Math.round(box.x + (box.w - e.w) / 2) } : to === "top" ? { y: box.y } : to === "bottom" ? { y: box.y + box.h - e.h } : { y: Math.round(box.y + (box.h - e.h) / 2) },
        ]),
      ),
    );
  };

  // ---- The text that is written in, and what the toolbar does to texts ----
  const step = 0.375 * 72 * pt;
  const texts = picked.filter(writable);
  // To the marked text, or to all text of what is chosen.
  const rewrite = (make: (levels: Level[] | undefined) => Change, key?: string) => {
    const el = texts[0];
    if (editing && control.current && el) {
      control.current.apply(make(el.kind === "shape" ? el.levels : [el.level]));
      return;
    }
    change(
      Object.fromEntries(
        texts.map((el) => {
          if (el.kind === "shape") return [el.id, { paras: make(el.levels)(el.paras?.length ? el.paras : [{ runs: [] }], whole(el.paras ?? [])) }];
          return [el.id, { rows: el.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, paras: make([el.level])(c.paras, whole(c.paras)) })) })) }];
        }),
      ),
      key,
    );
  };
  const style = (to: RunStyle) => {
    if (editing && control.current) control.current.style(to);
    else rewrite(() => (paras, span) => styled(paras, span, to), "style");
  };
  const seeLook = () => setLook(control.current?.look() ?? null);
  const textLook = () => {
    const el = texts[0];
    if (!el) return null;
    const own = el.kind === "shape" ? el.levels : [el.level];
    const cell = el.kind === "table" ? el.rows[0]?.cells[0] : null;
    const paras = el.kind === "shape" ? el.paras : cell?.paras;
    const at = editing && look ? look : { para: paras?.[0] ?? { runs: [] }, run: { ...levelOf(own, paras?.[0]), ...paras?.[0]?.runs[0] } };
    const level = levelOf(own, at.para),
      list = at.para.bu ?? level.bu;
    return { run: at.run, al: at.para.al ?? level.al, list: list === "char" || list === "num" ? list : undefined };
  };
  const cellAt = (el: TableEl) => (editing?.cell ? editing.cell.split(",").map(Number) : [el.rows.length - 1, el.cols.length - 1]);
  const table = picked.length === 1 && picked[0].kind === "table" ? picked[0] : null;
  const reform = (make: (el: TableEl, r: number, c: number) => Partial<TableEl> | null, to?: (r: number, c: number) => [number, number]) => {
    sendTyped();
    const el = table && elementOf(slide.id, table.id);
    if (el?.kind !== "table") return;
    const [r, c] = cellAt(el),
      set = make(el, r, c);
    if (!set) return remove();
    if (editing) setEditing(null);
    change({ [el.id]: { ...set, h: Math.round((set.rows ?? el.rows).reduce((n, row) => n + row.h, 0)), w: Math.round((set.cols ?? el.cols).reduce((n, w) => n + w, 0)) } });
    if (editing && to) queueMicrotask(() => setEditing({ id: el.id, cell: to(r, c).join(","), start: null }));
  };
  const blankLike = (cell: Cell): Cell => without({ ...cell, paras: [{ runs: [without({ ...cell.paras[0]?.runs[0], t: "" }, "href", "fld")] }] }, "src", "cs", "rs", "cov");
  // Where the focus belongs once a menu has closed.
  const back = () => (control.current ? control.current.focus() : root.current?.querySelector<HTMLElement>(".os-room")?.focus({ preventScroll: true }));
  const format: Format | null = !picked.length
    ? null
    : {
        text: textLook(),
        style,
        align: (al: Align) => rewrite(() => (paras, span) => setParas(paras, span, () => ({ al }))),
        list: (kind) => rewrite((levels) => (paras, span) => toggleList(paras, span, kind, levels, step)),
        indent: (by) => rewrite(() => (paras, span) => indent(paras, span, by, step)),
        anchor: picked.every(isFigure) ? (anchor) => change(Object.fromEntries(picked.map((e) => [e.id, { anchor }]))) : null,
        anchored: isFigure(picked[0]) ? picked[0].anchor : undefined,
        fill: table
          ? {
              value: (editing?.cell && table.rows[cellAt(table)[0]]?.cells[cellAt(table)[1]]?.fill) || "none",
              set: (fill) => {
                sendTyped();
                const el = elementOf(slide.id, table.id);
                if (el?.kind !== "table") return;
                change({ [el.id]: { rows: editing?.cell ? withCell(el, editing.cell, (c) => ({ ...c, fill })) : el.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, fill })) })) } }, "fill");
              },
            }
          : picked.every(isFigure)
            ? { value: picked[0].fill, set: (fill) => change(Object.fromEntries(picked.map((e) => [e.id, { fill }])), "fill") }
            : null,
        line: picked.every(hasLine) ? { value: picked[0].line, set: (line) => change(Object.fromEntries(picked.map((e) => [e.id, { line }])), "line") } : null,
        arrange: slide.els.length > 1 ? arrange : null,
        place: align,
        table: table && {
          row: (at) =>
            reform(
              (el, r) => {
                if (at === "delete") return el.rows.length < 2 ? null : { rows: el.rows.filter((_, i) => i !== r) };
                const row = { h: el.rows[r].h, cells: el.rows[r].cells.map(blankLike) },
                  i = at === "above" ? r : r + 1;
                return { rows: [...el.rows.slice(0, i), row, ...el.rows.slice(i)] };
              },
              at === "delete" ? undefined : (r, c) => [at === "above" ? r : r + 1, c],
            ),
          col: (at) =>
            reform(
              (el, _, c) => {
                if (at === "delete") return el.cols.length < 2 ? null : { cols: el.cols.filter((_, i) => i !== c), rows: el.rows.map((row) => ({ ...row, cells: row.cells.filter((_, i) => i !== c) })) };
                const i = at === "left" ? c : c + 1;
                const cols = [...el.cols.slice(0, i), el.cols[c], ...el.cols.slice(i)],
                  // Beside the slide nobody sees it: then all get narrower.
                  wide = cols.reduce((n, w) => n + w, 0),
                  by = el.x + wide > deck.w ? el.w / wide : 1;
                return { cols: cols.map((w) => +(w * by).toFixed(1)), rows: el.rows.map((row) => ({ ...row, cells: [...row.cells.slice(0, i), blankLike(row.cells[c]), ...row.cells.slice(i)] })) };
              },
              at === "delete" ? undefined : (r, c) => [r, at === "left" ? c : c + 1],
            ),
          header: !!table.hdr,
          setHeader: (hdr) => change({ [table.id]: { hdr } }),
        },
        duplicate,
        remove,
      };

  const textKey = (event: KeyboardEvent): boolean => {
    const mod = event.metaKey || event.ctrlKey,
      key = event.key.toLowerCase();
    if (event.key === "Escape") {
      endEditing();
      root.current?.querySelector<HTMLElement>(".os-room")?.focus({ preventScroll: true });
      return true;
    }
    if (event.key === "Tab" && edited) {
      if (edited.kind !== "table") {
        rewrite(() => (paras, span: Span) => indent(paras, span, event.shiftKey ? -1 : 1, step));
        return true;
      }
      const [r, c] = editing!.cell!.split(",").map(Number),
        cells = edited.rows.flatMap((row, y) => row.cells.flatMap((cell, x) => (cell.cov ? [] : [`${y},${x}`]))),
        next = cells[cells.indexOf(`${r},${c}`) + (event.shiftKey ? -1 : 1)];
      if (next) endEditing({ id: edited.id, cell: next, start: null });
      else if (!event.shiftKey) format?.table?.row("below");
      return true;
    }
    if (!mod) return false;
    if (key === "z") turn(event.shiftKey ? "redo" : "undo");
    else if (key === "y") turn("redo");
    else if (key === "b" || key === "i" || key === "u") style({ [key]: !control.current?.look().run[key] });
    else return false;
    return true;
  };
  const slot: EditSlot =
    editing && edited
      ? {
          id: editing.id,
          cell: editing.cell,
          render: (props) => (
            <TextEditor
              key={`${editing.id}:${editing.cell ?? ""}`}
              {...props}
              paras={typed.current?.id === editing.id && typed.current.cell === editing.cell ? typed.current.paras : props.paras}
              label={t("Text der Folie", "Text of the slide")}
              start={editing.start}
              onChange={onTyped}
              onSelect={seeLook}
              onKey={textKey}
              control={(to) => {
                control.current = to;
                seeLook();
              }}
            />
          ),
        }
      : null;

  // ---- Keys and the clipboard, when no text is being written ----
  const onKeyDown = (event: React.KeyboardEvent) => {
    const { target } = event;
    if (!(target instanceof Element) || event.defaultPrevented || target.closest("input, textarea, select, .os-writing, .os-rail") || target.closest(".office-tools") || presenting) return;
    // A menu or dialog sends its keys here from the end of the page.
    if (!event.currentTarget.contains(target)) return;
    const mod = event.metaKey || event.ctrlKey,
      key = event.key.toLowerCase();
    const nudge = NUDGE.get(key);
    const done = () => event.preventDefault();
    if (event.key === "F5") {
      done();
      present(false);
      return;
    }
    if (key === "pagedown" || key === "pageup" || (nudge && !picked.length && !mod)) {
      const next = deck.slides[deck.slides.indexOf(slide) + (key === "pagedown" || key === "arrowdown" || key === "arrowright" ? 1 : -1)];
      done();
      if (next) open(next.id);
      return;
    }
    if (readOnly) return;
    if (mod && key === "z") {
      done();
      turn(event.shiftKey ? "redo" : "undo");
    } else if (mod && key === "y") {
      done();
      turn("redo");
    } else if (mod && key === "d") {
      done();
      duplicate();
    } else if (mod && key === "a") {
      done();
      setChosen(slide.els.filter((e) => e.kind !== "other" || e.what !== "hidden").map((e) => e.id));
    } else if (mod && (key === "b" || key === "i" || key === "u") && texts.length) {
      done();
      style({ [key]: !textLook()?.run[key] });
    } else if (mod) return;
    else if (key === "delete" || key === "backspace") {
      done();
      remove();
    } else if (key === "escape" && picked.length) {
      done();
      setChosen([]);
    } else if (nudge && picked.length) {
      const by = event.shiftKey ? 20 : 2;
      done();
      change(Object.fromEntries(picked.map((e) => [e.id, { x: e.x + nudge[0] * by, y: e.y + nudge[1] * by }])), "nudge");
    } else if (key === "enter" && picked.length === 1 && writable(picked[0]) && !target.closest("button")) {
      done();
      setEditing({ id: picked[0].id, cell: picked[0].kind === "table" ? "0,0" : undefined, start: null });
    } else if (key.length === 1 && picked.length === 1 && writable(picked[0]) && target.closest(".os-room") && !target.closest("button")) {
      // Typing with an element chosen writes into it.
      setEditing({ id: picked[0].id, cell: picked[0].kind === "table" ? "0,0" : undefined, start: { x: -1, y: -1 } });
    }
  };
  const copyChosen = useEffectEvent((event: ClipboardEvent) => {
    if (!picked.length) return;
    event.preventDefault();
    const els = stacked(picked);
    event.clipboardData?.setData(CLIP, packClip(channel.fileId, els));
    event.clipboardData?.setData("text/plain", els.map((e) => (e.kind === "shape" ? textIn(e.paras) : e.kind === "table" ? e.rows.map((r) => r.cells.map((c) => textIn(c.paras)).join("\t")).join("\n") : "")).filter(Boolean).join("\n"));
    if (event.type === "cut" && !readOnly) remove();
  });
  const paste = useEffectEvent((event: ClipboardEvent) => {
    if (readOnly) return;
    const data = event.clipboardData,
      copied = data?.getData(CLIP),
      files = [...(data?.files ?? [])].filter((f) => f.type.startsWith("image/")),
      text = data?.getData("text/plain").trim();
    if (!copied && !files.length && !text) return;
    event.preventDefault();
    if (copied) {
      const { from, els } = unpackClip(copied);
      // From another presentation: what needs nothing of its file.
      const usable = from === channel.fileId ? els : els.filter((e) => e.kind === "shape" || e.kind === "line" || e.kind === "table").map((e) => foreign(e));
      const away = usable.some((e) => slide.els.some((o) => o.x === e.x && o.y === e.y)) ? 30 : 0;
      if (usable.length) add(...usable.map((e) => ({ ...copyEl(e), x: e.x + away, y: e.y + away })));
    } else if (files.length) putPictures(files);
    else if (text) {
      const paras = text.replace(/\r/g, "").split("\n").slice(0, 200).map((line) => ({ runs: [{ t: line, s: 24 }] }));
      add({ id: newId(), kind: "shape", prst: "rect", fill: "none", line: null, box: true, z: 0, ...spot(Math.round(deck.w * 0.5), Math.round(paras.length * 24 * pt * 1.2 + INS[1] + INS[3])), ins: INS, anchor: "t", levels: levels({}), paras });
    }
  });
  useSubscription(() => {
    // The page's clipboard events, when they are meant for the slide.
    const mine = (event: ClipboardEvent) => {
      const at = document.activeElement;
      return !event.defaultPrevented && !document.querySelector(".os-present") && !at?.closest("input, textarea, [contenteditable='true']") && (at === document.body || !!root.current?.contains(at));
    };
    const onCopy = (event: ClipboardEvent) => {
      if (mine(event)) copyChosen(event);
    };
    const onPaste = (event: ClipboardEvent) => {
      if (mine(event)) paste(event);
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      document.removeEventListener("paste", onPaste);
    };
  }, []);

  const notes = note?.slide === slide.id ? note.text : slide.notes;

  // Whoever is on a phone and writes gets the room for it.
  const roomy = phone && !!editing;
  return (
    <Pictures.Provider value={show}>
      <div ref={root} className="flex min-h-0 flex-1 flex-col bg-background pb-(--keyboard-inset)" data-phone={phone || undefined} data-writing={roomy || undefined} data-readonly={readOnly || undefined} onKeyDown={onKeyDown}>
        <Toolbar
          insert={insert}
          layouts={deck.layouts}
          frame={base}
          undo={store.canUndo || note ? () => turn("undo") : null}
          redo={store.canRedo ? () => turn("redo") : null}
          show={{ zoom, percent: ((zoom === "fit" ? fit : zoom) * 100) / actual, onZoom: (to) => setZoom(to === "fit" ? to : (to / 100) * actual), present: () => present(false), presenter: second ? () => present(true) : null }}
          format={format}
          theme={theme}
          fonts={fonts}
          slide={{
            background: slide.bg ?? layout?.bg,
            setBackground: (bg) => commit([{ o: "slide=", id: slide.id, set: { bg } }], "bg"),
            hidden: !!slide.hidden,
            setHidden: (hidden) => commit([{ o: "slide=", id: slide.id, set: { hidden: hidden || null } }]),
            transition: slide.tr,
            setTransition: (k) => k !== (slide.tr?.k ?? "none") && commit([{ o: "slide=", id: slide.id, set: { tr: transitionOf(k) } }]),
            transitionForAll: slide.tr?.k === "other" || deck.slides.every((s) => sameTransition(s.tr, slide.tr)) ? null : () => commit(deck.slides.filter((s) => !sameTransition(s.tr, slide.tr)).map((s) => ({ o: "slide=", id: s.id, set: { tr: slide.tr ?? transitionOf("none") } }))),
            duplicate: () => duplicateSlide(slide.id),
            remove: deck.slides.length > 1 ? () => deleteSlide(slide.id) : null,
          }}
          readOnly={readOnly}
          back={back}
        />
        <div className={`flex min-h-0 flex-1 ${phone ? "flex-col-reverse" : ""}`}>
          <Rail deck={deck} current={slide.id} frame={base} readOnly={readOnly} phone={phone} peers={peers} onOpen={open} onMove={(id, { after }) => commit([{ o: "slide>", id, after }])} onDuplicate={duplicateSlide} onHide={(id, hidden) => commit([{ o: "slide=", id, set: { hidden: hidden || null } }])} onDelete={deleteSlide} />
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <Canvas
              slide={slide}
              layout={layout}
              frame={frame}
              zoom={zoom}
              readOnly={readOnly}
              chosen={chosen}
              editing={editing}
              slot={slot}
              peers={peers}
              onChoose={setChosen}
              onEdit={endEditing}
              onChange={change}
              onFiles={putPictures}
              onFit={setFit}
            />
            {(!readOnly || slide.notes) && (
              <section className="flex flex-none flex-col border-t border-border in-data-writing:hidden" data-open={notesOpen || undefined}>
                <Button variant="ghost" size="sm" icon={notesOpen ? <CaretDown aria-hidden /> : <CaretUp aria-hidden />} className="mx-2 my-0.5 justify-start pointer-coarse:h-11" aria-expanded={notesOpen} onClick={() => setNotesOpen(!notesOpen)}>
                  {t("Notizen", "Speaker notes")}
                </Button>
                {notesOpen && (
                  <textarea
                    className="block h-25 w-full resize-none rounded-none border-0 bg-transparent px-4 pt-0 pb-3 text-base leading-normal text-foreground outline-none shadow-off"
                    aria-label={t("Notizen zu dieser Folie", "Speaker notes for this slide")}
                    placeholder={t("Was du dazu sagen willst. Dein Publikum sieht das nicht.", "What you want to say. Your audience does not see this.")}
                    value={notes}
                    readOnly={readOnly}
                    onFocus={() => endEditing()}
                    onChange={(event) => {
                      writeNote({ slide: slide.id, text: event.target.value });
                      clearTimeout(noteTimer.current);
                      noteTimer.current = setTimeout(sendNotes, 700);
                    }}
                    onBlur={sendNotes}
                  />
                )}
              </section>
            )}
          </div>
        </div>
        {presenting && (
          <Present
            deck={deck}
            start={slide.id}
            frame={base}
            fonts={opened.fonts}
            presenter={presenting.presenter}
            second={second}
            onClose={(id) => {
              setPresenting(null);
              setCurrentId(id);
            }}
          />
        )}
      </div>
    </Pictures.Provider>
  );
}

const withCell = (el: TableEl, at: string, make: (cell: Cell) => Cell) => {
  const [r, c] = at.split(",").map(Number);
  return el.rows.map((row, y) => (y === r ? { ...row, cells: row.cells.map((cell, x) => (x === c ? make(cell) : cell)) } : row));
};
// An element from another file: without what only that file has.
function foreign(el: El): El {
  const runs = (paras: Para[] | undefined) => (paras ?? []).map((p) => ({ ...without(p, "raw", "end"), runs: p.runs.map((r) => without(r, "raw", "href")) }));
  const bare = without(el, "src", "ph");
  if (bare.kind === "shape") return { ...bare, paras: runs(bare.paras), fill: bare.fill.includes("url(") ? "none" : bare.fill };
  if (bare.kind === "table") return { ...bare, rows: bare.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...without(c, "src"), paras: runs(c.paras) })) })) };
  return bare;
}
// Text that no longer fits: places of the layout make it smaller, text boxes
// grow.
function fitting(el: FigureEl, root: HTMLElement | null): ElFields {
  const text = root?.querySelector<HTMLElement>(`.os-room [data-el="${CSS.escape(el.id)}"] .os-text`),
    body = text?.parentElement;
  if (!text || !body || el.vert) return {};
  const look = getComputedStyle(body),
    pads = parseFloat(look.paddingTop) + parseFloat(look.paddingBottom);
  if (!el.ph) return el.box && text.offsetHeight + pads > el.h + 1 ? { h: Math.ceil(text.offsetHeight + pads) } : {};
  const was = el.scale ?? 1;
  let scale = 1;
  for (; scale > 0.25; scale = +(scale - 0.1).toFixed(1)) {
    text.style.setProperty("--os-fit", String(scale));
    if (text.offsetHeight + pads <= el.h + 2) break;
  }
  text.style.setProperty("--os-fit", String(was));
  return scale === was ? {} : { scale: scale === 1 ? null : scale };
}
export type { Deck };
