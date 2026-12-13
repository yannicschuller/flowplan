import { test, expect, type Locator, type Page } from "@playwright/test";
import { namedBootstrapEntries } from "../helpers/bootstrap-result";

// "Arbeitsbereich erstellen" as a configurator (modules/settings/ui/workspace-wizard.tsx):
//   - a name and Enter create right away, as the small dialog did: one
//     space "Teamspace", the defaults;
//   - the whole way with the Team preset, a block switched off, a space
//     renamed, an invitation link and a colour: the new workspace has
//     exactly that, the link is shown to copy;
//   - the step bar (a list, the current step aria-current), the focus on
//     the step's heading, Escape asking before discarding;
//   - phones: the dialog fills the screen, no preview column.
// Screenshots of every step on request: WSWIZARD_SHOTS=<folder>.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.WSWIZARD_SHOTS || "";

async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
}
async function openWizard(page: Page, phone: boolean) {
  await page.goto("/#home");
  if (phone) await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
  await page.locator("aside.sidebar .workspace-switch").click();
  await page.getByRole("menuitem", { name: "Arbeitsbereich erstellen" }).click();
  const dialog = page.getByRole("dialog", { name: "Arbeitsbereich erstellen" });
  await expect(dialog).toBeVisible();
  return dialog;
}
async function bootOf(page: Page, name: string) {
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const ws = namedBootstrapEntries(boot.workspaces).find((w) => w.name === name);
  expect(ws, `workspace ${name}`).toBeTruthy();
  return { id: ws!.id, boot: await (await page.request.get(`/api/bootstrap?workspace=${ws!.id}`)).json() };
}
const currentStep = (dialog: Locator) => dialog.getByRole("navigation", { name: "Schritte" }).locator('li[aria-current="step"]');
async function shot(page: Page, step: string, device: string, theme: string) {
  if (!shots) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${shots}/after-${step}-${device}-${theme}.png` });
}

test("a name and Enter create the workspace right away, as before", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  await signIn(page);
  const dialog = await openWizard(page, phone);
  const name = `Schnell ${info.project.name} ${Date.now()}`;
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByLabel("Name", { exact: true }).press("Enter");
  await expect(dialog).toBeHidden();
  if (!phone) await expect(page.locator("aside.sidebar .workspace-switch")).toContainText(name);
  const { boot } = await bootOf(page, name);
  expect(boot.workspace.name).toBe(name);
  expect(boot.spaces.map((s: { name: string }) => s.name)).toEqual(["Teamspace"]);
  expect(boot.look?.theme ?? null).toBeNull();
  expect(boot.navigation ?? { library: false, hidden: [] }).toEqual({ library: false, hidden: [] });
});

for (const theme of shots ? (["light", "dark"] as const) : (["light"] as const))
  test(`the whole way: Team, a block off, a space renamed, an invite link and a colour (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name === "mobile", "the full run on desktop; phones below");
    await page.emulateMedia({ colorScheme: theme });
    await signIn(page);
    const dialog = await openWizard(page, false);
    const name = `Team ${theme} ${Date.now()}`;
    // Step 1: the name, then "Weiter einrichten".
    await expect(currentStep(dialog)).toContainText("Name");
    await dialog.getByLabel("Name", { exact: true }).fill(name);
    await shot(page, "1-name", "desktop", theme);
    await dialog.getByRole("button", { name: "Weiter einrichten" }).click();
    // Step 2: the purpose – the heading takes the focus, the step bar follows.
    await expect(dialog.locator("#step-dialog-title")).toBeFocused();
    await expect(currentStep(dialog)).toContainText("Zweck");
    await expect(dialog.getByRole("radio", { name: /^Leer/ })).toBeChecked();
    await dialog.locator('label[data-purpose="team"]').click();
    await expect(dialog.getByRole("radio", { name: /^Team/ })).toBeChecked();
    // The preview shows the team's spaces and the chat.
    const preview = dialog.getByRole("complementary", { name: "Vorschau der Seitenleiste" });
    await expect(preview).toContainText(name);
    await expect(preview).toContainText("Allgemein");
    await expect(preview).toContainText("Chat");
    await shot(page, "2-purpose", "desktop", theme);
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    // Step 3: the blocks as the team preset has them; whiteboards off.
    await expect(currentStep(dialog)).toContainText("Funktionen");
    await expect(dialog.getByRole("switch", { name: "Chat" })).toHaveAttribute("aria-checked", "true");
    await dialog.getByRole("switch", { name: "Whiteboards" }).click();
    await expect(dialog.getByRole("switch", { name: "Whiteboards" })).toHaveAttribute("aria-checked", "false");
    await shot(page, "3-features", "desktop", theme);
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    // Step 4: rename "Projekte", an invitation link for editors.
    await expect(currentStep(dialog)).toContainText("Bereiche & Mitglieder");
    await expect(dialog.getByLabel("Name von Bereich 2")).toHaveValue("Projekte");
    await dialog.getByLabel("Name von Bereich 2").fill("Produkt");
    await dialog.getByRole("checkbox", { name: /Einladungslink erstellen/ }).check();
    await expect(preview).toContainText("Produkt");
    await shot(page, "4-spaces", "desktop", theme);
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    // Step 5: a colour.
    await expect(currentStep(dialog)).toContainText("Aussehen");
    await dialog.getByRole("radio", { name: "#be123c" }).click();
    await shot(page, "5-look", "desktop", theme);
    // The step bar: earlier steps stay reachable.
    await dialog.getByRole("navigation", { name: "Schritte" }).getByRole("button", { name: /Zweck/ }).click();
    await expect(currentStep(dialog)).toContainText("Zweck");
    await dialog.getByRole("navigation", { name: "Schritte" }).getByRole("button", { name: /Aussehen/ }).click();
    await dialog.getByRole("button", { name: "Jetzt erstellen" }).click();
    // The link to copy, then the new workspace.
    const link = dialog.getByLabel("Einladungslink");
    await expect(link).toHaveValue(/[?&]join=/);
    await shot(page, "6-created", "desktop", theme);
    await dialog.getByRole("button", { name: "Fertig" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("aside.sidebar .workspace-switch")).toContainText(name);

    const { id, boot } = await bootOf(page, name);
    expect(boot.spaces.map((s: { name: string }) => s.name).sort()).toEqual(["Allgemein", "Besprechungen", "Produkt"]);
    expect(boot.look?.theme?.accent).toBe("#be123c");
    expect(boot.workspace.icon).toBe("icon:Users:#337ea9");
    const off: string[] = boot.modules.workspaceOff;
    expect(off).toContain("whiteboards");
    expect(off).toContain("flashcards");
    for (const on of ["chat", "calls", "scheduling", "meetings", "comments"]) expect(off).not.toContain(on);
    const settings = await (await page.request.get(`/api/settings?workspace=${id}`)).json();
    expect(settings.inviteLinks.map((l: { role: string }) => l.role)).toEqual(["editor"]);
    expect(settings.invites).toEqual([]);
  });

