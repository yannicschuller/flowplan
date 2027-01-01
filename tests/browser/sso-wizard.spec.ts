import { test, expect, type Page } from "@playwright/test";
import { adminContext, devices, origin, shot, shots } from "./setup-wizards";

// "SSO / Verzeichnis einrichten" (components/sso-wizard.tsx):
//   - OIDC with the Keycloak preset: the callback address to copy, the
//     issuer made from server and realm, the secret typed as a password and
//     never sent anywhere or shown (the environment lines mask it), the
//     test step's state, a group mapping saved through
//     admin.ssoMapping.add, the warning before password sign-in goes off;
//   - SCIM: a token created (shown once), the provider's first request
//     seen in the test step;
//   - phones: full screen, nothing overflows sideways.
// Screenshots (SETUP_WIZARD_SHOTS=<folder>): the card before, the steps
// after, desktop and phone, light and dark.
const SECRET = "geheim-Client-Secret-42";

async function oidcWay(page: Page, prefix: string, save: boolean) {
  const sent: string[] = [];
  page.on("request", (r) => sent.push(`${r.url()} ${r.postData() ?? ""}`));
  await page.goto("/#settings/instance/signin");
  const open = page.getByRole("button", { name: "SSO / Verzeichnis einrichten …" });
  await expect(open).toBeVisible();
  await open.scrollIntoViewIfNeeded();
  await shot(page, `before-sso-${prefix}`);
  await open.click();
  const dialog = page.getByRole("dialog", { name: "SSO / Verzeichnis einrichten" });
  await expect(dialog).toBeVisible();
  const next = () => dialog.getByRole("button", { name: "Weiter", exact: true }).click();
  // 1 Art: OIDC with Keycloak.
  await expect(dialog.getByRole("radio", { name: /Single Sign-on \(OIDC\)/ })).toBeChecked();
  await expect(dialog.getByRole("radio", { name: "Keycloak", exact: true })).toBeChecked();
  await shot(page, `after-sso-1-kind-${prefix}`);
  await next();
  // 2 Adresse: the callback.
  await expect(dialog.locator(".setup-copy").filter({ hasText: "Callback-URL" })).toContainText(`${origin}/api/auth/callback`);
  await shot(page, `after-sso-2-callback-${prefix}`);
  await next();
  // 3 Verbindung: nothing goes on before the fields are complete.
  await expect(dialog.getByRole("button", { name: "Weiter", exact: true })).toBeDisabled();
  // Only the field that was left is marked, with its message (#2025).
  await dialog.getByLabel("Client-ID").focus();
  await page.keyboard.press("Tab");
  await expect(dialog.getByLabel("Client-ID")).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByLabel("Client-ID")).toHaveAccessibleDescription(/Client-ID/);
  await expect(dialog.getByLabel("Server des Anbieters")).not.toHaveAttribute("aria-invalid", "true");
  await dialog.getByLabel("Server des Anbieters").fill("sso.example.org");
  await dialog.getByLabel("Realm").fill("main");
  await dialog.getByLabel("Client-ID").fill("flowplan");
  const secret = dialog.getByLabel("Client-Secret");
  await expect(secret).toHaveAttribute("type", "password");
  await secret.fill(SECRET);
  await expect(dialog.locator(".setup-copy").filter({ hasText: "Issuer" })).toContainText("https://sso.example.org/realms/main");
  await shot(page, `after-sso-3-connection-${prefix}`);
  await next();
  // 4 Test: not set up on this server; the lines with the secret masked.
  await expect(dialog.getByText("SSO ist auf dieser Instanz noch nicht eingerichtet.")).toBeVisible();
  const lines = dialog.locator(".setup-block-text");
  await expect(lines).toContainText("OIDC_ISSUER=https://sso.example.org/realms/main");
  await expect(lines).toContainText("OIDC_CLIENT_SECRET=••••••••");
  await expect(lines).not.toContainText(SECRET);
  await shot(page, `after-sso-4-test-${prefix}`);
  await next();
  // 5 Gruppen: the admin group and a mapping.
  await expect(dialog.getByLabel("Admin-Gruppe")).toHaveValue("flowplan-admins");
  const group = `team-wizard-${Date.now()}`;
  await dialog.getByLabel("Gruppe beim Anbieter").fill(group);
  await shot(page, `after-sso-5-groups-${prefix}`);
  await next();
  // 6 Anmeldung: password sign-in off warns.
  await dialog.getByRole("switch", { name: "Anmeldung mit E-Mail und Passwort" }).click();
  await expect(dialog.getByText("Vorsicht: Damit kannst du dich aussperren.")).toBeVisible();
  await shot(page, `after-sso-6-signin-${prefix}`);
  await next();
  // 7 Zusammenfassung.
  await expect(dialog.locator(".setup-block-text")).toContainText("FLOWPLAN_LOCAL_LOGIN=false");
  await expect(dialog.locator(".setup-summary")).toContainText(group);
  await shot(page, `after-sso-7-summary-${prefix}`);
  expect(sent.filter((s) => s.includes(SECRET)), "the secret never leaves the browser").toEqual([]);
  if (!save) return;
  await dialog.getByRole("button", { name: "Fertig" }).click();
  await expect(dialog).toBeHidden();
  const admin = await (await page.request.get("/api/admin")).json();
  const mapping = (admin.ssoMappings as { id: string; workspace_id: string; sso_group: string; role: string }[]).find((m) => m.sso_group === group);
  expect(mapping?.role).toBe("editor");
  await expect(page.getByRole("region", { name: "SSO-Gruppen zentral zuordnen" })).toContainText(group);
  expect(sent.filter((s) => s.includes(SECRET))).toEqual([]);
  await page.request.post("/api/command", { headers: { origin }, data: { action: "admin.ssoMapping.delete", workspaceId: mapping!.workspace_id, id: mapping!.id } });
}

