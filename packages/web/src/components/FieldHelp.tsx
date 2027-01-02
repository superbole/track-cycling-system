import { useState, type ReactNode } from "react";

type FieldHelpProps = {
  /** Id of the help text; add it to the field's aria-describedby. */
  id: string;
  /** Short name of the field, used in the button label. */
  label: string;
  children: ReactNode;
};

/**
 * Small "?" button that reveals help text on click/tap, keyboard (Enter/Space,
 * Escape to close) and hover. The text stays in the DOM so a field can reference
 * it with aria-describedby.
 */
export function FieldHelp({ id, label, children }: FieldHelpProps) {
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const open = pinned || hovered;
  return (
    <span
      className="field-help"
      // Mouse only: a tap also fires the hover events, which would keep the help open.
      onPointerEnter={(event) => setHovered(event.pointerType === "mouse")}
      onPointerLeave={() => setHovered(false)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setPinned(false);
          setHovered(false);
        }
      }}
    >
      <button
        type="button"
        className="button button--ghost field-help__button"
        aria-label={`Help: ${label}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setPinned((value) => !value)}
      >
        ?
      </button>
      <span id={id} className="status__body status__body--compact field-help__text" hidden={!open}>
        {children}
      </span>
    </span>
  );
}
