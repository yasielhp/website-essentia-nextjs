import { unstable_cache } from "next/cache";
import { PROMO_MODAL_TAG } from "@/lib/promo/constants";
import {
  answerPromoRequest,
  PROMO_CACHE_CONTROL_FAILED,
  PROMO_REVALIDATE_SECONDS,
} from "@/lib/promo/public";
import { loadPromoSnapshot } from "@/lib/promo/public-load";
import { promoOff } from "@/lib/promo/response";

/**
 * `GET /api/promo-modal?locale=es|en`: whether the site shows its promotional
 * window to this visitor, and what it says (design 2026-11-28, section 8).
 *
 * A ROUTE AND NOT A SERVER ACTION because a page's actions run one at a time:
 * a window that waited on the database would hold up the calendar's
 * availability behind it. The browser asks once per page view, after it is
 * idle, and the CDN and the browser answer most of the asks.
 *
 * PUBLIC, READ ONLY, AND SAYS LITTLE: the reply is `{ show: false }` or the
 * window's words in the asked language plus the coupon's code and discount
 * (`app/lib/promo/response.ts` says exactly which keys). Whether to show, and
 * what makes it show or not, is `app/lib/promo/public.ts`.
 *
 * WHAT IS KEPT, AND WHAT IS NOT. The setting and the coupon's facts are kept
 * five minutes under the tag `promo-modal`, which saving the window and every
 * change of a coupon drop (`dropPromoModalCache`). The snapshot function THROWS
 * when it cannot read, and a function that throws is not stored by
 * `unstable_cache`: so a blink of the database is never "off" for five
 * minutes, it is one answer of `{ show: false }` with `no-store`, and the next
 * visitor asks again. Today the coupon tables are not applied to the live
 * database: a window that names a coupon answers "off" this way until they
 * are, and one that names none works as it will.
 */
const cachedSnapshot = unstable_cache(
  () => loadPromoSnapshot(),
  ["promo-modal", "snapshot"],
  { revalidate: PROMO_REVALIDATE_SECONDS, tags: [PROMO_MODAL_TAG] },
);

export async function GET(request: Request) {
  try {
    const locale = new URL(request.url).searchParams.get("locale");
    const { body, cacheControl } = await answerPromoRequest({
      locale,
      load: cachedSnapshot,
    });
    return Response.json(body, { headers: { "Cache-Control": cacheControl } });
  } catch (error) {
    // `answerPromoRequest` does not throw; this is for what is not its own
    // (a request whose address cannot be read): never an error page.
    console.error("[promo] the route failed:", error);
    return Response.json(promoOff(), {
      headers: { "Cache-Control": PROMO_CACHE_CONTROL_FAILED },
    });
  }
}
