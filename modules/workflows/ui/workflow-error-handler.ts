import type { reportError } from "@/modules/ui/ui/ui";

export type WorkflowErrorHandler = (error: Parameters<typeof reportError>[0], retry?: () => void) => void;
