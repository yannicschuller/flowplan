import { test, expect, type Page } from "@playwright/test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adminContext, devices, origin, shot, shots } from "./setup-wizards";

// "Sicherungsziel einrichten" (components/backup-target-wizard.tsx) against an
// SFTP server in this process (tests/helpers/sftp-server.ts, no network):
//   - the Storage Box preset derives host and port 23 from the login and
//     names what a sub-account needs;
//   - the whole way with a private key (with a passphrase): the connection
//     saved inactive, the host key fetched and confirmed, the test with the
//     free space, the schedule, the first backup run with its progress –
//     the backup lands on the server, the card shows it;
//   - phones: the dialog fills the screen and nothing overflows sideways.
// Screenshots (SETUP_WIZARD_SHOTS=<folder>): the card before, the steps
// after, desktop and phone, light and dark.

type Server = { port: number; hostKey: string; close: () => Promise<void> };
async function sftpServer(remote: string) {
  const { keyPairThatParses, startSftpServer } = await import("../helpers/sftp-server");
  const keys = keyPairThatParses({ passphrase: "wizard-pass", cipher: "aes256-ctr", rounds: 4 });
  const server: Server = await startSftpServer(remote, { user: "backup", publicKey: keys.public });
  return { server, keys };
}

async function walk(page: Page, server: Server, keys: { private: string }, remote: string, prefix: string) {
  await page.goto("/#settings/instance/storage");
  const card = page.getByRole("region", { name: "SFTP-Ziel" });
  await expect(card.getByRole("button", { name: "Sicherungsziel einrichten …" })).toBeVisible();
  await shot(page, `before-backup-${prefix}`);
  await card.getByRole("button", { name: "Sicherungsziel einrichten …" }).click();
  const dialog = page.getByRole("dialog", { name: "Sicherungsziel einrichten" });
  await expect(dialog).toBeVisible();
  const next = () => dialog.getByRole("button", { name: "Weiter", exact: true }).click();
  // 1 Ziel: the Storage Box first.
  await expect(dialog.getByRole("radio", { name: /Hetzner Storage Box/ })).toBeChecked();
  await shot(page, `after-backup-1-target-${prefix}`);
  await next();
  // 2 Verbindung: the login gives host and port; a sub-account its note.
  await dialog.getByLabel("Benutzer der Storage Box").fill("u123456-sub2");
  await expect(dialog.locator(".setup-copy").filter({ hasText: "Server" })).toContainText("u123456-sub2.your-storagebox.de");
  await expect(dialog.locator(".setup-copy").filter({ hasText: "Port" })).toContainText("23");
  await expect(dialog.getByText("Externe Erreichbarkeit", { exact: false })).toBeVisible();
  await shot(page, `after-backup-2-storagebox-${prefix}`);
  // Back: our own server here.
  await dialog.getByRole("button", { name: "Zurück" }).click();
  await dialog.locator('label[data-value="sftp"]').click();
  await next();
  await dialog.getByLabel("Server", { exact: true }).fill("127.0.0.1");
  await dialog.getByLabel("Port", { exact: true }).fill(String(server.port));
  await dialog.getByLabel("Benutzer", { exact: true }).fill("backup");
  await dialog.getByLabel("Ordner auf dem Server").fill("sicherungen/wizard");
  await next();
  // 3 Schlüssel: the commands for this server, the private key pasted.
  await expect(dialog.getByText(`ssh-copy-id -p ${server.port} -i flowplan-backup.pub backup@127.0.0.1`)).toBeVisible();
  const forward = dialog.getByRole("button", { name: "Weiter", exact: true });
  await expect(forward).toBeDisabled();
  await dialog.getByLabel("Privater Schlüssel (OpenSSH oder PEM)").fill(keys.private);
  await dialog.getByLabel("Passphrase (optional)").fill("wizard-pass");
  await shot(page, `after-backup-3-key-${prefix}`);
  await next();
  // 4 Hostschlüssel: saved (not active), the fingerprint confirmed.
  await expect(forward).toBeDisabled();
  await dialog.getByRole("button", { name: "Speichern und Hostschlüssel abrufen" }).click();
  await expect(dialog.locator(".setup-copy").filter({ hasText: "Fingerabdruck" })).toContainText(server.hostKey);
  await shot(page, `after-backup-4-hostkey-${prefix}`);
  await dialog.getByRole("button", { name: "Schlüssel vertrauen" }).click();
  await expect(dialog.getByText("Hostschlüssel bestätigt")).toBeVisible();
  const saved = await (await page.request.get("/api/admin/sftp-backup")).json();
  expect(saved.settings.enabled, "not active before the last step").toBe(false);
  expect(saved.settings.hostKey).toBe(server.hostKey);
  expect(JSON.stringify(saved)).not.toContain("wizard-pass");
  await next();
  // 5 Test: fine, with the space.
  await expect(dialog.getByText("Verbindung in Ordnung")).toBeVisible();
  await shot(page, `after-backup-5-test-${prefix}`);
  await next();
  // 6 Zeitplan.
  await dialog.getByLabel("Aufbewahrte Sicherungen auf dem Ziel").fill("5");
  await shot(page, `after-backup-6-schedule-${prefix}`);
  await next();
  // 7 Erste Sicherung: on by default.
  await expect(dialog.getByRole("checkbox", { name: /Gleich die erste Sicherung starten/ })).toBeChecked();
  await next();
  // 8 Zusammenfassung.
  const summary = dialog.locator(".setup-summary");
  await expect(summary).toContainText(`backup@127.0.0.1:${server.port}`);
  await expect(summary).toContainText("5 Sicherungen");
  await shot(page, `after-backup-8-summary-${prefix}`);
  await dialog.getByRole("button", { name: "Einrichten und sichern" }).click();
  await expect(dialog.getByText("Das Sicherungsziel ist eingerichtet.")).toBeVisible();
  await expect(dialog.getByText("Die erste Sicherung ist fertig")).toBeVisible({ timeout: 45_000 });
  await shot(page, `after-backup-9-done-${prefix}`);
  expect(readdirSync(join(remote, "sicherungen/wizard")).some((n) => n.startsWith("flowplan-"))).toBe(true);
  const active = await (await page.request.get("/api/admin/sftp-backup")).json();
  expect(active.settings.enabled).toBe(true);
  expect(active.settings.keep).toBe(5);
  await dialog.getByRole("button", { name: "Fertig" }).click();
  await expect(dialog).toBeHidden();
  // The card shows the target; the button to set one up is gone.
  await expect(card.getByRole("button", { name: "Sicherungsziel einrichten …" })).toHaveCount(0);
  await expect(card.getByText("Letzte SFTP-Sicherung")).toBeVisible();
  // Leave nothing for the next specs.
  await page.request.post("/api/admin/sftp-backup", { headers: { origin }, data: { action: "remove" } });
}

