// One command after the other for a selection of things: what fails does not
// keep the rest from being done, and who started it hears what was left.
// Without an answer from the server (`stops`) the rest is not tried: each
// one would wait for the connection again.
export async function eachItem<T>(
  items: readonly T[],
  run: (item: T) => Promise<unknown>,
  { onDone, stops }: { onDone?: (count: number) => void; stops?: (error: unknown) => boolean } = {},
): Promise<{ failed: T[]; error: unknown }> {
  const failed: T[] = [];
  let first: unknown = null;
  for (let i = 0; i < items.length; i++) {
    try {
      await run(items[i]);
    } catch (error) {
      first ??= error;
      failed.push(items[i]);
      if (stops?.(error)) {
        failed.push(...items.slice(i + 1));
        break;
      }
    }
    onDone?.(i + 1);
  }
  return { failed, error: first };
}

/** "Ada, Ben, Cem +4": the first few names, and how many more. */
export function someNames(names: readonly string[], most = 5) {
  return `${names.slice(0, most).join(", ")}${names.length > most ? ` +${names.length - most}` : ""}`;
}
