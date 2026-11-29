import { unstable_cache } from "next/cache";
import { PROMO_MODAL_TAG } from "@/lib/promo/constants";
import {
  answerPromoRequest,
  PROMO_CACHE_CONTROL_FAILED,
  PROMO_REVALIDATE_SECONDS,
  withoutCookies,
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
 * WHAT IS KEPT, AND WHAT IS NOT. The windows that are on and their coupons'
 * facts are kept a minute in the data cache under the tag `promo-modal`, which
 * saving a window and every change of a coupon drop (`dropPromoModalCache`).
 * The key names the shape (`windows`): the snapshot of one window an older
 * build kept under `snapshot` is never read as a list of them, and that build,
 * rolled back to, never reads this one. The
 * snapshot function THROWS when it cannot read, and a function that throws is
 * not stored by `unstable_cache`: so a blink of the database is one answer of
 * `{ show: false }` that the CDN may keep for fifteen seconds, never a "off"
 * held in the data cache. The coupon tables are in the live database (applied
 * 2026-11-28): a window that names a coupon reads it, and a table that went
 * missing would still be one `{ show: false }` answer kept for fifteen seconds
 * at the CDN, never an error and never a cached "off".
 *
 * THE CDN KEEPS THE ANSWER FOR A MINUTE (`s-maxage=60`) and nothing ties its
 * copy to the tag: that minute, and the snapshot's, are how long a change takes
 * to be seen. NO COOKIES: the proxy does not run on this route (its matcher
 * leaves it out, so no session is refreshed on a public cacheable response),
 * and `withoutCookies` makes sure none leaves it anyway.
 */
const cachedSnapshot = unstable_cache(
  () => loadPromoSnapshot(),
  ["promo-modal", "windows"],
  { revalidate: PROMO_REVALIDATE_SECONDS, tags: [PROMO_MODAL_TAG] },
);

export async function GET(request: Request) {
  try {
    const locale = new URL(request.url).searchParams.get("locale");
    const { body, cacheControl } = await answerPromoRequest({
      locale,
      load: cachedSnapshot,
    });
    return withoutCookies(
      Response.json(body, { headers: { "Cache-Control": cacheControl } }),
    );
  } catch (error) {
    // `answerPromoRequest` does not throw; this is for what is not its own
    // (a request whose address cannot be read): never an error page.
    console.error("[promo] the route failed:", error);
    return withoutCookies(
      Response.json(promoOff(), {
        headers: { "Cache-Control": PROMO_CACHE_CONTROL_FAILED },
      }),
    );
  }
}
