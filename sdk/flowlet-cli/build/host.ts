// The page of "flowlet dev" (sdk/flowlet-cli/src/dev.mjs): stands in for
// Flowplan around the frame, as modules/flowlets/ui/flowlet-block.ts does – the same
// handshake, message shapes, permission checks and limits, from the same
// modules –, with sample records kept in this page. Bundled into
// dist/host.js by scripts/flowlet-cli.mjs.
import { z } from "zod";
import { errorText } from "../../../modules/platform/error-message";
import { FLOWLET_PROTOCOL, LIVE_PER_SECOND, MAX_LIVE_BYTES, blockSources, type FlowletManifest, type RecordQuery } from "../../../modules/shared/flowlet-manifest";
import { applyStatePatch, flowletPermissionError, openableUrl, parseFlowletMessage } from "../../../modules/flowlets/flowlet-protocol";
import { actionValues, fitsType, noValue, own, valuesProblem, type FlowletValue, type ValueSpec } from "../../../modules/flowlets/flowlet-values";
import { MAX_BLOCK_DATA, byteLength, clampFrameHeight, createNonce } from "../../../modules/shared/plugin-protocol";
import { english } from "./english";

// Flowplan's design tokens in dark mode, read from its styles by the generator.
declare const DARK_TOKENS: Record<string, string>;
type State = { stamp: string; base: string; errors: string[]; warnings: string[]; manifest: FlowletManifest | null };
type Person = { id: string; name: string };
type SampleValue = FlowletValue | Person[];
type SampleValues = { [property: string]: SampleValue };
type Sample = { id: string; values: SampleValues };
const PEOPLE = [
  { id: "00000000-0000-4000-8000-00000000000a", name: "Alex Sample" },
  { id: "00000000-0000-4000-8000-00000000000b", name: "Bo Example" },
];
const RATE = 60;
const EVENTS_PER_MINUTE = 10;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}
const say = (message: string) => english(message);

// ---- Sample records ----

