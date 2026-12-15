// Client-safe list of record access modes (see modules/record-access/row-access.ts).
export const rowAccessModes = ["inherit", "readonly", "private"] as const;
export type RowAccessMode = (typeof rowAccessModes)[number];
export const rowAccessLabels = {
  inherit: "Wie die Datenbank",
  readonly: "Nur lesen (Ausnahmen unten)",
  private: "Privat (nur Freigegebene)",
} satisfies Record<RowAccessMode, string>;
