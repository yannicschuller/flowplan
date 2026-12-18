// The settings of SLA tracking (#1264, modules/sla/sla.ts) and the names of its
// states. Client-safe, without imports of the database settings (they
// include this schema).
import { z } from "zod";
import { validWorkTime } from "./sla-time";

const fid = z.string().min(1).max(500);
const optionValue = z.string().max(100);
// A target in minutes of working time; null: none.
const minutes = z.number().int().min(1).max(60 * 24 * 365).nullable();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const slaSchema = z.object({
  enabled: z.boolean().default(true),
  // Set by the server: since when the clock runs for new records (ISO time).
  since: z.string().max(40).optional(),
  hours: z
    .object({
      days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
      from: z.string().refine(validWorkTime, "Ungültige Uhrzeit."),
      to: z.string().refine(validWorkTime, "Ungültige Uhrzeit."),
      timeZone: z.string().min(1).max(100),
    })
    .refine((h) => h.from < h.to, "Die Arbeitszeit endet vor ihrem Beginn."),
  holidays: z.array(day).max(400).default([]),
  // The status property (select): its first change counts as a response,
  // its `pause` values stop the clock. Unset: the done rule's select.
  status: fid.optional(),
  pause: z.array(optionValue).max(50).default([]),
  // Targets by the value of one select property (priority, category …);
  // the first rule whose value the record has wins, else the default.
  field: fid.optional(),
  rules: z.array(z.object({ value: optionValue, response: minutes, resolution: minutes })).max(50).default([]),
  response: minutes.default(null),
  resolution: minutes.default(null),
  // "At risk" this long before a deadline: a share of the target or minutes.
  warn: z.object({ unit: z.enum(["percent", "minutes"]), value: z.number().int().min(1).max(60 * 24 * 30) }).default({ unit: "percent", value: 25 }),
});
export type SlaSettings = z.infer<typeof slaSchema>;

export const SLA_STATES = ["ok", "risk", "missed", "paused", "met"] as const;
export type SlaState = (typeof SLA_STATES)[number];
// A stored cell value as an SLA state, or undefined for anything else.
export const slaStateOf = <T,>(value: T): SlaState | undefined => SLA_STATES.find((state) => state === value);
export type SlaTarget = "response" | "resolution";

// A target's status (modules/sla/sla.ts slaStatus): working time left
// (negative: overdue by) at the record's `asOf`.
export type SlaTargetStatus = {
  target: number;
  left: number;
  met: boolean;
  missed: boolean;
  risk: boolean;
  done: boolean;
};
// The state of a record: overall, per target, and which target the light
// counts down (the response until it came, then the resolution). `left`
// is the working time left of that target at `asOf`; `running` whether it
// keeps counting (not paused, not finished) – the client subtracts the
// working time since `asOf` from it. Here, not in modules/sla, because a
// record (modules/shared/record-types.ts Row) carries it.
export type SlaStatus = {
  state: SlaState;
  active: SlaTarget | null;
  left: number | null;
  running: boolean;
  asOf: number;
  due: number | null;
  targets: Partial<Record<SlaTarget, SlaTargetStatus>>;
};

// i18n-table: 1 – [German, English] pairs (the states, also filter values)
export const SLA_STATE_TEXT = {
  ok: ["Im Plan", "On track"],
  risk: ["Gefährdet", "At risk"],
  missed: ["Verpasst", "Missed"],
  paused: ["Pausiert", "Paused"],
  met: ["Eingehalten", "Met"],
} satisfies Record<SlaState, [string, string]>;
// i18n-table: 1 – [German, English] pairs
export const SLA_TARGET_TEXT = {
  response: ["Erste Antwort", "First response"],
  resolution: ["Lösung", "Resolution"],
} satisfies Record<SlaTarget, [string, string]>;

