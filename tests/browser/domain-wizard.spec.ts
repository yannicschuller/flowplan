import { test, expect, type Locator, type Page } from "@playwright/test";
import { rmSync, writeFileSync } from "node:fs";
import { adminContext, devices, shot, shots } from "./setup-wizards";

// "Eigene Domain einrichten" (components/domain-wizard.tsx) from the share
// dialog's "Web" tab. DNS answers come from <data dir>.dns.json, which the
// specs' server reads instead of asking real DNS (lib/dns-txt.ts) – no
// network.
//   - the quick way: "Nur eintragen" adds the domain and closes;
//   - the whole way: the TXT and CNAME records to copy (names without the
//     zone), the check failing in words, then succeeding once the record
//     is there, HTTPS, the page it serves, the summary;
//   - phones: full screen, nothing overflows sideways.
// Screenshots (SETUP_WIZARD_SHOTS=<folder>): the row before, the steps
// after, desktop and phone, light and dark.
const dnsFile = () => `${process.env.FLOWPLAN_DATA_DIR}.dns.json`;

async function publishedPage(command: (d: Record<string, unknown>) => Promise<Record<string, unknown>>, page: Page, title: string) {
  await command({ action: "admin.settings", settings: { customDomains: true } });
  const ws = (await command({ action: "workspace.create", name: `Domains ${Date.now()}` })) as { id: string };
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${ws.id}`)).json();
  const created = (await command({ action: "page.create", workspaceId: ws.id, spaceId: boot.spaces[0].id, title, kind: "document" })) as { id: string };
  await command({ action: "page.publish", pageId: created.id, enabled: true });
  return created.id;
}
// The field's name starts with "Domain"; its hint is part of the label.
const domainField = (dialog: Locator) => dialog.getByRole("textbox", { name: /^Domain\b/ });
async function openWeb(page: Page, pageId: string) {
  await page.goto(`/#page=${pageId}`);
  // Phones have "Teilen" in the page's actions menu, not in the top bar.
  if (page.viewportSize()!.width < 600) {
    await page.getByRole("button", { name: "Seitenaktionen" }).click();
    await page.getByRole("menuitem", { name: "Teilen", exact: true }).click();
  } else await page.getByRole("button", { name: "Teilen" }).first().click();
  const share = page.getByRole("dialog", { name: "Seite teilen" });
  await share.getByRole("tab", { name: /Web/ }).click();
  await share.locator(".sh-opt-block").filter({ hasText: "Eigene Domain" }).locator("button.sh-value").click();
  return share;
}

async function fullWay(page: Page, pageId: string, title: string, host: string, prefix: string) {
  const share = await openWeb(page, pageId);
  await expect(share.getByRole("button", { name: "Eigene Domain einrichten …" })).toBeVisible();
  await shot(page, `before-domain-${prefix}`);
  await share.getByRole("button", { name: "Eigene Domain einrichten …" }).click();
  const dialog = page.getByRole("dialog", { name: "Eigene Domain einrichten" });
  await expect(dialog).toBeVisible();
  // 1 Domain: a refused name stays here and says why.
  await domainField(dialog).fill("localhost");
  await dialog.getByRole("button", { name: "Weiter einrichten" }).click();
  await expect(dialog.getByText("Das ist kein gültiger Domainname")).toBeVisible();
  await expect(domainField(dialog)).toBeFocused();
  await domainField(dialog).fill(`https://${host}/start`);
  await shot(page, `after-domain-1-name-${prefix}`);
  await dialog.getByRole("button", { name: "Weiter einrichten" }).click();
  // 2 DNS: TXT and CNAME, names without the zone.
  const label = host.split(".")[0];
  const txt = dialog.locator('.setup-record[data-type="TXT"]');
  await expect(txt.locator(".setup-copy").filter({ hasText: "Name" })).toContainText(`_flowplan-verify.${label}`);
  const value = (await txt.locator(".setup-copy").filter({ hasText: "Wert" }).locator("code").textContent())!.trim();
  expect(value).toMatch(/^flowplan-verify-[0-9a-f]{32}$/);
  await expect(dialog.locator('.setup-record[data-type="CNAME"] .setup-copy').filter({ hasText: "Name" })).toContainText(label);
  await dialog.getByText("Wo trage ich das ein?").click();
  await expect(dialog.getByText(/^Cloudflare:/)).toBeVisible();
  await shot(page, `after-domain-2-dns-${prefix}`);
  await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
  // 3 Prüfen: not there yet, then there.
  writeFileSync(dnsFile(), "{}");
  await dialog.getByRole("button", { name: "Jetzt prüfen" }).click();
  await expect(dialog.getByText("Noch nicht bestätigt", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Der TXT-Eintrag ist noch nicht zu finden/)).toBeVisible();
  await shot(page, `after-domain-3-failed-${prefix}`);
  writeFileSync(dnsFile(), JSON.stringify({ [`_flowplan-verify.${host}`]: [[value]] }));
  await dialog.getByRole("button", { name: "Erneut prüfen" }).click();
  await expect(dialog.getByText(`${host} ist bestätigt.`)).toBeVisible();
  await shot(page, `after-domain-3-verified-${prefix}`);
  await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
  // 4 HTTPS.
  await expect(dialog.getByText("Das Zertifikat kommt beim ersten Aufruf.")).toBeVisible();
  await expect(dialog.getByRole("link", { name: new RegExp(`https://${host.replace(/\./g, "\\.")}`) })).toHaveAttribute("href", `https://${host}/`);
  await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
  // 5 Seite.
  await expect(dialog.getByText(`Die Domain zeigt „${title}“`)).toBeVisible();
  await shot(page, `after-domain-5-page-${prefix}`);
  await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
  // 6 Zusammenfassung.
  await expect(dialog.locator(".setup-summary")).toContainText("Bestätigt");
  await shot(page, `after-domain-6-summary-${prefix}`);
  await dialog.getByRole("button", { name: "Fertig" }).click();
  await expect(dialog).toBeHidden();
  await expect(share.locator(".publication-domain")).toContainText("bestätigt");
  const state = await (await page.request.get(`/api/domains?page=${pageId}`)).json();
  expect(state.domain.host).toBe(host);
  expect(state.domain.verified).toBe(true);
}

