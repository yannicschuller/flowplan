import type { Field } from "./types";

// What a property or a view is for (#2136), shown when pointing at its name.
export const DESCRIPTION_MAX = 500;

/** For people outside (shared records, forms): the team's notes stay inside. */
export const withoutDescriptions = (fields: Field[]): Field[] =>
  fields.map((f) => {
    if (f.description === undefined) return f;
    const { description: _inside, ...rest } = f;
    return rest as Field;
  });
