// Handwriting recognition on the device (the iPhone and iPad app,
// flowplan-app). Inside the app, `window.FlowplanApp.recognizeInk(request)`
// exists; elsewhere (browsers, the desktop app) there is no recognition and
// nothing here does anything.
//
// The contract:
//
//   window.FlowplanApp.recognizeInk({
//     id: string,
//     width: number, height: number,              // the sheet or block, in pt
//     strokes: [{ points: [[x, y], …] }, …],      // pen strokes only, pt, top left origin
//   })
//
// The app answers asynchronously with
//
//   window.dispatchEvent(new CustomEvent("flowplan:ink-recognized", {
//     detail: { id, text: string, lines: [{ text: string, box: [x, y, w, h] }] },
//   }))
//
// (boxes in the same pt coordinates). Used for search (the text is saved
// with the ink, modules/shared/ink/recognized.ts) and for "Convert to text" on a lasso
// selection. Safe for the server: no DOM access at import time.
import { parsedJson, type JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";
import { nativeApp } from "@/modules/ui/native-app";
import type { PageSize } from "@/modules/shared/ink/coords";
import type { InkItem } from "@/modules/shared/ink/model";
import { cleanRecognizedText, RECOGNIZED_LIMITS } from "@/modules/shared/ink/recognized";
import type { InkRecognitionRequest } from "@/modules/shared/native-app-types";

export const INK_RECOGNIZED_EVENT = "flowplan:ink-recognized";
export type InkRecognitionLine = { text: string; box: [number, number, number, number] };
export type InkRecognitionResult = { id: string; text: string; lines: InkRecognitionLine[] };

const recognizer = z.function();
export const recognitionAvailable = () => recognizer.safeParse(nativeApp()?.recognizeInk).success;

const r2 = (n: number) => Math.round(n * 100) / 100;
// The request for some ink: its pen strokes (highlighter and text are not
// handwriting to read). Null when there is no pen stroke.
export function recognitionRequest(id: string, size: PageSize, items: InkItem[]): InkRecognitionRequest | null {
  const strokes = items.flatMap((item) => {
    // Shapes are drawings, not handwriting.
    if (item.type !== "pen" || item.shape) return [];
    const points: [number, number][] = [];
    for (let i = 0; i + 2 < item.points.length; i += 3) points.push([r2(item.points[i]), r2(item.points[i + 1])]);
    return points.length ? [{ points }] : [];
  });
  if (!strokes.length) return null;
  return { id, width: r2(size.width), height: r2(size.height), strokes };
}

// The app's answer, checked: text only, boxes of four finite numbers.
const recognitionDetail = z.custom<{ id?: JsonValue; text?: JsonValue; lines?: JsonValue }>((value) => z.util.isObject(value) || Array.isArray(value));
const requestId = z.string().min(1);
const boxCoords = z.array(z.number());
const recognizedLine = z.object({ text: parsedJson.optional(), box: parsedJson.optional() });
const isBox = (coords: number[]): coords is InkRecognitionLine["box"] => coords.length === 4;
export function parseRecognition(detail: Parameters<typeof recognitionDetail.safeParse>[0]): InkRecognitionResult | null {
  const value = recognitionDetail.safeParse(detail).data;
  if (!value) return null;
  const id = requestId.safeParse(value.id);
  if (!id.success) return null;
  const lines: InkRecognitionLine[] = [];
  if (Array.isArray(value.lines))
    for (const raw of value.lines.slice(0, 500)) {
      const line = recognizedLine.safeParse(raw).data;
      const text = cleanRecognizedText(line?.text, RECOGNIZED_LIMITS.convert);
      const box = boxCoords.safeParse(Array.isArray(line?.box) ? line.box.slice(0, 4) : []).data;
      if (!text || !box) continue;
      const rounded = box.map(r2);
      if (isBox(rounded)) lines.push({ text, box: rounded });
    }
  const text = cleanRecognizedText(value.text, RECOGNIZED_LIMITS.convert) || lines.map((l) => l.text).join("\n");
  return { id: id.data, text, lines };
}

let counter = 0;
export const recognitionId = (purpose: string) => `${purpose}-${Date.now().toString(36)}-${(++counter).toString(36)}`;

// Asks the app; null without recognition, on failure or after `timeout` ms.
export function recognizeInk(request: InkRecognitionRequest, timeout = 20000): Promise<InkRecognitionResult | null> {
  const app = nativeApp();
  if (!app || !recognizer.safeParse(app.recognizeInk).success) return Promise.resolve(null);
  return new Promise((resolve) => {
    const done = (result: InkRecognitionResult | null) => {
      window.removeEventListener(INK_RECOGNIZED_EVENT, listen);
      clearTimeout(timer);
      resolve(result);
    };
    const listen = (event: Event) => {
      if (!("detail" in event)) return;
      const result = parseRecognition(event.detail);
      if (result?.id === request.id) done(result);
    };
    const timer = setTimeout(() => done(null), timeout);
    window.addEventListener(INK_RECOGNIZED_EVENT, listen);
    try {
      app.recognizeInk!(request);
    } catch {
      done(null);
    }
  });
}

// Where converted text goes on the page: the top left of the strokes, in a
// size read from the recognised lines (or the strokes' height).
export function convertedTextPlacement(result: InkRecognitionResult, box: { x: number; y: number; w: number; h: number }) {
  const lineCount = Math.max(1, result.text.split("\n").length);
  const heights = result.lines.map((l) => l.box[3]).filter((h) => h > 0).sort((a, b) => a - b);
  const lineHeight = heights.length ? heights[Math.floor(heights.length / 2)] : box.h / lineCount;
  const size = Math.round(Math.min(48, Math.max(8, lineHeight * 0.75)) * 10) / 10;
  return { x: r2(box.x), y: r2(box.y), size };
}
