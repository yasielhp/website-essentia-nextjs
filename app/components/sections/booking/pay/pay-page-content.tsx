"use client";

import { useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  CalendarX,
  CheckCircle,
  Link2Off,
  MessageCircle,
  RotateCw,
} from "lucide-react";
import { Button } from "@components/ui/button";
import { Checkbox } from "@components/ui/input";
import { WHATSAPP_NUMBER } from "@/constants/contact";
import { whatsappLink } from "@/lib/whatsapp-link";
import {
  formatBookingDate,
  formatMediumDate,
  formatPrice,
  formatTimeOfDay,
  type SupportedLocale,
} from "@/utils/format";
import type { PayPageData, PayPageReady } from "@/lib/bookings/pay-page";
import { getPathname } from "../../../../../i18n/navigation";
import { PaymentOverlay, type RedsysFormData } from "../steps/payment-overlay";
import {
  canPay,
  centsToEuros,
  effectOf,
  openPayment,
  payLines,
} from "./pay-request";

/**
 * The page a client opens from the payment link the team sent her over
 * WhatsApp (point 2.5): her booking, what it costs, and a button that opens
 * the Redsys payment. It draws what `loadPayPage` decided on the server
 * (`app/lib/bookings/pay-page.ts`) and computes nothing about money itself:
 * every figure is a number of cents it was handed, and the total it shows is
 * the very number it sends as `expectedChargeCents`.
 *
 * Everything that came from the client's record (her name) is drawn as TEXT.
 * The Terms box must be ticked before the pay button works, as on the booking
 * form; the checkout is the one that judges the booking, so the answers that
 * mean «not any more» (`paid`, `closed`, `invalid`) swap the page to that
 * state without a reload.
 */

type Terminal = "paid" | "closed" | "invalid";

function Shell({
  icon,
  title,
  body,
  children,
}: {
  icon: ReactNode;
  title: string;
  body?: string;
  children?: ReactNode;
}) {
  return (
    <section
      data-pay-page
      className="bg-sand-50 flex min-h-dvh flex-col items-center justify-center px-5 py-24"
    >
      <div className="w-full max-w-md">
        <div className="bg-petroleum-700 mx-auto mb-8 flex size-16 items-center justify-center rounded-full">
          {icon}
        </div>
        <div className="mb-8 text-center">
          <h1 className="font-display text-petroleum-700 text-3xl md:text-4xl">
            {title}
          </h1>
          {body && (
            <p className="text-petroleum-400 mt-3 leading-relaxed text-balance">
              {body}
            </p>
          )}
        </div>
        {children}
      </div>
    </section>
  );
}

/**
 * The centre's WhatsApp with a first message already written, the way the
 * booking page's own help button opens it. The message names no booking and
 * carries no token: it is the same sentence for everybody. Null draws nothing.
 */
