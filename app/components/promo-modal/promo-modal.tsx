"use client";

import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { subscribeFromWelcomeWindow } from "@/actions/promo-subscribe";
import { contact } from "@/constants/contact";
import { getPathname } from "../../../i18n/navigation";
import { writeAppliedCode } from "@/lib/coupons/applied-code";
import type { PromoReply } from "@/lib/promo/response";
import {
  discountLine,
  promoLocale,
  promoPillShows,
  type ConsentGate,
  type PromoDismissal,
} from "./decide";
import { pageDismissals } from "./dismissals";
import type { CaptureOutcome } from "./capture";
import { PromoDialog, type PromoCapture } from "./promo-dialog";
import { PromoPill } from "./promo-pill";
import { browserScheduleEnv, startPromoScheduler } from "./schedule";
import { promoTarget } from "./target";

/**
 * The promotional window of the public site, drawn once there is one to show.
 * It is loaded by `loader.tsx`, which asked the route and found a reply that
 * says show, with a version she has not closed, on a page that may show it,
 * with the cookie notice answered: that reply is handed in as a prop, so there
 * is no second request. What is left to decide is WHEN, and `schedule.ts` does
 * it (the delay since the page loaded, the moment after the cookie notice, a
 * hidden tab, her typing, once per page view) with `decide.ts`'s rules; this
 * component starts it, stops it, and draws the window when it says so.
 *
 * WHAT CLOSING IS. The close button, Escape and the backdrop remember the
 * version as `closed`; the button of the window remembers it as `applied` when
 * it carries a coupon (and as `closed` when it does not), after keeping the
 * coupon's code for the payment step (`writeAppliedCode`), WHEREVER the button
 * leads: the booking page of her language by default (where the code also
 * travels in the address, `?cupon=`, which the booking page already reads, so
 * a browser that will not keep anything, a private window, does not lose it),
 * or the address the administrator typed for her language (`target.ts`), an
 * address of this site in the same tab or a full `https://` one in a new tab.
 * With an address of her own the code is kept in storage only: the address is
 * exactly what was typed. A storage that fails
 * costs only the memory of the choice across visits (this visit keeps its own,
 * `dismissals.ts`), never the page.
 *
 * A CAPTURE WINDOW (`reply.kind`) draws a form where the others draw a code and
 * a button: her address and a box for her consent go to the server's door
 * (`subscribeFromWelcomeWindow`), which e-mails the code; the browser never
 * has the code. When the door takes the address the window is remembered as
 * USED (`applied`, which also keeps the pill away) and, whenever she closes the
 * thanks, it stays used; closed without having sent an address it is `closed`
 * as any window, and the pill brings it back.
 *
 * THE BUTTON TO OPEN IT AGAIN. Once she has CLOSED it, a small pill at the
 * bottom of the screen opens it again (`PromoPill`, shown by `promoPillShows`),
 * on this page and the next ones (the loader keeps this component mounted for
 * it), until she uses the window or presses the pill's ✕, which remembers the
 * version as `hidden`. Opening it from the pill is the same window, with the
 * same buttons and the same memory; the pill is hidden while it is open (it
 * stays in the page, hidden, so the focus goes back to it when the window
 * closes).
 */

