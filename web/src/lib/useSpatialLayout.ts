import { useEffect, useState } from "react";
import { COMPACT_MEDIA } from "./mobileViewport";
import { useViewportMatch } from "./useCompactViewport";

const focusKey = "commons.spatial.focus";
const sheetMedia = `(max-width: 1060px), ${COMPACT_MEDIA}`;

export function useSpatialLayout() {
  const sheetLayout = useViewportMatch(sheetMedia);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(() => {
    try { return localStorage.getItem(focusKey) === "1"; }
    catch { return false; }
  });

  useEffect(() => {
    if (!sheetLayout) setSheetOpen(false);
  }, [sheetLayout]);

  function toggleFocusMode() {
    const next = !focusMode;
    setFocusMode(next);
    try { localStorage.setItem(focusKey, next ? "1" : "0"); }
    catch { /* Keep the preference for this visit when storage is unavailable. */ }
  }
  return { sheetLayout, sheetOpen: sheetLayout && sheetOpen, setSheetOpen, focusMode, toggleFocusMode };
}