test("the whole way: key, host key, test, schedule and the first backup", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop" || !process.env.FLOWPLAN_DATA_DIR, "instance-wide; one run");
  test.setTimeout(120_000);
  const remote = mkdtempSync(join(tmpdir(), "flowplan-wizard-sftp-"));
  const { server, keys } = await sftpServer(remote);
  const { context, page } = await adminContext(browser, "backup-wizard");
  try {
    await walk(page, server, keys, remote, "run");
  } finally {
    await context.close();
    await server.close();
    rmSync(remote, { recursive: true, force: true });
  }
});

test("phones: the wizard fills the screen without sideways overflow", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile" || !process.env.FLOWPLAN_DATA_DIR, "phone layout");
  const { context, page } = await adminContext(browser, "backup-wizard-phone", devices[1]);
  try {
    await page.goto("/#settings/instance/storage");
    await page.getByRole("button", { name: "Sicherungsziel einrichten …" }).click();
    const dialog = page.getByRole("dialog", { name: "Sicherungsziel einrichten" });
    await expect.poll(async () => Math.round((await dialog.boundingBox())!.width)).toBe(390);
    // Step 1, then step 2 (whose "Weiter" waits for the login).
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await dialog.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(dialog.getByLabel("Benutzer der Storage Box")).toBeVisible();
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await dialog.getByLabel("Benutzer der Storage Box").fill("u123456");
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  } finally {
    await context.close();
  }
});

test("screenshots: before and after, desktop and phone, light and dark", async ({ browser }, info) => {
  test.skip(!shots || info.project.name !== "desktop" || !process.env.FLOWPLAN_DATA_DIR, "SETUP_WIZARD_SHOTS only");
  test.setTimeout(600_000);
  for (const device of devices)
    for (const theme of ["light", "dark"] as const) {
      const remote = mkdtempSync(join(tmpdir(), "flowplan-wizard-sftp-"));
      const { server, keys } = await sftpServer(remote);
      const { context, page } = await adminContext(browser, `backup-shots-${device.id}-${theme}`, device, theme);
      try {
        await walk(page, server, keys, remote, `${device.id}-${theme}`);
      } finally {
        await context.close();
        await server.close();
        rmSync(remote, { recursive: true, force: true });
      }
    }
});
