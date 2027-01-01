import { test, expect, type Locator, type Page } from "@playwright/test";
import { stlCube } from "../helpers/model-fixtures";

// The 3D viewer's view cube and dimension lines (#791): the cube in the
// stage's top right corner replaces the Front/Top/Side/Iso buttons; a face
// or corner of it turns the camera there, the View menu and the keys 1–6
// and 0 do the same from the keyboard. "Maße" draws the bounding box's
// edges as dimension lines with their values.

async function openCube(page: Page, project: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    if (!response.ok()) throw new Error(await response.text());
    return response.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Würfel ${project} ${Date.now()}`, kind: "document" });
  const response = await page.request.post("/api/upload", {
    headers: { origin },
    multipart: { pageId: p.id, file: { name: "Würfel.stl", mimeType: "application/octet-stream", buffer: stlCube(20) } },
  });
  expect(response.ok()).toBe(true);
  const { url } = (await response.json()) as { url: string };
  const data = await (await page.request.get(`/api/pages/${p.id}`)).json();
  const { htmlState } = await import("../../lib/document-server");
  await command({
    action: "document.sync",
    workspaceId: boot.workspace.id,
    pageId: p.id,
    generation: data.generation,
    update: Buffer.from(htmlState(`<p>Teil:</p><div data-model="${url}" data-title="Würfel.stl" class="model-block"><a href="${url}">Würfel.stl</a></div>`)).toString("base64"),
  });
  await page.goto(`/#page=${p.id}`);
  const card = page.getByLabel("Dokumentinhalt", { exact: true }).getByRole("button", { name: /^Würfel\.stl .*Im 3D-Viewer öffnen$/ });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  const viewer = page.getByRole("dialog", { name: "Würfel.stl" });
  await expect(viewer.locator(".viewer3d-size")).toHaveText("20 × 20 × 20 mm", { timeout: 20_000 });
  return viewer;
}

async function press(target: Locator, mobile: boolean) {
  if (mobile) await target.tap();
  else await target.click();
}

