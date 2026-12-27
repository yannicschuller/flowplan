import type { SceneSet } from "../types";
import { STATE_SCENES } from "./scenes";
import { seedStates } from "./seed";
import { WAY_SCENES, seedWays } from "./ways";

// The sets behind `npm run gallery -- --set …` (scripts/gallery/run.ts).
export const STATES: SceneSet = { scenes: STATE_SCENES, seed: seedStates };
export const WAYS: SceneSet = { scenes: WAY_SCENES, seed: seedWays };