test("the quick way adds the domain; the whole way checks it and says what it serves", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop" || !process.env.FLOWPLAN_DATA_DIR, "instance-wide; one run");
  test.setTimeout(120_000);
  const { context, page, command } = await adminContext(browser, "domain-wizard");
  try {
    const title = `Handbuch ${Date.now()}`;
    const pageId = await publishedPage(command, page, title);
    // Quick: a name and "Nur eintragen".
    const share = await openWeb(page, pageId);
    await share.getByRole("button", { name: "Eigene Domain einrichten …" }).click();
    const dialog = page.getByRole("dialog", { name: "Eigene Domain einrichten" });
    const quick = `schnell-${Date.now()}.example.org`;
    await domainField(dialog).fill(quick);
    await dialog.getByRole("button", { name: "Nur eintragen" }).click();
    await expect(dialog).toBeHidden();
    await expect(share.locator(".publication-domain")).toContainText(quick);
    expect((await (await page.request.get(`/api/domains?page=${pageId}`)).json()).domain.host).toBe(quick);
    // Close the share dialog: the whole way opens it afresh.
    await share.getByRole("button", { name: "Fertig" }).click();
    await expect(share).toBeHidden();
    await command({ action: "domain.remove", pageId });
    // The whole way.
    await fullWay(page, pageId, title, `docs-${Date.now()}.example.org`, "run");
    await command({ action: "domain.remove", pageId });
  } finally {
    rmSync(dnsFile(), { force: true });
    await context.close();
  }
});

test("phones: the wizard fills the screen without sideways overflow", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile" || !process.env.FLOWPLAN_DATA_DIR, "phone layout");
  const { context, page, command } = await adminContext(browser, "domain-wizard-phone", devices[1]);
  try {
    const pageId = await publishedPage(command, page, `Telefon ${Date.now()}`);
    const share = await openWeb(page, pageId);
    await share.getByRole("button", { name: "Eigene Domain einrichten …" }).click();
    const dialog = page.getByRole("dialog", { name: "Eigene Domain einrichten" });
    await expect.poll(async () => Math.round((await dialog.boundingBox())!.width)).toBe(390);
    await domainField(dialog).fill(`tel-${Date.now()}.example.org`);
    await dialog.getByRole("button", { name: "Weiter einrichten" }).click();
    await expect(dialog.locator('.setup-record[data-type="TXT"]')).toBeVisible();
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await command({ action: "domain.remove", pageId });
  } finally {
    await context.close();
  }
});

test("screenshots: before and after, desktop and phone, light and dark", async ({ browser }, info) => {
  test.skip(!shots || info.project.name !== "desktop" || !process.env.FLOWPLAN_DATA_DIR, "SETUP_WIZARD_SHOTS only");
  test.setTimeout(300_000);
  try {
    for (const device of devices)
      for (const theme of ["light", "dark"] as const) {
        const { context, page, command } = await adminContext(browser, `domain-shots-${device.id}-${theme}`, device, theme);
        try {
          const title = "Handbuch";
          const pageId = await publishedPage(command, page, title);
          await fullWay(page, pageId, title, `docs-${device.id}-${theme}-${Date.now() % 100000}.example.org`, `${device.id}-${theme}`);
          await command({ action: "domain.remove", pageId });
        } finally {
          await context.close();
        }
      }
  } finally {
    rmSync(dnsFile(), { force: true });
  }
});