test("Escape asks before discarding what was set", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "desktop");
  await signIn(page);
  const dialog = await openWizard(page, false);
  // Nothing changed: Escape closes at once.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const again = await openWizard(page, false);
  await again.getByLabel("Name", { exact: true }).fill("Halb fertig");
  await page.keyboard.press("Escape");
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog").filter({ hasText: "verwerfen" })).last();
  await expect(confirm).toContainText("verwerfen");
  await confirm.getByRole("button", { name: "Abbrechen" }).click();
  await expect(again).toBeVisible();
  await expect(again.getByLabel("Name", { exact: true })).toHaveValue("Halb fertig");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Verwerfen" }).click();
  await expect(again).toBeHidden();
});

// One test per colour scheme: each starts with a fresh page (the drawer closed).
for (const theme of shots ? (["light", "dark"] as const) : (["light"] as const))
  test(`phones: the configurator fills the screen, one step at a time (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "phone layout");
    await page.emulateMedia({ colorScheme: theme });
    await signIn(page);
    const dialog = await openWizard(page, true);
    // (Measured once the opening animation, a slight scale, is over.)
    const viewport = page.viewportSize()!;
    await expect.poll(async () => Math.round((await dialog.boundingBox())!.width)).toBe(viewport.width);
    expect(Math.round((await dialog.boundingBox())!.height)).toBeGreaterThanOrEqual(viewport.height - 1);
    await expect(dialog.locator(".wizard-preview")).toBeHidden();
    const name = `Telefon ${theme} ${Date.now()}`;
    await dialog.getByLabel("Name", { exact: true }).fill(name);
    await shot(page, "1-name", "phone", theme);
    await dialog.getByRole("button", { name: "Weiter einrichten" }).click();
    await expect(currentStep(dialog)).toContainText("Zweck");
    await dialog.locator('label[data-purpose="knowledge"]').click();
    await shot(page, "2-purpose", "phone", theme);
    for (const step of ["3-features", "4-spaces", "5-look"]) {
      await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
      await expect(dialog.locator("#step-dialog-title")).toBeFocused();
      await shot(page, step, "phone", theme);
    }
    // Nothing wider than the screen.
    const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await dialog.getByRole("button", { name: "Jetzt erstellen" }).click();
    await expect(dialog).toBeHidden();
    const { boot } = await bootOf(page, name);
    expect(boot.navigation).toEqual({ library: true, hidden: ["tasks", "journal"] });
    expect(boot.spaces.map((s: { name: string }) => s.name).sort()).toEqual(["Anleitungen", "Handbuch", "Richtlinien"]);
  });
