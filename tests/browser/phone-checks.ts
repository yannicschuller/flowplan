import type { Page } from "@playwright/test";

// What a phone's screen must hold, measured in the page (phone-sweep.spec.ts):
//
//   - nothing makes the page, a dialog or a sheet scroll sideways, and no
//     control is cut off at the window's side;
//   - every control on screen is hit at its middle by a finger – not covered
//     by a bar, a floating button or another control;
//   - nothing that floats has controls outside the window that no scrolling
//     brings back;
//   - fields have at least 16 px (iOS zooms into smaller ones), and nothing
//     fixed lies under the notch or the home indicator.
export type PhoneProblem = { kind: "sideways" | "cut off" | "covered" | "outside" | "small field" | "safe area"; what: string; detail: string };

// An iPhone's safe areas, which Chromium does not have.
export const SAFE_AREAS = { portrait: { top: 59, right: 0, bottom: 34, left: 0 }, landscape: { top: 0, right: 59, bottom: 21, left: 59 } };

// Sets the safe areas for the page as it is now (after every setViewportSize).
export async function setSafeAreas(page: Page, kind: keyof typeof SAFE_AREAS) {
  const { top, right, bottom, left } = SAFE_AREAS[kind];
  await page.evaluate(
    (css) => {
      let style = document.getElementById("test-safe-areas");
      if (!style) {
        style = document.createElement("style");
        style.id = "test-safe-areas";
        document.head.appendChild(style);
      }
      style.textContent = css;
    },
    `html:root{--safe-top:${top}px;--safe-right:${right}px;--safe-bottom:${bottom}px;--safe-left:${left}px}`,
  );
}

