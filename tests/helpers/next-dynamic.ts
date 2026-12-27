// next/dynamic for tests that draw components without Next (render-database):
// the part is loaded and drawn, also with `ssr: false`.
import { createElement, lazy, Suspense, type ComponentType } from "react";
type Loaded = ComponentType | { default: ComponentType };
export default function dynamic(load: () => Promise<Loaded>) {
  const Part = lazy(async () => {
    const part = await load();
    return "default" in part ? part : { default: part };
  });
  return (props: object) => createElement(Suspense, { fallback: null }, createElement(Part, props));
}
