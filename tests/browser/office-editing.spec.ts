import { test, expect, type Browser, type Frame, type Page } from "@playwright/test";
import { docx } from "../helpers/office-fixtures";
import { fakeOfficeServer, newProofPair, proofHeaders, type FakeOfficeServer } from "../helpers/office-server";

// Editing office files (#1664) against a small office server of the test's
// own: its address is tested and saved in the settings, a file opens from the
// folder's menu in a tab of its own, two people have it open, what the office
// server saves under its lock becomes one version, and an empty file is made
// in the folder. Needs OFFICE_ALLOW_PRIVATE=true (scripts/e2e-server.mjs).

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const keys = { current: newProofPair() };
// The page the office server shows: it says that it is ready, as Collabora
// Online does, and has a button that closes it.
const EDITOR = `
  const say = (MessageId, Values = {}) => parent.postMessage(JSON.stringify({ MessageId, Values }), "*");
  addEventListener("message", (e) => { if (String(e.data).includes("Host_PostmessageReady")) document.body.append("bereit"); });
  const close = document.body.appendChild(document.createElement("button"));
  close.textContent = "Schließen im Editor";
  close.onclick = () => say("UI_Close");
  say("App_LoadingStatus", { Status: "Frame_Ready" });`;
let office: FakeOfficeServer;
test.beforeAll(async () => {
  office = await fakeOfficeServer({ keys, editor: EDITOR });
});
test.afterAll(async () => {
  await office.close();
});

