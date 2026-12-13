// Hosts and slots (docs/architecture/modules.md, "Hosts and slots"). The two
// host screens – the editor (modules/screens/ui/editor.tsx) and the database
// view (modules/screens/ui/database-view.tsx) – show the UI of most
// features and sit in the screens layer above them, so a feature file that
// shows one inside itself (a record's document, a linked database, a synced
// block, a dashboard) must not import it: it asks loadHost() here instead.
// And a host takes what it needs from a layer above its own (the shell's
// side panel, its keyboard hook, …) with slot(). Both are registered by
// modules/app-shell/ui/host-registration.ts, which
// modules/app-shell/ui/workspace-app.tsx imports, so this file names neither
// a host nor what fills a slot. Every entry point that can show a host goes
// through workspace-app.tsx (the table in the doc).
//
// A missing registration throws at once, inside the caller's loader, not as
// a rejected import(): modules/ui/ui/view-fallback.tsx (loadView) turns a
// rejected import into "This part of the app could not be loaded" and
// reports an outdated build, which would hide the cause. loadHost() also
// checks the slots, so a host that reads a slot when its module loads never
// fails inside its own chunk.
//
// Registering twice: in production the first registration stays (a bundle
// may hold the registration file more than once, and a slot's component
// must keep its identity); in development a later one replaces it (hot
// reload of the registration file). A host keeps the slot values it read
// when its module ran: after a hot reload of the registration file alone it
// keeps the old SidePanel or useSoftKeyboard until its own module runs again
// or the page reloads (development only).
// On globalThis because bundles may hold this module more than once.

// The hosts by name, each the module namespace its import() gives: filled in
// by modules/app-shell/ui/host-registration.ts (declaration merging).
export interface Hosts {}
export type HostName = keyof Hosts & string;
export type HostLoaders = { readonly [K in HostName]: () => Promise<Hosts[K]> };

// The values hosts take from a layer above their own: filled in by the same
// file. Registered as one object, so a missing key fails tsc there.
export interface Slots {}
export type SlotName = keyof Slots & string;

type Registered = { hosts?: HostLoaders; slots?: Slots };
const holder: typeof globalThis & { flowplanHostSlots?: Registered } = globalThis;
const registered = (): Registered => (holder.flowplanHostSlots ??= {});

const REGISTRATION =
  'import "@/modules/app-shell/ui/host-registration" before a host loads (it registers the host loaders and the slots; docs/architecture/modules.md, "Hosts and slots")';

// In production the first registration stays; elsewhere the last one.
const keepsFirst = () => process.env.NODE_ENV === "production";

export function registerHosts(loaders: HostLoaders): void {
  const state = registered();
  if (state.hosts && keepsFirst()) return;
  state.hosts = loaders;
}

export function registerSlots(values: Slots): void {
  const state = registered();
  if (state.slots && keepsFirst()) return;
  state.slots = values;
}

// The promise the host's own import() gives; throws (does not reject) when
// the hosts or the slots are not registered.
export function loadHost<K extends HostName>(name: K): Promise<Hosts[K]> {
  const { hosts, slots } = registered();
  const load = hosts?.[name];
  if (!load) throw new Error(`The host "${name}" is not registered: ${REGISTRATION}.`);
  if (!slots) throw new Error(`The slots of the hosts are not registered: ${REGISTRATION}.`);
  return load();
}

export function slot<K extends SlotName>(name: K): Slots[K] {
  const slots = registered().slots;
  if (!slots || !(name in slots)) throw new Error(`The slot "${name}" is not registered: ${REGISTRATION}.`);
  return slots[name];
}
