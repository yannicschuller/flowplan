import { test, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// The pages before signing in (#737): reset, welcome, e-mail change, linking
// an account, the app's passkey, the required second factor and the demo
// all use the sign-in's layout – its column, the instance's name, the
// footer with the legal links, AGPL source and language. Their forms come
// back after a request that does not get through (#733). And a
// publication's own accent is derived for light and dark (#732).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const INSTANCE = "Testinstanz Auth";
const database = () => {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  return db;
};
// Instance settings for one test, put back afterwards.
function setting(key: string, value: unknown) {
  const db = database();
  try {
    const before = db.prepare("SELECT value FROM instance_settings WHERE key=?").get(key) as { value: string } | undefined;
    db.prepare("INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, JSON.stringify(value));
    return () => {
      const again = database();
      try {
        if (before) again.prepare("UPDATE instance_settings SET value=? WHERE key=?").run(before.value, key);
        else again.prepare("DELETE FROM instance_settings WHERE key=?").run(key);
      } finally {
        again.close();
      }
    };
  } finally {
    db.close();
  }
}
// An account an administrator created, with its welcome link's token.
function welcomeToken() {
  const db = database();
  const uid = randomUUID(),
    token = randomBytes(24).toString("hex");
  try {
    db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(uid, `local:${uid}`, "Wilma Willkommen", `${uid.slice(0, 8)}@example.test`, Date.now());
    db.prepare("INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,'',0,1,0,?)").run(uid, `${uid.slice(0, 8)}@example.test`, Date.now());
    db.prepare("INSERT INTO auth_tokens(id,user_id,kind,expires) VALUES(?,?,'welcome',?)").run(sha(token), uid, Date.now() + 600000);
  } finally {
    db.close();
  }
  return token;
}
// The token of a password link an administrator made.
function resetToken() {
  const db = database();
  const token = randomBytes(24).toString("hex");
  try {
    const { user_id } = db.prepare("SELECT user_id FROM auth_tokens WHERE id=?").get(sha(welcomeToken())) as { user_id: string };
    db.prepare("INSERT INTO auth_tokens(id,user_id,kind,expires) VALUES(?,?,'reset',?)").run(sha(token), user_id, Date.now() + 600000);
  } finally {
    db.close();
  }
  return token;
}
// Another password in the second field: it is marked, takes the caret and is
// described by the message; the request not getting through is not its fault.
async function differs(page: Page, send: Locator) {
  const repeat = page.locator("input[name=repeat]");
  await repeat.fill("ein-anderes-passwort");
  await send.click();
  await expect(repeat).toBeFocused();
  await expect(repeat).toHaveAttribute("aria-invalid", "true");
  await expect(repeat).toHaveAccessibleDescription("Die beiden Passwörter sind nicht gleich.");
}
// A signed-in administrator with a password and no second factor yet.
async function adminWithoutSecondFactor(page: Page) {
  const db = database();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  try {
    db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(uid, `local:${uid}`, "Zora Zweifach", `${uid.slice(0, 8)}@example.test`, Date.now());
    db.prepare("INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,'x',1,1,0,?)").run(uid, `${uid.slice(0, 8)}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(sha(token), uid, "[]", Date.now() + 600000);
  } finally {
    db.close();
  }
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
}

// The layout of the sign-in: the column, its heading, the instance's name
// (in the panel from 960 px, under the heading below), the footer.
async function expectAuthLayout(page: Page, screen: string, wide: boolean) {
  const column = page.locator(`.login-column.auth-screen[data-screen="${screen}"]`);
  await expect(column).toBeVisible();
  await expect(column.locator(".login-head h1")).toBeVisible();
  await expect(page.locator(".login-card, .login-brand")).toHaveCount(0);
  const footer = page.locator("footer.login-footer");
  await expect(footer.locator(".language-switch")).toBeVisible();
  await expect(footer.getByRole("link", { name: "AGPL-3.0" })).toBeVisible();
  await expect(footer.getByRole("link", { name: "Quellcode" })).toBeVisible();
  if (wide) {
    await expect(page.locator(".auth-panel")).toBeVisible();
    await expect(page.locator(".auth-panel-instance")).toContainText(INSTANCE);
  } else {
    await expect(page.locator(".auth-panel")).toBeHidden();
    await expect(column.locator(".login-instance")).toHaveText(INSTANCE);
  }
  // Nothing wider than the screen.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  // No style attribute anywhere (strict CSP).
  await expect(page.locator("main [style]")).toHaveCount(0);
}

test.describe("pages before signing in", () => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  let restore: Array<() => void> = [];
  test.beforeEach(() => {
    restore = [setting("name", INSTANCE)];
  });
  test.afterEach(() => {
    for (const undo of restore.reverse()) undo();
  });

  test("all of them use the sign-in's layout with the instance's name, the footer and the language switch", async ({ browser }, info) => {
    test.setTimeout(120_000);
    const wide = info.project.name === "desktop";
    const context = await browser.newContext({ ...(wide ? { viewport: { width: 1440, height: 1000 } } : { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), locale: "de-DE" });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    try {
      // A link that is over says so at once, not after the typing (#2027).
      await page.goto(`${origin}/reset?token=${randomBytes(16).toString("hex")}`);
      await expect(page.getByRole("heading", { name: "Link abgelaufen" })).toBeVisible();
      await expect(page.locator("input[name=password]")).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Zur Anmeldung" })).toBeVisible();
      await expectAuthLayout(page, "reset", wide);

      const reset = resetToken();
      await page.goto(`${origin}/reset?token=${reset}`);
      await expect(page.getByRole("heading", { name: "Neues Passwort" })).toBeVisible();
      await expect(page.locator("input[name=password]")).toHaveAttribute("autocomplete", "new-password");
      await expectAuthLayout(page, "reset", wide);

      await page.goto(`${origin}/welcome?token=${welcomeToken()}`);
      await expect(page.getByRole("heading", { name: "Willkommen – Passwort festlegen" })).toBeVisible();
      await expect(page.locator("input[name=email]")).toHaveAttribute("autocomplete", "username");
      await expectAuthLayout(page, "welcome", wide);

      await page.goto(`${origin}/email-change?token=${randomBytes(16).toString("hex")}`);
      await expect(page.getByRole("heading", { name: "Neue E-Mail-Adresse bestätigen" })).toBeVisible();
      await expectAuthLayout(page, "email-change", wide);

      await page.goto(`${origin}/link-account`);
      await expect(page.getByRole("heading", { name: "Anmeldung abgelaufen" })).toBeVisible();
      await expectAuthLayout(page, "link-account", wide);

      await page.goto(`${origin}/passkey-add?token=${randomBytes(16).toString("hex")}`);
      await expect(page.getByRole("heading", { name: "Link abgelaufen" })).toBeVisible();
      await expectAuthLayout(page, "passkey-add", wide);

      // The language switch works on these pages too.
      await page.goto(`${origin}/reset?token=${reset}`);
      await page.locator("footer.login-footer .language-switch").click();
      await page.getByRole("menuitemradio", { name: "English", exact: true }).click();
      await expect(page.getByRole("heading", { name: "New password" })).toBeVisible();
      await expect(page.locator("footer.login-footer").getByRole("link", { name: "Source code" })).toBeVisible();
    } finally {
      await context.clearCookies();
      await context.close();
    }
    expect(errors).toEqual([]);
  });

  test("the required second factor and the demo use it as well", async ({ browser }, info) => {
    test.setTimeout(120_000);
    const wide = info.project.name === "desktop";
    const viewport = wide ? { viewport: { width: 1440, height: 1000 } } : { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
    restore.push(setting("twoFactor", "admins"));
    const context = await browser.newContext({ ...viewport, locale: "de-DE" });
    const page = await context.newPage();
    try {
      await adminWithoutSecondFactor(page);
      await page.goto(`${origin}/`);
      await expect(page.getByRole("heading", { name: "Zweiten Faktor einrichten" })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole("button", { name: "Authenticator-App einrichten" })).toBeVisible();
      await expectAuthLayout(page, "two-factor", wide);
    } finally {
      await context.close();
    }

    // The demo starts on its own; here its request does not get through.
    restore.push(setting("publicDemo", true));
    const demo = await browser.newContext({ ...viewport, locale: "de-DE" });
    const visitor = await demo.newPage();
    try {
      await visitor.route("**/api/auth/trial", (route) => route.abort("connectionreset"));
      await visitor.goto(`${origin}/demo`);
      await expect(visitor.getByRole("heading", { name: "Deine Demo wird vorbereitet." })).toBeVisible();
      await expect(visitor.getByRole("button", { name: "Demo starten" })).toBeEnabled();
      await expectAuthLayout(visitor, "demo", wide);
    } finally {
      await demo.close();
    }
  });

  test("reset, welcome and e-mail change forms come back after a request that does not get through", async ({ browser }, info) => {
    test.skip(info.project.name !== "desktop", "Once is enough.");
    test.setTimeout(90_000);
    const context = await browser.newContext({ locale: "de-DE" });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    try {
      // The server not answering (connection reset).
      await page.route("**/api/auth/reset", (route) => route.abort("connectionreset"));
      const reset = resetToken();
      await page.goto(`${origin}/reset?token=${reset}`);
      await page.locator("input[name=password]").fill("ein-langes-passwort");
      const set = page.getByRole("button", { name: "Passwort festlegen" });
      await differs(page, set);
      await page.locator("input[name=repeat]").fill("ein-langes-passwort");
      await set.click();
      await expect(page.locator(".login-column [role=alert]")).toHaveText("Der Server ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.");
      await expect(page.locator("input[name=repeat]")).not.toHaveAttribute("aria-invalid", "true");
      await expect(set).toBeEnabled();
      // Offline: said so.
      await context.setOffline(true);
      await set.click();
      await expect(page.locator(".login-column [role=alert]")).toHaveText("Du bist offline. Prüfe die Verbindung und versuch es noch einmal.");
      await expect(set).toBeEnabled();
      await context.setOffline(false);
      // A server error without a message: its status.
      await page.unroute("**/api/auth/reset");
      await page.route("**/api/auth/reset", (route) => route.fulfill({ status: 502, body: "Bad Gateway" }));
      await set.click();
      await expect(page.locator(".login-column [role=alert]")).toHaveText("Fehler auf dem Server (502). Versuch es gleich noch einmal.");
      await expect(set).toBeEnabled();
      // The server's own refusal is shown as before: the link ran out.
      await page.unroute("**/api/auth/reset");
      const db = database();
      db.prepare("UPDATE auth_tokens SET expires=1 WHERE id=?").run(sha(reset));
      db.close();
      await set.click();
      await expect(page.locator(".login-column [role=alert]")).toContainText("abgelaufen");
      await expect(page.locator(".login-column").getByRole("link", { name: "Zur Anmeldung" })).toBeVisible();
      await expect(set).toBeEnabled();

      await page.route("**/api/auth/welcome", (route) => route.abort("internetdisconnected"));
      await page.goto(`${origin}/welcome?token=${welcomeToken()}`);
      await page.locator("input[name=password]").fill("ein-langes-passwort");
      const welcome = page.getByRole("button", { name: "Passwort festlegen und anmelden" });
      await differs(page, welcome);
      await page.locator("input[name=repeat]").fill("ein-langes-passwort");
      await welcome.click();
      await expect(page.locator(".login-column [role=alert]")).toHaveText("Der Server ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.");
      await expect(welcome).toBeEnabled();

      await page.route("**/api/auth/email-confirm", (route) => route.abort("connectionrefused"));
      await page.goto(`${origin}/email-change?token=${randomBytes(16).toString("hex")}`);
      const confirm = page.getByRole("button", { name: "Adresse bestätigen" });
      await confirm.click();
      await expect(page.locator(".login-column [role=alert]")).toHaveText("Der Server ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.");
      await expect(confirm).toBeEnabled();
    } finally {
      await context.close();
    }
    expect(errors).toEqual([]);
  });
});

// WCAG 2 contrast of two computed colours (rgb()/rgba(), opaque).
function contrastOf(a: string, b: string) {
  const lum = (c: string) => {
    const [r, g, bl] = (c.match(/[\d.]+/g) || []).slice(0, 3).map((v) => Number(v) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
async function accentColours(browser: Browser, url: string, colorScheme: "light" | "dark") {
  const context = await browser.newContext({ colorScheme, locale: "de-DE" });
  try {
    const visitor = await context.newPage();
    await visitor.goto(url);
    await expect(visitor.locator("html")).toHaveAttribute("data-theme", colorScheme);
    const main = visitor.locator("main.public-page");
    await expect(main).toBeVisible();
    // No raw colour on the root, no dead class (#732).
    expect(await main.getAttribute("style")).toBeNull();
    expect(await main.getAttribute("class")).not.toContain("public-themed");
    // "Kopieren" → "Anmelden, um zu kopieren": a primary button in the accent.
    await visitor.getByRole("button", { name: "In meinen Arbeitsbereich kopieren" }).click();
    const button = visitor.getByRole("link", { name: "Anmelden, um zu kopieren" });
    await expect(button).toBeVisible();
    return await visitor.evaluate(() => {
      const button = [...document.querySelectorAll<HTMLElement>(".publication-copy-dialog .button.primary")][0];
      const page = getComputedStyle(document.body).backgroundColor;
      const probe = document.createElement("a");
      probe.style.color = "var(--blue)";
      document.querySelector("main")!.append(probe);
      const link = getComputedStyle(probe).color;
      probe.remove();
      const s = getComputedStyle(button);
      return { fill: s.backgroundColor, ink: s.color, link, page };
    });
  } finally {
    await context.close();
  }
}

test("a publication's own accent stays readable in light and dark", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  test.setTimeout(120_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Akzent ${Date.now()}`, kind: "document" });
  try {
    await command({ action: "page.publish", pageId: created.id, enabled: true });
    const token = (await (await page.request.get(`/api/pages/${created.id}`)).json()).page.public_token;
    // A very dark and a very light accent: each unreadable in one scheme as it is.
    for (const accent of ["#1a237e", "#fff59d"]) {
      await command({ action: "publication.theme", pageId: created.id, theme: { accent } });
      for (const scheme of ["light", "dark"] as const) {
        const c = await accentColours(browser, `${origin}/share/${token}`, scheme);
        expect(contrastOf(c.fill, c.ink), `${accent} ${scheme}: button ${JSON.stringify(c)}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastOf(c.link, c.page), `${accent} ${scheme}: link ${JSON.stringify(c)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  } finally {
    await command({ action: "page.delete", pageId: created.id });
  }
});
