import { Check } from "@phosphor-icons/react/dist/ssr";

// A checkbox on a board or gallery card (#1823), in the app and on published
// pages: ticked or not, with its name, for a box alone says nothing.
export function CardCheck({ name, checked, state }: { name: string; checked: boolean; state: string }) {
  return (
    <span className="card-check">
      <span className={`check-display${checked ? " checked" : ""}`} aria-hidden="true">
        {checked && <Check size={12} weight="bold" />}
      </span>
      {name}
      <span className="sr-only">: {state}</span>
    </span>
  );
}
