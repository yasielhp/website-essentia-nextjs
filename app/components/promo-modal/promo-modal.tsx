"use client";

import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { writeAppliedCode } from "@/lib/coupons/applied-code";
import {
  parsePromoReply,
  promoOff,
  type PromoReply,
} from "@/lib/promo/response";
import { promoBookingHref } from "./booking-href";
import {
  discountLine,
  isTextEntry,
  promoLocale,
  promoVerdict,
  readStoredPromo,
  writeStoredPromo,
  type PromoDismissal,
} from "./decide";
import { PromoDialog } from "./promo-dialog";
import { useConsentAnswered } from "./use-consent-answered";

/**
 * The promotional window of the public site: asks the route whether there is
 * one, waits until every rule of `decide.ts` lets it show, and draws it. It is
 * loaded by `loader.tsx`, apart from the page and when the browser is idle, so
 * the pages stay static and nothing here costs them a byte until then.
 *
 * ONCE PER PAGE VIEW, in the two senses. The route is asked once per language
 * (`replies`, kept by this module for as long as the page is open, so a visitor
 * who goes to the booking page and back does not ask again), and the window is
 * shown once (`shownThisPageView`). Both live in the module, not in the
 * component: the component is unmounted while she is on a page where the
 * window never shows, and mounted again when she leaves it.
 *
 * WHAT CLOSING IS. The close button, Escape and the backdrop remember the
 * version as `closed`; the button of the window remembers it as `applied` when
 * it carries a coupon (and as `closed` when it does not), after keeping the
 * coupon's code for the payment step (`writeAppliedCode`), and goes to the
 * booking page of her language. The code travels in the address too
 * (`?cupon=`, which the booking page already reads), so a browser that will
 * not keep anything (a private window) does not lose it. A storage that fails
 * costs only the memory of the choice, never the page.
 */

/** Asked once per language per page view; a failed ask is not kept, so the next mount tries again. */
const replies = new Map<string, Promise<PromoReply>>();
let shownThisPageView = false;

async function fetchReply(lang: string): Promise<PromoReply | null> {
  try {
    const response = await fetch(`/api/promo-modal?locale=${lang}`, {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    return parsePromoReply(await response.json());
  } catch {
    return null;
  }
}

function loadReply(lang: string): Promise<PromoReply> {
  const kept = replies.get(lang);
  if (kept) return kept;
  const asked = fetchReply(lang).then((reply) => {
    if (reply === null) replies.delete(lang);
    return reply ?? promoOff();
  });
  replies.set(lang, asked);
  return asked;
}

export default function PromoModal({ locale }: { locale: string }) {
  const lang = promoLocale(locale);
  const pathname = usePathname();
  const consent = useConsentAnswered();
  const t = useTranslations("common.promoModal");
  const tCommon = useTranslations("common");

  const [reply, setReply] = useState<PromoReply | null>(null);
  const [open, setOpen] = useState<{ version: string } | null>(null);

  useEffect(() => {
    let alive = true;
    void loadReply(lang).then((answer) => {
      if (alive) setReply(answer);
    });
    return () => {
      alive = false;
    };
  }, [lang]);

  // Looks again whenever something that can change the answer changes: the
  // reply arrives, the cookie notice is answered, she moves to another page.
  // What has no event (the delay running out, her still typing) is looked at
  // again on a timer the verdict asks for, and a tab that comes back to the
  // front is looked at when it does.
  useEffect(() => {
    if (reply === null || open !== null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const evaluate = () => {
      clearTimeout(timer);
      const verdict = promoVerdict({
        pathname,
        reply,
        consentAnswered: consent,
        stored: readStoredPromo(),
        sinceLoadMs: performance.now(),
        tabVisible: document.visibilityState === "visible",
        typing: isTextEntry(document.activeElement as HTMLElement | null),
        shownThisPageView,
      });
      if (verdict.kind === "show") {
        shownThisPageView = true;
        setOpen({ version: verdict.version });
      } else if (verdict.kind === "wait" && verdict.retryInMs !== undefined) {
        timer = setTimeout(evaluate, verdict.retryInMs);
      }
    };
    timer = setTimeout(evaluate, 0);
    document.addEventListener("visibilitychange", evaluate);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", evaluate);
    };
  }, [reply, consent, pathname, open]);

  if (open === null || reply === null || reply.show !== true) return null;

  const remember = (state: PromoDismissal) => {
    writeStoredPromo(open.version, state);
    setOpen(null);
  };

  const line = reply.discount ? discountLine(reply.discount, lang) : null;
  const discountText =
    line === null
      ? null
      : line.key === "discountPercent"
        ? t("discountPercent", line.values)
        : t("discountFixed", line.values);

  const bookingHref = promoBookingHref(lang, reply.code);

  return (
    <PromoDialog
      text={reply.text}
      code={reply.code}
      discountLine={discountText}
      codeLabel={t("code")}
      closeLabel={tCommon("close")}
      bookingHref={bookingHref}
      onClose={() => remember("closed")}
      onApply={() => {
        if (reply.code === null) {
          remember("closed");
          return;
        }
        writeAppliedCode(reply.code);
        remember("applied");
      }}
    />
  );
}
