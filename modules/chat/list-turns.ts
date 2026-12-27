import { database } from "@/modules/platform/db";
import { poolSize } from "@/modules/platform/db-driver";
import { HttpError } from "@/modules/platform/http-error";
import type { Identity } from "@/modules/shared/types";
import { listChannels } from "./chat";

type Line = { running: number; waiting: Set<() => void> };

export function takeTurns(atOnce: number, longestWait: number) {
  let running = 0;
  const lines = new Map<string, Line>();
  const callNext = () => {
    let next: Line | undefined;
    for (const line of lines.values()) if (line.waiting.size && (!next || line.running < next.running)) next = line;
    const [go] = next?.waiting ?? [];
    if (go && running < atOnce) go();
  };
  const toTheEnd = (name: string, line: Line) => {
    lines.delete(name);
    if (line.running || line.waiting.size) lines.set(name, line);
  };
  return async <T>(name: string, work: () => Promise<T>, caller?: AbortSignal): Promise<T> => {
    if (caller?.aborted) throw new HttpError(499, "Abgebrochen.");
    const line = lines.get(name) ?? { running: 0, waiting: new Set() };
    lines.set(name, line);
    const start = () => {
      running++;
      line.running++;
    };
    if (running < atOnce) start();
    else
      await new Promise<void>((resolve, reject) => {
        const leave = () => {
          clearTimeout(timer);
          caller?.removeEventListener("abort", giveUp);
          line.waiting.delete(go);
        };
        const go = () => {
          leave();
          start();
          resolve();
        };
        const giveUp = () => {
          leave();
          if (!line.running && !line.waiting.size) lines.delete(name);
          reject(new HttpError(499, "Abgebrochen."));
        };
        const timer = setTimeout(go, longestWait);
        caller?.addEventListener("abort", giveUp);
        line.waiting.add(go);
      });
    try {
      if (caller?.aborted) throw new HttpError(499, "Abgebrochen.");
      return await work();
    } finally {
      running--;
      line.running--;
      toTheEnd(name, line);
      callNext();
    }
  };
}

export const listsAtOnce = (pool: number) => Math.min(5, Math.ceil(pool / 2));
const turn = takeTurns(listsAtOnce(poolSize()), 10_000);

export async function listChannelsInTurn(user: Identity, workspaceId: string, caller?: AbortSignal) {
  const read = () => listChannels(user, workspaceId);
  return database().backend === "postgres" ? await turn(workspaceId, read, caller) : await read();
}
