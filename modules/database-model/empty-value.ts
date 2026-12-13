import { z } from "zod";
import type { Row } from "@/modules/shared/types";

export function isCellText(value: Row["cells"][string]): value is string {
  return Object(value) !== value && z.util.getParsedType(value) === "string";
}

export function isCellNumber(value: Row["cells"][string]): value is number {
  return Number.isFinite(value) || Number.isNaN(value) || value === Infinity || value === -Infinity;
}

// One definition of "empty" for filters, calculations, rollups and the
// record layout: missing values, blank text, empty lists and, for
// checkboxes, unchecked boxes.
export function isEmptyValue(value: Row["cells"][string], fieldType?: string): boolean {
  if (value === null || value === undefined) return true;
  if (isCellText(value)) return !value.trim();
  if (Array.isArray(value)) return value.every((v) => isEmptyValue(v));
  if (fieldType === "checkbox") return value !== true;
  return false;
}
