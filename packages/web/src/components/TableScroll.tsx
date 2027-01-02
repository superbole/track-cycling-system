import { useEffect, useRef, useState, type ReactNode } from "react";

export type TableScrollProps = {
  children: ReactNode;
  className?: string;
};

/** Horizontal scroll wrapper with a cue when more columns sit off-screen (#242). */
export function TableScroll({ children, className }: TableScrollProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [showCue, setShowCue] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const update = () => {
      const overflow = el.scrollWidth - el.clientWidth > 4;
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
      setOverflows(overflow);
      setShowCue(overflow && !atEnd);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [children]);

  return (
    <div
      ref={ref}
      className={["table-scroll", showCue ? "table-scroll--more-cols" : "", className ?? ""]
        .filter(Boolean)
        .join(" ")}
      data-testid="table-scroll"
      // Keyboard users can only scroll an overflowing region if it can take focus.
      tabIndex={overflows ? 0 : undefined}
      role={overflows ? "group" : undefined}
      aria-label={overflows ? "Table, scrolls sideways" : undefined}
    >
      {children}
    </div>
  );
}
