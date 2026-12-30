import { test, expect } from "@playwright/test";

// #1960: a thumbnail of the image library that does not load shows the
// picture's title instead of a broken image, can still be chosen, and is
// asked for again with "Vorschaubilder neu laden" – only the missing ones.
// The library's answers come from here, no provider is asked.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");

test("missing previews in the image library: titles instead of broken images, loaded again on request (#1960)", async ({ page }, info) => {
  test.setTimeout(90_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Bildbibliothek ${info.project.name} ${Date.now()}` });
  await command({ action: "page.update", pageId: p.id, patch: { cover: "#cdded8" } });

  const titles = ["Bergsee", "Nebel im Tal", "Alter Hafen"];
  const photos = titles.map((alt, i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`,
    width: 3,
    height: 2,
    alt,
    color: "",
    thumbnail: `/api/image-library/thumb?src=${i}`,
    credit: { provider: "openverse", author: `Person ${i}`, authorUrl: "", sourceUrl: "", title: alt, license: "CC BY 2.0", licenseUrl: "" },
  }));
  let answering = false;
  const asked: string[] = [];
  const imported: unknown[] = [];
  await page.route("**/api/image-library/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/status")) return route.fulfill({ json: { enabled: true, provider: "openverse" } });
    if (url.pathname.endsWith("/search")) return route.fulfill({ json: { provider: "openverse", photos, page: 1, more: false } });
    if (url.pathname.endsWith("/import")) {
      imported.push(route.request().postDataJSON().photoId);
      return route.fulfill({ status: 502, json: { error: "Die Bildbibliothek hat nicht geantwortet." } });
    }
    const src = url.searchParams.get("src")!;
    asked.push(src);
    // The first one always loads, the others only after the retry.
    return src === "0" || answering ? route.fulfill({ contentType: "image/png", body: png }) : route.fulfill({ status: 502, json: { error: "" } });
  });

  await page.goto(`/#page=${p.id}`);
  await page.getByRole("button", { name: "Cover ändern", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Cover auswählen", exact: true });
  await dialog.getByRole("tab", { name: "Bildbibliothek", exact: true }).click();
  const list = dialog.getByRole("list", { name: "Fotos", exact: true });
  await list.scrollIntoViewIfNeeded();
  await expect(list.locator(".cover-library-missing")).toHaveText(["Nebel im Tal", "Alter Hafen"]);
  await expect(list.locator("img")).toHaveCount(1);
  await expect(dialog.getByText("Nicht alle Vorschaubilder konnten geladen werden.")).toBeVisible();
  await info.attach("missing-previews", { body: await dialog.screenshot(), contentType: "image/png" });

  // Without its preview a picture can still be chosen.
  await list.getByRole("button", { name: /^Alter Hafen/ }).click();
  await expect.poll(() => imported).toEqual([photos[2].id]);

  answering = true;
  asked.length = 0;
  const retry = dialog.getByRole("button", { name: "Vorschaubilder neu laden", exact: true });
  await retry.click();
  await expect(list.locator("img")).toHaveCount(3);
  await expect(list.locator(".cover-library-missing")).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  await expect.poll(() => list.locator("img").evaluateAll((all) => all.every((img) => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
  expect([...asked].sort()).toEqual(["1", "2"]);
});
