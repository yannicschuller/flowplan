import type { Area } from "./matrix";
import { accessAdmin } from "./access-admin";
import { accessWorkspace } from "./access-workspace";

export const access: Area = { ...accessAdmin, ...accessWorkspace };
