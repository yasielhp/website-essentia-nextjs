"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { LoadWhenVisible } from "@/components/dashboard/load-when-visible";
import { LocaleTabs } from "@/components/dashboard/locale-tabs";
import { listCoupons } from "@/actions/coupons";
import { getPromoModal } from "@/actions/promo-modal";
import { useKeepAnchorInView } from "@/hooks/use-keep-anchor-in-view";
import { getAccessToken } from "@/lib/client-session";
import {
  loadWelcomeStatus,
  type WelcomeCardStatus,
} from "@/lib/promo/card-status";
import { WELCOME_WINDOW_ANCHOR, welcomeWindowHref } from "@/lib/promo/routes";
import { PROMO_LOCALES, type PromoLocale } from "@/lib/promo/schema";
import { warningText } from "@/lib/promo/warning-text";
import { PromoPreview } from "./welcome-window/_components/promo-preview";

/**
 * What the card shows while it reads, and what it shows of each state. A plain
 * component over a status the pure code decided (`app/lib/promo/card-status.ts`),
 * so every state can be drawn, and tested, without the server.
 *
 * Beside the state (the pill and the warnings) it draws the window itself, as
 * a visitor will see it: the window's page's own preview (`PromoPreview`), the
 * saved texts of the language chosen on the switch above it (the first
 * language that can be shown, else Spanish; a language that cannot be shown
 * is marked on the switch), its coupon's chip and where its button leads. Not
 * for a window that was never set up or cannot be read: there is nothing
 * saved to draw. The picture is hidden from screen readers, so its words are
 * said once more, out of sight.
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
  const tTabs = useTranslations("dashboard.campaigns.content");
  // The language she picked on the switch; until then, the one shown first.
  const [chosen, setChosen] = useState<PromoLocale | null>(null);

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

  // A language as a tab names it ("Español", "Spanish"); in a sentence it is
  // a word ("español", "Spanish").
  const tabName = (locale: PromoLocale) =>
    locale === "es" ? tTabs("localeEs") : tTabs("localeEn");
  const localeName = (locale: PromoLocale) =>
    locale === "es" ? t("languageName.es") : t("languageName.en");
  const language: PromoLocale = chosen ?? status.complete[0] ?? "es";
  const text = status.content[language];
  const showPreview = !status.neverSaved && !status.unreadable;

  return (
    <div className="flex flex-col gap-6 text-sm lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start">
      <div className="flex flex-col gap-3">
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
        {showPreview && (
          <>
            <LocaleTabs
              id="welcome-card-language"
              label={t("card.previewLanguage")}
              locales={PROMO_LOCALES}
              active={language}
              onChange={setChosen}
              nameOf={tabName}
              incomplete={PROMO_LOCALES.filter(
                (locale) => !status.complete.includes(locale),
              )}
              incompleteText={t("text.incomplete")}
            />
            <p className="text-petroleum-400 text-xs">
              {t("preview.delay", { seconds: status.delaySeconds })}
            </p>
          </>
        )}
      </div>
      {showPreview && (
        <div className="flex flex-col gap-2">
          <p className="text-petroleum-500 text-xs font-medium">
            {t("preview.heading")} · {tabName(language)}
          </p>
          {/* The picture is hidden from screen readers: its words, once. */}
          <div className="sr-only">
            {[text.eyebrow, text.title, text.body, text.button]
              .map((words) => words.trim())
              .filter((words) => words !== "")
              .map((words, index) => (
                <p key={index}>{words}</p>
              ))}
            {status.couponCode !== null && <p>{status.couponCode}</p>}
          </div>
          <PromoPreview
            text={text}
            code={status.couponCode}
            discount={status.discount}
            language={language}
          />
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
 * state at a glance with a preview of it, and the way to its page. A card of Settings like the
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
