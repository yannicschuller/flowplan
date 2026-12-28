// The keys of an object literal, with their names as the type knows them.
export function keysOf<T extends object>(object: T) {
  const keys: Extract<keyof T, string>[] = [];
  for (const key in object) keys.push(key);
  return keys;
}