async function setup(page: Page) {
  // A step that hangs says which one, long before the test's own limit.
  page.context().setDefaultTimeout(15_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const folder = async (title: string) => (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title })).id as string;
  const upload = async (pageId: string, name: string, text: string) => {
    const response = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId, file: { name, mimeType: DOCX, buffer: await docx([{ text }]) } } });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string; url: string };
  };
  const useOffice = (address: string) => command({ action: "admin.settings", settings: { officeServerUrl: address } });
  await command({ action: "profile.onboarded" });
  return { command, folder, upload, useOffice };
}
type Given = { form: { access_token: string; access_token_ttl: string }; source: string };
const editorFrame = async (tab: Page): Promise<Frame> => {
  await expect.poll(() => tab.frames().some((f) => f.url().startsWith(office.url)), { timeout: 20_000 }).toBe(true);
  return tab.frames().find((f) => f.url().startsWith(office.url))!;
};
const given = async (tab: Page) => (await (await editorFrame(tab)).evaluate(() => (window as unknown as { given: unknown }).given)) as Given;
// What the office server asks Flowplan, signed as it signs.
async function wopi({ source, form }: Given, { method = "GET", path = "", headers = {}, body }: { method?: string; path?: string; headers?: Record<string, string>; body?: Buffer } = {}) {
  const url = `${source}${path}?access_token=${encodeURIComponent(form.access_token)}`;
  return await fetch(url, { method, headers: { ...proofHeaders(url, form.access_token, keys), ...headers }, ...(body ? { body: new Uint8Array(body) } : {}) });
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
async function openFrom(page: Page, name: string, item: string) {
  await page.getByRole("button", { name: `Aktionen für ${name}` }).click();
  const [tab] = await Promise.all([page.context().waitForEvent("page"), page.getByRole("menuitem", { name: item, exact: true }).click()]);
  return tab;
}

test("the address: tested and saved in the settings; without one nothing is offered", async ({ page }, info) => {
  test.setTimeout(90_000);
  const { command, folder, upload, useOffice } = await setup(page);
  await useOffice("");
  // Without Flowplan's own editors either (tests/browser/office-slides.spec.ts and the like).
  await command({ action: "admin.settings", settings: { officeEditors: false } });
  const id = await folder(`Ohne Office ${info.project.name}${Date.now()}`);
  await upload(id, "Brief.docx", "Hallo");
  await page.goto(`/#page=${id}`);
  await page.getByRole("button", { name: "Aktionen für Brief.docx" }).click();
  await expect(page.getByRole("menuitem", { name: "Herunterladen" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Bearbeiten", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Neue Office-Datei" })).toHaveCount(0);

  await page.goto("/#settings/instance/extensions");
  const group = page.locator("#office-server");
  const address = group.locator('input[type="url"]');
  await address.fill(`${office.url}/`);
  await group.getByRole("button", { name: "Verbindung testen" }).click();
  await expect(group.getByText("Collabora Online antwortet.")).toBeVisible();
  await expect(group.getByText("Der Server signiert seine Anfragen, Flowplan prüft sie.")).toBeVisible();
  expect(await fits(page)).toBe(true);
  await group.getByRole("button", { name: "Speichern" }).click();
  await expect(group.getByRole("button", { name: "Speichern" })).toHaveCount(0);
  await page.goto("about:blank");
  await page.goto(`/#page=${id}`);
  await expect(page.getByRole("button", { name: "Neue Office-Datei" })).toBeVisible();
  await useOffice("");
  await command({ action: "admin.settings", settings: { officeEditors: true } });
  await command({ action: "page.delete", pageId: id });
});

test("a file is edited in a tab of its own, by two people, and becomes one version", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const { command, folder, upload, useOffice } = await setup(page);
  await useOffice(office.url);
  try {
    const errors: string[] = [];
    page.context().on("weberror", (e) => errors.push(e.error().message));
    const id = await folder(`Office ${info.project.name}${Date.now()}`);
    const file = await upload(id, "Brief.docx", "Erste Fassung");
    await page.goto(`/#page=${id}`);
    const tab = await openFrom(page, "Brief.docx", "Bearbeiten");
    await expect(tab.getByRole("heading", { name: "Brief.docx" })).toBeVisible();
    await expect(tab.getByText("Nur lesen", { exact: true })).toHaveCount(0);
    const first = await given(tab);
    // The page listens to the editor and answers it.
    await expect((await editorFrame(tab)).getByText("bereit")).toBeVisible();
    expect(first.source).toBe(`${origin}/api/wopi/files/${file.id}`);
    expect(tab.url()).not.toContain(first.form.access_token);
    expect(await fits(tab)).toBe(true);
    await tab.screenshot({ path: `test-results/office-editing/editor-${info.project.name}.png` });

    const about = await (await wopi(first)).json();
    expect([about.BaseFileName, about.UserCanWrite, about.SupportsLocks]).toEqual(["Brief.docx", true, true]);
    // A second tab has a token of its own.
    const again = await page.context().newPage();
    await again.goto(`/office/${file.id}`);
    const second = await given(again);
    expect(second.form.access_token).not.toBe(first.form.access_token);

    // Saved twice under one lock, by both: one version. Another lock: refused.
    const lock = { "X-WOPI-Lock": "sitzung-1" };
    expect((await wopi(first, { method: "POST", headers: { ...lock, "X-WOPI-Override": "LOCK" } })).status).toBe(200);
    const last = await docx([{ text: "Dritte Fassung" }]);
    const put = { method: "POST", path: "/contents", headers: { ...lock, "X-WOPI-Override": "PUT" } };
    expect((await wopi(first, { ...put, body: await docx([{ text: "Zweite Fassung" }]) })).status).toBe(200);
    expect((await wopi(second, { ...put, body: last })).status).toBe(200);
    const refused = await wopi(second, { ...put, headers: { "X-WOPI-Lock": "andere", "X-WOPI-Override": "PUT" }, body: last });
    expect([refused.status, refused.headers.get("x-wopi-lock")]).toEqual([409, "sitzung-1"]);
    expect((await wopi(first, { method: "POST", headers: { ...lock, "X-WOPI-Override": "UNLOCK" } })).status).toBe(200);
    expect(await (await page.request.get(file.url)).body()).toEqual(last);
    await again.close();

    // Closing in the editor closes the tab; the folder shows two
    // versions (a version's number counts every save of the session).
    const closed = tab.waitForEvent("close");
    await (await editorFrame(tab)).getByRole("button", { name: "Schließen im Editor" }).click();
    await closed;
    await page.getByRole("button", { name: "Aktionen für Brief.docx" }).click();
    await page.getByRole("menuitem", { name: /^Mehr( …)?$/ }).click();
    await page.getByRole("menuitem", { name: "Versionen …" }).click();
    const versions = page.getByRole("dialog", { name: "Versionen" }).getByRole("listitem");
    await expect(versions).toHaveCount(2);
    await expect(versions.first()).toContainText("Aktuell");
    await expect(versions.last()).toContainText("Version 1");

    // Signed out, the token is worth nothing any more.
    const other = await visitor(browser, page);
    await other.goto(`/office/${file.id}`);
    const third = await given(other);
    expect((await wopi(third)).status).toBe(200);
    await other.request.post("/api/auth/logout", { headers: { origin } });
    expect((await wopi(third)).status).toBe(401);
    await other.context().close();
    expect(errors).toEqual([]);
    await command({ action: "page.delete", pageId: id });
  } finally {
    await useOffice("");
  }
});

