import { useEffect, useState } from "react";
import { COMPACT_MEDIA } from "./mobileViewport";

export function useViewportMatch(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia(query);
    const sync = () => setMatches(media.matches);
    sync();
    media.addEventListener?.("change", sync);
    return () => media.removeEventListener?.("change", sync);
  }, [query]);
  return matches;
}

export function useCompactViewport(): boolean {
  return useViewportMatch(COMPACT_MEDIA);
}
