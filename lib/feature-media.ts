import type { BlockId } from "./feature-blocks";

// The pictures of the building blocks (#836 slot, filled by #837): per block
// a still (/features/<id>.webp) and a short silent loop (/features/<id>.webm),
// made by the UI gallery's scripted demos and served with the image (same
// origin, so the strict CSP needs nothing new). A block listed here shows
// them on its card in Settings → Funktionen; every other one shows its icon
// – so a card never asks for a file that is not there. #837 generates this
// list together with the files.
export type FeatureMedia = { still: boolean; video: boolean };
export const FEATURE_MEDIA: Partial<Record<BlockId, FeatureMedia>> = {};

export const featureStill = (id: BlockId) => `/features/${id}.webp`;
export const featureVideo = (id: BlockId) => `/features/${id}.webm`;
export const featureMedia = (id: BlockId): FeatureMedia | null => FEATURE_MEDIA[id] ?? null;