export async function phoneProblems(page: Page, { safe }: { safe: (typeof SAFE_AREAS)["portrait"] }): Promise<PhoneProblem[]> {
  return page.evaluate(
    async ({ safe }) => {
      const CONTROLS = 'button, a[href], input, select, textarea, summary, [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role^="menuitem"], [role="option"]';
      const W = document.documentElement.clientWidth;
      const H = innerHeight;
      const out: { kind: any; what: string; detail: string }[] = [];
      const said = new Set<string>();
      const cls = (el: Element) => {
        const c = typeof el.className === "string" ? el.className : (el.getAttribute("class") ?? "");
        return `${el.tagName.toLowerCase()}${c.trim() ? `.${c.trim().split(/\s+/).slice(0, 3).join(".")}` : ""}`;
      };
      const label = (el: Element) => (el.getAttribute("aria-label") || (el as HTMLElement).innerText || el.getAttribute("placeholder") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 40);
      const name = (el: Element) => {
        const near = el.parentElement?.closest("[class]");
        return `${near ? `${cls(near)} > ` : ""}${cls(el)}`;
      };
      const say = (kind: string, el: Element, detail: string) => {
        const key = `${kind}|${name(el)}`;
        if (said.has(key)) return;
        said.add(key);
        out.push({ kind, what: name(el), detail: `“${label(el)}” ${detail}` });
      };
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const shown = (el: Element) => {
        if (el.closest('[aria-hidden="true"], [inert], [hidden], .sr-only, .visually-hidden')) return false;
        if (typeof (el as any).checkVisibility === "function" && !(el as any).checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.pointerEvents !== "none" && r.width > 1 && r.height > 1 && !/inset\(50%|rect\((0|1)px/.test(s.clipPath + s.clip);
      };
      const scrollsX = (el: Element) => /auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1;
      const scrollerX = (el: Element) => {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (scrollsX(p)) return p;
        return null;
      };

      // What lies on top: dialogs, sheets, menus – else the page.
      const layers = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"], [role="dialog"], [role="menu"], [role="alertdialog"], [data-radix-popper-content-wrapper] > *')].filter((el) => {
        if (!shown(el)) return false;
        const r = el.getBoundingClientRect();
        return r.right > 0 && r.left < W && r.bottom > 0 && r.top < H;
      });
      const drawer = document.querySelector<HTMLElement>(".nav-open .sidebar");
      const top = layers.at(-1) ?? drawer ?? document.body;

      // 1. Sideways scrolling: the page, its main scroller, what is on top.
      if (document.documentElement.scrollWidth > W + 1 || document.body.scrollWidth > W + 1) {
        out.push({ kind: "sideways", what: "page", detail: `${Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)} of ${W} px` });
      }
      for (const el of document.querySelectorAll<HTMLElement>('.main-scroll, .main, [role="dialog"], [role="menu"], .modal, .sidebar-scroll, .settings-detail, [aria-modal="true"]')) {
        if (!shown(el) || el.scrollWidth <= el.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(el).overflowX)) continue;
        const edge = el.getBoundingClientRect().left + el.clientLeft + el.clientWidth;
        const wide = [...el.querySelectorAll<HTMLElement>("*")].find((c) => shown(c) && c.getBoundingClientRect().right > edge + 1 && scrollerX(c) === el);
        say("sideways", el, `${el.scrollWidth} of ${el.clientWidth} px${wide ? ` by ${name(wide)} “${label(wide)}”` : ""}`);
      }

      const controls = [...top.querySelectorAll<HTMLElement>(CONTROLS)].filter((el) => shown(el) && !(el as HTMLButtonElement).disabled && el.getAttribute("aria-disabled") !== "true" && !el.closest(".wb-item, .react-flow__viewport, .ProseMirror svg, .skip-link"));
      const fixedAround = (el: Element) => {
        for (let p: Element | null = el; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).position === "fixed") return p;
        return null;
      };
      // 2. Under the notch or the home indicator: what is fixed at an edge.
      for (const el of controls) {
        const r = el.getBoundingClientRect();
        if (r.width > W * 0.9 && r.height > H * 0.5) continue;
        const cx = r.left + r.width / 2,
          cy = r.top + r.height / 2;
        if (cx < 0 || cx > W || cy < 0 || cy > H) continue;
        const around = fixedAround(el);
        let scrolls = false;
        for (let p = el.parentElement; p && p !== around?.parentElement && p !== document.body; p = p.parentElement) if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY)) scrolls = true;
        if (scrolls) continue;
        if (cy < safe.top || cy > H - safe.bottom || cx < safe.left || cx > W - safe.right) say("safe area", el, `at ${Math.round(cx)},${Math.round(cy)}`);
      }

      // 3. Controls cut off, covered or out of reach.
      let looked = 0;
      for (const el of controls) {
        if (++looked > 260) break;
        const file = el instanceof HTMLInputElement && (el.type === "file" || el.type === "checkbox" || el.type === "radio") && el.closest("label");
        const target = file || el;
        target.scrollIntoView({ block: "center", inline: "nearest" });
        await frame();
        const r = target.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        const cx = r.left + r.width / 2,
          cy = r.top + r.height / 2;
        if (cy < 0 || cy > H || cx < 0 || cx > W) {
          say("outside", el, `at ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}`);
          continue;
        }
        if ((r.right > W + 2 || r.left < -2) && r.width <= W && !scrollerX(el)) say("cut off", el, `from ${Math.round(r.left)} to ${Math.round(r.right)}`);
        let hit = document.elementFromPoint(cx, cy);
        // Not a cover: a bar still on its way (it hides while scrolling), and
        // a frozen column the control scrolls out from under.
        if (hit && !target.contains(hit) && !hit.contains(target)) {
          await Promise.race([Promise.allSettled(document.getAnimations().map((a) => (a.effect?.getComputedTiming().endTime === Infinity ? null : a.finished))), new Promise((r) => setTimeout(r, 600))]);
          const scroller = scrollerX(target);
          let frozen: Element | null = scroller?.contains(hit) ? hit : null;
          while (frozen && frozen !== scroller && getComputedStyle(frozen).position !== "sticky") frozen = frozen.parentElement;
          if (scroller && frozen && frozen !== scroller) {
            scroller.scrollLeft -= frozen.getBoundingClientRect().right - target.getBoundingClientRect().left;
            await frame();
          }
          const now = target.getBoundingClientRect();
          hit = document.elementFromPoint(now.left + now.width / 2, now.top + now.height / 2);
        }
        const labels = [...((el as HTMLInputElement).labels ?? [])];
        if (!hit || hit === target || target.contains(hit) || hit.contains(target) || labels.some((l) => l.contains(hit))) continue;
        // A link in several lines: its middle may be the line's end.
        const boxes = [...target.getClientRects()];
        if (boxes.length > 1 && boxes.some((b) => target.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)))) continue;
        // A row's main button that spans the row's lines, with the row's other
        // controls on the free part of the last one ("Meine Aufgaben"): what it
        // shows itself is hit.
        const parts = [...target.children].map((c) => c.getBoundingClientRect()).filter((b) => b.width > 1 && b.height > 1);
        if (parts.length && target.parentElement?.contains(hit) && parts.every((b) => target.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)))) continue;
        say("covered", el, `at ${Math.round(cx)},${Math.round(cy)} by ${name(hit)} “${label(hit)}”`);
      }

      // 4. Fields iOS zooms into.
      for (const el of top.querySelectorAll<HTMLElement>('input:not([type="checkbox"], [type="radio"], [type="range"], [type="color"], [type="file"], [type="hidden"], [type="button"], [type="submit"]), textarea, select, [contenteditable="true"]')) {
        if (!shown(el) || (el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < 15.99) say("small field", el, `${size} px`);
      }
      return out;
    },
    { safe },
  );
}
