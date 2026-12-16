import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// #653 follow-up: with a saved page template chosen in the "New page"
// dialog, its page properties appear under "Eigenschaftswerte", each with
// the input of its type and the template's value in it. What is typed there
// becomes the new page's value – and what the template's {{Name}}
// placeholders turn into; what is left alone keeps the template's value.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const created: string[] = [];
  const property = async (name: string, type: string, options?: string[]) => {
    const { id } = createdResult(await command({ action: "property.save", workspaceId: boot.workspace.id, name, type, ...(!!options && { options }) }));
    created.push(id);
    return id;
  };
  const cleanup = async () => {
    for (const propertyId of created) await command({ action: "property.delete", workspaceId: boot.workspace.id, propertyId });
  };
  return { boot, command, property, cleanup };
}

async function templateWith(page: Page, s: Awaited<ReturnType<typeof setup>>, name: string, html: string, values: Record<string, string | number>) {
  const { htmlState } = await import("../../modules/document-model/document-server");
  const source = createdResult(await s.command({ action: "page.create", workspaceId: s.boot.workspace.id, spaceId: s.boot.spaces[0].id, title: name })).id;
  const generation = (await (await page.request.get(`/api/pages/${source}`)).json()).generation;
  await s.command({ action: "document.sync", pageId: source, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  await s.command({ action: "page.properties", pageId: source, values });
  return createdResult(await s.command({ action: "template.save", pageId: source, name })).id;
}

test("a template's properties are filled in the New page dialog and fill its placeholders", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const s = await setup(page);
  const stamp = Date.now();
  const v1 = `Variable1 ${stamp}`,
    v2 = `Variable2 ${stamp}`,
    v3 = `Variable3 ${stamp}`;
  try {
    const p1 = await s.property(v1, "text");
    const p2 = await s.property(v2, "number");
    const p3 = await s.property(v3, "select", ["Rot", "Grün"]);
    const name = `Kickoff ${stamp}`;
    const templateId = await templateWith(page, s, name, `<p>Eins={{${v1}}} Zwei={{${v2}}} Drei={{${v3}}}</p>`, { [v1]: "alt", [v2]: 1, [v3]: "Rot" });

    // Chosen from outside (the public gallery's "Use"): the dialog opens
    // with the template and its three properties, in their order, with
    // the template's values.
    await page.goto(`/?useTemplate=${templateId}#home`);
    const dialog = page.getByRole("dialog", { name: "Neue Seite" });
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    let values = dialog.getByRole("region", { name: "Eigenschaftswerte" });
    await expect(values).toBeVisible();
    await expect(values.locator(".np-prop-name")).toHaveText([v1, v2, v3]);
    await expect(values.getByLabel(v1, { exact: true })).toHaveValue("alt");
    await expect(values.getByLabel(v2, { exact: true })).toHaveValue("1");
    await expect(values.getByLabel(v3, { exact: true })).toHaveValue("Rot");

    // "Tap to choose another one": the gallery, the same template again –
    // the section is back.
    await dialog.getByRole("radio", { name: "Vorlage gewählt" }).click();
    const gallery = page.getByRole("dialog", { name: "Vorlagen" });
    await expect(gallery).toBeVisible();
    await gallery.getByRole("button", { name: "Eigene Vorlagen", exact: true }).click();
    await gallery.locator(".saved-template-row", { hasText: name }).getByRole("button", { name: "Verwenden" }).click();
    await expect(dialog).toBeVisible();
    values = dialog.getByRole("region", { name: "Eigenschaftswerte" });
    await expect(values.locator(".np-prop-name")).toHaveText([v1, v2, v3]);

    if (info.project.name === "mobile") {
      // The phone layout: every row and field a finger can hit, nothing
      // wider than the sheet.
      for (const box of await values.locator(".np-prop").evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().height))) expect(Math.round(box * 2) / 2).toBeGreaterThanOrEqual(44); // a sub-pixel short while the sheet still eases in
      for (const field of [values.getByLabel(v1, { exact: true }), values.getByLabel(v2, { exact: true })])
        expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      const sheet = (await dialog.boundingBox())!;
      expect(sheet.x).toBeGreaterThanOrEqual(-1);
      expect(sheet.x + sheet.width).toBeLessThanOrEqual(391);
    }

    // Two of three filled in, the third left alone.
    await values.getByLabel(v1, { exact: true }).fill("Globex");
    await values.getByLabel(v2, { exact: true }).fill("42");
    await dialog.getByLabel("Name", { exact: true }).fill(`Neu ${stamp}`);
    await dialog.getByRole("button", { name: "Seite erstellen" }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/page=[0-9a-f-]{36}/, { timeout: 30_000 });
    const pageId = new URL(page.url()).hash.match(/page=([0-9a-f-]{36})/)![1];
    // The dev server can drop a connection while it compiles: asked again.
    let data: any;
    await expect(async () => {
      data = await (await page.request.get(`/api/pages/${pageId}`)).json();
    }).toPass({ timeout: 30_000 });
    expect(data.page.title).toBe(`Neu ${stamp}`);
    expect(data.properties.values[p1]).toBe("Globex");
    expect(data.properties.values[p2]).toBe(42);
    expect(data.properties.values[p3]).toBe("Rot");
    expect(data.html).toContain("Eins=Globex Zwei=42 Drei=Rot");
    await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toContainText("Eins=Globex Zwei=42 Drei=Rot");
    expect(errors).toEqual([]);
  } finally {
    await s.cleanup();
  }
});

