import { expect, request, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// The sign-in page shows the fastest way first (lib/sign-in-ways.ts): e-mail
// and password open with "Mit E-Mail und Passwort" – unless they are the
// way last used in this browser, then the form is there already.
export async function openPasswordForm(page: Page) {
  await page.locator(".login-ways:not([data-pending])").waitFor();
  const link = page.getByRole("button", { name: "Mit E-Mail und Passwort" });
  if (await link.isVisible()) await link.click();
  await expect(page.locator("input[name=email]")).toBeVisible();
}

// The sign-in page with its ways ("Lokalen Arbeitsbereich öffnen", passkey,
// password) appears only once the instance has an account: on a fresh
// server it sets up the first one instead ("Willkommen bei deinem
// Flowplan.") – the development demo account doesn't count
// (lib/local-auth.ts firstAccount). A spec about the sign-in page calls this
// first: CI shares a server between the specs of a worker, in no fixed
// order, so the spec may be the first on it. Creates an account only while
// there is none (sign-ups count towards a per-address limit,
// lib/local-auth.ts register), in a request context of its own, so the
// page's cookies stay as they were.
export async function ensureAccount(origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000") {
  const dataDir = process.env.FLOWPLAN_DATA_DIR;
  if (dataDir) {
    const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
    try {
      db.exec("PRAGMA busy_timeout=5000;");
      if (db.prepare("SELECT 1 FROM users WHERE demo_until IS NULL AND subject<>'local-development' LIMIT 1").get()) return;
    } finally {
      db.close();
    }
  }
  const context = await request.newContext({ baseURL: origin, extraHTTPHeaders: { origin } });
  try {
    await context.post("/api/auth/register", {
      data: { name: "Admin", email: "first-account@example.test", password: "ein-langes-passwort" },
    });
  } finally {
    await context.dispose();
  }
}
