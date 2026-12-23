// Presenting (docs/specs/displays.md §7): one slide as large as it fits, the
// pointer and the zoom that arrive as events, and the next slide ahead.
import { failureOf, report, request, type Failure } from "./api";
import { blocks, sizeImages } from "./blocks";
import { h } from "./dom";
import { live, picture } from "./media";
import type { Present, Slide, View } from "./model";

export type Move = { id: string; index: number; pointer?: { x: number; y: number }; zoom?: { x: number; y: number; scale: number } };

export class Slides {
  private id = "";
  private slides = new Map<number, { slide: Slide; tag: string | null }>();
  private loading = new Set<number>();
  private area: HTMLElement | null = null;
  private zoomed: HTMLElement | null = null;
  private dot: HTMLElement | null = null;
  move: Move | null = null;
  constructor(
    // A slide arrived or changed; `failed`: why one did not.
    private changed: () => void,
    private failed: (failure: Failure) => void,
  ) {}
  forget() {
    this.id = "";
    this.slides.clear();
    this.move = this.area = this.zoomed = this.dot = null;
  }
  // Asks for the slide and the one after it, once per step.
  want(present: Present) {
    if (present.id !== this.id) {
      this.forget();
      this.id = present.id;
    }
    for (const index of Array.from(this.slides.keys())) if (Math.abs(index - present.index) > 2) this.slides.delete(index);
    this.load(present, present.index)
      .then(() => (present.index + 1 < present.count ? this.load(present, present.index + 1) : undefined))
      .catch(report);
  }
  private async load(present: Present, index: number) {
    if (this.loading.has(index)) return;
    this.loading.add(index);
    const known = this.slides.get(index);
    try {
      const answer = await request("GET", `present/${encodeURIComponent(present.id)}/slides/${index}`, { etag: known ? known.tag : null });
      if (this.id !== present.id || answer.status === 304) return;
      this.slides.set(index, { slide: answer.data, tag: answer.etag });
      // Its picture is there when the step comes.
      if (answer.data.type === "picture") live(() => picture(answer.data.imageUrl, window.innerWidth));
      this.changed();
    } catch (error) {
      if (this.id === present.id) this.failed(failureOf(error));
    } finally {
      this.loading.delete(index);
    }
  }
  key(present: Present) {
    const known = this.slides.get(present.index);
    return known ? `present ${present.id} ${present.index} ${known.tag}` : null;
  }
  view(present: Present): View {
    const slide = this.slides.get(present.index)!.slide;
    const dot = (this.dot = h("div", "pointer"));
    dot.hidden = true;
    if (slide.type === "picture") {
      const image = live(() => picture(slide.imageUrl, window.innerWidth, "fill"));
      const zoomed = (this.zoomed = h("div", "zoomed", image));
      const area = (this.area = h("div", "slide-area", zoomed, dot));
      const el = h("div", "slide", area);
      return {
        el,
        layout: () => {
          // The area is the picture's own: the pointer counts in it.
          const scale = Math.min(el.clientWidth / slide.width, el.clientHeight / slide.height);
          area.style.width = `${Math.floor(slide.width * scale)}px`;
          area.style.height = `${Math.floor(slide.height * scale)}px`;
          this.place();
          return 1;
        },
      };
    }
    const inner = h("div", "blocks", ...live(() => blocks(slide.blocks)));
    const zoomed = (this.zoomed = h("div", "zoomed", inner));
    const area = (this.area = h("div", "slide-area whole", zoomed, dot));
    const el = h("div", "slide text", area);
    return {
      el,
      layout: () => {
        const width = el.clientWidth,
          height = el.clientHeight;
        // Smaller until all of it shows: a slide has no second page.
        for (let scale = 1; scale > 0.25; scale -= 0.08) {
          inner.style.width = `${Math.floor(width / scale)}px`;
          sizeImages(inner, width / scale, (height / scale) * 0.7);
          inner.style.transform = `scale(${scale})`;
          inner.style.marginTop = `${Math.max(0, Math.floor((height - inner.scrollHeight * scale) / 2))}px`;
          if (inner.scrollHeight * scale <= height) break;
        }
        this.place();
        return 1;
      },
    };
  }
  // Pointer and zoom as the last event said; both missing: none.
  place() {
    const { area, zoomed, dot, move } = this;
    if (!area || !zoomed || !dot) return;
    const zoom = move && move.zoom && move.zoom.scale > 1 ? move.zoom : null;
    // The point in the middle, without a gap at the edges.
    const shift = (at: number) => Math.min(0, Math.max(1 - zoom!.scale, 0.5 - at * zoom!.scale)) * 100;
    zoomed.style.transform = zoom ? `translate(${shift(zoom.x)}%, ${shift(zoom.y)}%) scale(${zoom.scale})` : "";
    const pointer = move && move.pointer;
    dot.hidden = !pointer;
    if (pointer) {
      dot.style.left = `${(zoom ? shift(zoom.x) : 0) + pointer.x * (zoom ? zoom.scale : 1) * 100}%`;
      dot.style.top = `${(zoom ? shift(zoom.y) : 0) + pointer.y * (zoom ? zoom.scale : 1) * 100}%`;
    }
  }
}
