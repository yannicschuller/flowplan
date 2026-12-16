import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { FORM_CHOICE, FORM_CHOICE_INPUT, FORM_QUESTION, PRIMARY } from "../../modules/forms/ui/survey-parts";
import { SURVEY_ACCENTS } from "../../modules/forms/ui/survey-accents";
import { RESTORE_DONE_ICON, STORAGE_PARTS } from "../../modules/admin/ui/admin-parts";
import { sampleClasses } from "./colour-samples";
import { animationsDone } from "./frame-signals";

// Rendered colours and fonts after the token sweep (#702 #703 #704 #707
// #709 #713 #714 #715 #724 #736 #739): the samples are added to the running
// app, so they get its real style sheets, and are checked light and dark.

const origin = () => process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function openApp(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin: origin() } });
  await page.request.post("/api/command", { headers: { origin: origin() }, data: { action: "profile.onboarded" } });
  await page.goto("/#home");
  await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  await page.evaluate((c) => {
    const box = document.createElement("div");
    box.id = "token-samples";
    box.innerHTML = `
      <div class="editor-wrapper with-comment-margin"><p><span class="inline-comment-mark inline-comment-active" data-comment-color="yellow" id="s-comment">Markierter Text</span></p></div>
      <button type="button" class="table-handle selected" id="s-handle">⋮</button>
      <div class="document-block-pick-host"><button type="button" class="document-block-pick checked" id="s-pick">✓</button></div>
      <span class="task-status-icon" data-status="done" id="s-task"></span>
      <div class="document-editor"><pre id="s-pre"><code>const a = 1;</code></pre></div>
      <div class="code-block-view"><button type="button" class="code-block-expand" id="s-expand">Alle 40 Zeilen</button></div>
      <div class="comment-rich-body"><a href="#x" id="s-comment-link">Link</a></div>
      <span class="${c.focusDone}" id="s-focus-done">Ziel erreicht</span>
      <div class="focus-progress done"><i id="s-focus-bar"></i></div>
      <svg width="40" height="10"><line class="chart-axis" id="s-axis" x1="0" y1="5" x2="40" y2="5"></line></svg>
      <div><span class="${c.PART0}" id="s-part0"></span><span class="${c.PART8}" id="s-part8"></span></div>
      <button type="button" class="calendar-event" id="s-cal">Termin</button>
      <div class="dialog-actions" id="s-dialog-actions"><button type="button" class="button">Abbrechen</button><button type="button" class="button primary">Speichern</button></div>
      <div class="${c.GREEN}"><button type="button" class="button primary ${c.PRIMARY}" id="s-survey">Weiter</button></div>
      <fieldset class="${c.FORM_QUESTION}"><label class="${c.FORM_CHOICE}" id="s-choice"><input type="radio" name="s" id="s-radio" class="${c.FORM_CHOICE_INPUT}">Ja</label><input type="text" id="s-text" aria-label="Text"></fieldset>
      <div class="notebook-notice is-error" id="s-notice">Nicht gespeichert</div>
      <p class="save-state error" id="s-save-error">Fehler</p>
      <p class="save-state saved" id="s-save-ok">Gespeichert</p>
      <div><svg class="${c.RESTORE_DONE_ICON}" id="s-restore" width="10" height="10"></svg></div>
      <div class="segmented"><label data-active="true" id="seg-label">Liste<input type="radio"></label><button type="button" aria-pressed="true" id="seg-button">Tabelle</button><button type="button" aria-pressed="false" id="seg-off">Aus</button></div>
      <div class="collection-view"><div class="segmented"><button type="button" aria-pressed="true" class="selected" id="seg-collection">Liste</button></div></div>
      <div class="security-filters"><div class="segmented"><button type="button" aria-pressed="true" id="seg-security">Offen</button></div></div>`;
    for (const [property, value] of Object.entries({ position: "fixed", inset: "0 auto auto 0", "z-index": "100000", width: "420px", padding: "16px", background: "var(--bg)", color: "var(--text)" }))
      box.style.setProperty(property, value);
    document.body.append(box);
  }, {
    FORM_CHOICE, FORM_CHOICE_INPUT, FORM_QUESTION, PRIMARY, GREEN: SURVEY_ACCENTS.green,
    PART0: STORAGE_PARTS[0], PART8: STORAGE_PARTS[8], RESTORE_DONE_ICON,
    focusDone: sampleClasses("documents/ui/focus-bar", "focus-done"),
  });
  await expect(page.locator("#token-samples")).toBeAttached();
}

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((value) => {
    localStorage.setItem("flowplan-theme", value);
    document.documentElement.dataset.theme = value;
  }, theme);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(theme === "light" ? "rgb(255, 255, 255)" : "rgb(32, 32, 32)");
  // Past the colour transitions.
  await page.waitForTimeout(400);
}

const styleOf = (page: Page, id: string, property: string, pseudo?: string) =>
  page.evaluate(([i, p, ps]) => getComputedStyle(document.getElementById(i)!, ps || null).getPropertyValue(p), [id, property, pseudo || ""] as const);
