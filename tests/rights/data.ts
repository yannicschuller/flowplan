import type { Area } from "./matrix";
import { databases } from "./data-databases";
import { people } from "./data-people";
import { rows } from "./data-rows";
import { workflows } from "./data-workflows";

export const data: Area = { ...rows, ...databases, ...people, ...workflows };
