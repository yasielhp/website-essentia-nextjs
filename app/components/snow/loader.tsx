"use client";

import { useEffect } from "react";
import { whenPageIdle } from "@components/promo-modal/idle";
import { REDUCED_MOTION_QUERY, snowWanted } from "./season";

/**
 * Where the winter snow enters the public site. It renders NOTHING, ever: in
 * the browser, once the page has loaded and is idle, it asks whether it is the
 * season and whether the visitor wants motion (`snowWanted`), and only then
 * loads the snow's code, as a chunk of its own, and starts it. Out of season
 * that chunk is never downloaded, and the page's first paint and first input
 * never wait on it.
 *
 * The snow is an extra: a chunk that cannot be loaded is logged and the page
 * goes on without it. Leaving the layout (never, in practice) stops it.
 *
 * Mounted in the page layout, beside the welcome window's loader, so the
 * dashboard, the account pages, the 404 and the error screens have no snow.
 */
export function SnowLoader() {
  useEffect(() => {
    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia(REDUCED_MOTION_QUERY).matches;
    if (!snowWanted({ now: new Date(), reducedMotion })) return;

    let cancelled = false;
    let stop: (() => void) | null = null;
    const cancelIdle = whenPageIdle(() => {
      import("./snow")
        .then(({ startSnow }) => {
          if (!cancelled) stop = startSnow();
        })
        .catch((error: unknown) => {
          console.error("[snow] the snow could not be loaded:", error);
        });
    });
    return () => {
      cancelled = true;
      cancelIdle();
      stop?.();
    };
  }, []);

  return null;
}
