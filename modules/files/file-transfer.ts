// One file on its way into another folder through this device
// (modules/encrypted-folders/ui/encrypted-files.ts transferFiles): read, sent under an id
// chosen here, then what follows, such as the original into the trash. Run
// again after a failure it goes on where it stopped. The id stays the same,
// so a copy whose answer was lost is found by the server and not made twice.
import { errorMessage } from "@/modules/platform/error-message";
import { repeated, waitFor } from "@/modules/ui/upload-retry";

// The copy is there, but not what follows it: the original was left.
export class OriginalLeft extends Error {}

export function fileTransfer<T, Sent = unknown, After = unknown>({ read, send, after, wait = waitFor }: {
  read: (signal: AbortSignal) => Promise<T>;
  send: (content: T, id: string, signal: AbortSignal, onShare: (share: number) => void) => Promise<Sent>;
  after: readonly (() => Promise<After>)[];
  wait?: (ms: number) => Promise<void>;
}) {
  const id = crypto.randomUUID();
  let arrived = false,
    followed = 0;
  return async (signal: AbortSignal, onShare: (share: number) => void) => {
    if (!arrived) {
      const content = await repeated(() => read(signal), { signal, wait });
      await send(content, id, signal, onShare);
      arrived = true;
    }
    try {
      for (; followed < after.length; followed++) await repeated(after[followed], { signal, wait });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new OriginalLeft(errorMessage(error), { cause: error });
    }
  };
}
