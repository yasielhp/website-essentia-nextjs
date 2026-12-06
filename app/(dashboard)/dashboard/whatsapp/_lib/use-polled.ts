"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiResult } from "./api";
import { createPoller, type Poller } from "./poller";

/**
 * A read that is repeated while the screen is open: the thread every 10
 * seconds, the list every 20. The rules are the poller's (`poller.ts`: one
 * request at a time, nothing while the tab is hidden, backoff on errors, a
 * refusal ends it); this hook is the React side of them.
 *
 *  - `key` names WHAT is read (a conversation, a filter and a search). When it
 *    changes the old chain stops, what it brought is no longer shown, and a
 *    new one starts with a read at once. An answer to a key that is no longer
 *    the current one never reaches the screen.
 *  - `status`: `loading` before the first answer, `ready` with data, `failed`
 *    when the first read could not be made (the screen offers to try again),
 *    `missing` when the server says there is no such thing, `denied` when the
 *    session is over or this account may not read the inbox.
 *  - A refresh that fails AFTER there is data keeps the data on screen and
 *    sets `refreshFailed`; the next success clears it.
 *  - `readAt` is the instant the data was read (the screen's clock), which is
 *    what a countdown that started on the server counts from.
 */

export type PolledStatus =
  "idle" | "loading" | "ready" | "failed" | "missing" | "denied";

type Held<T> = {
  key: string;
  status: Exclude<PolledStatus, "idle" | "loading">;
  data: T | null;
  readAt: number;
  refreshFailed: boolean;
};

export type Polled<T> = {
  status: PolledStatus;
  data: T | null;
  readAt: number;
  refreshFailed: boolean;
  /** Reads now (the screen knows something changed). */
  reload: () => void;
  /** Puts something into the data the screen holds, until the next read replaces it. */
  patch: (change: (data: T) => T) => void;
};

export function usePolled<T>(options: {
  /** What is read; null reads nothing. */
  key: string | null;
  intervalMs: number;
  load: () => Promise<ApiResult<T>>;
}): Polled<T> {
  const { key, intervalMs } = options;
  const [held, setHeld] = useState<Held<T> | null>(null);
  const loadRef = useRef(options.load);
  const pollerRef = useRef<Poller | null>(null);

  useEffect(() => {
    loadRef.current = options.load;
  });

  useEffect(() => {
    if (key === null) return;
    let active = true;
    const poller = createPoller({
      intervalMs,
      isHidden: () => document.visibilityState === "hidden",
      setTimer: (callback, ms) => window.setTimeout(callback, ms),
      clearTimer: (timer) => window.clearTimeout(timer as number),
      run: async () => {
        const result = await loadRef.current();
        if (!active) return "stop";
        if (result.ok) {
          setHeld({
            key,
            status: "ready",
            data: result.value,
            readAt: Date.now(),
            refreshFailed: false,
          });
          return "ok";
        }
        if (result.error === "forbidden") {
          setHeld((prev) => ({
            key,
            status: "denied",
            data: prev?.key === key ? prev.data : null,
            readAt: prev?.readAt ?? 0,
            refreshFailed: true,
          }));
          return "stop";
        }
        if (result.error === "not_found" || result.error === "invalid") {
          setHeld({
            key,
            status: "missing",
            data: null,
            readAt: 0,
            refreshFailed: false,
          });
          return "stop";
        }
        setHeld((prev) =>
          prev?.key === key && prev.status === "ready"
            ? { ...prev, refreshFailed: true }
            : {
                key,
                status: "failed",
                data: null,
                readAt: 0,
                refreshFailed: true,
              },
        );
        return "retry";
      },
    });
    pollerRef.current = poller;
    const onVisibility = () => poller.visibilityChanged();
    const onOnline = () => poller.trigger();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    poller.start();
    return () => {
      active = false;
      poller.stop();
      if (pollerRef.current === poller) pollerRef.current = null;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, [key, intervalMs]);

  const reload = useCallback(() => {
    pollerRef.current?.trigger();
  }, []);

  const patch = useCallback(
    (change: (data: T) => T) => {
      setHeld((prev) =>
        prev && prev.key === key && prev.data !== null
          ? { ...prev, data: change(prev.data) }
          : prev,
      );
    },
    [key],
  );

  if (key === null) {
    return {
      status: "idle",
      data: null,
      readAt: 0,
      refreshFailed: false,
      reload,
      patch,
    };
  }
  if (!held || held.key !== key) {
    return {
      status: "loading",
      data: null,
      readAt: 0,
      refreshFailed: false,
      reload,
      patch,
    };
  }
  return {
    status: held.status,
    data: held.data,
    readAt: held.readAt,
    refreshFailed: held.refreshFailed,
    reload,
    patch,
  };
}
