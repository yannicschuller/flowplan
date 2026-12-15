import { test, expect, type Browser, type BrowserContextOptions, type Locator, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { FEATURE_BLOCKS } from "../../modules/feature-modules/feature-blocks";
import { MEDIA_PENDING, featureMedia } from "../../modules/feature-modules/feature-media";
import { animationsDone } from "./frame-signals";

// #837: the pictures on the cards of Settings → Funktionen
// (modules/feature-modules/ui/feature-cards.tsx, FeatureMediaSlot; files from
// `pnpm run feature-media` in public/features/). The cards are a compact
// list: a row shows its picture only once opened (the arrow or a click on
// the row) – nothing of it loads before.
//
// Test plan
//   0. Closed rows: no picture, no request for one; opening a row draws
//      its still, the arrow says so (aria-expanded), closing removes it.
//   1. Stills: every opened card with pictures shows its still – German light
//      for a German account, loaded from this server (CSP img-src 'self',
//      no violation), alt text = the block's sentence; no video element and
//      no request for a loop before anyone asks for one. A block whose
//      pictures are still pending (MEDIA_PENDING, if any) shows its
//      icon instead, no picture.
//   2. Hover plays (desktop): the loop of that block starts – muted,
//      looped, inline, no audio, time advancing – and lies over the still;
//      leaving the card pauses it. Focus (keyboard: the card's switch)
//      plays as well, and a card scrolled off screen pauses although it
//      keeps the focus.
//   3. Tap plays (touch): a tap on the picture starts the loop, the next
//      tap stops it; hover alone never starts it on touch.
//   4. Reduced motion – the system's setting, the person's "Animationen:
//      Aus" – and Save-Data: the still only; hover makes no video and loads
//      no loop.
//   5. Dark mode: the -dark still and loop.
//   6. Languages: English shows the English pictures; French (no pictures
//      of its own) the English ones with the French sentence as alt text.
// Each test signs in an account of its own. Screenshots for review with
// FEATURE837_SHOTS (a folder).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;
// Every block has a card; the ones with pictures show a still.
const BLOCKS = FEATURE_BLOCKS.length;
const STILLS = FEATURE_BLOCKS.filter((b) => featureMedia(b.id)).length;

function account() {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID();
  const token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified) VALUES(?,?,?,?,?,1)").run(uid, `media:${uid}`, "Mia Bild", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  db.close();
  return token;
}

