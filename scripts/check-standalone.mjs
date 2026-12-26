// db-dialect-scan: sqlite-only file – writes into the checked build's SQLite file.
// Runs the production standalone build like the container does and checks
// health, security defaults, persistence across restarts and a restore from a
// file-level backup. Usage: pnpm run build && pnpm run check:standalone
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { samplePdf } from "../tests/helpers/pdf.ts";

import { copyStandalone } from "./standalone-build.mjs";

const root = process.cwd();
const work = mkdtempSync(join(tmpdir(), "flowplan-standalone-"));
const app = join(work, "app");
copyStandalone(app);
const metricsToken = randomBytes(24).toString("hex");
// Below 3659: fetch refuses that port ("bad port"), whoever listens there.
const port = 3200 + Math.floor(Math.random() * 400);
const origin = `http://127.0.0.1:${port}`;
let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "✔" : "✖"} ${name}${detail ? ` – ${detail}` : ""}`);
  if (!ok) failures++;
};

async function start(dataDir, processes = 1) {
  const child = spawn(process.execPath, [processes > 1 ? "processes.mjs" : "server.js"], {
    cwd: app,
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      FLOWPLAN_DATA_DIR: dataDir,
      APP_URL: origin,
      FLOWPLAN_METRICS_TOKEN: metricsToken,
      // Both halves of the browser specs' switch for the demo sign-in
      // (modules/platform/e2e-build.ts) set at runtime: a normal build has no lookup of
      // FLOWPLAN_E2E_BUILD left and refuses it all the same.
      FLOWPLAN_E2E_BUILD: "1",
      FLOWPLAN_E2E_DEMO: "1",
      ...(processes > 1 && { FLOWPLAN_PROCESSES: String(processes) }),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d, (child.log = log)));
  child.stderr.on("data", (d) => (log += d, (child.log = log)));
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${origin}/api/health`);
      if (r.ok) return child;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error(`Server startete nicht:\n${log}`);
}
const stop = (child) =>
  new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
    child.kill("SIGTERM");
  });

// A session is inserted directly, as OIDC is not configured for this check.
function session(dataDir, groups = []) {
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)").run(
    uid,
    `standalone-check:${uid}`,
    "Standalone Check",
    `${uid}@example.test`,
  );
  db.prepare(
    "INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)",
  ).run(
    createHash("sha256").update(token).digest("hex"),
    uid,
    JSON.stringify(groups),
    Date.now() + 600000,
  );
  db.close();
  return { cookie: `flowplan_session=${token}` };
}

