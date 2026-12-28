// The library makes all of its commands (some 300) anew each time somebody
// looks at `editor.commands`, and at every move of the caret its `ui` asks
// some hundred times whether there is a certain one. Here they are only made
// when one of them is called.
type Commands = { [name: string]: (...args: never[]) => boolean };
type Known = { commands: Commands; extensionService?: object };
const isName = (name: string | symbol): name is string => typeof name === "string";

export function lazyCommands<Editor extends { commands: object }>(editor: Editor) {
  let owner: object | null = editor;
  while (owner && !Object.hasOwn(owner, "commands")) owner = Object.getPrototypeOf(owner);
  const make = owner && Object.getOwnPropertyDescriptor(owner, "commands")?.get;
  if (!owner || !make || lazy.has(make)) return;
  const names = new WeakMap<object, Commands>();
  const get = function (this: Known) {
    const service = this.extensionService,
      known = service && names.get(service);
    if (!known) {
      const all: Commands = make.call(this);
      if (service && all) names.set(service, all);
      return all;
    }
    // One look, one transaction for all that is called of it, as before.
    let all: Commands | null = null;
    return new Proxy({}, {
      get: (_, name) => {
        if (!isName(name) || !Object.hasOwn(known, name)) return undefined;
        return (...args: never[]) => {
          const now: Commands = (all ??= make.call(this));
          return now[name](...args);
        };
      },
      has: (_, name) => Object.hasOwn(known, name),
      ownKeys: () => Reflect.ownKeys(known),
      getOwnPropertyDescriptor: (_, name) => (isName(name) && Object.hasOwn(known, name) ? { configurable: true, enumerable: true, writable: true, value: known[name] } : undefined),
    });
  };
  lazy.add(get);
  Object.defineProperty(owner, "commands", { configurable: true, get });
}
const lazy = new WeakSet<object>();
