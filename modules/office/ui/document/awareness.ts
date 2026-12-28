// Who else is in the text document and where their caret is: what the library
// expects of y-protocols' awareness, carried by the office channel's presence
// (modules/office/office-channel.ts), which already repeats itself and forgets who left.
import type { Doc } from "yjs";
import type { OfficeChannel, OfficePeer } from "@/modules/office/office-channel";
import { cursorColor } from "@/modules/document-model/cursor-protocol";
import { jsonMembers, type JsonMembers, type JsonValue } from "@/modules/shared/json-value";

type Changes = { added: number[]; updated: number[]; removed: number[] };
type Origin = "local" | "remote";
type Listener = (changes: Changes, origin: Origin) => void;
const isNumber = (value: JsonValue | undefined): value is number => typeof value === "number";
const TELL_MS = 150;

export class OfficeAwareness {
  readonly clientID: number;
  states = new Map<number, JsonMembers>();
  meta = new Map<number, { clock: number; lastUpdated: number }>();
  private listeners = new Map<string, Set<Listener>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stop: () => void;

  constructor(readonly doc: Doc, private channel: OfficeChannel, private show: boolean) {
    this.clientID = doc.clientID;
    this.stop = channel.on("peers", (peers) => this.hear(peers));
    this.setLocalState({});
  }
  on(event: string, listener: Listener) {
    (this.listeners.get(event) ?? this.listeners.set(event, new Set()).get(event)!).add(listener);
  }
  off(event: string, listener: Listener) {
    this.listeners.get(event)?.delete(listener);
  }
  private emit(changes: Changes, origin: Origin) {
    if (!changes.added.length && !changes.updated.length && !changes.removed.length) return;
    for (const event of ["change", "update"]) for (const listener of Array.from(this.listeners.get(event) ?? [])) listener(changes, origin);
  }
  private put(client: number, state: JsonMembers | null): keyof Changes | null {
    const before = this.states.get(client);
    if (!state) {
      this.meta.delete(client);
      return this.states.delete(client) ? "removed" : null;
    }
    if (before && JSON.stringify(before) === JSON.stringify(state)) return null;
    this.states.set(client, state);
    this.meta.set(client, { clock: (this.meta.get(client)?.clock ?? 0) + 1, lastUpdated: Date.now() });
    return before ? "updated" : "added";
  }
  getLocalState() {
    return this.states.get(this.clientID) ?? null;
  }
  getStates() {
    return this.states;
  }
  setLocalState(state: JsonMembers | null) {
    const change = this.put(this.clientID, state);
    if (!change) return;
    this.emit({ added: [], updated: [], removed: [], [change]: [this.clientID] }, "local");
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      const own = this.getLocalState();
      this.channel.setPresence({ doc: this.clientID, cursor: this.show ? (own?.cursor ?? null) : null });
    }, TELL_MS);
  }
  setLocalStateField(field: string, value: JsonValue) {
    const state = this.getLocalState();
    if (state) this.setLocalState({ ...state, [field]: value });
  }
  private hear(peers: OfficePeer[]) {
    const changes: Changes = { added: [], updated: [], removed: [] };
    const here = new Set<number>([this.clientID]);
    for (const { user, data } of peers) {
      const { doc, cursor } = jsonMembers(data);
      if (!isNumber(doc) || doc === this.clientID) continue;
      here.add(doc);
      const change = this.put(doc, { user: { name: user.name, color: cursorColor(user.id) }, cursor: cursor ?? null });
      if (change) changes[change].push(doc);
    }
    for (const client of Array.from(this.states.keys())) if (!here.has(client) && this.put(client, null)) changes.removed.push(client);
    this.emit(changes, "remote");
  }
  destroy() {
    clearTimeout(this.timer);
    this.stop();
    this.listeners.clear();
  }
}
