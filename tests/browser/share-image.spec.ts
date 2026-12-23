import { test, expect } from "@playwright/test";

// #1547: the preview image of a published page without a cover, as a
// messenger fetches it from the running build (its fonts are read from the
// image's files), and the general one of the app.
test("a published page names a drawn preview image that ends with a password (#1547)", async ({ page, playwright }, info) => {
  test.skip(info.project.name !== "desktop", "No interface: one run is enough.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const created = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Sommerfest", kind: "document" });
  await command({ action: "page.publish", pageId: created.id, enabled: true, includeChildren: false });
  const token = (await (await page.request.get(`/api/pages/${created.id}`)).json()).page.public_token as string;

  // Without a session, like a messenger.
  const visitor = await playwright.request.newContext({ baseURL: origin });
  const image = async () => {
    const html = await (await visitor.get(`/share/${token}`)).text();
    const address = /property="og:image" content="([^"]+)"/.exec(html)?.[1].replaceAll("&amp;", "&") ?? "";
    return new URL(address, origin);
  };
  const drawn = await image();
  expect(drawn.pathname).toBe(`/api/share/${token}/share-image/${created.id}`);
  const answer = await visitor.get(drawn.pathname + drawn.search);
  expect(answer.status(), await answer.text()).toBe(200);
  expect(answer.headers()["content-type"]).toBe("image/png");
  const png = await answer.body();
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);

  await command({ action: "publication.protect", pageId: created.id, password: "geheim-123" });
  expect((await visitor.get(drawn.pathname + drawn.search)).status()).toBe(401);
  const general = await image();
  expect(general.pathname).toBe("/opengraph-image");
  const app = await visitor.get(general.pathname + general.search);
  expect(app.headers()["content-type"]).toBe("image/png");
  await visitor.dispose();
});
