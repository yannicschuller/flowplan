// People bill from the time report: what it shows, exports and marks as
// billed belongs to one filter, however late an earlier answer comes
// (components/time-report.tsx).
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass, win } from "./helpers/react-page";
import { createElement as h } from "react";

type Call = { url: URL; body: Record<string, unknown> | null; answer: (value: unknown, status?: number) => Promise<void> };
const calls: Call[] = [];
globalThis.fetch = ((url: string, init?: RequestInit) =>
  new Promise<Response>((done) =>
    calls.push({
      url: new URL(String(url), "https://flowplan.test"),
      body: init?.body ? JSON.parse(String(init.body)) : null,
      answer: async (value, status = 200) => {
        done(Response.json(value, { status }));
        await pass();
      },
    }),
  )) as typeof fetch;

const { TimeReport } = await import("../components/time-report");

const report = (seconds: number) => ({
  from: "2026-10-01",
  to: "2026-10-31",
  group: "person",
  groups: [{ key: "u1", label: "Olga", seconds, entries: 1, amount: null }],
  total: { seconds, entries: 1, amount: null },
  byStatus: { open: seconds, billed: 0, unbillable: 0 },
  entries: [{ id: "e1", start: 0, end: 1, seconds, person: "Olga", title: "Design", projects: [], billing: "open", editable: true, amount: null, note: "" }],
  truncated: false,
  options: { people: [], databases: [], projects: [] },
  rates: [],
  currency: "EUR",
  showAmounts: false,
  canEditRates: false,
});

async function open(t: TestContext) {
  calls.length = 0;
  const { host, draw, end } = mount();
  t.after(end);
  await draw(h(TimeReport, { workspaceId: "w", title: "Agentur" }));
  await pass();
  return {
    host,
    body: () => host.querySelector(".time-report-body")!,
    total: () => host.querySelector(".time-report-totals strong")?.textContent,
    period: async (value: string) => {
      const select = [...host.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "last-month"))!;
      await act(async () => {
        select.value = value;
        select.dispatchEvent(new win.Event("change", { bubbles: true }) as unknown as Event);
      });
      await pass();
    },
    csv: () => host.querySelector<HTMLAnchorElement>(".time-report-actions a")!.getAttribute("href")!,
    bill: () => host.querySelector<HTMLButtonElement>(".time-report-actions button.primary")!,
  };
}

test("a late answer to an earlier filter does not replace the numbers of the chosen one", async (t) => {
  const view = await open(t);
  await calls[0].answer(report(3600));
  assert.match(view.total()!, /^1 /);
  await view.period("last-month");
  await view.period("this-week");
  const [last, week] = calls.slice(1);
  assert.equal(last.url.searchParams.get("period"), "last-month");
  assert.equal(week.url.searchParams.get("period"), "this-week");
  await week.answer(report(7200));
  await last.answer(report(36_000));
  assert.match(view.total()!, /^2 /);
  assert.match(view.csv(), /period=this-week/);
});

test("until the chosen filter's numbers are there, the old ones say so and cannot be billed", async (t) => {
  const view = await open(t);
  assert.ok(view.host.querySelector(".skeleton"), "the first load has a placeholder");
  await calls[0].answer(report(3600));
  assert.equal(view.bill().disabled, false);
  assert.equal(view.body().hasAttribute("aria-busy"), false);
  await view.period("last-month");
  assert.equal(view.body().getAttribute("aria-busy"), "true");
  assert.equal(view.bill().disabled, true);
  // What is exported is what is shown.
  assert.match(view.csv(), /period=this-month/);
  // An error leaves the old numbers, still marked and not billable.
  await calls[1].answer({ error: "boom" }, 500);
  assert.equal(view.bill().disabled, true);
  assert.ok(view.host.querySelector(".load-failed"), "the error stands above them");
  await view.period("this-month");
  await calls[2].answer(report(3600));
  assert.equal(view.bill().disabled, false);
  assert.equal(view.body().hasAttribute("aria-busy"), false);
});

test("after a change that took a while, the report of the filter chosen by then is loaded", async (t) => {
  const view = await open(t);
  await calls[0].answer(report(3600));
  const status = [...view.host.querySelectorAll<HTMLSelectElement>(".time-report-entries select")][0];
  await act(async () => {
    status.value = "billed";
    status.dispatchEvent(new win.Event("change", { bubbles: true }) as unknown as Event);
  });
  await pass();
  await view.period("last-month");
  await calls[2].answer(report(7200));
  await calls[1].answer({ changed: 1, skipped: 0 });
  assert.equal(calls.at(-1)!.url.searchParams.get("period"), "last-month");
  await calls.at(-1)!.answer(report(7200));
  assert.match(view.total()!, /^2 /);
});
