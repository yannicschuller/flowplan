import { defineConfig } from "@playwright/test";
import { testServers } from "./tests/browser/test-servers";

// Which Chromium runs the specs: Playwright's own (`npx playwright install
// chromium`, as in CI) unless PLAYWRIGHT_CHROMIUM_EXECUTABLE names another
// binary – for machines with a Chromium of their own whose revision does not
// match this Playwright version, e.g.
//   PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium npx playwright test
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;

// Specs import app modules (lib/document-server → sanitize-html, a CommonJS
// package that require()s the ES module htmlparser2). Under Playwright's
// synchronous loader hooks (module.registerHooks(), used where Node has it)
// that require() fails – "request for './Parser.js' is from a module not been
// linked" – while Playwright's asynchronous loader handles it. The test
// workers start after this file is read and inherit the variable; the main
// process registered its loader before, so specs import such modules inside
// the test (`await import(...)`), not at the top of the file.
process.env.PLAYWRIGHT_FORCE_ASYNC_LOADER ??= "1";

// TEST_SERVERS=n: n servers of the specs' production build
// (scripts/build-e2e.mjs), one per worker (tests/browser/test-servers.ts).
// In a worker process this config is read with TEST_PARALLEL_INDEX set, and
// the worker's specs then see its own server's address and data directory.
const servers = testServers();
const own = servers[Number(process.env.TEST_PARALLEL_INDEX)];
if (own) {
  process.env.TEST_BASE_URL = own.origin;
  process.env.FLOWPLAN_DATA_DIR = own.dataDir;
}

// Which browser runs the specs: Chromium, or WebKit (Safari) and Firefox at
// night (other-browsers.yml, the specs of tests/browser/other-browsers.txt).
// The projects keep their names: the specs ask for "desktop" and "mobile".
const browserName = (process.env.TEST_BROWSER || "chromium") as "chromium" | "webkit" | "firefox";
if (!["chromium", "webkit", "firefox"].includes(browserName)) throw new Error(`TEST_BROWSER=${browserName}: chromium, webkit or firefox.`);

const baseURL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

export default defineConfig({
  testDir: "./tests/browser",
  // The demo account starts past the introduction (tests/browser/global-setup.ts).
  globalSetup: "./tests/browser/global-setup.ts",
  // The files of a worker run one after another; a file's tests in order.
  fullyParallel: false,
  workers: servers.length || 1,
  // The servers start before globalSetup (marks each demo account as
  // onboarded) and stop after the run. Started fresh: an old server on the
  // port would have the data of another run.
  webServer: servers.map((server) => ({
    command: "node scripts/e2e-server.mjs",
    url: `${server.origin}/api/health`,
    env: { PORT: new URL(server.origin).port, FLOWPLAN_DATA_DIR: server.dataDir, APP_URL: server.origin },
    reuseExistingServer: false,
    timeout: 60_000,
    gracefulShutdown: { signal: "SIGTERM" as const, timeout: 5000 },
  })),
  timeout: 60000,
  expect: {
    timeout: Number(process.env.TEST_EXPECT_TIMEOUT_MS || 5000),
  },
  use: {
    baseURL,
    browserName,
    // Every test's browser is a new device, where people who went through
    // the introduction get the card "Auf diesem Gerät auch offline
    // arbeiten?" (#295, components/offline-offer.tsx) over the page. The
    // specs start with it answered; onboarding-migration.spec.ts goes
    // through the question itself.
    // Table views on phones show cards (#992); the specs written for the
    // table on phones see the real table, as "Tabelle" shows it for every
    // view on this device. tests/browser/database-phone.spec.ts removes it.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: new URL(baseURL).origin,
          localStorage: [
            { name: "flowplan-offline-offer", value: "never" },
            { name: "flowplan-phone-table", value: '["*"]' },
          ],
        },
      ],
    },
    headless: true,
    // The tests read German texts; English is tested explicitly. API
    // requests (request fixture, page.request) do not take the locale, so
    // they state the language themselves.
    locale: "de-DE",
    extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" },
    // A click on something that never becomes clickable fails here, naming
    // the element and what is in its way, instead of using up the whole
    // test's time in silence (#1249).
    actionTimeout: 45_000,
    screenshot: "only-on-failure",
    ...(executablePath && browserName === "chromium" ? { launchOptions: { executablePath } } : {}),
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 1000 } } },
    // Playwright's Firefox cannot be a phone.
    ...(browserName === "firefox"
      ? []
      : [
          {
            name: "mobile",
            use: {
              viewport: { width: 390, height: 844 },
              isMobile: true,
              hasTouch: true,
            },
          },
        ]),
  ],
  reporter: "list",
});