function ContactButton({
  message,
  label,
  variant = "solid",
}: {
  message: string;
  label: string;
  variant?: "solid" | "outline";
}) {
  const t = useTranslations("booking.payLink");
  const href = whatsappLink(WHATSAPP_NUMBER, message);
  if (!href) return null;
  return (
    <Button
      variant={variant}
      size="md"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${label} ${t("contact.opensWhatsApp")}`}
      className="w-full sm:w-auto"
    >
      {label}
    </Button>
  );
}

function Notice({ state }: { state: Terminal | "unavailable" }) {
  const t = useTranslations("booking.payLink");
  const icon =
    state === "paid" ? (
      <CheckCircle className="text-sand-50" size={28} strokeWidth={2.5} />
    ) : state === "closed" ? (
      <CalendarX className="text-sand-50" size={28} strokeWidth={2.5} />
    ) : state === "unavailable" ? (
      <RotateCw className="text-sand-50" size={28} strokeWidth={2.5} />
    ) : (
      <Link2Off className="text-sand-50" size={28} strokeWidth={2.5} />
    );

  return (
    <Shell icon={icon} title={t(`${state}.heading`)} body={t(`${state}.body`)}>
      <div className="flex flex-col items-center gap-3">
        {state === "unavailable" && (
          <Button
            variant="solid"
            size="md"
            onClick={() => window.location.reload()}
            className="w-full sm:w-auto"
          >
            {t("reload")}
          </Button>
        )}
        <ContactButton
          message={t(`${state}.contactMessage`)}
          label={t(`${state}.contactCta`)}
          variant={state === "unavailable" ? "outline" : "solid"}
        />
      </div>
    </Shell>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-5 py-3.5">
      <span className="text-petroleum-400 text-sm">{label}</span>
      <span className="text-petroleum-700 text-right text-sm font-medium">
        {value}
      </span>
    </div>
  );
}

function Ready({
  ready,
  onTerminal,
}: {
  ready: PayPageReady;
  onTerminal: (state: Terminal) => void;
}) {
  const t = useTranslations("booking.payLink");
  const tConfirm = useTranslations("booking.confirmStep");
  const tDetails = useTranslations("booking.detailsStep");
  const locale = useLocale() as SupportedLocale;

  const [accepted, setAccepted] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<"changed" | "failed" | null>(null);
  const [formData, setFormData] = useState<RedsysFormData | null>(null);

  const lines = payLines(ready);
  const money = (cents: number) => formatPrice(centsToEuros(cents), locale);
  const contactHref = whatsappLink(WHATSAPP_NUMBER, t("ready.contactMessage"));

  const session = [
    ready.sessionType,
    ready.minutes !== null
      ? t("ready.minutes", { minutes: ready.minutes })
      : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const mayPay = canPay({
    accepted,
    opening,
    overlayOpen: formData !== null,
  });

  async function pay() {
    if (!mayPay) return;
    setError(null);
    setOpening(true);
    const effect = effectOf(await openPayment(ready));
    setOpening(false);
    switch (effect.kind) {
      case "overlay":
        setFormData(effect.formData);
        return;
      case "terminal":
        onTerminal(effect.state);
        return;
      case "error":
        setError(effect.error);
    }
  }

  return (
    <section
      data-pay-page
      className="bg-sand-50 flex min-h-dvh flex-col items-center px-5 pt-32 pb-24 md:pt-40"
    >
      <div className="w-full max-w-xl">
        <div className="mb-8 text-center">
          <h1 className="font-display text-petroleum-700 text-3xl md:text-4xl">
            {ready.firstName
              ? t("ready.greeting", { name: ready.firstName })
              : t("ready.greetingNoName")}
          </h1>
          <p className="text-petroleum-400 mt-3 leading-relaxed text-balance">
            {t("ready.intro")}
          </p>
        </div>

        {/* Her booking, as the team made it. */}
        <div
          data-pay-summary
          className="border-sand-200 divide-sand-100 mb-6 divide-y rounded-2xl border bg-white"
        >
          <Row label={t("ready.card.treatment")} value={ready.treatment} />
          {session && <Row label={t("ready.card.session")} value={session} />}
          <Row
            label={t("ready.card.date")}
            value={formatBookingDate(ready.dateIso, locale)}
          />
          <Row label={t("ready.card.time")} value={ready.time} />
        </div>

        {/* What she pays: the lines of the booking form's own payment step. */}
        <div
          data-pay-price
          className="border-sand-200 mb-6 flex flex-col gap-2 rounded-2xl border bg-white px-5 py-4"
        >
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-petroleum-400">{tConfirm("priceLabel")}</span>
            <span className="text-petroleum-700">{money(lines.listCents)}</span>
          </div>
          {lines.discountCents > 0 && (
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-petroleum-400">
                {tConfirm("discountLabel")}
              </span>
              <span className="text-petroleum-700">
                −{money(lines.discountCents)}
                {lines.percent > 0 && (
                  <>
                    {" "}
                    {tConfirm("discountPercent", { percent: lines.percent })}
                  </>
                )}
              </span>
            </div>
          )}
          <div className="border-sand-100 flex items-baseline justify-between border-t pt-2">
            <span className="text-petroleum-700 font-medium">
              {tConfirm("payNowLabel")}
            </span>
            <span
              data-pay-total
              className="font-display text-petroleum-700 text-xl"
            >
              {money(lines.totalCents)}
            </span>
          </div>
        </div>

        <p className="text-petroleum-400 mb-3 text-center text-sm leading-relaxed">
          {t("ready.expires", {
            date: formatMediumDate(ready.expiresAt, locale),
            time: formatTimeOfDay(ready.expiresAt, locale),
          })}
        </p>
        <p className="text-petroleum-400 mb-6 text-center text-sm leading-relaxed">
          {tConfirm("cancellationNote")}
        </p>

        <div className="mb-6">
          <Checkbox
            name="terms"
            aria-required="true"
            checked={accepted}
            disabled={opening || formData !== null}
            onChange={(event) => setAccepted(event.target.checked)}
            label={
              <span className="text-petroleum-400 text-sm">
                {tDetails("consentPrefix")}{" "}
                <a
                  href={getPathname({ locale, href: "/terms" })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-petroleum-500 hover:text-petroleum-700 underline underline-offset-2 transition-colors"
                >
                  {tDetails("terms")}
                </a>{" "}
                {tDetails("consentAnd")}{" "}
                <a
                  href={getPathname({ locale, href: "/privacy" })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-petroleum-500 hover:text-petroleum-700 underline underline-offset-2 transition-colors"
                >
                  {tDetails("privacyPolicy")}
                </a>
                {tDetails("consentSuffix")}
              </span>
            }
          />
        </div>

        {error && (
          <div
            role="alert"
            className="mb-6 flex flex-col items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-center"
          >
            <p className="text-sm leading-relaxed text-red-500">
              {t(`errors.${error}`)}
            </p>
            {error === "changed" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.location.reload()}
                className="w-full sm:w-auto"
              >
                {t("reload")}
              </Button>
            )}
          </div>
        )}

        <div className="flex flex-col items-center gap-4">
          <Button
            variant="solid"
            size="lg"
            className="w-full sm:w-auto"
            disabled={!mayPay}
            aria-busy={opening}
            onClick={() => void pay()}
          >
            {opening
              ? t("ready.opening")
              : t("ready.pay", { total: money(lines.totalCents) })}
          </Button>
          {contactHref && (
            <a
              href={contactHref}
              target="_blank"
              rel="noopener noreferrer"
              className="text-petroleum-500 hover:text-petroleum-700 inline-flex items-center gap-1.5 text-sm underline underline-offset-2 transition-colors"
            >
              <MessageCircle aria-hidden="true" className="size-4" />
              {t("ready.help")}
              <span className="sr-only"> {t("contact.opensWhatsApp")}</span>
            </a>
          )}
        </div>
      </div>

      {formData && (
        <PaymentOverlay
          formData={formData}
          onClose={() => {
            setFormData(null);
          }}
        />
      )}
    </section>
  );
}

export function PayPageContent({ data }: { data: PayPageData }) {
  const [terminal, setTerminal] = useState<Terminal | null>(null);
  const shown = terminal ?? data.state;

  if (shown === "ready" && data.state === "ready") {
    return <Ready ready={data} onTerminal={setTerminal} />;
  }
  return <Notice state={shown === "ready" ? "invalid" : shown} />;
}
