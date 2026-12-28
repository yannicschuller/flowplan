// What a text document has beside its text in the shared Yjs document: the
// last section's page setup ("meta") and the docx's other parts ("parts":
// footers, footnotes, styles …), each as the library keeps it there.
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, UndoManager, type Transaction, type YMapEvent } from "yjs";
import type { EditorState, Plugin } from "@tiptap/pm/state";
import type { XmlNode } from "@/modules/office/office-doc-footer";

type Listener = (event: YMapEvent<unknown>, transaction: Transaction) => void;
type Held = { state: EditorState };
const workOut = ({ changes }: YMapEvent<unknown>) => changes.keys;

// An update of somebody else may bring text and one of these at once (a
// footnote and its mark). The library takes the parts first, with a step in
// a text that is not up to date yet, and then writes that old text back:
// what came with it is gone, for everybody. Here the text comes first.
// Undoing counts as coming from outside, or the library would not look.
export function textFirst(doc: Doc) {
  for (const name of ["parts", "meta"]) {
    const map = doc.getMap(name);
    const observe = map.observe.bind(map),
      unobserve = map.unobserve.bind(map);
    const own = new Map<Listener, Listener>();
    map.observe = (listener: Listener) => {
      const later: Listener = (event, transaction) => {
        const undone = transaction.origin instanceof UndoManager;
        if (transaction.local && !undone) return listener(event, transaction);
        // Yjs only works this out while its listeners run.
        workOut(event);
        doc.once("afterTransaction", () => {
          if (!own.has(listener)) return;
          const told: Transaction = undone ? Object.create(transaction, { local: { value: false } }) : transaction;
          listener(event, told);
        });
      };
      own.set(listener, later);
      observe(later);
    };
    map.unobserve = (listener: Listener) => {
      const later = own.get(listener);
      own.delete(listener);
      if (later) unobserve(later);
    };
  }
}

// Undo of the text also takes back what is done to the two maps in here.
const isUndo = (plugin: Plugin): plugin is Plugin<{ undoManager?: UndoManager }> => "key" in plugin && typeof plugin.key === "string" && plugin.key.startsWith("y-undo");
const undoOf = (core: Held) => {
  const plugin = core.state.plugins.find(isUndo);
  return plugin?.spec.key?.getState(core.state)?.undoManager;
};
// It begins here: taking the file in is no step, undoing that would empty the
// document for everybody.
export function followUndo(doc: Doc, core: Held) {
  const undo = undoOf(core);
  undo?.addToScope([doc.getMap("parts"), doc.getMap("meta")]);
  undo?.clear();
}
// Everything `act` does is one step back, also when it takes a while.
export function oneStep<T>(core: Held, act: () => T): T {
  const undo = undoOf(core);
  // Part of a step that is not over yet.
  if (!undo || Object.hasOwn(undo, "stopCapturing")) return act();
  const usual = undo.captureTimeout;
  const end = () => {
    undo.captureTimeout = usual;
    Reflect.deleteProperty(undo, "stopCapturing");
    undo.stopCapturing();
  };
  undo.stopCapturing();
  undo.captureTimeout = Infinity;
  // The library begins a new step with some of its commands.
  undo.stopCapturing = () => {};
  let made: T | undefined;
  try {
    return (made = act());
  } finally {
    if (made instanceof Promise) made.then(end, end);
    else end();
  }
}
const originOf = (core: Held) => [...(undoOf(core)?.trackedOrigins ?? [])].find((origin) => origin && !(origin instanceof UndoManager)) ?? null;
// For a change of the last section's setup, which is in "meta" alone.
export const undoable = (doc: Doc, core: Held, act: () => void) => doc.transact(act, originOf(core));

// A part as everybody is to have it. It takes the way of somebody else's
// change, also in this window: the library then reads it anew and draws it.
export function writePart(doc: Doc, core: Held, name: string, data: XmlNode) {
  const aside = new Doc();
  applyUpdate(aside, encodeStateAsUpdate(doc));
  const before = encodeStateVector(aside);
  const parts = aside.getMap<{ v?: number; clientId?: number; data?: XmlNode }>("parts");
  parts.set(name, { v: (parts.get(name)?.v ?? 0) + 1, clientId: aside.clientID, data });
  applyUpdate(doc, encodeStateAsUpdate(aside, before), originOf(core));
  aside.destroy();
}
