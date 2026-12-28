import test from "node:test";
import assert from "node:assert/strict";
import { lazyCommands } from "../modules/office/ui/document/commands";

interface Commands {
  [name: string]: (n?: number) => boolean;
}
// What asks only whether there is one.
const ask = ({ commands }: { commands: Commands }) => commands.bold;
// SuperDoc's `editor.commands` (modules/office/ui/document/commands.ts).
function editor() {
  const calls: string[] = [];
  let made = 0;
  class Editor {
    extensionService = {};
    get commands(): Commands {
      const look = ++made;
      return { bold: (n?: number) => calls.push(`bold ${String(n)} @${look}`) > 0, italic: () => calls.push(`italic @${look}`) > 0 };
    }
  }
  const one = new Editor();
  lazyCommands(one);
  return { one, other: new Editor(), calls, made: () => made };
}

test("asking for a command does not make all of them", () => {
  const { one, made } = editor();
  assert.ok(typeof one.commands.bold === "function");
  for (let i = 0; i < 100; i++) {
    assert.ok(typeof one.commands.bold === "function");
    assert.equal(one.commands.missing, undefined);
    assert.ok("italic" in one.commands && !("missing" in one.commands));
  }
  assert.equal(made(), 1);
  assert.deepEqual(Object.keys(one.commands), ["bold", "italic"]);
  assert.deepEqual(Object.keys({ ...one.commands }), ["bold", "italic"]);
});

test("a call reaches the command, and one look is one transaction", () => {
  const { one, calls } = editor();
  ask(one);
  const { commands } = one;
  assert.equal(commands.bold(3), true);
  assert.equal(commands.italic(), true);
  one.commands.italic();
  assert.deepEqual(calls, ["bold 3 @2", "italic @2", "italic @3"]);
});

test("asked for twice it stays as it is, and holds for every editor", () => {
  const { one, other, made } = editor();
  lazyCommands(one);
  lazyCommands(other);
  ask(one);
  ask(other);
  ask(other);
  assert.equal(made(), 2);
});
