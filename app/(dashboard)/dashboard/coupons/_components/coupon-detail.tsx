"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  CardSkeleton,
  HeaderSkeleton,
  LoadingRegion,
} from "@/components/dashboard/skeletons";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { getCoupon, listCouponUses } from "@/actions/coupons";
import { useDynamicBreadcrumb } from "@/context/breadcrumb-context";
import { getAccessToken } from "@/lib/client-session";
import { codeIsLocked, readFailureKind } from "@/lib/coupons/list-view";
import type { CouponView } from "@/lib/coupons/read";
import { CouponEditor } from "./coupon-editor";
import { CouponUses, type UsesLoad } from "./coupon-uses";

type Loaded =
  | { kind: "loading" }
  | { kind: "failed"; tooLarge: boolean }
  | { kind: "missing" }
  | { kind: "ready"; coupon: CouponView; uses: UsesLoad };

/**
 * One coupon: its form, prefilled, and under it who used it. The coupon and
 * its uses are read together; the coupon decides what the page is (not found,
 * failed, ready), and uses that could not be read leave the panel saying so
 * while the form still opens (the code then is not locked on the page's word:
 * the save's own answer decides).
 *
 * A read that fails is not "not found": only an answer that says the coupon is
 * not there (or that the address is not a coupon's) is.
 */
export function CouponDetail({ id }: { id: string }) {
  const t = useTranslations("dashboard.coupons");
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  // The crumb is the code the coupon was LOADED with. After a save that
  // changes it, the page's header and its switch use the new one, and the crumb
  // keeps the old until the page is reloaded (the context offers no way to
  // take a label back once it is set).
  useDynamicBreadcrumb(loaded.kind === "ready" ? loaded.coupon.code : null);

  useEffect(() => {
    let cancelled = false;
    const token = getAccessToken();
    void Promise.all([getCoupon(token, id), listCouponUses(token, id)])
      .then(([coupon, uses]) => {
        if (cancelled) return;
        if (!coupon.ok) {
          setLoaded(
            coupon.error === "not_found" || coupon.error === "invalid"
              ? { kind: "missing" }
              : {
                  kind: "failed",
                  tooLarge: readFailureKind(coupon.error) === "too_large",
                },
          );
          return;
        }
        setLoaded({
          kind: "ready",
          coupon: coupon.coupon,
          uses: uses.ok
            ? {
                status: "ready",
                uses: uses.uses,
                truncated: uses.truncated,
              }
            : {
                status: "failed",
                tooLarge: readFailureKind(uses.error) === "too_large",
              },
        });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ kind: "failed", tooLarge: false });
      });
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  if (loaded.kind === "loading") {
    return (
      <LoadingRegion label={t("detail.loading")}>
        <HeaderSkeleton buttons={2} />
        {/* The form's steps, then who used it. */}
        <div className="flex flex-col gap-6">
          <CardSkeleton lines={4} />
          <CardSkeleton lines={4} />
          <CardSkeleton lines={3} />
        </div>
      </LoadingRegion>
    );
  }
  if (loaded.kind === "failed" && loaded.tooLarge) {
    // Trying again will not help: say so, and offer nothing to press.
    return (
      <p
        role="alert"
        className="text-petroleum-400 px-6 py-20 text-center text-sm"
      >
        {t("detail.tooLarge")}
      </p>
    );
  }
  if (loaded.kind === "failed") {
    return (
      <LoadFailed
        onRetry={() => {
          setLoaded({ kind: "loading" });
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  if (loaded.kind === "missing") {
    return (
      <div className="text-petroleum-400 px-6 py-20 text-center text-sm">
        {t("detail.notFound")}
      </div>
    );
  }

  const lockedBy = loaded.uses.status === "ready" ? loaded.uses.uses : null;
  return (
    <div className="flex flex-col gap-8">
      <CouponEditor
        key={loaded.coupon.id}
        coupon={loaded.coupon}
        codeLocked={codeIsLocked(loaded.coupon, lockedBy)}
      />
      <CouponUses load={loaded.uses} />
    </div>
  );
}