// The phone apps have one window: a new tab loads in it, and it cannot close.
test("in a window that cannot close, both ways to close lead back to the folder (#1891)", async ({ page }, info) => {
  test.setTimeout(90_000);
  const { command, folder, upload, useOffice } = await setup(page);
  await useOffice(office.url);
  try {
    const id = await folder(`Zurück ${info.project.name}${Date.now()}`);
    await upload(id, "Brief.docx", "Hallo");
    await page.addInitScript(() => {
      window.close = () => {};
      window.open = (url) => {
        location.assign(String(url));
        return {} as Window;
      };
      // After the page's own listeners, as the app takes over the link.
      window.addEventListener("click", (e) => {
        const link = (e.target as Element | null)?.closest?.<HTMLAnchorElement>('a[target="_blank"]');
        if (!link) return;
        e.preventDefault();
        location.assign(link.href);
      });
    });
    await page.goto(`/#page=${id}`);
    const inFolder = async () => {
      await expect(page.getByRole("button", { name: "Aktionen für Brief.docx" })).toBeVisible({ timeout: 20_000 });
      expect(new URL(page.url()).hash).toBe(`#page=${id}`);
    };
    const shown = () => expect(page.getByRole("heading", { name: "Brief.docx" })).toBeVisible({ timeout: 20_000 });

    // From the menu, closed in the editor.
    await page.getByRole("button", { name: "Aktionen für Brief.docx" }).click();
    await page.getByRole("menuitem", { name: "Bearbeiten", exact: true }).click();
    await shown();
    await (await editorFrame(page)).getByRole("button", { name: "Schließen im Editor" }).click();
    await inFolder();

    // From the preview, closed in Flowplan's bar.
    await page.getByRole("link", { name: "Brief.docx" }).click();
    await page.getByRole("dialog", { name: "Brief.docx" }).getByRole("link", { name: "Brief.docx bearbeiten" }).click();
    await shown();
    await page.locator(".office-page-bar").getByRole("button", { name: "Schließen" }).click();
    await inFolder();
    await command({ action: "page.delete", pageId: id });
  } finally {
    await useOffice("");
  }
});

// The same account in a browser of its own.
async function visitor(browser: Browser, page: Page) {
  const context = await browser.newContext({ baseURL: origin, locale: "de-DE", viewport: page.viewportSize() });
  await context.request.post("/api/auth/demo", { headers: { origin } });
  return await context.newPage();
}

test("a new file in the folder; Edit in the preview and below the card in a document", async ({ page }, info) => {
  test.setTimeout(120_000);
  const { command, folder, upload, useOffice } = await setup(page);
  await useOffice(office.url);
  try {
    const id = await folder(`Neu ${info.project.name}${Date.now()}`);
    await page.goto(`/#page=${id}`);
    await page.getByRole("button", { name: "Neue Office-Datei" }).click();
    await page.getByRole("menuitem", { name: "Tabelle" }).click();
    const name = page.getByRole("dialog").getByRole("textbox");
    await expect(name).toHaveValue("Neue Tabelle");
    await name.fill("Kosten");
    const [tab] = await Promise.all([page.context().waitForEvent("page"), page.getByRole("dialog").getByRole("button", { name: "Erstellen" }).click()]);
    await expect(tab.getByRole("heading", { name: "Kosten.xlsx" })).toBeVisible();
    const about = await (await wopi(await given(tab))).json();
    expect(about.BaseFileName).toBe("Kosten.xlsx");
    await tab.close();
    await expect(page.getByRole("link", { name: "Kosten.xlsx" })).toBeVisible();

    const file = await upload(id, "Brief.docx", "Hallo aus dem Brief");
    await page.reload();
    await page.getByRole("link", { name: "Brief.docx" }).click();
    const viewer = page.getByRole("dialog", { name: "Brief.docx" });
    await expect(viewer.getByRole("link", { name: "Brief.docx bearbeiten" })).toHaveAttribute("href", `/office/${file.id}`);
    expect(await fits(page)).toBe(true);
    await page.keyboard.press("Escape");

    // Dropped into a document: the card with "Bearbeiten" below it.
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const text = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Text ${info.project.name}${Date.now()}`, kind: "document" });
    await page.goto(`/#page=${text.id}`);
    const editor = page.locator(".page-content .ProseMirror").first();
    await expect(editor).toBeVisible({ timeout: 20_000 });
    await editor.evaluate((el, data) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(data.content), (c) => c.charCodeAt(0))], "Notiz.docx", { type: data.type }));
      const box = el.getBoundingClientRect();
      const at = { clientX: box.left + 20, clientY: box.bottom - 10, bubbles: true, cancelable: true, dataTransfer: transfer };
      el.dispatchEvent(new DragEvent("dragover", at));
      el.dispatchEvent(new DragEvent("drop", at));
    }, { content: (await docx([{ text: "Notiz" }])).toString("base64"), type: DOCX });
    const link = editor.getByRole("link", { name: "Notiz.docx bearbeiten" });
    await expect(link).toBeVisible({ timeout: 20_000 });
    const [opened] = await Promise.all([page.context().waitForEvent("page"), link.click()]);
    await expect(opened.getByRole("heading", { name: "Notiz.docx" })).toBeVisible();
    await opened.close();
    await command({ action: "page.delete", pageId: text.id });
    await command({ action: "page.delete", pageId: id });
  } finally {
    await useOffice("");
  }
});
