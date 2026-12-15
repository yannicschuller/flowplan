import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";
import type { BlockId } from "../../modules/feature-modules/feature-blocks";
import type { MediaLocale, MediaTheme } from "../../modules/feature-modules/feature-media";
import type { JsonValue } from "../../modules/shared/json-value";

// A scripted demo of a building block (scripts/feature-media/demos.ts).

export type DemoIds = {
  userId: string;
  workspaceId: string;
  spaceId: string;
  documentId: string;
  databaseId: string;
  workflowId: string;
};

export type DemoContext = {
  lang: MediaLocale;
  theme: MediaTheme;
  origin: string;
  // The throwaway server's data directory (its SQLite file): the demos
  // that need colleagues add them there (as tests/browser does).
  dataDir: string;
  ids: DemoIds;
  api: APIRequestContext;
  // The text of the demo's language: tx("Deutsch", "English").
  tx: (de: string, en: string) => string;
  // The local stand-in for an AI provider (./ai-stand-in.ts): its address
  // and the answer it streams next.
  ai: { base: string; answer: (pieces: string[]) => void };
  // POST /api/command as the demo account.
  command: (data: Record<string, JsonValue | undefined>) => Promise<any>;
  // A page of the demo's own (moved to the trash after the recording, so
  // the next recording starts from the same content).
  fixture: (options: { kind?: string; title: string; html?: string; parentId?: string }) => Promise<string>;
  // Replaces a document's content by HTML (modules/document-model/document-server.ts).
  setHtml: (pageId: string, html: string) => Promise<void>;
  // Opens an address of the app with the clock fixed and waits until it
  // has settled.
  open: (path: string) => Promise<void>;
  settle: () => Promise<void>;
  // The server's clock (it starts at FIXED_TIME when the server starts).
  serverNow: () => number;
  // What prepare() hands to play() (a page id, a file).
  state: { widths?: number[]; channel?: string; others?: { context: BrowserContext; page: Page }[]; pageId?: string; package?: Buffer };
  // Takes the still now (else the last frame is the still).
  still: () => Promise<void>;
};

export type Demo = {
  id: BlockId;
  // What the loop shows, for the review sheet and the commit.
  shows: string;
  // Before the recording: makes the content and opens the page; returns
  // when the screen is ready.
  prepare: (page: Page, ctx: DemoContext) => Promise<void>;
  // The recorded part: 3–6 seconds of clicks and typing. Calls ctx.still()
  // at the moment that shows the block best.
  play: (page: Page, ctx: DemoContext) => Promise<void>;
  // Keeps the sidebar (default: hidden, the block fills the window).
  sidebar?: boolean;
  // Time runs from FIXED_TIME instead of standing still (a stopwatch).
  clockRuns?: boolean;
  // After the recording, also when it failed: closes what the demo opened
  // besides its page (a colleague's browser), removes what fixture() does
  // not (meetings).
  after?: (ctx: DemoContext) => Promise<void>;
};
