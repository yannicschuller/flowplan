import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Administration → Überwachung → Server with several processes on one host
// (FLOWPLAN_PROCESSES, lib/server-metrics.ts): every process with its memory
// in a table – the one that answered live, the others from their latest
// row – the container once, and the "Flowplan belegt …" line of the live
// panel saying that it is all processes together. The test server is a
// single process (host ''); two more processes of its host are seeded as
// rows the way they write them.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const MB = 1024 * 1024;

const db = () => {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  return d;
};
async function signIn(page: Page) {
  const d = db();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `monitoring-processes:${uid}`, "Ada Admin", `${uid}@example.test`, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  d.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.setItem("flowplan-offline-offer", "never");
    } catch {}
  });
}
function seed() {
  const d = db();
  const at = Math.floor(Date.now() / 60_000) * 60_000;
  const insert = d.prepare(
    `INSERT INTO metrics_server(at,instance,host,process_index,pid,uptime_s,wall_ms,cpu_us,cpu_limit,cpu_limited,rss,mem_limit,mem_limited,cgroup_mem,heap_used,heap_total,external_mem,array_buffers,documents,connections,streams,elu,areas)
     VALUES(?,?,'',?,?,?,60000,3000000,4000,0,?,?,0,NULL,?,?,?,?,0,?,0,100,'{}') ON CONFLICT(at,instance) DO NOTHING`,
  );
  insert.run(at, "e2e-processes-p2", 2, 40002, 7200, 1260 * MB, 8192 * MB, 322 * MB, 361 * MB, 60 * MB, 30 * MB, 3);
  insert.run(at, "e2e-processes-p3", 3, 40003, 5400, 1007 * MB, 8192 * MB, 250 * MB, 300 * MB, 40 * MB, 20 * MB, 1);
  d.close();
}
const unseed = () => {
  const d = db();
  d.prepare("DELETE FROM metrics_server WHERE instance LIKE 'e2e-processes-%'").run();
  d.close();
};

test.beforeEach(() => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
});

test("server details: a row per process with its memory, the container once, the live line says what it counts", async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === "mobile";
  seed();
  try {
    await signIn(page);
    await page.goto(`${origin}/#settings/instance/monitoring/server`);
    const card = page.getByRole("region", { name: "Server", exact: true });
    await expect(card).toBeVisible({ timeout: 30_000 });
    const table = card.locator('table[aria-label="Prozesse und ihr Arbeitsspeicher"]');
    await expect(table).toBeVisible();
    const rows = table.locator("tbody tr");
    await expect(rows).toHaveCount(3);
    // This process first (live), then process 2 and 3 from their rows.
    await expect(rows.nth(0)).toContainText("dieser");
    await expect(rows.nth(1)).toContainText("Nr. 2 · weiterer");
    await expect(rows.nth(1)).toContainText("40002");
    await expect(rows.nth(1)).toContainText(/1[,.]2\s?GB/);
    // Heap used / reserved, and RSS without the heap and buffers (1260 − 361 − 60 MB).
    await expect(rows.nth(1)).toContainText(/322\s?MB \/ 361\s?MB/);
    await expect(rows.nth(1)).toContainText(/839\s?MB/);
    await expect(rows.nth(2)).toContainText("Nr. 3 · weiterer");
    if (!phone) {
      await expect(table.locator("thead")).toContainText("Nativ/Laufzeit");
      await expect(rows.nth(1)).toContainText("2 Std.");
    }
    // The sentence names the processes together and this one apart – not
    // "Programmcode und Laufzeit" as if it were all of Flowplan.
    const finding = card.locator(".mon-finding");
    await expect(finding).toContainText(/die 3 Prozesse belegen zusammen/);
    await expect(finding).toContainText(/Dieser Prozess \(/);
    await expect(finding).not.toContainText("Programmcode und Laufzeit");
    await expect(card.getByRole("heading", { name: /^Was den Arbeitsspeicher dieses Prozesses belegt/ })).toBeVisible();
    await expect(card.getByText(/alle Prozesse zusammen \(RSS\)/)).toBeVisible();
    // The live panel's line: all processes together (and the container, where there is one).
    await page.goto("about:blank");
    await page.goto(`${origin}/#settings/instance`);
    const people = page.getByRole("region", { name: "Instanz auf einen Blick" }).locator('[data-panel="people"]');
    await expect(people).toContainText(/Flowplan belegt .+ Arbeitsspeicher \(.*\d Prozesse zusammen/, { timeout: 30_000 });
  } finally {
    unseed();
  }
});