test("many properties scroll inside the section; a template without properties shows none", async ({ page }) => {
  const s = await setup(page);
  const stamp = Date.now();
  try {
    const names = Array.from({ length: 12 }, (_, i) => `Feld ${String(i + 1).padStart(2, "0")} ${stamp}`);
    // One date among them: its buttons below the field make its row taller.
    for (const [i, n] of names.entries()) await s.property(n, i === 2 ? "date" : "text");
    const many = await templateWith(page, s, `Viele ${stamp}`, "<p>Viele</p>", Object.fromEntries(names.map((n, i) => [n, i === 2 ? "2026-12-01" : "x"])));
    const none = createdResult(await s.command({ action: "template.save", pageId: (await s.command({ action: "page.create", workspaceId: s.boot.workspace.id, spaceId: s.boot.spaces[0].id, title: `Leer ${stamp}` })).id, name: `Leer ${stamp}` })).id;

    await page.goto(`/?useTemplate=${many}#home`);
    const dialog = page.getByRole("dialog", { name: "Neue Seite" });
    const list = dialog.locator(".np-props-list");
    await expect(list.locator(".np-prop")).toHaveCount(12, { timeout: 30_000 });
    // On a phone the name field has the focus and the keyboard counts as
    // open: then the whole sheet scrolls (the field typed in stays above
    // the keyboard). With the keyboard closed, the section scrolls.
    if (await page.evaluate(() => document.documentElement.classList.contains("keyboard-docked")))
      expect(await dialog.evaluate((el) => el.scrollHeight > el.clientHeight + 10)).toBe(true);
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    await expect(page.locator("html.keyboard-docked")).toHaveCount(0);
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight + 10)).toBe(true);
    // The rows keep their height: the list scrolls, nothing overlaps.
    const overlaps = await list.locator(".np-prop").evaluateAll((rows) =>
      rows.flatMap((row, i) => {
        const before = rows[i - 1]?.getBoundingClientRect();
        const box = row.getBoundingClientRect();
        const content = Math.max(...[...row.querySelectorAll("*")].map((el) => el.getBoundingClientRect().bottom));
        return (before && box.top < before.bottom - 0.5) || content > box.bottom + 0.5 ? [row.textContent] : [];
      }),
    );
    expect(overlaps).toEqual([]);
    // The buttons stay reachable.
    await expect(dialog.getByRole("button", { name: "Seite erstellen" })).toBeInViewport();
    // The last field can be reached and typed in.
    const last = list.getByLabel(names[11], { exact: true });
    await last.scrollIntoViewIfNeeded();
    await last.fill("zuletzt");
    await expect(last).toHaveValue("zuletzt");

    await page.goto(`/?useTemplate=${none}#home`);
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await expect(dialog.locator(".np-desc")).toContainText(`Leer ${stamp}`);
    await expect(dialog.getByRole("region", { name: "Eigenschaftswerte" })).toHaveCount(0);
  } finally {
    await s.cleanup();
  }
});