test("OIDC with Keycloak: callback, issuer, masked secret, mapping saved, lock-out warning", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop" || !process.env.FLOWPLAN_DATA_DIR, "instance-wide; one run");
  const { context, page, command } = await adminContext(browser, "sso-wizard");
  try {
    // A workspace to map the group to.
    await command({ action: "workspace.create", name: `SSO-Ziel ${Date.now()}` });
    await oidcWay(page, "run", true);
  } finally {
    await context.close();
  }
});

test("SCIM: a token shown once, the provider's first request seen", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop" || !process.env.FLOWPLAN_DATA_DIR, "instance-wide; one run");
  const { context, page } = await adminContext(browser, "scim-wizard");
  try {
    await page.goto("/#settings/instance/signin");
    await page.getByRole("button", { name: "SSO / Verzeichnis einrichten …" }).click();
    const dialog = page.getByRole("dialog", { name: "SSO / Verzeichnis einrichten" });
    await dialog.locator("label.setup-tile").filter({ hasText: "SCIM" }).click();
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(dialog.locator(".setup-copy").filter({ hasText: "SCIM-Basis-URL" })).toContainText(`${origin}/api/scim/v2`);
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    const name = `Wizard ${Date.now()}`;
    await dialog.getByLabel("Name des Anbieters").fill(name);
    await dialog.getByRole("button", { name: "Token erstellen" }).click();
    const value = dialog.locator(".setup-note .setup-copy-value");
    await expect(value).not.toBeEmpty();
    const token = (await value.textContent())!.trim();
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(dialog.getByText("Noch keine SCIM-Anfrage angekommen.")).toBeVisible();
    // The provider's first request.
    const scim = await page.request.get("/api/scim/v2/Users", { headers: { Authorization: `Bearer ${token}` } });
    expect(scim.ok()).toBe(true);
    await dialog.getByRole("button", { name: "Erneut prüfen" }).click();
    await expect(dialog.getByText("Die letzte SCIM-Anfrage hat geklappt")).toBeVisible();
    // On to the end; nothing more to save.
    for (let i = 0; i < 3; i++) await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(dialog.locator(".setup-summary")).toContainText(`„${name}“ – erstellt`);
    await dialog.getByRole("button", { name: "Fertig" }).click();
    await expect(dialog).toBeHidden();
    const directory = await (await page.request.get("/api/admin/directory")).json();
    const created = (directory.scim.tokens as { id: string; name: string }[]).find((t) => t.name === name);
    expect(created).toBeTruthy();
    await page.request.post("/api/admin/directory", { headers: { origin }, data: { action: "scim.token.revoke", id: created!.id } });
  } finally {
    await context.close();
  }
});

test("phones: the wizard fills the screen without sideways overflow", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile" || !process.env.FLOWPLAN_DATA_DIR, "phone layout");
  const { context, page } = await adminContext(browser, "sso-wizard-phone", devices[1]);
  try {
    await page.goto("/#settings/instance/signin");
    await page.getByRole("button", { name: "SSO / Verzeichnis einrichten …" }).click();
    const dialog = page.getByRole("dialog", { name: "SSO / Verzeichnis einrichten" });
    await expect.poll(async () => Math.round((await dialog.boundingBox())!.width)).toBe(390);
    for (let i = 0; i < 2; i++) {
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    }
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  } finally {
    await context.close();
  }
});

test("screenshots: before and after, desktop and phone, light and dark", async ({ browser }, info) => {
  test.skip(!shots || info.project.name !== "desktop" || !process.env.FLOWPLAN_DATA_DIR, "SETUP_WIZARD_SHOTS only");
  test.setTimeout(300_000);
  for (const device of devices)
    for (const theme of ["light", "dark"] as const) {
      const { context, page, command } = await adminContext(browser, `sso-shots-${device.id}-${theme}`, device, theme);
      try {
        await command({ action: "workspace.create", name: `SSO-Ziel ${device.id} ${theme}` });
        await oidcWay(page, `${device.id}-${theme}`, false);
      } finally {
        await context.close();
      }
    }
});
