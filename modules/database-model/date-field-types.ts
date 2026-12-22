import type { Field } from "@/modules/shared/types";

export const isTimestampType = (type: Field["type"]) => type === "created_at" || type === "updated_at";

export const isDateFieldType = (type: Field["type"] | undefined) => type === "date" || (type !== undefined && isTimestampType(type));

// What filters treat as a date: last contact and next step (CRM, #1440) are
// dates the server fills in.
export const isDateValueType = (type: Field["type"] | undefined) => isDateFieldType(type) || type === "last_contact" || type === "next_step";
