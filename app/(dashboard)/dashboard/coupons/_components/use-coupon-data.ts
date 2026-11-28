"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { listSegments } from "@/actions/campaigns";
import { fetchCouponScope } from "@/services/coupon-scope.client";
import { getAccessToken } from "@/lib/client-session";
import type { ScopeService } from "@/lib/coupons/scope-options";

/** What the scope picker reads: not yet, not at all, or the services with their session types. */
export type ScopeLoad =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; services: ScopeService[] };

/** The saved segments of Campaigns the "who" picker offers. Read only when it is asked for. */
export type SegmentsLoad =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; segments: { id: string; name: string }[] };

/**
 * The services and session types, read once when the form opens. A failure is
 * kept as one (and can be retried): an empty list would read as "nothing to
 * pick" and make the coupon's saved services look unknown.
 */
export function useScopeLoad(): { load: ScopeLoad; retry: () => void } {
  const [load, setLoad] = useState<ScopeLoad>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void fetchCouponScope().then((result) => {
      if (cancelled) return;
      setLoad(
        result.ok
          ? { status: "ready", services: result.services }
          : { status: "failed" },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setLoad({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  return { load, retry };
}

/**
 * The saved segments, read the first time `need()` is called (a coupon for
 * everyone never touches them) and again on `retry`. Only the names are kept:
 * the counts `listSegments` also answers are the campaigns' (they count
 * drafts and pending bookings as bookings) and would not be what a coupon
 * reaches, so they are not shown here.
 */
export function useSegmentsLoad(): {
  load: SegmentsLoad;
  need: () => void;
  retry: () => void;
} {
  const [load, setLoad] = useState<SegmentsLoad>({ status: "idle" });
  const started = useRef(false);

  const run = useCallback(() => {
    setLoad({ status: "loading" });
    void listSegments(getAccessToken())
      .then((list) => {
        setLoad(
          list.failed
            ? { status: "failed" }
            : {
                status: "ready",
                segments: list.segments.map((s) => ({
                  id: s.id.toLowerCase(),
                  name: s.name,
                })),
              },
        );
      })
      .catch(() => setLoad({ status: "failed" }));
  }, []);

  const need = useCallback(() => {
    if (started.current) return;
    started.current = true;
    run();
  }, [run]);

  return { load, need, retry: run };
}
