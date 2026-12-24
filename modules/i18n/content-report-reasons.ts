// The reasons a visitor can give for a report ("Inhalt melden",
// modules/publishing/content-reports.ts) and what an administrator can decide – client-safe,
// for the report form, the administration and the inbox.
import type { z } from "zod";
export const REPORT_REASONS = ["illegal", "csam", "copyright", "fraud", "privacy", "spam", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const isReportReason = (value: z.JSONType | undefined): value is ReportReason =>
  REPORT_REASONS.some((entry) => entry === value);

// The reasons in words, in the order of the form's choice.
export const REPORT_REASON_TEXTS = {
  illegal: { de: "Rechtswidriger Inhalt", en: "Illegal content" },
  csam: { de: "Darstellung sexuellen Missbrauchs von Kindern", en: "Child sexual abuse material" },
  copyright: { de: "Urheberrechtsverletzung", en: "Copyright infringement" },
  fraud: { de: "Betrug oder Phishing", en: "Fraud or phishing" },
  privacy: { de: "Persönliche Daten ohne Einwilligung", en: "Personal data without consent" },
  spam: { de: "Spam", en: "Spam" },
  other: { de: "Sonstiges", en: "Other" },
} satisfies Record<ReportReason, { de: string; en: string }>;
// A report of child sexual abuse material may be sent without name and
// e-mail address (DSA Art. 16(2)(c)); every other reason needs both.
export const anonymousReason = (reason: ReportReason) => reason === "csam";

// What an administrator decided: the publication or link ended
// ("restricted"), that plus the account suspended ("suspended"), or the
// report dismissed.
export const REPORT_DECISIONS = ["restricted", "suspended", "dismissed"] as const;
export type ReportDecision = (typeof REPORT_DECISIONS)[number];
// The kinds of public addresses a report can be about.
export const REPORT_TARGETS = ["publication", "share_link", "record_share", "form", "collect"] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];

export const REPORT_LIMITS = { explanation: 5000, name: 200, email: 254 } as const;
