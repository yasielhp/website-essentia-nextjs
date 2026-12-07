"use client";

import { MessageCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { helpHref, helpStepOf } from "./help";

/**
 * The floating «¿Necesitas ayuda?» button of the booking page: from the first
 * moment of the page through every step of the form it goes to the centre's
 * WhatsApp, and the first message says which step she was on («Estoy en el
 * paso «Tus datos»»). The form hands it the id of the step on screen
 * (`stepId`) and nothing else: her name, address, phone and the treatment she
 * chose never go into the link (`help.ts`).
 *
 *  - A plain link that opens WhatsApp in a NEW tab, so the booking she is
 *    making stays where it is.
 *  - Bottom right, 1 rem from the edges and clear of a phone's home bar and
 *    rounded corners (`env(safe-area-inset-*)`). The other fixed things
 *    around it are elsewhere: the cookie button (bottom left), the welcome
 *    window's pill (bottom centre; it never shows on the booking page) and
 *    the header (top). The cookie notice and every overlay (`z-50`: the member
 *    warning, the payment window) sit ABOVE it, so it can never cover one.
 *  - 44 px tall (a finger), `z-40`: over the page, under the overlays.
 */
export function BookingHelpButton({ stepId }: { stepId: string }) {
  const t = useTranslations("booking.help");
  const tSteps = useTranslations("booking.steps");

  const step = helpStepOf(stepId);
  const href = helpHref(
    t("message", {
      step: tSteps(
        step as "service" | "duration" | "datetime" | "details" | "confirm",
      ),
    }),
  );
  if (!href) return null;

  return (
    <a
      data-booking-help
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="bg-petroleum-700 hover:bg-petroleum-800 focus-visible:ring-petroleum-500 fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,calc(env(safe-area-inset-bottom)+0.5rem))] z-40 inline-flex min-h-11 max-w-[calc(100%-2rem)] items-center gap-2 rounded-full px-4 text-sm font-medium text-white shadow-lg transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none motion-reduce:transition-none"
    >
      <MessageCircle aria-hidden="true" className="size-5 shrink-0" />
      <span className="truncate">{t("label")}</span>
      <span className="sr-only"> {t("opensWhatsApp")}</span>
    </a>
  );
}