type Opened = { page: Page; cards: Locator; loops: string[]; csp: string; violations: string[]; close: () => Promise<void> };
async function openCards(browser: Browser, { language = "de", ...options }: BrowserContextOptions & { language?: string } = {}): Promise<Opened> {
  const accept = { de: "de-DE,de;q=0.9", en: "en-US,en;q=0.9", fr: "fr-FR,fr;q=0.9" }[language]!;
  const context = await browser.newContext({
    locale: accept.split(",")[0],
    extraHTTPHeaders: { "Accept-Language": accept },
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
    viewport: { width: 1280, height: 900 },
    ...options,
  });
  await context.addCookies([
    { name: "flowplan_session", value: account(), url: origin, httpOnly: true, sameSite: "Lax" },
    ...(language === "de" ? [] : [{ name: "flowplan-lang", value: language, url: origin, sameSite: "Lax" as const }]),
  ]);
  const page = await context.newPage();
  const loops: string[] = [];
  const violations: string[] = [];
  page.on("request", (r) => r.url().includes("/features/") && r.url().endsWith(".webm") && loops.push(new URL(r.url()).pathname));
  page.on("console", (m) => /Content.Security.Policy|Refused to load/i.test(m.text()) && violations.push(m.text()));
  let csp = "";
  page.on("response", (r) => {
    if (new URL(r.url()).pathname === "/" && r.request().resourceType() === "document") csp = r.headers()["content-security-policy"] ?? "";
  });
  await page.goto(`${origin}/`);
  await page.locator(".sidebar").first().waitFor({ state: "attached", timeout: LOAD });
  await page.goto("about:blank");
  await page.goto(`${origin}/#settings/features`);
  const cards = page.locator("#modules");
  await expect(cards.locator(".feature-card")).toHaveCount(BLOCKS, { timeout: LOAD });
  await openRows(cards);
  return { page, cards, loops, csp, violations, close: () => context.close() };
}
// Opens every row with a picture – by a click event alone, so no hover or
// focus starts a loop.
async function openRows(cards: Locator) {
  await cards.locator(".feature-card-more").evaluateAll((buttons: HTMLButtonElement[]) => buttons.forEach((b) => b.click()));
  await expect(cards.locator('.feature-card-more[aria-expanded="true"]')).toHaveCount(STILLS);
}
const card = (cards: Locator, id: string) => cards.locator(`.feature-card[data-block="${id}"]`);
// The video's state as the page sees it.
const videoState = (c: Locator) =>
  c.locator("video").evaluate((v: HTMLVideoElement) => ({
    src: new URL(v.currentSrc || v.src).pathname,
    paused: v.paused,
    muted: v.muted,
    loop: v.loop,
    inline: v.playsInline,
    autoplay: v.autoplay,
    time: v.currentTime,
    audio: (v as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount ?? 0,
  }));
async function shot(page: Page, name: string) {
  const dir = process.env.FEATURE837_SHOTS;
  if (dir) await page.screenshot({ path: join(dir, `${name}.png`) });
}

test.describe("feature media on the cards", () => {
  test.skip(() => !process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "One run; the touch test makes its own context."));
  test.setTimeout(120_000);

  test("closed rows draw no picture; opening one draws and loads its still", async ({ browser }) => {
    const context = await browser.newContext({
      locale: "de-DE",
      extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" },
      storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
      viewport: { width: 1280, height: 900 },
    });
    await context.addCookies([{ name: "flowplan_session", value: account(), url: origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    const stills: string[] = [];
    page.on("request", (r) => r.url().includes("/features/") && stills.push(new URL(r.url()).pathname));
    try {
      await page.goto(`${origin}/#settings/features`);
      const cards = page.locator("#modules");
      await expect(cards.locator(".feature-card")).toHaveCount(BLOCKS, { timeout: LOAD });
      await expect(cards.locator("img, video")).toHaveCount(0);
      // Without pictures (still pending) a row has nothing to open.
      for (const id of MEDIA_PENDING) await expect(card(cards, id).locator(".feature-card-more")).toHaveCount(0);
      await expect(cards.locator(".feature-card-more")).toHaveCount(STILLS);
      const flashcards = card(cards, "flashcards");
      const more = flashcards.getByRole("button", { name: "Vorschau von „Lernkarten“ zeigen" });
      await expect(more).toHaveAttribute("aria-expanded", "false");
      expect(stills).toEqual([]);
      // A click on the row's text opens it, as the arrow does.
      await flashcards.locator(".feature-card-body strong").click();
      await expect(flashcards.getByRole("button", { name: "Vorschau von „Lernkarten“ ausblenden" })).toHaveAttribute("aria-expanded", "true");
      const img = flashcards.locator(".feature-card-preview img");
      await expect(img).toHaveAttribute("src", "/features/de/flashcards.webp");
      await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(1280);
      // The switch does not open or close the row.
      await flashcards.getByRole("switch").click();
      await expect(img).toHaveCount(1);
      await flashcards.getByRole("switch").click();
      await flashcards.getByRole("button", { name: "Vorschau von „Lernkarten“ ausblenden" }).click();
      await expect(flashcards.locator("img")).toHaveCount(0);
      await expect(cards.locator(".feature-card-preview")).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("stills on every card, same origin, alt text from the sentence, no loop loaded", async ({ browser }) => {
    const o = await openCards(browser);
    try {
      expect(o.csp).toContain("img-src 'self'");
      expect(o.csp).toContain("media-src 'self'");
      const imgs = o.cards.locator(".feature-card-media img");
      await expect(imgs).toHaveCount(STILLS);
      // Pictures still pending: only the row's icon, nothing to open, no picture, no loop.
      for (const id of MEDIA_PENDING) {
        await expect(card(o.cards, id).locator(".feature-card-icon")).toHaveCount(1);
        await expect(card(o.cards, id).locator(".feature-card-more")).toHaveCount(0);
        await expect(card(o.cards, id).locator(".feature-card-media img")).toHaveCount(0);
      }
      const facts = await imgs.evaluateAll((list: HTMLImageElement[]) =>
        list.map((img) => {
          img.loading = "eager";
          return { src: new URL(img.src).pathname, alt: img.alt, block: img.closest(".feature-card")!.getAttribute("data-block") };
        }),
      );
      for (const f of facts) expect(f.src).toBe(`/features/de/${f.block}.webp`);
      // The sentence of the card is the picture's alt text.
      const flashcards = card(o.cards, "flashcards");
      await expect(flashcards.locator("img")).toHaveAttribute("alt", "Karten mit Wiederholung nach Plan, Lücken im Text und Lernstatistik.");
      await expect(flashcards.locator(".feature-card-body > p").first()).toHaveText("Karten mit Wiederholung nach Plan, Lücken im Text und Lernstatistik.");
      // Every still loads (1280×800) once scrolled to.
      for (const id of ["documents", "flashcards", "ai"]) {
        const img = card(o.cards, id).locator("img");
        await img.scrollIntoViewIfNeeded();
        await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(1280);
      }
      await expect(o.cards.locator("video")).toHaveCount(0);
      expect(o.loops).toEqual([]);
      expect(o.violations).toEqual([]);
      await card(o.cards, "documents").scrollIntoViewIfNeeded();
      await shot(o.page, "cards-de-light");
    } finally {
      await o.close();
    }
  });

  test("hover plays the loop muted and looped, leaving pauses; focus plays, off screen pauses", async ({ browser }) => {
    const o = await openCards(browser);
    try {
      const flashcards = card(o.cards, "flashcards");
      await flashcards.scrollIntoViewIfNeeded();
      await flashcards.locator(".feature-card-media").hover();
      await expect(flashcards.locator("video")).toHaveCount(1);
      await expect(flashcards.locator(".feature-card-media")).toHaveClass(/\bplaying\b/);
      const first = await videoState(flashcards);
      expect(first).toMatchObject({ src: "/features/de/flashcards.webm", paused: false, muted: true, loop: true, inline: true, autoplay: false });
      // Time runs, no sound comes.
      await expect.poll(async () => (await videoState(flashcards)).time, { timeout: 10_000 }).toBeGreaterThan(first.time + 0.5);
      expect((await videoState(flashcards)).audio).toBe(0);
      await expect(flashcards.locator("video")).toHaveAttribute("aria-hidden", "true");
      await shot(o.page, "hover-flashcards");
      // The mouse leaves: paused, the still shows again.
      await o.page.mouse.move(5, 5);
      await expect.poll(async () => (await videoState(flashcards)).paused).toBe(true);
      await expect(flashcards.locator(".feature-card-media")).not.toHaveClass(/\bplaying\b/);
      expect(o.loops).toEqual(["/features/de/flashcards.webm"]);

      // Focus: the card's switch from the keyboard.
      const whiteboards = card(o.cards, "whiteboards");
      await whiteboards.getByRole("switch").focus();
      await expect(whiteboards.locator("video")).toHaveCount(1);
      await expect.poll(async () => (await videoState(whiteboards)).paused).toBe(false);
      expect((await videoState(whiteboards)).src).toBe("/features/de/whiteboards.webm");
      // Off screen it stops, though the focus stays.
      await o.page.evaluate(() => {
        const el = document.querySelector('.feature-card[data-block="whiteboards"]')!;
        let box: HTMLElement | null = el.parentElement;
        while (box && !(box.scrollHeight > box.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
        (box ?? document.scrollingElement!).scrollTop += 4000;
      });
      await expect(whiteboards.getByRole("switch")).toBeFocused();
      await expect.poll(async () => (await videoState(whiteboards)).paused).toBe(true);
      // Back on screen it plays again.
      await whiteboards.scrollIntoViewIfNeeded();
      await expect.poll(async () => (await videoState(whiteboards)).paused).toBe(false);
      // Focus elsewhere: paused.
      await o.page.locator("body").focus();
      await o.page.evaluate(() => {
        const active: (Element & { blur?(): void }) | null = document.activeElement;
        if (active === null) return;
        if (active.blur === undefined) throw new TypeError("Active element cannot blur");
        return active.blur();
      });
      await expect.poll(async () => (await videoState(whiteboards)).paused).toBe(true);
      expect(o.violations).toEqual([]);
    } finally {
      await o.close();
    }
  });

  test("touch: a tap plays, the next tap stops", async ({ browser }) => {
    const o = await openCards(browser, { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    try {
      const journal = card(o.cards, "journal");
      await journal.scrollIntoViewIfNeeded();
      const media = journal.locator(".feature-card-media");
      await expect(media.locator("img")).toHaveAttribute("src", "/features/de/journal.webp");
      await media.tap();
      await expect(journal.locator("video")).toHaveCount(1);
      await expect.poll(async () => (await videoState(journal)).paused).toBe(false);
      expect(await videoState(journal)).toMatchObject({ muted: true, loop: true, inline: true });
      await shot(o.page, "tap-journal-phone");
      // (A tap moves the focus into the card; that alone must not keep it running.)
      await media.tap();
      await expect(media).toHaveAttribute("data-media", "still");
      await expect.poll(async () => (await videoState(journal)).paused).toBe(true);
      // The switch still switches (a tap on the switch is no tap on the picture).
      await expect(journal.getByRole("switch")).toBeChecked();
    } finally {
      await o.close();
    }
  });

  test("reduced motion, the person's 'Animationen: Aus' and Save-Data: the still only", async ({ browser }) => {
    for (const variant of ["system", "person", "save-data"] as const) {
      const o = await openCards(browser, variant === "system" ? { reducedMotion: "reduce" } : {});
      try {
        if (variant === "person") {
          const r = await o.page.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "profile.motion", motion: "off" } });
          expect(r.ok(), await r.text()).toBe(true);
          await o.page.reload();
          await expect(o.cards.locator(".feature-card")).toHaveCount(BLOCKS, { timeout: LOAD });
          await openRows(o.cards);
          await expect(o.page.locator("html")).toHaveAttribute("data-motion", /off|reduce/);
        }
        if (variant === "save-data") {
          await o.page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true, effectiveType: "4g" }, configurable: true }));
          await o.page.reload();
          await expect(o.cards.locator(".feature-card")).toHaveCount(BLOCKS, { timeout: LOAD });
          await openRows(o.cards);
        }
        const flashcards = card(o.cards, "flashcards");
        await flashcards.scrollIntoViewIfNeeded();
        await flashcards.locator(".feature-card-media").hover();
        await flashcards.getByRole("switch").focus();
        await animationsDone(o.page);
        await expect(flashcards.locator(".feature-card-media img")).toHaveAttribute("src", "/features/de/flashcards.webp");
        await expect(flashcards.locator(".feature-card-media")).toHaveAttribute("data-media", "still");
        await expect(o.cards.locator("video")).toHaveCount(0);
        expect(o.loops, variant).toEqual([]);
      } finally {
        await o.close();
      }
    }
  });

  test("dark mode: the dark still and loop", async ({ browser }) => {
    const o = await openCards(browser, { colorScheme: "dark" });
    try {
      await expect(o.page.locator("html")).toHaveAttribute("data-theme", "dark");
      const imgs = await o.cards.locator(".feature-card-media img").evaluateAll((list: HTMLImageElement[]) => list.map((i) => new URL(i.src).pathname));
      expect(imgs).toHaveLength(STILLS);
      for (const src of imgs) expect(src).toMatch(/^\/features\/de\/[a-z]+-dark\.webp$/);
      const views = card(o.cards, "views");
      await views.scrollIntoViewIfNeeded();
      await views.locator(".feature-card-media").hover();
      await expect.poll(async () => (await videoState(views)).paused).toBe(false);
      expect((await videoState(views)).src).toBe("/features/de/views-dark.webm");
      await shot(o.page, "hover-views-dark");
    } finally {
      await o.close();
    }
  });

  test("languages: English pictures for English, and for French with French alt texts", async ({ browser }) => {
    for (const language of ["en", "fr"]) {
      const o = await openCards(browser, { language });
      try {
        const ai = card(o.cards, "ai");
        await expect(ai.locator("img")).toHaveAttribute("src", "/features/en/ai.webp");
        const alt = await ai.locator("img").getAttribute("alt");
        expect(alt).toBe(await ai.locator(".feature-card-body > p").first().textContent());
        if (language === "en") expect(alt).toBe("Assistant, “Ask AI”, summaries and create with AI – with the administration’s AI features.");
        else expect(alt).not.toMatch(/^Assistant, “Ask AI”|^Assistent, „KI fragen“/);
        if (language === "en") await shot(o.page, "cards-en-light");
      } finally {
        await o.close();
      }
    }
  });
});