function sample(spec: ValueSpec, n: number): SampleValue {
  switch (spec.type) {
    case "number":
      return n * 10;
    case "checkbox":
      return n % 3 === 0;
    case "select":
      return ["Option A", "Option B", "Option C"][n % 3];
    case "multiSelect":
      return n % 2 ? ["Option A"] : ["Option A", "Option B"];
    case "date":
      return `2030-01-${String(n * 3).padStart(2, "0")}`;
    case "url":
      return `https://example.com/${n}`;
    case "person":
      return [PEOPLE[n % 2]];
    default:
      return `${spec.name} ${n}`;
  }
}
const records = new Map<string, Sample[]>();
function sampleRecords(manifest: FlowletManifest) {
  for (const [key, source] of Object.entries(manifest.dataSources))
    if (!records.has(key)) records.set(key, Array.from({ length: 8 }, (_, i) => ({ id: crypto.randomUUID(), values: Object.fromEntries(Object.entries(source.properties).map(([p, spec]) => [p, sample(spec, i + 1)])) })));
}
const isPerson = (value: string | Person): value is Person => z.util.isObject(value);
const isNumber = (value: SampleValue | undefined): value is number => z.util.getParsedType(value) === "number";
const plain = (value: SampleValue | undefined) => (Array.isArray(value) ? value.map((v) => (isPerson(v) ? v.name : v)).join(", ") : z.util.isObject(value) ? "" : String(value ?? ""));
const parts = (value: SampleValue | undefined) => (Array.isArray(value) ? value.flatMap((v) => (isPerson(v) ? [v.id, v.name] : [v])) : [plain(value)]);
function matches(value: SampleValue | undefined, rule: NonNullable<RecordQuery["filter"]>["rules"][number]): boolean {
  const text = plain(value).toLowerCase();
  const wanted = plain(rule.value).toLowerCase();
  const order = isNumber(value) ? value - Number(rule.value) : text < wanted ? -1 : text > wanted ? 1 : 0;
  const empty = noValue(value);
  switch (rule.op) {
    case "eq":
      return text === wanted || parts(value).some((v) => v.toLowerCase() === wanted);
    case "neq":
      return !matches(value, { ...rule, op: "eq" });
    case "contains":
      return text.includes(wanted);
    case "not_contains":
      return !text.includes(wanted);
    case "gt":
    case "after":
      return !empty && order > 0;
    case "gte":
      return !empty && order >= 0;
    case "lt":
    case "before":
      return !empty && order < 0;
    case "lte":
      return !empty && order <= 0;
    case "empty":
      return empty;
    case "notempty":
      return !empty;
    case "checked":
      return value === true;
    case "unchecked":
      return value !== true;
    case "any_of":
      return parts(value).some((v) => rule.values?.includes(v));
    case "none_of":
      return !parts(value).some((v) => rule.values?.includes(v));
  }
}
function query(source: string, properties: Record<string, ValueSpec>, q: RecordQuery) {
  const known = (key: string) => {
    if (!own(properties, key)) throw new Error(`Unknown property: ${key}`);
    return key;
  };
  let found = [...(records.get(source) || [])];
  const rules = q.filter?.rules ?? [];
  for (const rule of rules) known(rule.property);
  if (rules.length) found = found.filter((r) => rules[q.filter!.join === "or" ? "some" : "every"]((rule) => matches(r.values[rule.property], rule)));
  for (const sort of [...(q.sort ?? [])].reverse()) {
    known(sort.property);
    const sign = sort.direction === "desc" ? -1 : 1;
    found.sort((a, b) => {
      const [x, y] = [a.values[sort.property], b.values[sort.property]];
      return sign * (isNumber(x) && isNumber(y) ? x - y : plain(x).localeCompare(plain(y)));
    });
  }
  const offset = Number(q.cursor || 0);
  const limit = q.limit ?? 50;
  return { records: structuredClone(found.slice(offset, offset + limit)), total: found.length, cursor: offset + limit < found.length ? String(offset + limit) : null };
}
function write(source: string, properties: Record<string, ValueSpec>, values: Record<string, FlowletValue>, recordId?: string) {
  const list = records.get(source)!;
  const cells: SampleValues = {};
  for (const [key, value] of Object.entries(values)) {
    const spec = own(properties, key);
    if (!spec) throw new Error(`Unknown property: ${key}`);
    if (value !== null && value !== "" && !fitsType(spec.type, value)) throw new Error(`${spec.name}: the value does not fit the type ${spec.type}.`);
    cells[key] = spec.type === "person" ? [value].flat().filter(Boolean).map((id) => PEOPLE.find((p) => p.id === id) ?? { id: String(id), name: "" }) : spec.type === "checkbox" ? value === true : spec.type === "multiSelect" ? [value ?? []].flat().map(String) : value === "" ? null : value;
  }
  if (!Object.keys(cells).length) throw new Error("Nothing to write.");
  let record = list.find((r) => r.id === recordId);
  if (recordId && !record) throw new Error("This record does not exist.");
  if (!record) {
    record = { id: crypto.randomUUID(), values: Object.fromEntries(Object.entries(properties).map(([p, spec]) => [p, spec.type === "checkbox" ? false : spec.type === "multiSelect" || spec.type === "person" ? [] : null])) };
    list.push(record);
  }
  Object.assign(record.values, cells);
  return structuredClone(record);
}

// ---- The page ----

const root = document.getElementById("host")!;
const bar = el("header");
const notices = el("div", "", "notices");
const stage = el("main");
const side = el("aside");
const log = el("ol", "", "log");
root.append(bar, notices, stage, side);
function note(text: string, tone = "") {
  const at = new Date().toTimeString().slice(0, 8);
  log.prepend(el("li", `${at}  ${text}`, tone));
  while (log.children.length > 200) log.lastChild!.remove();
}

const options = { block: "", dark: matchMedia("(prefers-color-scheme: dark)").matches, contrast: false, readOnly: false, unbound: false };
let current: State | null = null;
// The block's state as JSON, as Flowplan keeps it.
let data = "null";
let stop = () => {};
let changed = (_source: string) => {};

function toggle(text: string, key: "dark" | "contrast" | "readOnly" | "unbound") {
  const label = el("label");
  const box = el("input");
  box.type = "checkbox";
  box.checked = options[key];
  box.addEventListener("change", () => {
    options[key] = box.checked;
    render();
  });
  label.append(box, text);
  return label;
}
function render() {
  if (!current) return;
  document.documentElement.dataset.theme = options.dark ? "dark" : "light";
  const { manifest, errors, warnings } = current;
  notices.replaceChildren(...errors.map((e) => el("p", e, "error")), ...warnings.map((w) => el("p", w, "hint")));
  bar.replaceChildren(el("strong", manifest ? `${manifest.name} ${manifest.version}` : "flowlet dev"));
  stop();
  stage.replaceChildren();
  side.replaceChildren();
  if (!manifest) return;
  sampleRecords(manifest);
  const block = manifest.blocks.find((b) => b.type === options.block) ?? manifest.blocks[0];
  options.block = block.type;
  const select = el("select");
  select.setAttribute("aria-label", "Block");
  for (const b of manifest.blocks) select.append(new Option(b.label, b.type, false, b.type === block.type));
  select.addEventListener("change", () => {
    options.block = select.value;
    data = "null";
    render();
  });
  bar.append(select, toggle("Dark", "dark"), toggle("High contrast", "contrast"), toggle("Read only", "readOnly"), toggle("Not bound", "unbound"));
  mount(manifest, block);
  const grants = el("p", manifest.grants.length ? `Asks for: ${manifest.grants.join(", ")}` : "Asks for no permissions.");
  side.append(grants, ...actionForms(manifest), el("h2", "Messages"), log);
}

