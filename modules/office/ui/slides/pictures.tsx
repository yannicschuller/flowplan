"use client";
// The slides out of sight, one after another as they are presented: as pages
// to print and as pictures. Hidden slides stay out of both.
import { createRoot } from "react-dom/client";
import { LocaleProvider } from "@/modules/i18n/ui/i18n";
import { PAGE_LOCALE, tr } from "@/modules/i18n/locale-tag";
import { printLeaves, usedStyles } from "../print-view";
import type { OfficeExport } from "../types";
import { type Frame, Pictures, SlideView } from "./view";
import { Zip } from "./zip";
import type { Deck } from "./model";

// As wide as a picture gets; PowerPoint's own are 1280 or 1920.
const WIDE = 1920;
const LONGEST_MS = 30_000;

async function drawn<T>({ deck, emu, picture }: Source, use: (slides: { element: HTMLElement; number: number }[]) => Promise<T> | T): Promise<T> {
  const host = document.createElement("div");
  // Laid out, not seen.
  host.className = "pointer-events-none position-fixed top-0 -left-[1250rem]";
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  document.body.append(host);
  const root = createRoot(host);
  let copy: HTMLElement | null = null;
  try {
    // Only hidden ones: then these.
    const open = deck.slides.filter((slide) => !slide.hidden),
      slides = open.length ? open : deck.slides;
    const frame = (number: number): Frame => ({ deck: { w: deck.w, h: deck.h }, pt: 12700 / emu, mode: "view", number });
    const numbers = slides.map((slide) => deck.slides.indexOf(slide) + 1);
    root.render(
      <LocaleProvider locale={PAGE_LOCALE}>
        <Pictures.Provider value={picture}>
          {slides.map((slide, i) => (
            <SlideView key={slide.id} slide={slide} layout={deck.layouts.find((l) => l.id === slide.layout) ?? deck.layouts[0]} frame={frame(numbers[i])} />
          ))}
        </Pictures.Provider>
      </LocaleProvider>,
    );
    await settled(host, slides.length);
    return await use([...(copy = still(host)).children].filter((element) => element instanceof HTMLElement).map((element, i) => ({ element, number: numbers[i] })));
  } finally {
    root.unmount();
    host.remove();
    copy?.remove();
  }
}
// Charts come a moment later, and draw themselves in.
async function settled(host: HTMLElement, slides: number) {
  const end = Date.now() + LONGEST_MS;
  let last = "",
    since = Date.now();
  while (Date.now() < end) {
    await new Promise((done) => setTimeout(done, 100));
    const waiting = host.childElementCount < slides || [...host.querySelectorAll("img")].some((img) => !img.complete) || [...host.querySelectorAll('[data-kind="native"]')].some((el) => !el.childElementCount || (!el.querySelector("svg, canvas") && !el.querySelector(".os-other")));
    const now = waiting ? "" : host.innerHTML + [...host.querySelectorAll("canvas")].map((canvas) => canvas.toDataURL()).join();
    if (!now || now !== last) [last, since] = [now, Date.now()];
    // What never draws anything does not hold up the rest for long.
    else if (Date.now() - since > (host.querySelector('[data-kind="native"]') ? 400 : 100)) break;
  }
  await document.fonts.ready;
}
// A drawing on a canvas is not in the markup: its picture is. In a copy, as
// the slides themselves are React's.
function still(host: HTMLElement): HTMLElement {
  const copy = document.importNode(host, true),
    drawings = [...host.querySelectorAll("canvas")];
  copy.querySelectorAll("canvas").forEach((canvas, i) => {
    const img = document.createElement("img");
    img.src = drawings[i].toDataURL();
    img.className = canvas.className;
    img.style.cssText = canvas.style.cssText;
    canvas.replaceWith(img);
  });
  host.after(copy);
  return copy;
}
const faces = ({ fonts }: Source) =>
  fonts.map((font) => `@font-face { font-family: "${font.family.replace(/["\\]/g, "")}"; src: url("${font.src}"); font-weight: ${font.weight ?? 400}; font-style: ${font.italic ? "italic" : "normal"}; }`).join("\n");

export function printSlides(source: Source, name: string): Promise<string> {
  // An inch of the slide is one on paper.
  const { deck, emu } = source,
    scale = emu / 9525,
    size = { width: Math.round(deck.w * scale), height: Math.round(deck.h * scale) };
  return drawn(source, (slides) =>
    printLeaves(
      name,
      slides.map(({ element }) => ({ element, ...size, scale })),
      faces(source),
    ),
  );
}

export function slidePictures(source: Source): Promise<OfficeExport> {
  const { deck } = source,
    width = WIDE,
    height = Math.round((WIDE * deck.h) / deck.w);
  return drawn(source, async (slides) => {
    const css = await inside(`${faces(source)}\n${usedStyles(slides.map(({ element }) => element))}`);
    const zip = new Zip(),
      digits = String(deck.slides.length).length;
    for (const { element, number } of slides) {
      const picture = await pictureOf(element, css, width, height, width / deck.w);
      if (slides.length === 1) return { file: picture, extension: "png" };
      zip.set(`${tr("Folie", "Slide")} ${String(number).padStart(digits, "0")}.png`, new Uint8Array(await picture.arrayBuffer()));
    }
    return { file: new Blob([await zip.write()], { type: "application/zip" }), extension: "zip" };
  });
}
// The browser draws the slide's markup as a picture of its own: nothing of the
// page reaches into it, so styles and fonts go along.
async function pictureOf(slide: HTMLElement, css: string, width: number, height: number, scale: number): Promise<Blob> {
  const markup = new XMLSerializer().serializeToString(slide),
    style = css.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width / scale} ${height / scale}"><foreignObject x="0" y="0" width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" class="print-leaf"><style>${style}</style>${markup}</div></foreignObject></svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext("2d")!;
  pen.drawImage(image, 0, 0, width, height);
  // Safari has the pictures and fonts inside only at a second look.
  if (/<img|url\(/.test(svg)) {
    await new Promise((done) => setTimeout(done, 100));
    pen.drawImage(image, 0, 0, width, height);
  }
  return await new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("png"))), "image/png"));
}
// Files the styles name, as part of them.
async function inside(css: string): Promise<string> {
  const found = new Map<string, string>();
  for (const [, url] of css.matchAll(/url\("(https?:[^"]+)"\)/g)) {
    if (found.has(url)) continue;
    const file = await fetch(url)
      .then((r) => (r.ok ? r.blob() : null))
      .catch((error) => {
        // The picture is made without it.
        console.error("A file of the slides' styles could not be loaded", error);
        return null;
      });
    found.set(url, file ? await dataUrl(file) : "");
  }
  return css.replace(/url\("(https?:[^"]+)"\)/g, (all, url: string) => (found.get(url) ? `url("${found.get(url)}")` : all));
}
function dataUrl(file: Blob): Promise<string> {
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => {
      const { result } = reader;
      if (result === null || result instanceof ArrayBuffer) fail(new Error("data url"));
      else done(result);
    };
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(file);
  });
}

// The deck of this moment, and what its pictures are shown from.
export type Source = { deck: Deck; emu: number; fonts: { family: string; src: string; weight?: number; italic?: boolean }[]; picture: (key: string) => string | undefined };
