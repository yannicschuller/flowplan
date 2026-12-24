// Keeps `title` as the tab's title until the returned function is called,
// which brings the page's own title back (modules/app-shell/ui/document-title.tsx).
//
// Next streams the layout's <title> (app/layout.tsx, generateMetadata): it can
// arrive after the workspace has set its title, and React puts it in front of
// the one already there. The browser shows the first, so the tab stayed at
// "Flowplan". Whatever appears in the head later is therefore written over and
// remembered as the page's own title.
export function keepDocumentTitle(title: string): () => void {
  let own = document.title;
  const wanted = title.replace(/[\t\n\f\r ]+/g, " ").trim(); // as document.title reads
  const apply = () => {
    const shown = document.title;
    if (shown === wanted) return;
    if (shown) own = shown;
    document.title = title;
  };
  apply();
  const observer = new MutationObserver(apply);
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  return () => {
    observer.disconnect();
    if (own) document.title = own;
  };
}
