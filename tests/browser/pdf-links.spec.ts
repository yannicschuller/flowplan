import { test, expect, type Page } from "@playwright/test";
import { linkedPdf } from "../helpers/pdf-links";

// Links and the outline of imported PDFs (#813, lib/pdf-links.ts,
// components/pdf-links.tsx), with a PDF made at test time
// (tests/helpers/pdf-links.ts): in the PDF viewer an internal link jumps
// to its page, an external one asks first, the contents list jumps; a
// notebook made from the PDF takes the outline into its contents and its
// links jump to the sheet of the page – with the lasso in hand, not with
// the pen.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    if (!response.ok()) throw new Error(await response.text());
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = async (title: string, kind: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind })).id as string;
  return { boot, command, create };
}

test("PDF viewer: internal links jump, external links ask, the contents list jumps", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command, create } = await setup(page);
  const id = await create(`PDF-Links ${info.project.name} ${Date.now()}`, "document");
  const uploaded = await page.request.post("/api/upload", {
    headers: { origin },
    multipart: { pageId: id, file: { name: "Planer.pdf", mimeType: "application/pdf", buffer: Buffer.from(await linkedPdf()) } },
  });
  const { url } = await uploaded.json();
  const data = await (await page.request.get(`/api/pages/${id}`)).json();
  const { htmlState } = await import("../../lib/document-server");
  await command({
    action: "document.sync",
    workspaceId: boot.workspace.id,
    pageId: id,
    generation: data.generation,
    update: Buffer.from(htmlState(`<div data-pdf="${url}" data-title="Planer.pdf" class="pdf-block"><a href="${url}">Planer.pdf</a></div>`)).toString("base64"),
  });
  await page.goto(`/#page=${id}`);
  const card = page.getByLabel("Dokumentinhalt", { exact: true }).getByRole("button", { name: "PDF „Planer.pdf“ öffnen" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  const viewer = page.getByRole("dialog", { name: "Planer.pdf" });
  await expect(viewer).toBeVisible();
  const pageOne = viewer.locator('.pdf-page-wrap[data-page="1"]');
  const pageThree = viewer.locator('.pdf-page-wrap[data-page="3"]');

  // Only the four links that may be followed are there (no JavaScript,
  // launch, file or credential links).
  await expect(pageOne.locator(".pdf-link")).toHaveCount(4, { timeout: 15_000 });
  await expect(pageThree).not.toBeInViewport({ ratio: 0.3 });
  await pageOne.getByRole("button", { name: "Zu Seite 3" }).click();
  await expect(pageThree).toBeInViewport({ ratio: 0.3 });

  // External: a question first; the link opens without opener or referrer.
  await viewer.locator(".pdf-viewer-pages-area").evaluate((el) => el.scrollTo({ top: 0 }));
  await pageOne.getByRole("button", { name: "Link öffnen: example.com" }).click();
  const question = page.getByRole("alertdialog", { name: "Link öffnen: example.com?" });
  await expect(question).toBeVisible();
  const open = question.getByRole("link", { name: "Öffnen" });
  await expect(open).toHaveAttribute("href", "https://example.com/hilfe");
  await expect(open).toHaveAttribute("rel", "noopener noreferrer nofollow");
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(question.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  // Escape cancels the question, the viewer stays.
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(viewer).toBeVisible();
  await pageOne.getByRole("button", { name: "Link öffnen: info@example.com" }).click();
  await expect(page.getByRole("alertdialog", { name: "E-Mail schreiben an info@example.com?" })).toBeVisible();
  await page.getByRole("alertdialog").getByRole("button", { name: "Abbrechen" }).click();

  // The contents: nested, a tap jumps.
  if (info.project.name === "mobile") {
    await viewer.getByRole("button", { name: "Weitere Aktionen" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Inhalt" }).click();
  } else await viewer.getByRole("button", { name: "Inhalt" }).click();
  const contents = viewer.getByRole("navigation", { name: "Inhalt" });
  await expect(contents.getByRole("button")).toHaveText(["Kapitel 11", "Abschnitt 1.12", "Kapitel 22", "Anhang3", "Anhang A3"]);
  await viewer.locator(".pdf-viewer-pages-area").evaluate((el) => el.scrollTo({ top: 0 }));
  await expect(pageThree).not.toBeInViewport({ ratio: 0.3 });
  await contents.getByRole("button", { name: /^Anhang A/ }).click();
  await expect(pageThree).toBeInViewport({ ratio: 0.3 });

  // While annotating, the pen has the page: the links take no taps.
  if (await viewer.getByRole("button", { name: "Anmerken" }).isVisible()) {
    await viewer.getByRole("button", { name: "Anmerken" }).click();
    await expect(pageOne.locator(".pdf-links")).not.toHaveClass(/is-active/);
  }
  expect(errors).toEqual([]);
});

test("notebook from a PDF: the outline becomes its contents, links jump to the sheet of the page", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { create } = await setup(page);
  const id = await create(`Lehrbuch ${info.project.name} ${Date.now()}`, "notebook");
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".notebook-sheet")).toHaveCount(1, { timeout: 30_000 });
  const controls = page.getByRole("toolbar", { name: "Notizbuch" });
  await controls.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "PDF einfügen …" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "PDF wählen …" }).click();
  await (await chooser).setFiles({ name: "Lehrbuch.pdf", mimeType: "application/pdf", buffer: Buffer.from(await linkedPdf()) });
  const sheets = page.locator(".notebook-sheet");
  await expect(sheets).toHaveCount(3, { timeout: 20_000 });

  // Stored with the notebook: the outline on the sheets of its pages.
  const data = await (await page.request.get(`/api/pages/${id}`)).json();
  const ids = data.notebook.sheets.map((s: { id: string }) => s.id);
  expect(data.notebook.outline.map((e: { sheet: string; title: string; level: number }) => [ids.indexOf(e.sheet), e.title, e.level])).toEqual([
    [0, "Kapitel 1", 0],
    [1, "Abschnitt 1.1", 1],
    [1, "Kapitel 2", 0],
    [2, "Anhang", 0],
    [2, "Anhang A", 1],
  ]);

  // The "Inhalt" tab shows it; a tap jumps to the sheet.
  await controls.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "Inhaltsverzeichnis" }).click();
  const tab = page.getByRole("tab", { name: "Inhalt" });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  const entries = page.locator(".notebook-outline-list .notebook-outline-open");
  await expect(entries).toHaveCount(5);
  // Alt and an arrow to the side nest an entry, and do not leave the page.
  const chapter = page.locator(".notebook-outline-entry", { hasText: "Kapitel 2" });
  await expect(chapter).toHaveClass(/level-0/);
  await chapter.locator(".notebook-outline-open").press("Alt+ArrowRight");
  await expect(chapter).toHaveClass(/level-1/);
  await chapter.locator(".notebook-outline-open").press("Alt+ArrowLeft");
  await expect(chapter).toHaveClass(/level-0/);
  expect(page.url()).toContain(`page=${id}`);
  await entries.filter({ hasText: "Anhang A" }).click();
  await expect(sheets.nth(2)).toBeInViewport({ ratio: 0.3 });
  if (await tab.isVisible()) await page.keyboard.press("Escape");
  await expect(tab).toHaveCount(0);

  // Back at the first sheet. With the pen in hand the links take no taps.
  await page.locator(".notebook-scroll").evaluate((el) => el.scrollTo({ top: 0 }));
  const links = sheets.nth(0).locator(".pdf-links");
  await expect(links.locator(".pdf-link")).toHaveCount(4, { timeout: 15_000 });
  await expect(links).not.toHaveClass(/is-active/);
  // With the lasso they do: to the sheet made from page 3.
  const tools = page.getByRole("toolbar", { name: "Schreibwerkzeuge" });
  await tools.getByRole("radio", { name: "Lasso", exact: true }).click();
  await expect(links).toHaveClass(/is-active/);
  await expect(sheets.nth(2)).not.toBeInViewport({ ratio: 0.3 });
  await links.getByRole("button", { name: "Zu Seite 3" }).click();
  await expect(sheets.nth(2)).toBeInViewport({ ratio: 0.3 });
  // An external link asks first.
  await page.locator(".notebook-scroll").evaluate((el) => el.scrollTo({ top: 0 }));
  await links.getByRole("button", { name: "Link öffnen: example.com" }).click();
  const question = page.getByRole("alertdialog", { name: "Link öffnen: example.com?" });
  await expect(question.getByRole("link", { name: "Öffnen" })).toHaveAttribute("rel", "noopener noreferrer nofollow");
  await question.getByRole("button", { name: "Abbrechen" }).click();
  await expect(question).toHaveCount(0);
  expect(errors).toEqual([]);
});