export default function PromoModal({
  locale,
  reply,
  consent,
}: {
  locale: string;
  reply: Extract<PromoReply, { show: true }>;
  consent: ConsentGate;
}) {
  const lang = promoLocale(locale);
  const pathname = usePathname();
  const t = useTranslations("common.promoModal");
  const tCommon = useTranslations("common");
  const tNews = useTranslations("common.newsletter");
  const [open, setOpen] = useState(false);
  // The door took her address in this visit: closing the thanks is using the
  // window, never just closing it.
  const [captured, setCaptured] = useState(false);
  const isCapture = reply.kind === "capture";
  // What the pill reads is not React state (`pageDismissals`): hiding it draws
  // again through this.
  const [, redraw] = useState(0);

  // Looks again whenever something that can change the answer changes: the
  // cookie notice is answered (`answered`, `answeredAtMs`: leaving them out
  // would keep the window waiting for ever on a notice she already answered),
  // she moves to another page, a new reply. Nothing is started while the
  // window is open: it was shown, and the page view remembers it.
  const { answered, answeredAtMs } = consent;
  useEffect(() => {
    if (open) return;
    const scheduler = startPromoScheduler(
      browserScheduleEnv(),
      { pathname, reply, consent: { answered, answeredAtMs } },
      () => setOpen(true),
    );
    return scheduler.stop;
  }, [reply, answered, answeredAtMs, pathname, open]);

  const pill =
    !captured &&
    promoPillShows({
      pathname,
      reply,
      consentAnswered: answered,
      stateOf: pageDismissals.stateOf,
    });
  if (!open && !pill) return null;

  // Where the button goes: the booking page by default, or the address the
  // administrator typed for this language. A reply that got here with an
  // address that is not one (`parsePromoReply` refuses them first) is not
  // drawn. A capture window has no button that leads anywhere.
  const target = isCapture
    ? null
    : promoTarget({
        href: reply.href,
        code: reply.code,
        locale: lang,
      });
  if (!isCapture && target === null) return null;

  const remember = (state: PromoDismissal) => {
    pageDismissals.add(reply.version, state);
    setOpen(false);
  };

  const line = reply.discount ? discountLine(reply.discount, lang) : null;
  // The floating button of a capture window names the welcome, not a price
  // list: «−10 % de bienvenida».
  const welcomeText =
    line === null
      ? null
      : line.key === "discountPercent"
        ? t("reopen.welcomePercent", line.values)
        : t("reopen.welcomeFixed", line.values);

  const capture: PromoCapture | null = isCapture
    ? {
        labels: {
          emailLabel: t("capture.emailLabel"),
          emailPlaceholder: t("capture.emailPlaceholder"),
          consentPrefix: tNews("consentLabel"),
          privacyLink: tNews("privacyPolicy"),
          // The policy in HER language: a plain link to `/privacy` would send a
          // Spanish visitor to the English page, and this is the link her
          // consent rests on.
          privacyHref: getPathname({ locale: lang, href: "/privacy" }),
          consentSuffix: t("capture.consentSuffix"),
          sending: t("capture.sending"),
          successTitle: t("capture.successTitle"),
          successBody: t("capture.successBody"),
          done: t("capture.done"),
          errors: {
            emailRequired: tNews("emailValidationRequired"),
            emailInvalid: tNews("emailValidationInvalid"),
            consentRequired: tNews("consentValidationRequired"),
            rateLimited: t("capture.errors.rateLimited"),
            unavailable: t("capture.errors.unavailable"),
            failed: tNews("errorMessage"),
          },
          data: {
            toggle: tNews("dataProtectionToggle"),
            controller: tNews("dataController"),
            controllerValue: tNews("dataControllerValue"),
            purpose: tNews("dataPurpose"),
            purposeValue: t("capture.purposeValue"),
            legalBasis: tNews("dataLegalBasis"),
            legalBasisValue: tNews("dataLegalBasisValue"),
            rights: tNews("dataRights"),
            rightsValue: tNews("dataRightsValue"),
            fullDetails: tNews("dataFullDetails"),
            contactEmail: contact.email,
          },
        },
        subscribe: async (email, consent): Promise<CaptureOutcome> => {
          try {
            const answer = await subscribeFromWelcomeWindow({
              email,
              consent,
              locale: lang,
            });
            return answer.ok ? "ok" : answer.error;
          } catch {
            return "failed";
          }
        },
        onSubscribed: () => {
          // Used, not closed: she is getting the code, and the pill has
          // nothing left to offer her.
          pageDismissals.add(reply.version, "applied");
          setCaptured(true);
        },
      }
    : null;
  const discountText =
    line === null
      ? null
      : line.key === "discountPercent"
        ? t("discountPercent", line.values)
        : t("discountFixed", line.values);
  // The chip beside the code says the figure alone («10 %», the owner's
  // choice of 2026-12-07): the code and the button around it already say it
  // is a discount. The pill keeps the whole phrase, since it stands alone.
  const chipText =
    line === null
      ? null
      : line.key === "discountPercent"
        ? t("chipPercent", line.values)
        : t("chipFixed", line.values);

  return (
    <>
      {pill && (
        <PromoPill
          label={
            isCapture && welcomeText !== null
              ? welcomeText
              : (discountText ?? t("reopen.offer"))
          }
          context={discountText === null ? null : t("reopen.context")}
          hideLabel={t("reopen.hide")}
          concealed={open}
          onOpen={() => setOpen(true)}
          onHide={() => {
            pageDismissals.add(reply.version, "hidden");
            redraw((n) => n + 1);
          }}
        />
      )}
      {open && (
        <PromoDialog
          text={reply.text}
          code={reply.code}
          discountLine={chipText}
          codeLabel={t("code")}
          closeLabel={tCommon("close")}
          newTabLabel={t("newTab")}
          target={target}
          capture={capture}
          onClose={() => remember(captured ? "applied" : "closed")}
          onApply={() => {
            if (reply.code === null) {
              remember("closed");
              return;
            }
            writeAppliedCode(reply.code);
            remember("applied");
          }}
        />
      )}
    </>
  );
}
