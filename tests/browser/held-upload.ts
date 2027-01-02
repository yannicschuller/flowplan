import { expect, type Page, type Route } from "@playwright/test";

// Requests that wait until the test lets them go on. `ended()`: how many the
// page gave up meanwhile (its "Cancel" ends the request, not only the line).
export async function holdRequests(page: Page, url: string | RegExp, method = "POST") {
  const held: Route[] = [];
  let open = false,
    ended = 0;
  page.on("requestfailed", (request) => {
    if (held.some((route) => route.request() === request)) ended++;
  });
  await page.route(url, async (route) => {
    if (open || route.request().method() !== method) return route.fallback();
    held.push(route);
  });
  return {
    arrived: (count: number) => expect.poll(() => held.length, { timeout: 30_000 }).toBe(count),
    ended: (count: number) => expect.poll(() => ended).toBe(count),
    release: async () => {
      open = true;
      for (const route of held) await route.continue().catch(() => {});
    },
  };
}
