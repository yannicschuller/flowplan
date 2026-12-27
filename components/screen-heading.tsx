// The page's own heading for screen readers where no heading of the screen
// says it: the title of an open page is a field one writes in, the start page
// may have no greeting, a phone's mail reader leaves out its folder. Not a
// second text on the page: the name alone, out of sight.
export function ScreenHeading({ title }: { title: string }) {
  return <div role="heading" aria-level={1} aria-label={title} className="sr-only" />;
}
