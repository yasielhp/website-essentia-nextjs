"use client";

import { useSyncExternalStore } from "react";
import { inboxApi } from "./client";
import { createCountsStore, type Counts } from "./counts-store";
import { playIncomingCue } from "./cue";

/**
 * The menu's counter as this page runs it: one store for the whole page (the
 * sidebar and the phone's drawer both draw it), reading every 20 seconds while
 * somebody watches and the tab is shown, and playing the cue when the unread
 * total goes up.
 */

/** The wait between two readings. */
export const COUNTS_INTERVAL_MS = 20_000;

const NOTHING_YET: Counts = { unread: null, unanswered: null };

const store = createCountsStore({
  read: () => inboxApi.summary(),
  cue: playIncomingCue,
  intervalMs: COUNTS_INTERVAL_MS,
  isHidden: () =>
    typeof document !== "undefined" && document.visibilityState === "hidden",
  setTimer: (callback, ms) => window.setTimeout(callback, ms),
  clearTimer: (timer) => window.clearTimeout(timer as number),
  listenVisibility: (callback) => {
    document.addEventListener("visibilitychange", callback);
    return () => document.removeEventListener("visibilitychange", callback);
  },
});

/** The numbers of the menu; `null` until the first reading (and for good if it was refused). */
export function useCounts(): Counts {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    () => NOTHING_YET,
  );
}

/** Reads the numbers now: after the team read, closed or answered something. */
export function refreshCounts(): void {
  store.refresh();
}
