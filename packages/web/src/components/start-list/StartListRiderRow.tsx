import { InlineError } from "../InlineError";
import type { RiderStatusCode, StartListEntryOfficial } from "@tcs/shared";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { DropIndicatorPosition } from "../../lib/startListDropTarget.js";
import {
  START_LIST_LONG_PRESS_MS,
  gripMoveCancelsLongPress,
  startListPickUpHaptic,
} from "../../lib/startListGripDrag.js";
import type { SwipeAction } from "../../lib/startListPermissions.js";

const SWIPE_COMMIT_PX = 72;
const SWIPE_LABEL_PX = 10;
const SWIPE_LOCK_PX = 12;

export type StartListRiderRowProps = {
  row: StartListEntryOfficial;
  position?: number;
  canReorder: boolean;
  canSwipe: boolean;
  statusPending: boolean;
  /** Tab-focus the row surface so keyboard users reach status actions without a drag handle. */
  statusRowFocus?: boolean;
  swipe: { right?: SwipeAction; left?: SwipeAction };
  onSwipeAction: (action: SwipeAction) => void;
  onClearScratch?: () => void;
  scratchStatusLabel?: RiderStatusCode;
  /** Status-change error for this row, shown under the row that triggered it. */
  errorMessage?: string;
  readOnlyStatus?: RiderStatusCode | null;
  dropIndicator?: DropIndicatorPosition;
  reorderHandle?: {
    onGrab: () => void;
    onPointerMove: (clientX: number, clientY: number) => void;
    onCompleteDrop: (clientX: number, clientY: number) => void;
    onCancelDrag: () => void;
    onKeyDown: (event: KeyboardEvent) => void;
    tabIndex: number;
    "aria-label": string;
    dragging: boolean;
  };
  dropTargetProps?: {
    "data-drop-section"?: string;
    onDragOver?: (event: React.DragEvent) => void;
    onDrop?: (event: React.DragEvent) => void;
  };
};

function actionLabel(action: SwipeAction): string {
  return action === "dns" ? "DNS" : "Withdrawn";
}