const data = join(work, "data");
try {
  let server = await start(data);
  const health = await (await fetch(`${origin}/api/health`)).json();
  check(
    "Health-Endpunkt",
    health.status === "ok",
    JSON.stringify(health),
  );
  const home = await fetch(`${origin}/`);
  const homeHtml = await home.text();
  check("Startseite ausgeliefert", home.ok && homeHtml.includes("<html"));
  const script = /\/assets\/[^"']+\.js/.exec(homeHtml)?.[0];
  const asset = script && await fetch(`${origin}${script}`);
  check(
    "Statische Assets ausgeliefert",
    asset?.ok && /javascript/.test(asset.headers.get("content-type")),
    script,
  );
  const manifest = await fetch(`${origin}/manifest.webmanifest`);
  check("Öffentliche Dateien", manifest.ok);
  // "Neu in Flowplan" (#223) reads the curated notes from the build.
  check(
    "Versionshinweise im Build",
    existsSync(join(app, "release-notes")) && readdirSync(join(app, "release-notes")).some((n) => n.endsWith(".json")),
  );
  const demo = await fetch(`${origin}/api/auth/demo`, {
    method: "POST",
    headers: { origin },
  });
  check("Kein Demo-Login in Produktion", demo.status === 403, "auch mit FLOWPLAN_E2E_BUILD=1 und FLOWPLAN_E2E_DEMO=1 zur Laufzeit");
  const normalBuild = JSON.parse(readFileSync(join(app, "start-build.json"), "utf8")).e2e === false;
  check("Kein Build für die Browser-Specs", normalBuild);
  const anonymous = await fetch(`${origin}/api/bootstrap`);
  check("API verlangt Anmeldung", anonymous.status === 401);
  // Every answer names its request id (modules/platform/request-context.ts) for the
  // error details; the specs' failing endpoint (modules/platform/e2e-failure.ts) is not
  // in this build.
  check("Antwort mit X-Request-Id", /^[A-Za-z0-9]{12}$/.test(anonymous.headers.get("x-request-id") || ""), anonymous.headers.get("x-request-id"));
  const e2eFail = await fetch(`${origin}/api/e2e/fail?kind=uncaught`);
  check("Kein Test-Fehlerendpunkt in Produktion", e2eFail.status !== 500, String(e2eFail.status));
  const unscraped = await fetch(`${origin}/api/metrics`);
  check("Metriken verlangen Token", unscraped.status === 401);
  const metrics = await fetch(`${origin}/api/metrics`, {
    headers: { authorization: `Bearer ${metricsToken}` },
  });
  check(
    "Prometheus-Metriken",
    metrics.ok && /^flowplan_database_bytes \d+$/m.test(await metrics.text()),
  );

  const { cookie } = session(data);
  const headers = { origin, cookie, "content-type": "application/json" };
  // Normally the OIDC callback creates the first workspace.
  const workspace = await (
    await fetch(`${origin}/api/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "workspace.create", name: "Standalone" }),
    })
  ).json();
  const boot = await (
    await fetch(`${origin}/api/bootstrap?workspace=${workspace.id}`, {
      headers,
    })
  ).json();
  check("Arbeitsbereich angelegt", boot.workspace?.id === workspace.id);
  const created = await (
    await fetch(`${origin}/api/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "page.create",
        workspaceId: boot.workspace.id,
        spaceId: boot.spaces[0].id,
        title: "Standalone-Persistenz",
      }),
    })
  ).json();
  const form = new FormData();
  form.set("pageId", created.id);
  form.set("file", new Blob(["Inhalt"], { type: "text/plain" }), "notiz.txt");
  const upload = await fetch(`${origin}/api/upload`, {
    method: "POST",
    headers: { origin, cookie },
    body: form,
  });
  const file = await upload.json();
  check("Upload gespeichert", upload.ok && !!file.url);

  // PDF text is extracted in the background and becomes searchable.
  const pdfForm = new FormData();
  pdfForm.set("pageId", created.id);
  pdfForm.set(
    "file",
    new Blob([samplePdf(["Kaeltemittelpruefung Standalone"])], {
      type: "application/pdf",
    }),
    "pruefung.pdf",
  );
  const pdfUpload = await fetch(`${origin}/api/upload`, {
    method: "POST",
    headers: { origin, cookie },
    body: pdfForm,
  });
  let pdfFound = false;
  for (let i = 0; pdfUpload.ok && i < 40 && !pdfFound; i++) {
    const hits = await (
      await fetch(
        `${origin}/api/search?workspace=${boot.workspace.id}&q=Kaeltemittelpruefung&kind=file`,
        { headers },
      )
    ).json();
    pdfFound =
      Array.isArray(hits) && hits.some((h) => h.title === "pruefung.pdf");
    if (!pdfFound) await new Promise((r) => setTimeout(r, 500));
  }
  check("PDF-Volltext durchsuchbar", pdfFound);
  // Scanned PDFs are recognised by OCR in the background.
  const scanForm = new FormData();
  scanForm.set("pageId", created.id);
  scanForm.set(
    "file",
    new Blob([readFileSync(join(root, "tests/fixtures/scan.pdf"))], {
      type: "application/pdf",
    }),
    "scan.pdf",
  );
  const scanUpload = await fetch(`${origin}/api/upload`, {
    method: "POST",
    headers: { origin, cookie },
    body: scanForm,
  });
  let scanFound = false;
  for (let i = 0; scanUpload.ok && i < 90 && !scanFound; i++) {
    const hits = await (
      await fetch(
        `${origin}/api/search?workspace=${boot.workspace.id}&q=Wartungsvertrag&kind=file`,
        { headers },
      )
    ).json();
    scanFound = Array.isArray(hits) && hits.some((h) => h.title === "scan.pdf");
    if (!scanFound) await new Promise((r) => setTimeout(r, 1000));
  }
  check("Texterkennung gescannter PDFs", scanFound);
  if (!scanFound) {
    const probe = new DatabaseSync(join(data, "flowplan.sqlite"));
    console.log(
      probe
        .prepare(
          "SELECT f.name,t.status,length(t.text) chars FROM files f LEFT JOIN file_texts t ON t.file_id=f.id",
        )
        .all(),
    );
    probe.close();
    console.log(server.log?.slice(-3000));
  }

  // Exports run in worker threads (modules/platform/worker-pool.ts): the bundled worker
  // chunk (modules/api/workers/job-worker.ts, registered by instrumentation.ts
  // through modules/api/job-worker-start.ts) is part of the build, reads the
  // database on its own connection and gives the files back.
  const word = await fetch(`${origin}/api/export/docx?page=${created.id}`, { headers });
  const wordBytes = Buffer.from(await word.arrayBuffer());
  check("Word-Export (Worker-Thread)", word.ok && wordBytes.subarray(0, 2).toString() === "PK", `${word.status}, ${wordBytes.length} B`);
  const epub = await fetch(`${origin}/api/export/epub?space=${boot.spaces[0].id}`, { headers });
  const epubBytes = Buffer.from(await epub.arrayBuffer());
  check("EPUB-Export eines Bereichs (Worker-Thread)", epub.ok && epubBytes.subarray(30, 38).toString() === "mimetype", `${epub.status}, ${epubBytes.length} B`);
  const markdown = await fetch(`${origin}/api/markdown-export`, {
    method: "POST",
    headers,
    body: JSON.stringify({ spaceId: boot.spaces[0].id, format: "zip", includeSubpages: true }),
  });
  const markdownBytes = Buffer.from(await markdown.arrayBuffer());
  check("Markdown-Export eines Bereichs (Worker-Thread)", markdown.ok && markdownBytes.subarray(0, 2).toString() === "PK", `${markdown.status}, ${markdownBytes.length} B`);
  const workerMetrics = await (await fetch(`${origin}/api/metrics`, { headers: { authorization: `Bearer ${metricsToken}` } })).text();
  const workerJobs = Number(/^flowplan_worker_jobs_total (\d+)$/m.exec(workerMetrics)?.[1] ?? 0);
  check("Exporte liefen in Worker-Threads", workerJobs >= 3, `${workerJobs} Jobs`);
  if (workerJobs < 3) console.log(server.log?.slice(-3000));

  // Graceful stop (modules/platform/cluster/runtime.ts): the server waits for
  // Flowplan's shutdown tasks, then the process ends with 143.
  const stopped = await stop(server);
  check(
    "SIGTERM: Flowplan schließt ab, bevor der Prozess endet (Exit 143)",
    stopped.code === 143 && /Stopping \(SIGTERM\)/.test(server.log || "") && /Stopped after \d+ ms/.test(server.log || ""),
    `exit ${stopped.code ?? stopped.signal}`,
  );
  server = await start(data);
  const again = await fetch(`${origin}/api/pages/${created.id}`, { headers });
  check("Daten bleiben nach Neustart erhalten", again.ok);
  const stored = await fetch(`${origin}${file.url}`, { headers });
  check(
    "Upload nach Neustart lesbar",
    stored.ok && (await stored.text()) === "Inhalt",
  );

  // Whole-instance backup: download, change, restore, restart.
  const admin = session(data, ["flowplan-admins"]);
  const adminHeaders = { origin, cookie: admin.cookie };
  const download = await fetch(`${origin}/api/admin/instance-backup`, {
    headers: adminHeaders,
  });
  const instanceBackup = Buffer.from(await download.arrayBuffer());
  check(
    "Instanzsicherung heruntergeladen",
    download.ok && instanceBackup.length > 1000,
    `${Math.round(instanceBackup.length / 1024)} KB`,
  );
  const later = await (
    await fetch(`${origin}/api/command`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "page.create",
        workspaceId: boot.workspace.id,
        spaceId: boot.spaces[0].id,
        title: "Nach der Instanzsicherung",
      }),
    })
  ).json();
  const staged = await fetch(`${origin}/api/admin/instance-backup`, {
    method: "POST",
    headers: { ...adminHeaders, "content-type": "application/zip" },
    body: instanceBackup,
  });
  const summary = await staged.json();
  check(
    "Instanzsicherung geprüft und vorgemerkt",
    staged.ok && summary.pages >= 1 && summary.files >= 1,
    JSON.stringify(summary),
  );
  await stop(server);
  server = await start(data);
  const afterRestore = await fetch(`${origin}/api/pages/${created.id}`, {
    headers,
  });
  const removed = await fetch(`${origin}/api/pages/${later.id}`, { headers });
  check(
    "Instanz beim Neustart wiederhergestellt",
    afterRestore.ok &&
      removed.status === 404 &&
      readdirSync(data).some((name) => name.startsWith("pre-restore-")),
  );
  await stop(server);

  // Backup: consistent SQLite copy plus uploads, restored into a new directory.
  const backup = join(work, "backup");
  mkdirSync(backup);
  const db = new DatabaseSync(join(data, "flowplan.sqlite"));
  db.exec(
    `VACUUM INTO '${join(backup, "flowplan.sqlite").replaceAll("'", "''")}'`,
  );
  db.close();
  cpSync(join(data, "uploads"), join(backup, "uploads"), { recursive: true });
  server = await start(backup);
  const restored = await fetch(`${origin}/api/pages/${created.id}`, {
    headers,
  });
  const page = restored.ok ? await restored.json() : null;
  check(
    "Wiederherstellung aus Backup",
    page?.page?.title === "Standalone-Persistenz",
  );
  const restoredFile = await fetch(`${origin}${file.url}`, { headers });
  check("Upload im Backup vorhanden", restoredFile.ok);
  await stop(server);

  // Several processes behind the port (FLOWPLAN_PROCESSES=3, processes.mjs
  // as the image starts it, #383): all three answer, a write through one is
  // read through the others, SIGTERM ends them all with 143.
  server = await start(backup, 3);
  const metricsOf = async () => await (await fetch(`${origin}/api/metrics`, { headers: { authorization: `Bearer ${metricsToken}`, connection: "close" } })).text();
  let running = 0;
  for (let i = 0; i < 50 && running !== 3; i++) {
    running = Number(/^flowplan_host_processes_running (\d+)$/m.exec(await metricsOf())?.[1] || 0);
    if (running !== 3) await new Promise((r) => setTimeout(r, 200));
  }
  const answered = new Set();
  // The supervisor counts a forked worker before it finishes bootstrap
  // and starts listening. Wait for a response from every process.
  for (let i = 0; i < 100 && answered.size < 3; i++) {
    const id = /^flowplan_uptime_seconds\{process="(\d+)"\}/m.exec(await metricsOf())?.[1];
    if (id) answered.add(id);
    if (answered.size < 3) await new Promise((r) => setTimeout(r, 100));
  }
  check("Drei Prozesse hinter einem Port", running === 3 && answered.size === 3, `${running} laufen, Antworten von ${[...answered].join(",")}`);
  const renamed = await fetch(`${origin}/api/command`, {
    method: "POST",
    headers: { ...headers, connection: "close" },
    body: JSON.stringify({ action: "page.update", pageId: created.id, patch: { title: "Mehrere Prozesse" } }),
  });
  const titles = [];
  for (let i = 0; i < 6; i++) titles.push((await (await fetch(`${origin}/api/pages/${created.id}`, { headers: { ...headers, connection: "close" } })).json())?.page?.title);
  check("Schreiben in einem Prozess, Lesen in allen", renamed.ok && titles.every((t) => t === "Mehrere Prozesse"), titles.join(" | "));
  const ended = await stop(server);
  check("SIGTERM beendet alle Prozesse", ended.code === 143, JSON.stringify(ended));
} catch (error) {
  console.error(error);
  failures++;
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(
  failures
    ? `${failures} Prüfung(en) fehlgeschlagen.`
    : "Alle Prüfungen erfolgreich.",
);
process.exit(failures ? 1 : 0);
