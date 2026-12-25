"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  CardSkeleton,
  HeaderSkeleton,
  LoadingRegion,
} from "@/components/dashboard/skeletons";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { listCoupons } from "@/actions/coupons";
import { getPromoWindow } from "@/actions/promo-modal";
import { useDynamicBreadcrumb } from "@/context/breadcrumb-context";
import { getAccessToken } from "@/lib/client-session";
import { couponsKnownFrom } from "@/lib/promo/coupons-known";
import {
  loadPromo,
  newWindowLoad,
  type PromoLoad,
} from "@/lib/promo/editor-load";
import type { CouponsKnown } from "@/lib/promo/form-warnings";
import { welcomeWindowCardHref } from "@/lib/promo/routes";
import { PromoForm } from "./promo-form";

type Loaded = { kind: "loading" } | PromoLoad;

/**
 * The page of one welcome window, or of a new one (`id` null), and the
 * coupons it may name, read when the page opens.
 *
 * A NEW window opens at once on the blank default. An existing one decides
 * what the page is: until it has been read the page shows a skeleton, a read
 * that FAILS is a failure with a way to try again, never the empty default (an
 * administrator who then saved would replace the real window with a blank
 * one), and a window that is not there says so, with the way back to the
 * list. The COUPONS are only what the picker offers: they load apart, and a
 * list that fails leaves the form open, with the saved coupon still on offer
 * and a way to read the list again.
 */
export function PromoEditor({ id }: { id: string | null }) {
  const t = useTranslations("dashboard.settings.welcomeWindow");
  const [loaded, setLoaded] = useState<Loaded>(() =>
    id === null ? newWindowLoad() : { kind: "loading" },
  );
  const [attempt, setAttempt] = useState(0);
  const [coupons, setCoupons] = useState<CouponsKnown>({ status: "loading" });
  const [couponAttempt, setCouponAttempt] = useState(0);

  // The crumb is the name the window was LOADED with (the context offers no
  // way to take a label back once it is set, so a rename shows there after the
  // page is opened again).
  useDynamicBreadcrumb(
    loaded.kind === "ready" && loaded.id !== null
      ? loaded.setting.name.trim() || null
      : null,
  );

  // What an answer means (a page to show, a window that is not there, or a
  // failure, never the blank default) is `loadPromo`'s, apart from this file
  // and held by its tests.
  useEffect(() => {
    if (id === null) return;
    let cancelled = false;
    void loadPromo(() => getPromoWindow(getAccessToken(), id), id).then(
      (next) => {
        if (!cancelled) setLoaded(next);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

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
      <LoadingRegion label={t("loading")}>
        <HeaderSkeleton buttons={2} />
        {/* The form beside its preview, as the page is. */}
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="flex flex-col gap-6">
            <CardSkeleton lines={4} />
            <CardSkeleton lines={4} />
          </div>
          <CardSkeleton lines={8} />
        </div>
      </LoadingRegion>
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
  if (loaded.kind === "not_found") {
    return (
      <div className="flex flex-col items-center gap-4 px-6 py-20 text-center">
        <p role="alert" className="text-petroleum-400 text-sm">
          {t("notFound")}
        </p>
        <Button variant="outline" href={welcomeWindowCardHref()}>
          {t("form.backToSettings")}
        </Button>
      </div>
    );
  }
  return (
    <PromoForm
      // A new mount for each window: what one page holds is never another's.
      key={loaded.id ?? "new"}
      windowId={loaded.id}
      setting={loaded.setting}
      updatedAt={loaded.updatedAt}
      unreadable={loaded.unreadable}
      coupons={coupons}
      onRetryCoupons={retryCoupons}
    />
  );
}
