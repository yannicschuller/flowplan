// At most `atOnce` at a time, the others in the order they came:
//   const turn = turns(2);
//   const done = await turn(); try { … } finally { done(); }
export function turns(atOnce: number) {
  let free = atOnce;
  const waiting: (() => void)[] = [];
  return async function turn(): Promise<() => void> {
    if (free > 0) free--;
    else await new Promise<void>((go) => waiting.push(go));
    let over = false;
    return () => {
      if (over) return;
      over = true;
      // Handed on, or free again.
      const next = waiting.shift();
      if (next) next();
      else free++;
    };
  };
}

// Files on their way into a page (components/editor.tsx). A photo is unpacked
// whole before it is made smaller, 48 MB for 12 megapixels: forty dropped at
// once took the tab down with every upload that was running. Other files
// wait for each other only, not behind the photos.
const photos = turns(2);
const files = turns(4);
export const uploadTurn = (photo: boolean) => (photo ? photos() : files());
