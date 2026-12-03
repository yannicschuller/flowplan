// Preloaded into the demos' server (scripts/feature-media/run.ts, through
// NODE_OPTIONS=--require): its clock starts at FLOWPLAN_DEMO_NOW and runs
// from there, so the server and the browser (Playwright's clock) agree on
// the day – a journal's "today", what is due, "yesterday". Only for that
// throwaway server; nothing else loads this file.
const start = Date.parse(process.env.FLOWPLAN_DEMO_NOW || "");
if (Number.isFinite(start)) {
  const RealDate = Date;
  const offset = start - RealDate.now();
  const now = () => RealDate.now() + offset;
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) => (args.length ? Reflect.construct(target, args, newTarget) : Reflect.construct(target, [now()], newTarget)),
    apply: () => new RealDate(now()).toString(),
    get: (target, prop, receiver) => (prop === "now" ? now : Reflect.get(target, prop, receiver)),
  });
}
