"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { CardSkeleton, HeaderSkeleton } from "@/components/dashboard/skeletons";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { listCoupons } from "@/actions/coupons";
import { getPromoModal } from "@/actions/promo-modal";
import { getAccessToken } from "@/lib/client-session";
import { couponsKnownFrom } from "@/lib/promo/coupons-known";
import { loadPromo, type PromoLoad } from "@/lib/promo/editor-load";
import type { CouponsKnown } from "@/lib/promo/form-warnings";
import { PromoForm } from "./promo-form";

type Loaded = { kind: "loading" } | PromoLoad;

/**
 * The window's setting and the coupons it may name, read when the page opens.
 *
 * The SETTING decides what the page is: until it has been read the page shows
 * a skeleton, and a read that FAILS is a failure with a way to try again,
 * never the empty default (an administrator who then saved would replace the
 * real window with a blank one). The COUPONS are only what the picker offers:
 * they load apart, and a list that fails leaves the form open, with the saved
 * coupon still on offer and a way to read the list again.
 */
export function PromoEditor() {
  const t = useTranslations("dashboard.settings.welcomeWindow");
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [coupons, setCoupons] = useState<CouponsKnown>({ status: "loading" });
  const [couponAttempt, setCouponAttempt] = useState(0);

  // What an answer means (a page to show, or a failure, never the blank
  // default) is `loadPromo`'s, apart from this file and held by its tests.
  useEffect(() => {
    let cancelled = false;
    void loadPromo(() => getPromoModal(getAccessToken())).then((next) => {
      if (!cancelled) setLoaded(next);
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(() => {
    let cancelled = false;
    void listCoupons(getAccessToken())
      .then((reply) => {
        if (!cancelled) setCoupons(couponsKnownFrom(reply));
      })
      .catch(() => {
        if (!cancelled) setCoupons({ status: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [couponAttempt]);

  const retryCoupons = useCallback(() => {
    setCoupons({ status: "loading" });
    setCouponAttempt((n) => n + 1);
  }, []);

  if (loaded.kind === "loading") {
    return (
      <div role="status" aria-label={t("loading")}>
        <HeaderSkeleton buttons={1} />
        <CardSkeleton lines={4} />
      </div>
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
  return (
    <PromoForm
      setting={loaded.setting}
      updatedAt={loaded.updatedAt}
      unreadable={loaded.unreadable}
      coupons={coupons}
      onRetryCoupons={retryCoupons}
    />
  );
}