export function StartListRiderRow({
  row,
  position,
  canReorder,
  canSwipe,
  statusPending,
  statusRowFocus = false,
  swipe,
  onSwipeAction,
  onClearScratch,
  scratchStatusLabel,
  errorMessage,
  readOnlyStatus,
  reorderHandle,
  dropTargetProps,
  dropIndicator = null,
}: StartListRiderRowProps) {
  const [offset, setOffset] = useState(0);
  const startX = useRef(0);
  const startY = useRef(0);
  const swipeMode = useRef<"undecided" | "horizontal" | "vertical">("undecided");
  const swipeActive = useRef(false);
  const pointerIdRef = useRef<number | null>(null);
  const gripPointerIdRef = useRef<number | null>(null);
  const gripHandleRef = useRef<HTMLButtonElement | null>(null);
  const gripStartRef = useRef({ x: 0, y: 0 });
  const gripDragActiveRef = useRef(false);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressCancelledRef = useRef(false);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const clearGripLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    gripPointerIdRef.current = null;
    longPressCancelledRef.current = false;
  };

  const resetGripDrag = () => {
    clearGripLongPress();
    gripDragActiveRef.current = false;
  };
  const label = `#${row.entry.raceNumber} ${row.entry.firstName} ${row.entry.lastName}`;
  const scratch = row.status === "DNS" || row.status === "WD";
  const showLeftReveal = offset < -SWIPE_LABEL_PX && swipe.left;
  const showRightReveal = offset > SWIPE_LABEL_PX && swipe.right;

  const resetSwipe = () => {
    setOffset(0);
    swipeMode.current = "undecided";
    swipeActive.current = false;
    pointerIdRef.current = null;
  };

  const onSurfacePointerDown = (event: React.PointerEvent) => {
    if (!canSwipe || scratch || readOnlyStatus || statusPending) {
      return;
    }
    if (
      (event.target as HTMLElement).closest(
        ".start-list-drag-handle, .start-list-row__desktop-actions button",
      )
    ) {
      return;
    }
    startX.current = event.clientX;
    startY.current = event.clientY;
    swipeMode.current = "undecided";
    swipeActive.current = true;
    pointerIdRef.current = event.pointerId;
  };

  const onSurfacePointerMove = (event: React.PointerEvent) => {
    if (!swipeActive.current || pointerIdRef.current !== event.pointerId) {
      return;
    }
    const dx = event.clientX - startX.current;
    const dy = event.clientY - startY.current;
    if (swipeMode.current === "undecided") {
      if (Math.abs(dx) < SWIPE_LOCK_PX && Math.abs(dy) < SWIPE_LOCK_PX) {
        return;
      }
      if (Math.abs(dy) > Math.abs(dx)) {
        swipeMode.current = "vertical";
        swipeActive.current = false;
        return;
      }
      swipeMode.current = "horizontal";
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    }
    if (swipeMode.current !== "horizontal") {
      return;
    }
    event.preventDefault();
    let next = dx;
    if (dx > 0 && !swipe.right) {
      next = 0;
    }
    if (dx < 0 && !swipe.left) {
      next = 0;
    }
    setOffset(next);
  };

  const onSurfacePointerUp = (event: React.PointerEvent) => {
    if (swipeMode.current !== "horizontal") {
      resetSwipe();
      return;
    }
    const committed =
      (offset >= SWIPE_COMMIT_PX && swipe.right) || (offset <= -SWIPE_COMMIT_PX && swipe.left);
    if (committed && !statusPending) {
      onSwipeAction(offset > 0 ? "dns" : "wd");
    }
    if (swipeMode.current === "horizontal") {
      try {
        (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
      } catch {
        /* already released */
      }
    }
    resetSwipe();
  };

  const onHandlePointerDown = (event: React.PointerEvent) => {
    if (!canReorder || !reorderHandle || gripDragActiveRef.current) {
      return;
    }
    const handle = event.currentTarget as HTMLButtonElement;
    gripHandleRef.current = handle;
    gripPointerIdRef.current = event.pointerId;
    gripStartRef.current = { x: event.clientX, y: event.clientY };
    longPressCancelledRef.current = false;
    const pointerId = event.pointerId;
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      if (
        longPressCancelledRef.current ||
        gripPointerIdRef.current !== pointerId ||
        !reorderHandle
      ) {
        return;
      }
      gripDragActiveRef.current = true;
      startListPickUpHaptic();
      reorderHandle.onGrab();
      try {
        gripHandleRef.current?.setPointerCapture(pointerId);
      } catch {
        /* pointer already released */
      }
    }, START_LIST_LONG_PRESS_MS);
  };

  const onHandlePointerMove = (event: React.PointerEvent) => {
    if (!reorderHandle) {
      return;
    }
    if (!gripDragActiveRef.current) {
      if (
        gripPointerIdRef.current !== event.pointerId ||
        longPressCancelledRef.current ||
        longPressTimerRef.current == null
      ) {
        return;
      }
      const dx = event.clientX - gripStartRef.current.x;
      const dy = event.clientY - gripStartRef.current.y;
      if (gripMoveCancelsLongPress(dx, dy)) {
        longPressCancelledRef.current = true;
        clearGripLongPress();
      }
      return;
    }
    event.preventDefault();
    reorderHandle.onPointerMove(event.clientX, event.clientY);
  };

  const onHandlePointerUp = (event: React.PointerEvent) => {
    if (!reorderHandle) {
      return;
    }
    if (!gripDragActiveRef.current) {
      clearGripLongPress();
      return;
    }
    reorderHandle.onCompleteDrop(event.clientX, event.clientY);
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
    resetGripDrag();
  };

  const onHandlePointerCancel = () => {
    if (gripDragActiveRef.current) {
      reorderHandle?.onCancelDrag();
    }
    resetGripDrag();
  };

  return (
    <li
      className={`start-list-row${scratch ? " start-list-row--scratch" : ""}${reorderHandle?.dragging ? " start-list-row--dragging" : ""}${dropIndicator ? " start-list-row--drop-target" : ""}`}
      data-entry-id={row.entryId}
      data-drop-section={dropTargetProps?.["data-drop-section"]}
      onDragOver={dropTargetProps?.onDragOver}
      onDrop={dropTargetProps?.onDrop}
    >
      {dropIndicator === "before" ? (
        <div
          className="start-list-drop-indicator"
          data-testid="start-list-drop-indicator"
          aria-hidden
        />
      ) : null}
      {showLeftReveal ? (
        <div className="start-list-row__reveal start-list-row__reveal--left start-list-row__reveal--active">
          {swipe.left ? actionLabel(swipe.left) : null}
        </div>
      ) : null}
      {showRightReveal ? (
        <div className="start-list-row__reveal start-list-row__reveal--right start-list-row__reveal--active">
          {swipe.right ? actionLabel(swipe.right) : null}
        </div>
      ) : null}
      <div
        className="start-list-row__surface"
        tabIndex={statusRowFocus ? 0 : undefined}
        style={{
          transform: offset ? `translateX(${offset}px)` : undefined,
          zIndex: offset ? 2 : undefined,
        }}
        onPointerDown={onSurfacePointerDown}
        onPointerMove={onSurfacePointerMove}
        onPointerUp={onSurfacePointerUp}
        onPointerCancel={resetSwipe}
      >
        {reorderHandle ? (
          <button
            type="button"
            className="start-list-drag-handle"
            aria-label={reorderHandle["aria-label"]}
            tabIndex={reorderHandle.tabIndex}
            onKeyDown={reorderHandle.onKeyDown}
            onPointerDown={onHandlePointerDown}
            onPointerMove={onHandlePointerMove}
            onPointerUp={onHandlePointerUp}
            onPointerCancel={onHandlePointerCancel}
          >
            <svg
              className="start-list-drag-grip"
              width="20"
              height="20"
              viewBox="0 0 20 20"
              aria-hidden
            >
              <circle cx="7" cy="6" r="1.5" fill="currentColor" />
              <circle cx="13" cy="6" r="1.5" fill="currentColor" />
              <circle cx="7" cy="10" r="1.5" fill="currentColor" />
              <circle cx="13" cy="10" r="1.5" fill="currentColor" />
              <circle cx="7" cy="14" r="1.5" fill="currentColor" />
              <circle cx="13" cy="14" r="1.5" fill="currentColor" />
            </svg>
          </button>
        ) : (
          <span className="start-list-drag-placeholder" aria-hidden />
        )}
        {position != null ? <span className="start-list-row__pos">{position}</span> : null}
        <span className="start-list-row__name">{label}</span>
        {scratchStatusLabel ? (
          <span className="start-list-row__badge">{scratchStatusLabel}</span>
        ) : null}
        {readOnlyStatus ? <span className="start-list-row__badge">{readOnlyStatus}</span> : null}
        {scratch && onClearScratch ? (
          <button
            type="button"
            className="button button--ghost button--small"
            disabled={statusPending}
            onClick={(event) => {
              event.stopPropagation();
              onClearScratch();
            }}
          >
            Restore
          </button>
        ) : null}
        {canSwipe && !scratch && !readOnlyStatus ? (
          <span className="start-list-row__desktop-actions">
            {swipe.right ? (
              <button
                type="button"
                className="button button--ghost button--small"
                disabled={statusPending}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onSwipeAction("dns");
                }}
              >
                DNS
              </button>
            ) : null}
            {swipe.left ? (
              <button
                type="button"
                className="button button--ghost button--small"
                disabled={statusPending}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onSwipeAction("wd");
                }}
              >
                Withdrawn
              </button>
            ) : null}
          </span>
        ) : null}
      </div>
      <InlineError
        id={`start-list-row-error-${row.entryId}`}
        message={errorMessage}
        testId="start-list-row-error"
      />
      {dropIndicator === "after" ? (
        <div
          className="start-list-drop-indicator start-list-drop-indicator--after"
          data-testid="start-list-drop-indicator"
          aria-hidden
        />
      ) : null}
    </li>
  );
}
