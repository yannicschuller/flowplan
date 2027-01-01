"use client";
// Parts of a page that draw only what is on the screen (the pages of a PDF,
// pdf-pages.tsx, and the previews of PDFs, pdf-viewer.tsx) complete
// themselves here before the page is copied for printing (print-page.ts).
// `done`: nothing is missing, printing need not wait for it.
type Job = { element: () => Element | null; draw: (alive: () => boolean) => Promise<void>; done?: () => boolean };
const jobs = new Set<Job>();
export function preparePrint(job: Job) {
  jobs.add(job);
  return () => void jobs.delete(job);
}
const jobsIn = (root: HTMLElement) => [...jobs].filter((job) => !job.done?.() && root.contains(job.element()));
export const printNeedsTime = (root: HTMLElement) => jobsIn(root).length > 0;
// At most `ms`: then it prints with what is there.
export async function printReady(root: HTMLElement, ms: number) {
  let alive = true;
  await Promise.race([Promise.all(jobsIn(root).map((job) => job.draw(() => alive).catch(() => {}))), new Promise((done) => setTimeout(done, ms))]);
  alive = false;
}
