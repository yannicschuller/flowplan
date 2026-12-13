export function isOneOf<const T extends readonly [string, ...string[]], V>(
  choices: number extends T["length"] ? never : string extends T[number] ? never : T,
  value: V,
): value is V & T[number] {
  return choices.some((choice) => choice === value);
}
