"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { LoadWhenVisible } from "@/components/dashboard/load-when-visible";
import { listCoupons } from "@/actions/coupons";
import { getPromoModal } from "@/actions/promo-modal";
import { useKeepAnchorInView } from "@/hooks/use-keep-anchor-in-view";
import { getAccessToken } from "@/lib/client-session";
import {
  loadWelcomeStatus,
  type WelcomeCardStatus,
} from "@/lib/promo/card-status";
import { WELCOME_WINDOW_ANCHOR, welcomeWindowHref } from "@/lib/promo/routes";
import type { PromoLocale } from "@/lib/promo/schema";
import { warningText } from "@/lib/promo/warning-text";

/**
 * What the card shows while it reads, and what it shows of each state. A plain
 * component over a status the pure code decided (`app/lib/promo/card-status.ts`),
 * so every state can be drawn, and tested, without the server.
 */
export function WelcomeWindowStatusView({
  status,
  onRetry,
}: {
  /** `null` while the status is being read. */
  status: WelcomeCardStatus | null;
  onRetry: () => void;
}) {
  const t = useTranslations("dashboard.settings.welcomeWindow");
  // The language as a word in a SENTENCE ("español", "Spanish"), not the
  // capitalised name a tab carries.
  const localeName = (locale: PromoLocale) =>
    locale === "es" ? t("languageName.es") : t("languageName.en");

  if (status === null) {
    // The shape of what replaces it, so nothing jumps.
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={t("card.loading")}
        className="flex flex-col gap-2"
      >
        <div className="bg-sand-100 h-6 w-24 animate-pulse rounded-full" />
        <div className="bg-sand-100 h-4 w-64 max-w-full animate-pulse rounded" />
        <div className="bg-sand-100 h-4 w-40 animate-pulse rounded" />
      </div>
    );
  }

  if (status.kind === "failed") {
    // A failed read is said as one, never drawn as "off": a person would take
    // it for the window's real state.
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3">
        <p className="text-petroleum-400 text-sm">{t("card.failed")}</p>
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t("card.retry")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${
            !status.enabled
              ? "bg-sand-100 text-petroleum-500"
              : status.blocked
                ? // On, but nobody would see it now: not the green of a
                  // window that works.
                  "bg-yellow-100 text-yellow-800"
                : "bg-green-100 text-green-800"
          }`}
        >
          {t(
            !status.enabled
              ? "card.off"
              : status.blocked
                ? "card.onBlocked"
                : "card.on",
          )}
        </span>
        {status.neverSaved && (
          <span className="text-petroleum-400 text-xs">
            {t("card.neverSaved")}
          </span>
        )}
      </div>
      {status.unreadable && (
        <p className="text-xs text-yellow-800">{t("card.unreadable")}</p>
      )}
      <p className="text-petroleum-500">
        {status.complete.length > 0
          ? t("card.languages", {
              languages: status.complete.map(localeName).join(", "),
            })
          : t("card.languagesNone")}
      </p>
      <p className="text-petroleum-500">
        {status.couponCode === null
          ? t("card.noCoupon")
          : t("card.coupon", { code: status.couponCode })}
      </p>
      {!status.couponChecked && status.couponCode !== null && (
        <p className="text-xs text-yellow-800">
          {t("card.couponUnchecked", { code: status.couponCode })}
        </p>
      )}
      {status.warnings.length > 0 && (
        // A plain list, not a live region: it is read once, when it is drawn.
        <div className="flex flex-col gap-2">
          {status.warnings.map((warning) => (
            <p
              key={`${warning.kind}-${"reason" in warning ? warning.reason : ""}`}
              className="rounded-xl bg-yellow-50 px-4 py-3 text-xs text-yellow-800"
            >
              {warningText(warning, t, localeName)}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Reads the status. Called only once the card is near the screen
 * (`LoadWhenVisible` below): one admin call for the setting, and, when the
 * window names a coupon, a second one for the coupons (every coupon and its
 * uses), which Settings should not pay for just by being opened.
 */
function WelcomeWindowStatus() {
  const [status, setStatus] = useState<WelcomeCardStatus | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void loadWelcomeStatus({
      readSetting: () => getPromoModal(getAccessToken()),
      listCoupons: () => listCoupons(getAccessToken()),
      now: () => new Date(),
    }).then((next) => {
      if (!cancelled) setStatus(next);
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <WelcomeWindowStatusView
      status={status}
      onRetry={() => {
        setStatus(null);
        setAttempt((n) => n + 1);
      }}
    />
  );
}

/**
 * "Welcome window": the window visitors see when they enter the website, its
 * state at a glance, and the way to its page. A card of Settings like the
 * others (its own heading, then its content), with the button in the header,
 * to the right of the title and its description, as the WhatsApp templates'
 * card has it. The settings themselves are on the page the button leads to.
 *
 * The status loads when the card is near the screen, like the messages cards,
 * and not on mount: it is the fifth card of a long page, and the second call
 * (the coupons) reads every coupon and its uses.
 */
export function WelcomeWindowSettings() {
  const t = useTranslations("dashboard.settings.welcomeWindow.card");
  // Coming back from the window's page lands on this card; what loads above it
  // would push it away.
  useKeepAnchorInView(WELCOME_WINDOW_ANCHOR);
  return (
    <div>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="mb-4 flex h-10 items-center">
            <h2 className="font-display text-petroleum-700 text-xl">
              {t("heading")}
            </h2>
          </div>
          <p className="text-petroleum-400 max-w-full text-sm">{t("intro")}</p>
        </div>
        <Button
          href={welcomeWindowHref()}
          variant="outline"
          className="shrink-0 self-start"
        >
          {t("configure")}
        </Button>
      </div>
      <LoadWhenVisible
        placeholder={
          <WelcomeWindowStatusView status={null} onRetry={() => {}} />
        }
      >
        <WelcomeWindowStatus />
      </LoadWhenVisible>
    </div>
  );
}