function mount(manifest: FlowletManifest, block: FlowletManifest["blocks"][number]) {
  const nonce = createNonce();
  const sources = blockSources(manifest, block.type);
  const bound = options.unbound ? [] : sources;
  const { readOnly } = options;
  const { grants } = manifest;
  const frame = el("iframe");
  // As in Flowplan: scripts only, no origin of its own.
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.setAttribute("allow", "");
  frame.title = `${manifest.name}: ${block.label}`;
  frame.style.height = `${clampFrameHeight(manifest.size.height, manifest.size.maxHeight)}px`;
  frame.src = current!.base + (block.entry ?? manifest.entry);
  const context = () => ({ theme: options.dark ? "dark" : "light", contrast: options.contrast ? "more" : "normal", locale: "en", surface: block.surfaces?.[0] ?? "page", tokens: options.dark ? DARK_TOKENS : {} });
  const post = <T extends { type: string }>(message: T) => frame.contentWindow?.postMessage({ protocol: FLOWLET_PROTOCOL, nonce, ...message }, "*");
  frame.addEventListener("load", () =>
    post({
      type: "init",
      blockType: block.type,
      readOnly,
      grants,
      settings: Object.fromEntries(Object.entries(manifest.settings).map(([key, s]) => [key, s.default ?? (s.type === "boolean" ? false : s.type === "number" ? 0 : "")])),
      context: context(),
      bindings: Object.fromEntries(sources.map((s) => [s, { bound: bound.includes(s), properties: bound.includes(s) ? Object.keys(manifest.dataSources[s].properties) : [] }])),
      data: JSON.parse(data),
    }),
  );
  const subscriptions = new Map<string, { source: string; query: RecordQuery }>();
  changed = (source) => {
    for (const [key, sub] of subscriptions) if (sub.source === source) post({ type: "records", subscription: key, result: query(source, manifest.dataSources[source].properties, sub.query) });
  };
  let serial = 0,
    windowStart = 0,
    count = 0,
    events: number[] = [],
    live: number[] = [];
  const handle = (message: NonNullable<ReturnType<typeof parseFlowletMessage>>, now: number) => {
    const properties = (source: string) => manifest.dataSources[source].properties;
    switch (message.type) {
      case "state.get":
        return JSON.parse(data);
      case "state.set":
      case "state.patch": {
        const next = message.type === "state.set" ? message.data : applyStatePatch(JSON.parse(data), message.ops);
        if (next === null && message.type === "state.patch") throw new Error("bad-patch");
        const json = JSON.stringify(next ?? null);
        if (byteLength(json) > MAX_BLOCK_DATA) throw new Error("too-large");
        data = json;
        return JSON.parse(data);
      }
      case "context.get":
        return { ...context(), readOnly, blockType: block.type, ...(grants.includes("page.read") && { page: { id: "00000000-0000-4000-8000-000000000001", title: "Sample page" } }), ...(grants.includes("user.self") && { user: PEOPLE[0] }) };
      case "records.query":
        return query(message.source, properties(message.source), message.query);
      case "records.subscribe": {
        if (subscriptions.size >= 10) throw new Error("too-many-subscriptions");
        const result = query(message.source, properties(message.source), message.query);
        const key = `s${++serial}`;
        subscriptions.set(key, { source: message.source, query: message.query });
        return { subscription: key, result };
      }
      case "records.unsubscribe":
        return subscriptions.delete(message.subscription);
      case "records.update":
      case "records.create": {
        const record = write(message.source, properties(message.source), message.values, message.type === "records.update" ? message.recordId : undefined);
        queueMicrotask(() => changed(message.source));
        return { record };
      }
      case "event.emit": {
        events = events.filter((at) => at > now - 60_000);
        if (events.length >= EVENTS_PER_MINUTE) throw new Error("rate-limited");
        events.push(now);
        const event = own(manifest.events, message.event);
        if (!event) throw new Error("This event is not in the manifest.");
        const problem = valuesProblem(event.values, message.values);
        if (problem) throw new Error(say(problem));
        note(`Event “${event.name}”: ${JSON.stringify(message.values)}`, "event");
        return true;
      }
      // Nobody else is here: only checked and shown.
      case "live.send": {
        if (byteLength(JSON.stringify(message.data ?? null)) > MAX_LIVE_BYTES) throw new Error("too-large");
        live = live.filter((at) => at > now - 1000);
        if (live.length >= LIVE_PER_SECOND) throw new Error("rate-limited");
        live.push(now);
        note(`Live message to the others: ${JSON.stringify(message.data)}`, "event");
        return true;
      }
      case "url.open":
        if (!openableUrl(message.url)) throw new Error("bad-url");
        note(`Would ask to open ${message.url}`);
        return true;
      case "page.open":
        note(`Would open ${message.pageId ? `the page ${message.pageId}` : `the record ${message.recordId}`}`);
        return true;
      case "toast":
        note(`Toast: ${message.text}`, message.tone === "error" ? "error" : "");
        return true;
    }
  };
  const listener = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || event.origin !== "null") return;
    const now = Date.now();
    if (now - windowStart > 1000) {
      windowStart = now;
      count = 0;
    }
    if (++count > RATE) return note("More than 60 messages in a second: dropped.", "error");
    const message = parseFlowletMessage(event.data, nonce);
    if (!message) return note(`Not a valid message: ${JSON.stringify(event.data)?.slice(0, 200)}`, "error");
    if (message.type === "ready") return post({ type: "data", data: JSON.parse(data) });
    if (message.type === "resize") {
      frame.style.height = `${clampFrameHeight(message.height, manifest.size.maxHeight)}px`;
      return;
    }
    let result: { ok: true; result: ReturnType<typeof handle> } | { ok: false; error: string };
    try {
      const denied = flowletPermissionError(message, { readOnly, grants, bound });
      if (denied) throw new Error(denied);
      result = { ok: true, result: handle(message, now) };
    } catch (error) {
      result = { ok: false, error: errorText(error) };
    }
    note(`${message.type}${"source" in message && message.source ? ` ${message.source}` : ""}${result.ok ? "" : `: ${result.error}`}`, result.ok ? "" : "error");
    post({ type: "response", id: message.id, ...result });
  };
  window.addEventListener("message", listener);
  stop = () => window.removeEventListener("message", listener);
  stage.append(frame);
}

