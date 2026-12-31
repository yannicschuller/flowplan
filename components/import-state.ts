// Leaving or reloading the page while an import's file uploads
// (components/import-client.ts) would stop the upload: the browser asks
// first. Not tied to the panel – the upload goes on when the panel is gone.
// `uploading()` returns the call that ends it.
let uploads = 0;
const warn = (event: BeforeUnloadEvent) => event.preventDefault();
export function uploading() {
  if (uploads++ === 0) window.addEventListener("beforeunload", warn);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    if (--uploads === 0) window.removeEventListener("beforeunload", warn);
  };
}
