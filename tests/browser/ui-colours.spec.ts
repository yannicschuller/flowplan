import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { FORM_QUESTION, FORM_QUESTION_LEGEND, FORM_REQUIRED } from "../../modules/forms/ui/survey-parts";
import { sampleClasses } from "./colour-samples";

// Colours of the design tokens as the browser renders them (#678, #679,
// #692, #700): destructive buttons and error texts in the danger red with
// enough contrast, the focus ring visible in dark mode, the primary
// button's hover in --accent-strong (and not stuck after a tap), and page
// tags in the same colours as table tags. The samples are added to the
// running app, so they get its real style sheets.

const origin = () => process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function openApp(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin: origin() } });
  await page.request.post("/api/command", { headers: { origin: origin() }, data: { action: "profile.onboarded" } });
  await page.goto("/#home");
  await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  // The samples, after the app's first render (it owns the body's children).
  await page.evaluate((c) => {
    const box = document.createElement("div");
    box.id = "colour-samples";
    box.innerHTML = `
      <button type="button" class="button danger-solid" id="s-danger-solid">Löschen</button>
      <button type="button" class="button danger" id="s-danger">Entfernen</button>
      <button type="button" class="button primary" id="s-primary">Speichern</button>
      <p role="alert" class="${c.lifecycleError}" id="s-error">Fehler</p>
      <p role="alert" class="${c.chipAlert}" id="s-alert">Ungültiger Filter</p>
      <fieldset class="${c.FORM_QUESTION}"><legend class="${c.FORM_QUESTION_LEGEND}">Name <span class="${c.FORM_REQUIRED}" id="s-required">*</span></legend></fieldset>
      <input id="s-input" aria-label="Feld">
      <span class="tag tag-blue" id="t-blue">a</span><span class="page-tag page-tag-blue" id="p-blue">a</span>
      <span class="tag tag-green" id="t-green">a</span><span class="page-tag page-tag-green" id="p-green">a</span>
      <span class="tag tag-red" id="t-red">a</span><span class="page-tag page-tag-red" id="p-red">a</span>
      <span class="tag tag-yellow" id="t-yellow">a</span><span class="page-tag page-tag-yellow" id="p-yellow">a</span>
      <span class="tag tag-gray" id="t-gray">a</span><span class="page-tag" id="p-gray">a</span>`;
    // Above the app, where the pointer and a finger reach it.
    for (const [property, value] of Object.entries({ position: "fixed", inset: "0 auto auto 0", "z-index": "100000", padding: "16px", background: "var(--bg)" }))
      box.style.setProperty(property, value);
    document.body.append(box);
  }, {
    FORM_QUESTION, FORM_QUESTION_LEGEND, FORM_REQUIRED,
    lifecycleError: sampleClasses("workspaces/ui/workspace-lifecycle", "lifecycle-error"),
    chipAlert: sampleClasses("databases/ui/database-toolbar", "chip-panel-alert"),
  });
  await page.waitForTimeout(500);
  await expect(page.locator("#colour-samples")).toBeAttached();
}

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((value) => {
    localStorage.setItem("flowplan-theme", value);
    document.documentElement.dataset.theme = value;
  }, theme);
  // Past the colour transitions of buttons and chips.
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(theme === "light" ? "rgb(255, 255, 255)" : "rgb(32, 32, 32)");
  await page.waitForTimeout(400);
}

// The computed value of a property and of a token, and WCAG contrast.
const styleOf = (page: Page, id: string, property: string) =>
  page.evaluate(([i, p]) => getComputedStyle(document.getElementById(i)!).getPropertyValue(p), [id, property] as const);
const tokenColour = (page: Page, name: string) =>
  page.evaluate((n) => {
    const probe = document.createElement("span");
    probe.className = "colour-probe";
    probe.style.setProperty("color", `var(${n})`);
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, name);
const rgb = (value: string) => z.tuple([z.number(), z.number(), z.number()]).parse(value.match(/[\d.]+/g)!.slice(0, 3).map(Number));
const luminance = ([r, g, b]: number[]) => {
  const c = [r, g, b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(rgb(a)), luminance(rgb(b))].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

test("danger buttons and error texts are red and readable, light and dark (#678)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Colours: desktop.");
  await openApp(page);
  const expected = {
    light: { danger: "rgb(180, 35, 24)", solid: "rgb(180, 35, 24)" },
    dark: { danger: "rgb(255, 143, 150)", solid: "rgb(198, 47, 51)" },
  };
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    const page_bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    // The filled button: the danger red, white text at 4.5:1 and more.
    const solidBg = await styleOf(page, "s-danger-solid", "background-color");
    const solidFg = await styleOf(page, "s-danger-solid", "color");
    expect(solidBg, theme).toBe(expected[theme].solid);
    expect(solidFg, theme).toBe("rgb(255, 255, 255)");
    expect(contrast(solidFg, solidBg), theme).toBeGreaterThanOrEqual(4.5);
    // Red text: the outlined danger button, error texts, the required star.
    for (const id of ["s-danger", "s-error", "s-alert", "s-required"]) {
      const colour = await styleOf(page, id, "color");
      expect(colour, `${theme} ${id}`).toBe(expected[theme].danger);
      expect(contrast(colour, page_bg), `${theme} ${id}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test("the focus ring shows in dark mode (#679)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Colours: desktop.");
  await openApp(page);
  await setTheme(page, "dark");
  await page.locator("#s-input").focus();
  // The dark accent at 20 %, not the light accent at 10 % (after the transition).
  await expect.poll(() => styleOf(page, "s-input", "box-shadow")).toBe("rgba(98, 174, 240, 0.2) 0px 0px 0px 3px");
  // Laid over the page, the ring differs clearly from it.
  const ring = await page.evaluate(() => {
    const [r, g, b] = [98, 174, 240];
    const bg = getComputedStyle(document.body).backgroundColor.match(/\d+/g)!.map(Number);
    return `rgb(${[r, g, b].map((c, i) => Math.round(c * 0.2 + bg[i] * 0.8)).join(", ")})`;
  });
  const pageBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(contrast(ring, pageBg)).toBeGreaterThan(1.3);
});

test("the primary button's hover is --accent-strong, light and dark (#692)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "With a mouse.");
  await openApp(page);
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await page.mouse.move(0, 0);
    await page.locator("#s-primary").hover();
    await expect.poll(() => styleOf(page, "s-primary", "background-color"), { message: theme }).toBe(await tokenColour(page, "--accent-strong"));
  }
});

test("a tapped primary button does not keep the hover colour (#692)", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "On a touch screen.");
  await openApp(page);
  expect(await page.evaluate(() => matchMedia("(hover: hover)").matches)).toBe(false);
  await page.locator("#s-primary").tap();
  expect(await styleOf(page, "s-primary", "background-color")).toBe(await tokenColour(page, "--blue"));
});

test("page tags and table tags of one colour look the same, light and dark (#700)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Colours: desktop.");
  await openApp(page);
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    for (const colour of ["blue", "green", "red", "yellow", "gray"]) {
      for (const property of ["background-color", "color", "filter"])
        expect(await styleOf(page, `p-${colour}`, property), `${theme} ${colour} ${property}`).toBe(await styleOf(page, `t-${colour}`, property));
    }
  }
});
