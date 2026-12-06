"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { listSegments } from "@/actions/campaigns";
import { fetchCouponScope } from "@/services/coupon-scope.client";
import { getAccessToken } from "@/lib/client-session";
import type { ScopeService } from "@/lib/coupons/scope-options";

/** What the scope picker reads: not yet, not at all, or the services with their session types. */
export type ScopeLoad =
  | { status: "loading" }
  | { status: "failed" }
  | {
      status: "ready";
      services: ScopeService[];
      /** The name of every session type read, offered or not (see `tierLabelsOf`). */
      tierLabels: Record<string, string>;
      /** The title of every service read, on sale or not (see `serviceTitlesOf`). */
      serviceTitles: Record<string, string>;
    };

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
  // The services are named in the dashboard's language: their stored titles
  // are English.
  const locale = useDashboardLocale();

  useEffect(() => {
    let cancelled = false;
    void fetchCouponScope(locale).then((result) => {
      if (cancelled) return;
      setLoad(
        result.ok
          ? {
              status: "ready",
              services: result.services,
              tierLabels: result.tierLabels,
              serviceTitles: result.serviceTitles,
            }
          : { status: "failed" },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [attempt, locale]);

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
 *
 * KNOWN COST: `listSegments` loads every candidate contact and counts every
 * segment's audience just to hand back names. It is the only read of the saved
 * segments the dashboard has (the coupon's own actions are not to be touched
 * for this), it runs only when "a saved segment" is chosen, and a lighter
 * names-only action is a follow-up, not something to build here.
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
