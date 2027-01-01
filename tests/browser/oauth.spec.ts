import { test, expect } from "@playwright/test";
import { createHash, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { openPasswordForm } from "./sign-in-form";

// An app connects by signing in (#1862, lib/oauth.ts), the way a person sees
// it: sign in on the way, the consent, back to the app, the list of
// connected apps and "Trennen". The app is this test: its address is one on
// the device, answered here.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const PASSWORD = "ein-langes-passwort";
// As lib/local-auth.ts stores it.
const hash = (password: string, salt = randomBytes(16)) =>
  ["scrypt", 32768, 8, 1, salt.toString("base64url"), scryptSync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString("base64url")].join("$");
const CALLBACK = "http://127.0.0.1:47811/callback";

function account() {
  const uid = randomUUID(),
    email = `app-${uid.slice(0, 8)}@example.test`;
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout=5000;");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,settings_level) VALUES(?,?,?,?,?,'expert')").run(uid, `local:${uid}`, "Anna Berg", email, Date.now());
    db.prepare("INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,?,0,1,0,?)").run(uid, email, hash(PASSWORD), Date.now());
  } finally {
    db.close();
  }
  return { uid, email };
}

test("an app connects by signing in, reads, and is disconnected in the settings", async ({ page, playwright }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server's data directory.");
  const shot = async (name: string) => info.attach(`${name}-${info.project.name}`, { body: await page.screenshot({ fullPage: true, animations: "disabled" }), contentType: "image/png" });
  const { email } = account();
  const app = await playwright.request.newContext({ baseURL: origin });
  const client = (await (await app.post("/api/oauth/register", { data: { client_name: "ChatGPT", redirect_uris: ["http://127.0.0.1/callback"] } })).json()).client_id as string;
  const verifier = randomBytes(32).toString("base64url");
  const request = new URLSearchParams({
    response_type: "code",
    client_id: client,
    redirect_uri: CALLBACK,
    state: "xyz",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${origin}/api/mcp`,
  });
  let answered = "";
  await page.route("http://127.0.0.1:47811/**", async (route) => {
    answered = route.request().url();
    await route.fulfill({ contentType: "text/html; charset=utf-8", body: "<h1>Zurück in der App</h1>" });
  });

  // Signed out: the sign-in first, on this same address.
  await page.goto(`/oauth/authorize?${request}`);
  await expect(page.getByText("Eine App möchte sich mit Flowplan verbinden.")).toBeVisible();
  await shot("anmelden");
  await openPasswordForm(page);
  await page.locator("input[name=email]").fill(email);
  await page.locator("input[name=password]").fill(PASSWORD);
  await page.locator("input[name=password]").press("Enter");

  await expect(page.getByRole("heading", { name: "„ChatGPT“ möchte auf Flowplan zugreifen" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(`Du bist angemeldet als Anna Berg (${email}).`)).toBeVisible();
  await expect(page.locator("[data-connect-host]")).toHaveText("einem Programm auf diesem Gerät");
  await expect(page.getByRole("radio", { name: /^Nur lesen/ })).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await shot("zustimmen");
  await page.getByRole("button", { name: "Zugriff erlauben" }).click();
  await expect(page.getByRole("heading", { name: "Zurück in der App" })).toBeVisible();
  const back = new URL(answered);
  expect(back.searchParams.get("state")).toBe("xyz");
  expect(back.searchParams.get("iss")).toBe(origin);

  const tokens = await (
    await app.post("/api/oauth/token", {
      form: { grant_type: "authorization_code", client_id: client, redirect_uri: CALLBACK, code: back.searchParams.get("code")!, code_verifier: verifier },
    })
  ).json();
  const list = async () =>
    (await app.post("/api/mcp", { headers: { Authorization: `Bearer ${tokens.access_token}` }, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status();
  expect(await list()).toBe(200);

  await page.goto("/#settings/api/connected-apps");
  await expect(page.getByRole("heading", { name: "Verbundene Apps" })).toBeVisible();
  const disconnect = page.getByRole("button", { name: "ChatGPT trennen" });
  await disconnect.scrollIntoViewIfNeeded();
  await shot("verbundene-apps");
  // Asked first: "Abbrechen" keeps the access.
  await disconnect.click();
  const ask = page.getByRole("alertdialog", { name: /^ChatGPT trennen\?/ });
  await ask.getByRole("button", { name: "Abbrechen" }).click();
  await expect(ask).toHaveCount(0);
  expect(await list()).toBe(200);
  await disconnect.click();
  await ask.getByRole("button", { name: "Trennen" }).click();
  await expect(page.getByText("Keine verbundenen Apps")).toBeVisible();
  expect(await list()).toBe(401);

  // Refusing goes back without a code.
  await page.goto(`/oauth/authorize?${request}`);
  await page.getByRole("button", { name: "Ablehnen" }).click();
  await expect(page.getByRole("heading", { name: "Zurück in der App" })).toBeVisible();
  expect(new URL(answered).searchParams.get("error")).toBe("access_denied");
  expect(new URL(answered).searchParams.get("code")).toBeNull();

  // An address the app never named: a page, no way on.
  request.set("redirect_uri", "https://evil.example/callback");
  await page.goto(`/oauth/authorize?${request}`);
  await expect(page.getByRole("heading", { name: "Verbinden nicht möglich" })).toBeVisible();
  await expect(page.locator('main a[href*="evil"]')).toHaveCount(0);
  await shot("abgebrochen");
  await app.dispose();
});