test("the view cube turns the camera, the View menu and keys do the same, Maße shows the dimensions", async ({ page }, info) => {
  test.setTimeout(90_000);
  const mobile = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const viewer = await openCube(page, info.project.name);
  const canvas = viewer.locator("canvas.viewer3d-canvas");
  await expect(canvas).toHaveAttribute("data-view", "iso");

  // The toolbar: no Front/Top/Side/Iso buttons any more; home, fit and the View menu.
  const toolbar = viewer.getByRole("toolbar", { name: "3D-Ansicht" });
  for (const name of ["Vorne", "Oben", "Seite", "Iso"]) await expect(toolbar.getByRole("button", { name, exact: true })).toHaveCount(0);
  await expect(toolbar.locator(".viewer3d-view")).toHaveCount(0);
  await expect(toolbar.getByRole("button", { name: "Startansicht" })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Einpassen" })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Ansicht", exact: true })).toHaveAttribute("aria-haspopup", "menu");

  // The cube: in the stage's top right corner, hidden from screen readers,
  // clear of the bottom bar.
  const cube = viewer.locator(".viewcube");
  await expect(cube).toBeVisible();
  await expect(cube).toHaveAttribute("aria-hidden", "true");
  const stage = (await viewer.locator(".viewer3d-stage").boundingBox())!;
  const box = (await cube.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width);
  expect(box.x).toBeGreaterThan(stage.x + stage.width / 2);
  expect(box.y).toBeGreaterThanOrEqual(stage.y);
  expect(box.y + box.height).toBeLessThan(stage.y + stage.height / 3);
  // The cube itself (the box leaves room for it turned): small on a phone.
  const edge = await cube.locator(".viewcube-body").evaluate((el) => (el as HTMLElement).offsetWidth);
  expect(edge).toBeLessThanOrEqual(mobile ? 60 : 80);
  expect(box.width).toBeLessThanOrEqual(edge * 1.8);
  const viewport = page.viewportSize()!;
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  // Its faces are named in the reader's language.
  await expect(cube.locator(".viewcube-face.is-top .viewcube-label")).toHaveText("Oben");
  await expect(cube.locator(".viewcube-face.is-bottom .viewcube-label")).toHaveText("Unten");
  await expect(cube.locator(".viewcube-face.is-back .viewcube-label")).toHaveText("Hinten");
  // It turns with the camera: the rotation is set from script.
  const transform = () => cube.locator(".viewcube-body").evaluate((el) => getComputedStyle(el).transform);
  const isoTransform = await transform();
  expect(isoTransform).toMatch(/^matrix3d\(/);

  // A face: the top.
  await press(cube.locator(".viewcube-face.is-top .viewcube-cell.is-face"), mobile);
  await expect(canvas).toHaveAttribute("data-view", "top");
  await expect(cube).toHaveAttribute("data-view", "top");
  await expect.poll(transform).not.toBe(isoTransform);
  // Seen from above, the top face fills the cube.
  await expect
    .poll(async () => {
      const face = (await cube.locator(".viewcube-face.is-top").boundingBox())!;
      return Math.round(face.width) >= edge - 2 && Math.round(face.height) >= edge - 2;
    })
    .toBe(true);

  // A corner of the top face: back left top.
  await press(cube.locator(".viewcube-face.is-top .viewcube-cell[data-view='back-left-top']"), mobile);
  await expect(canvas).toHaveAttribute("data-view", "back-left-top");

  // The keyboard: 1 front, 6 bottom, 0 home (iso).
  await canvas.focus();
  await page.keyboard.press("1");
  await expect(canvas).toHaveAttribute("data-view", "front");
  await page.keyboard.press("6");
  await expect(canvas).toHaveAttribute("data-view", "bottom");
  await page.keyboard.press("0");
  await expect(canvas).toHaveAttribute("data-view", "iso");

  const viewButton = toolbar.getByRole("button", { name: "Ansicht", exact: true });
  if (mobile) {
    // The View menu on a phone: a sheet at the bottom, over the viewer.
    await viewButton.tap();
    const sheet = page.getByRole("dialog", { name: "Ansicht", exact: true });
    await expect(sheet.getByRole("menuitemradio")).toHaveText(["Vorne", "Hinten", "Links", "Rechts", "Oben", "Unten", "Isometrisch"]);
    await expect(sheet.getByRole("menuitemradio", { name: "Isometrisch" })).toBeChecked();
    await expect
      .poll(async () => {
        const at = (await sheet.boundingBox())!;
        return Math.round(at.y + at.height);
      })
      .toBe(viewport.height);
    await sheet.getByRole("menuitemradio", { name: "Hinten" }).tap();
    await expect(sheet).toHaveCount(0);
  } else {
    // From the keyboard: Enter opens it on the current view, arrows move,
    // Enter chooses, the focus returns to the button.
    await viewButton.focus();
    await page.keyboard.press("Enter");
    const menu = viewer.getByRole("menu", { name: "Ansicht", exact: true });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitemradio")).toHaveText(["Vorne1", "Hinten2", "Links3", "Rechts4", "Oben5", "Unten6", "Isometrisch0"]);
    await expect(menu.getByRole("menuitemradio", { name: "Isometrisch" })).toBeFocused();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitemradio", { name: "Hinten" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    await expect(viewButton).toBeFocused();
  }
  await expect(canvas).toHaveAttribute("data-view", "back");
  await expect(cube.locator(".viewcube-face.is-back .viewcube-label")).toBeVisible();

  // Maße: three labels with the edges of the bounding box from the bar below.
  await page.keyboard.press("0");
  await expect(canvas).toHaveAttribute("data-view", "iso");
  const dimensionsButton = toolbar.getByRole("button", { name: "Maße" });
  await expect(dimensionsButton).toHaveAttribute("aria-pressed", "false");
  await expect(viewer.locator(".viewer3d-dimension")).toHaveCount(0);
  await press(dimensionsButton, mobile);
  await expect(dimensionsButton).toHaveAttribute("aria-pressed", "true");
  const labels = viewer.locator(".viewer3d-dimension");
  await expect(labels).toHaveCount(3);
  const bar = (await viewer.locator(".viewer3d-size").textContent())!;
  const values = bar.replace(" mm", "").split(" × ").map((v) => `${v} mm`);
  await expect(labels).toHaveText(values);
  await expect(viewer.locator(".viewer3d-dimension[data-axis='width']")).toBeVisible();
  await expect(viewer.locator(".viewer3d-dimension[data-axis='depth']")).toBeVisible();
  await expect(viewer.locator(".viewer3d-dimension[data-axis='height']")).toBeVisible();
  // Placed on the stage, apart from each other, clear of the cube.
  const placed = await labels.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
  for (const r of placed) {
    expect(r.x).toBeGreaterThanOrEqual(stage.x);
    expect(r.x + r.width).toBeLessThanOrEqual(stage.x + stage.width);
    expect(r.y).toBeGreaterThanOrEqual(stage.y);
    expect(r.y + r.height).toBeLessThanOrEqual(stage.y + stage.height);
    expect(r.x > box.x + box.width || r.x + r.width < box.x || r.y > box.y + box.height || r.y + r.height < box.y).toBe(true);
  }
  for (let i = 0; i < placed.length; i++)
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i],
        b = placed[j];
      expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
    }
  // The labels follow the view: from straight above the height is seen
  // end-on and its label goes.
  const before = await labels.first().boundingBox();
  await page.keyboard.press("5");
  await expect(canvas).toHaveAttribute("data-view", "top");
  await expect(viewer.locator(".viewer3d-dimension[data-axis='height']")).toBeHidden();
  await expect(viewer.locator(".viewer3d-dimension[data-axis='width']")).toBeVisible();
  expect(await labels.first().boundingBox()).not.toEqual(before);
  // Together with measuring and wireframe.
  await press(toolbar.getByRole("button", { name: "Drahtgitter" }), mobile);
  await press(toolbar.getByRole("button", { name: "Messen" }), mobile);
  await expect(labels).toHaveCount(3);
  await press(toolbar.getByRole("button", { name: "Messen" }), mobile);
  await press(dimensionsButton, mobile);
  await expect(labels).toHaveCount(0);
  await expect(dimensionsButton).toHaveAttribute("aria-pressed", "false");
  expect(errors).toEqual([]);
});
