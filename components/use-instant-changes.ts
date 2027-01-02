"use client";
// What someone does in a database that a view loaded itself – embedded in a
// text, on a dashboard, in the frame beside the page, a record opened from a
// relation – shows at once, as in the open database (lib/optimistic-
// commands.ts): a layer over the data until the stored state is there. A
// refusal of the server takes it back; the caller shows the message.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { layerShows, withLayers, type InstantLayer } from "@/lib/instant-layers";
import { commandOverlay, type Command, type PageLike } from "@/lib/optimistic-commands";

let layerCount = 0;

export function useInstantChanges<T extends PageLike>(data: T | null, person: { id: string; name: string }) {
  const [layers, setLayers] = useState<InstantLayer<T>[]>([]);
  const latest = useRef({ data, person });
  latest.current = { data, person };
  const shown = useMemo(() => (data && layers.length ? withLayers(data, layers) : data), [data, layers]);
  // What the data has by now goes.
  useEffect(() => {
    if (layers.some((layer) => !layerShows(layer, data))) setLayers((list) => list.filter((layer) => layerShows(layer, data)));
  }, [layers, data]);
  // `settle`: loads the stored state; that it failed does not make the
  // change fail, the next reload brings it.
  const run = useCallback(async <R,>(command: Command, send: () => Promise<R>, settle?: () => Promise<unknown>): Promise<R> => {
    const { person } = latest.current;
    const apply = commandOverlay<T>(command, { userId: person.id, userName: person.name, data: latest.current.data })?.page;
    const id = ++layerCount;
    if (apply) setLayers((list) => [...list, { id, apply }]);
    let result: R;
    try {
      result = await send();
    } catch (error) {
      if (apply) setLayers((list) => list.filter((layer) => layer.id !== id));
      throw error;
    }
    const loaded = !settle || (await settle().then(() => true, () => false));
    if (apply) setLayers((list) => list.map((layer) => (layer.id === id ? { id, apply, stored: true, ...(loaded ? {} : { over: latest.current.data }) } : layer)));
    return result;
  }, []);
  return { shown, run };
}