// The manifest's actions, as a workflow or an assistant would run them.
function actionForms(manifest: FlowletManifest) {
  return Object.entries(manifest.actions).map(([, action]) => {
    const form = el("form");
    form.append(el("h2", `Action: ${action.name}`));
    if (action.description) form.append(el("p", action.description));
    const inputs = Object.entries(action.inputs).map(([key, spec]) => {
      const label = el("label", spec.name + (spec.required ? " *" : ""));
      const input = el("input");
      input.type = spec.type === "checkbox" ? "checkbox" : spec.type === "number" ? "number" : spec.type === "date" ? "date" : "text";
      if (input.type === "number") input.step = "any";
      label.append(input);
      form.append(label);
      return { key, spec, input };
    });
    const button = el("button", action.op === "create" ? "Create a record" : "Change the first record");
    form.append(button);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      try {
        const values: Record<string, FlowletValue> = {};
        for (const { key, spec, input } of inputs) {
          const value = spec.type === "checkbox" ? input.checked : input.value === "" ? undefined : spec.type === "number" ? Number(input.value) : spec.type === "multiSelect" || spec.type === "person" ? input.value.split(",").map((s) => s.trim()) : input.value;
          if (value !== undefined) values[key] = value;
        }
        const problem = valuesProblem(action.inputs, values);
        if (problem) throw new Error(say(problem));
        write(action.source, manifest.dataSources[action.source].properties, actionValues(action, values), action.op === "update" ? records.get(action.source)?.[0]?.id ?? "none" : undefined);
        note(`Action “${action.name}” ran.`, "event");
        changed(action.source);
      } catch (error) {
        note(`Action “${action.name}”: ${errorText(error)}`, "error");
      }
    });
    return form;
  });
}

// ---- Changed files load the frame again ----

async function poll() {
  try {
    const response = await fetch("/state.json", { cache: "no-store" });
    if (response.ok) {
      const next: State = await response.json();
      if (next.stamp !== current?.stamp) {
        if (current) note("Files changed: loaded again.");
        current = next;
        render();
      }
    }
  } catch {}
  setTimeout(poll, 1000);
}
poll().catch(console.error);
