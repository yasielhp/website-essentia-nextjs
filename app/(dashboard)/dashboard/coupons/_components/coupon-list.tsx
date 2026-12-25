"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconPlus } from "@/components/ui/icons";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { TableSkeleton } from "@/components/dashboard/skeletons";
import { listSegments } from "@/actions/campaigns";
import { listCoupons } from "@/actions/coupons";
import { getAccessToken } from "@/lib/client-session";
import { readFailureKind } from "@/lib/coupons/list-view";
import { newCouponHref } from "@/lib/coupons/routes";
import type { CouponView } from "@/lib/coupons/read";
import { CouponTable, EmptyCoupons } from "./coupon-table";

type Loaded =
  | { kind: "loading" }
  | { kind: "failed"; tooLarge: boolean }
  | { kind: "ready"; coupons: CouponView[] };

/**
 * The coupons of the centre. The read is the administrator's alone (the
 * server asks, and answers `forbidden` to anybody else, which here is a read
 * that failed). A read that fails is said as such with a way to try again:
 * never an empty list, which would read as "no coupons yet" and invite
 * creating a second WELCOME10.
 */
export function CouponList() {
  const t = useTranslations("dashboard.coupons");
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  // The names of the saved segments, read only when a coupon in the list is
  // for one (the column then says the segment's NAME, not "a saved segment").
  // KNOWN COST: `listSegments` also counts every segment's audience; it is the
  // only read of the names the dashboard has. A read that fails leaves the
  // names out and the column says what it always said.
  const [segmentNames, setSegmentNames] = useState<Record<string, string>>({});
  const wantsNames =
    loaded.kind === "ready" &&
    loaded.coupons.some((c) => c.eligibility?.kind === "segment");

  useEffect(() => {
    let cancelled = false;
    void listCoupons(getAccessToken())
      .then((reply) => {
        if (cancelled) return;
        setLoaded(
          reply.ok
            ? { kind: "ready", coupons: reply.coupons }
            : {
                kind: "failed",
                tooLarge: readFailureKind(reply.error) === "too_large",
              },
        );
      })
      .catch(() => {
        if (!cancelled) setLoaded({ kind: "failed", tooLarge: false });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(() => {
    if (!wantsNames) return;
    let cancelled = false;
    void listSegments(getAccessToken())
      .then((list) => {
        if (cancelled || list.failed) return;
        setSegmentNames(
          Object.fromEntries(list.segments.map((s) => [s.id, s.name])),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [wantsNames]);

  return (
    <div>
      {/* The bar over the page already names it: the title is for a screen
          reader, and the button sits where Campaigns has its own. */}
      <h1 className="sr-only">{t("title")}</h1>
      <div className="mb-6 flex items-center gap-3">
        <Button href={newCouponHref()} className="gap-2">
          <IconPlus />
          {t("new")}
        </Button>
      </div>

      {loaded.kind === "loading" && (
        <div
          aria-busy="true"
          className="border-sand-200 overflow-hidden rounded-2xl border bg-white"
        >
          <TableSkeleton cols={8} />
        </div>
      )}
      {loaded.kind === "failed" && loaded.tooLarge && (
        // A table longer than one read holds: trying again will not help.
        <p
          role="alert"
          className="text-petroleum-400 px-6 py-16 text-center text-sm"
        >
          {t("tooLarge")}
        </p>
      )}
      {loaded.kind === "failed" && !loaded.tooLarge && (
        <LoadFailed
          className="px-6 py-16"
          onRetry={() => {
            setLoaded({ kind: "loading" });
            setAttempt((n) => n + 1);
          }}
        />
      )}
      {loaded.kind === "ready" &&
        (loaded.coupons.length === 0 ? (
          <div className="border-sand-200 overflow-hidden rounded-2xl border bg-white">
            <EmptyCoupons />
          </div>
        ) : (
          <CouponTable coupons={loaded.coupons} segmentNames={segmentNames} />
        ))}
    </div>
  );
}