const tokenColour = (page: Page, name: string) =>
  page.evaluate((n) => {
    const probe = document.createElement("span");
    probe.style.setProperty("color", `var(${n})`);
    document.getElementById("token-samples")!.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, name);
const parse = (value: string) => {
  const n = value.match(/[\d.]+/g)!.map(Number);
  return { rgb: z.tuple([z.number(), z.number(), z.number()]).parse(n.slice(0, 3)), alpha: n.length > 3 ? n[3] : 1 };
};
// A translucent colour laid over an opaque one.
const over = (top: string, bottom: string) => {
  const t = parse(top),
    b = parse(bottom);
  return `rgb(${t.rgb.map((c, i) => Math.round(c * t.alpha + b.rgb[i] * (1 - t.alpha))).join(", ")})`;
};
const luminance = ([r, g, b]: number[]) => {
  const c = [r, g, b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(parse(a).rgb), luminance(parse(b).rgb)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const pageBg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test("token colours stay readable, light and dark", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Colours: desktop.");
  await openApp(page);
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    const bg = await pageBg(page);
    const on = (fg: string, back: string, min = 4.5, label = "") => expect(contrast(fg, over(back, bg)), `${theme} ${label}`).toBeGreaterThanOrEqual(min);

    // #702: the yellow comment's active passage; light keeps its yellow.
    const commentBg = await styleOf(page, "s-comment", "background-color");
    if (theme === "light") expect(commentBg).toBe("rgba(248, 214, 100, 0.8)");
    on(await styleOf(page, "s-comment", "color"), commentBg, 4.5, "yellow comment");

    // #704: ink on accent fills is --on-accent.
    const onAccent = await tokenColour(page, "--on-accent");
    expect(await styleOf(page, "s-pick", "color"), `${theme} s-pick`).toBe(onAccent);
    // The selected table handle (also the global .selected tint): its
    // symbol readable on its fill.
    for (const id of ["s-handle", "s-pick"]) on(await styleOf(page, id, "color"), await styleOf(page, id, "background-color"), 4.5, id);
    expect(await styleOf(page, "s-task", "background-color", "::after")).toBe(onAccent);
    expect(await styleOf(page, "s-task", "mask-image", "::after")).toContain("data:image/svg+xml");
    on(onAccent, await styleOf(page, "s-task", "background-color"), 4.5, "task tick");

    // #703 #707: the app's fonts – the code block's mono, the expand
    // button's valid font shorthand.
    expect(await styleOf(page, "s-pre", "font-family")).toContain("JetBrains Mono");
    expect(await styleOf(page, "s-expand", "font-family")).toContain("Instrument Sans");
    expect(await styleOf(page, "s-expand", "font-size")).toBe("12px");
    expect(await styleOf(page, "s-expand", "font-weight")).toBe("500");
    expect(await styleOf(page, "s-comment-link", "color")).toBe(await tokenColour(page, "--blue"));

    // #709 #739: the status green and red.
    const ok = await tokenColour(page, "--ok"),
      danger = await tokenColour(page, "--danger");
    expect(ok).toBe(theme === "light" ? "rgb(63, 109, 82)" : "rgb(168, 216, 185)");
    for (const id of ["s-focus-done", "s-save-ok"]) expect(await styleOf(page, id, "color"), `${theme} ${id}`).toBe(ok);
    expect(await styleOf(page, "s-focus-bar", "background-color")).toBe(ok);
    expect(await styleOf(page, "s-restore", "color")).toBe(ok);
    on(ok, bg, 4.5, "--ok");
    expect(await styleOf(page, "s-save-error", "color")).toBe(danger);

    // #713: the axis is --muted again; storage parts from the chart tokens.
    expect(await styleOf(page, "s-axis", "stroke")).toBe(await tokenColour(page, "--muted"));
    expect(await styleOf(page, "s-part0", "background-color")).toBe(await tokenColour(page, "--chart-1"));
    expect(await styleOf(page, "s-part8", "background-color")).toBe(await tokenColour(page, "--muted"));

    // #714: calendar chips readable; the period dialog's footer.
    on(await styleOf(page, "s-cal", "color"), await styleOf(page, "s-cal", "background-color"), 4.5, "calendar chip");
    expect(await styleOf(page, "s-dialog-actions", "display")).toBe("flex");
    // Newer Chromium reports the computed `flex-end` as "flow-end".
    expect(["flex-end", "flow-end"]).toContain(await styleOf(page, "s-dialog-actions", "justify-content"));

    // #724: the notebook's error notice from the danger tokens.
    expect(await styleOf(page, "s-notice", "background-color")).toBe(await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.setProperty("background-color", "var(--danger-soft)");
      document.body.append(probe);
      const value = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return value;
    }));
    on(await styleOf(page, "s-notice", "color"), await styleOf(page, "s-notice", "background-color"), 4.5, "notebook notice");

    // #736: pressed segment buttons look like the active label.
    for (const id of ["seg-button", "seg-collection", "seg-security"])
      for (const property of ["background-color", "color", "box-shadow"])
        expect(await styleOf(page, id, property), `${theme} ${id} ${property}`).toBe(await styleOf(page, "seg-label", property));
    expect(await styleOf(page, "seg-off", "background-color")).toBe("rgba(0, 0, 0, 0)");
  }
});

test("the survey keeps its colour on hover; form radios keep their size (#715)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "With a mouse.");
  await openApp(page);
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await page.mouse.move(0, 0);
    await page.locator("#s-survey").hover();
    await animationsDone(page.locator("#s-survey"));
    const hovered = parse(await styleOf(page, "s-survey", "background-color")).rgb;
    // Green, not the app's accent.
    expect(hovered[1], `${theme} ${hovered.join(",")}`).toBeGreaterThan(hovered[2]);
    expect(hovered[1], `${theme} ${hovered.join(",")}`).toBeGreaterThan(hovered[0]);
    expect(await styleOf(page, "s-survey", "background-color")).not.toBe(await tokenColour(page, "--accent-strong"));
  }
  const radio = await page.locator("#s-radio").boundingBox();
  const choice = await page.locator("#s-choice").boundingBox();
  expect(radio!.width).toBeLessThan(30);
  expect(choice!.width).toBeGreaterThan(200);
  // Text fields still fill the row.
  expect((await page.locator("#s-text").boundingBox())!.width).toBeGreaterThan(200);
});
