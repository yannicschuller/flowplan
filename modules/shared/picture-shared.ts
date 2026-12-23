// What the browser and the server share about pictures sent to the AI
// (modules/ai/picture.ts, modules/editor-kit/ui/ai-picture.tsx). No server imports.

export const PICTURE_LIMITS = {
  // The picture's bytes as sent (base64 grows them by a third).
  bytes: 2_500_000,
  // Pixels on each side the server takes, and what the browser scales to.
  side: 4096,
  sendSide: 1600,
  // The free prompt.
  prompt: 2000,
  // The answer.
  text: 20_000,
} as const;

// "text": the text in the picture; "prompt": the person's own instruction.
export type PictureMode = "text" | "prompt";
// Where the answer goes: a document takes Markdown, a board and a sheet
// plain text; a board makes shapes from the diagram kinds it can read.
export type PicturePlace = "document" | "board" | "ink";
export type PictureAnswer = { kind: "text"; text: string } | { kind: "diagram"; source: string };
